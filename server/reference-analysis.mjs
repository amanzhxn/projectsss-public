import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { inspect } from "./media.mjs";

const exec = promisify(execFile);
export const referenceSeconds = 90;
export const referenceLimit = 4;
const fps = 8;
const side = 64;
const pixels = side * side;
const bytes = pixels * 3;
const round = (n, places = 2) => Number(n.toFixed(places));
const median = (items) => {
  if (!items.length) return null;
  const values = [...items].sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  return values.length % 2
    ? values[middle]
    : (values[middle - 1] + values[middle]) / 2;
};
const input = (file, length) => [
  "-nostdin",
  "-hide_banner",
  "-protocol_whitelist",
  "file",
  "-threads",
  "2",
  "-t",
  String(length),
  "-i",
  file,
];
const options = (signal, maxBuffer = 384 * 1024) => ({
  signal,
  maxBuffer,
  timeout: 30_000,
  windowsHide: true,
});

function sample(raw, offset) {
  const gray = new Uint8Array(pixels);
  let luma = 0,
    squares = 0,
    saturation = 0,
    warmth = 0;
  for (let i = 0; i < pixels; i++) {
    const at = offset + i * 3;
    const r = raw[at],
      g = raw[at + 1],
      b = raw[at + 2];
    const y = (r * 54 + g * 183 + b * 19) >> 8;
    luma += y;
    squares += y * y;
    saturation += Math.max(r, g, b) - Math.min(r, g, b);
    warmth += r - b;
    gray[i] = y;
  }
  return {
    gray,
    luma: luma / pixels / 255,
    contrast:
      Math.sqrt(Math.max(0, squares / pixels - (luma / pixels) ** 2)) / 255,
    saturation: saturation / pixels / 255,
    warmth: warmth / pixels / 255,
  };
}

function distance(a, b, scale = 1, dx = 0, dy = 0) {
  let total = 0,
    count = 0;
  const center = (side - 1) / 2;
  for (let y = 8; y < side - 8; y += 2)
    for (let x = 8; x < side - 8; x += 2) {
      const u = Math.round(center + (x - center) / scale + dx);
      const v = Math.round(center + (y - center) / scale + dy);
      if (u < 0 || u >= side || v < 0 || v >= side) continue;
      total += Math.abs(a.gray[v * side + u] - b.gray[y * side + x]);
      count++;
    }
  return total / count / 255;
}

function regionDifference(a, b) {
  const values = [];
  for (let ty = 1; ty < 4; ty++)
    for (let tx = 0; tx < 4; tx++) {
      let total = 0;
      for (let y = ty * 16; y < (ty + 1) * 16; y += 2)
        for (let x = tx * 16; x < (tx + 1) * 16; x += 2)
          total += Math.abs(a.gray[y * side + x] - b.gray[y * side + x]);
      values.push(total / (64 * 255));
    }
  values.sort((x, y) => y - x);
  return (values[0] + values[1] + values[2] * 0.5) / 2.5;
}

// A cue, not a tracking claim: compare radial rescaling with a small
// translation. Panels expanding on screen can generate the same signal.
function scaleCue(a, b, baseline) {
  if (
    baseline < 0.045 ||
    baseline > 0.33 ||
    Math.min(a.contrast, b.contrast) < 0.07
  )
    return null;
  const move = Math.min(
    baseline,
    ...[-3, 0, 3].flatMap((dx) =>
      [-3, 0, 3].map((dy) => distance(a, b, 1, dx, dy)),
    ),
  );
  const fits = [0.83, 0.91, 1.08, 1.18].map((scale) => ({
    scale,
    error: distance(a, b, scale),
  }));
  const best = fits.sort((x, y) => x.error - y.error)[0];
  return best.error + 0.026 < move && best.error < move * 0.72
    ? best.scale > 1
      ? "push"
      : "pull"
    : null;
}

function spaced(entries, minGap, limit) {
  const chosen = [];
  for (const entry of [...entries].sort((a, b) => b.strength - a.strength))
    if (chosen.every((item) => Math.abs(item.at - entry.at) >= minGap)) {
      chosen.push(entry);
      if (chosen.length >= limit) break;
    }
  return chosen.sort((a, b) => a.at - b.at);
}

