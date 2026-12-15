import { InputError } from "./media.mjs";

export const budgets = {
  fast: { calls: 1, previews: 0, reviews: 0, output: 4800, modelMs: 180000 },
  professional: {
    calls: 3,
    previews: 2,
    reviews: 1,
    output: 8192,
    modelMs: 300000,
  },
  masterpiece: {
    calls: 4,
    previews: 3,
    reviews: 2,
    output: 12288,
    modelMs: 420000,
  },
};

const targets = [
  /(?:сцен\p{L}*|кадр\p{L}*|scene)\s*(?:№|#)?\s*(\d{1,2})(?!\d)/giu,
  /(\d{1,2})\s*(?:-?(?:ю|ой|го|я|ую|м))?\s+(?:сцен\p{L}*|кадр\p{L}*)/giu,
];
const ordinals = [
  "перв",
  "втор",
  "трет",
  "четв[её]рт",
  "пят",
  "шест",
  "седьм",
  "восьм",
  "девят",
  "десят",
  "одиннадцат",
  "двенадцат",
];
// Fail closed on an explicit one-scene instruction. Ambiguous ranges are left
// to the director rather than guessing which end should be edited.
export function editFence(message, current) {
  if (!current) return {};
  const restricted =
    /только|лишь|остальн|больше ничего|не трогай|only|just/iu.test(message);
  const matches = new Set();
  for (const re of targets)
    for (const m of message.matchAll(re)) matches.add(Number(m[1]));
  ordinals.forEach((root, i) => {
    if (new RegExp(root + "\\p{L}*\\s+(?:сцен|кадр)", "iu").test(message))
      matches.add(i + 1);
  });
  if (/последн\p{L}*\s+(?:сцен|кадр)/iu.test(message))
    matches.add(current.scenes.length);
  const multiple =
    /\d\s*(?:[-–—,]|и|до)\s*(?:№|#)?\s*\d|(?:сцены|сценах|сценам|кадры|кадрах)\s*(?:№|#)?\s*\d/iu.test(
      message,
    ) && /\d+\s*(?:,|-|–|—|и|до)\s*\d+/iu.test(message);
  const single = matches.size === 1 && !multiple ? [...matches][0] : undefined;
  const only = message.match(
    /(?:только|лишь|only|just)\s+(?:сам\p{L}*\s+)?(текст|заголов\p{L}*|надпис\p{L}*|цвет\p{L}*|длит\p{L}*|переход\p{L}*|анимаци\p{L}*|text|color|duration|motion|transition)(?!\p{L})/iu,
  )?.[1];
  const fields = [
    ["text", /^(текст|заголов|надпис|text)/iu],
    ["color", /^(цвет|color)/iu],
    ["duration", /^(длит|duration)/iu],
    ["motion", /^(анимаци|motion)/iu],
    ["transition", /^(переход|transition)/iu],
  ];
  // A remembered style preset is not an instruction to restyle every new
  // edit. Also catch "Замени заголовок второй сцены" without the word "только".
  const withoutQuotes = message.replace(/«[^»]*»|"[^"]*"/gu, "");
  const mentioned = new Set(
    withoutQuotes
      .split(/[^\p{L}]+/u)
      .map((word) => fields.find(([, re]) => re.test(word))?.[0])
      .filter(Boolean),
  );
  const direct =
    /замени|измени|поменяй|исправь|перепиши|обнови|replace|change|rewrite/iu.test(
      withoutQuotes,
    );
  const extra =
    /стил|оформлен|переоформ|макет|композиц|звук|аудио|видео|музык|фото|фон|титры|формат|палитр|источник|эффект|график|hyperframes|именование|название|style|layout|sound|media/iu.test(
      withoutQuotes,
    );
  const field = only
    ? fields.find(([, re]) => re.test(only))?.[0]
    : direct && !extra && mentioned.size === 1
      ? [...mentioned][0]
      : undefined;
  return {
    scene: single,
    field,
    lockName: !!(
      single ||
      field ||
      (restricted && /не меняй (?:имя|название)/iu.test(message))
    ),
    lockTiming:
      /не (?:трогай|меняй|изменяй) (?:тайминг|длительность|хронометраж)|сохрани (?:тайминг|длительность|хронометраж)/iu.test(
        message,
      ),
    lockMedia:
      /не (?:трогай|меняй|заменяй) (?:фон|исходник|фото|видео|медиа)|сохрани (?:фоны|исходники|медиа)/iu.test(
        message,
      ),
  };
}

export function privateSources(message) {
  return /(?:без|не (?:ищи|используй|бери|загружай|подбирай|добавляй))\s+(?:(?:чужих|сторонних|внешних)\s+)?(?:фото|картин|снимк|интернет|поиск|материал|изображени|сети)|только (?:из )?(?:мо[ихеё]|сво[ихеё]|загруженн|вложен)|no (?:web|internet|external)|work offline|offline only/iu.test(
    message,
  );
}

// Plan fields are data, never tool names, paths or an executable script.
export function scopePlan(plan, current, fence, options, notes) {
  const omit = () => {
    const reason = "Правки за пределами запроса исключены.";
    if (!notes.includes(reason)) notes.push(reason);
  };
  if (current && plan.scenes)
    throw new InputError("Для существующего проекта верни edits, а не scenes.");
  if (!current && plan.edits.length)
    throw new InputError("Новый ролик требует scenes без edits.");
  if (current && fence.lockName && plan.name && plan.name !== current.name) {
    plan.name = null;
    omit();
  }
  if (
    current &&
    (fence.field || fence.scene || fence.lockMedia) &&
    plan.soundtrack
  ) {
    plan.soundtrack = null;
    omit();
  }
  const edits = current ? plan.edits : (plan.scenes ?? []);
  const clear = (edit, key) => {
    if (edit[key] != null) {
      edit[key] = null;
      omit();
    }
  };
  for (const edit of edits) {
    if (!options.webImages) edit.imageQuery = null;
    if (options.graphicsMode === "off") edit.graphic = null;
    if (!current) {
      if (
        /без (?:анимаци|движен)|статичн(?:ый|ое|ые)|no motion/iu.test(
          options.message,
        )
      ) {
        edit.motion = "still";
        edit.graphic = null;
        edit.layout = "full";
      }
      if (/без переходов|только склейк|cut only/iu.test(options.message))
        edit.transition = "cut";
      continue;
    }
    if (fence.field) {
      for (const key of Object.keys(edit)) {
        if (key !== "scene" && key !== fence.field) clear(edit, key);
      }
    }
    if (fence.lockTiming) clear(edit, "duration");
    if (fence.lockMedia)
      for (const key of ["source", "trim", "graphic", "imageQuery"])
        clear(edit, key);
  }
  if (current && fence.scene) {
    if (edits.some((e) => e.scene !== fence.scene)) omit();
    plan.edits = edits.filter((e) => e.scene === fence.scene);
    if (edits.length && !plan.edits.length)
      throw new InputError(
        "Верни правку только для сцены №" + fence.scene + ".",
      );
  }
  if (
    current &&
    fence.field &&
    plan.edits.length &&
    plan.edits.every((e) => e[fence.field] === null)
  ) {
    throw new InputError("Заполни запрошенное поле: " + fence.field);
  }
  return plan;
}

export function chooseCanvas(request, message, current) {
  if (request) return request;
  if (
    current &&
    !/формат|пропорц|кадрирован|соотношени|aspect ratio/iu.test(message)
  )
    return current.format;
  const ratios = [
    ...message.matchAll(/(?<![\d:])(9:16|16:9|4:5|1:1)(?![\d:])/gu),
  ];
  return ratios.length === 1 ? ratios[0][1] : current?.format;
}

export function applyPreset(body, plan, current, preset, message) {
  if (!preset || !body) return;
  if (!current) {
    plan.scenes.forEach((spec, i) => {
      if (!spec.graphic) {
        spec.layout = preset;
        body.scenes[i].style = preset;
      }
    });
  } else if (/стил|оформлен|макет|переоформ|style|layout/iu.test(message)) {
    for (const { scene } of plan.edits) body.scenes[scene - 1].style = preset;
  }
}
