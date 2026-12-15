import { FPS } from "./model";

export function createPlayhead(initial: number) {
  const listeners = new Set<() => void>();
  let value = initial;
  return {
    get: () => value,
    set(frame: number) {
      if (frame === value) return;
      value = frame;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export type Playhead = ReturnType<typeof createPlayhead>;

export function timecode(frame: number) {
  const parts = [
    Math.floor(frame / (FPS * 60)),
    Math.floor(frame / FPS) % 60,
    frame % FPS,
  ];
  return parts.map((part) => String(part).padStart(2, "0")).join(":");
}

export function rulerTicks(total: number, zoom: number) {
  const step =
    ([1, 2, 5, 10, 15, 30, 60].find((s) => total / (s * FPS) <= 6 * zoom) ??
      60) * FPS;
  return Array.from({ length: Math.ceil(total / step) }, (_, i) => i * step);
}
