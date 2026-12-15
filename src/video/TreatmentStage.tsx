import { createContext, useContext, type CSSProperties, type ReactNode } from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";
import { FitText } from "./typography";
import { videoMono, videoSans } from "./fonts";
import {
  amountForCue,
  blockEnter,
  cameraPose,
  clamp01,
  cueFrameRange,
  easeOut,
  geometryFor,
  paletteOf,
  type SceneTreatment,
  type TreatmentCamera,
  type TreatmentPanel,
  type TreatmentPalette,
} from "./treatment";

type Rect = ReturnType<typeof geometryFor>["panel"];
const absolute = (box: Rect): CSSProperties => ({ position: "absolute", ...box });
const fill: CSSProperties = { position: "absolute", inset: 0 };
const list = (size: number) => Array.from({ length: size }, (_, i) => i);
const grapheme = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const PanelOffset = createContext(0);
function usePanelFrame() {
  return useCurrentFrame() + useContext(PanelOffset);
}

const placeholder: TreatmentPanel = {
  kind: "window", label: null, items: [], value: null,
};

export function TreatmentCameraLayer({
  camera,
  duration,
  children,
}: { camera: TreatmentCamera; duration: number; children: ReactNode }) {
  const frame = usePanelFrame();
  const { fps } = useVideoConfig();
  const { scale, x, y } = cameraPose(camera, frame, duration, fps);
  return (
    <div
      data-titan-treatment-camera={camera.mode}
      style={{ ...fill, scale, translate: x + "% " + y + "%" }}
    >
      {children}
    </div>
  );
}

function Rails({
  mode, duration, index, count, palette, box,
}: {
  mode: NonNullable<SceneTreatment["progress"]>;
  duration: number;
  index: number;
  count: number;
  palette: TreatmentPalette;
  box: Rect;
}) {
  const frame = useCurrentFrame();
  const progress = clamp01(frame / Math.max(1, duration - 1));
  return (
    <div
      data-titan-treatment-progress={mode}
      aria-hidden="true"
      style={{
        ...absolute(box), alignItems: "center", display: "flex",
        gap: Math.max(3, box.width * 0.012), pointerEvents: "none",
      }}
    >
      <div style={{
        width: box.height * 0.71, height: box.height * 0.71, borderRadius: 3,
        rotate: "45deg", background: palette.accent, flex: "0 0 auto",
      }} />
      {list(mode === "chapter" ? count : 1).map((segment) => (
        <div key={segment} style={{
          position: "relative", height: Math.max(2, box.height * 0.17),
          background: palette.line + "80", flex: 1, borderRadius: 24,
          overflow: "hidden",
        }}>
          <div
            data-titan-treatment-segment=""
            style={{
              ...fill, background: palette.accent, transformOrigin: "left",
              scale: (mode === "scene" ? progress :
                segment < index ? 1 : segment === index ? progress : 0) + " 1",
            }}
          />
        </div>
      ))}
    </div>
  );
}

function useCues(treatment: SceneTreatment, duration: number) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  let energy = 0;
  let shine = 0;
  let callout: { text: string; level: number } | null = null;
  for (const cue of (treatment.overlays ?? []).slice(0, 3)) {
    const range = cueFrameRange(cue, duration, fps);
    if (!range) continue;
    const active = amountForCue(frame, range, fps);
    if (!active) continue;
    if (cue.kind === "impact") energy = Math.max(energy, active);
    if (cue.kind === "highlight") shine = Math.max(shine, active);
    if (cue.kind === "callout" && cue.text?.trim() && !callout)
      callout = { text: cue.text.trim().slice(0, 28), level: active };
  }
  return { energy, shine, callout };
}

function Callout({
  cue, palette, box,
}: {
  cue: { text: string; level: number };
  palette: TreatmentPalette;
  box: Rect;
}) {
  return (
    <div style={{
      ...absolute(box), display: "grid", placeItems: "center",
      opacity: cue.level, translate: "0 " + (1 - cue.level) * box.height * 0.28 + "px",
      pointerEvents: "none",
    }}>
      <div
        data-titan-treatment-callout=""
        style={{
          background: palette.accent, color: palette.accentInk, padding: "0 0.8em",
          borderRadius: 6, maxWidth: "100%", overflow: "hidden",
          whiteSpace: "nowrap", textOverflow: "ellipsis",
          font: "850 " + Math.max(14, Math.round(box.height * 0.50)) + "px/1.42 " + videoSans,
          boxShadow: "0 4px 16px #0b171623",
        }}
      >
        {cue.text}
      </div>
    </div>
  );
}

