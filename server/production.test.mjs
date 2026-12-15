import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runProduction } from "./agent-production.mjs";
import {
  editFence,
  privateSources,
  chooseCanvas,
} from "./production-policy.mjs";
import { providerReply } from "./provider-stream.mjs";
import { directionFor } from "./direction.mjs";
import { reviewPreview, inspectionPlan } from "./render-analysis.mjs";
import { audioProfile, alignCuts, soundtrackFor } from "./attachments.mjs";
import { toolRegistry } from "./tool-registry.mjs";

const scene = {
  text: "Первый кадр",
  duration: 2,
  motion: "rise",
  transition: "cut",
  color: "#003344",
  source: null,
  trim: null,
  graphic: null,
  imageQuery: null,
  layout: "full",
};
const plan = {
  text: "Предлагаю две сцены.",
  name: "История",
  review: "Вторая сцена завершает движение.",
  scenes: [scene, { ...scene, text: "Финал" }],
  edits: [],
};
const patch = {
  scene: 2,
  motion: "focus",
  transition: null,
  size: null,
  position: null,
  reason: "Другая крупность в финале.",
};

function production({
  quality = "professional",
  message = "Собери две сцены",
  current = null,
  generate,
  previewProject,
  reviewFrames = false,
  stylePreset,
  signal = new AbortController().signal,
}) {
  const direction = directionFor([], "auto", null, message);
  const fence = editFence(message, current);
  const canvas = chooseCanvas(undefined, message, current);
  return runProduction({
    root: process.cwd(),
    data: "",
    owner: "test",
    previewProject,
    current,
    assets: [],
    signal,
    report: () => {},
    created: [],
    context: {
      quality,
      autoWhisper: false,
      webImages: false,
      message,
      format: canvas ?? "9:16",
      direction,
      stylePreset,
    },
    provider: { label: "Fixture", vision: true },
    generate,
    assertFresh: () => {},
    validate: () => {},
    canvas,
    fence,
    reviewFrames,
    speechRequest: { disabled: true, requested: false },
  });
}
test("SSE requires a complete response and forwards only visible text, never thinking or tool data", async () => {
  const value = JSON.stringify({ text: 'Заголовок "А" 🎬', review: "private" });
  const content = [value.slice(0, 10), value.slice(10, 21), value.slice(21)];
  for (const id of ["openai", "deepseek", "anthropic", "gemini"]) {
    const pieces = {
      openai: [
        { type: "response.reasoning_summary_text.delta", delta: "not text" },
        ...content.map((delta) => ({
          type: "response.output_text.delta",
          delta,
        })),
        {
          type: "response.completed",
          response: { usage: { input_tokens: 4, output_tokens: 6 } },
        },
      ],
      deepseek: [
        { choices: [{ delta: { reasoning_content: "not text" } }] },
        ...content.map((content) => ({ choices: [{ delta: { content } }] })),
        {
          choices: [{ finish_reason: "stop" }],
          usage: { prompt_tokens: 4, completion_tokens: 6 },
        },
      ],
      gemini: [
        {
          candidates: [
            { content: { parts: [{ thought: true, text: "not text" }] } },
          ],
        },
        ...content.map((text) => ({
          candidates: [{ content: { parts: [{ text }] } }],
        })),
        {
          candidates: [{ finishReason: "STOP" }],
          usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 6 },
        },
      ],
      anthropic: [
        { type: "message_start", message: { usage: { input_tokens: 4 } } },
        {
          type: "content_block_start",
          index: 1,
          content_block: { type: "tool_use", name: "titan_edit_plan" },
        },
        ...content.map((partial_json) => ({
          type: "content_block_delta",
          index: 1,
          delta: { type: "input_json_delta", partial_json },
        })),
        { type: "message_delta", usage: { output_tokens: 6 } },
        { type: "message_stop" },
      ],
    }[id];
    const response = (events) =>
      new Response(
        events.map((e) => "data: " + JSON.stringify(e) + "\r\n\r\n").join(""),
        { headers: { "Content-Type": "text/event-stream" } },
      );
    const visible = [];
    let usage;
    assert.equal(
      await providerReply(response(pieces), id, {
        onText: (d) => visible.push(d),
        onUsage: (u) => (usage = u),
      }),
      value,
    );
    assert.equal(visible.join(""), JSON.parse(value).text);
    assert.deepEqual(usage, { input: 4, output: 6 });
    await assert.rejects(
      providerReply(response(pieces.slice(0, -1)), id),
      /прервал/,
    );
  }
});

test("Professional repairs a rejected storyboard then verifies the critic patch with real FFmpeg measurements", async () => {
  const frame = readFileSync("public/media/moon.jpg");
  let planner = 0,
    critic = 0;
  const result = await production({
    message: "Сделай рекламный ролик 4:5 в стиле кино",
    stylePreset: "cinematic",
    generate: async ({ tool, images, context, instructions, onUsage }) => {
      onUsage({ input: 100, output: 50 });
      if (tool === "titan_edit_plan") {
        assert.match(instructions, /cinematic/);
        if (++planner === 1)
          return JSON.stringify({
            ...plan,
            scenes: [{ ...scene, duration: 30 }],
          });
        assert.match(context.validationError, /duration/);
        return JSON.stringify(plan);
      }
      critic++;
      assert.equal(images.length, 0);
      assert.equal(context.metrics.checkedFrames, 2);
      assert.ok(context.metrics.samples[0].luma > 0);
      return JSON.stringify({
        summary: "В обеих сценах повторяется движение.",
        patches: [patch],
      });
    },
    previewProject: ({ snapshot, quality, signal }) => {
      const plan = inspectionPlan(snapshot, quality);
      return reviewPreview({
        snapshot,
        plan,
        frames: plan.samples.map(() => frame),
        layouts: new Map(),
        signal,
      });
    },
  });
  const review = result.review.production;
  assert.equal(critic, 1);
  assert.equal(review.calls, 3);
  assert.deepEqual(review.usage, { input: 300, output: 150 });
  assert.equal(review.passes.length, 2, JSON.stringify(review));
  assert.equal(review.fixes.length, 2);
  assert.equal(result.body.format, "4:5");
  assert.equal(result.body.scenes[1].motion, "focus");
  assert.ok(result.body.scenes.every((s) => s.style === "cinematic"));
  assert.ok(!JSON.stringify(review).includes("/9j/"));
});

