// Production UI + owner-scoped real uploads/analysis/plan application.
// The provider alone is replaced by a deterministic in-process mock; unknown
// network destinations fail closed. Never opens the user's data directory.
import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";

assert.ok(existsSync("dist/index.html"), "Run npm run build first");
const data = mkdtempSync(path.join(tmpdir(), "titan-reference-ui-"));
const model = path.join(data, "fixture-model.mjs");
const capture = path.join(data, "provider.ndjson");
const reference = path.join(data, "synthetic-reference.mp4");
writeFileSync(
  model,
  `
  import { appendFileSync } from "node:fs";
  import path from "node:path";
  globalThis.fetch = async (url, opts) => {
    const u = new URL(url);
    if (u.origin !== "https://api.openai.com" || u.pathname !== "/v1/responses")
      throw Error("Unexpected external request");
    const body = JSON.parse(opts.body);
    const parts = Array.isArray(body.input) ? body.input[0].content : [];
    const context = JSON.parse(typeof body.input === "string" ? body.input : parts.find(p=>p.type==="input_text").text);
    const source = context.attachments?.find(a=>!a.reference && a.kind==="image");
    appendFileSync(path.join(process.env.TITAN_DATA_DIR, "provider.ndjson"), JSON.stringify({
      visualInputs: parts.filter(p=>p.type==="input_image").length,
      containsFilename: JSON.stringify(context).includes("synthetic-reference.mp4"),
      containsUploadUrl: JSON.stringify(context).includes("/files/uploads/"),
    }) + "\\n");
    const plan = {
      text: "Оригинальный монтаж с окном терминала.",
      name: "Монтаж по мотивам",
      review: "Указаны только применённые приёмы.",
      brief: null, soundtrack: null, edits: [],
      techniqueFamily: "mint-terminal",
      scenes: [{
        text: "Собери идею",
        duration: 2,
        color: "#122421",
        motion: "rise",
        transition: "cut",
        imageQuery: null,
        graphic: null,
        layout: "full",
        source: source?.number ?? null,
        trim: null,
        treatment: {
          palette: "ink",
          panel: {kind:"terminal",label:"Проверка",items:["Проверяем шаг","Получаем результат"],value:null},
          camera: null,
          overlays: [{kind:"highlight",start:0.3,duration:0.3,text:null}],
          progress: "chapter",
        },
      }],
    };
    return Response.json({output:[{content:[{type:"output_text",text:JSON.stringify(plan)}]}]});
  };
`,
);

