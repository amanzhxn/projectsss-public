import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { InputError } from "./media.mjs";
import {
  analyzeReference,
  referenceSheet,
  unreadableReference,
} from "./reference-analysis.mjs";

const run = promisify(execFile);
export const attachmentInput = z
  .array(
    z.object({ id: z.string().uuid(), reference: z.boolean().default(false) }),
  )
  .max(6)
  .default([])
  .refine((items) => new Set(items.map((x) => x.id)).size === items.length);

export function ownedAttachments(db, owner, items) {
  const lookup = db.prepare(
    "SELECT id,name,url,kind,duration FROM assets WHERE id=? AND owner=?",
  );
  return items.map(({ id, reference }) => {
    const asset = lookup.get(id, owner);
    if (!asset || !["image", "video", "audio"].includes(asset.kind))
      throw new InputError(
        "Выберите фото, видео или аудио из своей медиатеки.",
      );
    return { ...asset, reference };
  });
}

export async function analyzeAttachments(
  data,
  assets,
  signal,
  report,
  { technique = false, shareReferenceFrames = false, vision = true } = {},
) {
  const images = [],
    descriptions = [];
  const references = [],
    referenceImages = [];
  for (const [i, asset] of assets.entries()) {
    const video = asset.kind === "video";
    const file = path.join(data, "uploads", path.basename(asset.url));
    const input = [
      "-nostdin",
      "-hide_banner",
      "-protocol_whitelist",
      "file",
      "-threads",
      "2",
      "-i",
      file,
      "-an",
      "-sn",
      "-dn",
    ];
    const number = i + 1;
    const description = {
      number,
      kind: asset.kind,
      reference: asset.reference,
      duration: asset.duration,
    };
    try {
      if (technique && video && asset.reference) {
        report("FFmpeg · разбираю монтаж видео-референса №" + number);
        const facts = await analyzeReference(
          file,
          asset,
          number,
          signal,
          audioProfile,
        ).catch(() => {
          signal.throwIfAborted();
          return unreadableReference(asset, number);
        });
        references.push(facts);
        if (shareReferenceFrames && vision && facts.status === "measured") {
          try {
            const { image, seconds } = await referenceSheet(
              file,
              facts,
              signal,
            );
            description.visualIndex = images.length + 1;
            description.seconds = seconds;
            images.push(image);
            referenceImages.push(image);
          } catch {
            signal.throwIfAborted();
            facts.warnings.push(
              "Сетка кадров недоступна; использованы локальные замеры.",
            );
          }
        }
        descriptions.push(description);
        continue;
      }
      if (asset.kind === "audio") {
        report(
          "FFmpeg · измеряю акценты и уровень звука · " +
            number +
            " из " +
            assets.length,
        );
        const { stdout } = await run(
          "ffmpeg",
          [
            "-nostdin",
            "-v",
            "error",
            "-protocol_whitelist",
            "file",
            "-threads",
            "2",
            "-i",
            file,
            "-t",
            "300",
            "-map",
            "0:a:0",
            "-vn",
            "-sn",
            "-dn",
            "-ac",
            "1",
            "-ar",
            "8000",
            "-f",
            "s16le",
            "pipe:1",
          ],
          { encoding: "buffer", timeout: 25000, maxBuffer: 5000000, signal },
        );
        descriptions.push({ ...description, ...audioProfile(stdout) });
        continue;
      }
      const attachVisual =
        vision && (!technique || !asset.reference || shareReferenceFrames);
      if (attachVisual) {
        description.visualIndex = images.length + 1;
        report(
          (video ? "Собираю сетку из 12 кадров" : "Готовлю фотографию") +
            " · " +
            number +
            " из " +
            assets.length,
        );
        const filter = video
          ? "fps=12/" +
            asset.duration +
            ":round=near,scale=336:480:force_original_aspect_ratio=decrease,pad=336:480:(ow-iw)/2:(oh-ih)/2,tile=4x3:padding=3"
          : "scale=1280:1280:force_original_aspect_ratio=decrease";
        const { stdout } = await run(
          "ffmpeg",
          [
            ...input,
            "-v",
            "error",
            "-vf",
            filter,
            "-frames:v",
            "1",
            "-q:v",
            "4",
            "-f",
            "image2pipe",
            "-vcodec",
            "mjpeg",
            "pipe:1",
          ],
          { encoding: "buffer", maxBuffer: 3000000, signal, timeout: 20000 },
        );
        if (!stdout.length) throw Error("no frame");
        images.push(stdout);
        if (technique && asset.reference) referenceImages.push(stdout);
      }
      if (video) {
        if (attachVisual)
          description.seconds = Array.from({ length: 12 }, (_, n) =>
            Number((((n + 0.5) * asset.duration) / 12).toFixed(2)),
          );
        report("Ищу смены планов · " + number + " из " + assets.length);
        const { stderr } = await run(
          "ffmpeg",
          [
            ...input,
            "-vf",
            "scale=240:-2,select=gt(scene\\,0.28),showinfo",
            "-f",
            "null",
            "-",
          ],
          { signal, timeout: 25000, maxBuffer: 4194304 },
        );
        const cuts = [...stderr.matchAll(/pts_time:\s*([\d.]+)/g)].map((m) =>
          Number(m[1]),
        );
        description.cutCount = cuts.length;
        description.cutSeconds = cuts.slice(0, 80);
      }
      descriptions.push(description);
    } catch (err) {
      signal.throwIfAborted();
      throw new InputError(
        "Не удалось подготовить вложение №" +
          number +
          ". Попробуйте другой файл или более короткий клип.",
      );
    }
  }
  return { images, descriptions, references, referenceImages };
}

