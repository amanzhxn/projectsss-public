import { z } from "zod";
import { graphicSchema } from "./motion-design.mjs";
import { InputError } from "./media.mjs";
import { mediaForScene, soundtrackFor, alignCuts } from "./attachments.mjs";
import { applyPreset, scopePlan, budgets } from "./production-policy.mjs";
import { instructionsFor } from "./director.mjs";
import { treatmentSchema } from "./treatments.mjs";
import {
  applyReferenceRecipe,
  techniqueFamilies,
} from "./reference-recipes.mjs";
import styles from "../src/video/styles.json" with { type: "json" };

const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const duration = z.number().min(1).max(10);
const motion = z.enum([
  "still",
  "rise",
  "pop",
  "reveal",
  "words",
  "slam",
  "focus",
]);
const transition = z.enum(["fade", "cut", "wipe"]);
const source = z.number().int().min(1).max(6);
const trim = z.number().min(0).max(300);
const mediaFields = {
  treatment: treatmentSchema.nullable(),
  imageQuery: z.string().max(96).nullable(),
  graphic: graphicSchema.nullable(),
  layout: z.enum(["full", ...Object.keys(styles)]).nullable(),
  source: source.nullable(),
  trim: trim.nullable(),
};
const phrase = z.string().trim().min(1).max(180);
const brief = z
  .object({
    goal: phrase,
    audience: phrase,
    platform: phrase,
    tone: phrase,
    concept: z.string().trim().min(1).max(440),
    storyboard: z.array(phrase).min(1).max(12),
  })
  .strict();
const soundtrack = z
  .object({
    source,
    trim,
    start: z.number().min(0).max(120),
    volume: z.number().min(0).max(1),
  })
  .strict();

const format = z
  .object({
    text: z.string().trim().min(1).max(4000),
    review: z.string().trim().min(1).max(700).nullable(),
    brief: brief.nullable(),
    techniqueFamily: z.enum(Object.keys(techniqueFamilies)).nullable(),
    soundtrack: soundtrack.nullable(),
    name: z.string().trim().min(1).max(80).nullable(),
    edits: z
      .array(
        z
          .object({
            ...mediaFields,
            applyStyle: z.boolean().nullable(),
            scene: z.number().int().min(1).max(12),
            text: z.string().max(80).nullable(),
            color: color.nullable(),
            duration: duration.nullable(),
            motion: motion.nullable(),
            transition: transition.nullable(),
          })
          .strict(),
      )
      .max(12),
    scenes: z
      .array(
        z
          .object({
            ...mediaFields,
            text: z.string().max(80),
            color,
            duration,
            motion,
            transition,
          })
          .strict(),
      )
      .min(1)
      .max(12)
      .nullable(),
  })
  .strict();
export const outputSchema = z.toJSONSchema(format, { target: "draft-7" });
delete outputSchema.$schema;

// API schemas require nullable properties. Old CLI responses may omit the two
// new nullable fields; this is the only compatibility adaptation on read.
export function parseResponse(raw) {
  const value = JSON.parse(raw);
  return format.parse({
    brief: null,
    soundtrack: null,
    techniqueFamily: null,
    ...value,
    edits: Array.isArray(value?.edits)
      ? value.edits.map((s) => ({ treatment: null, ...s }))
      : value?.edits,
    scenes: Array.isArray(value?.scenes)
      ? value.scenes.map((s) => ({ treatment: null, ...s }))
      : value?.scenes,
  });
}

