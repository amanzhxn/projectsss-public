import type { CSSProperties, ReactNode } from "react";
import {
  AbsoluteFill,
  Easing,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import presets from "./presets.json";
import {
  videoSans as sans,
  videoSerif as serif,
  videoMono as mono,
} from "./fonts";
import { framePlan, type Box, type Look } from "./look";
import { FitText } from "./typography";
import { TreatmentCameraLayer } from "./TreatmentStage";
import type { Scene } from "./model";

type LookProps = {
  id: Look;
  scene: Scene;
  children: ReactNode;
  title: ReactNode;
  index: number;
  count: number;
  duration: number;
  captions: boolean;
};

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
const reveal = Easing.bezier(0.21, 0.74, 0.19, 1);
const slot = (box: Box): CSSProperties => ({ ...box, position: "absolute" });

// All camera moves are deterministic functions of the scene-local frame.
// The transform is applied to one media element: no duplicated video/audio.
function Camera({
  id,
  index,
  duration,
  children,
}: Pick<LookProps, "id" | "index" | "duration" | "children">) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const progress = frame / Math.max(1, duration - 1);
  const t = interpolate(
    frame,
    [0, Math.min(fps * 0.66, duration * 0.36)],
    [0, 1],
    { ...clamp, easing: reveal },
  );
  const direction = index % 2 ? -1 : 1;
  const effect: CSSProperties = {};
  switch (presets[id].camera) {
    case "dolly":
      if (id === "precision") {
        effect.scale = 0.91 + 0.09 * t;
      } else {
        effect.scale = 1.03 + 0.09 * (direction > 0 ? progress : 1 - progress);
        effect.translate = direction * (progress - 0.5) * 2 + "%";
      }
      break;
    case "pull":
      effect.scale = 1.15 - 0.13 * progress;
      effect.filter = "sepia(.22) saturate(.83) contrast(1.06)";
      break;
    case "punch":
      effect.scale = 1.02 + 0.17 * (1 - t) + 0.035 * progress;
      effect.rotate = direction * 1.1 * (1 - t) + "deg";
      break;
    case "slice":
      effect.clipPath =
        "polygon(0 0," +
        (25 + 100 * t) +
        "% 0," +
        (5 + 95 * t) +
        "% 100%,0 100%)";
      effect.scale = 1 + 0.07 * (1 - t);
      break;
    case "slide":
      effect.clipPath =
        direction === 1
          ? "inset(0 " + 65 * (1 - t) + "% 0 0)"
          : "inset(0 0 0 " + 65 * (1 - t) + "%)";
      break;
    case "scan":
      effect.clipPath = "inset(0 0 " + (1 - t) * 82 + "% 0)";
      break;
    case "iris":
      effect.clipPath = "inset(0 " + (1 - t) * 39 + "%)";
      effect.scale = 1.06 - 0.05 * progress;
      break;
    case "orbit":
      effect.translate =
        Math.cos(progress * Math.PI * 2) * 1.5 +
        "% " +
        Math.sin(progress * Math.PI * 2) * 1.5 +
        "%";
      effect.scale = 1.04;
      break;
    case "lift": {
      const settle = spring({
        frame,
        fps,
        config: { stiffness: 108, damping: 17 },
        durationInFrames: Math.min(
          Math.round(fps * 0.75),
          Math.ceil(duration * 0.5),
        ),
      });
      effect.translate = "0 " + (1 - settle) * 14 + "%";
      effect.scale = 0.9 + 0.1 * settle;
      if (id === "storytelling")
        effect.rotate = direction * 3.2 * (1 - settle) + "deg";
      break;
    }
  }
  return <AbsoluteFill style={effect}>{children}</AbsoluteFill>;
}

