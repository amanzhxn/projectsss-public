import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
mkdirSync("/tmp/titan-validation", { recursive: true });
const base = "http://127.0.0.1:" + (process.env.TITAN_CHECK_PORT || 3000);
const browser = await chromium.launch({
  executablePath:
    process.env.TITAN_RENDER_BROWSER ||
    (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
try {
  await page.goto(base);
  await page.getByRole("button", { name: "Создать аккаунт" }).click();
  await page.getByLabel("Логин").fill("qa" + Date.now());
  await page.getByLabel("Пароль").fill(crypto.randomUUID());
  await page.getByRole("button", { name: "Зарегистрироваться" }).click();
  await page.getByLabel("Сообщение агенту").fill("Проверка черновика");
  await page.getByRole("button", { name: "Инструменты монтажа" }).click();
  assert.equal(await page.getByLabel("Фото из сети").isChecked(), false);
  await page.getByLabel("Фото из сети").check();
  await page.getByLabel("Графика HyperFrames").selectOption("more");
  await page.getByLabel("Whisper · Субтитры").uncheck();
  await page
    .locator(".studio-compose input[type=file]")
    .setInputFiles("public/media/moon.jpg");
  await page.getByRole("button", { name: /Исходник/ }).click();
  await page.getByRole("button", { name: /Референс/ }).waitFor();
  await page.getByRole("button", { name: "Скиллы", exact: true }).click();
  await page.locator(".skill-card").first().waitFor();
  assert.equal(await page.locator(".skill-card").count(), 17);
  await page.locator(".skill-card summary").first().click();
  await page
    .locator(".skill-card details p")
    .filter({ hasText: /Режиссёрский протокол/ })
    .first()
    .waitFor();
  await page.locator(".skill-card summary").first().click();
  await page
    .getByRole("button", { name: "Применить", exact: true })
    .first()
    .click();
  await page.locator(".studio-links .green").waitFor();
  assert.equal(await page.getByLabel("Whisper · Субтитры").isChecked(), false);
  assert.equal(await page.getByLabel("Фото из сети").isChecked(), true);
  assert.equal(
    await page.getByLabel("Графика HyperFrames").inputValue(),
    "more",
  );
  await page.getByRole("button", { name: /Референс/ }).waitFor();
  await page.getByRole("button", { name: /Убрать moon/ }).click();
  assert.equal(
    await page.getByLabel("Сообщение агенту").inputValue(),
    "Проверка черновика",
  );
  await page.getByRole("button", { name: "Обзор", exact: true }).click();
  await page
    .getByRole("heading", { name: "От идеи до первого кадра." })
    .waitFor();
  await page
    .getByRole("button", { name: "Просмотреть За пределами", exact: true })
    .waitFor();
  await page.screenshot({
    path: "/tmp/titan-validation/discover.png",
    fullPage: true,
  });
  await page.getByPlaceholder("Найти шаблон").fill("Тихая");
  assert.equal(await page.locator(".template").count(), 1);
  await page.getByPlaceholder("Найти шаблон").fill("");
  await page.request.delete(base + "/api/favorites/type");
  await page.reload();
  await page.getByRole("button", { name: "Обзор", exact: true }).click();
  await page
    .getByRole("button", { name: "В избранное Говори громче", exact: true })
    .click();
  await page
    .getByRole("button", {
      name: "Убрать из избранного Говори громче",
      exact: true,
    })
    .waitFor();
  await page
    .locator("nav")
    .getByRole("button", { name: /Избранное/ })
    .click();
  await page
    .getByRole("button", { name: "Просмотреть Говори громче", exact: true })
    .waitFor();
  await page
    .getByRole("button", { name: "Просмотреть Говори громче", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Использовать шаблон", exact: true })
    .click();
  const name = "Браузерная проверка " + Date.now();
  await page.getByLabel("Название проекта").fill(name);
  await page.getByLabel("Оформление сцены").selectOption("sticker");
  await page.getByLabel("Анимация текста").selectOption("words");
  await page.locator("textarea").fill("МОЯ ПЕРВАЯ ИСТОРИЯ");
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await page.getByText("Сохранено", { exact: true }).waitFor();
  await page
    .getByRole("button", { name: "Воспроизвести", exact: true })
    .click();
  await page.waitForTimeout(350);
  await page.getByRole("button", { name: "Пауза", exact: true }).click();
  await page.screenshot({
    path: "/tmp/titan-validation/editor.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Экспорт MP4", exact: true }).click();
  await page
    .getByRole("link", { name: "Скачать MP4" })
    .waitFor({ timeout: 60000 });
  const download = await page
    .getByRole("link", { name: "Скачать MP4" })
    .getAttribute("href");
  const response = await page.request.get(base + download);
  assert.equal(response.status(), 200);
  await page.getByRole("button", { name: "Вернуться", exact: true }).click();
  await page.getByRole("button", { name: "Мои проекты" }).click();
  await page.getByRole("button", { name: "Новая папка", exact: true }).click();
  await page.getByLabel("Название папки").fill("Демо");
  await page.getByRole("button", { name: "Создать папку" }).click();
  await page.getByRole("button", { name: /Демо 0/ }).waitFor();
  await page.getByRole("button", { name: /Все проекты/ }).click();
  await page
    .getByLabel("Папка проекта " + name)
    .selectOption({ label: "Демо" });
  await page.getByRole("button", { name: /Демо 1/ }).click();
  await page.getByRole("button", { name, exact: true }).click();
  assert.equal(
    await page.getByLabel("Оформление сцены").inputValue(),
    "sticker",
  );
  assert.equal(
    await page.locator("textarea").inputValue(),
    "МОЯ ПЕРВАЯ ИСТОРИЯ",
  );
  await page.getByRole("button", { name: "Вернуться", exact: true }).click();
  const listing = await (await page.request.get(base + "/api/projects")).json();
  const p = listing.find((x) => x.name === name);
  await page.request.delete(base + "/api/projects/" + p.id);
  await page.request.delete(base + "/api/favorites/type");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.getByRole("button", { name: "Меню", exact: true }).click();
  await page.getByRole("button", { name: "Обзор", exact: true }).click();
  await page
    .getByRole("button", { name: "Просмотреть За пределами", exact: true })
    .waitFor();
  await page.screenshot({
    path: "/tmp/titan-validation/mobile.png",
    fullPage: true,
  });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    true,
  );
  assert.deepEqual(errors, []);
  console.log(
    "Browser workflow passed: search, favorites, editing, save, playback, real MP4, reopen, mobile layout.",
  );
} finally {
  await browser.close();
}
