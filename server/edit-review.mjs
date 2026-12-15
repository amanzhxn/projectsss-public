import { speech } from "./effects.mjs";
import { InputError } from "./media.mjs";

const frames = (s) => Math.round(s * 30);
// Compare audible segments in timeline frames, including shifts caused by earlier cuts.
function speechEdits(scenes) {
  let start = 0;
  const segments = [];
  for (const { duration, video } of scenes) {
    if (video?.volume > 0)
      segments.push([start, frames(duration), video.url, frames(video.trim)]);
    start += frames(duration);
  }
  return JSON.stringify(segments);
}

export async function autoCaptions({
  root,
  data,
  withEffect,
  owner,
  body,
  current,
  signal,
  enabled,
  requested = false,
  report,
  warnings,
}) {
  if (!enabled || current?.captionStyle === "off") return "выключен";
  if (current?.captions?.length) return "сохранены готовые субтитры";
  if (
    current &&
    !requested &&
    speechEdits(current.scenes) === speechEdits(body.scenes)
  )
    return "звуковой монтаж не менялся";
  const project = { ...current, ...body };
  const sources = [];
  if (body.scenes.some((s) => s.video?.volume > 0)) sources.push("video");
  if (project.audio?.volume > 0) sources.push("audio");
  if (!sources.length) return "без звуковой дорожки";
  for (const source of sources) {
    report(
      "Whisper · распознаю речь " +
        (source === "video" ? "в видеосценах" : "на аудиодорожке"),
    );
    try {
      const result = await withEffect(owner, "Whisper", (dir) =>
        speech(root, data, dir, { project, source, language: "auto", signal }),
      );
      signal.throwIfAborted();
      body.captions = result.captions;
      body.captionStyle = current?.captionStyle ?? "highlight";
      return "слов с таймкодами — " + body.captions.length;
    } catch (err) {
      signal.throwIfAborted();
      if (!(err instanceof InputError)) throw err;
      if (/нет звука|не нашёл речь/.test(err.message)) continue;
      warnings.push(err.message);
      return "распознавание не завершено";
    }
  }
  return "речь не обнаружена";
}

export function reviewTimeline({
  body,
  current,
  graphics,
  photos,
  direction,
  modelReview,
  speechStatus,
  warnings,
}) {
  const total = body.scenes.reduce((sum, s) => sum + frames(s.duration), 0);
  const fixes = [];
  if (!modelReview)
    warnings.push(
      "Агент не приложил редакторское заключение. Показана техническая проверка студии.",
    );
  const captions = body.captions ?? current?.captions;
  const needsSpace = captions?.length && current?.captionStyle !== "off";
  let previousMotion;
  for (const [index, scene] of body.scenes.entries()) {
    const n = index + 1;
    const generated = graphics.some((g) => g.index === index);
    const missing = photos.some((p) => p.index === index && !p.url);
    if (missing && generated)
      fixes.push(
        "Сцена " + n + " · вместо отсутствующего фото добавлена графика.",
      );
    if (!current && direction.mode !== "off") {
      if (!scene.video && !scene.image && !scene.style && missing) {
        scene.style = "poster";
        fixes.push(
          "Сцена " + n + " · добавлено плакатное оформление Remotion.",
        );
      }
      if (
        (direction.mode === "more" || missing) &&
        scene.text &&
        (!scene.motion ||
          scene.motion === "still" ||
          scene.motion === previousMotion)
      ) {
        const options = ["slam", "words", "focus", "pop", "rise", "reveal"];
        const next = options[index % options.length];
        scene.motion =
          next !== previousMotion
            ? next
            : options[(index + 1) % options.length];
      }
      if (scene.transition === "fade" && scene.duration <= 1.5)
        scene.transition = "cut";
      previousMotion = scene.motion;
    }
    if (
      current &&
      needsSpace &&
      scene.title?.position === "bottom" &&
      scene.text.trim()
    )
      warnings.push(
        "Сцена " + n + " · проверьте, не перекрывает ли заголовок субтитры.",
      );
    if (!current && needsSpace && scene.title?.position === "bottom") {
      scene.title.position = "top";
      fixes.push("Сцена " + n + " · заголовок поднят над субтитрами.");
    }
    if (!scene.text.trim() && !scene.video && !scene.image && !scene.style)
      warnings.push("Сцена " + n + " пустая. Добавьте материал или текст.");
    if (
      scene.text.trim().split(/\s+/).length > Math.max(4, scene.duration * 3.6)
    )
      warnings.push(
        "Сцена " + n + " · проверьте, хватает ли времени прочитать заголовок.",
      );
    if (
      index &&
      scene.text.trim() &&
      body.scenes[index - 1].text === scene.text
    )
      warnings.push("Сцена " + n + " · повторяется предыдущий заголовок.");
  }
  if (needsSpace && captions.at(-1).endMs > (total * 1000) / 30 + 1)
    warnings.push("Субтитры выходят за конец ролика.");
  if (
    current?.captions?.length &&
    (speechEdits(current.scenes) !== speechEdits(body.scenes) ||
      body.scenes.some(
        (s, i) => frames(s.duration) !== frames(current.scenes[i].duration),
      ))
  )
    warnings.push(
      "Изменились исходники или таймкоды. Сверьте сохранённые субтитры с речью.",
    );
  return {
    editor: modelReview,
    totalFrames: total,
    animated: body.scenes.filter(
      (s, i) =>
        s.style ||
        graphics.some((g) => g.index === i) ||
        (s.text && s.motion && s.motion !== "still") ||
        s.transition === "wipe",
    ).length,
    mode: direction.mode,
    speech: speechStatus,
    fixes,
  };
}
