import {
  activeTreatment,
  emptyTreatment,
  fitTreatment,
} from "./treatments.mjs";

// Original studio recipes synthesized from recurring construction, not from
// names, frames, scripts, music, brand marks, or whole reference clips.
export const techniqueFamilies = {
  "lime-countdown": {
    palettes: ["ink", "acid", "cream"],
    panels: ["counter", "stack", "window", "timeline"],
    direction:
      "Тёмная композиция с редкими лаймовыми и бумажными главами. Сверху крупное обещание и сегментированный прогресс, в центре одна проверяемая цифра либо стопка аргументов. Один короткий удар перед раскрытием, дальше пауза для чтения.",
  },
  "mint-terminal": {
    palettes: ["ink", "acid"],
    panels: ["terminal", "timeline", "window"],
    direction:
      "Плотное тёмное поле, светлый заголовок, мятные метки, редкий жёлтый акцент. В одной рамке сначала появляется собственный короткий фрагмент кода или вывода, затем ступени на временной шкале. Оставь рамку закреплённой при смене заголовка.",
  },
  "paper-diagrams": {
    palettes: ["paper", "cream"],
    panels: ["window", "diagram", "waveform", "stack"],
    direction:
      "Светлый закреплённый каркас приложения с нейтральной мятной меткой. Меняй один центральный объект за раз: траекторию и опорные точки, абстрактную волну или подписи. Смена содержимого внутри рамки не обязана быть склейкой всего кадра.",
  },
  "cream-flow": {
    palettes: ["cream", "paper", "ink"],
    panels: ["terminal", "stack", "diagram", "timeline"],
    direction:
      "Тёплая бумага, плотный тёмный титр, сдержанные охра и шалфей. Три смысловых шага: терминал или задача → ступени/схема → короткий результат. Разделяй главы мягким переходом, а не яркой вспышкой.",
  },
};

const preciseTiming =
  /(?:ровно|точно|не меняй|сохрани|по)\s*\d|(?<!\d)\d{1,3}(?:[.,]\d+)?\s*(?:секунд|сек\b|с(?![\p{L}])|seconds?|s\b)|не (?:меняй|трогай) (?:тайминг|длительност)|сохрани (?:длительност|тайминг|склейк)|exactly \d|preserve (?:timing|duration)|без (?:склеек|монтажа)/iu;
const noTransitions = /без переходов|только склейк|не меняй переход|cut only/iu;
const noEffects =
  /без (?:эффект|график|анимац|движени)|статичн|no (?:effects|motion)/iu;
const strictLooks =
  /без (?:рамок|панел|цветокоррек)|не меняй (?:цвет|палитр|оформлен)|сохрани (?:цвет|палитр|оформлен)|keep (?:colors|look)/iu;
