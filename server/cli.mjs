import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { InputError } from "./media.mjs";
const run = promisify(execFile);
const require = createRequire(import.meta.url);

// Launch the native package directly, including on Windows where .cmd requires a shell.
export function executable(id) {
  try {
    if (id === "claude") {
      const root = path.dirname(
        require.resolve("@anthropic-ai/claude-code/package.json"),
      );
      const file = path.join(root, "bin", "claude.exe");
      if (existsSync(file)) return file;
    } else {
      const target = {
        linux: "unknown-linux-musl",
        darwin: "apple-darwin",
        win32: "pc-windows-msvc",
      }[process.platform];
      const triple =
        (process.arch === "arm64" ? "aarch64" : "x86_64") + "-" + target;
      const root = path.dirname(
        require.resolve(
          "@openai/codex-" +
            process.platform +
            "-" +
            process.arch +
            "/package.json",
        ),
      );
      const file = path.join(
        root,
        "vendor",
        triple,
        "bin",
        process.platform === "win32" ? "codex.exe" : "codex",
      );
      if (existsSync(file)) return file;
    }
  } catch (e) {
    if (e.code !== "MODULE_NOT_FOUND") throw e;
  }
  return id;
}

export function profile(data, owner, id) {
  const dir = path.join(data, "profiles", owner, id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (
      /^(PATH|HOME|USER|USERPROFILE|LOCALAPPDATA|APPDATA|SYSTEMROOT|WINDIR|TEMP|TMP|TMPDIR|LANG|DISPLAY|XAUTHORITY|WAYLAND_DISPLAY|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS|HTTPS?_PROXY|NO_PROXY|NODE_EXTRA_CA_CERTS)$/i.test(
        k,
      )
    )
      env[k] = v;
  }
  env[id === "codex" ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR"] = dir;
  return env;
}

export function cliError(error) {
  const detail = [error.stderr, error.stdout, error.message].join(" ");
  if (error.code === "ENOENT")
    return new InputError(
      "Команда не установлена. Выполни npm ci и перезапусти Титан.",
    );
  if (/domain forbidden|connect tunnel failed|proxy.*403/i.test(detail))
    return new InputError(
      "Сеть блокирует доступ к провайдеру. Проверь разрешённые домены.",
    );
  if (/rate limit|usage limit|quota|limit reached/i.test(detail))
    return new InputError("Провайдер сообщил об исчерпании лимита.");
  if (error.killed || error.name === "AbortError")
    return new InputError("Операция отменена или истекло время ожидания.");
  return new InputError(
    "Не удалось получить ответ CLI. Проверь вход и доступ по тарифу в разделе «Агенты».",
  );
}

export async function status(id, env, signal) {
  try {
    const { stdout, stderr } = await run(
      executable(id),
      id === "codex" ? ["login", "status"] : ["auth", "status", "--json"],
      { env, timeout: 12000, windowsHide: true, signal },
    );
    if (id === "codex") return /logged in using chatgpt/i.test(stdout + stderr);
    const result = JSON.parse(stdout);
    return result.loggedIn === true && result.authMethod === "claude.ai";
  } catch (error) {
    signal?.throwIfAborted();
    if (
      error.code === 1 &&
      /not logged in|"loggedIn"\s*:\s*false/i.test(error.stdout + error.stderr)
    )
      return false;
    throw cliError(error);
  }
}

export async function inspectCli(id, env) {
  let version = null;
  try {
    const { stdout } = await run(executable(id), ["--version"], {
      env,
      timeout: 10000,
      windowsHide: true,
    });
    version = stdout.trim().match(/\d+\.\d+\.\d+/)?.[0] ?? null;
    return { version, authorized: await status(id, env) };
  } catch (e) {
    return {
      version,
      authorized: false,
      error: e instanceof InputError ? e.message : cliError(e).message,
    };
  }
}

export async function authenticate(id, env, login, signal) {
  if (login) {
    try {
      await run(
        executable(id),
        id === "codex" ? ["login"] : ["auth", "login", "--claudeai"],
        { env, timeout: 180000, windowsHide: true, signal },
      );
    } catch (e) {
      throw cliError(e);
    }
  }
  if (!(await status(id, env, signal)))
    throw new InputError(
      "Вход не подтверждён. Заверши авторизацию в браузере и проверь подключение.",
    );
}

export async function disconnect(id, env) {
  try {
    await run(
      executable(id),
      id === "codex" ? ["logout"] : ["auth", "logout"],
      { env, timeout: 15000, windowsHide: true },
    );
    return null;
  } catch {
    return "Подключение удалено из Титана. Выход из аккаунта в CLI подтвердить не удалось.";
  }
}