export function draftContext(rows) {
  const row = rows.findLast((r) => r.proposal);
  if (!row) return undefined;
  const { body } = JSON.parse(row.proposal);
  return {
    name: body.name,
    format: body.format,
    scenes: body.scenes.map(
      (
        {
          text,
          color,
          duration,
          motion,
          transition,
          style,
          image,
          video,
          treatment,
        },
        i,
      ) => ({
        number: i + 1,
        text,
        color,
        duration,
        motion,
        transition,
        treatment,
        style,
        media: video ? "video" : image ? "image" : "color",
      }),
    ),
  };
}
function proposalFor(plan, current, assets, style) {
  if (!current) {
    return (
      plan.scenes && {
        name: plan.name ?? "Новый ролик",
        scenes: plan.scenes.map(
          ({
            source,
            trim,
            layout,
            graphic,
            imageQuery,
            treatment,
            ...scene
          }) => ({
            ...scene,
            style,
            image: null,
            ...mediaForScene({ source, trim }, assets, scene.duration),
          }),
        ),
      }
    );
  }
  if (!plan.edits.length && !plan.name && !plan.soundtrack) return null;
  const { name, scenes } = current;
  if (new Set(plan.edits.map((e) => e.scene)).size !== plan.edits.length)
    throw new InputError(
      "Агент прислал несколько правок для одной сцены. Попросите объединить их.",
    );
  const changed = structuredClone(scenes);
  for (const edit of plan.edits) {
    const item = changed[edit.scene - 1];
    if (!item) throw new InputError("Сцена не найдена.");
    if (edit.layout)
      item.style = edit.layout === "full" ? undefined : edit.layout;
    else if (edit.applyStyle && style) item.style = style;
    for (const key of ["text", "motion", "transition", "color", "duration"])
      if (edit[key] !== null) item[key] = edit[key];
    Object.assign(item, mediaForScene(edit, assets, item.duration));
  }
  return { name: plan.name ?? name, scenes: changed };
}
function describeFailure(error) {
  if (error instanceof InputError) return error.message.slice(0, 300);
  if (error instanceof z.ZodError)
    return error.issues
      .slice(0, 5)
      .map((i) => i.path.join(".") + ": " + i.code)
      .join("; ");
  if (error instanceof SyntaxError) return "Ответ не является цельным JSON.";
  return null;
}
export async function planProject({
  ask,
  registry,
  context,
  current,
  assets,
  style,
  fence,
  canvas,
  validate,
  production,
  images,
  report,
  signal,
  onText,
}) {
  const { quality } = production;
  const budget = budgets[quality];
  const attempts = quality === "fast" ? 1 : 2;
  let validationError,
    transient = false;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    signal.throwIfAborted();
    if (validationError)
      report("Исправляю отклонённый план · " + attempt + " из " + attempts);
    const input = validationError ? { ...context, validationError } : context;
    if (transient) report("Провайдер временно недоступен · повтор запроса");
    let raw;
    try {
      raw = await registry.run("director", { quality, attempt }, (s) =>
        ask({
          context: input,
          images,
          signal: s,
          schema: outputSchema,
          instructions: instructionsFor(input),
          maxTokens: budget.output,
          tool: "titan_edit_plan",
          onText: attempt === 1 || transient ? onText : undefined,
        }),
      );
    } catch (error) {
      signal.throwIfAborted();
      if (!error.retryable || attempt === attempts) throw error;
      transient = true;
      continue;
    }
    signal.throwIfAborted();
    report("Проверяю сцены и таймкоды");
    const notes = [];
    try {
      const plan = scopePlan(
        parseResponse(raw),
        current,
        fence,
        {
          webImages: context.webImages,
          graphicsMode: context.direction.mode,
          message: context.message,
        },
        notes,
      );
      const body = proposalFor(plan, current, assets, style);
      if (body) {
        if (
          !current &&
          plan.brief &&
          plan.brief.storyboard.length !== body.scenes.length
        )
          throw new InputError(
            "В storyboard нужна одна запись на каждую сцену.",
          );
        if (canvas && !fence.field && !fence.scene) body.format = canvas;
        if (
          context.stylePreset &&
          !fence.field &&
          !/без (?:анимаци|движен)|статичн(?:ый|ое|ые)|no motion/iu.test(
            context.message,
          )
        ) {
          applyPreset(
            body,
            plan,
            current,
            context.stylePreset,
            context.message,
          );
        }
        if (plan.soundtrack)
          body.audio = soundtrackFor(plan.soundtrack, assets, body.scenes);
        if (!current && body.audio) {
          notes.push(
            ...alignCuts(
              body.scenes,
              body.audio,
              context.attachments[plan.soundtrack.source - 1],
              context.message,
            ),
          );
        }
        applyReferenceRecipe(plan, body, current, context, fence);
        validate(body);
      }
      if (validationError)
        production.fixes.push(
          "Модель исправила структуру или параметры плана перед монтажом.",
        );
      if (transient)
        production.notes.push(
          "После временного сбоя провайдер ответил на повторный запрос.",
        );
      production.notes.push(...notes);
      return { plan, body };
    } catch (error) {
      validationError = describeFailure(error);
      if (!validationError) throw error;
      if (attempt === attempts)
        throw error instanceof InputError
          ? error
          : new InputError(
              "План не прошёл проверку структуры. Уточни запрос или выбери другую модель.",
            );
    }
  }
}
