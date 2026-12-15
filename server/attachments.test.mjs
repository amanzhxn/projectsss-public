import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtemp,
  mkdir,
  rm,
  readFile,
  symlink,
  copyFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  analyzeAttachments,
  mediaForScene,
  ownedAttachments,
  attachmentInput,
} from "./attachments.mjs";
import { mirrorProject } from "./folders.mjs";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";

test("Video sheets identify cuts, reject references and other accounts, and mirror only used media", async () => {
  const data = await mkdtemp(path.join(tmpdir(), "titan-files-"));
  const db = new DatabaseSync(":memory:");
  try {
    const id = randomUUID(),
      url = "/files/uploads/" + id + ".mp4";
    const file = path.join(data, "uploads", id + ".mp4");
    for (const dir of ["uploads", "renders", "projects"])
      await mkdir(path.join(data, dir));
    execFileSync("ffmpeg", [
      "-nostdin",
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=black:size=108x192:duration=1:rate=30",
      "-f",
      "lavfi",
      "-i",
      "color=white:size=108x192:duration=2:rate=30",
      "-filter_complex",
      "[0:v][1:v]concat=n=2:v=1:a=0",
      "-c:v",
      "libx264",
      file,
    ]);
    db.exec(
      "CREATE TABLE assets(id TEXT,owner TEXT,name TEXT,kind TEXT,url TEXT,duration REAL)",
    );
    db.prepare(
      "INSERT INTO assets VALUES (?,'first','sample','video',?,3)",
    ).run(id, url);
    const items = attachmentInput.parse([{ id }]);
    assert.throws(() => attachmentInput.parse([{ id }, { id }]));
    assert.throws(() => ownedAttachments(db, "second", items));
    const assets = ownedAttachments(db, "first", items);
    const report = [];
    const { images, descriptions } = await analyzeAttachments(
      data,
      assets,
      new AbortController().signal,
      (s) => report.push(s),
    );
    assert.equal(report.length, 2);
    assert.equal(images[0][0], 255);
    assert.equal(descriptions[0].seconds.length, 12);
    assert.deepEqual(descriptions[0].cutSeconds, [1]);
    const clip = mediaForScene({ source: 1, trim: 0.5 }, assets, 2);
    assert.equal(clip.video.trim, 0.5);
    assert.throws(() => mediaForScene({ source: 1, trim: 2 }, assets, 2));
    assert.throws(() =>
      mediaForScene({ source: 1 }, [{ ...assets[0], reference: true }], 2),
    );
    assert.throws(() => mediaForScene({ source: 1 }, assets, 4));
    const root = process.cwd(),
      dir = path.join(data, "projects");
    const project = {
      id: randomUUID(),
      body: JSON.stringify({
        name: "Тест",
        scenes: [clip, { image: "/media/moon.jpg" }],
      }),
      revision: 3,
    };
    await mirrorProject({ root, data }, dir, project);
    const dest = path.join(dir, "Titan-" + project.id);
    await copyFile(file, path.join(data, "renders", "test.mp4"));
    await mirrorProject({ root, data }, dir, project, {
      id: "test",
      revision: 3,
    });
    const doc = JSON.parse(
      await readFile(path.join(dest, "project.json"), "utf8"),
    );
    assert.equal(doc.revision, 3);
    assert.equal(doc.media[url], id + ".mp4");
    assert.deepEqual(
      await readFile(path.join(dest, doc.media[url])),
      await readFile(file),
    );
    assert.deepEqual(
      await readFile(path.join(dest, "export-r3.mp4")),
      await readFile(file),
    );
    assert.deepEqual(
      await readFile(path.join(dest, "moon.jpg")),
      await readFile("public/media/moon.jpg"),
    );
    if (process.platform !== "win32") {
      await symlink(dest, path.join(dir, "Titan-link"));
      await assert.rejects(
        mirrorProject({ root, data }, dir, { ...project, id: "link" }),
      );
    }
  } finally {
    db.close();
    await rm(data, { recursive: true, force: true });
  }
});
