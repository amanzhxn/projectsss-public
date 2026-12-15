// Independent test of the actual Player + local QA tools. It deliberately does
// not exercise the normal @remotion/renderer exporter (see workflow.test.mjs).
// Run from the repository root: node scripts/render-qa-check.mjs
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { chromium } from "@playwright/test";
import { build } from "vite";
import react from "@vitejs/plugin-react";
import {
  inspectionPlan,
  reviewPreview,
  verifyExport,
} from "../server/render-analysis.mjs";

const exec = promisify(execFile);
const snapshot = {
  format: "4:5",
  scenes: [
    {
      duration: 1,
      color: "#0c1421",
      text: "ЗА ПРЕДЕЛАМИ",
      transition: "cut",
      style: "cinematic",
      motion: "rise",
      image: "/media/moon.jpg",
    },
    {
      duration: 1,
      color: "#101216",
      text: "СЛЕДУЮЩИЙ ШАГ",
      transition: "cut",
      style: "kinetic",
      motion: "words",
      image: null,
    },
  ],
  captions: [
    {
      text: "Смотри шире",
      startMs: 300,
      endMs: 960,
      timestampMs: null,
      confidence: null,
    },
    {
      text: "Вперёд",
      startMs: 1240,
      endMs: 1880,
      timestampMs: null,
      confidence: null,
    },
  ],
  captionStyle: "highlight",
};
const plan = inspectionPlan(snapshot, "masterpiece");
const entry = "virtual:render-qa.jsx";
const bundle = await build({
  configFile: false,
  publicDir: false,
  logLevel: "error",
  plugins: [
    react(),
    {
      name: "titan-qa",
      resolveId: (id) => (id === entry ? "\0" + entry : null),
      load(id) {
        if (id !== "\0" + entry) return null;
        return [
          'import { createElement,createRef } from "react";',
          'import { createRoot } from "react-dom/client";',
          'import { Player } from "@remotion/player";',
          'import { TitanVideo } from "/src/video/Video.tsx";',
          'import { dimensionsFor,durationOf } from "/src/video/model.ts";',
          "const snapshot = " + JSON.stringify(snapshot) + ";",
          "const size = dimensionsFor(snapshot.format), ref = createRef();",
          'createRoot(document.getElementById("root")).render(createElement(Player, {ref,component:TitanVideo,compositionWidth:size.width,compositionHeight:size.height,fps:30,durationInFrames:durationOf(snapshot.scenes),inputProps:{...snapshot,diagnostics:true},style:size}));',
          "window.seek = frame => ref.current.seekTo(frame);",
        ].join("\n");
      },
    },
  ],
  build: {
    write: false,
    rolldownOptions: {
      input: entry,
      output: { format: "iife", codeSplitting: false },
    },
  },
});
const source = bundle.output.find((chunk) => chunk.isEntry).code;
const files = new Map([
  [
    "/",
    [
      "text/html; charset=utf-8",
      '<!doctype html><style>html,body{padding:0;margin:0}</style><div id="root"></div><script src="/test.js"></script>',
    ],
  ],
  ["/test.js", ["text/javascript", source]],
  ["/Manrope.ttf", ["font/ttf", await readFile("public/Manrope.ttf")]],
  ["/media/moon.jpg", ["image/jpeg", await readFile("public/media/moon.jpg")]],
]);
const server = createServer((req, res) => {
  const pair = files.get(req.url);
  if (!pair) return res.writeHead(404).end();
  res.setHeader("Content-Type", pair[0]);
  res.end(pair[1]);
});
const dir = await mkdtemp(path.join(tmpdir(), "titan-player-qa-"));
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  browser = await chromium.launch({
    executablePath: process.env.TITAN_RENDER_BROWSER,
    headless: true,
  });
  const page = await browser.newPage({
    viewport: { width: plan.width, height: plan.height },
  });
  const errors = [],
    layouts = new Map(),
    frames = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const prefix = "titan-layout:";
  for (let frame = 0; frame < plan.frameCount; frame++) {
    const logged = page.waitForEvent("console", {
      timeout: 10_000,
      predicate: (msg) =>
        msg.text().startsWith(prefix) &&
        JSON.parse(msg.text().slice(prefix.length)).frame === frame,
    });
    const [event] = await Promise.all([
      logged,
      frame
        ? page.evaluate((f) => window.seek(f), frame)
        : page.goto("http://127.0.0.1:" + server.address().port),
    ]);
    layouts.set(frame, JSON.parse(event.text().slice(prefix.length)));
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map((image) => image.decode()));
    });
    const data = await page.screenshot({
      type: "jpeg",
      quality: 92,
      path: path.join(dir, "frame" + String(frame).padStart(2, "0") + ".jpg"),
    });
    if (plan.samples.some((s) => s.frame === frame)) frames.push(data);
  }
  assert.deepEqual(errors, []);
  const signal = AbortSignal.timeout(45_000);
  const preview = await reviewPreview({
    snapshot,
    plan,
    data: dir,
    frames,
    layouts,
    signal,
  });
  assert.equal(preview.metrics.checkedFrames, 4);
  assert.equal(preview.metrics.layoutFrames, 4);
  assert.deepEqual(preview.warnings, []);
  const file = path.join(dir, "check.mp4");
  // Add a deterministic test tone to exercise the final AAC analysis separately.
  await exec(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-threads",
      "2",
      "-framerate",
      "30",
      "-i",
      path.join(dir, "frame%02d.jpg"),
      "-f",
      "lavfi",
      "-i",
      "sine=f=440:d=2:r=48000",
      "-c:v",
      "libx264",
      "-threads",
      "2",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      file,
    ],
    { signal },
  );
  const result = await verifyExport({ snapshot, file, signal });
  assert.equal(result.metrics.audio.status, "measured");
  assert.equal(result.metrics.frameCount, 60);
  assert.deepEqual(result.warnings, []);
  console.log(
    "Player → 60 frames, 4 preview samples → FFmpeg H.264/AAC → verified 720×900, 30 fps, 2 s.",
  );
} finally {
  await browser?.close();
  server.close();
  await rm(dir, { recursive: true, force: true });
}
