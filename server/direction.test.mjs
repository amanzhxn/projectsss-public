import { autoCaptions, reviewTimeline } from "./edit-review.mjs";
import { photoQueries } from "./commons.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chooseGraphics,
  directionFor,
  whisperRequest,
  varyShots,
  produceGraphics,
} from "./direction.mjs";
import { motionHtml } from "./motion-design.mjs";
import { InputError } from "./media.mjs";

const scene = { text: "Как это работает?", duration: 2.3 };
const graphic = { kind: "network", labels: ["Один", "Два"], accent: "#1deef2" };
test("Mix compositions by scene, protect media, respect limits and change repeated intros", () => {
  const body = {
    scenes: [
      { ...scene },
      { ...scene, image: "image" },
      { ...scene, video: { url: "video" } },
      { ...scene },
      { ...scene },
    ],
  };
  const plan = { scenes: body.scenes.map(() => ({ graphic })) };
  const config = directionFor([], "auto");
  const chosen = chooseGraphics(plan, body, null, config);
  assert.deepEqual(
    chosen.map((c) => c.index),
    [0, 3, 4],
  );
  assert.notEqual(chosen[1].graphic.kind, "network");
  const next = directionFor(
    [
      {
        proposal: JSON.stringify({
          body,
          graphics: [{ index: 0, kind: "network" }],
          approach: config.approach,
        }),
      },
    ],
    "auto",
  );
  assert.notEqual(next.approach, config.approach);
  assert.notEqual(
    chooseGraphics(plan, body, null, next)[0].graphic.kind,
    "network",
  );
  assert.equal(
    chooseGraphics(plan, body, null, directionFor([], "off")).length,
    0,
  );
  assert.equal(
    chooseGraphics(plan, body, null, directionFor([], "more")).length,
    3,
  );
  assert.equal(
    chooseGraphics(
      {
        edits: [
          { scene: 2, graphic },
          { scene: 1, graphic: null },
        ],
      },
      body,
      body,
      config,
    ).length,
    0,
  );
  assert.equal(chooseGraphics(plan, null, null, config).length, 0);
  const empty = { scenes: body.scenes.map(() => ({})) };
  const fallback = chooseGraphics(empty, body, null, config);
  assert.ok(fallback.length);
  const pair = chooseGraphics(
    { scenes: [{}, {}] },
    { scenes: [scene, scene] },
    null,
    directionFor([], "more"),
  );
  assert.deepEqual(
    pair.map((c) => c.index),
    [0, 1],
  );
  varyShots(body, empty, config, fallback, "sticker");
  assert.equal(body.scenes[1].style, undefined);
  assert.equal(body.scenes[2].video.url, "video");
});
test("Model text is inert, bad palettes are rejected, local failures keep the scene", async () => {
  const html = motionHtml({ ...graphic, labels: ["</b><script>bad()"] }, 2);
  assert.ok(!html.includes("<script>bad()"));
  assert.match(html, /&lt;script&gt;/);
  assert.throws(() => motionHtml({ ...graphic, accent: "red;bad" }, 1));
  const warnings = [],
    body = { scenes: [{ ...scene }] };
  const result = await produceGraphics({
    body,
    chosen: [{ graphic, index: 0 }],
    owner: "a",
    signal: new AbortController().signal,
    report: () => {},
    withEffect: () => {
      throw new InputError("busy");
    },
    created: [],
    warnings,
  });
  assert.deepEqual(result, []);
  assert.equal(warnings.length, 1);
  assert.deepEqual(body.scenes, [scene]);
});