const orderNumber =
  /(?:видео[- ]?референс\p{L}*|референс\p{L}*)\s*(?:№|#)?\s*(\d)|(?:по|из) (?:видео[- ]?референс\p{L}*|референс\p{L}*)\s*(?:№|#)?\s*(\d)/iu;

export function primaryReference(items, message) {
  const measured = items.filter((x) => x.status === "measured");
  const match = message.match(orderNumber);
  if (match)
    return (
      measured.find((item) => item.number === Number(match[1] ?? match[2])) ??
      measured[0]
    );
  const word = message.match(
    /(перв|втор|трет|четв[её]рт)\p{L}*\s+(?:референс|ролик|видео)/iu,
  )?.[1];
  const index =
    word &&
    ["перв", "втор", "трет", "четв"].indexOf(word.slice(0, 4).toLowerCase());
  return measured.find((item) => item.number === index + 1) ?? measured[0];
}

function pickFamily(plan, primary, message) {
  if (
    plan.techniqueFamily &&
    Object.hasOwn(techniqueFamilies, plan.techniqueFamily)
  )
    return plan.techniqueFamily;
  if (/терминал|строки кода|таймлайн|terminal/iu.test(message))
    return "mint-terminal";
  if (/бел\p{L}* фон|диаграм|волна|waveform/iu.test(message))
    return "paper-diagrams";
  if (/бумаж|кремов|шалфе|тёпл\p{L}* фон/iu.test(message)) return "cream-flow";
  if (/лайм|countdown|обратн\p{L}* отсч[её]т/iu.test(message))
    return "lime-countdown";
  const { luma = 0.4, warmth = 0 } = primary?.tone ?? {};
  if (luma > 0.51) return warmth > 0.045 ? "cream-flow" : "paper-diagrams";
  return warmth > 0.018 ||
    (primary?.medianShotSeconds && primary.medianShotSeconds < 1.35)
    ? "lime-countdown"
    : "mint-terminal";
}

export function canAdjustTiming(message, current) {
  return !current && !preciseTiming.test(message);
}

function firstVersion(scene, index, context) {
  const { family, primary } = context.technique;
  const spec = techniqueFamilies[family];
  const fresh = emptyTreatment();
  const showMedia = !!(scene.image || scene.video);
  let kind = showMedia ? "window" : spec.panels[index % spec.panels.length];
  // Don't invent a counter figure. Fast montage can use the same reveal
  // structure around a qualitative comparison or a labelled stack instead.
  if (kind === "counter") kind = "stack";
  const subject = scene.text
    .trim()
    .split(/\s+/)
    .slice(0, 5)
    .join(" ")
    .slice(0, 24);
  const originalItems = scene.text
    .split(/[\n;:]/u)
    .map((x) => x.trim().slice(0, 44))
    .filter(Boolean)
    .slice(0, 4);
  fresh.palette =
    spec.palettes[family === "lime-countdown" && index % 4 === 3 ? 1 : 0];
  fresh.panel = {
    kind,
    label: subject || null,
    items:
      originalItems.length > 1 || ["terminal", "timeline"].includes(kind)
        ? originalItems
        : [],
    value: null,
  };
  fresh.progress =
    index === 0 || family === "lime-countdown" ? "chapter" : null;
  if (primary?.zoomCandidates?.length && showMedia && index % 3 === 1)
    fresh.camera = {
      mode: primary.zoomCandidates[0].direction,
      strength: 0.09,
    };
  if (
    (primary?.flashSeconds?.length || family === "lime-countdown") &&
    index === 0
  )
    fresh.overlays = [
      { kind: "highlight", start: 0.28, duration: 0.36, text: null },
    ];
  return fresh;
}

export function applyReferenceRecipe(plan, body, current, context, fence) {
  if (!body || context.referenceMode !== "techniques") return;
  const primary = primaryReference(context.references ?? [], context.message);
  context.technique = {
    family: pickFamily(plan, primary, context.message),
    primary,
    scope: current ? plan.edits.map((e) => e.scene - 1) : undefined,
  };
  if (fence.field) return;
  const specs = current ? plan.edits : plan.scenes;
  if (!specs) return;
  const words = [
    context.message,
    ...(current?.scenes ?? []).map((s) => s.text),
  ].join("\n");
  for (const [i, spec] of specs.entries()) {
    const index = current ? spec.scene - 1 : i;
    const scene = body.scenes[index];
    if (!scene) continue;
    const treatment = spec.treatment
      ? structuredClone(spec.treatment)
      : firstVersion(scene, index, context);
    if (
      treatment.panel &&
      ["terminal", "timeline"].includes(treatment.panel.kind) &&
      !treatment.panel.items.length &&
      scene.text.trim() &&
      !/без (?:текста|надпис)|no text/iu.test(context.message)
    )
      treatment.panel.items.push(scene.text.trim().slice(0, 44));
    if (strictLooks.test(context.message) || fence.lockMedia) {
      if (spec.treatment) treatment.palette = null;
      else continue;
      if (fence.lockMedia || /без (?:рамок|панел)/iu.test(context.message))
        treatment.panel = null;
    }
    if (noEffects.test(context.message)) {
      treatment.panel = null;
      treatment.camera = null;
      treatment.overlays = [];
      treatment.progress = null;
    }
    const fitted = fitTreatment(
      treatment,
      scene.duration,
      words,
      context.message,
    );
    if (!fitted) continue;
    scene.treatment = fitted;
    spec.treatment = fitted;
    if (
      !current &&
      !noTransitions.test(context.message) &&
      !preciseTiming.test(context.message) &&
      spec.transition === "fade" &&
      scene.duration <= 1.7
    )
      scene.transition = "cut";
  }
}

const reportItem = (axis, status, detail) => ({ axis, status, detail });
const seconds = (s) => Math.round(s * 100) / 100;
function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  return n === 0
    ? null
    : n % 2
      ? sorted[n >> 1]
      : (sorted[(n >> 1) - 1] + sorted[n >> 1]) / 2;
}

