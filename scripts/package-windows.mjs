import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import {
  copyFile, cp, mkdir, mkdtemp, open, readFile, rename, rm, stat, writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import manifest from "../package.json" with { type: "json" };

const root = fileURLToPath(new URL("..", import.meta.url));
const release = path.resolve(process.env.TITAN_WIN_OUT ?? path.join(root, "release"));
const cache = path.resolve(process.env.TITAN_WIN_CACHE ?? path.join(release, ".cache"));
const media = path.join(cache, "media");
const version = manifest.version;
const electron = manifest.devDependencies.electron;
const stem = "Titan-" + version + "-win-x64";
const destination = path.join(release, stem);
const recipe = path.join(root, "desktop", "windows");
const require = createRequire(import.meta.url);
const electronRequire = createRequire(require.resolve("electron/package.json"));
const archive = "electron-v" + electron + "-win32-x64.zip";
const electronHash = electronRequire("./checksums.json")[archive];

function run(program, args, cwd = root) {
  const result = spawnSync(program, args, {
    cwd, stdio: "inherit", windowsHide: true,
    env: { ...process.env, ELECTRON_SKIP_BINARY_DOWNLOAD: "1" },
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(program + " completed with status " + result.status);
}

async function sha256(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

async function pe(file, machine) {
  const f = await open(file, "r");
  try {
    const dos = Buffer.alloc(64), header = Buffer.alloc(26);
    const { bytesRead } = await f.read(dos, 0, dos.length, 0);
    if (bytesRead !== dos.length || dos.toString("ascii", 0, 2) !== "MZ")
      throw new Error("Missing MZ header: " + file);
    const offset = dos.readUInt32LE(60);
    const result = await f.read(header, 0, header.length, offset);
    if (
      result.bytesRead !== header.length ||
      header.readUInt32LE(0) !== 0x4550 ||
      header.readUInt16LE(4) !== machine ||
      header.readUInt16LE(24) !== (machine === 0x8664 ? 0x20b : 0x10b)
    ) throw new Error("Unexpected Windows PE architecture: " + file);
  } finally {
    await f.close();
  }
}

async function verifyMedia() {
  const required = ["bin/ffmpeg.exe", "bin/ffprobe.exe", "source/ffmpeg-9.1.tar.xz", "source/x264-0480cb0.tar.xz", "source/zlib-1.4.tar.xz"];
  const checksums = await readFile(path.join(media, "SHA256SUMS"), "utf8").catch(() => {
    throw new Error("Missing media bundle. Run bash desktop/windows/build-media.sh first.");
  });
  for (const file of required) {
    const entry = checksums.split(/\r?\n/).find((line) => line.endsWith("  " + file));
    if (!entry || await sha256(path.join(media, file)) !== entry.slice(0, 64))
      throw new Error("Media checksum mismatch: " + file);
    if (file.endsWith(".exe")) await pe(path.join(media, file), 0x8664);
  }
}

async function electronArchive() {
  const file = path.join(cache, archive);
  if (!existsSync(file)) {
    const scratch = await mkdtemp(path.join(cache, ".electron-"));
    const partial = path.join(scratch, archive);
    try {
      run("curl", [
        "--proto", "=https", "--fail", "--location", "--silent", "--show-error",
        "--max-time", "300", "--retry", "2", "--output", partial,
        "https://github.com/electron/electron/releases/download/v" + electron + "/" + archive,
      ]);
      if (await sha256(partial) !== electronHash)
        throw new Error("Official Electron checksum mismatch.");
      await rename(partial, file);
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }
  if (await sha256(file) !== electronHash)
    throw new Error("Cached Electron archive checksum mismatch: " + file);
  return file;
}

if (!/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(version) || !electronHash)
  throw new Error("A plain numeric version and a locked Electron checksum are required.");
if (!process.env.npm_execpath)
  throw new Error("Launch this script via npm run package:windows.");
if (!existsSync(path.join(root, "dist/index.html")))
  throw new Error("Build the UI first (npm run build).");
if (existsSync(destination))
  throw new Error("Destination already exists. Use a new TITAN_WIN_OUT or move it aside: " + destination);

await verifyMedia();
await mkdir(release, { recursive: true });
await mkdir(cache, { recursive: true });
const packageDir = await mkdtemp(path.join(release, ".titan-win-"));
try {
  const win = path.join(packageDir, "win-unpacked");
  const resources = path.join(win, "resources");
  const app = path.join(resources, "app");
  const { extract } = electronRequire("@electron-internal/extract-zip");
  console.log("Extracting checksummed Electron " + electron);
  await extract(await electronArchive(), { dir: win });
  await pe(path.join(win, "electron.exe"), 0x8664);
  await rename(path.join(win, "electron.exe"), path.join(win, "Titan.exe"));
  await rm(path.join(resources, "default_app.asar"), { force: true });
  await mkdir(app, { recursive: true });
  for (const name of ["package.json", "package-lock.json", "README.md"])
    await copyFile(path.join(root, name), path.join(app, name));

  console.log("Installing locked Windows x64 production dependencies");
  run(process.execPath, [
    process.env.npm_execpath, "ci", "--omit=dev", "--ignore-scripts", "--os=win32", "--cpu=x64",
    "--no-audit", "--no-fund", "--prefer-offline",
  ], app);
  for (const name of ["dist", "public", "src/video", "server"])
    await cp(path.join(root, name), path.join(app, name), {
      recursive: true,
      filter: (file) => !/(?:\.test\.mjs|\.pyc)$/.test(file) &&
        !["__pycache__", ".env", ".data"].includes(path.basename(file)),
    });
  await mkdir(path.join(app, "desktop"));
  for (const name of ["main.mjs", "runtime.mjs"])
    await copyFile(path.join(root, "desktop", name), path.join(app, "desktop", name));
  await writeFile(path.join(app, "package.json"), JSON.stringify({
    name: manifest.name, version, type: "module", main: manifest.main,
    private: true, dependencies: manifest.dependencies,
  }, null, 2) + "\n");

  await pe(path.join(app, "node_modules/@remotion/compositor-win32-x64-msvc/remotion.exe"), 0x8664);
  await cp(path.join(media, "bin"), path.join(resources, "bin"), { recursive: true });
  const ffmpeg = path.join(resources, "third-party", "ffmpeg");
  await cp(path.join(media, "source"), path.join(ffmpeg, "source"), { recursive: true });
  const sums = await readFile(path.join(media, "SHA256SUMS"), "utf8");
  await writeFile(path.join(ffmpeg, "SHA256SUMS"), sums.replaceAll("  bin/", "  ../../bin/"));
  await copyFile(path.join(recipe, "build-media.sh"), path.join(ffmpeg, "build-media.sh"));
  await copyFile(path.join(recipe, "THIRD-PARTY.md"), path.join(resources, "THIRD-PARTY.md"));
  await copyFile(path.join(recipe, "README.md"), path.join(win, "README-WINDOWS.md"));

  // A PNG-backed application icon, accepted by Windows Vista+ and NSIS.
  const png = await readFile(path.join(root, "public/titan-192.png"));
  const ico = Buffer.alloc(22);
  ico.writeUInt16LE(1, 2);
  ico.writeUInt16LE(1, 4);
  ico[6] = 192;
  ico[7] = 192;
  ico.writeUInt16LE(1, 10);
  ico.writeUInt16LE(32, 12);
  ico.writeUInt32LE(png.length, 14);
  ico.writeUInt32LE(22, 18);
  await writeFile(path.join(resources, "Titan.ico"), Buffer.concat([ico, png]));
  await writeFile(path.join(win, "BUILD-INFO.json"), JSON.stringify({
    version, platform: "win32", arch: "x64", electron, electronZipSha256: electronHash,
    ffmpeg: "9.1", x264: "0480cb0", installer: "NSIS 3.11", signed: false,
    packageLockSha256: await sha256(path.join(app, "package-lock.json")),
  }, null, 2) + "\n");

  const installerName = stem + "-setup.exe";
  const installer = path.join(packageDir, installerName);
  console.log("Compiling NSIS installer");
  const makensis = process.env.TITAN_MAKENSIS ?? "makensis";
  const flag = process.platform === "win32" ? "/" : "-";
  run(makensis, [
    flag + "INPUTCHARSET", "UTF8",
    flag + "V2",
    flag + "DTITAN_PAYLOAD=" + win,
    flag + "DTITAN_INSTALLER=" + installer,
    flag + "DTITAN_VERSION=" + version,
    path.join(recipe, "Titan.nsi"),
  ]);
  // NSIS 3 runs its 32-bit bootstrap on the x64 host; the installed app is x64.
  await pe(installer, 0x14c);
  const { size } = await stat(installer);
  if (size < 50_000_000) throw new Error("Windows installer is unexpectedly small.");
  await writeFile(installer + ".sha256", await sha256(installer) + "  " + installerName + "\n");
  if (existsSync(destination)) throw new Error("A build already exists in " + destination);
  await rename(packageDir, destination);
  console.log("Installer (" + Math.round(size / 2 ** 20) + " MiB): " +
    path.join(destination, installerName));
} finally {
  // Remove only the unique temporary stage, never a previous distributable.
  await rm(packageDir, { recursive: true, force: true });
}