export function measureSamples(raw, cuts) {
  const frames = [];
  for (let start = 0; start + bytes <= raw.length; start += bytes)
    frames.push(sample(raw, start));
  if (frames.length < 2)
    throw Error("Reference sampling yielded too few frames");
  const motion = [],
    flashes = [],
    zoom = [],
    local = [];
  for (let i = 1; i < frames.length; i++) {
    const at = i / fps;
    const a = frames[i - 1],
      b = frames[i],
      c = frames[i + 1];
    const strength = distance(a, b);
    const nearCut = cuts.some((cut) => Math.abs(cut - at) <= 0.25);
    if (
      c &&
      b.luma - Math.max(a.luma, c.luma) > 0.18 &&
      Math.abs(a.luma - c.luma) < 0.09
    )
      flashes.push({ at, strength: b.luma - Math.max(a.luma, c.luma) });
    if (nearCut) continue;
    if (strength > 0.075) motion.push({ at, strength });
    const regional = regionDifference(a, b);
    if (regional > 0.048 && regional > strength * 1.3)
      local.push({ at, strength: regional });
    if (Math.abs(a.luma - b.luma) < 0.16) {
      const direction = scaleCue(a, b, strength);
      if (direction) zoom.push({ at, direction, strength });
    }
  }
  const aggregate = (key) => round(median(frames.map((f) => f[key])), 3);
  const changes = spaced(local, 0.38, 120);
  const inner = changes.filter(
    (p) => p.at > 0.35 && p.at < frames.length / fps - 1.25,
  );
  const gaps = inner.slice(1).map((item, i) => item.at - inner[i].at);
  const interval = gaps.length >= 3 ? median(gaps) : null;
  return {
    samples: frames.length,
    motionPeaks: spaced(motion, 0.45, 16).map((p) => round(p.at, 3)),
    flashSeconds: spaced(flashes, 0.3, 16).map((p) => round(p.at, 3)),
    zoomCandidates: spaced(zoom, 0.45, 12).map(({ at, direction }) => ({
      at: round(at, 3),
      direction,
    })),
    visualChangeSeconds: changes.slice(0, 48).map((x) => round(x.at, 3)),
    visualChangeCount: changes.length,
    medianChangeSeconds: interval === null ? null : round(interval),
    tone: {
      luma: aggregate("luma"),
      contrast: aggregate("contrast"),
      saturation: aggregate("saturation"),
      warmth: aggregate("warmth"),
    },
  };
}

export function unreadableReference(asset, number) {
  return {
    number,
    status: "unavailable",
    duration: asset.duration,
    analyzedSeconds: 0,
    width: null,
    height: null,
    cutSeconds: [],
    medianShotSeconds: null,
    motionPeaks: [],
    flashSeconds: [],
    audio: { status: "unavailable", accentSeconds: [] },
    warnings: [
      "Не удалось измерить этот референс. Он не участвовал в выборе приёмов.",
    ],
  };
}

