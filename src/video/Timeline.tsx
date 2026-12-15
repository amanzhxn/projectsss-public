import {
  memo,
  useId,
  useMemo,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import {
  Captions,
  ChevronLeft,
  ChevronRight,
  Film,
  Music2,
  Plus,
  Redo2,
  Scissors,
  Type,
  Undo2,
} from "lucide-react";
import {
  FPS,
  frames,
  soundDuration,
  timeline,
  type Asset,
  type Project,
} from "./model";
import { type Playhead, timecode, rulerTicks } from "./playhead";
import { isLook } from "./look";
import presets from "./presets.json";

const pct = (n: number, total: number) => (100 * n) / total + "%";
const span = (start: number, length: number, total: number): CSSProperties => ({
  insetInlineStart: pct(start, total),
  inlineSize: pct(length, total),
});
type LanesProps = {
  items: ReturnType<typeof timeline>;
  assets: Asset[];
  audio?: Project["audio"];
  audioName?: string;
  captions?: Project["captions"];
  captionStyle?: Project["captionStyle"];
  total: number;
  index: number;
  locked: boolean;
  onScene: (i: number) => void;
  onAudio: () => void;
};
const Lanes = memo(function Lanes({
  items,
  assets,
  audio,
  audioName,
  captions,
  captionStyle,
  total,
  index,
  locked,
  onScene,
  onAudio,
}: LanesProps) {
  const labels = useMemo(
    () => new Map(assets.map((asset) => [asset.url, asset.name])),
    [assets],
  );
  const cues = useMemo(() => {
    const runs: { start: number; end: number }[] = [];
    for (const caption of captions ?? []) {
      if (!caption.text.trim()) continue;
      const start = Math.ceil((caption.startMs * FPS) / 1000),
        end = Math.min(total, Math.ceil((caption.endMs * FPS) / 1000));
      if (start >= end) continue;
      const last = runs.at(-1);
      if (last && start <= last.end + 1) last.end = Math.max(end, last.end);
      else runs.push({ start, end });
    }
    return runs;
  }, [captions, total]);
  const audioLength = audio ? soundDuration(audio, total) : 0;
  return (
    <>
      <span className="assembly-label">
        <Film /> Видео
      </span>
      <div className="assembly-lane" data-lane="video">
        {items.map(({ scene, start, duration }, i) => {
          const name = scene.video
            ? (labels.get(scene.video.url) ?? "Видео")
            : "Сцена " + (i + 1);
          const palette = isLook(scene.style) ? presets[scene.style] : null;
          return (
            <button
              type="button"
              key={i}
              className="assembly-clip video-clip"
              aria-label={`Сцена ${i + 1} · ${timecode(start)} · ${name}`}
              aria-current={i === index ? "true" : undefined}
              title={`${name} · ${timecode(start)} → ${timecode(start + duration)}`}
              style={
                {
                  ...span(start, duration, total),
                  "--clip-bg": palette?.canvas ?? scene.color,
                  "--clip-accent": palette?.accent ?? "#ffffff",
                } as CSSProperties
              }
              disabled={locked}
              onClick={() => onScene(i)}
            >
              {scene.image && (
                <img loading="lazy" decoding="async" src={scene.image} alt="" />
              )}
              <span>{name}</span>
            </button>
          );
        })}
      </div>
      <span className="assembly-label">
        <Type /> Титры
      </span>
      <div className="assembly-lane" data-lane="title">
        {items.map(({ scene, start, duration }, i) => (
          <button
            type="button"
            key={i}
            className="assembly-clip title-clip"
            aria-label={`Титр сцены ${i + 1}: ${scene.text || "без текста"}`}
            aria-current={i === index ? "true" : undefined}
            disabled={locked}
            data-empty={!scene.text.trim() || undefined}
            onClick={() => onScene(i)}
            title={scene.text || "Без текста"}
            style={span(start, duration, total)}
          >
            <span dir="auto">{scene.text || "Без текста"}</span>
          </button>
        ))}
      </div>
      {Boolean(captions?.length) && (
        <>
          <span className="assembly-label">
            <Captions /> Речь
          </span>
          <div
            className="assembly-lane caption-lane"
            data-lane="captions"
            data-hidden={captionStyle === "off" || undefined}
            aria-label={
              captionStyle === "off" ? "Субтитры скрыты" : "Таймкоды субтитров"
            }
            role="img"
            title="Субтитры привязаны к таймкодам ролика"
          >
            {cues.map(({ start, end }) => (
              <i key={start} style={span(start, end - start, total)} />
            ))}
          </div>
        </>
      )}
      <span className="assembly-label">
        <Music2 /> Музыка
      </span>
      <div className="assembly-lane" data-lane="audio">
        <button
          type="button"
          className={
            audioLength > 0 ? "assembly-clip music-clip" : "assembly-no-audio"
          }
          style={
            audio && audioLength > 0
              ? span(frames(audio.start), audioLength, total)
              : undefined
          }
          aria-label={
            audio ? `Музыка · ${audioName ?? "аудиофайл"}` : "Добавить музыку"
          }
          title={
            audio && audioLength === 0
              ? "Музыка начинается после конца ролика"
              : undefined
          }
          disabled={locked}
          onClick={onAudio}
        >
          {audioLength > 0 ? (
            <span>{audioName || "Музыка"}</span>
          ) : audio ? (
            "Музыка за пределами ролика"
          ) : (
            "+ Музыка"
          )}
        </button>
      </div>
    </>
  );
});

type Props = LanesProps & {
  cursor: Playhead;
  onSeek: (frame: number) => void;
  onSplit: () => void;
  onAdd: () => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  allowAdd: boolean;
};
export function Timeline({
  cursor,
  onSeek,
  onSplit,
  onAdd,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  allowAdd,
  ...lanes
}: Props) {
  const { items, index, total, locked } = lanes;
  const frame = Math.max(
    0,
    Math.min(useSyncExternalStore(cursor.subscribe, cursor.get), total - 1),
  );
  const [zoom, setZoom] = useState(1);
  const slider = useId();
  const { start, duration } = items[index];
  const splitAt = frame - start;
  const disabledSplit = !allowAdd || splitAt < FPS || duration - splitAt < FPS;
  // Each cue, tick, clip and playhead shares the same frame-to-x transform.
  // Clip boundaries use [0,duration]; the native range ends at the last frame.
  const position = pct(frame, total);
  return (
    <section className="assembly" aria-label="Шкала монтажа">
      <div className="assembly-tools">
        <button
          className="icon"
          type="button"
          aria-label="Отменить изменение"
          title="Отменить (Ctrl+Z)"
          disabled={locked || !canUndo}
          onClick={onUndo}
        >
          <Undo2 size={15} />
        </button>
        <button
          className="icon"
          type="button"
          aria-label="Повторить изменение"
          title="Повторить (Ctrl+Shift+Z)"
          disabled={locked || !canRedo}
          onClick={onRedo}
        >
          <Redo2 size={15} />
        </button>
        <button
          className="secondary assembly-split"
          type="button"
          aria-label="Разделить сцену"
          title="Обе части должны длиться хотя бы секунду"
          disabled={locked || disabledSplit}
          onClick={onSplit}
        >
          <Scissors size={14} /> <span>Разделить</span>
        </button>
        <button
          className="icon"
          type="button"
          aria-label="Добавить сцену"
          title="Добавить сцену"
          disabled={locked || !allowAdd}
          onClick={onAdd}
        >
          <Plus size={16} />
        </button>
        <label className="assembly-zoom">
          <span>Масштаб</span>
          <select
            aria-label="Масштаб шкалы"
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
          >
            <option value={1}>Весь ролик</option>
            <option value={2}>×2</option>
            <option value={4}>×4</option>
          </select>
        </label>
        <div className="assembly-clock">
          <button
            className="icon"
            type="button"
            aria-label="Кадр назад"
            title="Кадр назад"
            disabled={locked || frame === 0}
            onClick={() => onSeek(frame - 1)}
          >
            <ChevronLeft size={16} />
          </button>
          <time title="Минуты : секунды : кадры" data-frame={frame}>
            {timecode(frame)}
            <span aria-hidden="true"> / {timecode(total)}</span>
          </time>
          <button
            className="icon"
            type="button"
            aria-label="Кадр вперёд"
            title="Кадр вперёд"
            disabled={locked || frame >= total - 1}
            onClick={() => onSeek(frame + 1)}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>
      <div className="assembly-scroll">
        <div
          className="assembly-grid"
          style={
            {
              "--zoom": zoom,
              "--cursor-x": position,
              "--slider-span": pct(total - 1, total),
            } as CSSProperties
          }
        >
          <label
            className="assembly-label assembly-time-label"
            htmlFor={slider}
          >
            Кадр
          </label>
          <div className="assembly-ruler">
            {rulerTicks(total, zoom).map((f) => (
              <span
                key={f}
                className="assembly-tick"
                title={timecode(f)}
                style={{ insetInlineStart: pct(f, total) }}
              >
                {timecode(f).slice(0, 5)}
              </span>
            ))}
            <input
              id={slider}
              type="range"
              aria-label="Позиция курсора"
              aria-valuetext={`${timecode(frame)}, кадр ${frame + 1} из ${total}`}
              className="assembly-scrub"
              min={0}
              max={total - 1}
              step={1}
              value={frame}
              disabled={locked}
              onChange={(e) => onSeek(Number(e.target.value))}
            />
          </div>
          <Lanes {...lanes} />
          <div className="assembly-guide-column" aria-hidden="true">
            <i className="assembly-guide" />
          </div>
        </div>
      </div>
    </section>
  );
}
