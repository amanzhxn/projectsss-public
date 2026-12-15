import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { InputError } from "./media.mjs";
import formats from "../src/video/formats.json" with { type: "json" };

const exec = promisify(execFile);
const FPS = 30;
const AUDIO_RATE = 48000;
const toFrames = (seconds) => Math.round(seconds * FPS);
const toMs = (frame) => Math.round((frame * 1000) / FPS);

// One settled frame per scene, with an additional later frame in Masterpiece.
// Prefer a live caption when available, without sampling deliberate edge fades.
export function inspectionPlan(snapshot, quality = "professional") {
  const { width, height } = formats[snapshot.format ?? "9:16"];
  const cues = snapshot.captionStyle === "off" ? [] : (snapshot.captions ?? []);
  const samples = [];
  let frameCount = 0;
  for (const [i, scene] of snapshot.scenes.entries()) {
    const length = toFrames(scene.duration);
    const low = frameCount + Math.floor(length * 0.48);
    const high =
      frameCount +
      Math.floor(length * (quality === "masterpiece" ? 0.62 : 0.74));
    const cue = cues.find(
      (c) => c.startMs * FPS <= high * 1000 && c.endMs * FPS > low * 1000,
    );
    const target = cue
      ? Math.max(low, Math.ceil((cue.startMs * FPS) / 1000))
      : frameCount +
        Math.floor(length * (quality === "masterpiece" ? 0.5 : 0.6));
    samples.push({ scene: i + 1, frame: target });
    if (quality === "masterpiece") {
      const overlay = scene.treatment?.overlays?.find(
        (o) => toFrames(o.start) < length,
      );
      const cueFrame = overlay
        ? frameCount +
          Math.min(
            length - 1,
            toFrames(overlay.start) +
              Math.floor(toFrames(overlay.duration) / 2),
          )
        : null;
      const later = frameCount + Math.floor(length * 0.74);
      // For treated scenes, actually inspect a beat inside a timed insert,
      // in addition to the ordinary settled/caption sample.
      const frame =
        cueFrame !== null && cueFrame !== target
          ? cueFrame
          : later !== target
            ? later
            : frameCount + Math.floor(length * 0.81);
      samples.push({ scene: i + 1, frame });
    }
    frameCount += length;
  }
  return {
    width,
    height,
    fps: FPS,
    frameCount,
    totalScenes: snapshot.scenes.length,
    durationMs: toMs(frameCount),
    samples: samples.sort((a, b) => a.frame - b.frame),
  };
}

async function probe(file, signal) {
  const { stdout } = await exec(
    "ffprobe",
    [
      "-v",
      "error",
      "-protocol_whitelist",
      "file",
      "-format_whitelist",
      "mov",
      "-show_entries",
      "stream=codec_type,codec_name,width,height,avg_frame_rate,nb_frames,duration,start_time",
      "-of",
      "json",
      file,
    ],
    { signal, timeout: 10_000, maxBuffer: 128 * 1024 },
  );
  return JSON.parse(stdout).streams;
}

const decode = [
  "-nostdin",
  "-hide_banner",
  "-nostats",
  "-filter_threads",
  "1",
  "-filter_complex_threads",
  "1",
];
const mov = [
  "-protocol_whitelist",
  "file",
  "-format_whitelist",
  "mov",
  "-threads",
  "2",
];

// Measure the combined timeline at the same frame-aligned cuts and levels as the Player.
// A preview only estimates the mix; for an export we instead decode the actual AAC stream.
async function levels(clips, signal) {
  if (!clips.length) return { status: "absent" };
  const args = [...decode];
  const graph = [];
  for (const [i, { file, trim, length, start, volume }] of clips.entries()) {
    args.push(
      ...mov,
      "-ss",
      String(trim / FPS),
      "-t",
      String(length / FPS),
      "-vn",
      "-i",
      file,
    );
    graph.push(
      "[" +
        i +
        ":a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo," +
        "atrim=end_sample=" +
        length * (AUDIO_RATE / FPS) +
        ",asetpts=PTS-STARTPTS,volume=" +
        volume +
        ",adelay=" +
        start * (AUDIO_RATE / FPS) +
        "S:all=1[a" +
        i +
        "]",
    );
  }
  const tracks = clips.map((_, i) => "[a" + i + "]").join("");
  graph.push(
    tracks +
      "amix=inputs=" +
      clips.length +
      ":normalize=0,astats=metadata=0:reset=0[qa]",
  );
  args.push(
    "-filter_complex",
    graph.join(";"),
    "-map",
    "[qa]",
    "-f",
    "null",
    "-",
  );
  const { stderr } = await exec("ffmpeg", args, {
    signal,
    timeout: 30_000,
    maxBuffer: 512 * 1024,
  });
  const stats = stderr.split("] Overall").at(-1);
  const peak = Number(
    stats
      .match(/Peak level dB:\s*([-.\d]+|-inf)\s/i)?.[1]
      ?.replace("-inf", "-Infinity"),
  );
  const rms = Number(
    stats
      .match(/RMS level dB:\s*([-.\d]+|-inf)\s/i)?.[1]
      ?.replace("-inf", "-Infinity"),
  );
  const samples = Number(stats.match(/Number of samples:\s*(\d+)/)?.[1]);
  if (!samples || Number.isNaN(peak) || Number.isNaN(rms))
    return { status: "unavailable" };
  return {
    status: "measured",
    durationMs: Math.round((samples * 1000) / AUDIO_RATE),
    silent: peak === -Infinity,
    peakDb: Number.isFinite(peak) ? Number(peak.toFixed(2)) : null,
    rmsDb: Number.isFinite(rms) ? Number(rms.toFixed(2)) : null,
  };
}

