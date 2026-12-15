import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync } from "node:fs";
import { templates } from "./templates.mjs";
import styles from "../src/video/styles.json" with { type: "json" };
import looks from "../src/video/presets.json" with { type: "json" };
import formats from "../src/video/formats.json" with { type: "json" };
import { emptyHistory, remember, step } from "../src/video/history.ts";

function luminance(color) {
  const linear = [1, 3, 5].map((i) => {
    const s = parseInt(color.slice(i, i + 2), 16) / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}
test("Director presets use the same public IDs and readable palettes as the player", () => {
  assert.deepEqual(
    Object.keys(styles).filter((k) => !Object.hasOwn(looks, k)),
    ["sticker", "pulse", "screencast", "poster", "diagram"],
  );
  assert.equal(Object.keys(looks).length, 20);
  const properties = Object.values(looks);
  assert.deepEqual(
    new Set(properties.map((x) => x.transition)),
    new Set(["fade", "cut", "wipe"]),
  );
  assert.ok(new Set(properties.map((x) => x.camera)).size >= 10);
  assert.ok(new Set(properties.map((x) => x.layout)).size >= 4);
  for (const [id, look] of Object.entries(looks)) {
    assert.equal(styles[id], look.label);
    assert.ok(look.direction.length > 35);
    assert.ok(look.seconds >= 1 && look.seconds <= 10);
    assert.ok(
      ["still", "rise", "pop", "reveal", "words", "slam", "focus"].includes(
        look.motion,
      ),
    );
    assert.ok(["wipe", "fade", "cut"].includes(look.transition));
    for (const color of [look.ink, look.accent]) {
      const a = luminance(look.canvas),
        b = luminance(color);
      assert.ok(
        (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 4.5,
        id + " insufficient contrast",
      );
    }
  }
});
test("Every style has a working editable recipe and only local, available demo assets", () => {
  const ids = new Set(),
    presented = new Set();
  for (const item of templates) {
    assert.ok(!ids.has(item.id));
    ids.add(item.id);
    assert.ok(item.scenes.length > 1 && item.scenes.length <= 12);
    for (const scene of item.scenes) {
      assert.ok(Object.hasOwn(looks, scene.style));
      presented.add(scene.style);
      assert.ok(scene.duration >= 1 && scene.duration <= 10);
      assert.ok(scene.text.trim().length > 0 && scene.text.length <= 80);
      assert.match(scene.color, /^#[0-9a-f]{6}$/i);
      if (scene.image) {
        assert.match(scene.image, /^\/media\/(orbit|moon|titan)\.jpg$/);
        assert.ok(
          existsSync(new URL("../public" + scene.image, import.meta.url)),
        );
      }
    }
  }
  assert.deepEqual(presented, new Set(Object.keys(looks)));
});
test("Render and preview canvases match published ratios and H.264 dimensions", () => {
  for (const [id, { width, height }] of Object.entries(formats)) {
    const [x, y] = id.split(":").map(Number);
    assert.equal(width * y, height * x);
    assert.equal((width % 2) + (height % 2), 0);
  }
  assert.deepEqual(formats["9:16"], { width: 720, height: 1280 });
});
test("Undo coalesces typing, preserves saved revisions, and drops redo after a new edit", () => {
  const original = {
    id: "a",
    revision: 4,
    name: "Пример",
    scenes: [{ text: "А" }],
  };
  let history = remember(emptyHistory(), original, 9);
  const edit = { ...original, scenes: [{ text: "Б" }] };
  history = remember(history, edit, 10, true);
  assert.equal(history.past.length, 1);
  const saved = { ...edit, revision: 5, folderId: "new", format: "4:5" };
  const undone = step(history, saved, 15, "undo");
  assert.equal(undone.project.scenes[0].text, "А");
  assert.equal(undone.project.format, undefined);
  assert.equal(undone.project.revision, 5);
  assert.equal(undone.project.folderId, "new");
  assert.equal(undone.frame, 9);
  assert.equal(
    step(undone.history, undone.project, 9, "redo").project.format,
    "4:5",
  );
  const branch = remember(undone.history, undone.project, 9);
  assert.equal(step(branch, edit, 10, "redo"), null);
  for (let i = 0; i < 80; i++) history = remember(history, original, i);
  assert.equal(history.past.length, 50);
});
