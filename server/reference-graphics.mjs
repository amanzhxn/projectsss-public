import { randomUUID } from "node:crypto";
import { rename } from "node:fs/promises";
import path from "node:path";
import { inspect, InputError } from "./media.mjs";
import { renderReferenceGraphic } from "./reference-motion.mjs";

const labels = { terminal: "Пошаговый терминал", timeline: "Треки и курсор" };

export function referenceGraphicChoices(
  body,
  plan,
  current,
  quality,
  direction,
) {
  if (!direction.limit || direction.mode === "off" || quality === "fast")
    return [];
  const indices = current
    ? plan.edits.filter((e) => e.treatment).map((e) => e.scene - 1)
    : body.scenes.map((_, i) => i);
  const used = new Set(),
    result = [];
  for (const index of indices) {
    const scene = body.scenes[index],
      kind = scene?.treatment?.panel?.kind;
    if (
      !Object.hasOwn(labels, kind) ||
      used.has(kind) ||
      scene.video ||
      scene.image
    )
      continue;
    used.add(kind);
    result.push({ index, kind });
    if (quality !== "masterpiece" || result.length >= 2) break;
  }
  return result;
}

export async function renderReferenceGraphics({
  body,
  chosen,
  root,
  data,
  owner,
  withEffect,
  created,
  report,
  signal,
  warnings,
}) {
  const result = [];
  for (const { index, kind } of chosen) {
    signal.throwIfAborted();
    const scene = body.scenes[index];
    const treatment = scene.treatment;
    const duration = Math.round(scene.duration * 30) / 30;
    const id = randomUUID(),
      url = "/files/uploads/" + id + ".mp4";
    const label = labels[kind];
    report("HyperFrames · " + label + " · сцена " + (index + 1));
    try {
      await withEffect(owner, "HyperFrames", async (dir) => {
        const file = await renderReferenceGraphic(
          root,
          dir,
          {
            panel: treatment.panel,
            palette: treatment.palette ?? "ink",
            duration,
          },
          signal,
        );
        signal.throwIfAborted();
        const probe = await inspect(file, { signal });
        if (
          !probe.streams.some(
            (s) =>
              s.codec_type === "video" && s.width === 960 && s.height === 540,
          ) ||
          Math.round(Number(probe.format.duration) * 30) !==
            Math.round(duration * 30)
        )
          throw new InputError(
            "Проверка размера или длительности вставки не прошла.",
          );
        await rename(file, path.join(data, "uploads", id + ".mp4"));
        created.push({
          id,
          name: "HyperFrames · " + label,
          kind: "video",
          url,
          duration,
        });
      });
      signal.throwIfAborted();
      scene.video = { url, trim: 0, volume: 0 };
      scene.treatment = {
        ...treatment,
        panel: { ...treatment.panel, kind: "window", value: null },
      };
      result.push({
        index,
        kind,
        label,
        engine: "hyperframes",
        labels: treatment.panel.items,
      });
    } catch {
      signal.throwIfAborted();
      warnings.push(
        "Сцена " +
          (index + 1) +
          " · вставка HyperFrames не завершилась, оставлено оформление Remotion.",
      );
    }
  }
  return result;
}
