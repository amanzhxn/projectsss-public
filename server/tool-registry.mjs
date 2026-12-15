import { existsSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { model, python } from "./speech-paths.mjs";
import { InputError, mediaCapabilities } from "./media.mjs";
const count = z.number().int().nonnegative();
const shots = z.object({ count: count.max(12) });
const frame = z.custom(Buffer.isBuffer);
const mode = z.enum(["fast", "professional", "masterpiece"]);

// This is an allow-list of typed, server-owned invocations. The model emits
// declarative plan fields only; it cannot supply callbacks, commands or URLs.
const catalog = {
  inspect: {
    label: "FFmpeg · разбор материалов",
    guide:
      "Выбор по attachments: фото → кадр, видео → 12 кадров и склейки, аудио → акценты и уровни. Проверь duration, reference и visualIndex.",
    input: z.object({ count: count.max(6) }),
    output: z.object({
      images: z.array(frame).max(6),
      descriptions: z
        .array(
          z.object({
            number: count,
            kind: z.enum(["audio", "video", "image"]),
          }),
        )
        .max(6),
    }),
    detail: (r) => r.descriptions.length + " материалов",
    timeout: 300000,
  },
  director: {
    label: "AI · режиссура",
    guide:
      "Новый проект → scenes, текущий → edits. Проверь схему, длительность и номера; при отказе исправляй конкретные поля.",
    input: z.object({ quality: mode, attempt: count.max(2) }),
    output: z.string().min(1).max(131072),
    detail: () => "Получен ответ модели",
    timeout: 450000,
  },
  commons: {
    label: "Wikimedia Commons",
    guide:
      "imageQuery → лицензированный снимок. Не передавай частные данные. Если снимка нет, используй графику или текст.",
    input: shots,
    output: z.array(z.object({ index: count })).max(12),
    detail: (r) =>
      r.filter((p) => p.url).length + " из " + r.length + " снимков",
    timeout: 120000,
  },
  whisper: {
    label: "Whisper · речь",
    guide:
      "Локальные таймкоды из звука видеосцен, затем дорожки. Не заменяй готовые субтитры. Без речи ничего не выдумывай.",
    input: shots,
    output: z.string().max(300),
    detail: (r) => r,
    timeout: 620000,
  },
  hyperframes: {
    label: "HyperFrames · GSAP",
    guide:
      "graphic → локальная анимация на свободном фоне. Без HTML и команд. Сверь длительность, иначе останется Remotion.",
    input: shots,
    output: z.array(z.object({ index: count, kind: z.string() })).max(12),
    detail: (r, s) => r.length + " из " + s.count + " клипов",
    timeout: 12 * 190000,
  },
  timeline: {
    label: "Монтажный лист",
    guide:
      "Сверь покадровый хронометраж, длину строк, повторы и субтитры. Не сокращай прямые цитаты.",
    input: shots,
    output: z.object({
      totalFrames: count.positive(),
      animated: count,
      fixes: z.array(z.string()),
    }),
    detail: (r) => r.totalFrames + " кадров",
    timeout: 5000,
  },
  preview: {
    label: "Remotion · проверка кадров",
    guide:
      "Реальные выборочные кадры и анализ звука после монтажа. Различай замеры и предположения. Экспорт только после применения.",
    input: z.object({ quality: mode, pass: count.min(1).max(3) }),
    output: z.object({
      metrics: z.record(z.string(), z.unknown()),
      warnings: z.array(z.string()),
      frames: z.array(frame).optional(),
      issues: z.array(z.object({ code: z.string() })).optional(),
    }),
    detail: (r) => r.warnings.length + " замечаний",
    timeout: 240000,
  },
  critic: {
    label: "AI · проверка результата",
    guide:
      "Запрос + замеры + разрешённые кадры → ограниченные визуальные поправки. Не меняй содержание; проверь повторно.",
    input: z.object({ images: count.max(6), pass: count.min(1).max(2) }),
    output: z.string().min(1).max(32768),
    detail: (_r, i) =>
      i.images ? "Проверка по кадрам" : "Проверка по замерам",
    timeout: 300000,
  },
};

export async function availability({
  root,
  previewProject,
  direction,
  webImages,
  autoWhisper,
  quality,
}) {
  const { ffmpeg, ffprobe } = await mediaCapabilities();
  const media = ffmpeg && ffprobe;
  const has = (...parts) => existsSync(path.join(root, ...parts));
  return {
    inspect: media,
    director: true,
    commons: webImages && media,
    whisper: !!(
      autoWhisper &&
      media &&
      existsSync(python) &&
      existsSync(path.join(model, "model.bin"))
    ),
    hyperframes: !!(
      direction.limit &&
      media &&
      has("node_modules/hyperframes/bin/hyperframes.mjs") &&
      has("node_modules/gsap/dist/gsap.min.js") &&
      has("public/Manrope.ttf")
    ),
    timeline: true,
    preview:
      quality !== "fast" && media && typeof previewProject === "function",
    critic: quality !== "fast",
  };
}

export function toolRegistry({ enabled, signal, log }) {
  const skip = (id, detail) => {
    const { label } = catalog[id];
    log.push({ id, label, status: "skipped", detail, ms: 0 });
  };
  const describe = () =>
    Object.entries(catalog)
      .filter(([id]) => enabled[id])
      .map(([id, spec]) => ({ id, guide: spec.guide }));
  async function run(id, params, execute) {
    const spec = catalog[id];
    if (!Object.hasOwn(catalog, id) || !enabled[id])
      throw new InputError("Инструмент недоступен.");
    spec.input.strict().parse(params);
    signal.throwIfAborted();
    const start = performance.now();
    const deadline = AbortSignal.any([
      signal,
      AbortSignal.timeout(spec.timeout),
    ]);
    let status = "error",
      detail = "Ошибка выполнения";
    try {
      const value = await execute(deadline);
      deadline.throwIfAborted();
      spec.output.parse(value);
      detail = spec.detail(value, params);
      status = "ok";
      if (
        (id === "hyperframes" && value.length < params.count) ||
        (id === "commons" && value.some((p) => !p.url)) ||
        (id === "whisper" && value === "распознавание не завершено")
      )
        status = "error";
      if (id === "whisper" && !value.startsWith("слов") && status === "ok")
        status = "skipped";
      return value;
    } catch (e) {
      if (deadline.aborted) detail = "Операция прервана";
      throw e;
    } finally {
      log.push({
        id,
        label: spec.label,
        status,
        detail,
        ms: Math.round(performance.now() - start),
      });
    }
  }
  return { enabled, run, describe, skip };
}
