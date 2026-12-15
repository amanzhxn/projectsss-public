// node scripts/styles-check.mjs [optional directory for visual review]
// Mount the production TitanVideo through the same Remotion Player used in
// the editor. Only bundled JS, a font and the repository's stills are served.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "@playwright/test";
import { build } from "vite";
import react from "@vitejs/plugin-react";
import styles from "../src/video/styles.json" with { type: "json" };
import formats from "../src/video/formats.json" with { type: "json" };

const destination = process.argv[2];
if (destination) await mkdir(destination, { recursive: true });
const fixture = path.resolve("src/styles-fixture.tsx");
const rendered = await build({
  configFile: false,
  publicDir: false,
  logLevel: "error",
  plugins: [
    react(),
    {
      name: "titan-player-matrix",
      resolveId(id) {
        if (id === fixture) return fixture;
      },
      load(id) {
        if (id !== fixture) return;
        return `
        import {createRoot} from "react-dom/client";
        import {createRef} from "react";
        const player=createRef();
        import {Player} from "@remotion/player";
        import {TitanVideo} from "./video/Video";
        import {FPS, dimensionsFor, durationOf} from "./video/model";
        const root=createRoot(document.getElementById("holder"));
        window.show=({snapshot,id,frame})=>{
          const size=dimensionsFor(snapshot.format);
          root.render(<div key={id} data-check={id}><Player ref={player} component={TitanVideo} compositionWidth={size.width}
            compositionHeight={size.height} fps={FPS} durationInFrames={durationOf(snapshot.scenes)}
            initialFrame={frame} inputProps={{...snapshot,diagnostics:true}} style={size}/></div>);
        };
        window.seek=(frame)=>player.current?.seekTo(frame);
      `;
      },
    },
  ],
  build: { write: false, rolldownOptions: { input: fixture } },
});
const files = new Map();
let entry;
for (const item of rendered.output) {
  if (item.type !== "chunk") continue;
  if (item.isEntry) entry = item.fileName;
  files.set("/" + item.fileName, ["text/javascript", item.code]);
}
assert.ok(entry);
files.set("/", [
  "text/html; charset=utf-8",
  '<!doctype html><style>*{box-sizing:border-box}body{margin:0}</style><div id="holder"></div><script type="module" src="/' +
    entry +
    '"></script>',
]);
for (const name of ["/Manrope.ttf", "/TitanKazakh.woff", "/media/titan.jpg"]) {
  files.set(name, [
    name.endsWith("ttf")
      ? "font/ttf"
      : name.endsWith("woff")
        ? "font/woff"
        : "image/jpeg",
    await readFile("public" + name),
  ]);
}
files.set("/white.svg", [
  "image/svg+xml",
  '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160"><rect width="240" height="160" fill="#fff"/></svg>',
]);
const browser = await chromium.launch({
  executablePath: process.env.TITAN_RENDER_BROWSER,
});
const errors = [];
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (route) => {
    const { origin, pathname } = new URL(route.request().url());
    const file = origin === "http://127.0.0.1" && files.get(pathname);
    return file
      ? route.fulfill({ status: 200, contentType: file[0], body: file[1] })
      : route.abort();
  });
  await page.goto("http://127.0.0.1/");
  await page.waitForFunction(() => typeof window.show === "function");
  let checked = 0;
  const clean = (frame) => ({
    frame,
    titleOutside: false,
    titleTiny: false,
    captionOutside: false,
    captionTiny: false,
    collision: false,
    fontMissing: false,
  });
  function layout(frame) {
    return page
      .waitForEvent("console", {
        predicate: (event) =>
          event.text().startsWith("titan-layout:") &&
          JSON.parse(event.text().slice("titan-layout:".length)).frame ===
            frame,
      })
      .then((line) => JSON.parse(line.text().slice("titan-layout:".length)));
  }
  async function mount(snapshot, id, frame) {
    const signalled = layout(frame);
    await page.evaluate((args) => window.show(args), { snapshot, id, frame });
    const data = await signalled;
    const target = page.locator('[data-check="' + id + '"] [data-titan-frame]');
    await target.waitFor();
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map((image) => image.decode()));
    });
    return { target, data };
  }
  async function seek(frame) {
    const signalled = layout(frame);
    await page.evaluate((f) => window.seek(f), frame);
    return signalled;
  }
  for (const [format, size] of Object.entries(formats)) {
    await page.setViewportSize(size);
    for (const [i, style] of [undefined, ...Object.keys(styles)].entries()) {
      const id = String(checked++);
      const text =
        style === "kinetic"
          ? "СЛЕДУЮЩИЙ ШАГ"
          : format === "9:16"
            ? "ТИХИЙ СВЕТ НА ОРБИТЕ"
            : i % 3
              ? "ГЛАВНЫЕ КАДРЫ СЕГОДНЯ: ВЗГЛЯНИ НА ЛУНУ С НОВОЙ СТОРОНЫ"
              : "Щ".repeat(80);
      const snapshot = {
        scenes: [
          {
            style,
            color: "#111111",
            text,
            duration: 2,
            image: i % 2 ? "/media/titan.jpg" : null,
          },
        ],
        captions: [
          {
            text: " Каждый день начинается с идеи",
            startMs: 150,
            endMs: 1950,
            timestampMs: null,
            confidence: null,
          },
        ],
        format,
      };
      const { target, data: report } = await mount(snapshot, id, 40);
      const tag = (style ?? "classic") + " " + format;
      const bounds = await target.boundingBox();
      assert.equal(bounds.width, size.width, tag);
      assert.equal(bounds.height, size.height, tag);
      assert.equal(await target.locator("[data-titan-title]").count(), 1, tag);
      assert.equal(
        await target.locator("[data-titan-caption]").count(),
        1,
        tag,
      );
      assert.deepEqual(report, clean(40), tag);
      if (style === "kinetic") {
        const lines = await target
          .locator("[data-titan-title]")
          .evaluate((el) => {
            const range = document.createRange();
            const word = el.querySelector("[data-title-word]");
            if (!word) return 0;
            range.selectNodeContents(word);
            return range.getClientRects().length;
          });
        assert.equal(lines, 1, "Single kinetic word should fit: " + tag);
      }
      if (destination)
        await target.screenshot({
          path: path.join(
            destination,
            format.replace(":", "_") + "_" + (style ?? "classic") + ".jpg",
          ),
          type: "jpeg",
          quality: 90,
        });
    }
  }
  // Actual Player, same mounted composition, seek both directions across cuts
  // and final frames. Verify settled letters remain complete after entrances.
  const cue = (text, startMs, endMs) => ({
    text,
    startMs,
    endMs,
    timestampMs: null,
    confidence: null,
    pageBreakAfter: true,
  });
  const longText = "Атырау қаласының көктемгі көрінісі мен Жайықтың жағасы. "
    .repeat(5)
    .trim();
  const m = (style, text, opts = {}) => ({
    style,
    text,
    image: "/white.svg",
    color: "#111112",
    duration: 2,
    ...opts,
  });
  const snapshot = {
    format: "1:1",
    scenes: [
      m("film", "АЛҒАШҚЫ ҚАДАМ\nЖАҢА ЖОЛ", {
        motion: "rise",
        transition: "fade",
      }),
      m("editorial", "مشهد جديد\nنحو الطريق", {
        motion: "words",
        transition: "wipe",
      }),
      m(undefined, "A BRIGHT SCENE", {
        duration: 4,
        motion: "slam",
        transition: "cut",
        title: { position: "bottom", size: 96 },
      }),
    ],
    captions: [
      cue("Қазақша сөз", 450, 1500),
      cue("توضيح واضح", 2100, 3100),
      cue(longText, 4000, 8000),
    ],
  };
  await page.setViewportSize(formats["1:1"]);
  const { target, data } = await mount(snapshot, "edges", 0);
  assert.deepEqual(data, clean(0), "First frame of film");
  const title = target.locator("[data-titan-title]");
  const caption = target.locator("[data-titan-caption]");
  const opening = await target.screenshot();
  assert.deepEqual(await seek(11), clean(11), "Entered film");
  assert.notDeepEqual(
    opening,
    await target.screenshot(),
    "Film entered, not frozen",
  );
  assert.equal(await title.textContent(), "АЛҒАШҚЫ ҚАДАМ\nЖАҢА ЖОЛ");
  // Chromium reports the faces actually used to paint the glyphs, not the CSS
  // fallback list. Verify the difficult letters come from our bundled face.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root } = await cdp.send("DOM.getDocument");
  const { nodeId } = await cdp.send("DOM.querySelector", {
    nodeId: root.nodeId,
    selector: "[data-titan-title]",
  });
  const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
  assert.ok(
    fonts.some((f) => f.isCustomFont && /DejaVu/i.test(f.familyName)),
    JSON.stringify(fonts),
  );
  await cdp.detach();
  assert.deepEqual(await seek(59), clean(59), "Last frame before wipe");
  assert.deepEqual(await seek(60), clean(60), "Cut to editorial");
  const wipe = await target.screenshot();
  assert.deepEqual(await seek(71), clean(71), "Wipe has finished");
  assert.notDeepEqual(
    wipe,
    await target.screenshot(),
    "Wipe has a live visual entrance",
  );
  assert.equal(
    await title.evaluate((el) => getComputedStyle(el).direction),
    "rtl",
  );
  assert.equal(await title.textContent(), "مشهد جديد\nنحو الطريق");
  assert.equal(
    await caption.evaluate(
      (el) => getComputedStyle(el.firstElementChild).direction,
    ),
    "rtl",
  );
  assert.deepEqual(
    await seek(115),
    clean(115),
    "Silence after previous caption",
  );
  assert.equal(await caption.count(), 0);
  assert.deepEqual(await seek(120), clean(120), "Classic facing white media");
  assert.deepEqual(
    await seek(130),
    clean(130),
    "Classic text settled with active caption",
  );
  assert.match(
    await target.locator("img").evaluate((el) => getComputedStyle(el).filter),
    /brightness\(0\.4\)/,
  );
  let translated = "";
  for (const f of [130, 170, 201, 231]) {
    if (f !== 130)
      assert.deepEqual(await seek(f), clean(f), "Long cue page " + f);
    translated += (await caption.textContent()).trim() + " ";
  }
  assert.equal(translated.trim(), longText);
  assert.deepEqual(await seek(239), clean(239), "Last frame");
  assert.deepEqual(await seek(32), clean(32), "Rewind to first cue");
  assert.match(await caption.textContent(), /Қазақша/);
  const normalMotionFrame = await target.screenshot();
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { target: reduced } = await mount(snapshot, "reduced", 32);
  assert.deepEqual(
    await reduced.screenshot(),
    normalMotionFrame,
    "UI accessibility does not change output frames",
  );
  await page.emulateMedia({ reducedMotion: "no-preference" });
  assert.deepEqual(errors, []);
  console.log(
    "Remotion Player · checked",
    checked,
    "settled frames plus 14 sought or compared frames across",
    Object.keys(formats).length,
    "formats.",
  );
} finally {
  await browser.close();
}
