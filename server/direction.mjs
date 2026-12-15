import { randomUUID } from "node:crypto";
import path from "node:path";
import { rename, rm } from "node:fs/promises";
import { designs, renderGraphic } from "./motion-design.mjs";
import { inspect, InputError } from "./media.mjs";
import presets from "../src/video/presets.json" with { type: "json" };

const approaches = [
  "Начни с конкретного результата. Вернись к решению, которое к нему привело.",
  "Сопоставь два противоположных действия. Отложи объяснение до смены плана.",
  "Открой точной датой или деталью из источника и собери хронологию.",
  "Начни посреди действия. В конце покажи, что меняет смысл первого кадра.",
  "Построй объяснение от крупной детали к общей картине через причинные связи.",
];
const variants = Object.keys(designs);
const mentionsHF =
  /(?:hyper[\s-]*frames?|х[аэ]й?пер[\s-]*фр[еэ]й?м[сз]?|гиперфреймс)/iu;
const avoid =
  /(?:отключи(?:ть)?|выключи(?:ть)?|убери|не\s+(?:используй|использовать|надо|нужен|нужн[аыо]|добавляй|добавлять|делай|включай|применяй|запускай|трогай))/iu;
function disabled(message, feature) {
  const negative = avoid.source;
  return new RegExp(
    "(?:(?:без|" +
      negative +
      ")\\s+" +
      feature +
      "|" +
      feature +
      "\\s+" +
      negative +
      ")(?![\\p{L}])",
    "iu",
  ).test(message);
}
const speechFeature = /(?:(?:авто)?субтитр[а-я]*|whisper|виспер)/iu;
export function whisperRequest(message) {
  return {
    disabled: disabled(message, speechFeature.source),
    requested:
      speechFeature.test(message) || /расшифруй|распознай речь/iu.test(message),
  };
}
export function directionFor(history, mode, skill, message = "") {
  const suppress = disabled(
    message,
    "(?:" + mentionsHF.source + "|(?:анимаци|график|эффект)[а-я]*)",
  );
  if (suppress) mode = "off";
  else if (
    mode !== "off" &&
    (skill === "hyperframes" || mentionsHF.test(message))
  )
    mode = "more";
  const recent = history
    .filter((row) => row.proposal)
    .reverse()
    .slice(0, 3)
    .map((row) => {
      const { body, graphics = [], approach } = JSON.parse(row.proposal);
      return {
        opening: body.scenes[0].text,
        approach,
        shots: body.scenes.map(
          (s, i) =>
            graphics.find((g) => g.index === i)?.kind ??
            s.style ??
            (s.video ? "video" : s.image ? "image" : "full"),
        ),
      };
    });
  return {
    approach:
      approaches[
        (approaches.indexOf(recent[0]?.approach) + 1) % approaches.length
      ],
    recent,
    mode,
    requested: mode === "more" && mentionsHF.test(message),
    limit: mode === "off" ? 0 : 12,
  };
}

const accents = [
  "#81e4ff",
  "#ffbb70",
  "#ff825d",
  "#9afad2",
  "#cfadff",
  "#baf83b",
  "#fe837d",
  "#aba9ff",
  "#91f7b3",
  "#ffcf6d",
];
function preferred(text) {
  if (/год|время|этап|(?:19|20)\d\d/i.test(text)) return "chronology";
  if (/против|или|выбор|сравни|vs\b/i.test(text)) return "duel";
  if (/сет[ьи]|связ|сообще|люди/i.test(text)) return "network";
  if (/шаг|список|способ|причин/i.test(text)) return "cascade";
  if (/звук|музык|ритм|голос/i.test(text)) return "spectrum";
  if (/искать|нашли|поиск|открыли/i.test(text)) return "scanner";
  if (/сбор|част|кадр/i.test(text)) return "tiles";
  if (/поворот|перемен|теперь|спустя/i.test(text)) return "vortex";
  return /\d/.test(text) ? "lens" : "ripple";
}