function Terminal({
  rows, box, palette, duration, compact = false,
}: { rows: string[]; box: Rect; palette: TreatmentPalette; duration: number; compact?: boolean }) {
  const frame = usePanelFrame();
  const { fps } = useVideoConfig();
  const step = Math.max(3, Math.min(fps * 0.20, duration * 0.12));
  const start = Math.round(Math.min(fps * 0.15, duration * 0.12));
  const span = Math.max(3, Math.min(fps * 0.51, duration * 0.42));
  const size = Math.max(compact ? 9 : 11, Math.round(Math.min(
    box.width * (compact ? 0.033 : 0.039),
    box.height * (compact ? 0.060 : 0.086),
  )));
  const flow = !compact && palette.caption === "bare" && rows.length > 1;
  const commands = flow ? rows.slice(0, 1) : rows;
  return (
    <div style={{
      ...fill, padding: compact ? "2.4% 4%" : "7% 5.5%",
      boxSizing: "border-box", overflow: "hidden",
      background: "#1b1e20", color: "#e7eee6", display: "flex", flexDirection: "column",
      font: "600 " + size + "px/1.6 " + videoMono,
    }}>
      <div style={{ minHeight: flow ? "40%" : 0 }}>
      {(commands.length ? commands : [""]).map((row, i) => {
        const units = Array.from(grapheme.segment(row), (part) => part.segment);
        const progress = clamp01((frame - start - i * step) / span);
        const typed = units.slice(0, Math.ceil(units.length * progress)).join("");
        return (
          <div key={i} style={{
            height: "1.65em", whiteSpace: "pre", textOverflow: "ellipsis", overflow: "hidden",
            color: /^(\s*[/#]|\s*>)/u.test(row) ? "#a5cda9" : undefined,
          }}>
            {i === 0 && <span style={{ color: palette.second === "#c7d8b4" ? "#f0bd88" : "#a9e8c5" }}>{"› "}</span>}
            <span data-titan-treatment-typed="">{typed}</span>
            {i === 0 && progress > 0 && progress < 1 && (
              <b style={{ color: "#dff2c9", opacity: Math.floor(frame / 5) % 2 ? 0.25 : 1 }}>▌</b>
            )}
          </div>
        );
      })}
      </div>
      {flow && (
        <div style={{
          display: "flex", flexWrap: "wrap", alignContent: "center", gap: "0.48em",
          flex: 1, paddingTop: "2%", overflow: "hidden", borderTop: "1px solid #e3d8b94d",
        }}>
          {rows.slice(1).map((step, i) => {
            const amount = blockEnter(frame, duration * (0.27 + i * 0.17), fps * 0.29);
            return <span key={i} data-titan-treatment-terminal-step="" style={{
              background: i % 2 ? "#eed0a6" : "#d8e5c5", color: "#2a3022",
              borderRadius: 22, padding: "0.09em 0.50em", opacity: amount,
              translate: (1 - amount) * -15 + "% 0", whiteSpace: "nowrap",
              textOverflow: "ellipsis", overflow: "hidden", maxWidth: "100%",
              font: "800 " + Math.max(11, size * 0.82) + "px/1.42 " + videoSans,
            }}>{"↳ " + step}</span>;
          })}
        </div>
      )}
    </div>
  );
}

function WindowRows({
  rows, box, palette, duration,
}: { rows: string[]; box: Rect; palette: TreatmentPalette; duration: number }) {
  const frame = usePanelFrame();
  const { fps } = useVideoConfig();
  const size = Math.max(12, Math.round(Math.min(box.width * 0.042, box.height * 0.082)));
  return (
    <div style={{
      ...fill, padding: "8% 8%", display: "grid", gap: "7%",
      gridTemplateRows: "repeat(4, minmax(0, 1fr))",
      boxSizing: "border-box", overflow: "hidden",
    }}>
      {list(4).map((i) => {
        const t = blockEnter(frame, i * duration * 0.07 + 4, fps * 0.34);
        return (
          <div key={i} style={{
            display: "flex", alignItems: "center", gap: "0.65em",
            padding: "0 0.55em", opacity: t, translate: (1 - t) * 13 + "% 0",
            overflow: "hidden", borderRadius: 8, background: palette.accent + "16",
            font: "750 " + size + "px/1.08 " + videoSans,
          }}>
            <i style={{
              width: "0.64em", height: "0.64em", background: palette.accent,
              borderRadius: i === 2 ? "50%" : 2, opacity: i === 0 ? 1 : 0.56, flexShrink: 0,
            }} />
            {rows[i] ? (
              <span style={{ overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>{rows[i]}</span>
            ) : (
              <i style={{
                width: (64 - i * 8) + "%", height: "0.32em",
                background: palette.line, borderRadius: 22, opacity: 0.76,
              }} />
            )}
          </div>
        );
      })}
    </div>
  );
}

function Stack({
  rows, box, palette, duration,
}: { rows: string[]; box: Rect; palette: TreatmentPalette; duration: number }) {
  const frame = usePanelFrame();
  const { fps } = useVideoConfig();
  const count = Math.max(3, rows.length);
  const size = Math.max(12, Math.round(Math.min(box.width * 0.052, box.height * 0.092)));
  return (
    <div style={{
      ...fill, display: "grid", gridTemplateRows: "repeat(" + count + ", minmax(0,1fr))",
      gap: "5%", padding: "6% 10%", boxSizing: "border-box", overflow: "hidden",
    }}>
      {list(count).map((i) => {
        const p = blockEnter(frame, 2 + i * duration * 0.13, fps * 0.35);
        const colored = i === 0;
        return (
          <div key={i} data-titan-treatment-step={i + 1} style={{
            display: "flex", alignItems: "center", padding: "0 4%", gap: "0.8em",
            translate: (1 - p) * (i % 2 ? -24 : 24) + "% " + (1 - p) * 12 + "%",
            rotate: (i % 2 ? -1 : 1) * (0.65 + 3.6 * (1 - p)) + "deg",
            opacity: p, borderRadius: 8,
            background: colored ? palette.accent : palette.surface,
            color: colored ? palette.accentInk : palette.ink,
            border: "1px solid " + palette.line, boxShadow: "3px 5px 0 " + palette.line + "4d",
            font: "825 " + size + "px/1.1 " + videoSans,
            minWidth: 0, overflow: "hidden",
          }}>
            <span aria-hidden="true" style={{
              borderRadius: 99, background: colored ? palette.accentInk + "24" : palette.second + "a0",
              padding: "0.15em 0.38em",
            }}>{i === 0 ? "↳" : "→"}</span>
            {rows[i] ? (
              <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{rows[i]}</span>
            ) : (
              <i style={{ width: (70 - i * 9) + "%", height: "0.25em", background: palette.line, borderRadius: 99 }} />
            )}
          </div>
        );
      })}
    </div>
  );
}

function TimelinePanel({
  rows, box, palette, duration,
}: { rows: string[]; box: Rect; palette: TreatmentPalette; duration: number }) {
  const frame = usePanelFrame();
  const { fps } = useVideoConfig();
  const count = Math.max(3, rows.length);
  const size = Math.max(10, Math.round(Math.min(box.width * 0.034, box.height * 0.073)));
  const railDuration = fps * 0.39;
  const stagger = Math.min(duration, fps * 4) * 0.13;
  const settled = Math.ceil(3 + (count - 1) * stagger + railDuration);
  const progress = clamp01((frame - settled) / Math.max(1, duration - 1 - settled));
  return (
    <div style={{ ...fill, boxSizing: "border-box", padding: "6% 7%", overflow: "hidden" }}>
      <div style={{
        position: "relative", borderRadius: 7, height: "31%", boxSizing: "border-box",
        background: palette.base, border: "1px solid " + palette.line, overflow: "hidden",
      }}>
        <Terminal rows={rows.slice(0, 2).map((line) => "// " + line)} box={box}
          palette={palette} duration={Math.min(duration, fps * 4)} compact />
      </div>
      <div style={{
        position: "relative", height: "57%", marginTop: "6%", display: "grid",
        gridTemplateRows: "repeat(" + count + ", minmax(0,1fr))", gap: "7%",
        backgroundImage: "repeating-linear-gradient(90deg,transparent 0%,transparent 11.4%," + palette.line + "7a 11.8%,transparent 12.5%)",
      }}>
        {list(count).map((i) => (
          <div key={i} style={{ position: "relative" }}>
            <div data-titan-treatment-bar="" style={{
              position: "absolute", inset: "5% auto 5% " + (9 + i * 12) + "%",
              width: (72 - (i % 2) * 10 - i * 7) + "%", borderRadius: 4,
              background: i % 2 ? palette.second : palette.accent,
              color: i % 2 ? "#17271d" : palette.accentInk, padding: "0 0.48em",
              display: "flex", alignItems: "center", whiteSpace: "nowrap", overflow: "hidden",
              scale: blockEnter(frame, 3 + i * stagger, railDuration) + " 1", transformOrigin: "left",
              font: "800 " + size + "px/1 " + videoSans,
            }}>{rows[i] ?? ""}</div>
          </div>
        ))}
        <div data-titan-treatment-playhead="" style={{
          position: "absolute", inset: "-6% auto -5% " + (4 + progress * 91) + "%",
          width: 2, background: palette.ink, boxShadow: "0 0 6px " + palette.accent,
          opacity: frame >= settled ? 1 : 0,
        }} />
      </div>
    </div>
  );
}

function Counter({
  panel, palette, duration,
}: { panel: TreatmentPanel; palette: TreatmentPalette; duration: number }) {
  const frame = usePanelFrame();
  const p = easeOut((frame - Math.min(5, duration * 0.12)) / Math.max(1, Math.min(10, duration * 0.24)));
  const value = panel.value !== null && Number.isFinite(panel.value)
    ? Math.max(0, Math.min(999999, Math.round(panel.value)))
    : null;
  return (
    <svg viewBox="0 0 600 340" width="100%" height="100%" aria-label={panel.label ?? undefined}>
      <circle cx="300" cy="164" r="122" fill={palette.accent + "22"} />
      <circle cx="300" cy="164" r="125" fill="none" stroke={palette.line} strokeWidth="12" />
      <circle cx="300" cy="164" r="125" fill="none" stroke={palette.accent} strokeWidth="14"
        pathLength="1" strokeDasharray="1" strokeDashoffset={1 - p}
        transform="rotate(-90 300 164)" strokeLinecap="round" />
      <text data-titan-treatment-value="" x="300" y="201" textAnchor="middle"
        fill={palette.ink} fontFamily={videoSans} fontWeight="850"
        fontSize={value !== null && value > 9999 ? 63 : 105}>
        {value === null ? "•" : Math.round(value * p)}
      </text>
      {panel.items[0] && (
        <text x="300" y="315" textAnchor="middle" fill={palette.muted}
          fontFamily={videoSans} fontWeight="700" fontSize="20">
          {panel.items[0].slice(0, 34)}
        </text>
      )}
    </svg>
  );
}

function Diagram({
  palette, duration, kind,
}: { palette: TreatmentPalette; duration: number; kind: "diagram" | "waveform" }) {
  const frame = usePanelFrame();
  const p = clamp01(frame / Math.max(duration - 1, 1));
  return (
    <svg viewBox="0 0 600 340" width="100%" height="100%" aria-hidden="true">
      <path d="M45 65v210h510 M45 223h510 M45 171h510 M45 119h510" fill="none"
        stroke={palette.line} strokeWidth="1.5" opacity=".65" />
      {kind === "waveform" ? list(54).map((i) => {
        const height = 13 + 112 *
          Math.abs(Math.sin(i * 1.59 + frame * 0.21) * Math.cos(i * 0.31 - frame * 0.07)) *
          (0.58 + 0.42 * Math.sin((i / 53) * Math.PI));
        const t = blockEnter(frame, i * duration * 0.003, duration * 0.34);
        return <rect key={i} x={55 + i * 9.25} y={170 - height * t / 2} width="5.9"
          height={height * t} ry="3" fill={i % 4 ? palette.accent : palette.second} />;
      }) : (
        <>
          <path d="M50 175 C65 175 66 175 83 175 L105 118 131 225 158 134 185 204 212 144 239 196 265 147 292 181 319 159 348 175 H545"
            fill="none" stroke={palette.accent} strokeWidth="7" strokeLinejoin="round" strokeLinecap="round"
            pathLength="1" strokeDasharray="1" strokeDashoffset={1 - easeOut(Math.min(1, p * 1.65))} />
          {list(12).map((i) => (
            <circle key={i} cx={78 + i * 40} cy={237 + Math.sin(i * 1.45 + p * 7) * 15}
              r={3 + i % 3} fill={palette.accent} opacity={0.16 + 0.31 * blockEnter(frame, i * 1.3, duration * 0.4)} />
          ))}
          <rect x={432 + Math.sin(p * Math.PI * 2) * 12} y={151 + Math.sin(p * Math.PI * 3) * 9}
            width="45" height="45" rx="11" fill={palette.second} stroke={palette.accent} strokeWidth="3"
            opacity={blockEnter(frame, duration * 0.34, duration * 0.24)} />
        </>
      )}
    </svg>
  );
}

function Panel({
  panel, media, palette, paletteName, box, duration, camera, energy, shine, holdShell = false,
}: {
  panel: TreatmentPanel;
  media?: ReactNode;
  palette: TreatmentPalette;
  paletteName?: SceneTreatment["palette"];
  box: Rect;
  duration: number;
  camera?: TreatmentCamera | null;
  energy: number;
  shine: number;
  holdShell?: boolean;
}) {
  const frame = usePanelFrame();
  const { fps } = useVideoConfig();
  const type = media ? "window" : panel.kind;
  const easeSeconds = paletteName === "paper" ? 0.54 : paletteName === "cream" ? 0.26 : 0.36;
  const t = holdShell ? 1 : blockEnter(frame, 2, Math.min(fps * easeSeconds, duration * 0.43));
  const introduction = Math.min(duration, fps * 4);
  const rows = panel.items.slice(0, 4);
  const chrome = Math.max(18, Math.round(Math.min(box.height * 0.105, box.width * 0.065)));
  const radius = Math.max(8, box.width * 0.024);
  const tilt = paletteName === "ink" ? -1.35 : paletteName === "acid" ? -0.55 : 0;
  const body = media ? media : type === "terminal" ? (
    <Terminal rows={rows} box={box} palette={palette} duration={introduction} />
  ) : type === "stack" ? (
    <Stack rows={rows} box={box} palette={palette} duration={introduction} />
  ) : type === "timeline" ? (
    <TimelinePanel rows={rows} box={box} palette={palette} duration={duration} />
  ) : type === "counter" ? (
    <Counter panel={panel} palette={palette} duration={duration} />
  ) : type === "diagram" || type === "waveform" ? (
    <Diagram palette={palette} duration={duration} kind={type} />
  ) : (
    <WindowRows rows={rows} box={box} palette={palette} duration={introduction} />
  );
  return (
    <div
      data-titan-treatment-panel={type}
      style={{
        ...absolute(box), color: palette.ink, opacity: 0.79 + 0.21 * t,
        scale: 0.955 + 0.045 * t + 0.018 * energy,
        translate: (paletteName === "paper" ? (1 - t) * box.width * 0.11 : 0) +
          "px " + (1 - t) * box.height * (paletteName === "paper" ? 0.02 : 0.093) + "px",
      }}
    >
      {paletteName === "acid" && (
        <>
          <div aria-hidden="true" style={{
            ...fill, inset: "4% -1% -3% 2%", rotate: "4deg",
            background: palette.line + "30", border: "1px solid " + palette.line + "ca", borderRadius: radius,
          }} />
          <div aria-hidden="true" style={{
            ...fill, inset: "-1% 2% 2% -2%", rotate: "-3deg",
            background: palette.surface, border: "1px solid " + palette.line, borderRadius: radius,
          }} />
        </>
      )}
      <div style={{
        ...fill, rotate: tilt + (1 - t) * (tilt ? 4 : 0) + "deg", overflow: "hidden",
        borderRadius: radius,
        background: palette.surface,
        boxShadow: (paletteName === "ink" ? "6px 7px 0 " + palette.accent + ", " : "") +
          "0 10px 32px #151d1940, 0 0 " + Math.round(34 * energy) + "px " + palette.accent + "8c",
        border: "1px solid " + (shine > 0 ? palette.accent : paletteName === "ink" ? "#f1f4eb" : palette.line),
        outline: shine ? Math.max(1, 4 * shine) + "px solid " + palette.accent + "80" : undefined,
      }}>
        <div style={{
          height: chrome, display: "flex", alignItems: "center", padding: "0 3.3%",
          gap: chrome * 0.24, color: palette.muted, borderBottom: "1px solid " + palette.line + "aa",
          font: "750 " + Math.max(9, Math.round(chrome * 0.46)) + "px/1 " + videoSans,
        }}>
          {list(3).map((i) => <i key={i} style={{
            width: chrome * 0.20, height: chrome * 0.20, borderRadius: "50%",
            background: i === 0 ? palette.accent : palette.line, flexShrink: 0,
          }} />)}
          <span style={{ marginLeft: "auto", maxWidth: "68%", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {panel.label ?? ""}
          </span>
        </div>
        <div style={{ ...fill, top: chrome, overflow: "hidden" }}>
          {camera ? <TreatmentCameraLayer camera={camera} duration={duration}>{body}</TreatmentCameraLayer> : body}
        </div>
      </div>
    </div>
  );
}

export function TreatmentStage({
  treatment, duration, index, count, title, titleText, media, panelClock,
}: {
  treatment: SceneTreatment;
  duration: number;
  index: number;
  count: number;
  title: ReactNode;
  titleText: string;
  media?: ReactNode;
  panelClock?: { offset: number; span: number; holdShell: boolean };
}) {
  const { width, height } = useVideoConfig();
  const g = geometryFor(width, height, treatment.palette, !!titleText.trim());
  const palette = paletteOf(treatment.palette);
  const cues = useCues(treatment, duration);
  const panel = treatment.panel ?? (media ? placeholder : null);
  const size = Math.round(g.base * (treatment.palette === "cream"
    ? 0.127
    : treatment.palette === "paper" || !treatment.palette
      ? 0.088 : 0.105));
  const glass = treatment.palette === "cream"
    ? "radial-gradient(ellipse at 5% 8%,#efcfbd80,transparent 52%),radial-gradient(ellipse at 96% 44%,#c9dca980,transparent 51%)"
    : "radial-gradient(ellipse at 50% 46%," + palette.accent +
      (treatment.palette === "acid" ? "3b" : treatment.palette === "paper" || !treatment.palette ? "16" : "0d") +
      ",transparent 61%)";
  return (
    <div
      data-titan-treatment-stage={treatment.palette ?? "paper"}
      style={{ ...fill, overflow: "hidden", color: palette.ink, background: glass + "," + palette.base }}
    >
      <div aria-hidden="true" style={{
        ...fill, pointerEvents: "none", opacity: 0.80,
        backgroundImage: "radial-gradient(circle," + palette.pattern + " 0.65px,transparent 0.95px)",
        backgroundSize: "4px 4px",
      }} />
      {treatment.progress && <Rails mode={treatment.progress} duration={duration} index={index} count={count} palette={palette} box={g.rail} />}
      {titleText.trim() && (
        <div style={{
          ...absolute(g.title), display: "flex", flexDirection: "column",
          justifyContent: g.wide ? "center" : "flex-start",
          textAlign: treatment.palette === "acid" && !g.wide ? "center" : "start",
        }}>
          <FitText
            text={titleText} width={g.title.width} height={g.title.height} size={size}
            style={{
              fontFamily: videoSans, fontWeight: 850, lineHeight: treatment.palette === "cream" ? 0.98 : 1.06,
              letterSpacing: "-.047em", whiteSpace: "pre-wrap",
              textTransform: treatment.palette === "cream" ? "uppercase" : undefined,
              scale: treatment.palette === "cream" ? "0.89 1" : undefined,
              transformOrigin: "left top",
            }}
          >
            {title}
          </FitText>
        </div>
      )}
      {panel && (
        <PanelOffset.Provider value={panelClock?.offset ?? 0}>
          <Panel panel={panel} media={media} palette={palette} paletteName={treatment.palette}
            box={g.panel} duration={panelClock?.span ?? duration} camera={treatment.camera}
            energy={cues.energy} shine={cues.shine} holdShell={panelClock?.holdShell} />
        </PanelOffset.Provider>
      )}
      {cues.callout && <Callout cue={cues.callout} palette={palette} box={g.callout} />}
    </div>
  );
}

// Keep a classic project classic when only a standalone cue is requested.
export function TreatmentAccents({
  treatment, duration, index, count,
}: { treatment: SceneTreatment; duration: number; index: number; count: number }) {
  const { width, height } = useVideoConfig();
  const g = geometryFor(width, height);
  const cues = useCues(treatment, duration);
  const palette = paletteOf("ink");
  return (
    <>
      {treatment.progress && <Rails mode={treatment.progress} duration={duration} index={index} count={count} palette={palette} box={g.rail} />}
      {!!(cues.energy || cues.shine) && (
        <div aria-hidden="true" style={{
          ...fill, opacity: Math.max(cues.energy * 0.55, cues.shine * 0.70),
          boxShadow: "inset 0 0 44px " + palette.accent + "8c", pointerEvents: "none",
        }} />
      )}
      {cues.callout && <Callout cue={cues.callout} palette={palette} box={g.callout} />}
    </>
  );
}
