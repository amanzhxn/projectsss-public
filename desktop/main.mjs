import { app, BrowserWindow, dialog, Menu, utilityProcess } from "electron";
import path from "node:path";
import { existsSync, mkdirSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { backendEnvironment } from "./runtime.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const smoke = process.env.TITAN_DESKTOP_SMOKE_REPORT;
let backend;
let mainWindow;
let stopping = false;
let choosingFolder = false;

if (process.env.TITAN_DESKTOP_PROFILE) {
  const profile = path.resolve(process.env.TITAN_DESKTOP_PROFILE);
  mkdirSync(profile, { recursive: true });
  app.setPath("userData", profile);
} else if (process.platform === "win32" && app.isPackaged) {
  // Keep previously created development profiles and all installed versions on
  // the same user-owned data path, independent of the installer directory.
  app.setPath("userData", path.join(app.getPath("appData"), "titan"));
}
app.setAppUserModelId("amanzhxn.titan");

function startBackend() {
  return new Promise((resolve, reject) => {
    const env = backendEnvironment({
      platform: process.platform,
      packaged: app.isPackaged,
      resources: process.resourcesPath,
      data: process.env.TITAN_DATA_DIR || path.join(app.getPath("userData"), "projects"),
    });
    const child = utilityProcess.fork(path.join(root, "server/index.mjs"), [], {
      serviceName: "Titan Backend",
      cwd: root,
      env,
      stdio: "inherit",
    });
    backend = child;
    let ready = false;
    const fail = (error) => {
      clearTimeout(timeout);
      reject(error);
    };
    const timeout = setTimeout(
      () => fail(new Error("Сервер Титана не ответил вовремя.")),
      30000,
    );
    child.on("message", async (message) => {
      if (!message || stopping || backend !== child) return;
      if (!ready) {
        if (
          message.type === "ready" &&
          Number.isInteger(message.port) &&
          message.port > 0 &&
          message.port < 65536
        ) {
          ready = true;
          clearTimeout(timeout);
          resolve("http://127.0.0.1:" + message.port);
        } else if (message.type === "error") {
          fail(new Error("Не удалось запустить локальный сервер Титана."));
        }
        return;
      }
      if (
        message.type !== "folder" ||
        typeof message.requestId !== "string" ||
        message.requestId.length > 128 ||
        typeof message.name !== "string" ||
        message.name.length > 128 ||
        !mainWindow ||
        mainWindow.isDestroyed()
      ) return;
      const { requestId, name } = message;
      if (choosingFolder || smoke) {
        child.postMessage({ requestId, directory: null });
        return;
      }
      choosingFolder = true;
      try {
        const selected = await dialog.showOpenDialog(mainWindow, {
          title: "Титан · каталог для «" + name + "»",
          buttonLabel: "Сохранять проекты здесь",
          properties: ["openDirectory", "createDirectory"],
        }).catch(() => null);
        if (!stopping && backend === child)
          child.postMessage({ requestId, directory: selected?.filePaths[0] ?? null });
      } finally {
        choosingFolder = false;
      }
    });
    child.once("exit", (code) => {
      if (backend === child) backend = undefined;
      const error = new Error("Локальный сервер прекратил работу (код " + code + ").");
      if (!ready) fail(error);
      else if (!stopping) finishWithError(error);
    });
  });
}

function finishWithError(error) {
  if (smoke) console.error(error);
  else dialog.showErrorBox("Титан", "Не удалось открыть Титан.\n\n" + error.message);
  stopping = true;
  backend?.kill();
  app.exit(1);
}

async function smokeCheck(contents) {
  if (!path.isAbsolute(smoke) || !process.env.TITAN_DESKTOP_PROFILE)
    throw new Error("Для smoke-теста нужны абсолютный путь отчета и отдельный профиль.");
  const deadline = Date.now() + 12000;
  let renderer;
  while (Date.now() < deadline) {
    renderer = await contents.executeJavaScript("(async () => ({ " +
      "ui: !!document.querySelector('#root button'), " +
      "health: await fetch('/api/health', {signal: AbortSignal.timeout(3000)}).then(r => r.json()), " +
      "sandboxed: typeof window.require === 'undefined' && typeof window.process === 'undefined' " +
      "}))()");
    if (renderer?.ui) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  if (!renderer?.ui || !renderer?.sandboxed || !renderer?.health?.ok || !renderer?.health?.ffmpeg)
    throw new Error("Smoke-тест: не загрузились интерфейс, API или FFmpeg.");
  await writeFile(smoke, JSON.stringify({
    packaged: app.isPackaged,
    platform: process.platform,
    arch: process.arch,
    version: app.getVersion(),
    electron: process.versions.electron,
    node: process.versions.node,
    renderer,
  }) + "\n", { flag: "wx" });
  app.quit();
}

if (!app.requestSingleInstanceLock()) {
  if (smoke) app.exit(1);
  else app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow?.isMinimized()) mainWindow.restore();
    mainWindow?.focus();
  });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", () => {
    stopping = true;
    backend?.kill();
  });
  app.whenReady().then(async () => {
    if (!existsSync(path.join(root, "dist/index.html")))
      throw new Error(app.isPackaged
        ? "Файлы интерфейса не найдены. Переустановите приложение."
        : "Сначала соберите приложение командой npm run build.");
    const origin = await startBackend();
    Menu.setApplicationMenu(null);
    mainWindow = new BrowserWindow({
      title: "Титан",
      width: 1360,
      height: 860,
      minWidth: 720,
      minHeight: 560,
      backgroundColor: "#101113",
      show: false,
      icon: path.join(root, "public/titan-192.png"),
      webPreferences: {
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
      },
    });
    const contents = mainWindow.webContents;
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    for (const eventName of ["will-navigate", "will-redirect"])
      contents.on(eventName, (event, url) => {
        try {
          if (new URL(event.url ?? url).origin === origin) return;
        } catch { /* Invalid destinations are denied too. */ }
        event.preventDefault();
      });
    contents.on("will-attach-webview", (event) => event.preventDefault());
    contents.session.setPermissionRequestHandler((_contents, _permission, done) => done(false));
    contents.session.setPermissionCheckHandler(() => false);
    if (!smoke) mainWindow.once("ready-to-show", () => mainWindow.show());
    await mainWindow.loadURL(origin);
    if (smoke) await smokeCheck(contents);
  }).catch(finishWithError);
}
