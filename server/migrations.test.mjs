import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

test(
  "pre-account records stay isolated, then move only to the explicitly selected legacy owner",
  {
    timeout: 12000,
  },
  async () => {
    const data = await mkdtemp(path.join(tmpdir(), "titan-legacy-"));
    const file = path.join(data, "titan.sqlite");
    const old = new DatabaseSync(file);
    const id = randomUUID(),
      asset = randomUUID();
    const original = {
      name: "Существующий монтаж",
      scenes: [
        { text: "Мой кадр", color: "#336699", image: null, duration: 3 },
      ],
    };
    old.exec(
      "CREATE TABLE projects(id TEXT PRIMARY KEY,name TEXT NOT NULL,body TEXT NOT NULL,revision INTEGER NOT NULL,updated TEXT NOT NULL); CREATE TABLE favorites(id TEXT PRIMARY KEY); CREATE TABLE assets(id TEXT PRIMARY KEY,name TEXT NOT NULL,url TEXT NOT NULL); CREATE TABLE jobs(id TEXT PRIMARY KEY,project TEXT NOT NULL,status TEXT NOT NULL,error TEXT,url TEXT);",
    );
    old
      .prepare("INSERT INTO projects VALUES(?,?,?,?,?)")
      .run(id, original.name, JSON.stringify(original), 4, "2026-12-01");
    old
      .prepare("INSERT INTO assets VALUES(?,?,?)")
      .run(asset, "Личный исходник", "/files/uploads/" + asset + ".jpg");
    old
      .prepare("INSERT INTO jobs VALUES(?,?,'queued',NULL,NULL)")
      .run(randomUUID(), JSON.stringify(original));
    old.prepare("INSERT INTO favorites VALUES('orbit')").run();
    old.close();
    let server, base;
    async function start(owner) {
      server = spawn(process.execPath, ["server/index.mjs"], {
        env: {
          ...process.env,
          TITAN_DATA_DIR: data,
          TITAN_LEGACY_OWNER: owner,
          TITAN_HOST: "127.0.0.1",
          PORT: "0",
          TITAN_TEST: "1",
        },
        stdio: ["ignore", "pipe", "inherit"],
      });
      const [line] = await once(server.stdout, "data", {
        signal: AbortSignal.timeout(5000),
      });
      base =
        "http://127.0.0.1:" + line.toString().match(/порт (\d+)/)[1] + "/api";
    }
    async function stop() {
      if (!server || server.exitCode !== null || server.signalCode !== null)
        return;
      const exited = once(server, "exit");
      server.kill();
      await exited;
    }
    async function person(login, action = "register") {
      const res = await fetch(base + "/" + action, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ login, password: "disposable-test-only" }),
      });
      assert.equal(res.status, 200);
      const cookie = res.headers.get("set-cookie").split(";")[0];
      return async (route) =>
        (await fetch(base + route, { headers: { cookie } })).json();
    }
    try {
      await start("");
      const candidate = await person("first-owner");
      const other = await person("second-owner");
      for (const get of [candidate, other]) {
        assert.deepEqual(await get("/projects"), []);
        assert.deepEqual(await get("/assets"), []);
      }
      await stop();
      await start("FIRST-OWNER");
      const owner = await person("first-owner", "login");
      const stranger = await person("second-owner", "login");
      const [restored] = await owner("/projects");
      assert.equal(restored.id, id);
      assert.equal(restored.revision, 4);
      assert.deepEqual(restored.scenes, original.scenes);
      assert.deepEqual(await owner("/favorites"), ["orbit"]);
      assert.equal((await owner("/assets"))[0].id, asset);
      assert.deepEqual(await stranger("/projects"), []);
      assert.deepEqual(await stranger("/assets"), []);
      const migrated = new DatabaseSync(file, { readOnly: true });
      try {
        const job = migrated.prepare("SELECT status,owner FROM jobs").get();
        assert.equal(job.status, "failed");
        assert.ok(job.owner);
      } finally {
        migrated.close();
      }
    } finally {
      await stop();
      await rm(data, { recursive: true, force: true });
    }
  },
);
