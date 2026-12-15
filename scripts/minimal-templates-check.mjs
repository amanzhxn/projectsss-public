// Run from the repo root. The catalog, Player, project editor, SQLite API and
// template recipes are real; only the browser's build is served from memory.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { chromium } from "@playwright/test";
import { build } from "vite";
import { templates } from "../server/templates.mjs";

const cases = ["paper-title", "object-light", "quiet-edit"].map((id) => {
  const template = templates.find((t) => t.id === id);
  assert.ok(template, id);
  return template;
});
const outputs = process.argv[2];
if (outputs) await mkdir(outputs, { recursive: true });
const bundle = await build({ logLevel: "error", build: { write: false } });
const types = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".ttf": "font/ttf",
  ".woff": "font/woff",
  ".jpg": "image/jpeg",
};
const pages = new Map(
  bundle.output.map((item) => [
    "/" + item.fileName,
    [
      types[path.extname(item.fileName)],
      item.type === "chunk" ? item.code : item.source,
    ],
  ]),
);
for (const asset of [
  "/Manrope.ttf",
  "/TitanKazakh.woff",
  "/media/orbit.jpg",
  "/media/moon.jpg",
  "/media/titan.jpg",
]) {
  pages.set(asset, [
    types[path.extname(asset)],
    await readFile("public" + asset),
  ]);
}
const data = await mkdtemp(path.join(tmpdir(), "titan-templates-"));
const server = spawn(process.execPath, ["server/index.mjs"], {
  env: {
    ...process.env,
    PORT: "0",
    TITAN_DATA_DIR: data,
    TITAN_HOST: "127.0.0.1",
    TITAN_TEST: "1",
  },
  stdio: ["ignore", "pipe", "inherit"],
});
let browser;
const lines = createInterface({ input: server.stdout });
const normalize = (s) => s.trim().replace(/\s+/g, " ");
try {
  const [line] = await once(lines, "line", {
    signal: AbortSignal.timeout(15000),
  });
  const port = line.match(/порт (\d+)/)?.[1];
  assert.ok(port, line);
  const origin = "http://127.0.0.1:" + port;
  browser = await chromium.launch({
    executablePath: process.env.TITAN_RENDER_BROWSER,
  });
  const page = await browser.newPage({
    viewport: { width: 1366, height: 820 },
    reducedMotion: "reduce",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(9000);
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const local = pages.get(
      url.pathname === "/" ? "/index.html" : url.pathname,
    );
    return local
      ? route.fulfill({ status: 200, contentType: local[0], body: local[1] })
      : route.continue();
  });
  const button = (name) =>
    page.getByRole("button", { name, exact: typeof name === "string" });
  const label = (name) => page.getByLabel(name);
  async function seek(range, frame) {
    await range.evaluate((input, n) => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      ).set.call(input, String(n));
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, frame);
  }
  async function visualCheck(canvas, text, description) {
    await text.waitFor();
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    await canvas.locator("img").evaluateAll(async (imgs) => {
      await Promise.all(imgs.map((img) => img.decode()));
    });
    const bounds = await canvas.boundingBox();
    const glyphs = await text.evaluate((node, outer) => {
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      const range = document.createRange(),
        visible = [];
      for (let char = walker.nextNode(); char; char = walker.nextNode()) {
        if (!char.textContent.trim()) continue;
        range.selectNodeContents(char);
        const rgb = getComputedStyle(char.parentElement)
          .color.match(/[\d.]+/g)
          .slice(0, 3)
          .map(Number);
        for (const box of range.getClientRects())
          if (box.width && box.height)
            visible.push({
              x: box.x - outer.x,
              y: box.y - outer.y,
              width: box.width,
              height: box.height,
              rgb,
            });
      }
      return visible;
    }, bounds);
    assert.ok(glyphs.length, description + " has text");
    for (const r of glyphs) {
      assert.ok(
        r.x >= -1 &&
          r.y >= -1 &&
          r.x + r.width <= bounds.width + 1 &&
          r.y + r.height <= bounds.height + 1,
        description +
          " glyphs must remain inside the card/frame: " +
          JSON.stringify(r),
      );
      assert.ok(r.height >= 10, description + " text should remain legible");
    }
    // Sample the actual image/scrim under the text rather than guessing the
    // background from the chosen theme. Hiding the title preserves layout.
    const restore = await text.evaluate((node) => {
      const old = node.style.visibility;
      node.style.visibility = "hidden";
      return old;
    });
    let captured;
    try {
      captured = await canvas.screenshot({ animations: "disabled" });
    } finally {
      await text.evaluate(
        (node, old) => (node.style.visibility = old),
        restore,
      );
    }
    const smallest = await page.evaluate(
      async ({ png, glyphs }) => {
        const binary = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
        const bmp = await createImageBitmap(
          new Blob([binary], { type: "image/png" }),
        );
        const cv = new OffscreenCanvas(bmp.width, bmp.height),
          ctx = cv.getContext("2d");
        ctx.drawImage(bmp, 0, 0);
        const pix = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
        const luma = (rgb) =>
          rgb
            .map((n) => n / 255)
            .map((v) =>
              v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
            )
            .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
        return Math.min(
          ...glyphs.flatMap(({ x, y, width, height, rgb }) => {
            const a = luma(rgb);
            return [0.2, 0.5, 0.8].map((frac) => {
              const xx = Math.max(
                0,
                Math.min(bmp.width - 1, Math.floor(x + width * frac)),
              );
              const yy = Math.max(
                0,
                Math.min(bmp.height - 1, Math.floor(y + height / 2)),
              );
              const i = 4 * (yy * bmp.width + xx);
              const b = luma([pix[i], pix[i + 1], pix[i + 2]]);
              return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
            });
          }),
        );
      },
      { png: captured.toString("base64"), glyphs },
    );
    assert.ok(
      smallest >= 4.5,
      description + " sampled contrast " + smallest.toFixed(2) + ":1",
    );
    assert.equal(await page.locator(".player-error").count(), 0);
  }
  await page.goto(origin);
  await button("Создать аккаунт").click();
  await label("Логин").fill("minimal" + Date.now());
  await page.getByLabel("Пароль", { exact: true }).fill(crypto.randomUUID());
  await button("Зарегистрироваться").click();
  await button("Обзор").click();

  for (const t of cases) {
    const card = button("Просмотреть " + t.name);
    await card.scrollIntoViewIfNeeded();
    await page.mouse.move(0, 0);
    await visualCheck(
      card,
      card.locator(".poster-word"),
      t.id + " desktop card",
    );
    if (outputs)
      await card.screenshot({
        path: path.join(outputs, t.id + "-card.png"),
        animations: "disabled",
      });
    await card.click();
    const dialog = page.getByRole("dialog", { name: "Просмотр шаблонов" });
    const canvas = dialog.locator("[data-titan-frame]");
    const range = dialog.getByLabel("Кадр превью");
    await range.waitFor();
    const expectedRatio = t.format.split(":").map(Number);
    const bounds = await canvas.boundingBox();
    assert.ok(
      Math.abs(
        bounds.width / bounds.height - expectedRatio[0] / expectedRatio[1],
      ) < 0.015,
      t.id,
    );
    let start = 0;
    for (let i = 0; i < t.scenes.length; i++) {
      const scene = t.scenes[i],
        duration = Math.round(30 * scene.duration);
      await seek(range, start + Math.floor(duration * 0.6));
      const text = canvas.locator("[data-titan-title]");
      await page.waitForFunction(
        (wanted) =>
          document
            .querySelector(".template-feed [data-titan-title]")
            ?.textContent.trim()
            .replace(/\s+/g, " ") === wanted,
        normalize(scene.text),
      );
      await visualCheck(canvas, text, t.id + " scene " + (i + 1));
      if (outputs)
        await canvas.screenshot({
          path: path.join(outputs, t.id + "-" + (i + 1) + ".png"),
          animations: "disabled",
        });
      start += duration;
    }
    await dialog
      .getByRole("button", { name: "Использовать шаблон", exact: true })
      .click();
    await label("Формат ролика").waitFor();
    assert.equal(await label("Формат ролика").inputValue(), t.format);
    const all = await (await page.request.get(origin + "/api/projects")).json();
    const p = all.find((p) => p.templateId === t.id);
    assert.ok(p, t.id + " project created through real API");
    assert.equal(p.format, t.format);
    assert.deepEqual(p.scenes, t.scenes);
    if (t.format === "4:5") {
      await label("Формат ролика").selectOption("16:9");
      const edited = page.locator(".editor [data-titan-frame]");
      const ratio = await edited.boundingBox();
      assert.ok(Math.abs(ratio.width / ratio.height - 16 / 9) < 0.015);
      await visualCheck(
        edited,
        edited.locator("[data-titan-title]"),
        t.id + " 16:9 edited first shot",
      );
    }
    await button("Вернуться").click();
  }
  const projects = await (
    await page.request.get(origin + "/api/projects")
  ).json();
  assert.equal(
    projects.find((p) => p.templateId === "object-light")?.format,
    "16:9",
    "Editing 4:5 to 16:9 persists",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await button("Меню").click();
  await button("Обзор").click();
  for (const t of cases) {
    const card = button("Просмотреть " + t.name);
    await card.scrollIntoViewIfNeeded();
    await visualCheck(
      card,
      card.locator(".poster-word"),
      t.id + " mobile card",
    );
  }
  assert.deepEqual(errors, []);
  console.log(
    "Minimal templates: six catalog covers and nine native scene frames passed sampled contrast and layout; all three created; 4:5 → 16:9 persisted.",
  );
} finally {
  await browser?.close();
  lines.close();
  if (server.exitCode === null && server.signalCode === null) {
    const close = once(server, "exit");
    server.kill();
    await close;
  }
  await rm(data, { recursive: true, force: true });
}