test("Explicit HyperFrames fills every eligible shot even with full layout, partial plans or failed photos", () => {
  const body = { scenes: Array.from({ length: 12 }, () => ({ ...scene })) };
  body.scenes[3].image = "photo.jpg";
  body.scenes[6].video = { url: "clip.mp4" };
  const plan = {
    scenes: body.scenes.map((s, i) => ({
      layout: "full",
      imageQuery: i === 2 ? "No photo" : null,
      graphic: i === 1 ? graphic : null,
    })),
  };
  for (const prompt of [
    "HyperFrames",
    "Используй ХАЙПЕРФРЕЙМС",
    "hyper frames",
    "Хайперфреймс",
  ]) {
    const direction = directionFor([], "auto", null, prompt);
    assert.equal(direction.mode, "more");
    const result = chooseGraphics(plan, body, null, direction);
    assert.equal(result.length, 10);
    assert.ok(result.some((c) => c.index === 2));
    assert.ok(!result.some((c) => [3, 6].includes(c.index)));
  }
  assert.equal(directionFor([], "auto", null, "Без HyperFrames").mode, "off");
  assert.equal(directionFor([], "off", null, "HyperFrames").mode, "off");
  assert.equal(directionFor([], "auto", "hyperframes").mode, "more");
  assert.ok(
    chooseGraphics(plan, body, null, directionFor([], "auto")).some(
      (g) => g.index === 2,
    ),
  );
  assert.deepEqual(photoQueries("Mark Zuckerberg 2006"), [
    "Mark Zuckerberg 2006",
    "Mark Zuckerberg",
  ]);
  assert.deepEqual(photoQueries("iPhone 4 camera"), [
    "iPhone 4 camera",
    "iPhone 4",
  ]);
});
test("Whisper preserves existing captions, skips muted tracks, and review identifies coverage and gaps", async () => {
  const body = {
    scenes: [
      { ...scene, video: { volume: 0 } },
      { ...scene, motion: "still" },
    ],
  };
  const options = {
    enabled: true,
    body,
    report: () => {},
    withEffect: () => assert.fail("no speech expected"),
  };
  assert.match(await autoCaptions(options), /без звуковой/);
  assert.match(
    await autoCaptions({
      ...options,
      current: { captions: [{ text: "Тест" }] },
    }),
    /сохранены/,
  );
  const warnings = [];
  const review = reviewTimeline({
    body,
    graphics: [{ index: 0 }],
    photos: [{ index: 1, warning: "offline" }],
    direction: { mode: "more" },
    warnings,
  });
  assert.equal(review.totalFrames, 138);
  assert.equal(review.animated, 2);
  assert.equal(body.scenes[1].style, "poster");
  assert.ok(warnings.some((w) => w.includes("повторяется")));
});

test("An explicit request covers only edited free shots and keeps paired labels together", () => {
  const body = { scenes: [scene, scene, { ...scene, image: "photo" }, scene] };
  const labels = ["Лево", "Право", "Первый", "Второй"];
  const plan = {
    edits: [
      { scene: 1, graphic: null },
      { scene: 3, graphic: null },
      { scene: 4, graphic: { ...graphic, kind: "duel", labels } },
    ],
  };
  const explicit = directionFor([], "auto", null, "Доработай с HyperFrames");
  explicit.recent = [{ shots: [null, null, null, "duel"] }];
  const selected = chooseGraphics(plan, body, body, explicit);
  assert.deepEqual(
    selected.map((g) => g.index),
    [0, 3],
  );
  assert.equal(selected[1].graphic.kind, "duel");
  assert.deepEqual(selected[1].graphic.labels, labels);
  const titleOnly = directionFor([], "more", null, "Исправь опечатку");
  assert.deepEqual(
    chooseGraphics({ edits: [plan.edits[0]] }, body, body, titleOnly),
    [],
  );
});

test("Opt-outs work before and after the engine name, even in maximum mode", () => {
  for (const phrase of [
    "HyperFrames не используй",
    "не добавляй HyperFrames",
    "Без графики",
    "Выключи хайперфреймс",
  ]) {
    assert.equal(
      directionFor([], "more", "hyperframes", phrase).mode,
      "off",
      phrase,
    );
  }
  for (const phrase of [
    "не используй Whisper",
    "Субтитры не добавляй",
    "без автосубтитров",
    "Виспер выключи",
  ]) {
    assert.equal(whisperRequest(phrase).disabled, true, phrase);
  }
  assert.equal(
    whisperRequest("Используй Whisper без HyperFrames").disabled,
    false,
  );
  assert.equal(whisperRequest("Добавь субтитры").requested, true);
  assert.equal(
    directionFor([], "auto", null, "HyperFrames без субтитров").mode,
    "more",
  );
});

test("Cosmetic edits leave sound alone, changed audio invalidates existing timings", async () => {
  const clip = {
    ...scene,
    video: { url: "one", volume: 1, trim: 0 },
    title: { position: "bottom" },
  };
  const current = { scenes: [clip] };
  const body = { scenes: [{ ...clip, text: "Новый титр" }] };
  const options = {
    enabled: true,
    body,
    current,
    report: () => {},
    warnings: [],
    signal: new AbortController().signal,
    withEffect: () => assert.fail("no speech expected"),
  };
  assert.match(await autoCaptions(options), /не менялся/);
  body.scenes[0].video = { ...clip.video, url: "two" };
  options.withEffect = () => {
    throw new InputError("Whisper вернул некорректные таймкоды.");
  };
  assert.match(await autoCaptions(options), /не завершено/);
  assert.equal(options.warnings.length, 1);
  assert.equal(body.captions, undefined);
  current.captions = [{ text: "слово", startMs: 0, endMs: 440 }];
  const warnings = [];
  reviewTimeline({
    body,
    current,
    graphics: [],
    photos: [],
    direction: { mode: "auto" },
    warnings,
    modelReview: "Проверено",
  });
  assert.ok(warnings.some((w) => w.includes("исходники")));
  assert.ok(warnings.some((w) => w.includes("перекрывает")));
  assert.equal(body.scenes[0].title.position, "bottom");
});
