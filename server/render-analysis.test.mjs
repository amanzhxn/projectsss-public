import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  inspectionPlan,
  findings,
  reviewPreview,
  verifyExport,
} from "./render-analysis.mjs";
import { mirrorProject } from "./folders.mjs";
import { withRenderSlot } from "./render.mjs";

const exec = promisify(execFile);
const signal = new AbortController().signal;
const shot = { duration: 1, text: "Тест", image: null, color: "#161618" };
const snapshot = { format: "1:1", scenes: [shot, shot] };

test("sampling covers every scene, aligns to frames and favours active captions", () => {
  const project = {
    scenes: [{ ...shot, duration: 1.22 }, shot],
    captions: [{ text: "слово", startMs: 590, endMs: 800 }],
  };
  const plan = inspectionPlan(project, "masterpiece");
  assert.equal(plan.width, 720);
  assert.equal(plan.height, 1280);
  assert.equal(plan.frameCount, 67);
  assert.deepEqual(
    plan.samples.map((s) => s.scene),
    [1, 1, 2, 2],
  );
  assert.deepEqual(
    plan.samples.map((s) => s.frame),
    [18, 27, 52, 59],
  );
  assert.equal(inspectionPlan({ ...project, format: "16:9" }).width, 1280);
  assert.equal(inspectionPlan({ ...project, format: "4:5" }).height, 900);
});

test("feedback distinguishes layout, audio and caption errors, preserving source", () => {
  const input = {
    ...snapshot,
    captions: [
      { text: "оченьмногосимволов", startMs: 1500, endMs: 1840 },
      { text: "два", startMs: 1740, endMs: 2600 },
    ],
    audio: { start: 5, duration: 2, volume: 1 },
  };
  const before = structuredClone(input);
  const plan = inspectionPlan(input);
  const warning = findings(
    input,
    { ...plan, audio: { status: "measured", peakDb: -0.01, rmsDb: -15 } },
    new Map([[plan.samples[1].frame, { titleOutside: true, collision: true }]]),
  );
  assert.deepEqual(warning.issues.map((e) => e.code).sort(), [
    "audio-outside",
    "caption-density",
    "caption-overflow",
    "caption-overlap",
    "loud-audio",
    "title-caption-collision",
    "title-overflow",
  ]);
  assert.ok(
    warning.issues
      .filter((i) => i.code.startsWith("title"))
      .every((i) => i.scene === 2),
  );
  assert.deepEqual(input, before);
});

test("queued previews abort immediately, without taking the next render slot", async () => {
  const gate = Promise.withResolvers();
  const controller = new AbortController();
  const trace = [];
  const first = withRenderSlot(signal, async () => {
    trace.push(1);
    await gate.promise;
  });
  const cancelled = withRenderSlot(controller.signal, () => trace.push(2));
  const third = withRenderSlot(signal, () => trace.push(3));
  controller.abort();
  await assert.rejects(cancelled, { name: "AbortError" });
  gate.resolve();
  await Promise.all([first, third]);
  assert.deepEqual(trace, [1, 3]);
  await assert.rejects(
    withRenderSlot(signal, () => {
      throw Error("render stopped");
    }),
    /render stopped/,
  );
  assert.equal(await withRenderSlot(signal, () => "next"), "next");
});

test(
  "real FFmpeg: inspect decoded MP4/JPEG, measure a trimmed mix, reject wrong format",
  { timeout: 45_000 },
  async (t) => {
    const data = await mkdtemp(path.join(tmpdir(), "titan-qa-"));
    t.after(() => rm(data, { force: true, recursive: true }));
    await mkdir(path.join(data, "uploads"));
    const file = path.join(data, "uploads", "feed.mp4");
    const ffmpeg = async (...args) =>
      (
        await exec(
          "ffmpeg",
          ["-nostdin", "-v", "error", "-filter_threads", "1", ...args],
          { encoding: "buffer", maxBuffer: 2 * 1024 * 1024 },
        )
      ).stdout;
    await ffmpeg(
      "-f",
      "lavfi",
      "-i",
      "testsrc2=s=720x720:r=30:d=2",
      "-f",
      "lavfi",
      "-i",
      "sine=f=440:r=48000:d=2",
      "-vf",
      "drawbox=c=black:t=fill:enable='lt(t,1)'",
      "-c:v",
      "libx264",
      "-threads",
      "2",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-ac",
      "2",
      file,
    );
    const report = await verifyExport({ snapshot, file, signal });
    assert.equal(report.metrics.durationMs, 2000);
    assert.equal(report.metrics.frameCount, 60);
    assert.equal(report.metrics.checkedFrames, 2);
    assert.equal(report.metrics.audio.status, "measured");
    assert.ok(
      report.metrics.audio.peakDb < -12 && report.metrics.audio.peakDb > -28,
    );
    assert.deepEqual(
      report.issues.map((i) => [i.scene, i.code]),
      [[1, "black-frame"]],
    );
    await assert.rejects(
      verifyExport({ snapshot: { ...snapshot, format: "4:5" }, file, signal }),
      /MP4/,
    );
    const preview = {
      ...snapshot,
      scenes: [
        shot,
        {
          ...shot,
          video: { url: "/files/uploads/feed.mp4", trim: 0.25, volume: 0.25 },
        },
      ],
    };
    const plan = inspectionPlan(preview);
    const frames = await Promise.all(
      plan.samples.map(({ frame }) =>
        ffmpeg(
          "-ss",
          String(frame / 30),
          "-threads",
          "1",
          "-i",
          file,
          "-frames:v",
          "1",
          "-vf",
          "scale=360:360",
          "-threads",
          "1",
          "-f",
          "mjpeg",
          "pipe:1",
        ),
      ),
    );
    const layouts = new Map(
      plan.samples.map((s) => [s.frame, { collision: false }]),
    );
    const result = await reviewPreview({
      snapshot: preview,
      plan,
      data,
      signal,
      frames,
      layouts,
    });
    assert.equal(result.metrics.audio.status, "measured");
    assert.ok(Math.abs(result.metrics.audio.durationMs - 2000) < 10);
    assert.ok(
      Math.abs(report.metrics.audio.peakDb - result.metrics.audio.peakDb - 12) <
        2,
    );
    assert.equal(result.metrics.layoutFrames, 2);
    assert.deepEqual(
      result.issues.map((i) => i.code),
      ["black-frame"],
    );
    const noAudio = await reviewPreview({
      snapshot,
      plan,
      data,
      signal,
      frames,
      layouts,
    });
    assert.equal(noAudio.metrics.audio.status, "absent");
    assert.ok(!noAudio.issues.some((i) => i.code.endsWith("-audio")));
  },
);

test("disk copy keeps manifest version separate from project aspect ratio", async (t) => {
  const data = await mkdtemp(path.join(tmpdir(), "titan-mirror-"));
  t.after(() => rm(data, { force: true, recursive: true }));
  await mirrorProject({ data, root: data }, data, {
    id: "local",
    body: JSON.stringify(snapshot),
  });
  const doc = JSON.parse(
    await readFile(path.join(data, "Titan-local", "project.json"), "utf8"),
  );
  assert.equal(doc.format, "titan/1");
  assert.equal(doc.aspectRatio, "1:1");
});
