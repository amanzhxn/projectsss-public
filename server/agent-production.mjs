import { analyzeAttachments } from "./attachments.mjs";
import { chooseGraphics, produceGraphics, varyShots } from "./direction.mjs";
import { autoCaptions, reviewTimeline } from "./edit-review.mjs";
import { findPhotos } from "./commons.mjs";
import { reviewProduction } from "./agent-quality.mjs";
import { planProject } from "./studio-plan.mjs";
import { availability, toolRegistry } from "./tool-registry.mjs";
import { budgets } from "./production-policy.mjs";
import { InputError } from "./media.mjs";
import { primaryReference, referenceLimited } from "./reference-recipes.mjs";
import {
  referenceGraphicChoices,
  renderReferenceGraphics,
} from "./reference-graphics.mjs";

export async function runProduction({
  root,
  data,
  owner,
  withEffect,
  previewProject,
  current,
  assets,
  signal,
  report,
  created,
  context,
  provider,
  generate,
  assertFresh,
  validate,
  canvas,
  fence,
  style,
  reviewFrames,
  shareReferenceFrames = false,
  onText,
  speechRequest,
}) {
  const { quality, direction } = context;
  const production = {
    quality,
    calls: 0,
    tools: [],
    passes: [],
    fixes: [],
    notes: [],
  };
  const warnings = [];
  const enabled = await availability({
    root,
    previewProject,
    direction,
    quality,
    webImages: context.webImages,
    autoWhisper: context.autoWhisper,
  });
  const registry = toolRegistry({ enabled, signal, log: production.tools });
  const budget = budgets[quality];
  const describe = registry.describe();
  context.tools = describe;
  const wantedWhisper = context.autoWhisper;
  if (context.webImages && !enabled.commons)
    registry.skip("commons", "Нет FFmpeg или ffprobe");
  context.webImages = enabled.commons;
  context.autoWhisper = enabled.whisper;
  if (!enabled.hyperframes && direction.limit) {
    registry.skip("hyperframes", "Нет локального движка");
    if (direction.requested)
      warnings.push(
        "HyperFrames недоступен. Использовано оформление Remotion.",
      );
    direction.limit = 0;
    direction.mode = "off";
  }
  let images = [];
  let references,
    referenceImages = [];
  if (assets.length) {
    if (!enabled.inspect)
      throw new InputError("Для анализа вложений нужны FFmpeg и ffprobe.");
    const analysis = await registry.run(
      "inspect",
      { count: assets.length },
      (s) =>
        analyzeAttachments(data, assets, s, report, {
          technique: context.referenceMode === "techniques",
          shareReferenceFrames,
          vision: provider.vision !== false,
        }),
    );
    context.attachments = analysis.descriptions;
    images = analysis.images;
    if (context.referenceMode === "techniques") {
      referenceImages = analysis.referenceImages;
      references = {
        mode: "techniques",
        framesShared: referenceImages.length,
        items: analysis.references,
      };
      context.references = references.items;
      context.referenceFocus = primaryReference(
        references.items,
        context.message,
      )?.number;
      context.referenceContactSheets = referenceImages.length;
      if (!context.referenceFocus)
        throw new InputError(
          "Не удалось разобрать ни один видео-референс. Попробуй другой MP4.",
        );
    }
  }
  const ask = async (options) => {
    assertFresh();
    signal.throwIfAborted();
    if (production.calls >= budget.calls)
      throw new InputError("Достигнут лимит запросов режима.");
    production.calls++;
    const timeout = AbortSignal.timeout(budget.modelMs);
    const s = AbortSignal.any([options.signal, timeout]);
    const onUsage = ({ input, output }) => {
      const usage = (production.usage ??= { input: 0, output: 0 });
      usage.input += input;
      usage.output += output;
    };
    return generate({ ...options, signal: s, onUsage });
  };
  report("Жду ответ · " + provider.label + " · " + (provider.model || "Авто"));
  const { plan, body } = await planProject({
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
  });
  assertFresh();
  signal.throwIfAborted();
  if (!body) return { plan, body };
  const specs = current ? plan.edits : plan.scenes;
  const photoRequests = specs.filter((s) => s.imageQuery).length;
  const photos =
    enabled.commons && photoRequests
      ? await registry.run("commons", { count: photoRequests }, (s) =>
          findPhotos({
            plan,
            current,
            body,
            data,
            created,
            report,
            signal: s,
            enabled: true,
          }),
        )
      : [];
  signal.throwIfAborted();
  const hasSound =
    body.scenes.some((s) => s.video?.volume > 0) ||
    (body.audio ?? current?.audio)?.volume > 0;
  let speechStatus = "выключен";
  if (
    !enabled.whisper &&
    wantedWhisper &&
    (hasSound || speechRequest.requested) &&
    !current?.captions?.length
  ) {
    speechStatus = "не установлен";
    registry.skip("whisper", "Нет локальной модели или FFmpeg");
    warnings.push(
      "Whisper недоступен. Установи модель командой npm run whisper:setup для локальных субтитров.",
    );
  } else if (wantedWhisper && !enabled.whisper) {
    speechStatus = current?.captions?.length
      ? "сохранены готовые субтитры"
      : "без звуковой дорожки";
    registry.skip("whisper", speechStatus);
  } else if (enabled.whisper) {
    speechStatus = await registry.run(
      "whisper",
      { count: body.scenes.length },
      (s) =>
        autoCaptions({
          root,
          data,
          withEffect,
          owner,
          body,
          current,
          signal: s,
          enabled: true,
          requested: speechRequest.requested,
          report,
          warnings,
        }),
    );
  }
  signal.throwIfAborted();
  if (direction.mode === "more")
    report("HyperFrames · полный режим · распределяю акценты");
  const chosen =
    enabled.hyperframes && !fence.field && !fence.lockMedia
      ? chooseGraphics(plan, body, current, direction)
      : [];
  if (!current) varyShots(body, plan, direction, chosen, style);
  const graphics = chosen.length
    ? await registry.run("hyperframes", { count: chosen.length }, (s) =>
        produceGraphics({
          body,
          chosen,
          root,
          data,
          owner,
          signal: s,
          report,
          withEffect,
          created,
          warnings,
        }),
      )
    : [];
  if (
    context.technique &&
    enabled.hyperframes &&
    !fence.field &&
    !fence.lockMedia
  ) {
    const panels = referenceGraphicChoices(
      body,
      plan,
      current,
      quality,
      direction,
    );
    if (panels.length)
      graphics.push(
        ...(await registry.run("hyperframes", { count: panels.length }, (s) =>
          renderReferenceGraphics({
            body,
            chosen: panels,
            root,
            data,
            owner,
            withEffect,
            created,
            report,
            signal: s,
            warnings,
          }),
        )),
      );
  }
  if (context.technique)
    context.technique.rendered = graphics.filter(
      (g) => g.engine === "hyperframes",
    );
  signal.throwIfAborted();
  report("Ревью · проверяю ритм, титры, источники и длительность");
  const review = await registry.run(
    "timeline",
    { count: body.scenes.length },
    () =>
      reviewTimeline({
        body,
        current,
        graphics,
        photos,
        direction,
        modelReview: plan.review,
        speechStatus,
        warnings,
      }),
  );
  await reviewProduction({
    production,
    registry,
    body,
    current,
    plan,
    fence,
    context,
    reviewFrames,
    vision: provider.vision !== false,
    referenceImages,
    frozenTreatments: new Set(
      graphics.filter((g) => g.engine === "hyperframes").map((g) => g.index),
    ),
    preview: (draft, s) =>
      previewProject({
        snapshot: { ...current, ...draft },
        owner,
        created,
        quality,
        report,
        signal: s,
      }),
    ask,
    report,
    signal,
    warnings,
  });
  signal.throwIfAborted();
  review.animated = body.scenes.filter(
    (s, i) =>
      s.treatment?.camera ||
      s.treatment?.progress ||
      s.treatment?.overlays.length ||
      s.style ||
      graphics.some((g) => g.index === i) ||
      (s.text && s.motion && s.motion !== "still") ||
      s.transition === "wipe",
  ).length;
  review.production = production;
  const bracket = current
    ? new Set(plan.edits.filter((e) => e.treatment).map((e) => e.scene - 1))
    : undefined;
  const recipe = referenceLimited(body, context, bracket, graphics);
  if (recipe && production.referenceRubric)
    recipe.rubric = production.referenceRubric;
  if (recipe && !recipe.operations.length)
    warnings.push(
      "Референсы разобраны, но дополнительных приёмов в пределах запроса не добавлено.",
    );
  return { plan, body, photos, graphics, review, warnings, references, recipe };
}
