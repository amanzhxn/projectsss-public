import { z } from "zod";
import { reviewInstructions } from "./director.mjs";
import { budgets } from "./production-policy.mjs";
import { treatmentSchema, fitTreatment } from "./treatments.mjs";
import { canAdjustTiming, referenceRubric } from "./reference-recipes.mjs";

const patch = z
  .object({
    scene: z.number().int().min(1).max(12),
    reason: z.string().trim().min(1).max(180),
    motion: z
      .enum(["still", "rise", "pop", "reveal", "words", "slam", "focus"])
      .nullable(),
    transition: z.enum(["cut", "fade", "wipe"]).nullable(),
    position: z.enum(["top", "center", "bottom"]).nullable(),
    size: z.number().int().min(24).max(90).nullable(),
    treatment: treatmentSchema.nullable(),
    duration: z.number().min(1).max(10).nullable(),
  })
  .strict();
const resultSchema = z
  .object({
    summary: z.string().trim().min(1).max(600),
    patches: z.array(patch).max(12),
  })
  .strict();
const jsonSchema = z.toJSONSchema(resultSchema, { target: "draft-7" });
delete jsonSchema.$schema;

const fields = ["motion", "transition", "position", "size"];
function editable(scene, index, current, plan, fence, message) {
  if (current) {
    // A local repair must not enlarge a narrowly scoped user edit.
    const edit = plan.edits.find((e) => e.scene === index + 1);
    if (!edit || fence.field || fence.scene) return [];
    return fields.filter((f) => edit[f] != null);
  }
  let allowed = scene.style ? ["motion", "transition"] : fields;
  if (
    /без (?:эффектов|анимац|движен)|статич|не меняй анимаци|no motion/iu.test(
      message,
    )
  )
    allowed = allowed.filter((f) => f !== "motion");
  if (/без переходов|только склейк|не меняй переход|cut only/iu.test(message))
    allowed = allowed.filter((f) => f !== "transition");
  return allowed;
}
function localRepairs(candidate, issues, metrics, allowed, current, message) {
  const fixes = [];
  for (const issue of issues) {
    const index = issue.scene - 1;
    const scene = candidate.scenes[index];
    if (
      scene &&
      allowed[index].includes("size") &&
      issue.code === "title-overflow"
    ) {
      const previous = scene.title ?? { size: 44, position: "center" };
      const size = Math.max(24, Math.floor(previous.size * 0.78));
      if (size < previous.size) {
        scene.title = { ...previous, size };
        fixes.push(
          "Сцена " +
            issue.scene +
            " · кегль уменьшен до " +
            size +
            " для размещения в кадре.",
        );
      }
    }
    if (
      scene &&
      allowed[index].includes("position") &&
      issue.code === "title-caption-collision"
    ) {
      const prev = scene.title ?? { size: 44, position: "center" };
      if (prev.position !== "top") {
        scene.title = { ...prev, position: "top" };
        fixes.push(
          "Сцена " + issue.scene + " · заголовок поднят над репликой.",
        );
      }
    }
    if (
      !current &&
      issue.code === "loud-audio" &&
      Number.isFinite(metrics.audio?.peakDb) &&
      !/не (?:трогай|меняй) (?:звук|громкость)|громкость\s*\d/iu.test(message)
    ) {
      const gain = Math.min(0.98, 10 ** ((-1.5 - metrics.audio.peakDb) / 20));
      let changed = false;
      for (const clip of [
        candidate.audio,
        ...candidate.scenes.map((s) => s.video),
      ])
        if (clip?.volume) {
          clip.volume = Math.round(clip.volume * gain * 10000) / 10000;
          changed = true;
        }
      if (changed)
        fixes.push(
          "Снижен уровень микса по измеренному пику " +
            metrics.audio.peakDb +
            " дБFS.",
        );
    }
  }
  return fixes;
}
function applyReview(candidate, patches, allowed, context) {
  const fixes = [];
  const seen = new Set();
  for (const p of patches) {
    const i = p.scene - 1;
    const scene = candidate.scenes[i];
    if (!scene || seen.has(i)) continue;
    seen.add(i);
    let changed = false;
    for (const k of allowed[i]) {
      if (p[k] === null) continue;
      if (k === "treatment") {
        if (!p[k]) continue;
        const treatment = fitTreatment(
          p[k],
          scene.duration,
          context.message,
          context.message,
        );
        if (
          treatment &&
          JSON.stringify(treatment) !== JSON.stringify(scene.treatment)
        ) {
          scene.treatment = treatment;
          changed = true;
        }
      } else if (k === "duration") {
        if (!Number.isFinite(p[k])) continue;
        const next = Math.round(p[k] * 30) / 30;
        if (Math.abs(next - scene.duration) <= 1.2 && next !== scene.duration) {
          scene.duration = next;
          if (scene.treatment)
            scene.treatment = fitTreatment(
              scene.treatment,
              next,
              context.message,
              context.message,
            );
          changed = true;
        }
      } else if (k === "size" || k === "position") {
        const title = scene.title ?? { size: 44, position: "center" };
        if (p[k] === title[k]) continue;
        scene.title = { ...title, [k]: p[k] };
      } else {
        if (p[k] === scene[k]) continue;
        scene[k] = p[k];
      }
      changed = true;
    }
    if (changed) fixes.push("Сцена " + p.scene + " · " + p.reason);
  }
  return fixes;
}