let server, browser;
try {
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=black:s=160x240:r=30:d=1",
    "-f",
    "lavfi",
    "-i",
    "color=c=white:s=160x240:r=30:d=1.5",
    "-filter_complex",
    "[0:v][1:v]concat=n=2:v=1:a=0[out]",
    "-map",
    "[out]",
    "-threads",
    "1",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    reference,
  ]);
  server = spawn(process.execPath, ["--import", model, "server/index.mjs"], {
    env: {
      ...process.env,
      TITAN_DATA_DIR: data,
      TITAN_HOST: "127.0.0.1",
      TITAN_TEST: "1",
      PORT: "0",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const [line] = await once(createInterface({ input: server.stdout }), "line", {
    signal: AbortSignal.timeout(15000),
  });
  const port = line.match(/порт (\d+)/)?.[1];
  assert.ok(port, line);
  const base = "http://127.0.0.1:" + port;
  browser = await chromium.launch({
    executablePath:
      process.env.TITAN_RENDER_BROWSER ||
      (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const page = await browser.newPage({
    viewport: { width: 1366, height: 860 },
  });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const button = (name) => page.getByRole("button", { name, exact: true });
  const textbox = page.getByLabel("Сообщение агенту", { exact: true });
  const toggle = button("Монтаж по примеру");
  const share = page.getByRole("checkbox", {
    name: /Отправить провайдеру выборочные кадры/,
  });
  const privacy = page.locator(".reference-sharing");
  const openPrivacy = async () => {
    await privacy.waitFor();
    if ((await privacy.getAttribute("open")) === null)
      await privacy.locator("summary").click();
  };
  const hideToast = async () => {
    const toast = button("Скрыть уведомление");
    if (await toast.isVisible()) await toast.click();
  };
  const ready = button("Отправить сообщение");
  const resultCard = () => page.locator(".reference-result").last();
  const bodyPosts = [];
  page.on("request", (request) => {
    if (
      new URL(request.url()).pathname === "/api/agent" &&
      request.method() === "POST"
    )
      bodyPosts.push(request.postDataJSON());
  });
  async function send() {
    const previous = await page.locator(".reference-result").count();
    await ready.click();
    await page.waitForFunction(
      (n) =>
        document.querySelectorAll(".reference-result").length > n ||
        !!document.querySelector(".compose-error"),
      previous,
      { timeout: 35000 },
    );
    assert.equal(
      await page.locator(".compose-error").count(),
      0,
      await page.locator(".compose-error").allTextContents(),
    );
    // The production reader may cancel NDJSON immediately after the terminal
    // event; read the authoritative persisted response instead of DevTools'
    // sometimes unavailable stream body. A new rendered card proves UI ingest.
    const response = await page.request.get(base + "/api/agent");
    assert.ok(response.ok(), await response.text());
    const history = await response.json();
    const item = history.messages.at(-1);
    assert.ok(item?.proposal?.references, JSON.stringify(item));
    return item;
  }
  const captureRows = () =>
    readFileSync(capture, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
  const shot = (filename) =>
    process.env.TITAN_CHECK_SHOTS
      ? page.screenshot({
          path: path.join(process.env.TITAN_CHECK_SHOTS, filename + ".png"),
          animations: "disabled",
        })
      : Promise.resolve();

  await page.goto(base);
  await button("Создать аккаунт").click();
  await page.getByLabel("Логин", { exact: true }).fill("reference-check");
  await page.getByLabel("Пароль", { exact: true }).fill(crypto.randomUUID());
  await button("Зарегистрироваться").click();
  await button("Агенты").click();
  await page
    .getByLabel("API-ключ", { exact: true })
    .fill("fixture-reference-not-a-real-key");
  await button("Сохранить и выбрать").click();
  await button("В студию").click();
  await toggle.press("Enter");
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  await textbox.fill(
    "Сделай оригинальный ролик о рабочем процессе. Возьми приёмы монтажа из примера.",
  );
  assert.equal(
    await ready.isDisabled(),
    true,
    "Technique mode requires a video reference",
  );
  const tools = button("Инструменты монтажа");
  await tools.click();
  await page
    .getByLabel("Качество генерации", { exact: true })
    .selectOption("fast");
  await page
    .getByLabel("Графика HyperFrames", { exact: true })
    .selectOption("off");
  await page.getByLabel("Whisper · Субтитры", { exact: true }).uncheck();
  await tools.click();
  await page
    .getByLabel("Файлы видеореференсов", { exact: true })
    .setInputFiles(reference);
  await button("Просмотреть synthetic-reference.mp4").click();
  await page
    .getByRole("dialog", { name: "synthetic-reference.mp4" })
    .locator("video[controls]")
    .waitFor();
  await button("Закрыть просмотр").click();
  await openPrivacy();
  assert.equal(await share.isChecked(), false);
  await hideToast();
  await shot("reference-input");
  const first = await send();
  const firstPost = bodyPosts[0];
  assert.equal(firstPost.referenceMode, "techniques");
  assert.equal(firstPost.shareReferenceFrames, false);
  assert.deepEqual(
    firstPost.attachments.map((a) => a.reference),
    [true],
    "A brief plus references alone must work",
  );
  const analysis = first.proposal.references;
  assert.equal(analysis.mode, "techniques");
  assert.equal(analysis.framesShared, 0);
  const observation = analysis.items[0];
  assert.equal(observation.status, "measured");
  assert.ok(
    observation.cutSeconds.some((time) => Math.abs(time - 1) < 0.15),
    JSON.stringify(observation),
  );
  assert.equal(observation.audio.status, "absent");
  assert.ok(
    first.proposal.recipe.operations.length > 0,
    "an actual original treatment must be present",
  );
  assert.ok(first.proposal.recipe.operations.some((op) => op.kind === "panel"));
  assert.equal(captureRows()[0].visualInputs, 0);
  assert.equal(captureRows()[0].containsFilename, false);
  assert.equal(captureRows()[0].containsUploadUrl, false);

  await resultCard().locator(":scope > summary").click();
  await resultCard()
    .getByText("Кадры примеров провайдеру не отправлялись.", { exact: false })
    .waitFor();
  await resultCard().locator(".reference-measurement > summary").click();
  await resultCard().getByText("Кандидаты склеек", { exact: true }).waitFor();
  await resultCard()
    .getByText("Приёмы в предложенном монтаже", { exact: true })
    .waitFor();
  await resultCard().evaluate((el) => el.scrollIntoView({ block: "start" }));
  await shot("reference-result");
  await button("Смотреть монтаж").click();
  const preview = page.getByRole("dialog", { name: /Предпросмотр/ });
  await preview.locator('[data-titan-treatment-panel="terminal"]').waitFor();
  assert.equal(
    await preview.locator("[data-titan-treatment-stage]").count(),
    1,
  );
  await shot("reference-original-preview");
  await button("Закрыть предпросмотр").click();
  await page
    .locator(".chat-message.user")
    .first()
    .getByRole("button", { name: "Повторить", exact: true })
    .click();
  assert.equal(
    bodyPosts.length,
    1,
    "Repeat must reopen the draft instead of sending",
  );
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  await openPrivacy();
  assert.equal(await share.isChecked(), false);
  await page
    .locator(".compose-attachments input[type=file]")
    .setInputFiles("public/media/moon.jpg");
  await button("Просмотреть moon.jpg").last().waitFor();
  await share.check();
  const second = await send();
  assert.equal(bodyPosts[1].referenceMode, "techniques");
  assert.equal(bodyPosts[1].shareReferenceFrames, true);
  assert.deepEqual(
    bodyPosts[1].attachments.map((a) => a.reference),
    [true, false],
  );
  assert.ok(second.proposal.references.framesShared > 0);
  assert.ok(
    second.proposal.body.scenes.some((scene) => scene.image),
    "own source remains usable",
  );
  const rows = captureRows();
  assert.equal(
    rows[1].visualInputs,
    2,
    "one reference contact sheet and one own photograph",
  );

  await page.setViewportSize({ width: 320, height: 780 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page
    .locator(".chat-message.user")
    .last()
    .getByRole("button", { name: "Повторить", exact: true })
    .click();
  assert.equal(bodyPosts.length, 2);
  await openPrivacy();
  assert.equal(
    await share.isChecked(),
    false,
    "A new draft must never inherit sharing consent",
  );
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await privacy.locator("summary").click();
  await hideToast();
  const composer = await textbox.boundingBox();
  const sendButton = await ready.boundingBox();
  assert.ok(
    composer && composer.y + composer.height <= 780,
    "The mobile input should remain in view",
  );
  assert.ok(
    sendButton && sendButton.y + sendButton.height <= 780,
    "The mobile send button should remain in view",
  );
  await shot("reference-mobile");
  await page.reload();
  await toggle.waitFor();
  await openPrivacy();
  await share.waitFor();
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  assert.equal(
    await share.isChecked(),
    false,
    "Reload must not restore sharing consent",
  );
  assert.ok(await textbox.inputValue());
  const uploads = await (await page.request.get(base + "/api/assets")).json();
  const ref = uploads.find((a) => a.name === "synthetic-reference.mp4");
  assert.ok(ref?.url);
  const applied = await page.request.post(
    base + "/api/agent/" + second.id + "/apply",
    { data: { folderId: null } },
  );
  assert.ok(applied.ok(), await applied.text());
  const project = await applied.json();
  assert.ok(
    !JSON.stringify(project).includes(ref.url),
    "Reference media must not appear in applied projects",
  );
  assert.deepEqual(errors, []);
  console.log(
    "Reference UI passed: real FFmpeg measurements, brief-only and own-media workflows, private replay/restore, provider-sheet opt-in, real applied treatment, and narrow reduced-motion layout. Model fixture only.",
  );
} finally {
  await browser?.close();
  if (server && server.exitCode === null && !server.signalCode) {
    const closed = once(server, "exit");
    server.kill();
    await closed;
  }
  rmSync(data, { recursive: true, force: true });
}
