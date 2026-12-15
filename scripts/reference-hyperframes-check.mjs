// TITAN_RENDER_BROWSER=/path/to/chromium node scripts/reference-hyperframes-check.mjs [/fresh/output/folder]
// The real installed HyperFrames CLI renders local synthetic, video-only MP4s.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { referenceMotionHtml, renderReferenceGraphic } from "../server/reference-motion.mjs";
import { motionHtml } from "../server/motion-design.mjs";

const exec = promisify(execFile);
const root = fileURLToPath(new URL("../", import.meta.url));
const work = await mkdtemp(path.join(os.tmpdir(), "titan-hyperframes-check-"));
const out = process.argv[2] && path.resolve(process.argv[2]);
const probe = async (file) => JSON.parse((await exec("ffprobe", [
  "-v", "error", "-show_streams", "-show_format", "-of", "json", file,
])).stdout);
const frameHash = async (file, time) => createHash("sha256").update(
  (await exec("ffmpeg", [
    "-v", "error", "-ss", String(time), "-i", file, "-frames:v", "1",
    "-vf", "scale=96:54:flags=area,format=gray", "-threads", "1", "-f", "rawvideo", "pipe:1",
  ], { encoding: "buffer" })).stdout,
).digest("hex");

try {
  const hostile = "<img src=x onerror=x>";
  const standalone = motionHtml({
    kind: "terminal-typing",
    labels: ["ЧИСТЫЙ МОНТАЖ", hostile, "Собрать", "Экспорт"],
    accent: "#9e4930",
  }, 3);
  // Typed user labels are escaped one grapheme at a time into plain spans.
  assert.ok(standalone.includes('<span class="glyph">&lt;</span>'));
  assert.ok(!standalone.includes(hostile));
  assert.ok(referenceMotionHtml("edit-timeline", [], "#5ca787", 3, true).includes('data-width="960"'));
  if (out) await mkdir(out, { recursive: true });

  for (const [kind, palette, items] of [
    ["terminal", "cream", ["собрать кадр 01", "Подготовить", "Проверить", "Экспорт"]],
    ["timeline", "ink", ["Сцена · сетка", "Титр · вход", "Подложка · hold"]],
  ]) {
    const dir = path.join(work, kind);
    await mkdir(dir);
    const result = await renderReferenceGraphic(root, dir, {
      panel: { kind, label: "Титан", items, value: null }, palette, duration: 3,
    }, AbortSignal.timeout(150000));
    const info = await probe(result);
    const v = info.streams.find((stream) => stream.codec_type === "video");
    assert.ok(v, kind);
    assert.equal(v.codec_name, "h264", kind);
    assert.equal(v.width, 960, kind);
    assert.equal(v.height, 540, kind);
    assert.equal(v.avg_frame_rate, "30/1", kind);
    assert.equal(Number(v.nb_frames), 90, kind);
    assert.equal(Number(info.format.duration), 3, kind);
    assert.ok(!info.streams.some((stream) => stream.codec_type === "audio"), kind);
    const hashes = new Set(await Promise.all(
      [0.18, 0.82, 1.45, 2.88].map((time) => frameHash(result, time)),
    ));
    assert.ok(hashes.size >= 3, kind + " must actually change");
    if (out) await copyFile(result, path.join(out, "hyperframes-" + kind + ".mp4"), 1);
    console.log("HyperFrames " + kind + " · 960×540 · 30 fps · 90 frames · " + hashes.size + " distinct samples");
  }
} finally {
  await rm(work, { recursive: true, force: true });
}
