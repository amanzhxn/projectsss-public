import { registerFolders } from "./folders.mjs";
import { registerEffects, captionSchema } from "./effects.mjs";
import { accounts } from "./accounts.mjs";
import express from "express";
import multer from "multer";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync, existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { templates } from "./templates.mjs";
import { InputError, mediaCapabilities, prepareAsset } from "./media.mjs";
import { renderProject, previewProject } from "./render.mjs";
import { registerAgent } from "./agent.mjs";
import { treatmentSchema } from "./treatments.mjs";
import { registerExportJobs } from "./export-jobs.mjs";
import { assertSession, requestScope } from "./request-scope.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const data = path.resolve(
  process.env.TITAN_DATA_DIR || path.join(root, ".data"),
);
mkdirSync(data, { recursive: true, mode: 0o700 });
for (const dir of ["uploads", "renders", "work", "incoming"])
  mkdirSync(path.join(data, dir), { recursive: true, mode: 0o700 });
const db = new DatabaseSync(path.join(data, "titan.sqlite"));
db.exec(
  `PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, name TEXT NOT NULL, body TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1, updated TEXT NOT NULL); CREATE TABLE IF NOT EXISTS favorites(id TEXT PRIMARY KEY); CREATE TABLE IF NOT EXISTS assets(id TEXT PRIMARY KEY,name TEXT NOT NULL,url TEXT NOT NULL); CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,project TEXT NOT NULL,status TEXT NOT NULL,error TEXT,url TEXT);`,
);
for (const [table, column, definition] of [
  ["assets", "kind", "TEXT NOT NULL DEFAULT 'image'"],
  ["assets", "duration", "REAL"],
  ["assets", "credit", "TEXT"],
  ["jobs", "progress", "REAL NOT NULL DEFAULT 0"],
  ["jobs", "project_id", "TEXT"],
  ["jobs", "revision", "INTEGER"],
  ["jobs", "review", "TEXT"],
]) {
  if (
    !db
      .prepare(`PRAGMA table_info(${table})`)
      .all()
      .some((entry) => entry.name === column)
  ) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}
const app = express();
const host = process.env.TITAN_HOST || "0.0.0.0";
app.disable("x-powered-by");
app.set("json escape", true);
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (
    host === "127.0.0.1" &&
    req.get("host") !== `127.0.0.1:${server.address().port}`
  ) {
    return res.sendStatus(403);
  }
  const origin = req.get("origin");
  if (
    !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
    origin &&
    origin !== `http://${req.get("host")}` &&
    origin !== `https://${req.get("host")}`
  )
    return res.status(403).json({ error: "Недопустимый источник запроса" });
  next();
});
app.use(express.json({ limit: "1mb" }));
const imagePattern =
  /^(\/media\/(orbit|moon|titan)\.jpg|\/files\/uploads\/[a-f0-9-]+\.(jpg|png|webp))$/;
