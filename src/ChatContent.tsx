import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Copy, LoaderCircle, Square, X } from "lucide-react";
import type { Asset } from "./video/model";
import { ReferenceRubric, type ReferenceCheck } from "./ReferenceTools";

export const modes = {
  fast: { name: "Fast", hint: "Черновик без пробного рендера", calls: 1 },
  professional: {
    name: "Professional",
    hint: "Монтаж и локальная проверка превью",
    calls: 3,
  },
  masterpiece: {
    name: "Masterpiece",
    hint: "Расширенная проверка, до двух разборов с AI",
    calls: 4,
  },
};
export type Quality = keyof typeof modes;
export type Attachment = Asset & { reference: boolean };
export type Production = {
  quality: Quality;
  calls: number;
  usage?: { input: number; output: number };
  tools: {
    id: string;
    label: string;
    status: "ok" | "skipped" | "error";
    detail: string;
    ms: number;
  }[];
  passes: {
    warnings: string[];
    referenceRubric?: ReferenceCheck[];
    metrics?: {
      width?: number;
      height?: number;
      checkedFrames?: number;
      fps?: number;
      durationMs?: number;
      audio?: { status?: string; rmsDb?: number; peakDb?: number };
    } | null;
  }[];
  fixes: string[];
  notes: string[];
};

