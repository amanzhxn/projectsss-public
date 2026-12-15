import { memo, useState } from "react";
import { ArrowRight, Check, Download, Film, Play } from "lucide-react";
import { ProductionLog, type Attachment, type Production } from "./ChatContent";
import {
  ReferenceResult,
  type AppliedRecipe,
  type TechniqueReferences,
} from "./ReferenceTools";
import {
  dimensionsFor,
  durationOf,
  frames,
  FPS,
  seconds,
  type Asset,
  type Folder,
  type Project,
} from "./video/model";
import styles from "./video/styles.json";

export type Message = {
  attachments?: Attachment[];
  referenceMode?: "techniques";
  id: string;
  role: "user" | "assistant";
  text: string;
  proposal?: {
    revision?: number | null;
    brief?: {
      goal: string;
      audience: string;
      platform: string;
      tone: string;
      concept: string;
      storyboard: string[];
    } | null;
    review?: {
      production?: Production;
      editor: string | null;
      mode: string;
      totalFrames: number;
      animated: number;
      speech: string;
      fixes: string[];
    };
    warnings?: string[];
    references?: TechniqueReferences | null;
    recipe?: AppliedRecipe | null;
    graphics?: { index: number; label: string; labels: string[] }[];
    photos?: {
      index: number;
      query: string;
      broadened?: string;
      credit?: string;
      warning?: string;
      url?: string;
    }[];
    body: Pick<
      Project,
      "name" | "scenes" | "audio" | "captions" | "captionStyle" | "format"
    >;
    projectId: string | null;
  } | null;
  appliedProject?: string | null;
};

type Proposal = NonNullable<Message["proposal"]>;