async function previewAudio(snapshot, data, total, signal) {
  const clips = [];
  const files = new Map();
  const add = async (clip, length, start) => {
    if (!clip?.volume || start >= total) return;
    const file = path.join(data, "uploads", path.basename(clip.url));
    if (!files.has(file)) {
      const streams = await probe(file, signal);
      files.set(
        file,
        streams.some((s) => s.codec_type === "audio"),
      );
    }
    if (!files.get(file)) return;
    clips.push({
      file,
      trim: toFrames(clip.trim),
      start,
      length: Math.min(length, total - start),
      volume: clip.volume,
    });
  };
  let offset = 0;
  for (const scene of snapshot.scenes) {
    const length = toFrames(scene.duration);
    await add(scene.video, length, offset);
    offset += length;
  }
  const audio = snapshot.audio;
  if (audio) await add(audio, toFrames(audio.duration), toFrames(audio.start));
  return levels(clips, signal);
}

const SIDE = 96;
const pixelsPerFrame = SIDE * SIDE;

async function luminance(samples, { file, frames, signal }) {
  const args = [...decode, "-v", "error", "-xerror"];
  if (file) args.push(...mov, "-i", file);
  else
    args.push(
      "-protocol_whitelist",
      "pipe",
      "-threads",
      "1",
      "-f",
      "mjpeg",
      "-i",
      "pipe:0",
    );
  const select = file
    ? "select=" + samples.map((s) => "eq(n\\," + s.frame + ")").join("+") + ","
    : "";
  args.push(
    "-map",
    "0:v:0",
    "-an",
    "-vf",
    select + "scale=96:96:flags=area,format=gray",
    "-fps_mode",
    "passthrough",
    "-threads",
    "1",
    "-f",
    "rawvideo",
    "pipe:1",
  );
  const run = exec("ffmpeg", args, {
    signal,
    encoding: "buffer",
    timeout: 60_000,
    maxBuffer: 1024 * 1024,
  });
  if (!file) {
    run.child.stdin.on("error", () => {}); // A failed decoder can close its pipe first.
    run.child.stdin.end(Buffer.concat(frames));
  }
  const { stdout } = await run;
  if (stdout.length !== pixelsPerFrame * samples.length)
    throw new InputError(
      "Не все контрольные кадры декодировались. Проверь исходники.",
    );
  return samples.map((sample, index) => {
    const pixels = stdout.subarray(
      index * pixelsPerFrame,
      (index + 1) * pixelsPerFrame,
    );
    let sum = 0,
      squared = 0,
      max = 0;
    for (const p of pixels) {
      sum += p;
      squared += p * p;
      if (p > max) max = p;
    }
    const mean = sum / pixels.length;
    return {
      ...sample,
      luma: Number(mean.toFixed(1)),
      maxLuma: max,
      contrast: Number(
        Math.sqrt(Math.max(0, squared / pixels.length - mean ** 2)).toFixed(1),
      ),
    };
  });
}

