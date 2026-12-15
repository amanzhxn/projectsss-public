// TITAN_RENDER_BROWSER=/path/to/chromium node scripts/reference-treatment-check.mjs [/fresh/output/folder]
// Production Player + deterministic seeks. An optional synthetic proof is
// captured from the actual composition and encoded as H.264, with no refs.
import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { once } from "node:events";
import { copyFile, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { chromium } from "@playwright/test";
import { build } from "vite";
import react from "@vitejs/plugin-react";
import formats from "../src/video/formats.json" with { type: "json" };
import { amountForCue, cueFrameRange, panelClocks } from "../src/video/treatment.ts";

const exec = promisify(execFile);
const dir = process.argv[2] && path.resolve(process.argv[2]);
const cue = { start: 0.2, duration: 0.4 };
const range = cueFrameRange(cue, 13, 30);
assert.deepEqual(range, { from: 6, end: 13 });
assert.equal(amountForCue(5, range, 30), 0);
assert.equal(amountForCue(13, range, 30), 0);
assert.equal(amountForCue(9, range, 30), 1);
assert.equal(cueFrameRange({ start: 1, duration: 2 }, 30, 30), null);

const terminal = {
  kind: "terminal", label: "Консоль", items: ["titan compose", "Сцена", "Превью", "Файл"], value: null,
};
const edit = {
  kind: "timeline", label: "Монтаж", items: ["Титры", "Кадры", "Подложка"], value: null,
};
const make = (palette, text, duration, panel, extra = {}) => ({
  text, color: "#141512", image: null, duration, motion: "rise", transition: "cut",
  treatment: { palette, panel, progress: "chapter", camera: null, overlays: [], ...extra },
});
const scenes = [
  make("acid", "ИДЕЯ В КАДРЕ", 1.8, {
    kind: "stack", label: "Сборка", items: ["Замысел", "Графика", "Ритм"], value: null,
  }, { overlays: [{ kind: "callout", start: 0.8, duration: 0.6, text: "СЦЕНА 01" }] }),
  make("acid", "ЗАДАЁМ ТЕМП", 1.65, {
    kind: "counter", label: "Тайминг", items: ["кадра в примере"], value: 48,
  }, { overlays: [{ kind: "impact", start: 0.35, duration: 0.40, text: null }] }),
  make("ink", "Собери структуру", 2.1, edit),
  make("ink", "Подчеркни акцент", 1.2, edit, {
    overlays: [{ kind: "highlight", start: 0.2, duration: 0.55, text: null }],
  }),
  make("paper", "УЗЕЛ ЗА УЗЛОМ", 1.5, {
    kind: "window", label: "Лаборатория", items: ["Импульс", "Связь", "Выход"], value: null,
  }),
  make("paper", "ПРОВЕРЬ СИГНАЛ", 1.65, {
    kind: "diagram", label: "Лаборатория", items: [], value: null,
  }),
  make("cream", "ОТ ИДЕИ К КАДРУ", 2.45, terminal, { progress: null }),
  make("cream", "СОХРАНИ РЕЗУЛЬТАТ", 1.5, terminal, { progress: null }),
];
const captions = [];
const starts = [];
let next = 0;
for (const [i, scene] of scenes.entries()) {
  starts.push(next);
  const words = [
    ["Одна", " короткая", " мысль"],
    ["Число", " набирается", " быстро"],
    ["Слои", " идут", " по очереди"],
    ["Панель", " не", " прыгает"],
    ["Окно", " уже", " на месте"],
    ["Меняется", " только", " схема"],
    ["Печать", " по", " кадрам"],
    ["Теперь", " просто", " экспорт"],
  ][i];
  const local = Math.round(1000 * next / 30);
  words.forEach((text, j) => captions.push({
    text, startMs: local + 150 + j * 285, endMs: local + 435 + j * 285,
    timestampMs: null, confidence: null, pageBreakAfter: j === words.length - 1,
  }));
  next += Math.round(30 * scene.duration);
}
const clocks = panelClocks(scenes.map((scene) => ({ scene, duration: Math.round(scene.duration * 30) })));
assert.equal(clocks[3].offset, 63);
assert.equal(clocks[3].span, 99);
assert.equal(clocks[5].offset, 0);
assert.equal(clocks[5].holdShell, true);
assert.equal(clocks[7].offset, 74);
const snapshot = { scenes, captions, captionStyle: "highlight" };

const entry = path.resolve("src/treatment-proof-fixture.tsx");
const rendered = await build({
  configFile: false, publicDir: false, logLevel: "error",
  plugins: [react(), {
    name: "treatment-player-fixture",
    resolveId(id) { if (id === entry) return entry; },
    load(id) {
      if (id !== entry) return;
      return [
        'import {createRef} from "react";',
        'import {createRoot} from "react-dom/client";',
        'import {useCurrentFrame} from "remotion";',
        'import {Player} from "@remotion/player";',
        'import {TitanVideo} from "./video/Video";',
        'import {dimensionsFor,durationOf,FPS} from "./video/model";',
        'const player=createRef();',
        'const root=createRoot(document.getElementById("app"));',
        'function Probe(props){const frame=useCurrentFrame();return <><i data-proof-frame={frame} hidden/><TitanVideo {...props}/></>}',
        'window.show=(snapshot, key)=>{const dimensions=dimensionsFor(snapshot.format);',
        'root.render(<div data-proof-format={key}><Player key={key} ref={player} component={Probe} fps={FPS} durationInFrames={durationOf(snapshot.scenes)}',
        'compositionWidth={dimensions.width} compositionHeight={dimensions.height} style={dimensions} inputProps={snapshot}/></div>);};',
        'window.seek=(frame)=>player.current?.seekTo(frame);',
      ].join("\n");
    },
  }],
  build: { write: false, rolldownOptions: { input: entry } },
});
const routes = new Map();
let js;
for (const chunk of rendered.output) {
  if (chunk.type !== "chunk") continue;
  if (chunk.isEntry) js = chunk.fileName;
  routes.set("/" + chunk.fileName, ["text/javascript", chunk.code]);
}
assert.ok(js);
routes.set("/", ["text/html", '<!doctype html><style>html,body{margin:0}</style><div id="app"></div><script type="module" src="/' + js + '"></script>']);
routes.set("/Manrope.ttf", ["font/ttf", await readFile("public/Manrope.ttf")]);
routes.set("/TitanKazakh.woff", ["font/woff", await readFile("public/TitanKazakh.woff")]);
const browser = await chromium.launch({ executablePath: process.env.TITAN_RENDER_BROWSER });
let checked = 0;
let activeEncoder;
let tempOutput;
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(6500);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", async (request) => {
    const url = new URL(request.request().url());
    const item = url.origin === "http://127.0.0.1" && routes.get(url.pathname);
    if (item) await request.fulfill({ status: 200, contentType: item[0], body: item[1] });
    else await request.abort();
  });
  await page.goto("http://127.0.0.1");
  await page.waitForFunction(() => typeof window.show === "function");
  const stage = page.locator("[data-titan-frame]");
  const panel = page.locator("[data-titan-treatment-panel]");
  async function mount(format) {
    await page.setViewportSize(formats[format]);
    await page.evaluate(({ snapshot, format }) => window.show({ ...snapshot, format }, format), { snapshot, format });
    await page.locator('[data-proof-format="' + format + '"]').waitFor();
    await stage.waitFor();
    await page.evaluate(() => document.fonts.ready);
  }
  async function seek(frame) {
    await page.evaluate((frame) => window.seek(frame), frame);
    await page.waitForFunction((frame) => {
      const node = document.querySelector("[data-proof-frame]");
      return node?.dataset.proofFrame === String(frame);
    }, frame);
  }
  // Measure real glyphs and shell boxes on each canvas and check the exact
  // pre-cut/post-cut caption placement while multiple effects are active.
  for (const format of Object.keys(formats)) {
    await mount(format);
    for (const [i, start] of starts.entries()) {
      await seek(start);
      const entry = await stage.evaluate((root) => ({
        title: Number(getComputedStyle(root.querySelector("[data-titan-title]")).opacity),
        shell: Number(getComputedStyle(root.querySelector("[data-titan-treatment-panel]")).opacity),
      }));
      assert.ok(entry.title >= 0.73 && entry.shell >= 0.78, format + " cut leaves a visible treatment title and panel");
      await seek(start + 18);
      assert.equal(await page.locator("[data-titan-treatment-stage]").getAttribute("data-titan-treatment-stage"), scenes[i].treatment.palette);
      const measures = await page.evaluate(() => {
        const root = document.querySelector("[data-titan-frame]").getBoundingClientRect();
        const a = document.querySelector("[data-titan-title]").getBoundingClientRect();
        const b = document.querySelector("[data-titan-treatment-panel]").getBoundingClientRect();
        const c = document.querySelector("[data-titan-caption]").getBoundingClientRect();
        const inside = (r) => r.left >= root.left - 1 && r.top >= root.top - 1 &&
          r.right <= root.right + 1 && r.bottom <= root.bottom + 1;
        const intersects = (r, s) => r.left < s.right && s.left < r.right &&
          r.top < s.bottom && s.top < r.bottom;
        return { inside: [a,b,c].every(inside), collision: intersects(a,b) || intersects(a,c) || intersects(b,c) };
      });
      assert.deepEqual(measures, { inside: true, collision: false }, format + " scene " + i);
      checked++;
    }
    await seek(starts[5]);
    assert.equal(await panel.evaluate((node) => getComputedStyle(node).opacity), "1", "Paper frame persists through cut");
    await seek(starts[3]);
    assert.equal(await panel.evaluate((node) => getComputedStyle(node).opacity), "1", "Identical cut carries inner clock");
    await seek(starts[2] + 17);
    assert.equal(await panel.locator("[data-titan-treatment-playhead]").evaluate((node) => getComputedStyle(node).opacity), "0");
    assert.equal((await stage.locator("[data-titan-caption]").innerText()).trim(), "Слои идут по очереди", "Highlighted caption must hold the phrase when the final word is marked.");
    await seek(starts[2] + 46);
    assert.equal(await panel.locator("[data-titan-treatment-playhead]").evaluate((node) => getComputedStyle(node).opacity), "1");
    const railScales = await panel.locator("[data-titan-treatment-bar]").evaluateAll((nodes) =>
      nodes.map((node) => Number(getComputedStyle(node).scale.split(" ")[0]))
    );
    assert.ok(railScales.every((scale) => scale === 1), "playhead never precedes the grown rails");
    await seek(starts[1] + 9);
    const first = await panel.locator("[data-titan-treatment-value]").textContent();
    await seek(starts[1] + 29);
    assert.equal(await panel.locator("[data-titan-treatment-value]").textContent(), "48");
    await seek(starts[1] + 9);
    assert.equal(await panel.locator("[data-titan-treatment-value]").textContent(), first);
  }
  assert.deepEqual(errors, []);
  console.log("Remotion Player · " + checked + " composition layouts, boundary holds and repeat seeks verified");
  if (dir) {
    await mkdir(dir, { recursive: true });
    await mount("9:16");
    tempOutput = await mkdtemp(path.join(os.tmpdir(), "titan-motif-"));
    const file = path.join(tempOutput, "proof.mp4");
    const encoder = spawn("ffmpeg", [
      "-v", "error", "-f", "image2pipe", "-framerate", "30", "-c:v", "mjpeg", "-i", "pipe:0",
      "-c:v", "libx264", "-threads", "3", "-preset", "veryfast", "-crf", "18",
      "-pix_fmt", "yuv420p", "-movflags", "+faststart", file,
    ], { stdio: ["pipe", "ignore", "inherit"] });
    activeEncoder = encoder;
    const killed = once(encoder, "close");
    encoder.stdin.on("error", () => {});
    for (let frame = 0; frame < next; frame++) {
      await seek(frame);
      const shot = await stage.screenshot({ type: "jpeg", quality: 88, timeout: 6000 });
      if (!encoder.stdin.write(shot)) {
        await Promise.race([once(encoder.stdin, "drain"), killed.then(() => {
          throw new Error("FFmpeg stopped before all composition frames");
        })]);
      }
    }
    encoder.stdin.end();
    assert.deepEqual(await killed, [0, null]);
    activeEncoder = undefined;
    const { stdout } = await exec("ffprobe", [
      "-v", "error", "-show_entries", "stream=width,height,codec_name,avg_frame_rate,nb_frames",
      "-of", "json", file,
    ]);
    const [stream] = JSON.parse(stdout).streams;
    assert.equal(stream.nb_frames, String(next));
    assert.equal(stream.width, 720);
    assert.equal(stream.height, 1280);
    assert.equal(stream.codec_name, "h264");
    assert.equal(stream.avg_frame_rate, "30/1");
    await copyFile(file, path.join(dir, "titan-reference-motifs.mp4"), 1);
    console.log("Proof · 720×1280, 30 fps · " + next + " real Player frames");
  }
} finally {
  activeEncoder?.kill();
  await browser.close();
  if (tempOutput) await rm(tempOutput, { recursive: true, force: true });
}