export async function analyzeReference(
  file,
  asset,
  number,
  signal,
  getAudioProfile,
) {
  const length = Math.min(referenceSeconds, asset.duration);
  const probe = await inspect(file, { signal });
  const visual = probe.streams.find((s) => s.codec_type === "video");
  if (!visual?.width || !visual.height) throw Error("Reference has no video");
  const limit = ["-sn", "-dn"];
  const base = input(file, length);
  const { stdout } = await exec(
    "ffmpeg",
    [
      ...base,
      ...limit,
      "-v",
      "error",
      "-an",
      "-map",
      "0:v:0",
      "-filter_threads",
      "1",
      "-vf",
      "fps=" +
        fps +
        ":start_time=0,scale=" +
        side +
        ":" +
        side +
        ":flags=area,format=rgb24",
      "-threads",
      "1",
      "-pix_fmt",
      "rgb24",
      "-f",
      "rawvideo",
      "pipe:1",
    ],
    { ...options(signal, 12 * 1024 * 1024), encoding: "buffer" },
  );
  const warnings = [];
  let cuts = [],
    cutsMeasured = false;
  try {
    const { stderr } = await exec(
      "ffmpeg",
      [
        ...base,
        ...limit,
        "-an",
        "-map",
        "0:v:0",
        "-filter_threads",
        "1",
        "-vf",
        "scale=192:-2,select=gt(scene\\,0.27),showinfo",
        "-f",
        "null",
        "-",
      ],
      options(signal, 2 * 1024 * 1024),
    );
    cuts = [...stderr.matchAll(/pts_time:\s*([\d.]+)/g)]
      .map((m) => Number(m[1]))
      .filter(
        (t, i, all) =>
          t > 0 && t < length && (i === 0 || t - all[i - 1] > 0.18),
      );
    cutsMeasured = true;
  } catch {
    signal.throwIfAborted();
    warnings.push("Смены планов не измерены. Возможны пропущенные склейки.");
  }
  const visualStats = measureSamples(stdout, cuts);
  if (asset.duration > length)
    warnings.push("Разобраны первые " + length + " с, а не весь файл.");
  let audio = { status: "absent", accentSeconds: [] };
  if (probe.streams.some((s) => s.codec_type === "audio")) {
    try {
      const { stdout: pcm } = await exec(
        "ffmpeg",
        [
          ...base,
          ...limit,
          "-v",
          "error",
          "-map",
          "0:a:0",
          "-vn",
          "-ac",
          "1",
          "-ar",
          "8000",
          "-f",
          "s16le",
          "pipe:1",
        ],
        { ...options(signal, 2 * 1024 * 1024), encoding: "buffer" },
      );
      const profile = getAudioProfile(pcm);
      audio = {
        status: "measured",
        ...profile,
        accentSeconds: profile.accentSeconds.slice(0, 32),
        cutAccents: cuts
          .filter((t) =>
            profile.accentSeconds.some((a) => Math.abs(a - t) <= 0.09),
          )
          .slice(0, 24)
          .map((t) => round(t, 3)),
      };
    } catch {
      signal.throwIfAborted();
      audio = { status: "unavailable", accentSeconds: [] };
      warnings.push("Не удалось измерить звуковые акценты.");
    }
  }
  const intervals = [0, ...cuts, length]
    .slice(1)
    .map((x, i) => x - (i === 0 ? 0 : cuts[i - 1]));
  return {
    number,
    status: "measured",
    duration: asset.duration,
    analyzedSeconds: round(length, 3),
    width: visual.width,
    height: visual.height,
    sampleFps: fps,
    cutSeconds: cuts.slice(0, 64).map((time) => round(time, 3)),
    cutCount: cuts.length,
    cutsMeasured,
    medianShotSeconds: cuts.length ? round(median(intervals)) : null,
    ...visualStats,
    audio,
    warnings,
  };
}

export async function referenceSheet(file, facts, signal) {
  const last = facts.samples - 1;
  const grid = [];
  function add(index) {
    index = Math.min(last, Math.max(0, Math.round(index)));
    if (grid.length < 12 && !grid.includes(index)) grid.push(index);
  }
  const first = [0.33, 0.8, 1.35];
  for (const t of first) add(t * fps);
  for (let i = 1; i <= 5; i++) add((i * last) / 5);
  const hint = [
    ...facts.visualChangeSeconds,
    ...facts.motionPeaks,
    ...facts.cutSeconds,
    ...facts.flashSeconds,
  ].find((t) => t >= 1.8 && t <= facts.analyzedSeconds * 0.86);
  if (hint !== undefined)
    for (const offset of [-0.125, 0.25, 0.625]) add((hint + offset) * fps);
  for (let i = 0; i < 12; i++) add((i * last) / 11);
  grid.sort((a, b) => a - b);
  const selector = grid.map((index) => "eq(n\\," + index + ")").join("+");
  const { stdout } = await exec(
    "ffmpeg",
    [
      ...input(file, facts.analyzedSeconds),
      "-an",
      "-sn",
      "-dn",
      "-v",
      "error",
      "-filter_threads",
      "1",
      "-vf",
      "fps=" +
        fps +
        ":start_time=0,select=" +
        selector +
        ",scale=224:320:force_original_aspect_ratio=decrease,pad=224:320:(ow-iw)/2:(oh-ih)/2,tile=4x3:nb_frames=" +
        grid.length +
        ":padding=3",
      "-frames:v",
      "1",
      "-q:v",
      "4",
      "-threads",
      "1",
      "-vcodec",
      "mjpeg",
      "-f",
      "image2pipe",
      "pipe:1",
    ],
    { ...options(signal, 2 * 1024 * 1024), encoding: "buffer" },
  );
  if (!stdout.length) throw Error("No reference sheet");
  return { image: stdout, seconds: grid.map((i) => round(i / fps, 3)) };
}