function internalCadence(scenes, context) {
  let start = 0;
  const points = [];
  for (const [i, s] of scenes.entries()) {
    points.push(start);
    const t = s.treatment;
    const index = context.technique?.scope?.[i] ?? i;
    const panel =
      context.technique?.rendered?.find((g) => g.index === index)?.kind ??
      t?.panel?.kind;
    if (t) {
      for (const o of t.overlays)
        if (o.start < s.duration) points.push(start + o.start);
      if (panel === "timeline")
        points.push(start + s.duration * 0.44, start + s.duration * 0.71);
      if (panel === "terminal" && t.panel.items.length)
        points.push(start + s.duration * 0.36);
      if (panel === "stack" && t.panel.items.length > 1)
        points.push(start + s.duration * 0.53);
    }
    start += s.duration;
  }
  points.push(start);
  const distinct = [];
  for (const point of points.sort((a, b) => a - b))
    if (!distinct.length || point - distinct.at(-1) > 0.24)
      distinct.push(point);
  return median(distinct.slice(1).map((point, i) => point - distinct[i]));
}

export function referenceRubric(body, context, metrics, issues = []) {
  const areas = [];
  const spec = techniqueFamilies[context.technique?.family];
  const target = context.technique?.primary;
  if (!spec || !target) return areas;
  const scenes = context.technique.scope
    ? context.technique.scope.map((i) => body.scenes[i]).filter(Boolean)
    : body.scenes;
  const matched = scenes.filter((s) => activeTreatment(s.treatment));
  const medianActual = median(scenes.map((s) => s.duration));
  const innerMatch = target.medianChangeSeconds > 0;
  const cadenceTarget = innerMatch
    ? target.medianChangeSeconds
    : target.cutCount >= 3 || target.analyzedSeconds <= 12
      ? target.medianShotSeconds
      : null;
  const observed = innerMatch ? internalCadence(scenes, context) : medianActual;
  if (cadenceTarget && observed) {
    const ratio = observed / cadenceTarget;
    areas.push({
      ...reportItem(
        "cadence",
        ratio >= 0.55 && ratio <= 1.8 ? "match" : "different",
        innerMatch
          ? "Интервал между акцентами плана " +
              seconds(observed) +
              " с; локальные изменения в референсе №" +
              target.number +
              ": " +
              cadenceTarget +
              " с. Это не частота склеек."
          : "Медиана сцены " +
              seconds(observed) +
              " с; кандидатные склейки референса №" +
              target.number +
              ": " +
              cadenceTarget +
              " с.",
      ),
      observed: seconds(observed),
      target: cadenceTarget,
    });
  } else
    areas.push(
      reportItem(
        "cadence",
        "unverified",
        "Недостаточно различимых склеек для сравнения темпа.",
      ),
    );
  const panelCount = matched.filter((s) =>
    spec.panels.includes(s.treatment.panel?.kind),
  ).length;
  const enough = Math.max(1, Math.ceil(scenes.length * 0.6));
  areas.push(
    reportItem(
      "layers",
      panelCount >= enough ? "match" : "different",
      panelCount +
        " из " +
        scenes.length +
        " сцен имеют характерную центральную рамку/схему.",
    ),
  );
  const paletteCount = matched.filter((s) =>
    spec.palettes.includes(s.treatment.palette),
  ).length;
  const previewLuma = median(
    (metrics?.samples ?? []).map((s) => s.luma / 255).filter(Number.isFinite),
  );
  const toneLuma = target.tone?.luma;
  const lumaDifference =
    previewLuma === null || !Number.isFinite(toneLuma)
      ? null
      : Math.abs(previewLuma - toneLuma);
  areas.push(
    reportItem(
      "palette",
      paletteCount >= enough &&
        (lumaDifference === null || lumaDifference < 0.34)
        ? "match"
        : "different",
      paletteCount +
        " сцен используют выбранную гамму. " +
        (lumaDifference === null
          ? "Сходство цвета по кадрам не измерено."
          : "Яркость выборок 0–1: " +
            seconds(previewLuma) +
            " / " +
            seconds(toneLuma) +
            " в референсе. Это не сравнение цветокоррекции."),
    ),
  );
  const animated = matched.filter(
    ({ treatment: t }) =>
      t.camera ||
      t.overlays.length ||
      t.progress ||
      t.panel?.kind === "terminal" ||
      t.panel?.kind === "timeline",
  ).length;
  areas.push(
    reportItem(
      "motion",
      animated ? "match" : "different",
      animated +
        " сцен с управляемым акцентом или развитием панели. Это сверка рецепта, не оценка движений по всему ролику.",
    ),
  );
  const problems = issues.filter((i) => /title|caption|font/.test(i.code));
  areas.push(
    reportItem(
      "typography",
      metrics?.layoutFrames
        ? problems.length
          ? "different"
          : "match"
        : "unverified",
      metrics?.layoutFrames
        ? "Проверено кадров: " +
            metrics.layoutFrames +
            ". Замечаний к заголовкам и субтитрам: " +
            problems.length +
            "."
        : "Разметка заголовков и субтитров пока не измерена по кадрам.",
    ),
  );
  const accents = target.audio?.accentSeconds?.length ?? 0;
  areas.push(
    reportItem(
      "audio",
      "unverified",
      "В референсе кандидатов акцентов: " +
        accents +
        "; рядом со сменой плана: " +
        (target.audio?.cutAccents?.length ?? 0) +
        ". BPM и синхронизация нового звука не подтверждены; звук референса не перенесён.",
    ),
  );
  return areas;
}

