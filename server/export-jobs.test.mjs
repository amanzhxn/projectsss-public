import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, mkdir, rm, readFile, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { registerExportJobs } from "./export-jobs.mjs";

test(
  "frozen exports deduplicate per owner/revision, cancel queued and active work, keep verified exports",
  { timeout: 10000 },
  async () => {
    const data = await mkdtemp(path.join(tmpdir(), "titan-export-jobs-"));
    const db = new DatabaseSync(":memory:");
    await Promise.all(
      ["work", "renders"].map((dir) => mkdir(path.join(data, dir))),
    );
    db.exec(
      "CREATE TABLE projects(id TEXT PRIMARY KEY, owner TEXT, revision INTEGER, body TEXT); CREATE TABLE jobs(id TEXT PRIMARY KEY,project TEXT,status TEXT,error TEXT,url TEXT,project_id TEXT,owner TEXT,revision INTEGER,review TEXT,progress REAL DEFAULT 0);",
    );
    const project = db.prepare("INSERT INTO projects VALUES(?,?,?,?)");
    for (const [id, owner] of [
      ["first", "alice"],
      ["second", "alice"],
      ["third", "alice"],
      ["example", "bob"],
    ])
      project.run(id, owner, 1, JSON.stringify({ id, text: "original" }));
    db.prepare(
      "INSERT INTO jobs(id,status,owner) VALUES('previous','running','alice')",
    ).run();
    const app = express();
    app.use(express.json(), (req, res, next) => {
      req.owner = req.get("x-test-owner");
      next();
    });
    const snapshots = new Map();
    const mirror = Promise.withResolvers();
    let mirrorStarted = false;
    registerExportJobs(app, {
      db,
      data,
      async renderSnapshot({ snapshot, signal, outputLocation, onProgress }) {
        const gate = Promise.withResolvers();
        snapshots.set(snapshot.id, { gate, data: snapshot, signal });
        onProgress(0.4);
        onProgress(0.3);
        onProgress(1);
        await Promise.race([
          gate.promise,
          delay(4500, undefined, { signal, ref: false }),
        ]);
        signal.throwIfAborted();
        await writeFile(outputLocation, "queue artifact");
        return { metrics: { source: "export" } };
      },
      async mirrorExport() {
        mirrorStarted = true;
        await mirror.promise;
        return "Копия недоступна.";
      },
    });
    const server = app.listen(0, "127.0.0.1");
    try {
      await once(server, "listening");
      const request = (route, method = "GET", body, owner = "alice") =>
        fetch("http://127.0.0.1:" + server.address().port + "/api" + route, {
          method,
          headers: {
            "Content-Type": "application/json",
            "x-test-owner": owner,
          },
          body: JSON.stringify(body),
        });
      const read = async (id, owner) =>
        (await request("/jobs/" + id, "GET", undefined, owner)).json();
      const enqueue = async (id, revision = 1, owner) =>
        request("/projects/" + id + "/render", "POST", { revision }, owner);
      async function wait(check) {
        for (let i = 0; i < 100; i++) {
          if (await check()) return;
          await delay(10);
        }
        assert.fail("Queue condition did not settle");
      }
      assert.equal((await read("previous")).status, "failed");
      const a = await (await enqueue("first")).json();
      assert.equal((await read(a.id)).progress, 0.99);
      assert.equal((await (await enqueue("first")).json()).id, a.id);
      const queued = await (await enqueue("second")).json();
      assert.equal(queued.status, "queued");
      assert.equal((await enqueue("third")).status, 429);
      assert.equal(
        (await request("/jobs/" + a.id, "DELETE", undefined, "bob")).status,
        404,
      );
      assert.equal((await enqueue("first", 1, "bob")).status, 404);
      const other = await (await enqueue("example", 1, "bob")).json();
      assert.equal(other.status, "queued");
      db.prepare(
        "UPDATE projects SET revision=2,body=? WHERE id='example'",
      ).run(JSON.stringify({ id: "example", text: "changed" }));
      assert.equal((await enqueue("example", 1, "bob")).status, 409);

      for (const id of [queued.id, a.id]) {
        assert.equal(
          (await (await request("/jobs/" + id, "DELETE")).json()).status,
          "cancelled",
        );
        assert.equal(
          (await (await request("/jobs/" + id, "DELETE")).json()).status,
          "cancelled",
        );
      }
      assert.equal(snapshots.get("first").signal.aborted, true);
      await wait(() => snapshots.has("example"));
      assert.equal(snapshots.has("second"), false);
      assert.equal(snapshots.get("example").data.text, "original");
      snapshots.get("example").gate.resolve();
      await wait(() => mirrorStarted);
      assert.equal(
        (await request("/jobs/" + other.id, "DELETE", undefined, "bob")).status,
        409,
      );
      mirror.resolve();
      await wait(async () => (await read(other.id, "bob")).status === "done");
      const output = await read(other.id, "bob");
      assert.equal(output.revision, 1);
      assert.equal(output.error, "Копия недоступна.");
      assert.equal(output.review.metrics.source, "export");
      assert.equal(
        await readFile(path.join(data, "renders", other.id + ".mp4"), "utf8"),
        "queue artifact",
      );
      await assert.rejects(
        readFile(path.join(data, "renders", a.id + ".mp4")),
        { code: "ENOENT" },
      );
    } finally {
      for (const { gate } of snapshots.values()) gate.resolve();
      mirror.resolve();
      server.close();
      server.closeAllConnections();
      await once(server, "close");
      db.close();
      await rm(data, { recursive: true, force: true });
    }
  },
);
