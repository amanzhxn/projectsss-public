import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Heart,
  LoaderCircle,
  Sparkles,
  X,
} from "lucide-react";
import {
  dimensionsFor,
  durationOf,
  FPS,
  seconds,
  type Project,
  type Scene,
} from "./video/model";

const ChatPlayer = lazy(() => import("./ChatPlayer"));

export type Template = {
  id: string;
  name: string;
  category: string;
  description: string;
  cover: string | null;
  style: string;
  label: string;
  accent: string;
  scenes: Scene[];
  format?: Project["format"];
  project?: Project;
};

export function templateSeconds(t: Template) {
  return Number(seconds(durationOf(t.scenes)).toFixed(2));
}

// Only references are kept on this device. The source material, captions and
// scene text always come from an authenticated project, not browser storage.
export function useMyTemplates(owner: string, projects: Project[]) {
  const key = "titan:" + owner + ":templates";
  const [ids, setIds] = useState<string[]>(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(key) ?? "[]");
      if (Array.isArray(stored))
        return stored.filter((id) => typeof id === "string");
    } catch {
      /* local storage may be disabled */
    }
    return [];
  });
  const mine = projects
    .filter((p) => ids.includes(p.id))
    .map(
      (p): Template => ({
        id: "mine:" + p.id,
        name: p.name,
        category: "Мои шаблоны",
        description:
          "Новая копия последней сохранённой версии. Оригинал останется в проектах.",
        cover: p.scenes[0].image,
        style: p.scenes[0].image ? "photo" : "custom",
        accent: p.scenes[0].color,
        label: p.scenes[0].text || p.name,
        scenes: p.scenes,
        format: p.format,
        project: p,
      }),
    );
  function toggle(id: string) {
    const selected = ids.includes(id);
    const next = selected ? ids.filter((v) => v !== id) : [...ids, id];
    setIds(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      return "Настройка сохранится только до перезагрузки страницы.";
    }
    return selected
      ? "Проект убран из шаблонов. Оригинал на месте."
      : "Шаблон добавлен в «Обзор» и «Избранное» на этом устройстве.";
  }
  return { mine, toggle };
}

export function TemplateFeed({
  current,
  items,
  favorite,
  busy,
  onFavorite,
  onUse,
  onClose,
  onSelect,
  notice,
}: {
  current: Template;
  items: Template[];
  favorite: boolean;
  busy: boolean;
  onFavorite: () => void;
  onUse: (viaChat: boolean) => void;
  onClose: () => void;
  onSelect: (t: Template) => void;
  notice?: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const touch = useRef<number | null>(null);
  const index = items.findIndex((t) => t.id === current.id);
  const { width, height } = dimensionsFor(current.format);
  const move = (delta: number) => {
    if (items.length > 1 && !busy)
      onSelect(items[(index + delta + items.length) % items.length]);
  };
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label="Просмотр шаблонов"
      className="template-feed"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) dialog.current?.close();
      }}
      onKeyDown={(e) => {
        if (
          e.target instanceof HTMLInputElement ||
          e.altKey ||
          e.ctrlKey ||
          e.metaKey
        )
          return;
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          move(e.key === "ArrowDown" ? 1 : -1);
        }
      }}
    >
      <section className="detail-modal">
        <button
          type="button"
          className="icon modal-close"
          aria-label="Закрыть"
          autoFocus
          onClick={() => dialog.current?.close()}
        >
          <X size={18} />
        </button>
        <div
          className="feed-player"
          onTouchStart={(e) => {
            touch.current =
              e.touches.length === 1 &&
              !(e.target as HTMLElement).closest("button,input")
                ? e.touches[0].clientY
                : null;
          }}
          onTouchEnd={(e) => {
            if (touch.current !== null) {
              const distance = touch.current - e.changedTouches[0].clientY;
              if (Math.abs(distance) > 60) move(distance > 0 ? 1 : -1);
              touch.current = null;
            }
          }}
        >
          <Suspense
            fallback={
              <LoaderCircle className="spin" aria-label="Загружаю шаблон" />
            }
          >
            <ChatPlayer key={current.id} body={current.project ?? current} />
          </Suspense>
        </div>
        <div className="detail-copy">
          {index >= 0 && items.length > 1 && (
            <div className="feed-navigation">
              <button
                type="button"
                className="icon"
                aria-label="Предыдущий шаблон"
                disabled={busy}
                onClick={() => move(-1)}
              >
                <ArrowUp size={17} />
              </button>
              <span>
                {index + 1} / {items.length}
              </span>
              <button
                type="button"
                className="icon"
                aria-label="Следующий шаблон"
                disabled={busy}
                onClick={() => move(1)}
              >
                <ArrowDown size={17} />
              </button>
            </div>
          )}
          <span className="eyebrow">{current.category}</span>
          <h2 aria-live="polite">{current.name}</h2>
          <p>{current.description}</p>
          <div className="specs">
            <span>
              {current.format ?? "9:16"}
              <small>Формат</small>
            </span>
            <span>
              {templateSeconds(current)} с<small>Длительность</small>
            </span>
            <span>
              {current.scenes.length}
              <small>Сцены</small>
            </span>
          </div>
          <p className="muted">
            MP4 · {width} × {height} · {FPS} fps. До экспорта можно поменять
            кадр, текст и материалы.
          </p>
          <button
            className="primary"
            type="button"
            disabled={busy}
            onClick={() => onUse(false)}
          >
            Использовать шаблон <ArrowRight size={17} />
          </button>
          <button
            className="secondary"
            type="button"
            disabled={busy}
            onClick={() => onUse(true)}
          >
            <Sparkles size={16} /> Создать проект в AI-студии
          </button>
          <button
            className="secondary"
            type="button"
            onClick={onFavorite}
            aria-pressed={favorite}
            disabled={busy}
          >
            <Heart size={16} fill={favorite ? "currentColor" : "none"} />
            {current.project
              ? "Убрать из моих шаблонов"
              : favorite
                ? "Убрать из избранного"
                : "Сохранить в избранное"}
          </button>
        </div>
      </section>
      {notice}
    </dialog>
  );
}
