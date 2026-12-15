import { randomUUID } from "node:crypto";
import { rename, rm } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { InputError } from "./media.mjs";

const MAX_QUEUE = 5;
const MAX_OWNER_QUEUE = 2;
const pendingStatus = "status IN ('queued','running')";
const publicColumns = "id,status,error,url,progress,revision,review";

function serialize(job) {
  if (!job?.review) return job;
  try {
    return { ...job, review: JSON.parse(job.review) };
  } catch {
    return { ...job, review: null };
  }
}

// One worker per DB/server process. Render a frozen revision; a browser tab
// closing does not cancel work. The owner must explicitly cancel their job.
export function registerExportJobs(
  app,
  { db, data, renderSnapshot, mirrorExport },
) {
  db.prepare(
    "UPDATE jobs SET status='failed',error='Сервер был перезапущен. Запустите экспорт повторно.' WHERE " +
      pendingStatus,
  ).run();
  db.exec(
    "CREATE INDEX IF NOT EXISTS jobs_owner_project ON jobs(owner,project_id)",
  );
  const project = db.prepare(
    "SELECT id,revision,body FROM projects WHERE id=? AND owner=?",
  );
  const start = db.prepare(
    "UPDATE jobs SET status='running' WHERE id=? AND status='queued'",
  );
  const progress = db.prepare(
    "UPDATE jobs SET progress=? WHERE id=? AND status='running'",
  );
  const finish = db.prepare(
    "UPDATE jobs SET status='done',url=?,progress=1,error=?,review=? WHERE id=? AND status='running'",
  );
  const fail = db.prepare(
    "UPDATE jobs SET status='failed',error=? WHERE id=? AND status='running'",
  );
  const next = db.prepare(
    "SELECT * FROM jobs WHERE status='queued' ORDER BY rowid LIMIT 1",
  );
  const lookup = db.prepare(
    "SELECT " + publicColumns + " FROM jobs WHERE id=? AND owner=?",
  );
  const latest = db.prepare(
    "SELECT " +
      publicColumns +
      " FROM jobs WHERE project_id=? AND owner=? ORDER BY rowid DESC LIMIT 1",
  );
  const matching = db.prepare(
    "SELECT " +
      publicColumns +
      " FROM jobs WHERE owner=? AND project_id=? AND revision=? AND " +
      pendingStatus +
      " ORDER BY rowid DESC LIMIT 1",
  );
  const total = db.prepare(
    "SELECT count(*) AS n FROM jobs WHERE " + pendingStatus,
  );
  const owned = db.prepare(
    "SELECT count(*) AS n FROM jobs WHERE owner=? AND " + pendingStatus,
  );
  const insert = db.prepare(
    "INSERT INTO jobs (id,project,status,error,url,project_id,owner,revision) VALUES (?,?,'queued',NULL,NULL,?,?,?)",
  );
  const cancel = db.prepare(
    "UPDATE jobs SET status='cancelled',error='Экспорт отменён.' WHERE id=? AND owner=? AND " +
      pendingStatus,
  );
  let active;
  const runNext = () => {
    void run().catch((error) =>
      console.error("Export queue:", error.name, error.code),
    );
  };
  async function run() {
    if (active) return;
    const job = next.get();
    if (!job || !start.run(job.id).changes) return;
    const controller = new AbortController();
    active = { id: job.id, controller };
    const filename = job.id + ".mp4";
    const outputLocation = path.join(data, "work", filename);
    const target = path.join(data, "renders", filename);
    let published = false;
    let committed = false;
    try {
      let value = 0;
      const review = await renderSnapshot({
        snapshot: JSON.parse(job.project),
        owner: job.owner,
        outputLocation,
        signal: controller.signal,
        onProgress(current) {
          if (!Number.isFinite(current) || controller.signal.aborted) return;
          const next = Math.min(0.99, current);
          if (next > value) {
            progress.run(next, job.id);
            value = next;
          }
        },
      });
      controller.signal.throwIfAborted();
      // Publication is the commit point. Never accept a cancellation that
      // would hide a finished MP4 while it is being moved to its final name.
      active.controller = null;
      await rename(outputLocation, target);
      published = true;
      let warning;
      try {
        warning = await mirrorExport(job.owner, job.project_id, job);
      } catch {
        warning = "MP4 готов, но копия в выбранной папке не обновилась.";
      }
      if (
        !finish.run(
          "/files/renders/" + filename,
          warning ?? null,
          JSON.stringify(review ?? null),
          job.id,
        ).changes
      )
        throw new Error("Export publication was not recorded.");
      committed = true;
    } catch (error) {
      if (!controller.signal.aborted) {
        console.error("Render failed:", error.name, error.code);
        fail.run(
          error instanceof InputError
            ? error.message
            : "Не удалось создать MP4. Проверьте исходные файлы и сервер рендера.",
          job.id,
        );
      }
    } finally {
      const clean = [rm(outputLocation, { force: true })];
      if (published && !committed) clean.push(rm(target, { force: true }));
      await Promise.allSettled(clean);
      active = null;
      runNext();
    }
  }

  app.post("/api/projects/:id/render", (req, res) => {
    const row = project.get(req.params.id, req.owner);
    if (!row) return res.sendStatus(404);
    const revision = z
      .number()
      .int()
      .positive()
      .optional()
      .parse(req.body?.revision);
    if (revision !== undefined && revision !== row.revision)
      return res
        .status(409)
        .json({
          error: "Проект изменён в другой вкладке. Откройте его заново.",
        });
    const pending = matching.get(req.owner, row.id, row.revision);
    if (pending) return res.status(202).json(serialize(pending));
    if (owned.get(req.owner).n >= MAX_OWNER_QUEUE)
      return res
        .status(429)
        .json({
          error: "Два экспорта уже в очереди. Дождитесь одного из них.",
        });
    if (total.get().n >= MAX_QUEUE)
      return res
        .status(429)
        .json({ error: "Очередь заполнена. Дождитесь завершения экспорта." });
    const id = randomUUID();
    insert.run(id, row.body, row.id, req.owner, row.revision);
    res.status(202).json({ id, status: "queued", revision: row.revision });
    runNext();
  });
  app.get("/api/projects/:id/render", (req, res) => {
    res.json(serialize(latest.get(req.params.id, req.owner)) ?? null);
  });
  app.get("/api/jobs/:id", (req, res) => {
    const row = lookup.get(req.params.id, req.owner);
    if (!row) return res.sendStatus(404);
    res.json(serialize(row));
  });
  app.delete("/api/jobs/:id", (req, res) => {
    const row = lookup.get(req.params.id, req.owner);
    if (!row) return res.sendStatus(404);
    if (row.status === "cancelled") return res.json(serialize(row));
    if (
      row.status !== "queued" &&
      !(row.status === "running" && active?.id === row.id && active.controller)
    )
      return res
        .status(409)
        .json({ error: "Экспорт уже завершён или сохраняется." });
    cancel.run(row.id, req.owner);
    if (active?.id === row.id) active.controller.abort();
    res.json(serialize(lookup.get(row.id, req.owner)));
  });
}
