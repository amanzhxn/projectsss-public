import type { Scene } from "./model";

export type TreatmentPaletteName = "ink" | "paper" | "cream" | "acid";
export type PanelKind =
  | "window"
  | "terminal"
  | "stack"
  | "timeline"
  | "counter"
  | "diagram"
  | "waveform";
export type TreatmentPanel = {
  kind: PanelKind;
  label: string | null;
  items: string[];
  value: number | null;
};
export type TreatmentCamera = {
  mode: "push" | "pull" | "drift" | "snap";
  strength: number;
};
export type TreatmentCue = {
  kind: "callout" | "highlight" | "impact";
  start: number;
  duration: number;
  text: string | null;
};
export type SceneTreatment = {
  palette: TreatmentPaletteName | null;
  panel: TreatmentPanel | null;
  camera: TreatmentCamera | null;
  overlays: TreatmentCue[];
  progress: "scene" | "chapter" | null;
};

export const treatments = {
  ink: {
    base: "#17171c", surface: "#212329", ink: "#f9f8f6", muted: "#b8b9af",
    accent: "#8aefcc", second: "#f5d573", accentInk: "#111922",
    line: "#526960", pattern: "#ffffff11", caption: "word",
  },
  paper: {
    base: "#f0f3ea", surface: "#fbfcf7", ink: "#1a2b23", muted: "#506658",
    accent: "#216048", second: "#c2e0ce", accentInk: "#ffffff",
    line: "#b4c8b8", pattern: "#10281916", caption: "chip",
  },
  cream: {
    base: "#f5ead8", surface: "#fffbef", ink: "#2b211a", muted: "#614d3d",
    accent: "#9e4928", second: "#c7d8b4", accentInk: "#ffffff",
    line: "#cbb99e", pattern: "#4b3d2814", caption: "bare",
  },
  acid: {
    base: "#10120d", surface: "#1c2318", ink: "#f6f8e9", muted: "#bfc6a7",
    accent: "#dced7a", second: "#bbb0f6", accentInk: "#20260f",
    line: "#667246", pattern: "#edf6a617", caption: "chip",
  },
} as const;

export type TreatmentPalette = (typeof treatments)[TreatmentPaletteName];
export const hasStage = (treatment?: SceneTreatment | null) =>
  !!(treatment?.panel || treatment?.palette);

export function paletteOf(name?: TreatmentPaletteName | null) {
  return name && Object.hasOwn(treatments, name) ? treatments[name] : treatments.paper;
}

export const clamp01 = (number: number) => Math.max(0, Math.min(1, number));
export const easeOut = (number: number) => 1 - (1 - clamp01(number)) ** 3;
export const blockEnter = (frame: number, start: number, span: number) =>
  easeOut((frame - start) / Math.max(1, span));

export function geometryFor(
  width: number,
  height: number,
  palette: TreatmentPaletteName | null | undefined = "paper",
  hasTitle = true,
) {
  const wide = width >= height * 1.17;
  const box = (x: number, y: number, w: number, h: number) => ({
    left: Math.round(x * width),
    top: Math.round(y * height),
    width: Math.round(w * width),
    height: Math.round(h * height),
  });
  const paper = !palette || palette === "paper";
  const cream = palette === "cream";
  return {
    wide,
    title: wide
      ? box(0.069, 0.205, 0.345, 0.415)
      : cream
        ? box(0.096, 0.179, 0.808, 0.154)
        : palette === "ink"
          ? box(0.084, 0.148, 0.832, 0.133)
          : paper
            ? box(0.10, 0.123, 0.80, 0.126)
            : box(0.090, 0.117, 0.82, 0.146),
    panel: wide
      ? box(0.465, 0.17, 0.45, 0.515)
      : cream
        ? box(0.104, 0.364, 0.792, 0.296)
        : paper
          ? hasTitle
            ? box(0.117, 0.269, 0.766, 0.389)
            : box(0.118, 0.156, 0.764, 0.500)
          : box(0.108, 0.302, 0.784, 0.358),
    rail: box(0.09, 0.062, 0.82, 0.018),
    callout: wide
      ? box(0.467, 0.710, 0.415, 0.071)
      : box(0.14, cream ? 0.711 : 0.677, 0.72, 0.047),
    caption: wide ? box(0.09, 0.806, 0.82, 0.111)
      : box(0.07, cream ? 0.780 : paper ? 0.735 : 0.745, 0.86, 0.104),
    base: Math.min(width, height),
  };
}

