import { bundle } from "@remotion/bundler";
import {
  makeCancelSignal,
  openBrowser,
  renderFrames,
  renderMedia,
  selectComposition,
} from "@remotion/renderer";
import path from "node:path";
import { InputError } from "./media.mjs";
import {
  inspectionPlan,
  reviewPreview,
  verifyExport,
} from "./render-analysis.mjs";

let bundled;

async function waitForBundle(shared, signal) {
  signal.throwIfAborted();
  let abort;
  try {
    return await Promise.race([
      shared,
      new Promise((_, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener("abort", abort, { once: true });
      }),
    ]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

// Previews and the export worker share one Chromium budget. Cancelled waiters
// never start a browser and do not continue to hold their per-job media grants.
const waiters = [];
let busy = false;
export async function withRenderSlot(
  signal,
  task,
  { finalExport = false } = {},
) {
  signal.throwIfAborted();
  if (busy) {
    // The persistent DB worker serializes final exports; reserve its slot.
    if (!finalExport && waiters.length >= 3)
      throw new InputError("Очередь рендера занята. Повтори проверку позже.");
    await new Promise((resolve, reject) => {
      const start = () => {
        signal.removeEventListener("abort", abort);
        resolve();
      };
      const abort = () => {
        waiters.splice(waiters.indexOf(start), 1);
        reject(signal.reason);
      };
      waiters.push(start);
      signal.addEventListener("abort", abort, { once: true });
    });
  } else busy = true;
  try {
    signal.throwIfAborted();
    return await task();
  } finally {
    const next = waiters.shift();
    if (next) next();
    else busy = false;
  }
}

async function withComposition(
  { root, snapshot, origin, signal, diagnostics },
  task,
) {
  signal.throwIfAborted();
  bundled ??= bundle({
    entryPoint: path.join(root, "src/video/entry.tsx"),
    publicDir: path.join(root, "public"),
  }).catch((error) => {
    bundled = null;
    throw error;
  });
  const serveUrl = await waitForBundle(bundled, signal);
  signal.throwIfAborted();
  const browser = await openBrowser("chrome", {
    logLevel: "error",
    ...(process.env.TITAN_RENDER_BROWSER
      ? { browserExecutable: process.env.TITAN_RENDER_BROWSER }
      : {}),
    ...(process.env.TITAN_RENDER_CHROME_MODE === "chrome-for-testing"
      ? { chromeMode: "chrome-for-testing" }
      : {}),
  });
  const { cancel, cancelSignal } = makeCancelSignal();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    signal.throwIfAborted();
    const inputProps = {
      scenes: snapshot.scenes,
      audio: snapshot.audio,
      captions: snapshot.captions,
      captionStyle: snapshot.captionStyle,
      format: snapshot.format ?? "9:16",
      diagnostics: !!diagnostics,
      mediaOrigin: origin,
    };
    const options = {
      serveUrl,
      inputProps,
      puppeteerInstance: browser,
      cancelSignal,
      timeoutInMilliseconds: 30_000,
      logLevel: "error",
    };
    const composition = await selectComposition({ id: "Titan", ...options });
    signal.throwIfAborted();
    return await task({ ...options, composition, concurrency: 2 });
  } finally {
    signal.removeEventListener("abort", cancel);
    await browser.close({ silent: true });
  }
}

export async function previewProject({
  root,
  snapshot,
  origin,
  data,
  report = () => {},
  quality = "professional",
  signal: externalSignal = new AbortController().signal,
}) {
  const signal = AbortSignal.any([
    externalSignal,
    AbortSignal.timeout(quality === "masterpiece" ? 150_000 : 90_000),
  ]);
  const plan = inspectionPlan(snapshot, quality);
  const selected = plan.samples.map((item) => item.frame);
  const layouts = new Map();
  const images = new Map();
  try {
    return await withRenderSlot(signal, async () => {
      report("Remotion · готовлю кадры для проверки");
      await withComposition(
        { root, snapshot, origin, signal, diagnostics: true },
        async (options) => {
          const { width, height, durationInFrames, fps } = options.composition;
          if (
            width !== plan.width ||
            height !== plan.height ||
            fps !== plan.fps ||
            durationInFrames !== plan.frameCount
          )
            throw new InputError(
              "Размер или таймлайн предпросмотра не совпадает с проектом.",
            );
          await renderFrames({
            ...options,
            frames: selected,
            muted: true,
            outputDir: null,
            imageFormat: "jpeg",
            jpegQuality: 86,
            scale: 0.5,
            onStart: () => {},
            onFrameUpdate: (count) => {
              if (!signal.aborted)
                report(
                  "Remotion · проверочные кадры: " +
                    count +
                    " из " +
                    selected.length,
                );
            },
            onFrameBuffer: (bytes, frame) => {
              if (selected.includes(frame)) images.set(frame, bytes);
            },
            onBrowserLog: ({ text }) => {
              if (!text.startsWith("titan-layout:") || text.length > 512)
                return;
              try {
                const event = JSON.parse(text.slice("titan-layout:".length));
                if (selected.includes(event.frame))
                  layouts.set(event.frame, event);
              } catch {
                /* Optional diagnostics never change the render. */
              }
            },
          });
        },
      );
      signal.throwIfAborted();
      if (images.size !== selected.length)
        throw new InputError("Не удалось получить все контрольные кадры.");
      report("FFmpeg · проверяю кадры и звуковую дорожку");
      return reviewPreview({
        plan,
        snapshot,
        data,
        frames: selected.map((frame) => images.get(frame)),
        layouts,
        signal,
      });
    });
  } catch (error) {
    externalSignal.throwIfAborted();
    if (signal.aborted)
      throw new InputError("Проверка кадров превысила лимит времени.");
    if (error instanceof InputError) throw error;
    // Never surface an internal file path or a temporary render-input token.
    console.error("Preview failed:", error.name, error.code);
    throw new InputError(
      "Не удалось проверить кадры. Проверь установку браузера Remotion и FFmpeg.",
    );
  }
}

export async function renderProject({
  root,
  outputLocation,
  snapshot,
  origin,
  onProgress = () => {},
  signal: externalSignal = new AbortController().signal,
}) {
  const signal = AbortSignal.any([
    externalSignal,
    AbortSignal.timeout(30 * 60_000),
  ]);
  return withRenderSlot(
    signal,
    async () => {
      await withComposition({ root, snapshot, origin, signal }, (options) =>
        renderMedia({
          ...options,
          outputLocation,
          codec: "h264",
          audioCodec: "aac",
          x264Preset: "veryfast",
          pixelFormat: "yuv420p",
          licenseKey: process.env.REMOTION_LICENSE_KEY ?? null,
          isProduction: process.env.TITAN_TEST !== "1",
          onProgress: ({ progress }) => {
            if (!signal.aborted) onProgress(Math.floor(progress * 100) / 100);
          },
        }),
      );
      signal.throwIfAborted();
      return verifyExport({ snapshot, file: outputLocation, signal });
    },
    { finalExport: true },
  );
}
