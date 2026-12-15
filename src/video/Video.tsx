import { SceneStyle, accents } from "./SceneStyle";
import { FrameDiagnostics } from "./FrameDiagnostics";
import { TreatmentAccents, TreatmentCameraLayer, TreatmentStage } from "./TreatmentStage";
import { geometryFor, hasStage, paletteOf, panelClocks } from "./treatment";
import { fitMedia, isLook } from "./look";
import { FitText } from "./typography";
import { videoFontsReady, videoSans, kazakhRange } from "./fonts";
import presets from "./presets.json";
import { captionPages, pageAt } from "./caption-pages";
import type { Project } from "./model";
import { useMemo, useEffect, useState } from "react";
import { Audio, Video } from "@remotion/media";
import {
  AbsoluteFill,
  Easing,
  Img,
  interpolate,
  Sequence,
  staticFile,
  useCurrentFrame,
  useDelayRender,
  useVideoConfig,
} from "remotion";
import {
  durationOf,
  frames,
  soundDuration,
  timeline,
  ink,
  defaultTitle,
  type Scene,
  type AudioClip,
} from "./model";

export type VideoProps = Pick<
  Project,
  "captions" | "captionStyle" | "format"
> & {
  diagnostics?: boolean;
  scenes: Scene[];
  audio?: AudioClip | null;
  mediaOrigin?: string;
};

const assetUrl = (url: string, origin?: string) =>
  origin
    ? url.startsWith("/files/")
      ? origin + url
      : new URL(url, origin).href
    : url;

function Fade({ duration, depth = 1, color = "#000" }: {
  duration: number; depth?: number; color?: string;
}) {
  const frame = useCurrentFrame();
  const edge = Math.min(7, Math.floor(duration / 3));
  return (
    <AbsoluteFill
      style={{
        backgroundColor: color,
        opacity: interpolate(
          frame,
          [0, edge, duration - edge - 1, duration - 1],
          [depth, 0, 0, depth],
          {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
            easing: depth < 1 ? Easing.inOut(Easing.quad) : undefined,
          },
        ),
      }}
    />
  );
}

function VideoFont({ src, fallback }: { src: string; fallback: string }) {
  const { delayRender, continueRender } = useDelayRender();
  const [handle] = useState(() => delayRender("Шрифт титров"));
  useEffect(() => {
    videoFontsReady().then(
      () => continueRender(handle),
      () => continueRender(handle),
    );
    return () => continueRender(handle);
  }, [handle, continueRender, src, fallback]);
  return (
    <style>{`@font-face{font-family:TitanManrope;src:url("${src}") format("truetype");font-weight:200 800;font-display:block}
      @font-face{font-family:TitanKazakh;src:url("${fallback}") format("woff");font-weight:500 900;unicode-range:${kazakhRange};font-display:block}`}</style>
  );
}

