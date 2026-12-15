// Run after npm run build. The app, database, uploads, template creation and
// Remotion Player are real. Only /api/agent uses a deterministic NDJSON fixture;
// this test never uses a provider key, paid model, or a user's project store.
import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";

assert.ok(existsSync("dist/index.html"), "Run npm run build first");
const data = mkdtempSync(path.join(tmpdir(), "titan-studio-check-"));
const server = spawn(process.execPath, ["server/index.mjs"], {
  env: {
    ...process.env,
    TITAN_HOST: "127.0.0.1",
    TITAN_DATA_DIR: data,
    TITAN_TEST: "1",
    PORT: "0",
  },
  stdio: ["ignore", "pipe", "inherit"],
});
let browser;
const errors = [];
try {
  const line = await once(createInterface({ input: server.stdout }), "line", {
    signal: AbortSignal.timeout(15000),
  });
  const port = line[0].match(/порт (\d+)/)?.[1];
  assert.ok(port, "Isolated API did not start");
  browser = await chromium.launch({
    executablePath:
      process.env.TITAN_RENDER_BROWSER ||
      (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const page = await browser.newPage({
    viewport: { width: 1366, height: 820 },
  });
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => errors.push(e.message));
  const button = (name) =>
    page.getByRole("button", { name, exact: typeof name === "string" });
  const input = page.getByLabel("Сообщение агенту");
  const quality = page.getByLabel("Качество генерации");
  const consent = page.getByLabel(/видимые субтитры/);
  const style = page.getByLabel("Стиль монтажа");
  const frame = page.getByLabel("Кадр превью");
  const tools = button("Инструменты монтажа");
  const ambient = page.locator(".titan-ambient");
  const halo = ambient.locator(".ambient-halo");
  const settingsButton = button("Открыть настройки");
  const backgroundSetting = page.getByRole("switch", {
    name: "Фоновые эффекты",
    exact: true,
  });
  const motionSetting = page.getByRole("switch", {
    name: "Меньше анимации",
    exact: true,
  });
  const navStudio = () =>
    page
      .getByRole("navigation", { name: "Разделы Титана" })
      .getByRole("button", { name: "AI-студия", exact: true })
      .click();
  const shelf = page.locator("#montage-controls");
  const expanded = () => tools.getAttribute("aria-expanded");
  const insideViewport = async (el) => {
    const bounds = await el.boundingBox();
    const { width, height } = page.viewportSize();
    return (
      bounds &&
      bounds.x >= 0 &&
      bounds.y >= 0 &&
      bounds.x + bounds.width <= width &&
      bounds.y + bounds.height <= height
    );
  };
  const focusIs = async (el) =>
    el.evaluate((el) => el === document.activeElement);
  const selected = page.getByLabel("Проект для агента");
  const shot = async (name) => {
    if (process.env.TITAN_CHECK_SHOTS)
      await page.screenshot({
        path: path.join(process.env.TITAN_CHECK_SHOTS, name + ".png"),
        animations: "disabled",
      });
  };
  await page.addInitScript(() => {
    const native = window.fetch;
    window.vision = true;
    window.fetch = async (url, options = {}) => {
      if (typeof url !== "string" || url.split("?")[0] !== "/api/agent")
        return native(url, options);
      if (options.method !== "POST")
        return Response.json({
          settings: "fixture",
          provider: "Тест",
          model: "local",
          vision: window.vision,
          messages: [],
        });
      const request = JSON.parse(options.body);
      window.sent = request;
      const scenes = ["Небо", "Город"].map((text) => ({
        text,
        duration: 2,
        color: "#285080",
        image: null,
        motion: "rise",
      }));
      const proposal = {
        projectId: null,
        body: { name: "Проверка", scenes, format: request.format },
        brief: {
          goal: "Показать вечер",
          audience: "Соседи",
          platform: "Reels",
          tone: "Спокойный",
          concept: "С сумерек до ночи",
          storyboard: ["Закат", "Огни"],
        },
        review: {
          editor: "Пример",
          totalFrames: 120,
          animated: 2,
          mode: "off",
          fixes: [],
          speech: "выключен",
          production: {
            quality: request.quality,
            calls: 2,
            usage: { input: 140, output: 45 },
            tools: [
              {
                id: "preview",
                label: "Превью",
                detail: "Тестовый проход",
                ms: 83,
                status: "ok",
              },
            ],
            passes: [
              {
                warnings: ["Замечание"],
                metrics: { width: 720, height: 900, fps: 30, checkedFrames: 6 },
              },
            ],
            fixes: [],
            notes: [],
          },
        },
      };
      const result = {
        messages: [
          { id: "user", role: "user", text: request.message },
          {
            id: "assistant",
            role: "assistant",
            text: "# Проверка\n**Ответ**\n<img src=x>",
            proposal,
          },
        ],
      };
      const encoder = new TextEncoder();
      const body = new ReadableStream({
        start(c) {
          const event = (e) => encoder.encode(JSON.stringify(e) + "\n");
          const stage = event({ stage: "Проверяю черновик" });
          // Split through a Cyrillic code point. Final turn deliberately has no newline.
          c.enqueue(stage.slice(0, 11));
          c.enqueue(stage.slice(11));
          c.enqueue(event({ delta: "Текст из потока" }));
          options.signal.addEventListener(
            "abort",
            () => c.error(options.signal.reason),
            { once: true },
          );
          window.finish = () => {
            c.enqueue(encoder.encode(JSON.stringify(result)));
            c.close();
          };
          window.disconnect = () => c.close();
        },
      });
      return new Response(body, {
        headers: { "Content-Type": "application/x-ndjson" },
      });
    };
  });
  await page.goto("http://127.0.0.1:" + port);
  await button("Создать аккаунт").click();
  await page.getByLabel("Логин").fill("studio" + Date.now());
  await page.getByLabel("Пароль").fill(crypto.randomUUID());
  await button("Показать символы").click();
  assert.equal(await page.getByLabel("Пароль").getAttribute("type"), "text");
  await button("Скрыть символы").click();
  await button("Зарегистрироваться").click();
  await tools.waitFor();
  assert.equal(await ambient.getAttribute("aria-hidden"), "true");
  assert.equal(
    await ambient.evaluate((el) => getComputedStyle(el).pointerEvents),
    "none",
  );
  assert.match(
    await halo.evaluate((el) => getComputedStyle(el).animationName),
    /titan-lamplight/,
  );
  await settingsButton.click();
  await backgroundSetting.waitFor();
  assert.equal(
    await ambient.count(),
    0,
    "Ambience belongs only behind the chat",
  );
  assert.equal(await backgroundSetting.isChecked(), true);
  await backgroundSetting.press("Space");
  assert.equal(await backgroundSetting.isChecked(), false);
  await navStudio();
  assert.equal(await ambient.count(), 0);
  await shot("studio-effects-off");
  await page.reload();
  await tools.waitFor();
  assert.equal(await ambient.count(), 0, "Off must persist across reload");
  await settingsButton.click();
  assert.equal(await backgroundSetting.isChecked(), false);
  await backgroundSetting.check();
  await motionSetting.check();
  await page.getByLabel("Качество по умолчанию").selectOption("fast");
  await page
    .getByRole("switch", { name: "Открывать инструменты в чате", exact: true })
    .check();
  await shot("settings-desktop");
  await navStudio();
  assert.equal(await expanded(), "true");
  assert.equal(await quality.inputValue(), "fast");
  assert.equal(
    await halo.evaluate((el) => getComputedStyle(el).animationName),
    "none",
  );
  assert.equal(
    await shelf.evaluate((el) => getComputedStyle(el).transitionDuration),
    "0s",
  );
  await settingsButton.click();
  await motionSetting.uncheck();
  await page.getByLabel("Качество по умолчанию").selectOption("professional");
  await page
    .getByRole("switch", { name: "Открывать инструменты в чате", exact: true })
    .uncheck();
  await navStudio();
  assert.match(
    await halo.evaluate((el) => getComputedStyle(el).animationName),
    /titan-lamplight/,
  );
  assert.equal(await expanded(), "false");
  assert.equal(
    await shelf.evaluate((el) => el.inert && el.offsetHeight === 0),
    true,
  );
  assert.ok(await insideViewport(input));
  await shot("studio");
  await tools.press("Enter");
  await consent.waitFor();
  assert.equal(await expanded(), "true");
  assert.equal(await shelf.evaluate((el) => el.inert), false);
  assert.match(
    await shelf.evaluate((el) => getComputedStyle(el).transitionProperty),
    /grid-template-rows/,
  );
  await page.waitForFunction(
    () => document.getElementById("montage-controls").offsetHeight > 120,
  );
  assert.equal(await quality.inputValue(), "professional");
  await shot("tools");
  await quality.focus();
  await page.keyboard.press("Escape");
  assert.equal(await expanded(), "false");
  assert.equal(await shelf.evaluate((el) => el.inert), true);
  assert.ok(await focusIs(tools));
  await tools.click();
  assert.equal(await page.getByLabel("Фото из сети").isChecked(), false);
  await input.fill("Первый вариант");
  await quality.selectOption("masterpiece");
  await consent.check();
  await page
    .locator(".studio-compose input[type=file]")
    .setInputFiles("public/media/moon.jpg");
  await button(/Исходник/).click();
  await button(/Референс/).waitFor();
  await page.reload();
  await button(/Референс/).waitFor();
  await consent.waitFor();
  assert.equal(await expanded(), "true");
  assert.equal(await input.inputValue(), "Первый вариант");
  assert.equal(await quality.inputValue(), "masterpiece");
  assert.equal(await consent.isChecked(), false);
  await button("Просмотреть moon.jpg").click();
  await button("Закрыть просмотр").click();
  await consent.check();
  await style.selectOption("cinematic");
  await page.getByLabel("Формат ролика").selectOption("4:5");
  await tools.click();
  assert.equal(await expanded(), "false");
  await page.getByText("Кадры → AI", { exact: true }).waitFor();
  assert.ok(await insideViewport(button("Вложить")));
  await button("Отправить сообщение").click();
  await page.getByText("Текст из потока").waitFor();
  await page.getByText("Проверяю черновик").first().waitFor();
  assert.equal(await button("Смотреть монтаж").count(), 0);
  await shot("pending");
  const request = await page.evaluate(() => window.sent);
  assert.equal(request.quality, "masterpiece");
  assert.equal(request.stylePreset, "cinematic");
  assert.equal(request.format, "4:5");
  assert.equal(request.reviewFrames, true);
  assert.equal(request.shareCaptions, false);
  assert.equal(request.attachments[0].reference, true);
  assert.equal(request.captionRevision, undefined);
  await page.evaluate(() => window.finish());
  await button("Смотреть монтаж").waitFor();
  assert.equal(await page.getByText("Кадры → AI", { exact: true }).count(), 0);
  await tools.click();
  assert.equal(await consent.isChecked(), false);
  assert.equal(await style.inputValue(), "");
  assert.equal(await page.locator(".chat-text strong").textContent(), "Ответ");
  assert.equal(await page.locator(".chat-text img").count(), 0);
  await page.getByText("Замысел и раскадровка").click();
  await page.getByText("Огни", { exact: true }).waitFor();
  await page.locator(".production-log > summary").click();
  await page.getByText(/Проверено кадров: 6/).waitFor();
  await shot("report");
  await button("Смотреть монтаж").click();
  await button("Перейти к сцене 2").click();
  assert.ok(Number(await frame.inputValue()) >= 60);
  await button("Воспроизвести превью").click();
  await page.waitForFunction(
    () => Number(document.querySelector(".cut-controls input").value) > 73,
  );
  await button("Пауза превью").click();
  await shot("cut");
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await button("Повторить").click();
  await page.getByText("Текст из потока").waitFor();
  assert.equal(await page.evaluate(() => window.sent.reviewFrames), false);
  await page.keyboard.press("Escape");
  await page.getByText(/Запрос остановлен/).waitFor();
  assert.equal(await input.inputValue(), "Первый вариант");
  await page.keyboard.press("Control+k");
  assert.ok(await input.evaluate((el) => document.activeElement === el));

  const about = button("О приложении");
  await about.click();
  await page.getByRole("dialog", { name: "Титан. Начало." }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  assert.ok(await focusIs(about));
  await button("Медиатека").click();
  await button("Открыть moon.jpg").click();
  await page.getByRole("dialog", { name: "moon.jpg" }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await button("Видео").click();
  await page.getByText("Нет файлов по этому фильтру").waitFor();
  await button("Показать все файлы").click();
  await button("Открыть moon.jpg").waitFor();
  await button("Агенты").click();
  await button(/DeepSeek/).click();
  await page.getByText("Текст и параметры аудио", { exact: true }).waitFor();
  await button("Скиллы").click();
  const skillSearch = page.getByLabel("Найти скилл");
  await skillSearch.fill("Whisper");
  await page
    .getByRole("heading", { name: "Whisper · редактура речи" })
    .waitFor();
  assert.equal(await page.locator(".skill-card").count(), 1);
  await button("Обзор").click();
  await page.getByLabel("Найти шаблон").fill("zxq-inexistent");
  await page.getByText("Нет совпадений", { exact: true }).waitFor();
  await button("Сбросить фильтры").click();
  const styleFilter = page.getByLabel("Фильтр по стилю");
  await styleFilter.selectOption("kinetic");
  assert.ok(await button("Просмотреть Говори громче").isVisible());
  assert.equal(await button("Просмотреть За пределами").count(), 0);
  await styleFilter.selectOption("");
  await button("Просмотреть Говори громче").click();
  await button("Воспроизвести превью").waitFor();
  const heading = page.getByRole("dialog").getByRole("heading");
  const original = await heading.textContent();
  await button("Следующий шаблон").click();
  assert.notEqual(await heading.textContent(), original);
  await button("Предыдущий шаблон").click();
  assert.equal(await heading.textContent(), original);
  await shot("feed");
  await button("Создать проект в AI-студии").click();
  await consent.waitFor();
  const first = await selected.inputValue();
  assert.ok(first);
  assert.equal(await input.inputValue(), "");
  await consent.check();
  await input.fill("Смени цвет");
  await input.press("Enter");
  await page.getByText("Текст из потока").waitFor();
  const edit = await page.evaluate(() => window.sent);
  assert.equal(edit.projectId, first);
  assert.ok(typeof edit.projectRevision === "number");
  assert.equal(edit.projectRevision, edit.captionRevision);
  assert.equal(edit.shareCaptions, false);
  await button("Остановить").click();
  await page.getByText(/Запрос остановлен/).waitFor();
  await button(/Мои проекты/).click();
  await button("Новая папка").click();
  await page.getByLabel("Название папки").fill("Черновики");
  await button("Создать папку").click();
  await button(/Черновики 0/).waitFor();
  await button(/Все проекты/).click();
  const projectSearch = page.getByLabel("Найти проект");
  await projectSearch.fill("zxq-inexistent");
  await page.getByText("Нет совпадений", { exact: true }).waitFor();
  await button("Очистить поиск").first().click();
  await page
    .getByLabel("Папка проекта " + original)
    .selectOption({ label: "Черновики" });
  await button(/Черновики 1/).click();
  await button("Добавить в шаблоны").click();
  await button(/Избранное/)
    .first()
    .click();
  await button(/Просмотреть /)
    .first()
    .click();
  await button("Создать проект в AI-студии").click();
  await consent.waitFor();
  assert.notEqual(await selected.inputValue(), first);
  assert.equal(await selected.locator("option").count(), 3);
  await quality.selectOption("fast");
  assert.equal(await consent.count(), 0);
  await page.evaluate(() => {
    window.vision = false;
  });
  await selected.selectOption(first);
  await page.getByText(/Модель работает с текстом/).waitFor();
  assert.equal(await input.inputValue(), "Смени цвет");
  await quality.selectOption("professional");
  assert.equal(await consent.count(), 0);
  assert.equal(
    await page.locator(".studio input[type=file]").getAttribute("accept"),
    ".mp3,.wav,.m4a",
  );

  const wav = path.join(data, "pulse.wav");
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=1.2",
    wav,
  ]);
  await page.locator(".studio-compose input[type=file]").setInputFiles(wav);
  await button("Просмотреть pulse.wav").click();
  await page.locator("dialog audio[controls]").waitFor();
  await button("Закрыть просмотр").click();
  await button(/Исходник/).click();
  await input.press("Enter");
  await page.getByText("Текст из потока").waitFor();
  const sound = await page.evaluate(() => window.sent);
  assert.equal(sound.attachments[0].reference, true);
  assert.deepEqual(Object.keys(sound.attachments[0]).sort(), [
    "id",
    "reference",
  ]);
  await page.evaluate(() => window.disconnect());
  await page.getByText(/Связь с агентом прервалась/).waitFor();
  assert.equal(await input.inputValue(), "Смени цвет");
  assert.equal(await button("Смотреть монтаж").count(), 0);
  await button(/Референс/).waitFor();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 375, height: 780 });
  await page.reload();
  await page.getByRole("heading", { name: "Какой ролик делаем?" }).waitFor();
  assert.equal(
    await halo.evaluate((el) => getComputedStyle(el).animationName),
    "none",
    "System preference must stop backdrop animation",
  );
  assert.equal(
    await page
      .locator(".studio-empty")
      .evaluate((el) => getComputedStyle(el).animationName),
    "none",
  );
  assert.equal(await expanded(), "true");
  assert.ok(
    await shelf.evaluate((el) =>
      getComputedStyle(el)
        .transitionDuration.split(",")
        .every((duration) => parseFloat(duration) === 0),
    ),
  );
  await shot("mobile-tools");
  await quality.focus();
  await page.keyboard.press("Escape");
  assert.equal(await expanded(), "false");
  assert.ok(await focusIs(tools));
  assert.equal(
    await shelf.evaluate((el) => el.inert && el.offsetHeight === 0),
    true,
  );
  await shot("mobile");
  for (const width of [375, 320]) {
    await page.setViewportSize({ width, height: 750 });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    assert.ok(await insideViewport(input));
    await tools.click();
    assert.equal(await expanded(), "true");
    assert.ok(await insideViewport(button("Отправить сообщение")));
    assert.ok(
      await page
        .locator(".studio-compose")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    );
    await tools.click();
  }
  const menu = button("Меню");
  await menu.click();
  const drawer = page.getByRole("dialog", { name: "Меню Титана" });
  await drawer.waitFor();
  assert.equal(
    await drawer
      .getByRole("button", { name: "AI-студия", exact: true })
      .getAttribute("aria-current"),
    "page",
  );
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    assert.ok(
      await drawer.evaluate(
        (el) =>
          el.contains(document.activeElement) ||
          document.activeElement === document.body,
      ),
    );
  }
  await page.keyboard.press("Escape");
  await drawer.waitFor({ state: "hidden" });
  assert.ok(await focusIs(menu));
  await menu.click();
  await drawer.getByRole("button", { name: "Настройки", exact: true }).click();
  await page.getByRole("heading", { name: "Настройки", exact: true }).waitFor();
  await page.getByText("Система уже ограничивает анимацию.").waitFor();
  assert.ok(await insideViewport(backgroundSetting));
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await shot("settings-mobile");
  await menu.click();
  await drawer.getByRole("button", { name: "Обзор", exact: true }).click();
  await drawer.waitFor({ state: "hidden" });
  assert.ok(
    await focusIs(
      page.getByRole("heading", { name: "От идеи до первого кадра." }),
    ),
  );
  await button("Просмотреть Говори громче").click();
  await button("Воспроизвести превью").waitFor();
  await shot("mobile-feed");
  assert.ok(
    await page
      .getByRole("dialog")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  await button("Использовать шаблон").click();
  await button("Эффекты").waitFor();
  for (const width of [320, 375, 390]) {
    await page.setViewportSize({ width, height: 840 });
    assert.ok(
      await page
        .locator(".editor-tabs")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    );
    assert.ok(
      await page
        .locator(".editor-header")
        .evaluate(
          (el) =>
            el.scrollHeight <= el.clientHeight &&
            el.scrollWidth <= el.clientWidth,
        ),
    );
    await shot("editor-" + width);
  }
  await button("Эффекты").click();
  assert.ok(
    await button("Эффекты").evaluate((el) => el.classList.contains("active")),
  );
  const editor = page.getByRole("dialog", { name: /Редактор · / });
  await editor.waitFor();
  await page.keyboard.press("Escape");
  assert.ok(
    await editor.isVisible(),
    "Escape must not close an editor with unsaved work",
  );
  await button("Вернуться").click();
  await editor.waitFor({ state: "hidden" });
  // Switch accounts on the same browser, not a fresh storage partition.
  await page.setViewportSize({ width: 1366, height: 820 });
  await settingsButton.click();
  await backgroundSetting.uncheck();
  await button("Выйти").click();
  await button("Создать аккаунт").click();
  await page.getByLabel("Логин", { exact: true }).fill("second" + Date.now());
  await page.getByLabel("Пароль", { exact: true }).fill(crypto.randomUUID());
  await button("Зарегистрироваться").click();
  await ambient.waitFor();
  await settingsButton.click();
  assert.equal(
    await backgroundSetting.isChecked(),
    true,
    "Preferences must not leak between accounts",
  );
  assert.equal(await motionSetting.isChecked(), false);
  assert.deepEqual(errors, []);
  console.log(
    "Studio UI: local appearance settings and ambient backdrop, animated and reduced-motion tools disclosure, keyboard/dialog focus, real uploads/folders/catalog, responsive editor, streaming fixture/privacy and original playback flows passed.",
  );
} finally {
  await browser?.close();
  if (server.exitCode === null && !server.signalCode) {
    const closed = once(server, "exit");
    server.kill();
    await closed;
  }
  rmSync(data, { recursive: true, force: true });
}
