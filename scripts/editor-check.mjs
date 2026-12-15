// Run from the repo root with Playwright Chromium and system FFmpeg installed.
// The real app and API use a disposable user/database and a generated clip.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, mkdir, rm, readFile } from "node:fs/promises";
import { spawn, execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
import { build } from "vite";

const files = new Map();
const bundle = await build({ build: { write: false }, logLevel: "error" });
for (const item of bundle.output) {
  const name = item.fileName;
  files.set("/" + name, [
    name.endsWith(".css")
      ? "text/css"
      : name.endsWith(".html")
        ? "text/html"
        : "text/javascript",
    item.type === "chunk" ? item.code : item.source,
  ]);
}
for (const name of [
  "Manrope.ttf",
  "TitanKazakh.woff",
  "media/moon.jpg",
  "media/orbit.jpg",
  "media/titan.jpg",
]) {
  files.set("/" + name, [
    name.endsWith(".ttf")
      ? "font/ttf"
      : name.endsWith(".woff")
        ? "font/woff"
        : "image/jpeg",
    await readFile(path.join("public", name)),
  ]);
}
const data = await mkdtemp(path.join(tmpdir(), "titan-editor-check-"));
const shots = process.argv[2];
if (shots) await mkdir(shots, { recursive: true });
const server = spawn(process.execPath, ["server/index.mjs"], {
  env: {
    ...process.env,
    TITAN_HOST: "127.0.0.1",
    TITAN_DATA_DIR: data,
    PORT: "0",
    TITAN_TEST: "1",
  },
  stdio: ["ignore", "pipe", "inherit"],
});
let browser;
const startup = createInterface({ input: server.stdout });
try {
  const [line] = await once(startup, "line", {
    signal: AbortSignal.timeout(15000),
  });
  const port = line.match(/порт (\d+)/)?.[1];
  assert.ok(port, "Local API did not start");
  const url = "http://127.0.0.1:" + port;
  const clip = path.join(data, "scene.mp4");
  execFileSync("ffmpeg", [
    "-nostdin",
    "-v",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=duration=4:size=256x144:rate=30",
    "-c:v",
    "libx264",
    "-threads",
    "1",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    clip,
  ]);
  browser = await chromium.launch({
    executablePath: process.env.TITAN_RENDER_BROWSER,
  });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 940 },
  });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (route) => {
    const request = new URL(route.request().url());
    const file =
      request.origin === url &&
      files.get(request.pathname === "/" ? "/index.html" : request.pathname);
    return file
      ? route.fulfill({ status: 200, contentType: file[0], body: file[1] })
      : route.continue();
  });
  const b = (name) =>
    page.getByRole("button", { name, exact: typeof name === "string" });
  const label = (name) => page.getByLabel(name);
  const title = page.locator(".editor textarea[dir=auto]");
  const position = label("Позиция курсора");
  const frame = page.locator(".assembly-clock time");
  const save = async () => {
    await b("Сохранить").click();
    await page.getByText("Сохранено", { exact: true }).waitFor();
  };
  async function seek(value) {
    await position.evaluate((el, n) => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      ).set.call(el, String(n));
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }, value);
    await page.locator(`.assembly-clock time[data-frame="${value}"]`).waitFor();
  }

  await page.goto(url);
  await b("Создать аккаунт").click();
  await label("Логин").fill("editor" + Date.now());
  await page.getByLabel("Пароль", { exact: true }).fill(crypto.randomUUID());
  await b("Зарегистрироваться").click();
  await b("Обзор").click();
  await b("Использовать Мастерская").click();
  await label("Формат ролика").waitFor();
  const media = page.locator('.editor input[type=file][accept*=".mp4"]');
  await media.setInputFiles(clip);
  await page.getByText("Убрать фон сцены", { exact: true }).waitFor();
  await label("Формат ролика").selectOption("16:9");
  await label("Анимация текста").selectOption("still");
  await label("Переход").selectOption("cut");
  await label("Оформление сцены").selectOption("cinematic");
  assert.equal(await label("Анимация текста").inputValue(), "still");
  assert.equal(await label("Переход").inputValue(), "cut");
  await label("Длительность").press("ArrowLeft");
  assert.equal(
    Number(await label("Длительность").inputValue()),
    86,
    "Duration precision: 1 frame with arrows",
  );
  await label("Длительность").press("ArrowRight");
  await title.fill("ҚАЗАҚША\nЖАҢА КАДР");
  await page.locator(".preview-label").click();
  await page.getByText("Сохранено", { exact: true }).waitFor();
  const loaded = async () =>
    (await (await page.request.get(url + "/api/projects")).json())[0];
  const original = await loaded();
  assert.equal(original.format, "16:9");
  assert.equal(original.scenes[0].duration, 2.9);
  assert.equal(original.scenes[0].text, "ҚАЗАҚША\nЖАҢА КАДР");
  assert.ok(original.scenes[0].video?.url.endsWith(".mp4"));
  assert.equal(original.scenes[0].motion, "still");
  assert.equal(original.scenes[0].transition, "cut");
  const preview = page.locator("[data-titan-frame]");
  const rect = await preview.boundingBox();
  assert.ok(Math.abs(rect.width / rect.height - 16 / 9) < 0.02);
  await label("Безопасная зона").check();
  await page.locator(".titan-monitor .safe-zone").waitFor();
  assert.equal(await preview.locator(".safe-zone").count(), 0);

  await seek(30);
  await b("Кадр вперёд").click();
  assert.equal(await frame.getAttribute("data-frame"), "31");
  await position.press("ArrowLeft");
  assert.equal(await frame.getAttribute("data-frame"), "30");
  await b("Разделить сцену").click();
  assert.equal(await page.locator('[data-lane="video"] button').count(), 4);
  assert.equal(
    await frame.getAttribute("data-frame"),
    "30",
    "Split leaves playhead on the cut.",
  );
  const offset = await page.locator(".assembly-grid").evaluate((el) => {
    const ruler = el.querySelector(".assembly-ruler");
    const second = el.querySelectorAll('[data-lane="video"] button')[1];
    const guide = el.querySelector(".assembly-guide");
    const rb = ruler.getBoundingClientRect();
    return {
      guide: guide.getBoundingClientRect().left,
      cut: second.getBoundingClientRect().left,
      x: rb.left,
      width: rb.width,
    };
  });
  assert.ok(Math.abs(offset.guide - offset.cut) < 2);
  assert.ok(
    Math.abs((offset.cut - offset.x) / offset.width - 30 / 300) < 0.005,
  );
  await b("Отменить изменение").click();
  assert.equal(await page.locator('[data-lane="video"] button').count(), 3);
  await page.keyboard.press("Control+Shift+z");
  assert.equal(await page.locator('[data-lane="video"] button').count(), 4);
  await label("Масштаб шкалы").selectOption("4");
  const scroll = page.locator(".assembly-scroll");
  assert.equal(
    await scroll.evaluate((el) => el.scrollWidth > 3 * el.clientWidth),
    true,
  );
  await label("Масштаб шкалы").selectOption("1");

  await b("Эффекты").click();
  const srt = Buffer.from(
    "1\n00:00:00,400 --> 00:00:01,800\nҚазақша реплика\n",
  );
  await page
    .locator('.editor input[accept=".srt,.vtt"]')
    .setInputFiles({ name: "track.srt", mimeType: "text/plain", buffer: srt });
  await page.locator('[data-lane="captions"] i').waitFor();
  await save();
  const saved = await loaded();
  assert.equal(saved.scenes[0].duration, 1);
  assert.equal(saved.scenes[1].duration, 1.9);
  assert.equal(saved.scenes[1].video.trim, 1);
  assert.equal(saved.scenes[0].video.url, saved.scenes[1].video.url);
  assert.equal(saved.captions[0].startMs, 400);
  assert.equal(saved.captions[0].endMs, 1800);
  assert.equal(saved.captions[0].text.trim(), "Қазақша реплика");
  assert.equal(saved.format, "16:9");

  await b("Вернуться").click();
  await page.reload();
  await b(/Мои проекты/).click();
  await b("Мастерская").click();
  assert.equal(await label("Формат ролика").inputValue(), "16:9");
  assert.equal(await label("Анимация текста").inputValue(), "still");
  assert.equal(await page.locator('[data-lane="video"] button').count(), 4);
  await seek(18);
  await page
    .locator("[data-titan-caption]")
    .getByText("Қазақша реплика")
    .waitFor();
  await b("Воспроизвести").click();
  await page.waitForFunction(
    () =>
      Number(document.querySelector(".assembly-clock time")?.dataset.frame) >
      30,
  );
  await b("Пауза").click();
  assert.equal(await page.locator(".player-error").count(), 0);
  if (shots)
    await page.screenshot({ path: path.join(shots, "editor-desktop.png") });
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    assert.equal(
      await page.evaluate(
        () => document.querySelector(".editor").scrollWidth <= innerWidth,
      ),
      true,
    );
    const work = await page.locator(".preview-area").boundingBox();
    const assembly = await page.locator(".assembly").boundingBox();
    const inspector = await page.locator(".properties").boundingBox();
    assert.ok(
      assembly.y >= work.y + work.height - 0.5 &&
        inspector.y >= assembly.y + assembly.height - 0.5,
      "On a phone the preview and timeline precede the inspector without empty side columns",
    );
    const picture = await preview.boundingBox();
    assert.ok(
      picture.y >= work.y && picture.y + picture.height <= work.y + work.height,
    );
    assert.ok(Math.abs(picture.width / picture.height - 16 / 9) < 0.03);
  }
  if (shots)
    await page.screenshot({
      path: path.join(shots, "editor-mobile.png"),
      fullPage: true,
    });
  assert.deepEqual(errors, []);
  console.log(
    "Editor · real app, uploaded MP4, format-safe preview, one-frame seek and trim, accurate splits, history, captions, idle save and reload verified.",
  );
} finally {
  await browser?.close();
  startup.close();
  if (server.exitCode === null && server.signalCode === null) {
    const closing = once(server, "exit");
    server.kill();
    await closing;
  }
  await rm(data, { recursive: true, force: true });
}