function useEntryProgress(durationInFrames: number) {
  return interpolate(useCurrentFrame(), [0, durationInFrames], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const stillEasing = Easing.bezier(0.22, 0.67, 0.19, 1);

function Title({ scene, staged = false }: { scene: Scene; staged?: boolean }) {
  const frame = useCurrentFrame();
  const progress = useEntryProgress(11);
  const text = scene.text.trim();
  const words = useMemo(() => text.split(/(\s+)/u), [text]);
  const typeable = useMemo(
    () =>
      scene.style === "screencast"
        ? Array.from(graphemes.segment(text), ({ segment }) => segment)
        : [],
    [scene.style, text],
  );
  const palette = isLook(scene.style) ? presets[scene.style] : null;
  const motion = scene.motion ?? palette?.motion ?? "still";
  const rightToLeft = /[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(
    text.match(/\p{Letter}/u)?.[0] ?? "",
  );
  const count = Math.ceil(words.length / 2);
  const accent = staged
    ? paletteOf(scene.treatment?.palette).accent
    : scene.style ? accents[scene.style] : undefined;
  if (!text) return null;
  if (motion === "words" && !typeable.length) {
    const span = Math.min(
      32,
      frames(scene.duration) * 0.38,
      Math.max(0, count - 1) * 5,
    );
    return (
      <div data-titan-title="">
        {words.map((word, i) => {
          if (i % 2) return word; // Keep typed line breaks, leading punctuation and spaces.
          const before = frame - (i / 2 / Math.max(1, count - 1)) * span;
          const t = stillEasing(Math.min(1, Math.max(0, (before + 0.6) / 8)));
          return (
            <span
              key={i}
              data-title-word=""
              style={{
                maxWidth: "100%",
                display: "inline-block",
                opacity: staged ? 0.48 + 0.52 * t : t,
                translate: "0 " + (staged ? 5 : 18) * (1 - t) + "px",
                scale: (staged ? 0.98 : 0.93) + (staged ? 0.02 : 0.07) * t,
                color:
                  i === words.length - 1 && count > 1
                    ? accent
                    : undefined,
              }}
            >
              {word}
            </span>
          );
        })}
      </div>
    );
  }
  const t = stillEasing(progress);
  const emphatic =
    (staged ? scene.treatment?.palette === "cream" : scene.style) &&
    scene.style !== "screencast" &&
    scene.style !== "diagram" &&
    count > 1;
  const finalWord = words.at(-1);
  const line = typeable.length
    ? typeable
        .slice(
          0,
          Math.ceil(
            ((frame + 1) * typeable.length) /
              Math.min(30, frames(scene.duration) * 0.42),
          ),
        )
        .join("")
    : text;
  return (
    <div
      data-titan-title=""
      style={
        motion === "slam"
          ? {
              scale: interpolate(
                progress,
                [0, 0.4, 0.7, 1],
                [1.115, 0.964, 1.019, 1],
              ),
              opacity: Math.min(1, (staged ? 0.78 : 0.45) + progress * 4),
            }
          : motion === "focus"
            ? {
                filter: "blur(" + (staged ? 1.2 : 7) * (1 - t) + "px)",
                opacity: staged ? 0.78 + 0.22 * t : t,
                scale: 1 + (staged ? 0.027 : 0.083) * (1 - t),
              }
            : motion === "rise"
              ? {
                  translate: "0 " + (staged ? 7 : 21) * (1 - t) + "px",
                  opacity: staged ? 0.82 + 0.18 * t : t,
                }
              : motion === "pop"
                ? {
                    scale: (staged ? 0.95 : 0.87) + (staged ? 0.05 : 0.13) * t + 0.071 * Math.sin(Math.PI * t),
                    opacity: staged ? 0.75 + 0.25 * t : t,
                  }
                : motion === "reveal"
                  ? {
                      clipPath: rightToLeft
                        ? "inset(-3% -3% -3% " + (1 - t) * (staged ? 38 : 100) + "%)"
                        : "inset(-3% " + (1 - t) * (staged ? 38 : 100) + "% -3% -3%)",
                    }
                  : {}
      }
    >
      {emphatic ? (
        <>
          {words.slice(0, -1).join("")}
          <span style={{ color: accent }}>{finalWord}</span>
        </>
      ) : (
        line
      )}
    </div>
  );
}

function Wipe({ scene, index }: { scene: Scene; index: number }) {
  const progress = useEntryProgress(9);
  const look = isLook(scene.style) ? presets[scene.style] : null;
  const treatmentPalette = hasStage(scene.treatment) ? paletteOf(scene.treatment?.palette) : null;
  const palette = treatmentPalette
    ? { accent: treatmentPalette.accent, canvas: treatmentPalette.base }
    : look;
  if (!palette)
    return (
      <AbsoluteFill
        style={{ background: "#000", translate: progress * 100 + "% 0" }}
      />
    );
  // The slanted edge always leaves incoming detail visible. At frame 9 the
  // mask is entirely outside the frame; it never animates via browser time.
  const t = stillEasing(progress);
  const leading = 9 + 103 * t;
  const top = leading + 10;
  const bottom = leading - 10;
  const x = (x: number) => (index % 2 ? 100 - x : x);
  const panel = (shift: number) => {
    const end = index % 2 ? 0 : 100;
    return `polygon(${x(top - shift)}% 0, ${end}% 0, ${end}% 100%, ${x(bottom - shift)}% 100%)`;
  };
  return (
    <>
      <AbsoluteFill
        style={{ background: palette.accent + "b8", clipPath: panel(0.9) }}
      />
      <AbsoluteFill
        style={{ background: palette.canvas + "f0", clipPath: panel(0) }}
      />
    </>
  );
}
function Subtitles({
  captions,
  captionStyle,
  scenes,
}: Pick<VideoProps, "captions" | "captionStyle" | "scenes">) {
  const frame = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const ms = (frame * 1000) / fps;
  const shots = useMemo(() => timeline(scenes), [scenes]);
  const scene = shots.find((s) => frame < s.start + s.duration)?.scene;
  const style = scene?.style;
  const pages = useMemo(
    () =>
      captionPages(
        captions ?? [],
        shots.map((s) => ((s.start + s.duration) * 1000) / fps),
      ),
    [captions, shots, fps],
  );
  const page = pageAt(pages, ms);
  if (!page || captionStyle === "off") return null;
  if (hasStage(scene?.treatment)) {
    const palette = paletteOf(scene?.treatment?.palette);
    const g = geometryFor(width, height, scene?.treatment?.palette);
    const size = Math.round(g.base * 0.047);
    const chip = palette.caption === "chip";
    const captionInk = palette.caption === "bare" ? palette.ink : "#fffef5";
    const xPad = chip ? Math.round(g.base * 0.017) : 4;
    const yPad = chip ? Math.round(g.base * 0.009) : 2;
    return (
      <AbsoluteFill style={{ pointerEvents: "none" }}>
        <div style={{
          position: "absolute", ...g.caption, display: "flex",
          alignItems: "center", justifyContent: "center",
        }}>
          <div data-titan-caption="" data-titan-treatment-subtitle={palette.caption} style={{
            maxWidth: g.caption.width, boxSizing: "border-box",
            borderRadius: chip ? 12 : 0,
            backgroundColor: chip ? "#18251d" : undefined,
            padding: yPad + "px " + xPad + "px",
            color: captionInk, textAlign: "center",
            textShadow: palette.caption === "word" ? "0 1px 5px #0009" : undefined,
            font: "800 " + size + "px/1.2 " + videoSans,
            whiteSpace: "pre-wrap", overflowWrap: "anywhere",
          }}>
            <FitText
              text={page.text}
              width={Math.min(g.caption.width - xPad * 2, Math.max(
                size * 2, Math.ceil(Array.from(page.text).length * size * 0.67),
              ))}
              height={g.caption.height - yPad * 2}
              size={size}
              style={{ lineHeight: 1.22 }}
            >
              {page.tokens.map((token, i) => {
                const active = captionStyle !== "plain" && ms >= token.fromMs && ms < token.toMs;
                return <span key={i} style={{
                  color: active
                    ? palette.caption === "word" ? palette.accentInk
                      : palette.caption === "bare" ? palette.accent : "#dfef9f"
                    : undefined,
                  background: active && palette.caption === "word" ? palette.second : undefined,
                  borderRadius: active && palette.caption === "word" ? 4 : undefined,
                  textShadow: active && palette.caption === "word" ? "none" : undefined,
                }}>{token.text}</span>;
              })}
            </FitText>
          </div>
        </div>
      </AbsoluteFill>
    );
  }
  const widthLimit = Math.floor(width * 0.83);
  const heightLimit = Math.floor(height * 0.165);
  const legacyPortrait = style && !isLook(style) && height === 1280;
  const activeLook = isLook(style) ? presets[style] : null;
  return (
    <AbsoluteFill
      style={{
        alignItems: "center",
        justifyContent: "flex-end",
        paddingBottom: legacyPortrait ? 107 : Math.round(height * 0.088),
        boxSizing: "border-box",
      }}
    >
      <div
        data-titan-caption=""
        style={{
          maxWidth: widthLimit,
          boxSizing: "border-box",
          textAlign: "center",
          backgroundColor: activeLook
            ? activeLook.canvas
            : style === "poster"
              ? "#faf0de"
              : style === "diagram"
                ? "#133f33"
                : "#121217",
          color: activeLook?.ink ?? (style === "poster" ? "#231e18" : "white"),
          borderRadius: 18,
          padding: "10px 22px",
          font: "800 42px/1.22 " + videoSans,
          whiteSpace: "pre-wrap",
          overflowWrap: "anywhere",
        }}
      >
        <FitText
          text={page.text}
          width={Math.min(
            widthLimit - 44,
            Math.max(146, Math.ceil(Array.from(page.text).length * 31)),
          )}
          height={
            legacyPortrait ? Math.min(100, heightLimit - 20) : heightLimit - 20
          }
          size={height <= 720 ? 34 : 42}
          style={{ lineHeight: 1.16 }}
        >
          {page.tokens.map((token, i) => (
            <span
              key={i}
              style={{
                color:
                  captionStyle !== "plain" &&
                  ms >= token.fromMs &&
                  ms < token.toMs
                    ? (activeLook?.accent ??
                      (style === "sticker"
                        ? "#ffcf4b"
                        : style === "poster"
                          ? "#8c3b14"
                          : style === "screencast"
                            ? "#ff9d62"
                            : style === "diagram"
                              ? "#b8dfcc"
                              : "#d5ff66"))
                    : undefined,
              }}
            >
              {token.text}
            </span>
          ))}
        </FitText>
      </div>
    </AbsoluteFill>
  );
}
export function TitanVideo({
  scenes,
  audio,
  mediaOrigin,
  captions,
  captionStyle,
  diagnostics,
}: VideoProps) {
  const { width, height, fps } = useVideoConfig();
  const shots = useMemo(() => timeline(scenes), [scenes]);
  const clocks = useMemo(() => panelClocks(shots), [shots]);
  const audioFrames = audio ? soundDuration(audio, durationOf(scenes)) : 0;
  return (
    <AbsoluteFill
      data-titan-frame=""
      style={{ backgroundColor: "#000", overflow: "hidden" }}
    >
      <VideoFont
        src={mediaOrigin ? staticFile("Manrope.ttf") : "/Manrope.ttf"}
        fallback={
          mediaOrigin ? staticFile("TitanKazakh.woff") : "/TitanKazakh.woff"
        }
      />
      {shots.map(({ scene, start, duration }, index) => {
        const reserveSpeech =
          captionStyle !== "off" &&
          !!captions?.some(
            (c) =>
              !!c.text.trim() &&
              c.endMs * fps > start * 1000 &&
              c.startMs * fps < (start + duration) * 1000,
          );
        const staged = hasStage(scene.treatment);
        const objectFit = staged
          ? "contain"
          : fitMedia(scene.style, !!scene.video && height !== 1280);
        const mediaStyle = {
          width: "100%",
          height: "100%",
          objectFit,
          filter:
            staged || scene.style || !scene.text.trim() ? "none" : "brightness(.40)",
        } as const;
        const title = scene.title ?? defaultTitle;
        const insetTop = Math.round(height * 0.11),
          insetSide = Math.round(width * 0.078);
        const insetBottom = reserveSpeech
          ? Math.round(height * 0.29)
          : insetTop;
        const transition = scene.transition ??
          (staged ? "cut" : isLook(scene.style) ? presets[scene.style].transition : "fade");
        const media = scene.video ? (
          <Video
            src={assetUrl(scene.video.url, mediaOrigin)}
            trimBefore={frames(scene.video.trim)}
            volume={scene.video.volume}
            muted={scene.video.volume === 0}
            objectFit={objectFit}
            style={{ width: mediaStyle.width, height: mediaStyle.height, filter: mediaStyle.filter }}
            pauseWhenBuffering
          />
        ) : scene.image ? (
          <Img src={assetUrl(scene.image, mediaOrigin)} style={mediaStyle} />
        ) : undefined;
        const camera = scene.treatment?.camera;
        return (
          <Sequence
            key={index}
            name={`Сцена ${index + 1}`}
            from={start}
            durationInFrames={duration}
          >
            <AbsoluteFill style={{ backgroundColor: scene.color }}>
              {staged && scene.treatment ? (
                <TreatmentStage
                  treatment={scene.treatment}
                  duration={duration}
                  index={index}
                  count={scenes.length}
                  title={<Title scene={scene} staged />}
                  titleText={scene.text}
                  media={media}
                  panelClock={clocks[index]}
                />
              ) : (
              <SceneStyle
                scene={scene}
                captions={reserveSpeech}
                index={index}
                count={scenes.length}
                duration={duration}
                title={
                  scene.style ? (
                    <Title scene={scene} />
                  ) : (
                    <AbsoluteFill
                      style={{
                        display: "flex",
                        justifyContent: {
                          top: "flex-start",
                          center: "center",
                          bottom: "flex-end",
                        }[title.position],
                        padding:
                          insetTop +
                          "px " +
                          insetSide +
                          "px " +
                          insetBottom +
                          "px",
                        boxSizing: "border-box",
                        textAlign: "center",
                        fontFamily: videoSans,
                        fontSize: title.size,
                        fontWeight: 800,
                        lineHeight: 1.14,
                        color:
                          scene.video || scene.image
                            ? "#fff"
                            : ink(scene.color),
                        whiteSpace: "pre-wrap",
                        overflowWrap: "anywhere",
                        textShadow:
                          scene.image || scene.video
                            ? "0 2px 16px #0008"
                            : undefined,
                      }}
                    >
                      <FitText
                        text={scene.text}
                        height={height - insetTop - insetBottom}
                        width={width - 2 * insetSide}
                        size={title.size}
                        style={{ whiteSpace: "pre-wrap" }}
                      >
                        <Title scene={scene} />
                      </FitText>
                    </AbsoluteFill>
                  )
                }
              >
                {media && camera && !isLook(scene.style)
                  ? <TreatmentCameraLayer camera={camera} duration={duration}>{media}</TreatmentCameraLayer>
                  : media}
              </SceneStyle>
              )}
              {!staged && scene.treatment && (
                <TreatmentAccents treatment={scene.treatment} duration={duration} index={index} count={scenes.length} />
              )}
              {transition === "wipe" && <Wipe scene={scene} index={index} />}
              {transition === "fade" && (
                <Fade
                  duration={duration}
                  depth={staged ? 0.78 : isLook(scene.style) ? 0.72 : 1}
                  color={staged ? paletteOf(scene.treatment?.palette).base : undefined}
                />
              )}
            </AbsoluteFill>
          </Sequence>
        );
      })}
      {captions?.length && captionStyle !== "off" ? (
        <Subtitles
          scenes={scenes}
          captions={captions}
          captionStyle={captionStyle}
        />
      ) : null}
      {diagnostics && <FrameDiagnostics />}
      {audio && audioFrames > 0 && (
        <Sequence
          name="Музыка"
          from={frames(audio.start)}
          durationInFrames={audioFrames}
          layout="none"
        >
          <Audio
            src={assetUrl(audio.url, mediaOrigin)}
            trimBefore={frames(audio.trim)}
            volume={audio.volume}
            muted={audio.volume === 0}
          />
        </Sequence>
      )}
    </AbsoluteFill>
  );
}
