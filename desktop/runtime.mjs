import { existsSync } from "node:fs";
import path from "node:path";

function prependPath(env, directory, windows) {
  // Windows accepts PATH and Path, but a spawned process only receives one.
  const keys = Object.keys(env).filter((key) =>
    windows ? key.toUpperCase() === "PATH" : key === "PATH",
  );
  const key = keys.find((item) => item === "Path") ?? keys[0] ?? "PATH";
  const inherited = env[key];
  for (const item of keys) delete env[item];
  env[key] = [directory, inherited].filter(Boolean).join(windows ? ";" : ":");
}

export function backendEnvironment({
  platform,
  packaged,
  resources,
  data,
  env = process.env,
  has = existsSync,
}) {
  const child = {
    ...env,
    PORT: "0",
    TITAN_DESKTOP: "1",
    TITAN_HOST: "127.0.0.1",
    TITAN_DATA_DIR: path.resolve(data),
  };
  if (platform !== "win32") return child;
  if (packaged) {
    const bin = path.win32.join(resources, "bin");
    if (!["ffmpeg.exe", "ffprobe.exe"].every((tool) => has(path.win32.join(bin, tool)))) {
      throw new Error("Медиаинструменты Титана не найдены. Переустановите приложение.");
    }
    prependPath(child, bin, true);
  }
  if (!child.TITAN_RENDER_BROWSER) {
    // Don't rely on the process PATH, a PATH browser shim, or a Microsoft Store
    // launcher. These are known per-machine/per-user Chromium installations.
    const roots = [
      child.ProgramW6432,
      child.ProgramFiles,
      child["ProgramFiles(x86)"],
      child.LOCALAPPDATA,
    ].filter((directory) => directory && path.win32.isAbsolute(directory));
    const browser = roots
      .flatMap((directory) => [
        path.win32.join(directory, "Microsoft", "Edge", "Application", "msedge.exe"),
        path.win32.join(directory, "Google", "Chrome", "Application", "chrome.exe"),
      ])
      .find((file) => has(file));
    if (browser) {
      child.TITAN_RENDER_BROWSER = browser;
      child.TITAN_RENDER_CHROME_MODE = "chrome-for-testing";
    }
  }
  return child;
}