// Keep history cards stable while the composer changes or a reply streams.
export const ChatProposal = memo(function ChatProposal({
  item,
  working,
  applying,
  current,
  assets,
  folders,
  defaultFolder,
  onPreview,
  apply,
}: {
  item: Message;
  working: boolean;
  applying: string | null;
  current?: Project;
  assets: Asset[];
  folders: Folder[];
  defaultFolder?: string;
  onPreview: (proposal: Proposal) => void;
  apply: (item: Message, folder: string, exportNow: boolean) => Promise<void>;
}) {
  const [folder, setFolder] = useState(defaultFolder ?? "");
  const proposal = item.proposal;
  if (!proposal) return null;
  const { body } = proposal;
  const original =
    proposal.projectId &&
    proposal.projectId === current?.id &&
    proposal.revision === current.revision
      ? current
      : undefined;
  const { width, height } = dimensionsFor(body.format ?? original?.format);
  const mediaMap = new Map<string, string>();
  for (const scene of body.scenes) {
    if (scene.video) mediaMap.set(scene.video.url, "Видео");
    else if (scene.image) mediaMap.set(scene.image, "Фото");
  }
  const audio = body.audio === undefined ? original?.audio : body.audio;
  if (audio) mediaMap.set(audio.url, "Аудио");
  const media = [...mediaMap];
  return (
    <div className="chat-proposal">
      <div>
        <Film size={17} />
        <strong>{proposal.body.name}</strong>
        <span>
          {proposal.body.scenes.length} сц. ·{" "}
          {Number(seconds(durationOf(proposal.body.scenes)).toFixed(2))} с
        </span>
      </div>
      <button
        className="secondary open-cut"
        type="button"
        onClick={() => onPreview(proposal)}
      >
        <Play size={14} /> Смотреть монтаж
      </button>
      {proposal.references?.mode === "techniques" && (
        <ReferenceResult
          analysis={proposal.references}
          recipe={proposal.recipe}
        />
      )}
      {proposal.brief && (
        <details className="plan-review">
          <summary>Замысел и раскадровка</summary>
          <p>
            <strong>Цель:</strong> {proposal.brief.goal}
          </p>
          <p>
            <strong>Для кого:</strong> {proposal.brief.audience}
          </p>
          <p>
            <strong>Площадка:</strong> {proposal.brief.platform}
          </p>
          <p>
            <strong>Тон:</strong> {proposal.brief.tone}
          </p>
          <p>{proposal.brief.concept}</p>
          <ol>
            {proposal.brief.storyboard.map((shot, i) => (
              <li key={i}>{shot}</li>
            ))}
          </ol>
        </details>
      )}
      {media.length > 0 && (
        <details className="plan-review">
          <summary>Материалы в монтаже · {media.length}</summary>
          <ul>
            {media.map(([url, role]) => {
              const known = assets.find((a) => a.url === url);
              return (
                <li key={url}>
                  {role} ·{" "}
                  {known?.name ??
                    (url.startsWith("/media/")
                      ? url.slice(7)
                      : "Материал проекта")}
                </li>
              );
            })}
          </ul>
        </details>
      )}
      <ol className="proposal-shots">
        {proposal.body.scenes.map((scene, index) => {
          const g = proposal?.graphics?.find((g) => g.index === index);
          const photo = proposal?.photos?.find((p) => p.index === index);
          return (
            <li key={index}>
              <span>
                <b className="shot-number">
                  {String(index + 1).padStart(2, "0")}
                </b>
                {scene.video && (
                  <video
                    className="shot-clip"
                    controls
                    playsInline
                    muted
                    preload="metadata"
                    src={
                      scene.video.url +
                      "#t=" +
                      (scene.video.trim + Math.min(1, scene.duration * 0.65))
                    }
                    aria-label={
                      g ? "Графика · " + g.label : "Видео сцены " + (index + 1)
                    }
                  />
                )}
                {(photo?.url || scene.image) && (
                  <img
                    className="shot-thumb"
                    alt={photo?.query ?? "Исходник сцены " + (index + 1)}
                    loading="lazy"
                    src={photo?.url ?? scene.image ?? undefined}
                  />
                )}
                {scene.text || "Без текста"}
                {g && (
                  <em className="shot-design">
                    {" "}
                    · HyperFrames · {g.label}
                    {g.labels.length ? " · " + g.labels.join(" / ") : ""}
                  </em>
                )}
                {scene.style && (
                  <em className="shot-design"> · {styles[scene.style]}</em>
                )}
                {photo?.broadened && (
                  <span className="shot-error">
                    Найдено по запросу «{photo.broadened}». Проверь соответствие
                    исходной задаче.
                  </span>
                )}
                {photo?.warning && (
                  <span className="shot-error">
                    {photo.query} — {photo.warning}
                  </span>
                )}
                {scene.motion && scene.motion !== "still"
                  ? " · " +
                    {
                      rise: "подъём",
                      pop: "пружина",
                      reveal: "раскрытие",
                      words: "по словам",
                      slam: "удар",
                      focus: "в фокус",
                    }[scene.motion]
                  : ""}
                {scene.transition === "wipe" ? " · шторка" : ""}
              </span>
              <small>
                {Number(seconds(frames(scene.duration)).toFixed(2))} сек
              </small>
            </li>
          );
        })}
      </ol>
      {proposal.review?.production && (
        <ProductionLog report={proposal.review.production} />
      )}
      {proposal.review && (
        <details className="plan-review">
          <summary>
            Ревью монтажа ·{" "}
            {Number((proposal.review.totalFrames / FPS).toFixed(2))} с
          </summary>
          {proposal.review.editor && <p>{proposal.review.editor}</p>}
          <p>
            Remotion · анимация в {proposal.review.animated} из{" "}
            {proposal.body.scenes.length} сцен
          </p>
          <p>
            HyperFrames ·{" "}
            {proposal.review.mode === "more"
              ? "Максимум"
              : proposal.review.mode === "off"
                ? "Выкл"
                : "Авто"}{" "}
            · готово клипов {proposal.graphics?.length ?? 0}
          </p>
          <p>Whisper · {proposal.review.speech}</p>
          {proposal.review.fixes.map((fix, i) => (
            <p key={i}>{fix}</p>
          ))}
        </details>
      )}
      {proposal.warnings?.map((warning, i) => (
        <p key={i} className="shot-error">
          {warning}
        </p>
      ))}
      {proposal.photos?.some((p) => p.credit) && (
        <details className="photo-source">
          <summary>Источники и лицензии фотографий</summary>
          {proposal.photos
            .filter((p) => p.credit)
            .map((p) => (
              <p key={p.index}>
                Сцена {p.index + 1} · {p.credit}
              </p>
            ))}
          <p>Проверь снимки и укажи авторство при публикации.</p>
        </details>
      )}
      {!proposal.projectId && !item.appliedProject && folders.length > 0 && (
        <select
          className="folder-select"
          aria-label="Папка нового проекта"
          value={folder}
          disabled={working}
          onChange={(e) => setFolder(e.target.value)}
        >
          <option value="">Без папки</option>
          {folders.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
              {f.disk ? " · диск" : ""}
            </option>
          ))}
        </select>
      )}
      <p className="proposal-output">
        MP4 · {width} × {height} · {FPS} fps
      </p>
      <section className="proposal-actions">
        <button
          className={item.appliedProject ? "secondary" : "primary"}
          disabled={working}
          onClick={() => void apply(item, folder, false)}
        >
          {item.appliedProject ? (
            <>
              <Check size={16} />
              Открыть проект
            </>
          ) : (
            <>
              {applying === item.id
                ? "Применяем…"
                : proposal.projectId
                  ? "Применить правки"
                  : "Создать проект"}
              <ArrowRight size={16} />
            </>
          )}
        </button>

        <button
          type="button"
          className="secondary"
          disabled={working}
          onClick={() => void apply(item, folder, true)}
        >
          <Download size={15} />
          {item.appliedProject
            ? "Экспорт текущей версии в MP4"
            : proposal.projectId
              ? "Применить и экспортировать MP4"
              : "Создать и экспортировать MP4"}
        </button>
      </section>
    </div>
  );
});