export function findings(snapshot, metrics, layouts = new Map()) {
  const issues = [];
  const seen = new Set();
  function add(code, message, scene) {
    const key = code + ":" + (scene ?? "");
    if (seen.has(key)) return;
    seen.add(key);
    issues.push({
      code,
      ...(scene ? { scene } : {}),
      message: scene ? "Сцена " + scene + " · " + message : message,
    });
  }
  for (const { scene, frame, maxLuma, contrast } of metrics.samples) {
    if (maxLuma < 10)
      add("black-frame", "контрольный кадр почти чёрный.", scene);
    else if (contrast < 1.2)
      add("flat-frame", "контрольный кадр почти однотонный.", scene);
    const layout = layouts.get(frame);
    if (layout?.titleOutside)
      add("title-overflow", "текст выходит за границы кадра.", scene);
    if (layout?.captionOutside)
      add("caption-overflow", "субтитры выходят за границы кадра.", scene);
    if (layout?.captionTiny)
      add(
        "caption-size",
        "мелкие субтитры: меньше 2,5% короткой стороны кадра.",
        scene,
      );
    if (layout?.titleTiny)
      add(
        "title-size",
        "мелкий заголовок: меньше 2,5% короткой стороны кадра.",
        scene,
      );
    if (layout?.collision)
      add(
        "title-caption-collision",
        "заголовок накладывается на субтитры.",
        scene,
      );
    if (layout?.fontMissing)
      add("font-missing", "не загрузился шрифт Manrope.");
  }
  const captions =
    snapshot.captionStyle === "off" ? [] : (snapshot.captions ?? []);
  for (const [i, c] of captions.entries()) {
    if (c.endMs > metrics.durationMs + 1)
      add("caption-overflow", "Субтитры продолжаются после окончания ролика.");
    if (i && c.startMs < captions[i - 1].endMs - 50)
      add(
        "caption-overlap",
        "Таймкоды субтитров пересекаются больше чем на 50 мс.",
      );
    if (c.text.trim().length > Math.max(12, (c.endMs - c.startMs) * 0.025))
      add("caption-density", "У части субтитров больше 25 символов в секунду.");
  }
  const music = snapshot.audio;
  const expected =
    music?.volume > 0 && toFrames(music.start) < metrics.frameCount;
  if (music?.volume > 0 && !expected)
    add("audio-outside", "Аудиодорожка начинается за пределами ролика.");
  const { audio } = metrics;
  if (audio.status === "unavailable")
    add("audio-unavailable", "Не удалось измерить уровень звука.");
  if (audio.status === "absent" && expected)
    add("missing-audio", "В ролике отсутствует выбранная аудиодорожка.");
  if (audio.status === "measured") {
    if (audio.silent || audio.rmsDb < -45)
      add(
        "quiet-audio",
        audio.silent
          ? "Звуковая дорожка без слышимого сигнала."
          : "Средний уровень звука ниже −45 дБFS.",
      );
    if (audio.peakDb != null && audio.peakDb >= -0.1)
      add(
        "loud-audio",
        "Пик звука близок к 0 дБFS или выше. Проверь перегрузку.",
      );
    if (expected) {
      const end = Math.min(
        metrics.frameCount,
        toFrames(music.start) + toFrames(music.duration),
      );
      if (audio.durationMs + 120 < toMs(end))
        add("audio-short", "Дорожка заканчивается раньше выбранного отрезка.");
    }
  }
  return { metrics, issues, warnings: issues.map((issue) => issue.message) };
}

export async function reviewPreview({
  plan,
  snapshot,
  data,
  frames,
  layouts,
  signal,
}) {
  const samples = await luminance(plan.samples, { frames, signal });
  const audio = await previewAudio(
    snapshot,
    data,
    plan.frameCount,
    signal,
  ).catch(() => {
    signal.throwIfAborted();
    return { status: "unavailable" };
  });
  const metrics = {
    ...plan,
    checkedFrames: samples.length,
    samples,
    audio,
    layoutFrames: samples.filter((s) => layouts.has(s.frame)).length,
    source: "preview",
  };
  const result = findings(snapshot, metrics, layouts);
  if (metrics.layoutFrames !== samples.length)
    result.warnings.push("Проверка вёрстки доступна не для всех кадров.");
  return { ...result, frames };
}

export async function verifyExport({ snapshot, file, signal }) {
  const plan = inspectionPlan(snapshot);
  const streams = await probe(file, signal);
  const video = streams.find((item) => item.codec_type === "video");
  const audioTrack = streams.find((item) => item.codec_type === "audio");
  const [num, den] = (video?.avg_frame_rate ?? "").split("/").map(Number);
  if (
    video?.codec_name !== "h264" ||
    video.width !== plan.width ||
    video.height !== plan.height ||
    num / den !== plan.fps ||
    Number(video.nb_frames) !== plan.frameCount ||
    !Number.isFinite(Number(video.duration)) ||
    Math.abs(Number(video.duration) * FPS - plan.frameCount) > 0.5
  )
    throw new InputError(
      "MP4 не совпал с проектом по размеру, частоте или числу кадров. Запусти экспорт повторно.",
    );
  if (
    (audioTrack && audioTrack.codec_name !== "aac") ||
    (!audioTrack &&
      snapshot.audio?.volume > 0 &&
      toFrames(snapshot.audio.start) < plan.frameCount)
  )
    throw new InputError(
      "MP4 не содержит ожидаемый звук AAC. Проверь аудиодорожку.",
    );
  const samples = await luminance(plan.samples, { file, signal });
  const audio = await levels(
    audioTrack
      ? [{ file, length: plan.frameCount, trim: 0, start: 0, volume: 1 }]
      : [],
    signal,
  );
  const metrics = {
    ...plan,
    durationMs: Math.round(Number(video.duration) * 1000),
    checkedFrames: samples.length,
    samples,
    audio,
    source: "export",
  };
  const result = findings(snapshot, metrics);
  if (
    audioTrack &&
    Math.abs(Number(audioTrack.start_time) - Number(video.start_time)) > 0.12
  )
    result.warnings.push(
      "Начала аудио и видео расходятся более чем на 120 мс.",
    );
  if (audioTrack && Number(audioTrack.duration) > Number(video.duration) + 0.12)
    result.warnings.push("Аудиодорожка длиннее видео более чем на 120 мс.");
  return result;
}
