import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import path from "node:path";
const audioFile = process.argv[2];
assert.ok(audioFile, "Pass a WAV file with speech in its first 5 seconds");
const base = "http://127.0.0.1:" + (process.env.TITAN_CHECK_PORT || 3000);
const browser = await chromium.launch({
  executablePath: process.env.TITAN_RENDER_BROWSER || "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
const page = await browser.newPage({ viewport: { width: 1400, height: 960 } });
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("response", async (r) => {
  if (r.status() >= 400 && r.url().includes("/api/"))
    console.log(r.url(), r.status(), (await r.text()).slice(0, 170));
});
const button = (name) => page.getByRole("button", { name, exact: true });
try {
  await page.goto(base);
  await button("Создать аккаунт").click();
  await page.getByLabel("Логин").fill("fx" + Date.now());
  await page.getByLabel("Пароль").fill(crypto.randomUUID());
  await button("Зарегистрироваться").click();
  await page.getByLabel("Сообщение агенту").waitFor();
  await button("Агенты").click();
  await page.locator("select[name=model]").selectOption("gpt-5.4");
  await page.locator("input[name=key]").fill("demo-test-only");
  await Promise.all([
    page.waitForResponse(
      (r) => r.url().endsWith("/providers") && r.status() === 200,
    ),
    button("Сохранить и выбрать").click(),
  ]);
  const settings = await (await page.request.get(base + "/api/agent")).json();
  assert.equal(settings.model, "gpt-5.4");
  console.log("Model saved");
  const asset = await (
    await page.request.post(base + "/api/assets", {
      multipart: {
        file: {
          name: path.basename(audioFile),
          mimeType: "audio/wav",
          buffer: readFileSync(audioFile),
        },
      },
    })
  ).json();
  assert.ok(asset.url, asset.error);
  const name = "Эффекты " + Date.now();
  const draft = {
    name,
    scenes: [
      {
        text: "СЛОВА",
        duration: 5,
        color: "#161922",
        image: null,
        motion: "rise",
        transition: "wipe",
      },
    ],
    audio: { url: asset.url, volume: 1, start: 0, trim: 0, duration: 5 },
  };
  const project = await (
    await page.request.post(base + "/api/projects", { data: { draft } })
  ).json();
  assert.ok(project.id, project.error);
  await page.reload();
  await page.getByRole("button", { name: "Мои проекты" }).click();
  await button(name).click();
  await button("Эффекты").click();
  const file = page.locator(".fx-tools input[type=file]");
  for (const [ext, body] of [
    ["srt", "1\n00:00:00,100 --> 00:00:01,000\nПроверка\n\n"],
    ["vtt", "WEBVTT\n\n00:00:00.200 --> 00:00:01.000\nТитры\n\n"],
  ]) {
    await file.setInputFiles({
      name: "captions." + ext,
      mimeType: "text/plain",
      buffer: Buffer.from(body),
    });
    await page.locator(".fx-line").first().waitFor({ timeout: 5000 });
    assert.equal(
      await page.getByLabel("Реплика 1", { exact: true }).inputValue(),
      ext === "srt" ? "Проверка" : "Титры",
    );
    await button("Убрать субтитры").click();
  }
  console.log("SRT and VTT imported");
  await page.getByLabel("Язык").selectOption("en");
  await button("Распознать речь").click();
  await page.locator(".fx-line").first().waitFor({ timeout: 120000 });
  console.log("Whisper words", await page.locator(".fx-line").count());
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    button("Скачать SRT").click(),
  ]);
  assert.match(readFileSync(await download.path(), "utf8"), /-->/);
  await page.getByLabel("Заголовок").fill("ОРБИТА СЛОВ");
  await page.locator(".fx-tools input[type=range]").press("ArrowLeft");
  await button("Создать заставку").click();
  await page.getByLabel("Анимация текста").waitFor({ timeout: 200000 });
  await button("Сохранить").click();
  await page.getByText("Сохранено", { exact: true }).waitFor();
  const saved = await (
    await page.request.get(base + "/api/projects/" + project.id)
  ).json();
  assert.ok(saved.captions.length);
  assert.equal(saved.scenes.length, 2);
  assert.equal(saved.scenes[1].duration, 2);
  console.log("HyperFrames clip saved");
  await button("Экспорт MP4").click();
  const link = page.getByRole("link", { name: "Скачать MP4" });
  await link.waitFor({ timeout: 150000 });
  const output = await page.request.get(
    base + (await link.getAttribute("href")),
  );
  assert.ok(output.ok());
  if (process.env.TITAN_CHECK_OUTPUT)
    await (
      await import("node:fs/promises")
    ).writeFile(process.env.TITAN_CHECK_OUTPUT, await output.body());
  assert.deepEqual(errors, []);
  console.log("Exported MP4 with sound, motion and captions");
} finally {
  await browser.close();
}