// An original graphic study for a script with no source footage.
// No stock images, fake quotes, made-up charts or placeholder UI are injected.
function Illustration({
  id,
  index,
  duration,
}: Pick<LookProps, "id" | "index" | "duration">) {
  const f = useCurrentFrame();
  const p = f / Math.max(1, duration - 1);
  const { canvas, ink, accent, layout } = presets[id];
  const drift = index % 2 ? 1 - p : p;
  if (layout === "bleed") {
    return (
      <svg
        viewBox="0 0 720 900"
        width="100%"
        height="100%"
        preserveAspectRatio="xMidYMid slice"
      >
        <rect width="720" height="900" fill={canvas} />
        <circle
          cx={index % 2 ? 210 : 510}
          cy={310 - 38 * drift}
          r={150 + 55 * drift}
          fill={accent}
          opacity={0.73}
        />
        {[0, 1, 2, 3].map((i) => (
          <path
            key={i}
            fill={canvas}
            stroke={accent}
            strokeOpacity={0.19}
            strokeWidth={2}
            transform={
              "translate(" + (-140 + 70 * drift * (i + 1)) + " " + i * 88 + ")"
            }
            d="M-400 490 Q-220 130 120 346 T600 337 Q730 219 1200 320 V960 H-400 Z"
          />
        ))}
      </svg>
    );
  }
  if (layout === "split") {
    return (
      <svg
        viewBox="0 0 560 380"
        width="100%"
        height="100%"
        preserveAspectRatio="xMidYMid slice"
      >
        <rect width="560" height="380" fill={ink} opacity={0.055} />
        {Array.from({ length: 9 }, (_, i) => {
          const t = interpolate(
            f,
            [i * 0.64, Math.min(22, duration * 0.55) + i * 0.64],
            [0, 1],
            { ...clamp, easing: reveal },
          );
          return (
            <path
              key={i}
              stroke={i === 4 ? ink : accent}
              strokeWidth={i === 4 ? 7 : 3}
              strokeOpacity={0.52 + 0.04 * i}
              d={
                "M-30 " +
                (80 + i * 36) +
                " Q100 " +
                (350 - 28 * i) +
                " 272 160 T610 " +
                (80 + i * 35)
              }
              fill="none"
              pathLength={1}
              strokeDasharray={1}
              strokeDashoffset={1 - t}
            />
          );
        })}
        <circle
          cx={280 + 64 * Math.sin(p * 3.14)}
          cy={160 - 35 * p}
          r={34}
          fill={accent}
        />
      </svg>
    );
  }
  if (id === "storytelling" || id === "precision") {
    return (
      <svg viewBox="0 0 440 380" width="100%" height="100%">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <rect
            key={i}
            x={112}
            y={59}
            width={216}
            height={252}
            rx={id === "precision" ? 42 : 2}
            transform={"rotate(" + (i - 2.5) * (5 + 10 * drift) + " 220 190)"}
            fill={i === 5 ? ink : canvas}
            stroke={accent}
            strokeWidth={2}
          />
        ))}
        <path
          d="M171 189 H269 M220 140 V238"
          stroke={canvas}
          strokeWidth={6}
          transform={"rotate(" + (45 + drift * 45) + " 220 189)"}
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 460 380" width="100%" height="100%">
      {Array.from({ length: id === "motion" ? 12 : 6 }, (_, i) => (
        <ellipse
          key={i}
          cx={230}
          cy={190}
          rx={157}
          ry={48 + 16 * Math.sin(i * 0.43 + drift * 4)}
          stroke={i % 3 ? ink : accent}
          strokeWidth={id === "luxury" ? 1.5 : 3}
          fill="none"
          opacity={0.96 - i * 0.045}
          transform={
            "rotate(" +
            (i * (id === "motion" ? 15 : 30) +
              drift * (id === "motion" ? 100 : 30)) +
            " 230 190)"
          }
        />
      ))}
      <circle
        cx={230}
        cy={190}
        r={27 + 8 * Math.cos(p * Math.PI * 2)}
        fill={accent}
      />
    </svg>
  );
}

function Trim({
  id,
  index,
  count,
  duration,
  media,
}: Pick<LookProps, "id" | "index" | "count" | "duration"> & { media: Box }) {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const { accent, ink } = presets[id];
  const t = interpolate(frame, [0, Math.min(24, duration * 0.42)], [0, 1], {
    ...clamp,
    easing: reveal,
  });
  if (id === "film")
    return (
      <AbsoluteFill
        style={{
          boxShadow: "inset 0 0 0 14px #211912, inset 0 0 70px #120a06b0",
          background: "linear-gradient(115deg,#e8995922,transparent 32%)",
        }}
      />
    );
  if (id === "vhs")
    return (
      <AbsoluteFill
        style={{
          background:
            "repeating-linear-gradient(0deg,#0001 0 1px,transparent 1px 5px)",
          boxShadow: "inset 0 0 68px #07051e66",
        }}
      />
    );
  if (id === "futuristic")
    return (
      <div style={{ ...slot(media), border: "1px solid " + accent + "70" }}>
        <div
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: 18 + 82 * t + "%",
            height: 2,
            background: accent,
            boxShadow: "0 0 15px " + accent,
          }}
        />
      </div>
    );
  if (id === "luxury")
    return (
      <div
        style={{
          ...slot(media),
          outline: "1px solid " + accent,
          outlineOffset: 9,
          opacity: t * 0.72,
        }}
      />
    );
  if (id === "educational" || id === "editorial") {
    return (
      <div
        style={{
          position: "absolute",
          left: media.left,
          top: media.top,
          font: "700 28px/1 " + sans,
          color: presets[id].canvas,
          background: id === "educational" ? accent : ink,
          padding: "13px 16px",
          clipPath: "inset(0 " + (1 - t) * 100 + "% 0 0)",
        }}
      >
        {String(index + 1).padStart(2, "0")}{" "}
        {count > 1 && id === "educational"
          ? "/ " + String(count).padStart(2, "0")
          : null}
      </div>
    );
  }
  if (id === "kinetic" || id === "social" || id === "corporate") {
    const left = width * 0.077;
    return (
      <div
        style={{
          position: "absolute",
          top: height * 0.059,
          left,
          width: width * 0.846,
          display: "flex",
          gap: 8,
        }}
      >
        {Array.from({ length: count }, (_, i) => (
          <div
            key={i}
            style={{
              height: id === "corporate" ? 4 : 7,
              flex: 1,
              background: accent + "38",
            }}
          >
            <div
              style={{
                height: "100%",
                background: accent,
                width:
                  i < index
                    ? "100%"
                    : i === index
                      ? Math.max(0.04, frame / Math.max(1, duration - 1)) *
                          100 +
                        "%"
                      : 0,
              }}
            />
          </div>
        ))}
      </div>
    );
  }
  return null;
}

