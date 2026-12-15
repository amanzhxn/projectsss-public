import type { CSSProperties, ReactNode } from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { DirectorLook } from "./DirectorLook";
import { isLook, lookAccents } from "./look";
import { FitText } from "./typography";
import { videoSans, videoMono } from "./fonts";
import type { Scene } from "./model";

const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const clamp = (t: number) => Math.max(0, Math.min(1, t));
const enter = (frame: number, delay = 0, span = 12) =>
  1 - (1 - clamp((frame - delay) / span)) ** 3;
const box = (
  left: number,
  top: number,
  width: number,
  height: number,
): CSSProperties => ({ position: "absolute", left, top, width, height });
const shadow = "0 22px 58px #0a122323";
const green = "#b8dfcc",
  coral = "#ecae90",
  pine = "#133f33";
export const accents = {
  ...lookAccents,
  sticker: "#36dfac",
  pulse: "#d4f444",
  poster: "#bd652c",
  diagram: pine,
  screencast: "#ac8cff",
};

function Wave({ color, bar = false }: { color: string; bar?: boolean }) {
  const f = useCurrentFrame();
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        height: "100%",
        background: bar ? pine : undefined,
        borderRadius: 20,
        padding: bar ? 20 : 0,
      }}
    >
      {range(53).map((i) => (
        <i
          key={i}
          style={{
            background: i === 26 ? "white" : color,
            width: bar ? 6 : 4,
            borderRadius: 8,
            height:
              (i === 26
                ? 100
                : 10 +
                  75 *
                    Math.abs(
                      Math.sin(i * 1.54 + f * 0.14) *
                        Math.cos(i * 0.27 - f * 0.05),
                    )) + "%",
          }}
        />
      ))}
    </div>
  );
}

function Diagram({ index }: { index: number }) {
  const frame = useCurrentFrame();
  const p = enter(frame, 0, 30);
  switch (index % 5) {
    case 0:
      return (
        <div style={{ ...box(40, 35, 440, 245) }}>
          {range(7).map((i) => (
            <div
              key={i}
              style={{
                ...box(
                  i * 12 + 320 * (1 - enter(frame, i * 3, 16)),
                  i * 30,
                  402 - i * 9,
                  78,
                ),
                background: i % 2 ? green : "#f8f8ef",
                border: "2px solid #133f3322",
                borderRadius: 12,
                boxShadow: "0 8px 10px #10312311",
              }}
            >
              <div
                style={{
                  ...box(24, 14, 190 - i * 9, 5),
                  background: pine,
                  opacity: 0.7,
                }}
              />
            </div>
          ))}
        </div>
      );
    case 1:
      return (
        <svg width="100%" height="100%" viewBox="0 0 520 320">
          <path
            d="M40 270 L100 25 M480 270 L420 25"
            stroke="#82aa97"
            strokeWidth={3}
          />
          <path
            d="M40 270 C100 25 420 25 480 270"
            fill="none"
            stroke={pine}
            strokeWidth={7}
            pathLength="1"
            strokeDasharray="1"
            strokeDashoffset={1 - p}
          />
          {[
            [40, 270],
            [100, 25],
            [420, 25],
            [480, 270],
          ].map(([x, y]) => (
            <rect
              key={x}
              x={x - 8}
              y={y - 8}
              width={16}
              height={16}
              fill="white"
              stroke={pine}
              strokeWidth={3}
            />
          ))}
          <circle
            cx={40 + 180 * p + 780 * p * p - 520 * p * p * p}
            cy={270 - 735 * p * (1 - p)}
            r="17"
            fill={coral}
          />
        </svg>
      );
    case 2:
      return <Wave bar color={green} />;
    case 3:
      return (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(9,1fr)",
            gap: 20,
            padding: 15,
          }}
        >
          {range(45).map((i) => (
            <div
              key={i}
              style={{
                height: 32,
                background: [green, coral, pine][(i + (i % 2)) % 3],
                transform:
                  "rotate(" +
                  (frame * 1.6 + i * 21) +
                  "deg) scale(" +
                  enter(frame, (i % 9) * 2 + Math.floor(i / 9) * 3) *
                    (1 - i / 64) +
                  ")",
              }}
            />
          ))}
        </div>
      );
    default:
      return (
        <div style={{ background: pine, height: "100%", display: "flex" }}>
          {range(10).map((i) => (
            <div
              key={i}
              style={{
                width: "10%",
                background: i % 2 ? green : coral,
                height: 98 - (i + 1) * 7 * enter(frame, i * 2, 20) + "%",
              }}
            />
          ))}
        </div>
      );
  }
}

