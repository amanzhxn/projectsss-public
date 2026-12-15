import { useRef, useState } from "react";
import {
  type Caption,
  parseSrt,
  parseVtt,
  serializeSrt,
} from "@remotion/captions";
import { api } from "../api";
import {
  type Project,
  type Asset,
  type Scene,
  MAX_SCENES,
  durationOf,
  FPS,
} from "./model";

type Props = {
  project: Project;
  scene: Scene;
  onChange: (project: Project) => void;
  onClip: (asset: Asset) => void;
  onProcessing: (v: boolean) => void;
  onSeek: (frame: number) => void;
};
export function Tools({
  project,
  scene,
  onChange,
  onProcessing,
  onClip,
  onSeek,
}: Props) {
  const [text, setText] = useState(scene.text),
    [duration, setDuration] = useState(3),
    [preset, setPreset] = useState("orbit");
  const [source, setSource] = useState(project.audio ? "audio" : "video"),
    [language, setLanguage] = useState("auto");
  const [status, setStatus] = useState(""),
    [error, setError] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const captions = project.captions ?? [];
  const totalMs = Math.round((durationOf(project.scenes) * 1000) / FPS);
  async function task(label: string, action: () => Promise<void>) {
    setError("");
    setStatus(label);
    onProcessing(true);
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStatus("");
      onProcessing(false);
    }
  }
  function replace(lines: Caption[]) {
    if (
      !lines.length ||
      lines.length > 1000 ||
      lines.some(
        (c, i) =>
          !c.text.trim() ||
          c.text.length > 300 ||
          !Number.isFinite(c.startMs + c.endMs) ||
          c.startMs < 0 ||
          c.endMs <= c.startMs ||
          c.endMs > totalMs ||
          (i > 0 && c.startMs < lines[i - 1].startMs),
      )
    )
      throw Error(
        "Проверьте таймкоды и длину субтитров. До 1000 реплик по 300 знаков в пределах ролика.",
      );
    onChange({ ...project, captions: lines, captionStyle: "highlight" });
    onSeek(Math.ceil((lines[0].startMs * FPS) / 1000));
  }
  function download() {
    const blob = new Blob(
      [
        serializeSrt({
          lines: captions.map((c) => [{ ...c, text: c.text.trim() }]),
        }),
      ],
      { type: "text/plain;charset=utf-8" },
    );
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = project.name + ".srt";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  const full = project.scenes.length >= MAX_SCENES;
  return (
    <div className="fx-tools">
      <h3>Субтитры · Whisper</h3>
      <p>
        Распознавание выполняется локально. Новый результат заменит текущие
        субтитры.
      </p>
      <label>
        Источник речи
        <select value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="video">Звук всех видеосцен</option>
          <option value="audio">Дорожка «Музыка»</option>
        </select>
      </label>
      <label>
        Язык
        <select value={language} onChange={(e) => setLanguage(e.target.value)}>
          {Object.entries({
            auto: "Определить",
            ru: "Русский",
            kk: "Қазақша",
            en: "English",
            uk: "Українська",
            de: "Deutsch",
            fr: "Français",
            es: "Español",
            zh: "中文",
          }).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <button
        className="primary"
        onClick={() =>
          task("Whisper распознаёт речь…", async () => {
            const result = await api<{ captions: Caption[] }>("/transcribe", {
              method: "POST",
              body: JSON.stringify({ project, language, source }),
            });
            replace(result.captions);
          })
        }
      >
        Распознать речь
      </button>
      <input
        hidden
        type="file"
        accept=".srt,.vtt"
        ref={file}
        onChange={(e) => {
          const inputFile = e.target.files?.[0];
          e.target.value = "";
          if (inputFile)
            void task("Читаю субтитры…", async () => {
              if (inputFile.size > 262144) throw Error("Максимум 256 КБ");
              const input = (await inputFile.text()).replace(/^\uFEFF/, "");
              const parsed = (
                /\.vtt$/i.test(inputFile.name) ? parseVtt : parseSrt
              )({ input });
              replace(
                parsed.captions.map((c) => ({ ...c, pageBreakAfter: true })),
              );
            });
        }}
      />
      <button className="secondary" onClick={() => file.current?.click()}>
        Импорт SRT / VTT
      </button>
      {!!captions.length && (
        <>
          <label>
            Оформление
            <select
              value={project.captionStyle ?? "highlight"}
              onChange={(e) =>
                onChange({
                  ...project,
                  captionStyle: e.target.value as Project["captionStyle"],
                })
              }
            >
              <option value="highlight">Подсветка речи</option>
              <option value="plain">Без подсветки</option>
              <option value="off">Скрыть в видео</option>
            </select>
          </label>
          <p>
            Таймкоды закреплены на шкале. После перестановки сцен обновите
            распознавание.
          </p>
          {captions.some((c) => c.endMs > totalMs) && (
            <p role="status">
              Часть субтитров выходит за конец ролика. Таймкоды сохранены в
              проекте и SRT.
            </p>
          )}
          <div className="fx-lines">
            {captions.map((c, i) => (
              <div key={i} className="fx-line">
                <button
                  title="Перейти к реплике"
                  onClick={() => onSeek(Math.ceil((c.startMs * FPS) / 1000))}
                >
                  {(c.startMs / 1000).toFixed(2)} с
                </button>
                <input
                  aria-label={"Реплика " + (i + 1)}
                  dir="auto"
                  maxLength={300}
                  value={c.text}
                  onChange={(e) => {
                    const next = e.target.value;
                    const value =
                      c.text.startsWith(" ") && next && !next.startsWith(" ")
                        ? (" " + next).slice(0, 300)
                        : next;
                    onChange({
                      ...project,
                      captions: captions.map((entry, n) =>
                        i === n ? { ...entry, text: value } : entry,
                      ),
                    });
                  }}
                />
              </div>
            ))}
          </div>
          <button className="secondary" onClick={download}>
            Скачать SRT
          </button>
          <button
            className="secondary"
            onClick={() => onChange({ ...project, captions: [] })}
          >
            Убрать субтитры
          </button>
        </>
      )}
      {status && !status.startsWith("HyperFrames") && (
        <p role="status">{status}</p>
      )}
      {error && <p role="alert">{error}</p>}
      <hr />
      <h3>Заставка · HyperFrames</h3>
      <p>
        Создаст отдельный MP4 в медиатеке и вставит его после текущей сцены.
      </p>
      <label>
        Заголовок
        <textarea
          maxLength={80}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <label>
        Стиль
        <select value={preset} onChange={(e) => setPreset(e.target.value)}>
          <option value="orbit">Орбита · индиго</option>
          <option value="press">Плакат · бумага</option>
          <option value="pulse">Пульс · лайм</option>
        </select>
      </label>
      <label>
        Длина · {duration} с
        <input
          type="range"
          min={1}
          max={10}
          value={duration}
          onChange={(e) => setDuration(Number(e.target.value))}
        />
      </label>
      <button
        className="primary"
        disabled={full || !text.trim()}
        onClick={() =>
          task("HyperFrames создаёт MP4…", async () => {
            onClip(
              await api<Asset>("/hyperframes", {
                method: "POST",
                body: JSON.stringify({ text, preset, duration }),
              }),
            );
          })
        }
      >
        {full ? "Достигнут лимит сцен" : "Создать заставку"}
      </button>
      {status.startsWith("HyperFrames") && <p role="status">{status}</p>}
    </div>
  );
}