export function referenceLimited(body, context, bracket, graphics = []) {
  if (context.referenceMode !== "techniques") return null;
  const { family, primary } = context.technique ?? {};
  if (!family) return null;
  const operations = [];
  for (const [i, s] of body.scenes.entries()) {
    const t = s.treatment;
    if (!activeTreatment(t)) continue;
    if (bracket && !bracket.has(i)) continue;
    const scene = i + 1;
    const endFrame = Math.round(s.duration * 30);
    if (t.palette)
      operations.push({ scene, kind: "palette", effect: t.palette });
    const native = graphics.find(
      (g) => g.index === i && g.engine === "hyperframes",
    );
    if (t.panel)
      operations.push({
        scene,
        kind: "panel",
        effect: native?.kind ?? t.panel.kind,
        engine: native ? "hyperframes" : "remotion",
        startFrame: 0,
        endFrame,
      });
    if (t.camera)
      operations.push({
        scene,
        kind: "camera",
        effect: t.camera.mode,
        startFrame: 0,
        endFrame,
      });
    if (t.progress)
      operations.push({
        scene,
        kind: "progress",
        effect: t.progress,
        startFrame: 0,
        endFrame,
      });
    for (const o of t.overlays) {
      const startFrame = Math.round(o.start * 30);
      if (startFrame < endFrame)
        operations.push({
          scene,
          kind: "overlay",
          effect: o.kind,
          startFrame,
          endFrame: Math.min(
            endFrame,
            startFrame + Math.round(o.duration * 30),
          ),
        });
    }
    operations.push({
      scene,
      kind: "transition",
      effect: s.transition ?? "fade",
    });
  }
  return {
    family,
    reference: primary?.number ?? null,
    operations,
    rubric: referenceRubric(body, context),
  };
}
