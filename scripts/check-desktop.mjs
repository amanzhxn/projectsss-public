import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import manifest from "../package.json" with { type: "json" };

const root = new URL("../", import.meta.url);
const dependencies = Object.keys({
  ...manifest.dependencies,
  ...manifest.devDependencies,
});
const missing = () =>
  dependencies.filter(
    (name) => !existsSync(new URL(`node_modules/${name}/package.json`, root)),
  );

const packages = missing();
if (packages.length) {
  console.log("Устанавливаю недостающие пакеты:", packages.join(", "));
  // Run npm through Node so Windows paths with spaces need no shell quoting.
  const npm = process.env.npm_execpath;
  const result =
    npm &&
    spawnSync(
      process.execPath,
      [
        npm,
        "install",
        "--include=dev",
        "--no-save",
        "--prefer-offline",
        "--no-audit",
        "--no-fund",
      ],
      { cwd: fileURLToPath(root), stdio: "inherit" },
    );
  if (result?.status !== 0 || missing().length) {
    console.error(
      "Проверьте подключение к сети и выполните npm install --include=dev в папке проекта.",
    );
    process.exit(1);
  }
}