// Inputs, manual cuts and the user's approved project stay outside auto direction.
export function chooseGraphics(plan, body, current, direction) {
  if (!body || !direction.limit) return [];
  const candidates = (current ? plan.edits : plan.scenes)
    .map((spec, i) => {
      const index = current ? spec.scene - 1 : i;
      return { index, spec, scene: body.scenes[index] };
    })
    .filter(
      ({ scene, spec }) =>
        !scene.treatment?.panel &&
        !scene.image &&
        !scene.video &&
        (spec.graphic ||
          spec.imageQuery ||
          ((!current || direction.requested) && scene.text.trim())),
    );
  const full = direction.mode === "more";
  const selected = candidates.filter(
    ({ spec }) => full || spec.graphic || spec.imageQuery,
  );
  // Always honor explicit beats and cover failed searches. Space extra accents across gaps.
  const target = full ? candidates.length : Math.ceil(body.scenes.length / 2);
  const offset = variants.includes(direction.recent[0]?.shots[0]) ? 1 : 0;
  const remaining = candidates.filter(
    (c) =>
      !selected.includes(c) && (!c.spec.layout || c.spec.layout === "full"),
  );
  const amount = Math.min(
    Math.max(0, target - selected.length),
    remaining.length,
  );
  for (let n = 0; n < amount; n++)
    selected.push(
      remaining[
        (offset + Math.floor((n * remaining.length) / amount)) %
          remaining.length
      ],
    );
  if (!selected.length && body.scenes.length > 1) {
    const fallback = candidates.find(
      ({ spec }) => !Object.hasOwn(presets, spec.layout),
    );
    if (fallback) selected.push(fallback);
  }
  const chosen = new Set();
  return selected
    .sort((a, b) => a.index - b.index)
    .map(({ index, spec, scene }) => {
      const kind = spec.graphic?.kind ?? preferred(scene.text);
      const old = direction.recent.map((r) => r.shots[index]);
      const alternatives = {
        chronology: "cascade",
        cascade: "chronology",
        network: "lens",
        lens: "ripple",
        ripple: "lens",
        duel: "cascade",
        spectrum: "ripple",
        scanner: "network",
        vortex: "lens",
        tiles: "cascade",
      };
      const pool = [
        kind,
        alternatives[kind],
        ...variants.filter((k) => k !== kind),
      ];
      const useful = spec.graphic?.labels.length
        ? pool
        : pool.filter((k) => !["cascade", "duel", "chronology"].includes(k));
      // Switching layout can detach an explanation from its side of a comparison.
      const paired = kind === "duel" && spec.graphic?.labels.length > 2;
      const fresh =
        (paired ? kind : undefined) ??
        useful.find((k) => !chosen.has(k) && !old.includes(k)) ??
        useful.find((k) => !chosen.has(k)) ??
        useful[index % useful.length];
      chosen.add(fresh);
      const graphic = {
        kind: fresh,
        accent: spec.graphic?.accent ?? accents[variants.indexOf(fresh)],
        labels: spec.graphic?.labels ?? [],
      };
      return { index, graphic };
    });
}

export function varyShots(body, plan, direction, chosen, style) {
  if (!body || !plan.scenes) return;
  const recent = direction.recent[0];
  let previous;
  for (const [i, scene] of body.scenes.entries()) {
    const { layout } = plan.scenes[i];
    if (chosen.some((g) => g.index === i)) {
      previous = "graphic";
      continue;
    }
    const media = scene.video || scene.image;
    const shot = layout ?? (media && i > 0 ? "full" : (style ?? "full"));
    scene.style = shot === "full" ? undefined : shot;
    if (
      shot === previous &&
      scene.style &&
      !Object.hasOwn(presets, shot) &&
      direction.mode !== "off"
    )
      scene.style = undefined;
    previous = scene.style ?? "full";
    if (!scene.style) {
      const retry = recent?.shots[i] === "full";
      const position = media
        ? retry
          ? "top"
          : "bottom"
        : retry
          ? ["top", "bottom", "center"][i % 3]
          : "center";
      scene.title = {
        position,
        size: scene.text.length < 15 ? 74 : scene.text.length < 32 ? 58 : 42,
      };
      if (retry && scene.motion === "rise") scene.motion = "reveal";
    }
  }
}

export async function produceGraphics({
  body,
  chosen,
  root,
  data,
  owner,
  signal,
  report,
  withEffect,
  created,
  warnings,
}) {
  const graphics = [];
  for (const [order, { index, graphic }] of chosen.entries()) {
    signal.throwIfAborted();
    const scene = body.scenes[index];
    const label = designs[graphic.kind];
    report(
      "HyperFrames · " +
        (order + 1) +
        " из " +
        chosen.length +
        " · " +
        label +
        " · сцена " +
        (index + 1),
    );
    const id = randomUUID(),
      url = "/files/uploads/" + id + ".mp4";
    const duration = Math.round(scene.duration * 30) / 30;
    try {
      await withEffect(owner, "HyperFrames", async (dir) => {
        const file = await renderGraphic(root, dir, graphic, duration, signal);
        signal.throwIfAborted();
        const meta = await inspect(file);
        if (
          !meta.streams.some(
            (s) =>
              s.codec_type === "video" && s.width === 720 && s.height === 1280,
          ) ||
          Math.round(Number(meta.format.duration) * 30) !==
            Math.round(duration * 30)
        )
          throw new InputError(
            "HyperFrames вернул неверный размер или длительность.",
          );
        await rename(file, path.join(data, "uploads", id + ".mp4"));
        created.push({
          id,
          name: "HyperFrames · " + label + " · " + scene.text.slice(0, 54),
          kind: "video",
          url,
          duration,
        });
      });
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof InputError)) throw error;
      warnings.push(
        "HyperFrames · сцена " +
          (index + 1) +
          " · " +
          error.message +
          " Сохранён исходный вариант.",
      );
      report("Не удалось создать графику для сцены " + (index + 1));
      continue;
    }
    if (!scene.motion || scene.motion === "still")
      scene.motion = ["slam", "words", "focus", "pop", "rise", "reveal"][
        index % 6
      ];
    scene.video = { url, trim: 0, volume: 0 };
    scene.style = undefined;
    scene.title = {
      size: scene.text.length <= 16 ? 74 : scene.text.length <= 34 ? 54 : 36,
      position: "top",
    };
    scene.duration = duration;
    graphics.push({ index, kind: graphic.kind, label, labels: graphic.labels });
  }
  return graphics;
}
export async function discardCreated(data, created) {
  await Promise.all(
    created.map(({ url }) =>
      rm(path.join(data, "uploads", path.basename(url)), { force: true }).catch(
        () => {},
      ),
    ),
  );
}
