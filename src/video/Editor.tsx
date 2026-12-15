import "./editor.css";
import sceneStyles from "./styles.json";
import presets from "./presets.json";
import { isLook } from "./look";
import { emptyHistory, remember, step, editSignature } from "./history";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import { Timeline } from "./Timeline";
import { LookCard } from "./LookCard";
import { createPlayhead, type Playhead, timecode } from "./playhead";
import { Player, type PlayerRef } from "@remotion/player";
import {
  ArrowLeft,
  ArrowRight,
  ScanLine,
  Check,
  ChevronRight,
  Clapperboard,
  Copy,
  Download,
  Film,
  LoaderCircle,
  Music2,
  Pause,
  Play,
  Plus,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { TitanVideo } from "./Video";
import {
  FPS,
  FORMATS,
  dimensionsFor,
  MAX_SCENES,
  defaultTitle,
  durationOf,
  frames,
  isRendering,
  ink,
  seconds,
  timeline,
  type Asset,
  type AudioClip,
  type Job,
  type Project,
  type Scene,
} from "./model";

import { Tools } from "./Tools";

// A look can override the canvas without overwriting the user's classic colour.
const sceneSwatch = (scene: Scene) =>
  isLook(scene.style) ? presets[scene.style].canvas : scene.color;
const transitionLabels = { fade: "Затемнение", cut: "Склейка", wipe: "Шторка" };
const motionLabels = {
  still: "Без движения",
  rise: "Подъём",
  pop: "Пружина",
  reveal: "Раскрытие",
  words: "По словам",
  slam: "Удар",
  focus: "В фокус",
};
const defaultScene = (): Scene => ({
  text: "НОВАЯ СЦЕНА",
  color: "#d5f28a",
  duration: 3,
  image: null,
});
const initialFrame = 7;

function PreviewTime({ cursor, total }: { cursor: Playhead; total: number }) {
  const frame = useSyncExternalStore(cursor.subscribe, cursor.get);
  return (
    <span>
      <time title="Минуты : секунды : кадры">
        {timecode(Math.min(total - 1, frame))}
      </time>{" "}
      <b>/ {seconds(total).toFixed(2)} сек</b>
    </span>
  );
}

type Props = {
  onProcessing: (processing: boolean) => void;
  onAsset: (asset: Asset) => void;
  project: Project;
  assets: Asset[];
  job: Job | null;
  locked: boolean;
  dirty: boolean;
  saving: boolean;
  onChange: (project: Project) => void;
  onClose: () => void;
  onAsk: () => void;
  onSave: () => void;
  onRender: () => void;
  onCancelRender: () => void;
  onUpload: (file: File) => Promise<Asset | null>;
};

export function Editor({
  project,
  assets,
  job,
  locked,
  dirty,
  saving,
  onChange: publish,
  onClose,
  onAsk,
  onSave: saveProject,
  onRender,
  onCancelRender,
  onUpload,
  onProcessing,
  onAsset,
}: Props) {
  const player = useRef<PlayerRef>(null);
  const lastAttempt = useRef<Project | null>(null);
  const saveRef = useRef(saveProject);
  useEffect(() => {
    saveRef.current = saveProject;
  }, [saveProject]);
  function onSave() {
    lastAttempt.current = project;
    saveRef.current();
  }
  const [history, setHistory] = useState(emptyHistory);
  const previousInput = useRef<{
    element: Element;
    time: number;
    index: number;
    revision: number;
  } | null>(null);
  const previousProject = useRef(project);
  const { width, height } = dimensionsFor(project.format);
  const uploadInput = useRef<HTMLInputElement>(null);
  const [panel, setPanel] = useState<"scene" | "audio" | "tools">("scene");
  const [cursor] = useState(() => createPlayhead(initialFrame));
  const [playing, setPlaying] = useState(false);
  const [safeZone, setSafeZone] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [pendingSeek, setPendingSeek] = useState<number | null>(null);
  const rendering = isRendering(job);
  useEffect(() => {
    // Never retry a failed/conflicted snapshot or steal focus mid-keystroke.
    if (
      !dirty ||
      saving ||
      locked ||
      rendering ||
      playing ||
      !project.name.trim() ||
      lastAttempt.current === project
    )
      return;
    let timer: number;
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (
          lastAttempt.current === project ||
          document.activeElement?.matches(
            'textarea,input:not([type="range"]):not([type="checkbox"]),[contenteditable=true]',
          )
        )
          return;
        lastAttempt.current = project;
        saveRef.current();
      }, 2600);
    };
    schedule();
    document.addEventListener("focusout", schedule);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("focusout", schedule);
    };
  }, [dirty, saving, locked, rendering, playing, project]);

  const items = useMemo(() => timeline(project.scenes), [project.scenes]);
  const total = durationOf(project.scenes);
  // Selecting a new scene re-renders the inspector. Individual frames update
  // only the small transport/timeline subscribers, not every textarea & effect.
  const index = useSyncExternalStore(cursor.subscribe, () =>
    items.reduce(
      (found, { start }, i) => (start <= cursor.get() ? i : found),
      0,
    ),
  );
  const seek = useCallback(
    (next: number) => {
      const bounded = Math.max(0, Math.min(total - 1, next));
      player.current?.pause();
      player.current?.seekTo(bounded);
      cursor.set(bounded);
    },
    [total, cursor],
  );
  const { scene, start, duration } = items[index];
  const title = scene.title ?? defaultTitle;
  const videoAsset = assets.find((asset) => asset.url === scene.video?.url);
  const audio = project.audio;
  const audioAsset = assets.find((asset) => asset.url === audio?.url);
  const inputProps = useMemo(
    () => ({
      scenes: project.scenes,
      format: project.format,
      audio,
      captions: project.captions,
      captionStyle: project.captionStyle,
    }),
    [
      project.scenes,
      project.format,
      audio,
      project.captions,
      project.captionStyle,
    ],
  );

  useEffect(() => {
    const instance = player.current;
    if (!instance) return;
    const play = () => setPlaying(true);
    const pause = () => setPlaying(false);
    const update = ({ detail }: { detail: { frame: number } }) =>
      cursor.set(detail.frame);
    const error = () => setPreviewError("Не удалось воспроизвести медиа.");
    instance.addEventListener("frameupdate", update);
    instance.addEventListener("seeked", update);
    instance.addEventListener("play", play);
    instance.addEventListener("pause", pause);
    instance.addEventListener("ended", pause);
    instance.addEventListener("error", error);
    return () => {
      instance.removeEventListener("frameupdate", update);
      instance.removeEventListener("seeked", update);
      instance.removeEventListener("play", play);
      instance.removeEventListener("pause", pause);
      instance.removeEventListener("ended", pause);
      instance.removeEventListener("error", error);
    };
  }, [cursor]);
  useLayoutEffect(() => {
    if (pendingSeek !== null || cursor.get() >= total) {
      seek(pendingSeek ?? total - 1);
      setPendingSeek(null);
    }
  }, [pendingSeek, total, cursor, seek]);
  useEffect(() => {
    const before = previousProject.current;
    previousProject.current = project;
    // Normal saves can change revisions and trim input. A dissimilar snapshot
    // without a local edit (e.g. reload after conflict) is a new history base.
    if (
      !dirty &&
      project !== before &&
      editSignature(project) !== editSignature(before)
    ) {
      previousInput.current = null;
      setHistory(emptyHistory());
      setPreviewError("");
    }
  }, [dirty, project]);
  useEffect(() => {
    const closeInputGroup = () => {
      previousInput.current = null;
    };
    window.addEventListener("focusout", closeInputGroup);
    return () => window.removeEventListener("focusout", closeInputGroup);
  }, []);

  function onChange(next: Project) {
    const active = document.activeElement;
    const input =
      active instanceof HTMLTextAreaElement ||
      (active instanceof HTMLInputElement &&
        ["text", "range", "number", "color"].includes(active.type));
    const current = previousInput.current;
    const time = performance.now();
    const coalesce = !!(
      input &&
      current?.element === active &&
      current.index === index &&
      current.revision === project.revision &&
      time - current.time < 650
    );
    previousInput.current = input
      ? { element: active, time, index, revision: project.revision }
      : null;
    const frame = cursor.get();
    setHistory((h) => remember(h, project, frame, coalesce));
    publish(next);
  }

  const restore = useCallback(
    (direction: "undo" | "redo") => {
      if (locked) return;
      const restored = step(history, project, cursor.get(), direction);
      if (!restored) return;
      previousInput.current = null;
      player.current?.pause();
      setHistory(restored.history);
      setPreviewError("");
      publish(restored.project);
      setPendingSeek(restored.frame);
    },
    [locked, history, project, cursor, publish],
  );

  useEffect(() => {
    const keyboard = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.altKey ||
        !(e.ctrlKey || e.metaKey) ||
        e.isComposing ||
        (e.target instanceof HTMLElement &&
          (e.target.isContentEditable ||
            e.target.closest("input,textarea,select,[role=dialog]")))
      )
        return;
      const key = e.key.toLowerCase();
      if (key !== "y" && key !== "z" && e.code !== "KeyZ" && e.code !== "KeyY")
        return;
      e.preventDefault();
      restore(key === "y" || e.code === "KeyY" || e.shiftKey ? "redo" : "undo");
    };
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, [restore]);

  const selectScene = useCallback(
    (i: number) => {
      setPanel("scene");
      const item = items[i];
      seek(item.start + Math.min(initialFrame, item.duration - 1));
    },
    [items, seek],
  );
  const selectAudio = useCallback(() => {
    setPanel("audio");
    if (audio) seek(frames(audio.start));
    else player.current?.pause();
  }, [audio, seek]);

  function applyScenes(scenes: Scene[], target = cursor.get()) {
    setPreviewError("");
    onChange({ ...project, scenes });
    setPendingSeek(target);
  }
  function updateScene(changes: Partial<Scene>) {
    applyScenes(
      project.scenes.map((item, i) =>
        i === index ? { ...item, ...changes } : item,
      ),
      Math.min(
        cursor.get(),
        start + frames(changes.duration ?? scene.duration) - 1,
      ),
    );
  }
  function updateAudio(changes: Partial<AudioClip>) {
    if (audio) onChange({ ...project, audio: { ...audio, ...changes } });
  }
  function insertScene(next: Scene, position: number) {
    const scenes = [...project.scenes];
    scenes.splice(position, 0, next);
    setPanel("scene");
    applyScenes(scenes, durationOf(scenes.slice(0, position)) + 7);
  }
  function moveScene(direction: -1 | 1) {
    const position = index + direction;
    const scenes = [...project.scenes];
    [scenes[index], scenes[position]] = [scenes[position], scenes[index]];
    applyScenes(scenes, durationOf(scenes.slice(0, position)) + 7);
  }
  function splitScene() {
    const frame = cursor.get();
    const splitAt = frame - start;
    if (locked || playlistFull || splitAt < FPS || duration - splitAt < FPS)
      return;
    const scenes = [...project.scenes];
    scenes.splice(
      index,
      1,
      { ...scene, duration: seconds(splitAt) },
      {
        ...scene,
        duration: seconds(duration - splitAt),
        video: scene.video
          ? {
              ...scene.video,
              trim: seconds(frames(scene.video.trim) + splitAt),
            }
          : scene.video,
      },
    );
    applyScenes(scenes, frame);
  }
  function attach(asset: Asset) {
    if (asset.kind === "audio" && asset.duration) {
      setPanel("audio");
      setPreviewError("");
      onChange({
        ...project,
        audio: {
          url: asset.url,
          trim: 0,
          start: 0,
          duration: seconds(Math.min(total, frames(asset.duration))),
          volume: 0.65,
        },
      });
    } else if (asset.kind === "video" && asset.duration) {
      updateScene({
        image: null,
        video: { url: asset.url, trim: 0, volume: 1 },
        duration: seconds(Math.min(duration, frames(asset.duration))),
      });
    } else if (asset.kind === "image") {
      updateScene({ image: asset.url, video: null });
    }
  }
  const preset = isLook(scene.style) ? presets[scene.style] : null;
  const maxDuration =
    videoAsset?.duration && scene.video
      ? Math.min(
          10,
          seconds(frames(videoAsset.duration) - frames(scene.video.trim)),
        )
      : 10;
  const showAssets = assets.filter((asset) =>
    panel === "audio" ? asset.kind === "audio" : asset.kind !== "audio",
  );
  const playlistFull = project.scenes.length >= MAX_SCENES;
  return (
    <div className="editor">
      <header className="editor-header">
        <button
          className="icon"
          aria-label="Вернуться"
          disabled={locked}
          onClick={onClose}
        >
          <ArrowLeft size={20} />
        </button>
        <input
          aria-label="Название проекта"
          disabled={locked}
          value={project.name}
          maxLength={80}
          onChange={(event) =>
            onChange({ ...project, name: event.target.value })
          }
        />
        <span className="save-status">
          {saving ? (
            "Сохраняем…"
          ) : dirty ? (
            "Есть изменения"
          ) : (
            <>
              <Check size={14} />
              Сохранено
            </>
          )}
        </span>
        <button className="secondary" disabled={locked} onClick={onAsk}>
          <Sparkles size={15} />К агенту
        </button>
        <button
          className="secondary"
          disabled={locked || !dirty}
          onClick={onSave}
        >
          {saving ? "Сохраняем…" : "Сохранить"}
        </button>
        <button
          className="primary"
          disabled={locked || isRendering(job)}
          onClick={onRender}
        >
          {isRendering(job) ? (
            <LoaderCircle className="spin" size={16} />
          ) : (
            <Download size={16} />
          )}
          Экспорт MP4
        </button>
      </header>
      <div className="editor-work shot-editor-work">
        <aside className="scene-list">
          <h3>
            Сцены <span>{items.length}</span>
          </h3>
          {items.map(({ scene: item }, i) => (
            <button
              className={`scene-item ${i === index ? "selected" : ""}`}
              key={i}
              disabled={locked}
              onClick={() => selectScene(i)}
            >
              <span
                className="scene-mini"
                style={{
                  background: sceneSwatch(item),
                  color: ink(sceneSwatch(item)),
                }}
              >
                {item.image && <img src={item.image} alt="" />}
                <Film size={16} />
              </span>
              <span>
                Сцена {i + 1}
                <small>{Number(item.duration.toFixed(2))} сек</small>
              </span>
              <ChevronRight size={14} />
            </button>
          ))}
          <button
            className="secondary"
            disabled={locked || playlistFull}
            onClick={() => insertScene(defaultScene(), items.length)}
          >
            <Plus size={16} />
            Добавить сцену
          </button>
        </aside>
        <div className="preview-area">
          <div className="preview-label">
            <span>ПРЕДПРОСМОТР</span>
            <span>
              {project.format ?? "9:16"} · {width} × {height} · {FPS} fps
            </span>
          </div>
          <div className="titan-monitor">
            <div
              className="titan-player"
              style={
                {
                  aspectRatio: width + " / " + height,
                  "--video-ratio": width / height,
                } as CSSProperties
              }
            >
              <Player
                ref={player}
                component={TitanVideo}
                inputProps={inputProps}
                durationInFrames={total}
                compositionWidth={width}
                compositionHeight={height}
                fps={FPS}
                initialFrame={initialFrame}
                style={{ width: "100%", height: "100%" }}
                errorFallback={() => (
                  <div className="player-error">
                    Проверьте исходные файлы проекта.
                  </div>
                )}
              />
              {safeZone && (
                <div
                  className={`safe-zone ${height > width ? "safe-zone-short" : ""}`}
                  aria-hidden="true"
                />
              )}
            </div>
          </div>
          <div className="playback">
            <button
              className="icon"
              aria-label={playing ? "Пауза" : "Воспроизвести"}
              disabled={locked}
              onClick={(event) => {
                if (playing) player.current?.pause();
                else player.current?.play(event);
              }}
            >
              {playing ? (
                <Pause size={18} />
              ) : (
                <Play size={18} fill="currentColor" />
              )}
            </button>
            <PreviewTime cursor={cursor} total={total} />
            <label
              className="preview-guide"
              title="Направляющие видны только в редакторе"
            >
              <input
                type="checkbox"
                aria-label="Безопасная зона"
                checked={safeZone}
                onChange={(event) => setSafeZone(event.target.checked)}
              />
              <ScanLine size={14} aria-hidden="true" />
              <span>Безопасная зона</span>
            </label>
            {previewError && <small role="alert">{previewError}</small>}
          </div>
        </div>
        <Timeline
          items={items}
          index={index}
          total={total}
          cursor={cursor}
          locked={locked}
          assets={assets}
          audio={audio}
          audioName={audioAsset?.name}
          captions={project.captions}
          captionStyle={project.captionStyle}
          onSeek={seek}
          onScene={selectScene}
          onAudio={selectAudio}
          onSplit={splitScene}
          onAdd={() => insertScene(defaultScene(), items.length)}
          onUndo={() => restore("undo")}
          onRedo={() => restore("redo")}
          canUndo={history.past.length > 0}
          canRedo={history.future.length > 0}
          allowAdd={!playlistFull}
        />
        <aside className="properties">
          <div className="editor-tabs" inert={locked}>
            <button
              className={panel === "scene" ? "active" : ""}
              onClick={() => setPanel("scene")}
            >
              <Clapperboard size={15} />
              Сцена
            </button>
            <button
              className={panel === "audio" ? "active" : ""}
              onClick={() => setPanel("audio")}
            >
              <Music2 size={15} />
              Музыка
            </button>
            <button
              className={panel === "tools" ? "active" : ""}
              onClick={() => setPanel("tools")}
            >
              Эффекты
            </button>
          </div>
          <div inert={locked || playing}>
            {panel === "tools" ? (
              <Tools
                key={index}
                project={project}
                scene={scene}
                onChange={onChange}
                onProcessing={onProcessing}
                onSeek={seek}
                onClip={(asset) => {
                  onAsset(asset);
                  insertScene(
                    {
                      text: "",
                      image: null,
                      color: "#111111",
                      video: { url: asset.url, trim: 0, volume: 0 },
                      duration: asset.duration!,
                      transition: "cut",
                    },
                    index + 1,
                  );
                }}
              />
            ) : (
              <>
                {panel === "scene" ? (
                  <>
                    <label>
                      Формат ролика
                      <select
                        value={project.format ?? "9:16"}
                        onChange={(e) => {
                          setPreviewError("");
                          onChange({
                            ...project,
                            format: e.target.value as Project["format"],
                          });
                        }}
                      >
                        {Object.entries(FORMATS).map(([key, size]) => (
                          <option key={key} value={key}>
                            {key} · {size.width} × {size.height}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Текст
                      <textarea
                        value={scene.text}
                        dir="auto"
                        maxLength={80}
                        onChange={(event) =>
                          updateScene({ text: event.target.value })
                        }
                      />
                    </label>
                    {!scene.style && (
                      <div className="editor-fields">
                        <label>
                          Размер
                          <input
                            type="number"
                            min={24}
                            max={100}
                            value={title.size}
                            onChange={(event) =>
                              updateScene({
                                title: {
                                  ...title,
                                  size: Math.max(
                                    24,
                                    Math.min(100, Number(event.target.value)),
                                  ),
                                },
                              })
                            }
                          />
                        </label>
                        <label>
                          Положение
                          <select
                            value={title.position}
                            onChange={(event) =>
                              updateScene({
                                title: {
                                  ...title,
                                  position: event.target
                                    .value as typeof title.position,
                                },
                              })
                            }
                          >
                            <option value="top">Сверху</option>
                            <option value="center">По центру</option>
                            <option value="bottom">Снизу</option>
                          </select>
                        </label>
                      </div>
                    )}
                    <Range
                      label="Длительность"
                      unit=" сек"
                      value={scene.duration}
                      min={1}
                      max={maxDuration}
                      onChange={(value) => updateScene({ duration: value })}
                    />
                    <label>
                      Оформление сцены
                      <select
                        value={scene.style ?? ""}
                        onChange={(e) =>
                          updateScene({
                            style: (e.target.value ||
                              undefined) as Scene["style"],
                          })
                        }
                      >
                        <option value="">Классическое</option>
                        {Object.entries(sceneStyles).map(([id, name]) => (
                          <option key={id} value={id}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </label>
                    {scene.style && isLook(scene.style) && (
                      <LookCard
                        id={scene.style}
                        width={width}
                        height={height}
                      />
                    )}
                    <label>
                      Анимация текста
                      <select
                        value={scene.motion ?? ""}
                        onChange={(e) =>
                          updateScene({
                            motion: (e.target.value ||
                              undefined) as Scene["motion"],
                          })
                        }
                      >
                        <option value="">
                          Авто ·{" "}
                          {
                            motionLabels[
                              (preset?.motion as Scene["motion"]) ?? "still"
                            ]
                          }
                        </option>
                        {Object.entries(motionLabels).map(([value, label]) => (
                          <option value={value} key={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Переход
                      <select
                        value={scene.transition ?? ""}
                        onChange={(e) =>
                          updateScene({
                            transition: (e.target.value ||
                              undefined) as Scene["transition"],
                          })
                        }
                      >
                        <option value="">
                          Авто ·{" "}
                          {
                            transitionLabels[
                              (preset?.transition as Scene["transition"]) ??
                                "fade"
                            ]
                          }
                        </option>
                        {Object.entries(transitionLabels).map(
                          ([value, label]) => (
                            <option value={value} key={value}>
                              {label}
                            </option>
                          ),
                        )}
                      </select>
                    </label>
                    {!scene.style && (
                      <label>
                        Цвет фона
                        <div className="color-field">
                          <input
                            type="color"
                            value={scene.color}
                            onChange={(event) =>
                              updateScene({ color: event.target.value })
                            }
                          />
                          <span>{scene.color.toUpperCase()}</span>
                        </div>
                      </label>
                    )}
                    {scene.video && videoAsset?.duration && (
                      <>
                        <Range
                          label="Обрезка начала видео"
                          unit=" сек"
                          value={scene.video.trim}
                          max={seconds(frames(videoAsset.duration) - duration)}
                          onChange={(value) =>
                            scene.video &&
                            updateScene({
                              video: { ...scene.video, trim: value },
                            })
                          }
                        />
                        <Range
                          label="Звук видео"
                          unit="%"
                          value={Math.round(scene.video.volume * 100)}
                          max={100}
                          step={1}
                          onChange={(value) =>
                            scene.video &&
                            updateScene({
                              video: { ...scene.video, volume: value / 100 },
                            })
                          }
                        />
                      </>
                    )}
                    {(scene.image || scene.video) && (
                      <button
                        className="text-button"
                        onClick={() =>
                          updateScene({ image: null, video: null })
                        }
                      >
                        Убрать фон сцены
                      </button>
                    )}
                    <div className="scene-actions">
                      <button
                        className="icon"
                        aria-label="Переместить сцену влево"
                        disabled={index === 0}
                        onClick={() => moveScene(-1)}
                      >
                        <ArrowLeft size={16} />
                      </button>
                      <button
                        className="icon"
                        aria-label="Переместить сцену вправо"
                        disabled={index === items.length - 1}
                        onClick={() => moveScene(1)}
                      >
                        <ArrowRight size={16} />
                      </button>
                      <button
                        className="icon"
                        aria-label="Дублировать сцену"
                        disabled={playlistFull}
                        onClick={() => insertScene({ ...scene }, index + 1)}
                      >
                        <Copy size={15} />
                      </button>
                      <button
                        className="icon"
                        aria-label="Удалить сцену"
                        disabled={items.length === 1}
                        onClick={() => {
                          const scenes = project.scenes.filter(
                            (_, i) => i !== index,
                          );
                          applyScenes(
                            scenes,
                            durationOf(
                              scenes.slice(
                                0,
                                Math.min(index, scenes.length - 1),
                              ),
                            ) + 7,
                          );
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </>
                ) : audio && audioAsset?.duration ? (
                  <>
                    <h3>{audioAsset.name}</h3>
                    <Range
                      label="Начало на дорожке"
                      unit=" сек"
                      value={audio.start}
                      max={seconds(total - 1)}
                      onChange={(value) => updateAudio({ start: value })}
                    />
                    <Range
                      label="Обрезка начала музыки"
                      unit=" сек"
                      value={audio.trim}
                      max={seconds(
                        frames(audioAsset.duration) - frames(audio.duration),
                      )}
                      onChange={(value) => updateAudio({ trim: value })}
                    />
                    <Range
                      label="Длительность музыки"
                      unit=" сек"
                      value={audio.duration}
                      min={1 / FPS}
                      max={seconds(
                        frames(audioAsset.duration) - frames(audio.trim),
                      )}
                      onChange={(value) => updateAudio({ duration: value })}
                    />
                    <Range
                      label="Громкость музыки"
                      unit="%"
                      value={Math.round(audio.volume * 100)}
                      max={100}
                      step={1}
                      onChange={(value) => updateAudio({ volume: value / 100 })}
                    />
                    <button
                      className="text-button"
                      onClick={() => onChange({ ...project, audio: null })}
                    >
                      Убрать музыку
                    </button>
                  </>
                ) : (
                  <p className="muted">
                    Добавьте музыку из медиатеки или загрузите файл.
                  </p>
                )}
                <button
                  className="secondary editor-upload"
                  onClick={() => uploadInput.current?.click()}
                >
                  <Upload size={15} />
                  {panel === "audio"
                    ? "Загрузить музыку"
                    : "Загрузить видео или фото"}
                </button>
                {showAssets.length > 0 && (
                  <label className="editor-library">
                    Медиатека
                    <select
                      aria-label="Выбрать файл из медиатеки"
                      value=""
                      onChange={(event) => {
                        const asset = showAssets.find(
                          (item) => item.id === event.target.value,
                        );
                        if (asset) attach(asset);
                      }}
                    >
                      <option value="">Выберите файл</option>
                      {showAssets.map((asset) => (
                        <option key={asset.id} value={asset.id}>
                          {asset.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <input
                  ref={uploadInput}
                  type="file"
                  hidden
                  accept={
                    panel === "audio"
                      ? ".mp3,.wav,.m4a"
                      : ".jpg,.jpeg,.png,.webp,.mp4,.mov,.webm"
                  }
                  onChange={async (event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) {
                      player.current?.pause();
                      const asset = await onUpload(file);
                      if (asset) attach(asset);
                    }
                  }}
                />
              </>
            )}
          </div>
          {job && (
            <div className={`export-status ${job.status}`} role="status">
              {isRendering(job) && (
                <>
                  <LoaderCircle size={16} className="spin" />
                  <p>
                    {job.status === "queued"
                      ? "В очереди"
                      : `Создание MP4 · ${Math.round((job.progress ?? 0) * 100)}%`}
                  </p>
                  <button
                    className="secondary"
                    type="button"
                    onClick={onCancelRender}
                  >
                    Отменить экспорт
                  </button>
                </>
              )}
              {job.status === "done" && (
                <>
                  <Check size={17} />
                  <p>
                    {dirty || job.revision !== project.revision
                      ? "Экспорт прошлой версии"
                      : "Видео готово"}
                  </p>
                  <a href={job.url} download="titan.mp4">
                    Скачать MP4 <Download size={14} />
                  </a>
                </>
              )}
              {!!job.review?.warnings.length && (
                <details>
                  <summary>
                    Проверка видео · {job.review.warnings.length}
                  </summary>
                  {job.review.warnings.map((warning, i) => (
                    <p key={i}>{warning}</p>
                  ))}
                </details>
              )}
              {job.error && <p>{job.error}</p>}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

function Range({
  label,
  value,
  min = 0,
  max,
  step = 1 / FPS,
  unit,
  onChange,
}: {
  label: string;
  value: number;
  min?: number;
  max: number;
  step?: number;
  unit: string;
  onChange: (value: number) => void;
}) {
  const asUnits = step === 1 ? Math.round : frames;
  const fromUnits = step === 1 ? (n: number) => n : seconds;
  const first = asUnits(min),
    last = Math.max(first, asUnits(max), asUnits(value));
  return (
    <label>
      {label}
      <span>
        {Number(value.toFixed(2))}
        {unit}
      </span>
      <input
        aria-label={label}
        aria-valuetext={Number(value.toFixed(2)) + unit}
        type="range"
        min={first}
        max={last}
        step={1}
        value={asUnits(value)}
        disabled={first === last}
        onChange={(event) => onChange(fromUnits(Number(event.target.value)))}
      />
    </label>
  );
}
