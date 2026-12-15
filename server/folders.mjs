import { randomUUID } from "node:crypto";
import {
  mkdir,
  realpath,
  writeFile,
  rename,
  copyFile,
  rm,
  lstat,
} from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { InputError } from "./media.mjs";
import { assertSession, requestScope } from "./request-scope.mjs";

const folderName = z.string().trim().min(1).max(64);
const desktop = Boolean(
  process.parentPort &&
  process.env.TITAN_HOST === "127.0.0.1" &&
  process.env.TITAN_DESKTOP === "1",
);
let selecting = false;
async function chooseDirectory(name, signal) {
  if (!desktop)
    throw new InputError("Выбор каталога доступен в настольной версии.");
  signal.throwIfAborted();
  if (selecting)
    throw new InputError("Сначала закрой уже открытое окно выбора папки.");
  selecting = true;
  const requestId = randomUUID();
  try {
    const dir = await new Promise((resolve, reject) => {
      const finish = (value) => {
        clearTimeout(timer);
        process.parentPort.off("message", receive);
        signal.removeEventListener("abort", abort);
        resolve(value);
      };
      const receive = ({ data }) => {
        if (data?.requestId === requestId) finish(data.directory);
      };
      const abort = () => {
        finish(null);
      };
      const timer = setTimeout(() => finish(null), 120000);
      process.parentPort.on("message", receive);
      signal.addEventListener("abort", abort, { once: true });
      try {
        process.parentPort.postMessage({ type: "folder", requestId, name });
      } catch (error) {
        reject(error);
        finish(null);
      }
    });
    signal.throwIfAborted();
    if (typeof dir !== "string" || !path.isAbsolute(dir))
      throw new InputError("Выбор папки отменён.");
    return await realpath(dir);
  } finally {
    selecting = false;
  }
}

async function atomic(target, produce) {
  const temp = target + "." + randomUUID() + ".tmp";
  try {
    await produce(temp);
    await rename(temp, target);
  } finally {
    await rm(temp, { force: true }).catch(() => {});
  }
}

export async function mirrorProject(
  { root, data, db },
  directory,
  row,
  render,
) {
  const base = await realpath(directory);
  if (path.relative(base, directory) !== "") throw Error("Folder changed");
  const dest = path.join(base, "Titan-" + row.id);
  await mkdir(dest, { recursive: true });
  if (
    (await lstat(dest)).isSymbolicLink() ||
    path.relative(await realpath(dest), dest) !== ""
  )
    throw Error("Folder moved");
  if (render) {
    await atomic(
      path.join(dest, "export-r" + render.revision + ".mp4"),
      (file) => copyFile(path.join(data, "renders", render.id + ".mp4"), file),
    );
    return;
  }
  // "format" on disk is the manifest version, not the canvas aspect ratio.
  const { format: aspectRatio, ...project } = JSON.parse(row.body);
  const urls = [
    ...new Set(
      [
        ...project.scenes.flatMap((s) => [s.image, s.video?.url]),
        project.audio?.url,
      ].filter(Boolean),
    ),
  ];
  const media = {};
  for (const url of urls) {
    const source = url.startsWith("/media/")
      ? path.join(root, "public", "media")
      : path.join(data, "uploads");
    const filename = path.basename(url);
    const target = path.join(dest, filename);
    const existing = await lstat(target).catch((err) => {
      if (err.code !== "ENOENT") throw err;
    });
    if (existing && !existing.isFile())
      throw Error("Invalid media destination");
    if (!existing)
      await atomic(target, (file) =>
        copyFile(path.join(source, filename), file),
      );
    media[url] = filename;
  }
  const credits = {};
  if (db)
    for (const url of urls) {
      const rowCredit = db
        .prepare("SELECT credit FROM assets WHERE url=? AND owner=?")
        .get(url, row.owner)?.credit;
      if (rowCredit) credits[url] = rowCredit;
    }
  const document = {
    credits,
    format: "titan/1",
    aspectRatio: aspectRatio ?? "9:16",
    id: row.id,
    revision: row.revision,
    updated: row.updated,
    templateId: row.template,
    ...project,
    media,
  };
  await atomic(path.join(dest, "project.json"), (file) =>
    writeFile(file, JSON.stringify(document, null, 2), "utf8"),
  );
}

