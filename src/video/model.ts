import formats from "./formats.json";
import type { SceneTreatment } from "./treatment";

export const FPS = 30;
export const WIDTH = formats["9:16"].width;
export const HEIGHT = formats["9:16"].height;
export const MAX_SCENES = 12;

// The Player and the exporter resolve the same composition, including older projects.
export const FORMATS = formats;
export type VideoFormat = keyof typeof FORMATS;
export function dimensionsFor(format?: VideoFormat) {
  return format && Object.hasOwn(FORMATS, format)
    ? FORMATS[format]
    : FORMATS["9:16"];
}
export const frames = (seconds: number) => Math.round(seconds * FPS);
export const seconds = (frame: number) => frame / FPS;

export type VideoClip = { url: string; trim: number; volume: number };
export type AudioClip = VideoClip & { start: number; duration: number };
export type Scene = {
  style?: keyof typeof import("./styles.json");
  text: string;
  color: string;
  image: string | null;
  duration: number;
  video?: VideoClip | null;
  title?: { size: number; position: "top" | "center" | "bottom" };
  treatment?: SceneTreatment | null;
  transition?: "cut" | "fade" | "wipe";
  motion?: "still" | "rise" | "pop" | "reveal" | "words" | "slam" | "focus";
};
export type Folder = { id: string; name: string; disk: boolean };
export type Project = {
  format?: VideoFormat;
  folderId?: string | null;
  warning?: string;
  captions?: import("@remotion/captions").Caption[];
  captionStyle?: "highlight" | "plain" | "off";
  templateId?: string | null;
  id: string;
  name: string;
  scenes: Scene[];
  audio?: AudioClip | null;
  revision: number;
  updated: string;
};
export type Asset = {
  credit?: string | null;
  id: string;
  name: string;
  url: string;
  kind: "image" | "video" | "audio";
  duration: number | null;
};
export type Job = {
  review?: { warnings: string[]; metrics: Record<string, unknown> };
  revision?: number | null;
  id: string;
  status: string;
  url?: string;
  error?: string;
  progress?: number;
};

export function timeline(scenes: Scene[]) {
  let start = 0;
  return scenes.map((scene) => {
    const duration = frames(scene.duration);
    const item = { scene, start, duration };
    start += duration;
    return item;
  });
}
export const durationOf = (scenes: Scene[]) =>
  scenes.reduce((total, scene) => total + frames(scene.duration), 0);
export const soundDuration = (clip: AudioClip, total: number) =>
  Math.max(0, Math.min(frames(clip.duration), total - frames(clip.start)));
export const isRendering = (job: Job | null) =>
  job?.status === "queued" || job?.status === "running";
export const defaultTitle = { size: 44, position: "center" } as const;

export function ink(background: string) {
  const rgb = [1, 3, 5].map(
    (index) => parseInt(background.slice(index, index + 2), 16) / 255,
  );
  const luminance = rgb.map((value) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  return luminance[0] * 0.2126 + luminance[1] * 0.7152 + luminance[2] * 0.0722 >
    0.18
    ? "#141516"
    : "#ffffff";
}
