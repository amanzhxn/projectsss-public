import { _electron } from "@playwright/test";
import { mkdtemp, rm, readdir, readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
const tmp = await mkdtemp(path.join(tmpdir(), "titan-desktop-"));
const dest = path.join(tmp, "Мой монтаж");
await mkdir(dest);
const app = await _electron.launch({
  args: [
    ...(process.platform === "linux"
      ? ["--ozone-platform=headless", "--no-sandbox"]
      : []),
    ".",
  ],
  env: {
    ...process.env,
    TITAN_DESKTOP_PROFILE: tmp,
    TITAN_DATA_DIR: path.join(tmp, "data"),
    TITAN_TEST: "1",
  },
});
try {
  const page = await app.firstWindow({ timeout: 18000 });
  page.setDefaultTimeout(10000);
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Создать аккаунт");
  await page.getByLabel("Логин").fill("монтаж");
  await page.getByLabel("Пароль").fill("testing-only");
  await click("Зарегистрироваться");
  await page.getByLabel("Сообщение агенту").waitFor();
  if (await page.getByRole("button", { name: "Меню", exact: true }).isVisible())
    await click("Меню");
  await page.getByRole("button", { name: "Мои проекты" }).click();
  // Substitute only the OS picker. Exercise the actual utility process and its IPC.
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, dest);
  await page.getByLabel("Название папки").fill("Тест");
  await page.getByLabel("Копия на диске").check();
  await click("Выбрать каталог");
  await click("Создать в папке");
  await page.getByLabel("Название проекта").fill("Проект на диске");
  await click("Сохранить");
  await page
    .getByText("Сохранено", { exact: true })
    .waitFor({ state: "attached" });
  const folders = await readdir(dest);
  assert.equal(folders.length, 1);
  const doc = JSON.parse(
    await readFile(path.join(dest, folders[0], "project.json"), "utf8"),
  );
  assert.equal(doc.name, "Проект на диске");
  assert.equal(doc.revision, 2);
  console.log("Electron folder workflow passed");
} finally {
  await app.close();
  await rm(tmp, { recursive: true, force: true });
}