function retime(candidate, allowed, context, rubric) {
  const baseline = rubric.find((x) => x.axis === "cadence");
  if (
    baseline?.status !== "different" ||
    !baseline.target ||
    !baseline.observed
  )
    return [];
  const ratio = baseline.target / baseline.observed;
  const fixes = [];
  for (const [i, scene] of candidate.scenes.entries()) {
    if (!allowed[i].includes("duration")) continue;
    const words = scene.text.trim().split(/\s+/).filter(Boolean).length;
    const read = Math.max(1, words / 3.2);
    const desired = Math.max(
      read,
      Math.min(
        Math.min(10, scene.duration + 0.6),
        Math.max(scene.duration - 0.6, scene.duration * ratio),
      ),
    );
    const duration = Math.min(10, Math.round(desired * 30) / 30);
    if (Math.abs(duration - scene.duration) < 0.1) continue;
    scene.duration = duration;
    if (scene.treatment)
      scene.treatment = fitTreatment(
        scene.treatment,
        duration,
        context.message,
        context.message,
      );
    fixes.push(
      "Сцена " +
        (i + 1) +
        " · темп приблизился к референсу без смены текста и исходников.",
    );
  }
  return fixes;
}

function selection(frames, metrics, reviewFrames, vision) {
  if (!reviewFrames || !vision || !frames?.length)
    return { images: [], samples: [] };
  const n = Math.min(6, frames.length);
  const ids = Array.from({ length: n }, (_, i) =>
    Math.round((i * (frames.length - 1)) / Math.max(1, n - 1)),
  );
  return {
    images: ids.map((i) => frames[i]),
    samples: ids.map((i) => metrics.samples?.[i]),
  };
}
function worsened(previous, next) {
  if (
    previous.metrics.layoutFrames &&
    next.metrics.layoutFrames < previous.metrics.layoutFrames
  )
    return true;
  if (
    previous.metrics.audio?.status === "measured" &&
    next.metrics.audio?.status !== "measured"
  )
    return true;
  return next.issues.some(
    (n) =>
      !previous.issues.some((p) => p.code === n.code && p.scene === n.scene),
  );
}