import sceneStyles from "../src/video/styles.json" with { type: "json" };
import formats from "../src/video/formats.json" with { type: "json" };
const sceneSchema = z.object({
  treatment: treatmentSchema.nullable().optional(),
  style: z.enum(Object.keys(sceneStyles)).optional(),
  text: z.string().trim().max(80),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  image: z.string().regex(imagePattern).nullable(),
  duration: z.number().min(1).max(10),
  video: z
    .object({
      url: z.string().regex(/^\/files\/uploads\/[a-f0-9-]+\.mp4$/),
      trim: z.number().min(0).max(300),
      volume: z.number().min(0).max(1),
    })
    .nullable()
    .optional(),
  title: z
    .object({
      size: z.number().int().min(24).max(100),
      position: z.enum(["top", "center", "bottom"]),
    })
    .optional(),
  motion: z
    .enum(["still", "rise", "pop", "reveal", "words", "slam", "focus"])
    .optional(),
  transition: z.enum(["cut", "fade", "wipe"]).optional(),
});
const bodySchema = z.object({
  format: z.enum(Object.keys(formats)).optional(),
  captions: captionSchema.optional(),
  captionStyle: z.enum(["highlight", "plain", "off"]).optional(),
  name: z.string().trim().min(1).max(80),
  scenes: z.array(sceneSchema).min(1).max(12),
  audio: z
    .object({
      url: z.string().regex(/^\/files\/uploads\/[a-f0-9-]+\.m4a$/),
      trim: z.number().min(0).max(300),
      start: z.number().min(0).max(120),
      duration: z
        .number()
        .min(1 / 30)
        .max(300),
      volume: z.number().min(0).max(1),
    })
    .nullable()
    .optional(),
});
const frame = (seconds) => Math.round(seconds * 30);
function validateMedia(body, owner, staged = []) {
  // Staged assets only come from the current server-side generation, never
  // from the request body. The agent commits them after the review succeeds.
  const resolve = (url) =>
    assetByUrl.get(url, owner) ?? staged.find((asset) => asset.url === url);
  for (const scene of body.scenes) {
    if (
      scene.image?.startsWith("/files/") &&
      resolve(scene.image)?.kind !== "image"
    ) {
      throw new InputError("Исходное изображение не найдено.");
    }
    if (scene.video)
      validateClip(scene.video, scene.duration, "video", resolve);
  }
  if (body.audio)
    validateClip(body.audio, body.audio.duration, "audio", resolve);
}
function validateClip(clip, duration, kind, resolve) {
  const asset = resolve(clip.url);
  if (
    asset?.kind !== kind ||
    frame(clip.trim) + frame(duration) > frame(asset.duration)
  ) {
    throw new InputError("Обрезка выходит за пределы исходного файла.");
  }
}
const project = (row) => ({
  id: row.id,
  ...JSON.parse(row.body),
  templateId: row.template,
  folderId: row.folder,
  revision: row.revision,
  updated: row.updated,
});
app.get("/api/health", async (_req, res) => {
  const media = await mediaCapabilities();
  if (!res.destroyed) res.json({ ok: true, ...media });
});
// The headless renderer has no browser session. Grant access only to this snapshot.
const renderFiles = new Map();
async function withRenderInput(body, owner, staged, run) {
  const snapshot = bodySchema.parse(body);
  validateMedia(snapshot, owner, staged);
  const token = randomUUID();
  renderFiles.set(
    token,
    new Set(
      [
        ...snapshot.scenes.flatMap((s) => [s.image, s.video?.url]),
        snapshot.audio?.url,
      ].filter((url) => url?.startsWith("/files/")),
    ),
  );
  try {
    return await run({
      root,
      data,
      snapshot,
      origin: `http://127.0.0.1:${server.address().port}/render-input/${token}`,
    });
  } finally {
    renderFiles.delete(token);
  }
}
app.get("/render-input/:token/files/uploads/:name", (req, res) => {
  // These URLs are ephemeral, for the renderer in this process only. Proxies
  // and sessions never expand the exact set of permitted files.
  if (
    req.get("host") !== `127.0.0.1:${server.address().port}` ||
    !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress)
  )
    return res.sendStatus(404);
  const url = "/files/uploads/" + req.params.name;
  if (!renderFiles.get(req.params.token)?.has(url)) return res.sendStatus(404);
  mediaHeaders(res);
  res
    .set("Cache-Control", "no-store")
    // Data directories may themselves be hidden (e.g. .data). Check only
    // the authorized filename, not path segments of the trusted root.
    .sendFile(path.basename(url), { root: path.join(data, "uploads") });
});
accounts(app, db);
const folders = registerFolders(app, { db, root, data, project });
const assetByUrl = db.prepare("SELECT * FROM assets WHERE url=? AND owner=?");