function Tracks({ poster, progress }: { poster: boolean; progress: number }) {
  const f = useCurrentFrame();
  if (poster)
    return (
      <div style={{ display: "flex", gap: 10 }}>
        {range(5).map((i) => (
          <div
            key={i}
            style={{
              background: "#e1edc8",
              border: "2px solid #abc38f",
              borderRadius: 9,
              padding: "26px 14px",
              flex: 1,
              opacity: enter(f, i * 6 + 5),
              transform: "translateY(" + 20 * (1 - enter(f, i * 6 + 5)) + "px)",
            }}
          >
            <div
              style={{ height: 9, borderRadius: 5, background: "#7d915c" }}
            />
          </div>
        ))}
      </div>
    );
  return (
    <div style={{ position: "relative", display: "grid", gap: 12 }}>
      {["#36dfac", "#ffcf4b", "#36dfac"].map((bg, i) => (
        <div key={i} style={{ height: 37, display: "flex", gap: 10 }}>
          {range(3).map((j) => (
            <div
              key={j}
              style={{
                flex: [3, 5, 2][(i + j) % 3],
                borderRadius: 7,
                background: bg,
                opacity: enter(f, 3 * i + j * 2),
              }}
            />
          ))}
        </div>
      ))}
      <div
        style={{
          position: "absolute",
          top: -14,
          bottom: -14,
          left: progress * 100 + "%",
          width: 4,
          background: "white",
          boxShadow: "0 0 8px #fff6",
        }}
      />
    </div>
  );
}