export function ProductionLog({ report }: { report: Production }) {
  return (
    <details className="production-log">
      <summary>
        {modes[report.quality]?.name ?? "Монтаж"} · Вызовы модели:{" "}
        {report.calls}
        {" · Проверки: "}
        {report.passes.length}
      </summary>
      {report.usage && (
        <p>
          Токены: {report.usage.input} входящих · {report.usage.output}{" "}
          исходящих
        </p>
      )}
      {report.tools.map((tool, index) => (
        <details className="production-step" key={tool.id + ":" + index}>
          <summary>
            <span>{tool.label}</span>
            <span className={"tool-" + tool.status}>
              {
                { ok: "Готово", skipped: "Пропущено", error: "Ошибка" }[
                  tool.status
                ]
              }
              {Number.isFinite(tool.ms) &&
                " · " + tool.ms.toLocaleString("ru") + " мс"}
            </span>
          </summary>
          {tool.detail && <p>{tool.detail}</p>}
        </details>
      ))}
      {report.passes.map(({ warnings, metrics: m, referenceRubric }, index) => (
        <div className="production-pass" key={index}>
          <strong>Проверка {index + 1}</strong>
          {m && (
            <p>
              {[
                m.width && m.height && m.width + " × " + m.height,
                m.fps && m.fps + " fps",
                m.durationMs && Number((m.durationMs / 1000).toFixed(2)) + " с",
                typeof m.checkedFrames === "number" &&
                  "Проверено кадров: " + m.checkedFrames,
                typeof m.audio?.peakDb === "number" &&
                  "Пик: " + m.audio.peakDb + " дБ",
                typeof m.audio?.rmsDb === "number" &&
                  "RMS: " + m.audio.rmsDb + " дБ",
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
          {warnings.map((s, i) => (
            <p key={i} className="shot-error">
              {s}
            </p>
          ))}
          {referenceRubric && <ReferenceRubric checks={referenceRubric} />}
        </div>
      ))}
      {report.fixes.map((s, i) => (
        <p key={i}>Исправлено: {s}</p>
      ))}
      {report.notes.map((s, i) => (
        <p key={i}>{s}</p>
      ))}
    </details>
  );
}

// A bounded Markdown subset. Plain React text by design: no HTML, images,
// remote resource requests, or provider-authored action links.
function inline(text: string) {
  const token = /(\x60[^\x60\n]+\x60|\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g;
  return text.split(token).map((part, i) => {
    if (i % 2 === 0) return part;
    if (part.startsWith("**"))
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("*")) return <em key={i}>{part.slice(1, -1)}</em>;
    return <code key={i}>{part.slice(1, -1)}</code>;
  });
}
export const ChatText = memo(function ChatText({ text }: { text: string }) {
  const lines = text.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  const list = /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    if (/^\x60{3}/.test(line)) {
      const code: string[] = [];
      while (++i < lines.length && !/^\x60{3}/.test(lines[i]))
        code.push(lines[i]);
      blocks.push(
        <pre key={i}>
          <code>{code.join("\n")}</code>
        </pre>,
      );
    } else if (list.test(line)) {
      const ordered = /^\s*\d/.test(line);
      const List = ordered ? "ol" : "ul";
      const children: ReactNode[] = [];
      while (
        i < lines.length &&
        list.test(lines[i]) &&
        /^\s*\d/.test(lines[i]) === ordered
      ) {
        children.push(<li key={i}>{inline(lines[i].replace(list, "$1"))}</li>);
        i++;
      }
      blocks.push(<List key={--i}>{children}</List>);
    } else if (/^#{1,6}\s/.test(line)) {
      blocks.push(<h3 key={i}>{inline(line.replace(/^#{1,6}\s+/, ""))}</h3>);
    } else if (/^>\s/.test(line)) {
      blocks.push(<blockquote key={i}>{inline(line.slice(2))}</blockquote>);
    } else {
      blocks.push(<p key={i}>{inline(line)}</p>);
    }
  }
  return <div className="chat-text">{blocks}</div>;
});

export function CopyMessage({ text }: { text: string }) {
  const [notice, setNotice] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      title="Скопировать текст"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setNotice("Скопировано");
        } catch {
          setNotice("Выдели текст вручную");
        }
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setNotice(""), 2300);
      }}
    >
      {notice === "Скопировано" ? <Check size={13} /> : <Copy size={13} />}
      <span aria-live="polite">{notice || "Копировать"}</span>
    </button>
  );
}

export function Activity({
  steps,
  stop,
}: {
  steps: string[];
  stop: () => void;
}) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(
      () => setSeconds(Math.floor((Date.now() - start) / 1000)),
      1000,
    );
    return () => clearInterval(timer);
  }, []);
  return (
    <section className="chat-activity">
      <div className="chat-wait">
        <LoaderCircle className="spin" size={16} />
        <span role="status">{steps.at(-1)}</span>
        <small>
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
        </small>
        <button type="button" onClick={stop} title="Остановить (Esc)" autoFocus>
          <Square size={10} fill="currentColor" /> Остановить
        </button>
      </div>
      {steps.length > 1 && (
        <details>
          <summary>Ход работы · {steps.length}</summary>
          <ol>
            {steps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}

export const AttachmentList = memo(function AttachmentList({
  items,
  onChange,
}: {
  items: Attachment[];
  onChange?: (items: Attachment[]) => void;
}) {
  const [preview, setPreview] = useState<Attachment | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (preview) dialog.current?.showModal();
  }, [preview]);
  if (!items.length) return null;
  return (
    <div className="attached">
      {items.map((a) => (
        <div key={a.id} className="attachment" title={a.name}>
          <button
            type="button"
            className="asset-thumb"
            aria-label={"Просмотреть " + a.name}
            onClick={() => setPreview(a)}
          >
            {a.kind === "video" ? (
              <video src={a.url} muted playsInline preload="metadata" />
            ) : a.kind === "audio" ? (
              <span className="audio-chip">♫</span>
            ) : (
              <img src={a.url} alt="" loading="lazy" />
            )}
          </button>
          <div>
            <span>{a.name}</span>
            {onChange ? (
              <button
                type="button"
                className={a.reference ? "reference" : ""}
                aria-pressed={a.reference}
                title="Сменить роль материала"
                onClick={() =>
                  onChange(
                    items.map((x) =>
                      x.id === a.id ? { ...x, reference: !x.reference } : x,
                    ),
                  )
                }
              >
                {a.reference ? "Референс" : "Исходник"} ⇄
              </button>
            ) : (
              <small>{a.reference ? "Референс" : "Исходник"}</small>
            )}
          </div>
          {onChange && (
            <button
              type="button"
              aria-label={"Убрать " + a.name}
              onClick={() => onChange(items.filter((x) => x.id !== a.id))}
            >
              <X size={15} />
            </button>
          )}
        </div>
      ))}
      {preview && (
        <dialog
          ref={dialog}
          className="chat-media"
          aria-label={preview.name}
          onClose={() => setPreview(null)}
          onClick={(e) => {
            if (e.target === e.currentTarget) dialog.current?.close();
          }}
        >
          <div>
            {preview.kind === "audio" ? (
              <audio src={preview.url} controls />
            ) : preview.kind === "video" ? (
              <video src={preview.url} playsInline controls />
            ) : (
              <img src={preview.url} alt={preview.name} />
            )}
            <strong>{preview.name}</strong>
            <button
              type="button"
              className="icon"
              aria-label="Закрыть просмотр"
              onClick={() => dialog.current?.close()}
            >
              <X size={20} />
            </button>
          </div>
        </dialog>
      )}
    </div>
  );
});
