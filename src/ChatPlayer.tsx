import { useEffect, useMemo, useRef, useState } from "react";
import { Player, type PlayerRef } from "@remotion/player";
import { Pause, Play, Volume2, VolumeX } from "lucide-react";
import { TitanVideo, type VideoProps } from "./video/Video";
import {
  dimensionsFor,
  durationOf,
  FPS,
  seconds,
  timeline,
} from "./video/model";

// Preview the production composition, never a second HTML approximation.
export default function ChatPlayer({
  body,
  storyboard = false,
}: {
  body: VideoProps;
  storyboard?: boolean;
}) {
  const player = useRef<PlayerRef>(null);
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [error, setError] = useState(false);
  const { width, height } = dimensionsFor(body.format);
  const total = durationOf(body.scenes);
  const shots = useMemo(() => timeline(body.scenes), [body.scenes]);
  const audio = body.audio?.volume || body.scenes.some((s) => s.video?.volume);
  const start = Math.min(12, total - 1);
  useEffect(() => {
    const p = player.current;
    if (!p) return;
    setFrame(p.getCurrentFrame());
    const update = ({ detail }: { detail: { frame: number } }) =>
      setFrame(detail.frame);
    const play = () => setPlaying(true);
    const pause = () => setPlaying(false);
    const fail = () => setError(true);
    p.addEventListener("frameupdate", update);
    p.addEventListener("seeked", update);
    p.addEventListener("play", play);
    p.addEventListener("pause", pause);
    p.addEventListener("ended", pause);
    p.addEventListener("error", fail);
    return () => {
      p.removeEventListener("frameupdate", update);
      p.removeEventListener("seeked", update);
      p.removeEventListener("play", play);
      p.removeEventListener("pause", pause);
      p.removeEventListener("ended", pause);
      p.removeEventListener("error", fail);
    };
  }, []);
  function seek(to: number) {
    player.current?.pause();
    player.current?.seekTo(to);
    setFrame(to);
  }
  return (
    <div className={"chat-cut" + (storyboard ? " storyboard" : "")}>
      <div className="cut-player">
        <div
          className="cut-screen"
          style={{
            aspectRatio: width + "/" + height,
            maxWidth: (width / height) * 51 + "dvh",
          }}
        >
          <Player
            ref={player}
            component={TitanVideo}
            inputProps={body}
            durationInFrames={total}
            compositionWidth={width}
            compositionHeight={height}
            fps={FPS}
            initialFrame={start}
            initiallyMuted
            clickToPlay
            style={{ width: "100%", height: "100%" }}
            errorFallback={() => (
              <div className="player-error">Проверь исходные файлы.</div>
            )}
          />
        </div>
        <div className="cut-controls">
          <button
            type="button"
            className="icon"
            aria-label={playing ? "Пауза превью" : "Воспроизвести превью"}
            onClick={(e) =>
              playing ? player.current?.pause() : player.current?.play(e)
            }
          >
            {playing ? (
              <Pause size={17} />
            ) : (
              <Play size={17} fill="currentColor" />
            )}
          </button>
          <input
            type="range"
            min={0}
            max={total - 1}
            value={frame}
            aria-label="Кадр превью"
            aria-valuetext={seconds(frame).toFixed(2) + " с"}
            onChange={(e) => seek(e.currentTarget.valueAsNumber)}
          />
          <small>
            {seconds(frame).toFixed(1)} / {Number(seconds(total).toFixed(2))} c
          </small>
          {!!audio && (
            <button
              type="button"
              className="icon"
              aria-label={
                muted ? "Включить звук превью" : "Выключить звук превью"
              }
              onClick={() => {
                if (muted) player.current?.unmute();
                else player.current?.mute();
                setMuted(!muted);
              }}
            >
              {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
            </button>
          )}
        </div>
        {error && <small role="alert">Не удалось открыть исходный файл.</small>}
      </div>
      {storyboard && (
        <div className="cut-scenes">
          <span>
            Раскадровка · {body.format ?? "9:16"} · {FPS} fps
          </span>
          {shots.map(({ scene, start, duration }, i) => (
            <button
              key={i}
              type="button"
              aria-label={"Перейти к сцене " + (i + 1)}
              aria-current={
                (frame >= start && frame < start + duration) || undefined
              }
              onClick={() => seek(start + Math.min(12, duration - 1))}
            >
              <small>{String(i + 1).padStart(2, "0")}</small>
              <span>
                {scene.text || (scene.video ? "Видео" : "Без текста")}
              </span>
              <small>{Number(seconds(start).toFixed(2))} с</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