export function mediaForScene({ source, trim }, assets, duration) {
  if (!source) return {};
  const asset = assets[source - 1];
  if (!asset || asset.reference || asset.kind === "audio")
    throw new InputError(
      "Агент выбрал недоступный исходник или референс. Уточните задачу.",
    );
  if (asset.kind === "image") return { image: asset.url, video: null };
  const last = Math.round(asset.duration * 30) - Math.round(duration * 30);
  if (last < 0)
    throw new InputError(
      "Агент предложил сцену длиннее видео. Попросите укоротить её.",
    );
  const start = Math.round((trim ?? 0) * 30);
  if (start > last)
    throw new InputError(
      "Обрезка выходит за границы видео. Уточните начало и длительность сцены.",
    );
  return {
    image: null,
    video: {
      url: asset.url,
      trim: start / 30,
      volume: 1,
    },
  };
}

export const claudeImage = (buffer) => ({
  type: "image",
  source: {
    type: "base64",
    media_type: "image/jpeg",
    data: buffer.toString("base64"),
  },
});

// 40 ms RMS windows. Peaks are onset candidates, not a BPM estimate or transcript.
export function audioProfile(pcm) {
  if (pcm.length < 2) throw new InputError("Пустая аудиодорожка.");
  const windows = [];
  let peak = 0,
    total = 0;
  for (let i = 0; i + 1 < pcm.length; i += 640) {
    let energy = 0,
      count = 0;
    for (let j = i; j < Math.min(pcm.length - 1, i + 640); j += 2) {
      const x = pcm.readInt16LE(j) / 32768;
      energy += x * x;
      count++;
      peak = Math.max(peak, Math.abs(x));
    }
    total += energy;
    windows.push(Math.sqrt(energy / count));
  }
  const db = (value) =>
    value === 0 ? null : Math.round(200 * Math.log10(value)) / 10;
  const candidates = [];
  let floor = windows[0],
    last = -10;
  for (let i = 1; i < windows.length; i++) {
    const level = windows[i];
    if (
      i - last >= 5 &&
      level >= 0.012 &&
      level > floor * 1.9 &&
      level > windows[i - 1] * 1.3
    ) {
      candidates.push({ i, strength: level - floor });
      last = i;
    }
    floor = 0.83 * floor + 0.17 * level;
  }
  return {
    peakDb: db(peak),
    rmsDb: db(Math.sqrt(total / Math.floor(pcm.length / 2))),
    accentSeconds: candidates
      .sort((a, b) => b.strength - a.strength)
      .slice(0, 96)
      .sort((a, b) => a.i - b.i)
      .map(({ i }) => (i * 40) / 1000),
  };
}

export function soundtrackFor(spec, assets, scenes) {
  if (!spec) return undefined;
  const source = assets[spec.source - 1];
  if (!source || source.reference || source.kind !== "audio")
    throw new InputError(
      "Для soundtrack нужен собственный аудиоисходник, не референс.",
    );
  const length = scenes.reduce((n, s) => n + Math.round(s.duration * 30), 0);
  const start = Math.round(spec.start * 30),
    trim = Math.round(spec.trim * 30);
  const duration = Math.min(
    length - start,
    Math.round(source.duration * 30) - trim,
  );
  if (duration < 1)
    throw new InputError("Аудио выходит за пределы ролика или источника.");
  return {
    url: source.url,
    start: start / 30,
    trim: trim / 30,
    duration: duration / 30,
    volume: spec.volume,
  };
}

// Only for new, image-based montages requesting synchronisation. Preserve all
// source trims, the total frame count, and each scene's legal duration.
export function alignCuts(scenes, track, profile, message) {
  if (
    !track?.volume ||
    !profile?.accentSeconds?.length ||
    !/под (?:бит|ритм|музык)|в (?:бит|ритм|такт)|синхрон|on (?:the )?beat|sync/iu.test(
      message,
    ) ||
    /(?:не |без )(?:синхрон|подгон|меняй (?:длительност|тайминг))|(?:по|кажд\p{L}*)\s+\d+\s*с/iu.test(
      message,
    )
  )
    return [];
  const accents = profile.accentSeconds
    .filter((t) => t >= track.trim && t < track.trim + track.duration)
    .map((t) => Math.round((t - track.trim + track.start) * 30));
  let start = 0;
  const fixes = [];
  for (let i = 0; i < scenes.length - 1; i++) {
    const a = scenes[i],
      b = scenes[i + 1],
      x = Math.round(a.duration * 30),
      y = Math.round(b.duration * 30);
    const cut = start + x;
    start = cut;
    if (a.video || b.video) continue;
    const nearby = accents
      .filter((t) => Math.abs(t - cut) <= 5)
      .sort((u, v) => Math.abs(u - cut) - Math.abs(v - cut));
    if (!nearby.length) continue;
    const delta = nearby[0] - cut;
    if (
      !delta ||
      Math.min(x + delta, y - delta) < 30 ||
      Math.max(x + delta, y - delta) > 300
    )
      continue;
    a.duration = (x + delta) / 30;
    b.duration = (y - delta) / 30;
    start += delta;
    fixes.push(
      "Склейка " +
        (i + 1) +
        " → " +
        (i + 2) +
        " перенесена на звуковой акцент " +
        (start / 30).toFixed(2) +
        " с.",
    );
  }
  return fixes;
}
export const claudeContent = (text, images) => [
  ...images.map(claudeImage),
  { type: "text", text },
];
