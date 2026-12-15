import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { checkCli } from "../server/agent.mjs";
import { inspectCli, profile } from "../server/cli.mjs";
import { InputError } from "../server/media.mjs";

const data = mkdtempSync(path.join(tmpdir(), "titan-check-"));
mkdirSync(path.join(data, "work"));
try {
  for (const id of ["codex", "claude"]) {
    // This standalone check uses the current terminal's login, never Titan accounts.
    const env = profile(data, "probe", id);
    const key = id === "codex" ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR";
    if (process.env[key]) env[key] = process.env[key];
    else delete env[key];
    const info = await inspectCli(id, env);
    console.log(
      id,
      info.version ?? "—",
      info.error ?? (info.authorized ? "Вход подтверждён" : "Нужен вход"),
    );
    if (!info.authorized) {
      process.exitCode = 1;
      continue;
    }
    if (process.argv.includes("--live")) {
      try {
        await checkCli({ id, env }, data);
        console.log(id, "Проверка ответа пройдена");
      } catch (e) {
        console.error(
          id,
          e instanceof InputError ? e.message : "Некорректный ответ CLI",
        );
        process.exitCode = 1;
      }
    }
  }
} finally {
  rmSync(data, { recursive: true, force: true });
}
