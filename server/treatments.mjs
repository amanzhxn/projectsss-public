import { z } from "zod";

export const supportedPanels = [
  "window",
  "terminal",
  "stack",
  "timeline",
  "counter",
  "diagram",
  "waveform",
];
const phrase = (max) => z.string().trim().min(1).max(max);
export const treatmentSchema = z
  .object({
    palette: z.enum(["ink", "paper", "cream", "acid"]).nullable(),
    panel: z
      .object({
        kind: z.enum(supportedPanels),
        label: phrase(24).nullable(),
        items: z.array(phrase(44)).max(4),
        value: z.number().int().min(0).max(999999).nullable(),
      })
      .strict()
      .nullable(),
    camera: z
      .object({
        mode: z.enum(["push", "pull", "drift", "snap"]),
        strength: z.number().min(0.05).max(0.3),
      })
      .strict()
      .nullable(),
    overlays: z
      .array(
        z
          .object({
            kind: z.enum(["callout", "highlight", "impact"]),
            start: z.number().min(0).max(10),
            duration: z
              .number()
              .min(1 / 30)
              .max(10),
            text: phrase(28).nullable(),
          })
          .strict(),
      )
      .max(3),
    progress: z.enum(["scene", "chapter"]).nullable(),
  })
  .strict();

export const emptyTreatment = () => ({
  palette: null,
  panel: null,
  camera: null,
  overlays: [],
  progress: null,
});

export function activeTreatment(treatment) {
  return !!(
    treatment &&
    (treatment.palette ||
      treatment.panel ||
      treatment.camera ||
      treatment.overlays.length ||
      treatment.progress)
  );
}

export function fitTreatment(
  treatment,
  length,
  textEvidence = "",
  message = "",
) {
  if (!activeTreatment(treatment)) return null;
  const copy = structuredClone(treatment);
  const frames = Math.round(length * 30);
  if (copy.panel) {
    const value = copy.panel.value;
    if (
      copy.panel.kind === "counter" &&
      (value === null ||
        !textEvidence
          .match(/(?<![\p{N}])\p{N}+(?![\p{N}])/gu)
          ?.some((x) => Number(x) === value))
    ) {
      copy.panel.kind = "stack";
      copy.panel.value = null;
    }
    if (copy.panel.kind !== "counter") copy.panel.value = null;
  }
  if (
    /без (?:зума|приближени|камеры|раскачки)|no (?:zoom|camera)/iu.test(message)
  )
    copy.camera = null;
  if (
    /без (?:анимаци|эффект|движени)|статич|no (?:effects|motion)/iu.test(
      message,
    )
  ) {
    copy.camera = null;
    copy.overlays = [];
    copy.progress = null;
    if (copy.panel?.kind === "terminal") copy.panel.kind = "window";
  }
  if (/без (?:вспыш|миган)|no flash/iu.test(message))
    copy.overlays = copy.overlays.filter((o) => o.kind !== "impact");
  // Editor can shorten scenes later; renderer additionally clips them at playback.
  copy.overlays = copy.overlays.flatMap((o) => {
    const start = Math.round(o.start * 30);
    if (start >= frames || (o.kind === "callout" && !o.text)) return [];
    return [
      {
        ...o,
        start: start / 30,
        duration: Math.min(frames - start, Math.round(o.duration * 30)) / 30,
      },
    ];
  });
  return activeTreatment(copy) ? copy : null;
}
