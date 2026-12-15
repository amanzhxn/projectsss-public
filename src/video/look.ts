import presets from "./presets.json";

export type Look = keyof typeof presets;
export const isLook = (id?: string): id is Look =>
  !!id && Object.hasOwn(presets, id);
export const lookAccents = Object.fromEntries(
  Object.entries(presets).map(([key, value]) => [key, value.accent]),
) as Record<Look, string>;

const uncropped = new Set<Look>([
  "showcase",
  "precision",
  "documentary",
  "educational",
  "futuristic",
  "corporate",
  "ugc",
]);
export function fitMedia(id: string | undefined, wideVideo = false) {
  if (isLook(id)) return uncropped.has(id) ? "contain" : "cover";
  return id || wideVideo ? "contain" : "cover";
}

export type Box = { left: number; top: number; width: number; height: number };
function rect(left: number, top: number, width: number, height: number): Box {
  return {
    left: Math.round(left),
    top: Math.round(top),
    width: Math.round(width),
    height: Math.round(height),
  };
}

// In native composition pixels: portrait stacks, landscape puts the source
// beside its caption. Every look reserves a separate band for speech.
export function framePlan(
  id: Look,
  width: number,
  height: number,
  hasText: boolean,
  hasMedia: boolean,
  captions: boolean,
  index: number,
) {
  const style = presets[id];
  const landscape = width > height;
  const x = width * 0.077;
  const y = height * 0.089;
  const lower = height * (captions ? 0.71 : 0.895);
  const w = width - 2 * x,
    h = lower - y;
  const band = Math.min(width, height) * 0.06;
  let media = rect(0, 0, width, height);
  let label = rect(x, y, w, h);
  let align: "center" | "left" | "right" = "left";
  let gravity: "center" | "flex-start" | "flex-end" = "center";
  let type = Math.min(width, height) * 0.091;

  if (style.layout === "bleed") {
    const top = id === "tiktok" || (id === "reels" && index % 2 === 1);
    align = id === "reels" || id === "tiktok" ? "center" : "left";
    gravity = top ? "flex-start" : "flex-end";
    const maxH = h * (landscape ? 0.63 : 0.48);
    const maxW = w * (id === "ugc" ? 0.73 : landscape ? 0.8 : 1);
    label = rect(
      align === "center" ? (width - maxW) / 2 : x,
      top ? y : lower - maxH,
      maxW,
      maxH,
    );
    type *=
      id === "reels" ? 1.3 : id === "ugc" ? 0.72 : id === "vhs" ? 0.82 : 1;
  } else if (style.layout === "split") {
    const flip = id === "editorial" && index % 2 === 1;
    if (landscape) {
      const col = w * (id === "commercial" ? 0.46 : 0.5);
      media = rect(flip ? width - x - col : x, y, col, h);
      label = rect(flip ? x : x + col + band, y, w - col - band, h);
    } else {
      const rows = h * (id === "educational" ? 0.48 : 0.57);
      media = rect(x, flip ? lower - rows : y, w, rows);
      label = rect(
        x,
        flip ? y : y + rows + band * 0.45,
        w,
        h - rows - band * 0.45,
      );
    }
    if (!hasText) media = rect(x, y, w, h);
    type *= id === "documentary" ? 0.74 : id === "editorial" ? 1.12 : 0.9;
  } else if (style.layout === "gallery") {
    align = "center";
    const highTitle = id === "precision" || id === "showcase";
    const inset = id === "luxury" ? 0.13 : id === "minimalist" ? 0.08 : 0.04;
    const titleHeight = h * (landscape ? 0.33 : 0.29);
    media = rect(
      x + inset * w,
      highTitle ? y + titleHeight + band * 0.4 : y,
      w * (1 - 2 * inset),
      h - titleHeight - band * 0.4,
    );
    label = rect(x, highTitle ? y : lower - titleHeight, w, titleHeight);
    if (!hasText) media = rect(x, y, w, h);
    type *= id === "luxury" ? 0.79 : id === "storytelling" ? 0.9 : 1;
    if (!hasMedia && id === "minimalist") label = rect(x, y, w, h);
  } else {
    type = Math.min(width, height) * (id === "kinetic" ? 0.177 : 0.136);
    align = id === "social" ? "left" : index % 2 ? "right" : "left";
    if (hasMedia && hasText) {
      if (landscape) {
        const col = w * 0.46;
        media = rect(width - x - col, y, col, h);
        label = rect(x, y, w - col - band, h);
      } else {
        media = rect(x, y, w, h * 0.46);
        label = rect(x, y + h * 0.5, w, h * 0.5);
      }
    } else if (!hasText) media = rect(x, y, w, h);
  }
  return { media, label, align, gravity, size: Math.round(type) };
}