app.get("/api/templates", (_req, res) => res.json(templates));
app.get("/api/favorites", (req, res) =>
  res.json(
    db
      .prepare("SELECT id FROM favorites WHERE owner=?")
      .all(req.owner)
      .map((x) => x.id),
  ),
);
app.put("/api/favorites/:id", (req, res) => {
  if (!templates.some((t) => t.id === req.params.id))
    return res.sendStatus(404);
  db.prepare("INSERT OR IGNORE INTO favorites VALUES (?,?)").run(
    req.params.id,
    req.owner,
  );
  res.json({ ok: true });
});
app.delete("/api/favorites/:id", (req, res) => {
  db.prepare("DELETE FROM favorites WHERE id=? AND owner=?").run(
    req.params.id,
    req.owner,
  );
  res.json({ ok: true });
});
app.get("/api/projects", (req, res) =>
  res.json(
    db
      .prepare("SELECT * FROM projects WHERE owner=? ORDER BY updated DESC")
      .all(req.owner)
      .map(project),
  ),
);
app.post("/api/projects", async (req, res) => {
  const input = req.body ?? {};
  const template = templates.find((t) => t.id === input.templateId);
  if (input.templateId && !template)
    return res.status(400).json({ error: "Шаблон не найден" });
  const body = bodySchema.parse(
    input.draft ?? {
      name: input.name || template?.name || "Новый проект",
      format: input.format ?? template?.format,
      scenes: template?.scenes || [
        { text: "ТВОЯ ИСТОРИЯ", color: "#d5f28a", image: null, duration: 3 },
      ],
    },
  );
  validateMedia(body, req.owner);
  const id = randomUUID();
  db.prepare(
    "INSERT INTO projects(id,name,body,revision,updated,owner,template,folder) VALUES (?,?,?,1,?,?,?,?)",
  ).run(
    id,
    body.name,
    JSON.stringify(body),
    new Date().toISOString(),
    req.owner,
    template?.id ?? null,
    folders.check(req.owner, input.folderId),
  );
  res.status(201).json(await folders.saved(req.owner, id));
});
app.get("/api/projects/:id", (req, res) => {
  const row = db
    .prepare("SELECT * FROM projects WHERE id=? AND owner=?")
    .get(req.params.id, req.owner);
  if (!row) return res.sendStatus(404);
  res.json(project(row));
});
app.put("/api/projects/:id", async (req, res) => {
  const body = bodySchema.parse(req.body);
  validateMedia(body, req.owner);
  const revision = z.number().int().positive().parse(req.body.revision);
  const result = db
    .prepare(
      "UPDATE projects SET name=?,body=?,revision=revision+1,updated=? WHERE id=? AND revision=? AND owner=?",
    )
    .run(
      body.name,
      JSON.stringify(body),
      new Date().toISOString(),
      req.params.id,
      revision,
      req.owner,
    );
  if (!result.changes)
    return res
      .status(409)
      .json({ error: "Проект изменён в другой вкладке. Откройте его заново." });
  res.json(await folders.saved(req.owner, req.params.id));
});
app.delete("/api/projects/:id", (req, res) => {
  db.prepare("DELETE FROM projects WHERE id=? AND owner=?").run(
    req.params.id,
    req.owner,
  );
  res.json({ ok: true });
});
const upload = multer({
  dest: path.join(data, "incoming"),
  limits: { fileSize: 100 * 1024 * 1024, files: 1, fields: 0 },
});
app.get("/api/assets", (req, res) =>
  res.json(
    db
      .prepare(
        "SELECT id,name,url,kind,duration,credit FROM assets WHERE owner=? ORDER BY rowid DESC",
      )
      .all(req.owner),
  ),
);
const importing = new Set();
const receive = upload.single("file");
app.post("/api/assets", async (req, res) => {
  if (importing.has(req.owner) || importing.size >= 2)
    return res
      .status(429)
      .json({ error: "Импорт занят. Повтори загрузку через минуту." });
  importing.add(req.owner);
  const lifetime = requestScope(app, req, res);
  let staged;
  try {
    await new Promise((resolve, reject) =>
      receive(req, res, (e) => (e ? reject(e) : resolve())),
    );
    const file = req.file;
    if (!file) throw new InputError("Выберите файл.");
    const asset = (staged = await prepareAsset(file, data, lifetime));
    lifetime.signal.throwIfAborted();
    assertSession(db, req);
    db.prepare(
      "INSERT INTO assets (id,name,url,kind,duration,owner) VALUES (?,?,?,?,?,?)",
    ).run(
      asset.id,
      asset.name,
      asset.url,
      asset.kind,
      asset.duration,
      req.owner,
    );
    staged = undefined;
    res.status(201).json(asset);
  } finally {
    lifetime.dispose();
    await Promise.allSettled([
      ...(req.file ? [rm(req.file.path, { force: true })] : []),
      ...(staged
        ? [
            rm(path.join(data, "uploads", path.basename(staged.url)), {
              force: true,
            }),
            rm(path.join(data, "originals", staged.id), { force: true }),
          ]
        : []),
    ]);
    importing.delete(req.owner);
  }
});

