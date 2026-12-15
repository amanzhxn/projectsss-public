import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
let base;
let cookie = "";
async function request(route, method = "GET", body) {
  return fetch(base + "/api" + route, {
    method,
    headers:
      body instanceof FormData
        ? { cookie }
        : { cookie, connection: "close", "Content-Type": "application/json" },
    body:
      body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
  });
}
async function start(data) {
  const server = spawn(process.execPath, ["server/index.mjs"], {
    env: {
      ...process.env,
      PORT: "0",
      TITAN_DATA_DIR: data,
      TITAN_TEST: "1",
    },
    stdio: "pipe",
  });
  let output = "";
  base = null;
  server.stdout.on("data", (chunk) => {
    const port = chunk.toString().match(/порт (\d+)/)?.[1];
    if (port) base = "http://127.0.0.1:" + port;
  });
  server.stderr.on("data", (x) => (output += x));
  for (let i = 0; i < 100; i++) {
    try {
      if (base && (await request("/health")).ok) return server;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  server.kill();
  throw new Error(output || "Server startup timeout");
}
async function stop(server) {
  await new Promise((resolve) => {
    if (server.exitCode !== null || server.signalCode) return resolve();
    server.once("exit", resolve);
    server.kill("SIGTERM");
  });
}
test(
  "local workflow persists edits, validates uploads, prevents stale saves and renders a real MP4",
  { timeout: 90000 },
  async () => {
    const data = mkdtempSync(path.join(os.tmpdir(), "titan-test-"));
    let server = await start(data);
    try {
      const health = await (await request("/health")).json();
      assert.equal(health.ffmpeg, true);
      assert.equal((await request("/projects")).status, 401);
      const reg = await request("/register", "POST", {
        login: "первый",
        password: "test-password",
      });
      cookie = reg.headers.get("set-cookie").split(";")[0];
      const templates = await (await request("/templates")).json();
      assert.ok(templates.length > 6);
      for (const id of [
        "orbit", "type", "moon", "signal", "titan", "minimal", "workshop",
      ]) {
        assert.ok(
          templates.some((template) => template.id === id),
          "Missing template: " + id,
        );
      }
      const folder = await (
        await request("/folders", "POST", { name: "Съёмки" })
      ).json();
      assert.equal(folder.disk, false);
      assert.equal(
        (await request("/folders", "POST", { name: "Каталог", disk: true }))
          .status,
        400,
      );
      const created = await request("/projects", "POST", {
        templateId: "orbit",
        folderId: folder.id,
      });
      assert.equal(created.status, 201);
      let project = await created.json();
      assert.equal(project.templateId, "orbit");
      assert.equal(project.folderId, folder.id);
      const form = new FormData();
      form.append(
        "file",
        new Blob([readFileSync("public/media/moon.jpg")], {
          type: "image/jpeg",
        }),
        "moon.jpg",
      );
      const upload = await request("/assets", "POST", form);
      assert.equal(upload.status, 201);
      const asset = await upload.json();
      const bad = new FormData();
      bad.append(
        "file",
        new Blob(["<script>bad()</script>"], { type: "image/jpeg" }),
        "fake.jpg",
      );
      assert.equal((await request("/assets", "POST", bad)).ok, false);
      const audioSource = path.join(data, "sound.wav");
      const tone = spawnSync("ffmpeg", [
        "-nostdin",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440",
        "-t",
        "3",
        audioSource,
      ]);
      assert.equal(tone.status, 0, tone.stderr?.toString());
      const music = new FormData();
      music.append(
        "file",
        new Blob([readFileSync(audioSource)], { type: "audio/wav" }),
        "sound.wav",
      );
      const importedMusic = await request("/assets", "POST", music);
      assert.equal(importedMusic.status, 201);
      const audioAsset = await importedMusic.json();
      assert.equal(audioAsset.kind, "audio");
      project.audio = {
        url: audioAsset.url,
        trim: 0.5,
        start: 0,
        duration: 2,
        volume: 0.5,
      };
      project.name = "Проверка Титана";
      project.scenes = [
        {
          style: "diagram",
          text: "ПЕРВЫЙ КАДР",
          color: "#d5f28a",
          image: null,
          duration: 1,
        },
        {
          text: "ИССЛЕДУЙ НОВЫЕ МИРЫ И СОЗДАВАЙ СОБСТВЕННЫЕ ИСТОРИИ",
          color: "#222222",
          image: asset.url,
          duration: 1,
        },
      ];
      const saved = await request("/projects/" + project.id, "PUT", project);
      assert.equal(saved.status, 200);
      const current = await saved.json();
      assert.equal(
        (await request("/projects/" + project.id, "PUT", project)).status,
        409,
      );
      assert.equal(
        (
          await request("/projects/" + project.id, "PUT", {
            ...current,
            scenes: [
              {
                ...current.scenes[0],
                image: "/files/uploads/../../etc/passwd",
              },
            ],
          })
        ).status,
        400,
      );
      await request("/favorites/orbit", "PUT");
      await request("/favorites/orbit", "PUT");
      assert.deepEqual(await (await request("/favorites")).json(), ["orbit"]);
      let job = await (
        await request("/projects/" + project.id + "/render", "POST")
      ).json();
      for (
        let i = 0;
        i < 240 && ["queued", "running"].includes(job.status);
        i++
      ) {
        await new Promise((r) => setTimeout(r, 250));
        job = await (await request("/jobs/" + job.id)).json();
      }
      assert.equal(job.status, "done", job.error);
      assert.equal(job.review.metrics.source, "export");
      assert.equal(job.review.metrics.checkedFrames, 2);
      assert.equal(job.review.metrics.frameCount, 60);
      assert.equal(job.review.metrics.audio.status, "measured");
      assert.equal((await request("/jobs/" + job.id, "DELETE")).status, 409);
      assert.equal(job.revision, current.revision);
      const output = await fetch(base + job.url, { headers: { cookie } });
      assert.equal(output.status, 200);
      const file = path.join(data, "check.mp4");
      writeFileSync(file, Buffer.from(await output.arrayBuffer()));
      const probe = spawnSync(
        "ffprobe",
        [
          "-v",
          "error",
          "-show_entries",
          "stream=width,height,codec_name:format=duration",
          "-of",
          "json",
          file,
        ],
        { encoding: "utf8" },
      );
      assert.equal(probe.status, 0);
      const meta = JSON.parse(probe.stdout);
      assert.equal(meta.streams[0].codec_name, "h264");
      assert.equal(meta.streams[0].width, 720);
      assert.equal(meta.streams[0].height, 1280);
      assert.ok(meta.streams.some((stream) => stream.codec_name === "aac"));
      assert.ok(Math.abs(Number(meta.format.duration) - 2) < 0.1);
      const first = cookie;
      const skill = await request("/skills", "POST", {
        name: "Первый",
        description: "Текст",
        instruction: "Сделай короче. ".repeat(600),
        example: job.url,
      });
      assert.equal(skill.status, 201);
      const { id } = await skill.json();
      cookie = "";
      const second = await request("/register", "POST", {
        login: "второй",
        password: "test-password",
      });
      cookie = second.headers.get("set-cookie").split(";")[0];
      assert.deepEqual(await (await request("/projects")).json(), []);
      assert.deepEqual(await (await request("/favorites")).json(), []);
      assert.deepEqual(await (await request("/assets")).json(), []);
      for (const route of ["/jobs/" + job.id, "/projects/" + project.id])
        assert.equal((await request(route)).status, 404);
      for (const url of [job.url, asset.url])
        assert.equal(
          (await fetch(base + url, { headers: { cookie } })).status,
          404,
        );
      assert.equal((await request("/skills/" + id + "/example")).status, 200);
      assert.equal((await request("/skills/" + id, "DELETE")).status, 404);
      for (let i = 0; i < 2; i++)
        assert.equal(
          (await request("/skills/" + id + "/like", "PUT")).status,
          200,
        );
      const list = await (await request("/skills")).json();
      assert.equal(list.skills.find((s) => s.id === id).likes, 1);
      assert.equal(list.examples.length, 0);
      assert.ok(
        list.skills
          .filter((s) => s.builtin)
          .every((s) => s.size > 7000 && !s.instruction),
      );
      assert.ok(
        (await (await request("/skills/" + id + "/instruction")).json())
          .instruction.length > 8000,
      );
      assert.equal(
        (
          await request("/transcribe", "POST", {
            project: current,
            source: "audio",
            language: "auto",
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await request("/hyperframes", "POST", {
            text: "Заголовок",
            preset: "unknown",
            duration: 2,
          })
        ).status,
        400,
      );
      assert.deepEqual((await (await request("/folders")).json()).folders, []);
      assert.equal(
        (await request("/folders/" + folder.id, "DELETE")).status,
        404,
      );
      assert.equal(
        (await request("/projects", "POST", { folderId: folder.id })).status,
        400,
      );
      const own = await (await request("/projects", "POST", {})).json();
      assert.equal(
        (
          await request("/projects/" + own.id, "PUT", {
            ...own,
            scenes: current.scenes,
          })
        ).status,
        400,
      );
      cookie = first;
      assert.equal((await request("/skills/" + id, "DELETE")).status, 200);
      assert.equal((await request("/skills/" + id + "/example")).status, 404);
      await stop(server);
      server = await start(data);
      const restored = await (await request("/projects/" + project.id)).json();
      assert.equal(restored.name, "Проверка Титана");
      assert.equal(restored.folderId, folder.id);
      assert.equal(
        (await request("/folders/" + folder.id, "DELETE")).status,
        200,
      );
      assert.equal(
        (await (await request("/projects/" + project.id)).json()).folderId,
        null,
      );
      assert.deepEqual(restored.scenes, current.scenes);
      assert.deepEqual(restored.audio, current.audio);
      assert.deepEqual(await (await request("/favorites")).json(), ["orbit"]);
      assert.equal(
        (await request("/projects/" + project.id, "DELETE")).status,
        200,
      );
      assert.equal((await request("/projects/" + project.id)).status, 404);
    } finally {
      await stop(server);
      rmSync(data, { recursive: true, force: true });
    }
  },
);