test("Masterpiece uses only opted-in frames and rolls back a regression without touching the original", async () => {
  let pass = 0;
  const result = await production({
    quality: "masterpiece",
    stylePreset: "luxury",
    reviewFrames: true,
    generate: async ({ tool, images, context }) => {
      if (tool === "titan_edit_plan") return JSON.stringify(plan);
      assert.equal(images.length, 6);
      assert.equal(context.imageSamples.length, 6);
      return JSON.stringify({
        summary: "Проверил два плана.",
        patches: [patch],
      });
    },
    previewProject: async () => ({
      metrics: {
        samples: Array.from({ length: 12 }, (_, frame) => ({ frame })),
      },
      frames: Array.from({ length: 12 }, () => Buffer.from("frame")),
      issues: ++pass === 2 ? [{ scene: 2, code: "black-frame" }] : [],
      warnings: [],
    }),
  });
  assert.equal(pass, 2);
  assert.equal(result.body.scenes[1].motion, "rise");
  assert.equal(result.review.production.fixes.length, 0);
  assert.match(result.review.production.notes.join(" "), /предыдущий вариант/);
});

test("Fast locks the requested scene and field even when the model rewrites the whole project", async () => {
  const current = {
    name: "Мой проект",
    scenes: [
      { text: "А", duration: 3, color: "#aaaaaa", image: null },
      { text: "Б", duration: 4, color: "#bbbbbb", image: null },
    ],
  };
  const edit = { ...scene, text: "Заменено", duration: 6, applyStyle: true };
  const output = {
    ...plan,
    scenes: null,
    edits: [
      { ...edit, scene: 1 },
      { ...edit, scene: 2 },
    ],
  };
  const result = await production({
    quality: "fast",
    current,
    stylePreset: "luxury",
    message: "Измени только текст второй сцены, остальное не трогай",
    generate: async () => JSON.stringify(output),
  });
  assert.deepEqual(result.body, {
    ...current,
    scenes: [current.scenes[0], { ...current.scenes[1], text: "Заменено" }],
  });
  assert.equal(current.scenes[1].text, "Б");
  assert.equal(result.review.production.calls, 1);
  assert.equal(result.review.production.passes.length, 0);
  assert.ok(privateSources("Только из моих фото, без поиска"));
  const oldStyle = {
    ...current,
    scenes: [current.scenes[0], { ...current.scenes[1], style: "documentary" }],
  };
  const targeted = await production({
    quality: "fast",
    current: oldStyle,
    stylePreset: "luxury",
    message: "Замени заголовок второй сцены на «Заменено»",
    generate: async () => JSON.stringify(output),
  });
  assert.deepEqual(targeted.body.scenes[1], {
    ...oldStyle.scenes[1],
    text: "Заменено",
  });
});

test("An explicit temporary provider failure is retried once, but cancellation and rate limits are terminal", async () => {
  let count = 0;
  const output = await production({
    generate: async () => {
      if (count++ === 0)
        throw Object.assign(new Error("503"), { retryable: true });
      return JSON.stringify({ ...plan, scenes: null, name: null });
    },
  });
  assert.equal(count, 2);
  assert.equal(output.body, null);
  const signal = AbortSignal.abort();
  const registry = toolRegistry({
    enabled: { timeline: true },
    signal,
    log: [],
  });
  await assert.rejects(
    registry.run("timeline", { count: 1 }, () => assert.fail()),
    { name: "AbortError" },
  );
  await assert.rejects(
    registry.run("unknown", {}, () => assert.fail()),
    /недоступен/,
  );
  count = 0;
  await assert.rejects(
    production({
      generate: async () => {
        count++;
        throw new Error("429");
      },
    }),
    /429/,
  );
  assert.equal(count, 1);
});

test("PCM accents adjust eligible cuts without changing total length; references stay out of the mix", () => {
  const pcm = Buffer.alloc(4 * 8000 * 2);
  for (let i = 0; i < 320; i++) pcm.writeInt16LE(15000, 52 * 640 + i * 2);
  const profile = audioProfile(pcm);
  assert.deepEqual(profile.accentSeconds, [2.08]);
  const spec = { source: 1, start: 0, trim: 0, volume: 0.3 };
  const asset = { kind: "audio", duration: 4, url: "/files/uploads/music.m4a" };
  const scenes = [{ duration: 2 }, { duration: 2 }];
  assert.throws(
    () => soundtrackFor(spec, [{ ...asset, reference: true }], scenes),
    /референс/,
  );
  const track = soundtrackFor(spec, [asset], scenes);
  assert.equal(
    alignCuts(scenes, track, profile, "Синхронизируй под бит").length,
    1,
  );
  assert.deepEqual(
    scenes.map((s) => Math.round(s.duration * 30)),
    [62, 58],
  );
});