export function DirectorLook({
  id,
  scene,
  title,
  children,
  index,
  count,
  duration,
  captions,
}: LookProps) {
  const { width, height } = useVideoConfig();
  const style = presets[id];
  const hasText = !!scene.text.trim();
  const hasMedia = !!(scene.image || scene.video);
  const { label, media, gravity, align, size } = framePlan(
    id,
    width,
    height,
    hasText,
    hasMedia,
    captions,
    index,
  );
  const bleed = style.layout === "bleed";
  const head = gravity === "flex-start";
  const photoCaption = id === "tiktok" || id === "ugc";
  const face =
    id === "vhs" || id === "futuristic"
      ? mono
      : (["luxury", "editorial", "storytelling", "film"] as Look[]).includes(id)
        ? serif
        : sans;
  const pad = photoCaption ? 16 : 0;
  const showMedia =
    hasMedia || (id !== "minimalist" && style.layout !== "type") || !hasText;
  const original = hasMedia ? children : <Illustration id={id} duration={duration} index={index} />;
  const camera = scene.treatment?.camera;
  return (
    <AbsoluteFill
      style={{
        background: style.canvas,
        color: style.ink,
        fontFamily: sans,
        overflow: "hidden",
      }}
    >
      {showMedia && (
        <div
          style={{
            ...slot(media),
            overflow: "hidden",
            background: style.canvas,
            borderRadius: id === "showcase" ? 40 : id === "precision" ? 24 : 0,
            boxShadow:
              id === "storytelling" ? "0 15px 36px #48221522" : undefined,
          }}
        >
          {camera
            ? <TreatmentCameraLayer camera={camera} duration={duration}>{original}</TreatmentCameraLayer>
            : <Camera id={id} index={index} duration={duration}>{original}</Camera>}

        </div>
      )}
      {bleed && hasText && !photoCaption && (
        <AbsoluteFill
          style={{
            background:
              "linear-gradient(to " +
              (head ? "bottom" : "top") +
              ",rgba(0,0,0,.82) 0%,rgba(0,0,0,.72) " +
              Math.min(
                87,
                (100 * (head ? label.top + label.height : height - label.top)) /
                  height,
              ) +
              "%,transparent 96%)",
          }}
        />
      )}
      <Trim
        id={id}
        index={index}
        count={count}
        duration={duration}
        media={media}
      />
      {hasText && (
        <div
          style={{
            ...slot(label),
            display: "flex",
            flexDirection: "column",
            justifyContent: gravity,
            textAlign:
              align === "left" ? "start" : align === "right" ? "end" : "center",
          }}
        >
          <FitText
            text={scene.text}
            width={label.width - 2 * pad}
            height={label.height - 2 * pad}
            size={size}
            style={{
              boxSizing: "content-box",
              fontFamily: face,
              fontWeight:
                face === serif
                  ? 500
                  : id === "minimalist" || id === "precision"
                    ? 600
                    : 800,
              letterSpacing:
                face === mono
                  ? "0"
                  : id === "luxury"
                    ? ".02em"
                    : face === serif
                      ? "-.035em"
                      : "-.047em",
              lineHeight: face === mono ? 1.15 : id === "kinetic" ? 1.03 : 1.11,
              textShadow:
                bleed && !photoCaption ? "0 2px 14px #0008" : undefined,
              background: photoCaption ? style.canvas + "eb" : undefined,
              borderRadius: photoCaption ? 14 : 0,
              padding: pad,
            }}
          >
            {title}
          </FitText>
        </div>
      )}
    </AbsoluteFill>
  );
}