function Code({ light }: { light: boolean }) {
  const f = useCurrentFrame();
  return (
    <div style={{ padding: 36 }}>
      {range(7).map((i) => (
        <div
          key={i}
          style={{
            marginLeft: (i % 3) * 25,
            display: "flex",
            gap: 12,
            marginBottom: 22,
          }}
        >
          {range(3).map((j) => (
            <i
              key={j}
              style={{
                borderRadius: 6,
                height: 14,
                width: [88, 126, 68, 156][(i * 3 + j) % 4] * enter(f, i * 3, 9),
                background: [
                  light ? "#f6ad79" : "#ba97ff",
                  "#77dabc",
                  "#fbfaf1",
                ][j],
                opacity: j === 2 ? 0.66 : 1,
              }}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

type Props = {
  scene: Scene;
  title: ReactNode;
  captions: boolean;
  children: ReactNode;
  index: number;
  count: number;
  duration: number;
};
export function SceneStyle(props: Props) {
  const { scene, children, title } = props;
  const style = scene.style;
  if (isLook(style)) return <DirectorLook id={style} {...props} />;
  if (!style)
    return (
      <>
        {children}
        {title}
      </>
    );
  return <LegacySceneStyle {...props} style={style} />;
}

function LegacySceneStyle({
  scene,
  title,
  captions,
  children,
  index,
  count,
  duration,
  style,
}: Props & { style: NonNullable<Scene["style"]> }) {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const progress = frame / Math.max(1, duration - 1),
    t = enter(frame),
    code = style === "screencast",
    paper = style === "poster",
    lime = style === "pulse",
    diagram = style === "diagram";
  const accent = accents[style];
  const chapter = String(index + 1).padStart(2, "0");
  const media = scene.image || scene.video;
  const bg = lime
    ? "radial-gradient(ellipse 370px 530px at 50% 46%,#51630c 0%,#202604 47%,#080906 84%)"
    : diagram
      ? "#f3f4ec"
      : paper
        ? "radial-gradient(circle at 6% 24%,#ffdfce,transparent 32%),radial-gradient(circle at 90% 58%,#dcebc4,transparent 33%),#f7eddb"
        : code
          ? "#0e0e16"
          : "#131319";
  const dots = (
    <div style={{ display: "flex", gap: 8, padding: "18px 21px" }}>
      {range(3).map((i) => (
        <i
          key={i}
          style={{
            height: 11,
            width: 11,
            borderRadius: 10,
            background: diagram
              ? "#95b5a8"
              : ["#ff847e", "#ffcf4b", "#54d997"][i],
          }}
        />
      ))}
    </div>
  );
  const panel: CSSProperties = diagram
    ? box(96, 433, 528, 335)
    : lime
      ? box(169, 398, 382, 466)
      : paper
        ? box(66, 447, 588, 338)
        : code
          ? box(29, 64, 662, 658)
          : box(60, 383, 592, 388);
  const content = media ? (
    children
  ) : diagram ? (
    <Diagram index={index} />
  ) : lime ? (
    <div
      style={{
        fontSize: 208,
        letterSpacing: -20,
        paddingRight: 18,
        color: "#eff9c7",
        textAlign: "center",
        lineHeight: "448px",
      }}
    >
      {chapter}
    </div>
  ) : (
    <>
      {!paper && dots}
      <Code light={paper} />
      {code && (
        <div style={box(46, 385, 570, 166)}>
          <Tracks poster={false} progress={progress} />
        </div>
      )}
    </>
  );
  const text = scene.text.trim().replace(/\s+/g, " ");
  const size = Math.min(
    paper ? 76 : lime ? 67 : diagram ? 48 : 60,
    text.length > 62
      ? 26
      : text.length > 44
        ? 32
        : text.length > 30
          ? 38
          : text.length > 20
            ? 48
            : 78,
  );
  const labelTop = code ? 811 : diagram ? 244 : lime ? 125 : paper ? 175 : 118;
  const labelHeight = code
    ? 193
    : diagram
      ? 165
      : lime
        ? 242
        : paper
          ? 239
          : 208;
  const pulseRotation = index % 2 ? 1 : -1;
  // Keep the original portrait artwork pixel-for-pixel, but give legacy
  // projects a true two-column/stacked layout on the newer canvases.
  if (width !== 720 || height !== 1280) {
    const wide = width > height;
    const margin = Math.round(width * 0.076);
    const top = Math.round(height * 0.09);
    const areaHeight = Math.round(height * (captions ? 0.61 : 0.8));
    const areaWidth = width - 2 * margin;
    const gap = 28;
    const mediaWidth = wide ? Math.round(areaWidth * 0.48) : areaWidth;
    const mediaHeight = wide ? areaHeight : Math.round(areaHeight * 0.53);
    const titleWidth = wide ? areaWidth - mediaWidth - gap : areaWidth;
    const titleHeight = wide ? areaHeight : areaHeight - mediaHeight - gap;
    const nativeWidth = Number(panel.width),
      nativeHeight = Number(panel.height);
    const shrink = Math.min(
      mediaWidth / nativeWidth,
      mediaHeight / nativeHeight,
    );
    return (
      <AbsoluteFill
        style={{
          background: bg,
          fontFamily: videoSans,
          fontWeight: 800,
          color: paper ? "#231e18" : diagram ? pine : "#faf9f4",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            ...box(margin, top, mediaWidth, mediaHeight),
            background: diagram
              ? "#fcfcf5"
              : paper
                ? "#29251e"
                : lime
                  ? "#293309"
                  : "#191921",
            borderRadius: 20,
            overflow: "hidden",
            boxShadow: "0 8px 0 " + accent,
            transform: "translateY(" + (1 - t) * 20 + "px)",
          }}
        >
          {media ? (
            children
          ) : (
            <div
              style={{
                ...box(
                  (mediaWidth - nativeWidth * shrink) / 2,
                  (mediaHeight - nativeHeight * shrink) / 2,
                  nativeWidth,
                  nativeHeight,
                ),
                transformOrigin: "top left",
                transform: "scale(" + shrink + ")",
              }}
            >
              {content}
            </div>
          )}
        </div>
        <div
          style={{
            ...box(
              wide ? margin + mediaWidth + gap : margin,
              wide ? top : top + mediaHeight + gap,
              titleWidth,
              titleHeight,
            ),
            display: "flex",
            alignItems: "center",
            fontFamily: code ? videoMono : undefined,
            lineHeight: 1.1,
            letterSpacing: code ? 0 : "-.03em",
            textTransform: paper || lime ? "uppercase" : undefined,
          }}
        >
          <FitText
            text={scene.text}
            width={titleWidth}
            height={titleHeight}
            size={code ? 48 : 58}
          >
            {title}
          </FitText>
        </div>
      </AbsoluteFill>
    );
  }
  const labelWidth = diagram ? 528 : code ? 590 : 608;
  return (
    <AbsoluteFill
      style={{
        overflow: "hidden",
        background: bg,
        color: paper ? "#231e18" : diagram ? pine : "#faf9f4",
        fontFamily: videoSans,
        fontWeight: 800,
      }}
    >
      {diagram && (
        <div
          style={{
            ...box(54, 160, 612, 668),
            background: "#fcfcf5",
            border: "2px solid #e4e5d9",
            boxShadow: shadow,
            borderRadius: 26,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              background: "#eff2e8",
              borderRadius: "26px 26px 0 0",
              fontSize: 18,
              height: 50,
            }}
          >
            {dots} {chapter} / {String(count).padStart(2, "0")}
          </div>
        </div>
      )}
      {lime && (
        <>
          <div style={{ ...box(60, 69, 600, 16), display: "flex", gap: 9 }}>
            {range(count).map((i) => (
              <div
                key={i}
                style={{ flex: 1, height: 6, background: "#ffffff2c" }}
              >
                <div
                  style={{
                    width:
                      (i < index ? 100 : i === index ? progress * 100 : 0) +
                      "%",
                    height: "100%",
                    background: accent,
                  }}
                />
              </div>
            ))}
          </div>
          {[-1, 1].map((dir) => (
            <div
              key={dir}
              style={{
                ...panel,
                background: dir === pulseRotation ? "#eff0e4" : "#22241b",
                borderRadius: 38,
                border: "2px solid #ffffff30",
                transform:
                  "translate(" +
                  dir * 109 * t +
                  "px,26px) rotate(" +
                  dir * 12 * t +
                  "deg)",
                boxShadow: shadow,
              }}
            />
          ))}
          <div style={box(107, 921, 506, 66)}>
            <Wave color="#e5e9da" />
          </div>
        </>
      )}
      {paper && (
        <div
          style={{
            ...box(66, 113, 126, 40),
            borderRadius: 28,
            background: "#28241e",
            color: "#fcf0dc",
            textAlign: "center",
            fontSize: 23,
            lineHeight: "40px",
          }}
        >
          ●　{chapter}
        </div>
      )}
      {style === "sticker" && (
        <div
          style={{
            ...panel,
            borderRadius: 20,
            background: accent,
            transform: "translate(12px,14px) rotate(-2deg)",
          }}
        />
      )}
      <div
        style={{
          ...panel,
          overflow: "hidden",
          background: diagram
            ? "transparent"
            : paper
              ? "#29251e"
              : lime
                ? "linear-gradient(150deg,#576412,#0b0e05 80%)"
                : "#191921",
          border:
            diagram || paper
              ? "none"
              : code
                ? "2px solid #494665"
                : "5px solid #ffffffdd",
          borderRadius: lime ? 35 : 19,
          boxShadow: diagram ? "none" : shadow,
          transform:
            "translateY(" +
            (1 - t) * 52 +
            "px) scale(" +
            (0.93 + 0.07 * t) +
            ") rotate(" +
            (style === "sticker" ? -2 : 0) +
            "deg)",
        }}
      >
        {content}
      </div>
      {(paper || style === "sticker") && (
        <div style={box(67, 836, 586, 150)}>
          <Tracks poster={paper} progress={progress} />
        </div>
      )}
      {style === "sticker" && (
        <div
          style={{
            ...box(489, 338, 145, 54),
            background: "#ffcf4b",
            color: "#15151a",
            fontSize: 31,
            textAlign: "center",
            borderRadius: 10,
            transform: "rotate(4deg) scale(" + enter(frame, 5) + ")",
          }}
        >
          ✦　{chapter}
        </div>
      )}
      {code && (
        <>
          <div
            style={{
              ...box(35, 755, 650, 270),
              border: "2px solid #494665",
              background: "#15151c",
              borderRadius: 19,
            }}
          />
          <div
            style={{
              ...box(60, 775, 570, 32),
              font: "bold 25px monospace",
              color: "#ff9d62",
            }}
          >
            &gt;_　{chapter} / {count}
          </div>
          <div style={{ ...box(60, 1045, 600, 14), display: "flex", gap: 8 }}>
            {range(count).map((i) => (
              <div
                key={i}
                style={{
                  flex: 1,
                  height: 11,
                  background:
                    i === index ? "#ff9d62" : i < index ? accent : "#393443",
                  borderRadius: 5,
                }}
              />
            ))}
          </div>
        </>
      )}
      <div
        style={{
          ...box(
            code ? 65 : diagram ? 94 : 56,
            labelTop,
            labelWidth,
            labelHeight,
          ),
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          fontSize: size,
          lineHeight: 1.08,
          letterSpacing: code ? 0 : "-.035em",
          textTransform: paper || lime ? "uppercase" : undefined,
          fontFamily: code ? videoMono : undefined,
          textAlign: lime ? "center" : "left",
          overflowWrap: "anywhere",
          whiteSpace: "normal",
          transform: paper ? "scaleX(.84)" : undefined,
          transformOrigin: "left center",
        }}
      >
        <FitText
          text={scene.text}
          width={labelWidth}
          height={labelHeight}
          size={size}
        >
          {title}
        </FitText>
      </div>
    </AbsoluteFill>
  );
}
