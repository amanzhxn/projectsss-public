import { claudeContent } from "./attachments.mjs";
import { authenticate, disconnect, inspectCli, profile } from "./cli.mjs";
import {
  randomUUID,
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { InputError } from "./media.mjs";
import { providerReply } from "./provider-stream.mjs";
import { assertSession, requestScope } from "./request-scope.mjs";

const presets = {
  deepseek: ["deepseek-flash", "deepseek-v4-pro"],
  openai: ["gpt-5.4", "gpt-5.4-mini", "gpt-4.1", "gpt-4.1-mini"],
  anthropic: ["claude-sonnet-4-6", "claude-opus-4-6", "claude-haiku-4-5"],
  gemini: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.5-flash-lite"],
  codex: ["gpt-5.4", "gpt-5.4-mini", "gpt-5.3-codex"],
  claude: ["sonnet", "opus", "haiku"],
};
const validModel = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}$/;
async function availableModels(id, key) {
  const [url, headers] = {
    deepseek: [
      "https://api.deepseek.com/models",
      { Authorization: "Bearer " + key },
    ],
    openai: [
      "https://api.openai.com/v1/models",
      { Authorization: "Bearer " + key },
    ],
    anthropic: [
      "https://api.anthropic.com/v1/models?limit=100",
      { "anthropic-version": "2023-06-01", "x-api-key": key },
    ],
    gemini: [
      "https://generativelanguage.googleapis.com/v1beta/models?pageSize=100",
      { "x-goog-api-key": key },
    ],
  }[id];
  const response = await fetch(url, {
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw Error("Model list unavailable");
  const body = await response.json();
  const names =
    id === "gemini"
      ? body.models
          .filter((m) =>
            m.supportedGenerationMethods?.includes("generateContent"),
          )
          .map((m) => m.name.replace(/^models\//, ""))
      : body.data.map((m) => m.id);
  return names
    .filter(
      (n) =>
        validModel.test(n) &&
        (id !== "openai" || /^(gpt-|o\d)/.test(n)) &&
        !/audio|tts|transcribe|image|realtime|embedding|search-preview|robotics/i.test(
          n,
        ),
    )
    .sort();
}
const catalog = [
  { id: "openai", label: "OpenAI", model: "gpt-4.1-mini" },
  { id: "anthropic", label: "Claude", model: "claude-sonnet-4-6" },
  { id: "gemini", label: "Gemini", model: "gemini-2.5-flash" },
  {
    id: "deepseek",
    label: "DeepSeek · текст",
    model: "deepseek-flash",
    vision: false,
  },
  { id: "codex", label: "Codex", cli: true },
  { id: "claude", label: "Claude Code", cli: true },
];
const local =
  process.env.TITAN_HOST === "127.0.0.1" && process.env.TITAN_DESKTOP === "1";

function vault(data) {
  const file = process.env.TITAN_KEY_FILE || path.join(data, "agents.key");
  if (!existsSync(file))
    writeFileSync(file, randomBytes(32), { mode: 0o600, flag: "wx" });
  const key = readFileSync(file);
  return {
    seal(value, aad) {
      if (key.length !== 32)
        throw new InputError(
          "Хранилище API-ключей повреждено. Восстанови исходный файл из резервной копии.",
        );
      const iv = randomBytes(12),
        cipher = createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(Buffer.from(aad));
      return Buffer.concat([
        iv,
        cipher.update(value, "utf8"),
        cipher.final(),
        cipher.getAuthTag(),
      ]);
    },
    open(bytes, aad) {
      try {
        const decipher = createDecipheriv(
          "aes-256-gcm",
          key,
          bytes.slice(0, 12),
        );
        decipher.setAAD(Buffer.from(aad));
        decipher.setAuthTag(bytes.slice(-16));
        return Buffer.concat([
          decipher.update(bytes.slice(12, -16)),
          decipher.final(),
        ]).toString();
      } catch {
        throw new InputError(
          "Сохранённый API-ключ не открывается. Подключи ключ заново или восстанови исходное хранилище.",
        );
      }
    },
  };
}

export function registerProviders(app, db, data, generating) {
  const keys = vault(data);
  db.exec(
    "CREATE TABLE IF NOT EXISTS connections(owner TEXT REFERENCES users(id),provider TEXT,model TEXT,secret BLOB,PRIMARY KEY(owner,provider))",
  );
  if (
    !db
      .prepare("PRAGMA table_info(connections)")
      .all()
      .some((row) => row.name === "identity")
  )
    db.exec("ALTER TABLE connections ADD COLUMN identity TEXT");
  db.exec(
    "UPDATE connections SET identity=lower(hex(randomblob(16))) WHERE identity IS NULL",
  );
  const get = db.prepare(
    "SELECT * FROM connections WHERE owner=? AND provider=?",
  );
  const active = db.prepare("SELECT agent FROM users WHERE id=?");
  const choose = db.prepare("UPDATE users SET agent=? WHERE id=?");
  const lookup = (req) => {
    const provider = catalog.find((p) => p.id === req.params.id);
    if (!provider || (provider.cli && !local))
      throw new InputError("Этот способ доступен только в настольном Титане.");
    return provider;
  };
  const pending = new Map();
  function cancel(owner) {
    pending.get(owner)?.abort();
  }
  app.get("/api/providers/:id/status", async (req, res) => {
    const { id, cli } = lookup(req);
    if (!cli) return res.sendStatus(404);
    res.json(await inspectCli(id, profile(data, req.owner, id)));
  });
  app.get("/api/providers", (req, res) => {
    res.json({
      local,
      active: active.get(req.owner).agent,
      providers: catalog.map((p) => {
        const row = get.get(req.owner, p.id);
        return {
          ...p,
          models: presets[p.id],
          configured: !!row,
          model: row?.model || p.model,
        };
      }),
    });
  });
  app.get("/api/providers/:id/models", async (req, res) => {
    const { id, cli } = lookup(req);
    const row = get.get(req.owner, id);
    if (!row) throw new InputError("Сначала сохрани подключение.");
    try {
      if (id === "claude") return res.json({ models: presets.claude });
      if (cli) {
        const cache = JSON.parse(
          readFileSync(
            path.join(
              profile(data, req.owner, id).CODEX_HOME,
              "models_cache.json",
            ),
            "utf8",
          ),
        );
        const models = cache.models
          .filter(
            (m) =>
              m.visibility !== "hide" &&
              typeof m.slug === "string" &&
              validModel.test(m.slug),
          )
          .map((m) => m.slug);
        if (!models.length) throw Error("No cached models");
        return res.json({ models });
      }
      const models = await availableModels(
        id,
        keys.open(row.secret, req.owner + id),
      );
      if (models.length) return res.json({ models });
    } catch {}
    res.status(502).json({
      error: cli
        ? "Кэш моделей CLI пока пуст. Показаны стандартные варианты."
        : "Список недоступен. Показаны стандартные варианты.",
    });
  });
  app.put("/api/providers/:id", async (req, res) => {
    const { id, cli, model } = lookup(req);
    const owner = req.owner;
    const parsed = z
      .object({
        key: z
          .string()
          .trim()
          .regex(/^[!-~]{8,4096}$/)
          .optional(),
        model: z.string().trim().regex(validModel).optional(),
        login: z.boolean().optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success)
      throw new InputError("Проверь название модели и ключ без пробелов.");
    const input = parsed.data;
    if (!cli && input.model === "auto")
      throw new InputError("Укажи ID модели для API.");
    const previous = get.get(owner, id);
    let secret = null;
    if (cli) {
      if (generating.has(owner))
        throw new InputError("Сначала остановите запрос к агенту.");
      if (pending.has(owner))
        throw new InputError("Дождись завершения подключения.");
      if (pending.size >= 2)
        return res
          .status(429)
          .json({ error: "Подключения заняты. Повтори чуть позже." });
      const controller = new AbortController();
      pending.set(owner, controller);
      const lifetime = requestScope(app, req, res);
      const signal = AbortSignal.any([controller.signal, lifetime.signal]);
      try {
        await authenticate(id, profile(data, owner, id), input.login, signal);
        signal.throwIfAborted();
        assertSession(db, req);
      } catch (error) {
        if (res.destroyed) return;
        lifetime.signal.throwIfAborted();
        if (controller.signal.aborted)
          return res
            .status(409)
            .json({ error: "Подключение отменено: выбран другой провайдер." });
        throw error;
      } finally {
        lifetime.dispose();
        if (pending.get(owner) === controller) pending.delete(owner);
      }
    } else {
      secret = input.key ? keys.seal(input.key, owner + id) : previous?.secret;
      if (!secret) throw new InputError("Укажи API-ключ.");
      cancel(owner);
    }
    const identity =
      input.key || input.login || !previous ? randomUUID() : previous.identity;
    db.prepare(
      "INSERT OR REPLACE INTO connections(owner,provider,model,secret,identity) VALUES(?,?,?,?,?)",
    ).run(
      owner,
      id,
      cli && input.model === "auto"
        ? null
        : input.model || previous?.model || model || null,
      secret,
      identity,
    );
    choose.run(id, owner);
    res.json({ ok: true });
  });
  app.delete("/api/providers/:id", async (req, res) => {
    const { id, cli } = lookup(req);
    if (cli && generating.has(req.owner))
      throw new InputError("Сначала остановите запрос к агенту.");
    if (pending.has(req.owner))
      throw new InputError("Дождись завершения подключения.");
    if (cli && pending.size >= 2)
      return res
        .status(429)
        .json({ error: "Подключения заняты. Повтори чуть позже." });
    db.prepare("DELETE FROM connections WHERE owner=? AND provider=?").run(
      req.owner,
      id,
    );
    if (active.get(req.owner).agent === id) choose.run(null, req.owner);
    let warning = null;
    if (cli) {
      const controller = new AbortController();
      pending.set(req.owner, controller);
      try {
        warning = await disconnect(id, profile(data, req.owner, id));
      } finally {
        if (pending.get(req.owner) === controller) pending.delete(req.owner);
      }
    }
    res.json({ ok: true, warning });
  });
  return (owner, credentials = false) => {
    const id = active.get(owner).agent;
    const p = catalog.find((item) => item.id === id);
    if (!p || (p.cli && (!local || pending.has(owner)))) return null;
    const row = get.get(owner, id);
    if (!row) return null;
    return {
      ...p,
      identity: row.identity,
      model: row.model,
      ...(credentials
        ? p.cli
          ? { env: profile(data, owner, id) }
          : { key: keys.open(row.secret, owner + id) }
        : {}),
    };
  };
}

export async function generateApi(
  { id, model, key },
  context,
  instructions,
  schema,
  signal,
  images = [],
  { onText, onUsage, tool = "titan_edit_plan", maxTokens = 4800 } = {},
) {
  const headers = { "Content-Type": "application/json" };
  let url, body;
  const input = JSON.stringify(context);
  const stream = !!onText;
  if (id === "deepseek") {
    if (images.length)
      throw new InputError(
        "Для анализа изображений выбери подключение с поддержкой зрения.",
      );
    url = "https://api.deepseek.com/chat/completions";
    headers.Authorization = "Bearer " + key;
    const example =
      tool === "titan_edit_plan"
        ? {
            text: "Короткий ответ",
            review: null,
            name: null,
            brief: null,
            soundtrack: null,
            edits: [],
            scenes: null,
          }
        : { summary: "Во второй сцене читается заголовок.", patches: [] };
    body = {
      model,
      stream,
      max_tokens: maxTokens,
      response_format: { type: "json_object" },
      ...(stream ? { stream_options: { include_usage: true } } : {}),
      messages: [
        {
          role: "system",
          content:
            instructions +
            "\nТолько JSON. Пример формата: " +
            JSON.stringify(example) +
            "\nJSON Schema: " +
            JSON.stringify(schema),
        },
        { role: "user", content: input },
      ],
    };
  } else if (id === "anthropic") {
    url = "https://api.anthropic.com/v1/messages";
    headers["x-api-key"] = key;
    headers["anthropic-version"] = "2023-06-01";
    body = {
      model,
      max_tokens: maxTokens,
      stream,
      system: instructions,
      messages: [
        {
          role: "user",
          content: images.length ? claudeContent(input, images) : input,
        },
      ],
      tools: [
        {
          name: tool,
          description:
            tool === "titan_edit_plan"
              ? "Предложение монтажа"
              : "Проверка выборочных кадров",
          input_schema: schema,
        },
      ],
      tool_choice: { type: "tool", name: tool },
    };
  } else if (id === "gemini") {
    url =
      "https://generativelanguage.googleapis.com/v1beta/models/" +
      encodeURIComponent(model) +
      (stream ? ":streamGenerateContent?alt=sse" : ":generateContent");
    headers["x-goog-api-key"] = key;
    body = {
      systemInstruction: { parts: [{ text: instructions }] },
      contents: [
        {
          role: "user",
          parts: [
            { text: input },
            ...images.map((image) => ({
              inlineData: {
                mimeType: "image/jpeg",
                data: image.toString("base64"),
              },
            })),
          ],
        },
      ],
      generationConfig: {
        maxOutputTokens: maxTokens,
        responseMimeType: "application/json",
        responseJsonSchema: schema,
      },
    };
  } else if (id === "openai") {
    url = "https://api.openai.com/v1/responses";
    headers.Authorization = "Bearer " + key;
    body = {
      model,
      instructions,
      input: images.length
        ? [
            {
              role: "user",
              content: [
                { type: "input_text", text: input },
                ...images.map((image) => ({
                  type: "input_image",
                  image_url:
                    "data:image/jpeg;base64," + image.toString("base64"),
                })),
              ],
            },
          ]
        : input,
      store: false,
      max_output_tokens: maxTokens,
      stream,
      text: {
        format: {
          type: "json_schema",
          name: tool,
          schema,
          strict: true,
        },
      },
    };
  } else throw new InputError("Провайдер не поддерживается.");
  const response = await fetch(url, {
    method: "POST",
    redirect: "error",
    headers,
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok)
    throw Object.assign(
      new InputError(
        [401, 403].includes(response.status)
          ? "Провайдер отклонил ключ или доступ к модели."
          : response.status === 429
            ? "Лимит запросов исчерпан. Проверь баланс и тариф."
            : "Провайдер вернул ошибку " +
              response.status +
              ". Проверь модель и подключение.",
      ),
      { retryable: [502, 503, 504].includes(response.status) },
    );
  return providerReply(response, id, { onText, onUsage, tool, signal });
}
