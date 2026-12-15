import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  existsSync,
  copyFileSync,
  renameSync,
  createReadStream,
  createWriteStream,
  rmSync,
} from "node:fs";
import { pipeline } from "node:stream/promises";
import { createHash } from "node:crypto";
import { speechRoot, python, model } from "../server/speech-paths.mjs";
const run = (file, args) => {
  const p = spawnSync(file, args, { stdio: "inherit" });
  if (p.error) throw p.error;
  if (p.status) throw Error("Ошибка установки Whisper");
};
mkdirSync(speechRoot, { recursive: true, mode: 0o700 });
if (!existsSync(python))
  run(
    process.env.TITAN_PYTHON ||
      (process.platform === "win32" ? "python" : "python3"),
    ["-m", "venv", path.join(speechRoot, "python")],
  );
run(python, [
  "-m",
  "pip",
  "install",
  "--disable-pip-version-check",
  "--quiet",
  "faster-whisper==1.2.1",
]);
const checksum =
  "ca732cb1379efc49417d028465f543d83a39de2c61f3027678de103dc404ce73";
const target = path.join(model, "model.bin");
async function verified(file) {
  const hash = createHash("sha256");
  for await (const block of createReadStream(file)) hash.update(block);
  return hash.digest("hex") === checksum;
}
if (
  !existsSync(target) ||
  !(await verified(target)) ||
  !existsSync(path.join(model, "tokenizer.json"))
) {
  const temp = path.join(speechRoot, "packages");
  mkdirSync(temp, { recursive: true });
  for (const file of ["package.json", "package-lock.json"])
    copyFileSync(
      path.join(import.meta.dirname, "whisper-model", file),
      path.join(temp, file),
    );
  run(process.execPath, [
    process.env.npm_execpath,
    "ci",
    "--prefix",
    temp,
    "--no-audit",
    "--no-fund",
    "--ignore-scripts",
  ]);
  const part = (n) =>
    path.join(
      temp,
      "node_modules",
      "@skillninja",
      "shortmovie-telop-model-p" + n,
    );
  mkdirSync(model, { recursive: true });
  const partial = target + ".partial";
  async function* join() {
    for (let n = 0; n < 4; n++)
      yield* createReadStream(path.join(part(n), "model.bin.part" + n));
  }
  await pipeline(join(), createWriteStream(partial));
  if (!(await verified(partial)))
    throw Error("Контрольная сумма модели Whisper не совпала");
  for (const file of [
    "LICENSE",
    "config.json",
    "preprocessor_config.json",
    "tokenizer.json",
    "vocabulary.json",
  ])
    copyFileSync(path.join(part(0), file), path.join(model, file));
  renameSync(partial, target);
  rmSync(path.join(temp, "node_modules"), { recursive: true, force: true });
}
run(python, [
  "-c",
  "import faster_whisper; print('Whisper Small · CPU · int8')",
]);
