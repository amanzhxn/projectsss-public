import styles from "./video/styles.json";
import { useState, useEffect } from "react";
import {
  Plus,
  Heart,
  Trash2,
  ArrowRight,
  Check,
  AudioLines,
  Palette,
  Clapperboard,
  Package,
  Type,
  Search,
  SearchX,
  LockKeyhole,
  Zap,
  Upload,
} from "lucide-react";
import { api } from "./api";
import { EmptyState, LoadState } from "./WorkspaceUI";
import type { Asset } from "./video/model";
type Skill = {
  id: string;
  name: string;
  description: string;
  size: number;
  author: string;
  mine?: boolean;
  liked?: boolean;
  likes: number;
  builtin?: boolean;
};
type Library = {
  active: string | null;
  skills: Skill[];
  examples: { name: string; url: string }[];
};
function Instruction({ skill }: { skill: Skill }) {
  const [text, setText] = useState(""),
    [error, setError] = useState("");
  return (
    <details
      onToggle={async (e) => {
        if (!e.currentTarget.open || text) return;
        setError("");
        try {
          const result = await api<{ instruction: string }>(
            "/skills/" + skill.id + "/instruction",
          );
          setText(result.instruction);
        } catch {
          setError("Не удалось загрузить текст. Раскрой инструкцию ещё раз.");
        }
      }}
    >
      <summary>
        Инструкция · {skill.size.toLocaleString("ru-RU")} знаков
      </summary>
      <p>{text || error || "Загрузка…"}</p>
    </details>
  );
}
export function Skills({
  studio,
  upload,
  notify,
}: {
  studio: () => void;
  upload: (file: File) => Promise<Asset | null>;
  notify: (msg: string) => void;
}) {
  const [data, setData] = useState<Library>(),
    [tab, setTab] = useState("Стандартные"),
    [query, setQuery] = useState(""),
    [busy, setBusy] = useState(false),
    [example, setExample] = useState(""),
    [error, setError] = useState("");
  async function load() {
    setData(await api<Library>("/skills"));
  }
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, []);
  async function act(fn: () => Promise<void>) {
    setError("");
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const list = data?.skills.filter((item) =>
    tab === "Стандартные"
      ? item.builtin
      : tab === "Мои"
        ? item.mine
        : !item.builtin,
  );
  const filtered = list?.filter((s) =>
    [s.name, s.description, s.author]
      .join(" ")
      .toLocaleLowerCase("ru")
      .includes(query.trim().toLocaleLowerCase("ru")),
  );
  const posting = tab === "Публикация";
  const active = data?.skills.find((s) => s.id === data.active);
  function select(id: string | null) {
    return act(async () => {
      await api("/skills/active", {
        method: "PUT",
        body: JSON.stringify({ id }),
      });
      if (id) studio();
      else await load();
    });
  }
  return (
    <section className="content account-page skills-page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">БИБЛИОТЕКА СТУДИИ</div>
          <h1>Скиллы</h1>
          <p>
            Выбери инструкцию для агента или поделись своим приёмом монтажа.
          </p>
        </div>
        {!posting && (
          <button
            className="primary"
            onClick={() => {
              setError("");
              setTab("Публикация");
            }}
          >
            <Plus size={16} />
            Создать скилл
          </button>
        )}
      </div>
      <div
        className="skill-tabs actions"
        aria-label="Каталог скиллов"
        role="group"
      >
        {["Стандартные", "Сообщество", "Мои"].map((item) => (
          <button
            key={item}
            disabled={busy}
            className={tab === item ? "chosen" : ""}
            aria-pressed={tab === item}
            onClick={() => {
              setTab(item);
              setQuery("");
              setError("");
            }}
          >
            {item}
          </button>
        ))}
        {active && (
          <button
            className="switch-link"
            disabled={busy}
            onClick={() => select(null)}
          >
            Отключить «{active.name}»
          </button>
        )}
      </div>
      {!data && (
        <LoadState
          message="Загружаю скиллы…"
          error={error}
          retry={() => {
            setError("");
            void load().catch((e) => setError(e.message));
          }}
        />
      )}
      {error && data && (
        <p role="alert" className="studio-error account-error">
          {error}
        </p>
      )}
      {posting ? (
        <form
          className="panel stack publish"
          onSubmit={(e) => {
            e.preventDefault();
            const values = Object.fromEntries(new FormData(e.currentTarget));
            void act(async () => {
              await api("/skills", {
                method: "POST",
                body: JSON.stringify({ ...values, example }),
              });
              await load();
              setTab("Мои");
              setExample("");
              notify("Скилл опубликован");
            });
          }}
        >
          <h2>Новый скилл</h2>
          <label>
            Название
            <input
              name="name"
              placeholder="Например, трейлер за 15 секунд"
              required
              maxLength={60}
            />
          </label>
          <label>
            Краткое описание
            <input
              name="description"
              placeholder="Как изменится ролик"
              required
              maxLength={180}
            />
          </label>
          <label>
            Инструкция для агента
            <textarea
              name="instruction"
              required
              rows={5}
              maxLength={32000}
              placeholder="Опиши структуру, темп, цвета и стиль титров…"
            />
          </label>
          <label>
            Импорт SKILL.md или TXT · до 32 000 знаков
            <input
              type="file"
              accept=".md,.txt"
              onChange={async (e) => {
                const file = e.target.files?.[0],
                  field =
                    e.target.form?.querySelector<HTMLTextAreaElement>(
                      "[name=instruction]",
                    );
                e.target.value = "";
                if (!file || !field) return;
                try {
                  if (file.size > 128000) throw Error("Слишком большой файл");
                  const text = await file.text();
                  if (
                    !text.trim() ||
                    text.includes("\0") ||
                    text.length > 32000
                  )
                    throw Error("Нужен текст от 1 до 32 000 знаков");
                  field.value = text;
                  setError("");
                } catch (err) {
                  setError((err as Error).message);
                }
              }}
            />
          </label>
          <label>
            Видеопример
            <select
              required
              value={example}
              onChange={(e) => setExample(e.target.value)}
            >
              <option value="">Выбери из медиатеки или экспорта</option>
              {data?.examples.map((item, i) => (
                <option key={item.url} value={item.url}>
                  {i + 1}. {item.name}
                </option>
              ))}
            </select>
          </label>
          <label className="secondary upload-example">
            <Upload size={16} />
            Загрузить видео
            <input
              type="file"
              disabled={busy}
              accept=".mp4,.mov,.webm"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file)
                  void act(async () => {
                    const item = await upload(file);
                    if (item?.kind === "video") {
                      await load();
                      setExample(item.url);
                    } else setError("Выбери видео MP4, MOV или WebM.");
                  });
                e.target.value = "";
              }}
            />
          </label>
          {example && (
            <video key={example} src={example} controls playsInline />
          )}
          <div className="provider-private">
            <LockKeyhole size={16} aria-hidden="true" />
            <p>
              После публикации все пользователи этой студии увидят твой логин,
              текст инструкции и выбранное видео целиком.
            </p>
          </div>
          <button className="primary" disabled={busy || !example}>
            {busy ? "Подожди…" : "Опубликовать"}
          </button>
        </form>
      ) : (
        <>
          {tab === "Сообщество" && (
            <p className="ranking">Сначала самые популярные по числу лайков</p>
          )}
          {data && (
            <div
              className="skill-search search"
              role="search"
              aria-label="Поиск скиллов"
            >
              <Search size={16} aria-hidden="true" />
              <input
                aria-label="Найти скилл"
                placeholder="Найти скилл"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          )}
          <div className="skill-grid">
            {filtered?.map((s, index) => {
              const Icon = [
                Zap,
                Clapperboard,
                AudioLines,
                Package,
                Type,
                Palette,
              ][index % 6];
              const chosen = data?.active === s.id;
              return (
                <article
                  key={s.id}
                  className={
                    "panel stack skill-card " + (chosen ? "current" : "")
                  }
                >
                  {s.builtin && Object.hasOwn(styles, s.id) ? (
                    <video
                      muted
                      loop
                      controls
                      playsInline
                      preload="metadata"
                      aria-label={"Пример оформления " + s.name}
                      src={"/previews/" + s.id + ".mp4#t=0.8"}
                    />
                  ) : s.builtin ? (
                    <div className={"badge tone" + (index % 6)}>
                      <Icon size={21} />
                    </div>
                  ) : (
                    <video
                      src={"/api/skills/" + s.id + "/example"}
                      aria-label={"Видеопример " + s.name}
                      controls
                      preload="metadata"
                      playsInline
                    />
                  )}
                  <div className="skill-meta">
                    <span>{s.builtin ? "ТИТАН" : "@" + s.author}</span>
                    {!s.builtin && (
                      <button
                        className={s.liked ? "green" : ""}
                        aria-label={s.liked ? "Снять лайк" : "Поставить лайк"}
                        aria-pressed={s.liked}
                        disabled={!!s.mine || busy}
                        onClick={() =>
                          act(async () => {
                            await api("/skills/" + s.id + "/like", {
                              method: s.liked ? "DELETE" : "PUT",
                            });
                            await load();
                          })
                        }
                      >
                        <Heart
                          size={16}
                          fill={s.liked ? "currentColor" : "none"}
                        />
                        {s.likes}
                      </button>
                    )}
                  </div>
                  <div>
                    <h2>{s.name}</h2>
                    <p>{s.description}</p>
                  </div>
                  <Instruction skill={s} />
                  <div className="actions">
                    <button
                      className={chosen ? "primary" : "secondary"}
                      disabled={busy}
                      onClick={() => select(s.id)}
                    >
                      {chosen ? (
                        <>
                          <Check size={16} />В студию
                        </>
                      ) : (
                        <>
                          Применить <ArrowRight size={15} />
                        </>
                      )}
                    </button>
                    {s.mine && (
                      <button
                        className="icon"
                        disabled={busy}
                        aria-label="Снять с публикации"
                        onClick={() => {
                          if (
                            confirm(
                              "Удалить скилл из каталога? Видео останется у тебя.",
                            )
                          )
                            void act(async () => {
                              await api("/skills/" + s.id, {
                                method: "DELETE",
                              });
                              await load();
                            });
                        }}
                      >
                        <Trash2 size={16} />
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
          {filtered?.length === 0 && (
            <EmptyState
              icon={query.trim() ? SearchX : Clapperboard}
              title={
                query.trim()
                  ? "Нет совпадений"
                  : tab === "Мои"
                    ? "Ты ещё не публиковал скиллы"
                    : "Пока нет публикаций"
              }
              actions={
                query.trim() ? (
                  <button className="secondary" onClick={() => setQuery("")}>
                    Очистить поиск
                  </button>
                ) : undefined
              }
            >
              {query.trim()
                ? "Попробуй другое название или тему."
                : "Добавь инструкцию и видеопример, чтобы другие могли её попробовать."}
            </EmptyState>
          )}
        </>
      )}
    </section>
  );
}