function panelKey(scene: Scene) {
  const t = scene.treatment;
  if (!t || (!t.panel && (!t.palette || !scene.image)) || scene.video ||
      (scene.transition && scene.transition !== "cut")) return null;
  const panel = t.panel;
  return JSON.stringify([
    t.palette ?? "paper",
    scene.image,
    panel?.kind,
    panel?.label,
    panel?.items,
    panel?.value,
    t.camera?.mode,
    t.camera?.strength,
  ]);
}

// Cut between new headlines without replaying a stationary demonstration.
function sharesPaperShell(previous: Scene | undefined, scene: Scene) {
  const a = previous?.treatment;
  const b = scene.treatment;
  return !!(
    previous && a?.panel?.label && b?.panel?.label &&
    (a.palette ?? "paper") === "paper" && (b.palette ?? "paper") === "paper" &&
    a.panel.label === b.panel.label && !previous.video && !scene.video &&
    !!previous.text.trim() === !!scene.text.trim() &&
    (!previous.transition || previous.transition === "cut") &&
    (!scene.transition || scene.transition === "cut")
  );
}
export function panelClocks(shots: { scene: Scene; duration: number }[]) {
  const result: { offset: number; span: number; holdShell: boolean }[] = [];
  for (let index = 0; index < shots.length;) {
    const key = panelKey(shots[index].scene);
    let end = index + 1;
    let span = shots[index].duration;
    while (key !== null && end < shots.length && panelKey(shots[end].scene) === key) {
      span += shots[end].duration;
      end++;
    }
    let offset = 0;
    for (; index < end; index++) {
      result.push({
        offset, span,
        holdShell: sharesPaperShell(shots[index - 1]?.scene, shots[index].scene),
      });
      offset += shots[index].duration;
    }
  }
  return result;
}

// Timing windows are half-open scene-local frame intervals. Shortening a scene
// in the editor clips its cues, rather than moving later cues on the timeline.
export function cueFrameRange(
  cue: Pick<TreatmentCue, "start" | "duration">,
  duration: number,
  fps: number,
) {
  if (!Number.isFinite(cue.start) || !Number.isFinite(cue.duration) || cue.duration <= 0) return null;
  const from = Math.max(0, Math.round(cue.start * fps));
  const end = Math.min(duration, from + Math.max(1, Math.round(cue.duration * fps)));
  return end > from ? { from, end } : null;
}

export function amountForCue(
  frame: number,
  range: { from: number; end: number },
  fps: number,
) {
  if (frame < range.from || frame >= range.end) return 0;
  const span = Math.max(1, Math.min(Math.round(fps * 0.11), (range.end - range.from) / 2));
  return Math.min(1, (frame - range.from + 1) / span, (range.end - frame) / span);
}

export function cameraPose(
  camera: TreatmentCamera,
  frame: number,
  duration: number,
  fps: number,
) {
  const strength = Number.isFinite(camera.strength)
    ? Math.max(0.05, Math.min(0.3, camera.strength))
    : 0.1;
  const progress = clamp01(frame / Math.max(1, duration - 1));
  switch (camera.mode) {
    case "push":
      return { scale: 1 + strength * progress, x: 0, y: 0 };
    case "pull":
      return { scale: 1 + strength * (1 - progress), x: 0, y: 0 };
    case "drift":
      return {
        scale: 1 + strength,
        x: (progress - 0.5) * strength * 64,
        y: Math.sin(progress * Math.PI * 2) * strength * 12,
      };
    case "snap":
      return {
        scale: 1 + strength * (1 - blockEnter(frame, 0, Math.min(fps * 0.34, duration - 1))),
        x: 0,
        y: 0,
      };
    default:
      return { scale: 1, x: 0, y: 0 };
  }
}