export function registerFolders(app, { db, root, data, project }) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS folders(id TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES users(id),name TEXT NOT NULL,directory TEXT,UNIQUE(owner,name))",
  );
  if (
    !db
      .prepare("PRAGMA table_info(projects)")
      .all()
      .some((c) => c.name === "folder")
  )
    db.exec(
      "ALTER TABLE projects ADD COLUMN folder TEXT REFERENCES folders(id) ON DELETE SET NULL",
    );
  const find = db.prepare("SELECT * FROM folders WHERE id=? AND owner=?");
  const read = db.prepare("SELECT * FROM projects WHERE id=? AND owner=?");
  function check(owner, id) {
    if (id == null) return null;
    if (!find.get(z.string().uuid().parse(id), owner))
      throw new InputError("Папка недоступна.");
    return id;
  }
  const pending = new Map();
  async function sync(owner, id, render) {
    const previous = pending.get(id);
    const task = Promise.resolve(previous)
      .then(async () => {
        const row = read.get(id, owner);
        const dir = row?.folder && find.get(row.folder, owner)?.directory;
        if (dir) await mirrorProject({ root, data, db }, dir, row, render);
      })
      .catch(
        () =>
          "Проект сохранён в Титане, но копия на диске не обновилась. Проверьте доступ к папке.",
      );
    pending.set(id, task);
    const warning = await task;
    if (pending.get(id) === task) pending.delete(id);
    return warning;
  }
  async function saved(owner, id) {
    const row = read.get(id, owner);
    const warning = await sync(owner, id);
    if (!row) throw new InputError("Проект удалён.");
    return { ...project(row), warning };
  }
  app.get("/api/folders", (req, res) => {
    const rows = db
      .prepare(
        "SELECT id,name,directory FROM folders WHERE owner=? ORDER BY name",
      )
      .all(req.owner);
    res.json({
      desktop,
      folders: rows.map(({ directory, ...item }) => ({
        ...item,
        disk: !!directory,
      })),
    });
  });
  app.post("/api/folders", async (req, res) => {
    const { name, disk } = z
      .object({ name: folderName, disk: z.boolean().default(false) })
      .parse(req.body);
    let directory = null;
    if (disk) {
      const lifetime = requestScope(app, req, res);
      try {
        directory = await chooseDirectory(name, lifetime.signal);
        lifetime.signal.throwIfAborted();
        assertSession(db, req);
      } finally {
        lifetime.dispose();
      }
    }
    const id = randomUUID();
    const result = db
      .prepare(
        "INSERT OR IGNORE INTO folders(id,owner,name,directory) VALUES(?,?,?,?)",
      )
      .run(id, req.owner, name, directory);
    if (!result.changes) throw new InputError("Такая папка уже существует.");
    res.status(201).json({ id, name, disk });
  });
  app.delete("/api/folders/:id", (req, res) => {
    if (
      !db
        .prepare("DELETE FROM folders WHERE id=? AND owner=?")
        .run(req.params.id, req.owner).changes
    )
      return res.sendStatus(404);
    res.json({ ok: true });
  });
  app.put("/api/projects/:id/folder", async (req, res) => {
    const folder = check(
      req.owner,
      z.string().nullable().parse(req.body.folderId),
    );
    if (
      !db
        .prepare("UPDATE projects SET folder=? WHERE id=? AND owner=?")
        .run(folder, req.params.id, req.owner).changes
    )
      return res.sendStatus(404);
    res.json(await saved(req.owner, req.params.id));
  });
  return { check, sync, saved };
}