registerExportJobs(app, {
  db,
  data,
  renderSnapshot: ({ snapshot, owner, ...options }) =>
    withRenderInput(snapshot, owner, [], (input) =>
      renderProject({ ...input, ...options }),
    ),
  mirrorExport: folders.sync,
});
const withEffect = registerEffects(app, {
  root,
  data,
  db,
  bodySchema,
  validateMedia,
});
registerAgent(app, {
  root,
  previewProject: ({ snapshot, owner, created, quality, report, signal }) =>
    withRenderInput(snapshot, owner, created, (input) =>
      previewProject({ ...input, quality, report, signal }),
    ),
  withEffect,
  folders,
  db,
  data,
  parseProject: bodySchema.parse.bind(bodySchema),
  validateMedia,
  project,
  assetByUrl,
});

function mediaHeaders(res) {
  const origin = res.req.get("origin");
  res.vary("Origin");
  if (origin && /^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader(
      "Access-Control-Expose-Headers",
      "Content-Range, Accept-Ranges",
    );
  }
}
for (const [dir, table] of [
  ["uploads", "assets"],
  ["renders", "jobs"],
]) {
  app.get("/files/" + dir + "/:name", (req, res) => {
    const name = req.params.name;
    if (
      !db
        .prepare("SELECT 1 FROM " + table + " WHERE owner=? AND url=?")
        .get(req.owner, "/files/" + dir + "/" + name)
    )
      return res.sendStatus(404);
    res.sendFile(path.basename(name), { root: path.join(data, dir) });
  });
}
app.use(
  "/media",
  express.static(path.join(root, "public/media"), { setHeaders: mediaHeaders }),
);
app.use(express.static(path.join(root, "dist")));
app.get("/{*path}", (req, res) => {
  if (/^\/(api|files|media)\//.test(req.path))
    return res.status(404).json({ error: "Не найдено" });
  if (existsSync(path.join(root, "dist/index.html")))
    return res.sendFile("index.html", { root: path.join(root, "dist") });
  res.status(404).send("Запустите npm run dev или npm run build");
});
app.use((error, _req, res, next) => {
  if (res.destroyed) return;
  if (res.headersSent) return next(error);
  if (error instanceof z.ZodError)
    return res.status(400).json({ error: "Проверьте параметры проекта." });
  if (error instanceof multer.MulterError)
    return res.status(400).json({
      error:
        error.code === "LIMIT_FILE_SIZE"
          ? "Размер файла превышает 100 МБ."
          : "Не удалось загрузить файл.",
    });
  if (error instanceof InputError)
    return res
      .status(error.status === 401 ? 401 : 400)
      .json({ error: error.message });
  if (error.status === 400 || error.status === 413)
    return res.status(error.status).json({ error: "Недопустимый запрос." });
  if (error.status === 404)
    return res.status(404).json({ error: "Не найдено." });
  console.error("Titan API:", error.name, error.code);
  res.status(500).json({ error: "Ошибка сервера." });
});
const server = app.listen(Number(process.env.PORT || 3001), host);
server.once("listening", () => {
  const { port } = server.address();
  console.log(`Титан API готов · порт ${port}`);
  process.parentPort?.postMessage({ type: "ready", port });
});
server.once("error", (error) => {
  console.error("Не удалось запустить сервер Титана:", error.message);
  process.parentPort?.postMessage({ type: "error" });
  process.exitCode = 1;
});
server.requestTimeout = 30_000;