// A pass is committed only after measuring its candidate. Frame buffers never
// enter SQLite, status events, the log, or the provider without per-turn opt-in.
export async function reviewProduction({
  production,
  registry,
  body,
  current,
  plan,
  fence,
  context,
  reviewFrames,
  vision,
  referenceImages = [],
  frozenTreatments = new Set(),
  preview,
  ask,
  report,
  signal,
  warnings,
}) {
  const { quality } = production;
  const budget = budgets[quality];
  if (!budget.previews) {
    registry.skip("preview", "Fast · только проверка таймлайна");
    return;
  }
  if (!registry.enabled.preview) {
    registry.skip("preview", "Нет локального движка");
    warnings.push("Кадры не проверены: недоступны инструменты предпросмотра.");
    return;
  }
  const styleMatch = context.referenceMode === "techniques";
  const canChangeDuration =
    styleMatch &&
    canAdjustTiming(context.message, current) &&
    !body.audio &&
    !body.captions?.length;
  const allowed = body.scenes.map((scene, i) => {
    const list = editable(scene, i, current, plan, fence, context.message);
    if (
      styleMatch &&
      !frozenTreatments.has(i) &&
      !fence.field &&
      !fence.scene &&
      (!current || plan.edits.some((e) => e.scene === i + 1 && e.treatment))
    )
      list.push("treatment");
    if (canChangeDuration && !scene.video) list.push("duration");
    return list;
  });
  const attempt = async (candidate, pass) => {
    report("Контрольный рендер · проход " + pass);
    const result = await registry.run("preview", { quality, pass }, (s) =>
      preview(candidate, s),
    );
    const { metrics, warnings: observations } = result;
    const issues = result.issues ?? [];
    const rubric = styleMatch
      ? referenceRubric(candidate, context, metrics, issues)
      : [];
    production.passes.push({
      warnings: observations,
      metrics,
      ...(styleMatch ? { referenceRubric: rubric } : {}),
    });
    return { ...result, issues, rubric };
  };
  let accepted;
  try {
    accepted = await attempt(body, 1);
    for (let n = 1; n <= budget.reviews && n < budget.previews; n++) {
      signal.throwIfAborted();
      const { issues, metrics, frames } = accepted;
      const candidate = structuredClone(body);
      const fixes = [];
      let { images, samples } = selection(
        frames,
        metrics,
        reviewFrames,
        vision,
      );
      const compareSheets =
        styleMatch && images.length ? referenceImages.slice(0, 3) : [];
      if (compareSheets.length) {
        images = images.slice(0, 6 - compareSheets.length);
        samples = samples.slice(0, images.length);
      }
      // Never send URLs, provider IDs, session tokens, media blobs or raw speech
      // in the text context. Measurements are not a substitute for actual pixels.
      const reviewContext = {
        request: context.message,
        brief: plan.brief,
        format: context.format,
        stylePreset: context.stylePreset,
        timeline: body.scenes.map((s, i) => ({
          scene: i + 1,
          text: s.text,
          color: s.color,
          duration: s.duration,
          layout: s.style ?? "full",
          title: s.title,
          motion: s.motion,
          transition: s.transition,
          treatment: s.treatment,
          media: s.video ? "video" : s.image ? "image" : "color",
          editable: allowed[i],
        })),
        images: images.length,
        imageSamples: samples,
        metrics,
        ...(styleMatch
          ? {
              referenceRubric: accepted.rubric,
              referenceFamily: context.technique?.family,
              referenceSheets: compareSheets.length,
              limits:
                "Сначала сокращай расхождения по темпу, центральной композиции и слоям. Не называй непроверенное совпадением. treatment заменяет только разрешённое оформление конкретной сцены, duration можно менять только если это поле явно есть в editable и не более чем на 1.2 сек. Не переноси текст, графику, голос и фон из референса.",
            }
          : {}),
        issues: issues.map(({ code, scene }) => ({ code, scene })),
      };
      const askModel = production.calls < budget.calls;
      if (askModel) {
        report(
          images.length
            ? "AI · проверяю контрольные кадры"
            : "AI · сверяю раскадровку и замеры",
        );
        try {
          const raw = await registry.run(
            "critic",
            { images: images.length + compareSheets.length, pass: n },
            (s) =>
              ask({
                context: reviewContext,
                images: [...images, ...compareSheets],
                signal: s,
                schema: jsonSchema,
                instructions:
                  reviewInstructions +
                  (styleMatch
                    ? "\nИсследуй структурное сходство с referenceFamily по referenceRubric. Если referenceSheets>0, последние referenceSheets изображений — сетки референсов, не часть нового ролика. Предлагай только ограниченные правки сцен. Не утверждай, что просмотрел оригинал целиком."
                    : ""),
                tool: "titan_review",
                maxTokens: 3000,
              }),
          );
          const value = JSON.parse(raw);
          const verdict = resultSchema.parse({
            ...value,
            patches: Array.isArray(value?.patches)
              ? value.patches.map((p) => ({
                  treatment: null,
                  duration: null,
                  ...p,
                }))
              : value?.patches,
          });
          production.notes.push(
            (images.length ? "Ревью по кадрам: " : "Ревью по замерам: ") +
              verdict.summary,
          );
          fixes.push(
            ...applyReview(candidate, verdict.patches, allowed, context),
          );
        } catch (error) {
          signal.throwIfAborted();
          if ([401, 409].includes(error?.status)) throw error;
          production.notes.push(
            "Повторный ответ модели недоступен или не прошёл проверку. Использованы локальные замеры.",
          );
        }
      }
      fixes.push(
        ...localRepairs(
          candidate,
          issues,
          metrics,
          allowed,
          current,
          context.message,
        ),
      );
      if (
        styleMatch &&
        JSON.stringify(candidate.scenes.map((s) => s.duration)) ===
          JSON.stringify(body.scenes.map((s) => s.duration))
      )
        fixes.push(...retime(candidate, allowed, context, accepted.rubric));
      if (!fixes.length || JSON.stringify(candidate) === JSON.stringify(body))
        break;
      report("Вношу проверяемые поправки · " + fixes.length);
      const verified = await attempt(candidate, n + 1);
      const losesStyle =
        styleMatch &&
        verified.rubric.some(
          (next) =>
            next.status === "different" &&
            accepted.rubric.some(
              (old) => old.axis === next.axis && old.status === "match",
            ),
        );
      if (worsened(accepted, verified) || losesStyle) {
        production.notes.push(
          "После корректировки появились новые замечания. Сохранён предыдущий вариант.",
        );
        break;
      }
      Object.assign(body, candidate);
      production.fixes.push(...fixes);
      accepted = verified;
      if (
        !accepted.issues.length &&
        !images.length &&
        !accepted.rubric.some((x) => x.status === "different")
      )
        break;
    }
  } catch (error) {
    signal.throwIfAborted();
    if ([401, 409].includes(error?.status)) throw error;
    warnings.push(
      accepted
        ? "Перепроверка не завершена. Оставлен последний проверенный вариант."
        : "Предпросмотр не завершён. Кадры не проверены; доступен монтажный план.",
    );
  }
  if (accepted) {
    warnings.push(...accepted.warnings);
    if (styleMatch) {
      production.referenceRubric = accepted.rubric;
      if (accepted.rubric.some((x) => x.status === "different"))
        warnings.push(
          "В пределах бюджета остались различия с референсом. Смотри сравнение по приёмам.",
        );
    }
  }
}
