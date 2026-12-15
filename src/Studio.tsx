import {
  useCallback,
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Blocks,
  Clapperboard,
  ChevronDown,
  Film,
  Images,
  LockKeyhole,
  LoaderCircle,
  Paperclip,
  Plug,
  RotateCcw,
  ScanLine,
  SlidersHorizontal,
  Sparkles,
  SquarePen,
  X,
} from "lucide-react";
import { api } from "./api";
import { LoadState } from "./WorkspaceUI";
import { ChatProposal, type Message } from "./ChatProposal";
import {
  MAX_CHAT_ATTACHMENTS,
  MAX_REFERENCE_VIDEOS,
  ReferenceTools,
} from "./ReferenceTools";
import presets from "./video/presets.json";
import {
  dimensionsFor,
  durationOf,
  seconds,
  type Project,
  type Folder,
  type Asset,
} from "./video/model";
import {
  Activity,
  AttachmentList,
  ChatText,
  CopyMessage,
  modes,
  type Attachment,
  type Quality,
} from "./ChatContent";
import "./chat.css";

const ChatPlayer = lazy(() => import("./ChatPlayer"));
type Draft = {
  text: string;
  items: { id: string; reference: boolean }[];
  techniques?: boolean;
};
function restoreDraft(key: string): Draft {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw) {
      const data = JSON.parse(raw);
      if (typeof data?.text === "string" && Array.isArray(data.items))
        return {
          text: data.text.slice(0, 3000),
          techniques: data.techniques === true,
          items: data.items
            .filter(
              (a: Draft["items"][number]) =>
                typeof a?.id === "string" && typeof a?.reference === "boolean",
            )
            .slice(0, MAX_CHAT_ATTACHMENTS),
        };
    }
  } catch {
    /* Browser storage is optional. */
  }
  return { text: "", items: [] };
}
function persistDraft(
  key: string,
  text: string,
  files: Attachment[],
  techniques = false,
) {
  try {
    const items = files.map(({ id, reference }) => ({ id, reference }));
    if (text || items.length || techniques)
      sessionStorage.setItem(key, JSON.stringify({ text, items, techniques }));
    else sessionStorage.removeItem(key);
  } catch {
    /* in-memory recovery remains available */
  }
}
function prefValue(name: string) {
  try {
    return localStorage.getItem(name);
  } catch {
    return null;
  }
}
function remember(name: string, value: string) {
  try {
    localStorage.setItem(name, value);
  } catch {
    /* use current tab only */
  }
}
const prompts = [
  {
    icon: Film,
    title: "Сценарий ролика",
    detail: "Идея → сцены",
    message:
      "Предложи три короткие сцены для вертикального ролика о человеке, который впервые увидел ночное небо за городом.",
  },
  {
    icon: SquarePen,
    title: "Сильное вступление",
    detail: "Первые две секунды",
    message:
      "Помоги придумать сильный первый кадр для десятисекундного ролика о запуске нового проекта.",
  },
  {
    icon: Images,
    title: "Монтаж из фото",
    detail: "Твои исходники",
    message:
      "Собери вертикальный ролик из моих фотографий: начни с сильного кадра, держи титры короткими, подбери переходы. Если фото ещё не приложены, напомни, какие исходники нужны.",
  },
];

export function Studio({
  ownerId,
  onAssets,
  loaded,
  loadError,
  onRetryLoad,
  refreshProject,
  onWorking,
  drafts,
  attachmentDrafts,
  assets,
  upload,
  folders,
  defaultFolder,
  agents,
  skills,
  projects,
  projectId,
  onSelect,
  onApply,
}: {
  ownerId: string;
  loaded: boolean;
  loadError: string;
  onRetryLoad: () => Promise<void>;
  refreshProject: (id: string) => Promise<void>;
  onWorking: (value: boolean) => void;
  onAssets: (created: Asset[]) => void;
  folders: Folder[];
  defaultFolder?: string;
  drafts: Map<string, string>;
  attachmentDrafts: Map<string, Attachment[]>;
  assets: Asset[];
  upload: (f: File, signal?: AbortSignal) => Promise<Asset | null>;
  agents: () => void;
  skills: () => void;
  projects: Project[];
  projectId: string;
  onSelect: (value: string) => void;
  onApply: (project: Project, exportNow: boolean) => void;
}) {
  const pref = "titan:" + ownerId + ":";
  const draftKey = pref + "draft:" + (projectId || "new");
  const [savedDraft] = useState(() => restoreDraft(draftKey));
  const [techniques, setTechniques] = useState(savedDraft.techniques === true);
  const [shareReferenceFrames, setShareReferenceFrames] = useState(false);
  const [quality, setQuality] = useState<Quality>(() => {
    const saved = prefValue(pref + "quality");
    return saved === "masterpiece" || saved === "fast" ? saved : "professional";
  });
  const [reviewFrames, setReviewFrames] = useState(false);
  const [stylePreset, setStylePreset] = useState("");
  const [format, setFormat] = useState("");
  const [vision, setVision] = useState(true);
  const [partial, setPartial] = useState("");
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<Message["proposal"]>(null);
  const [toolsOpen, setToolsOpen] = useState(
    () => prefValue(pref + "tools") === "on",
  );
  const [autoWhisper, setAutoWhisper] = useState(
    () => prefValue(pref + "whisper") !== "off",
  );
  const [webImages, setWebImages] = useState(
    () => prefValue(pref + "photos") === "on",
  );
  const [graphicsMode, setGraphicsMode] = useState(
    () => prefValue(pref + "hyperframes") || "auto",
  );
  const importBatch = useRef<AbortController | null>(null);
  const [attachments, setAttachments] = useState<Attachment[]>(
    attachmentDrafts.get(projectId) ?? [],
  );
  const [steps, setSteps] = useState<string[]>([]),
    [uploading, setUploading] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  function attach(items: Attachment[]) {
    setAttachments(items);
    setShareReferenceFrames(false);
    if (items.length) attachmentDrafts.set(projectId, items);
    else attachmentDrafts.delete(projectId);
  }
  async function addFiles(files: File[], videoReference = false) {
    if (importBatch.current || pending || applying || !files.length) return;
    if (files.length + attachments.length > MAX_CHAT_ATTACHMENTS)
      return setError("До 6 вложений на запрос.");
    if (videoReference && files.length + referenceCount > MAX_REFERENCE_VIDEOS)
      return setError("Можно приложить до 4 видео для анализа приёмов.");
    if (
      videoReference &&
      files.some((file) => !/\.(mp4|mov|webm)$/i.test(file.name))
    )
      return setError("Для видеопримера выбери файл MP4, MOV или WebM.");
    setError("");
    const items = [...attachments];
    const controller = new AbortController();
    importBatch.current = controller;
    try {
      for (const [index, file] of files.entries()) {
        if (
          !/\.(jpg|jpeg|png|webp|mp4|mov|webm|mp3|wav|m4a)$/i.test(file.name)
        ) {
          setError(
            "Поддерживаются JPG, PNG, WebP, MP4, MOV, WebM, MP3, WAV и M4A.",
          );
          continue;
        }
        if (file.size > 100 * 1024 * 1024) {
          setError(file.name + ": размер файла больше 100 МБ.");
          continue;
        }
        if (!vision && !techniques && !/\.(mp3|wav|m4a)$/i.test(file.name)) {
          setError("Для фото и видео выбери модель с поддержкой изображений.");
          continue;
        }
        setUploading(
          "Загрузка " + (index + 1) + " из " + files.length + " · " + file.name,
        );
        const asset = await upload(file, controller.signal);
        if (controller.signal.aborted) return;
        if (asset && (!videoReference || asset.kind === "video")) {
          items.push({ ...asset, reference: videoReference });
          attach([...items]);
        } else
          setError(
            videoReference
              ? "Не удалось добавить видео как референс: " + file.name
              : "Не удалось добавить " + file.name,
          );
      }
    } finally {
      importBatch.current = null;
      setUploading("");
    }
  }
  const [shareCaptions, setShareCaptions] = useState(false);
  const [skill, setSkill] = useState<string | null>(null);
  const [provider, setProvider] = useState<string | null>(null);
  const [history, setHistory] = useState<Message[]>([]);
  const [message, updateMessage] = useState(
    drafts.get(projectId) ?? savedDraft.text,
  );
  function setMessage(text: string) {
    drafts.set(projectId, text);
    updateMessage(text);
  }
  const [settings, setSettings] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [pending, setPending] = useState("");
  const [loading, setLoading] = useState(true);
  const [applying, setApplying] = useState<string | null>(null);
  const [error, setError] = useState("");
  const conversation = useRef<HTMLDivElement>(null);
  const previewDialog = useRef<HTMLDialogElement>(null);
  const follow = useRef(true);
  const [olderMessages, setOlderMessages] = useState(false);
  const restored = useRef(false);
  const current = projects.find((p) => p.id === projectId);
  const working = !!(pending || uploading || applying);
  const referenceCount = attachments.filter(
    (a) => a.kind === "video" && a.reference,
  ).length;
  const referenceProblem =
    techniques && referenceCount < 1
      ? "Добавь видео как пример или отметь вложение как «Референс»."
      : techniques && referenceCount > MAX_REFERENCE_VIDEOS
        ? "Оставь не больше 4 видео со статусом «Референс»."
        : "";
  const canShareReference =
    techniques && vision && !!provider && referenceCount > 0;
  const acceptsVisual = vision || techniques;
  const unavailableImages =
    !acceptsVisual && attachments.some((a) => a.kind !== "audio");
  const canReview =
    quality !== "fast" && vision && !!provider && (!projectId || !!current);
  const reviewAllowed = canReview && reviewFrames;
  const selectedPreviewProject =
    preview?.projectId &&
    preview.projectId === current?.id &&
    preview.revision === current.revision
      ? current
      : undefined;
  const composer = useRef<HTMLTextAreaElement>(null);
  const toolsButton = useRef<HTMLButtonElement>(null);
  const toolPanel = useRef<HTMLDivElement>(null);
  const activeStyle = Object.hasOwn(presets, stylePreset)
    ? presets[stylePreset as keyof typeof presets].label
    : null;
  function toggleTools(open: boolean) {
    if (!open && toolPanel.current?.contains(document.activeElement))
      toolsButton.current?.focus();
    setToolsOpen(open);
    remember(pref + "tools", open ? "on" : "off");
  }
  const activeRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    onWorking(working);
    return () => onWorking(false);
  }, [working, onWorking]);
  useEffect(() => {
    if (preview) previewDialog.current?.showModal();
  }, [preview]);
  useEffect(() => {
    if (!loaded || restored.current) return;
    if (!attachmentDrafts.has(projectId) && savedDraft.items.length) {
      const found = savedDraft.items.flatMap(({ id, reference }) => {
        const asset = assets.find((a) => a.id === id);
        return asset ? [{ ...asset, reference }] : [];
      });
      attach(found);
      if (found.length !== savedDraft.items.length)
        setError(
          "Часть вложений недоступна. Проверь черновик перед отправкой.",
        );
    }
    restored.current = true;
  }, [loaded, assets, savedDraft, projectId, attachmentDrafts]);
  useEffect(() => {
    // Restore IDs from this user's library; never trust stored file URLs.
    if (loaded && !pending)
      persistDraft(draftKey, message, attachments, techniques);
  }, [attachments, draftKey, loaded, message, pending, techniques]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setProvider(null);
    setSettings(null);
    setHistory([]);
    api<{
      settings: string | null;
      skill: string | null;
      provider: string | null;
      model?: string;
      vision?: boolean;
      messages: Message[];
    }>(`/agent${projectId ? `?projectId=${projectId}` : ""}`, {
      signal: controller.signal,
    })
      .then((result) => {
        if (controller.signal.aborted) return;
        setSettings(result.settings);
        setProvider(
          result.provider
            ? [result.provider, result.model].filter(Boolean).join(" · ")
            : null,
        );
        setVision(result.vision !== false);
        setShareReferenceFrames(false);
        setShareCaptions(false);
        setReviewFrames(false);
        setSkill(result.skill);
        setHistory(result.messages);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [projectId, refresh]);

  useEffect(
    () => () => {
      activeRequest.current?.abort();
      importBatch.current?.abort();
    },
    [],
  );
  useLayoutEffect(() => {
    const el = conversation.current;
    if (el && follow.current && (history.length || pending))
      el.scrollTop = el.scrollHeight;
  }, [history, pending, steps, partial]);
  useLayoutEffect(() => {
    if (!composer.current) return;
    composer.current.style.height = "auto";
    composer.current.style.height = composer.current.scrollHeight + "px";
  }, [message]);

  function stop() {
    if (activeRequest.current) {
      activeRequest.current.abort();
      setMessage(pending);
      setError("Запрос остановлен. Черновик сохранён.");
    } else if (importBatch.current) {
      importBatch.current.abort();
      setError("Загрузка остановлена. Готовые файлы остались в медиатеке.");
    }
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (document.querySelector("dialog[open], .modal-backdrop, .editor"))
        return;
      if (
        e.key === "Escape" &&
        !pending &&
        !uploading &&
        toolsOpen &&
        (e.target === toolsButton.current ||
          (e.target instanceof Node && toolPanel.current?.contains(e.target)))
      ) {
        e.preventDefault();
        toggleTools(false);
        return;
      }
      if (e.key === "Escape" && (pending || uploading)) {
        e.preventDefault();
        stop();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        composer.current?.focus();
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [pending, uploading, toolsOpen]);

  function revise(item: Message) {
    if (working) return;
    if (
      (message.trim() || attachments.length) &&
      !confirm("Заменить текущий черновик выбранным сообщением?")
    )
      return;
    setMessage(item.text);
    attach(item.attachments ?? []);
    setTechniques(
      item.referenceMode === "techniques" ||
        !!item.attachments?.some((a) => a.kind === "video" && a.reference),
    );
    setShareCaptions(false);
    setReviewFrames(false);
    setError("");
    composer.current?.focus();
  }

  async function send(retry?: Message) {
    const text = (retry?.text ?? message).trim();
    const files = retry?.attachments ?? attachments;
    if (
      !text ||
      !provider ||
      working ||
      loading ||
      !loaded ||
      activeRequest.current
    )
      return;
    const refCount = files.filter(
      (a) => a.kind === "video" && a.reference,
    ).length;
    // Repeating a video reference always reopens its draft and asks for fresh
    // sharing consent, even for old history before the mode marker existed.
    if (retry && (refCount > 0 || retry.referenceMode === "techniques")) {
      revise(retry);
      return;
    }
    const useTechniques = techniques && !retry;
    if (useTechniques && referenceProblem) return setError(referenceProblem);
    if (!vision && !useTechniques && files.some((a) => a.kind !== "audio"))
      return setError(
        "Для этих вложений включи «По примеру» или выбери модель с поддержкой изображений.",
      );
    if (
      !useTechniques &&
      refCount > 0 &&
      !confirm(
        "В обычном запросе выборочные кадры видео-референсов отправятся провайдеру. Отправить? Для локального анализа включи «По примеру».",
      )
    )
      return;
    if (retry) {
      if (message.trim() || attachments.length)
        return setError(
          "Для повтора сначала отправь или очисти текущий черновик.",
        );
      attach(files);
      drafts.set(projectId, text);
    }
    const shareExamples =
      useTechniques && canShareReference && shareReferenceFrames;
    persistDraft(draftKey, text, files, useTechniques);
    setShareReferenceFrames(false);
    follow.current = true;
    setPreview(null);
    setReviewFrames(false);
    setShareCaptions(false);
    setPartial("");
    const controller = new AbortController();
    activeRequest.current = controller;
    setError("");
    updateMessage("");
    setPending(text);
    setSteps(["Отправляю сообщение"]);
    try {
      const result = await api<{ messages: Message[]; assets?: Asset[] }>(
        "/agent",
        {
          method: "POST",
          signal: controller.signal,
          body: JSON.stringify({
            projectId: projectId || null,
            projectRevision: current?.revision,
            message: text,
            ...(useTechniques
              ? {
                  referenceMode: "techniques",
                  shareReferenceFrames: shareExamples,
                }
              : {}),
            quality,
            reviewFrames: reviewAllowed && !retry,
            stylePreset: stylePreset || undefined,
            format: format || undefined,
            webImages,
            graphicsMode,
            autoWhisper,
            attachments: files.map(({ id, reference }) => ({
              id,
              reference,
            })),
            shareCaptions: shareCaptions && !retry,
            captionRevision:
              (shareCaptions || reviewAllowed) && current && !retry
                ? current.revision
                : undefined,
            settings,
          }),
        },
        (stage) => {
          if (!controller.signal.aborted)
            setSteps((items) =>
              items.at(-1) === stage ? items : [...items.slice(-99), stage],
            );
        },
        (delta) => {
          if (!controller.signal.aborted)
            setPartial((previous) => (previous + delta).slice(0, 4000));
        },
      );
      if (!controller.signal.aborted) {
        if (!Array.isArray(result.messages) || result.messages.length === 0)
          throw Error("Неполный ответ. Проверь историю сообщений.");
        if (result.assets?.length) onAssets(result.assets);
        attach([]);
        setTechniques(false);
        drafts.delete(projectId);
        persistDraft(draftKey, "", []);
        setHistory((previous) => [...previous, ...result.messages].slice(-60));
        setStylePreset("");
        setFormat("");
      }
    } catch (reason) {
      if (!controller.signal.aborted) {
        setMessage(text);
        setError((reason as Error).message);
        if ((reason as { status?: number }).status === 409) {
          if (current) await refreshProject(current.id).catch(() => undefined);
          if (!controller.signal.aborted) setRefresh((n) => n + 1);
        }
      }
    } finally {
      activeRequest.current = null;
      setPending("");
      setPartial("");
    }
  }

  const apply = useCallback(
    async (item: Message, folder: string, exportNow: boolean) => {
      setApplying(item.id);
      setError("");
      try {
        const result = await api<Project>(`/agent/${item.id}/apply`, {
          method: "POST",
          body: JSON.stringify({ folderId: folder || null }),
        });
        setHistory((previous) =>
          previous.map((message) =>
            message.id === item.id
              ? { ...message, appliedProject: result.id }
              : message,
          ),
        );
        onApply(result, exportNow);
      } catch (reason) {
        setError((reason as Error).message);
      } finally {
        setApplying(null);
      }
    },
    [onApply],
  );

  return (
    <section
      className={
        "studio" +
        (loading || (!history.length && !pending) ? " studio-start" : "")
      }
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
          event.dataTransfer.dropEffect = working ? "none" : "copy";
          setDragging(!working);
        }
      }}
      onDragLeave={(event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        )
          setDragging(false);
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDragging(false);
        void addFiles(Array.from(event.dataTransfer.files));
      }}
    >
      {dragging && (
        <div className="chat-drop">Добавить в запрос · до 6 файлов</div>
      )}
      <header className="studio-header">
        <div className="studio-heading">
          <Sparkles size={20} />
          <div>
            <h1>AI-студия</h1>
            <p>
              {current
                ? current.scenes.length +
                  " сцен · " +
                  Number(seconds(durationOf(current.scenes)).toFixed(2)) +
                  " с · " +
                  (current.format ?? "9:16")
                : "Сценарий, монтаж и проверка"}
            </p>
          </div>
        </div>
        <div className="studio-project">
          <Clapperboard size={16} />
          <select
            aria-label="Проект для агента"
            disabled={!!uploading || !!pending || !!applying}
            value={projectId}
            onChange={(e) => onSelect(e.target.value)}
          >
            <option value="">Новый ролик</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
        </div>
      </header>
      <div
        className="studio-conversation"
        ref={conversation}
        onScroll={(e) => {
          const el = e.currentTarget;
          follow.current =
            el.scrollHeight - el.scrollTop - el.clientHeight < 88;
          setOlderMessages(!follow.current);
        }}
      >
        {loading ? (
          <div
            className="studio-loading"
            role="status"
            aria-label="Загружаю переписку"
          >
            <span className="chat-skeleton" />
            <span className="chat-skeleton" />
            <span className="chat-skeleton" />
          </div>
        ) : history.length || pending ? (
          <div className="studio-messages" role="log" aria-label="Переписка">
            {history.map((item) => (
              <article className={`chat-message ${item.role}`} key={item.id}>
                {item.role === "assistant" && (
                  <span className="chat-avatar">
                    <Sparkles size={17} />
                  </span>
                )}
                <div className="chat-bubble">
                  {item.referenceMode === "techniques" &&
                    item.role === "user" && (
                      <small className="reference-message-tag">
                        <ScanLine size={13} aria-hidden="true" /> Монтаж по
                        примеру
                      </small>
                    )}
                  <AttachmentList items={item.attachments ?? []} />
                  {item.role === "assistant" ? (
                    <ChatText text={item.text} />
                  ) : (
                    <p>{item.text}</p>
                  )}
                  <div className="message-actions">
                    <CopyMessage text={item.text} />
                    {item.role === "user" && (
                      <>
                        <button
                          type="button"
                          disabled={working}
                          onClick={() => revise(item)}
                          title="Редактировать как новый запрос, не меняя историю"
                        >
                          <SquarePen size={13} /> Править
                        </button>
                        <button
                          type="button"
                          disabled={working || !provider || !loaded}
                          onClick={() => void send(item)}
                          title={
                            item.referenceMode === "techniques" ||
                            item.attachments?.some(
                              (a) => a.kind === "video" && a.reference,
                            )
                              ? "Вернуть запрос в черновик и заново выбрать, передавать ли кадры"
                              : "Отправить повторно с теми же вложениями, без передачи превью и субтитров"
                          }
                        >
                          <RotateCcw size={13} /> Повторить
                        </button>
                      </>
                    )}
                  </div>
                  {item.proposal && (
                    <ChatProposal
                      item={item}
                      working={working}
                      applying={applying}
                      current={current}
                      assets={assets}
                      folders={folders}
                      defaultFolder={defaultFolder}
                      onPreview={setPreview}
                      apply={apply}
                    />
                  )}
                </div>
              </article>
            ))}
            {pending && (
              <>
                <article className="chat-message user">
                  <div className="chat-bubble">
                    <AttachmentList items={attachments} />
                    <p>{pending}</p>
                  </div>
                </article>
                {partial && (
                  <article className="chat-message assistant" aria-live="off">
                    <span className="chat-avatar">
                      <Sparkles size={17} />
                    </span>
                    <div className="chat-bubble">
                      <small className="draft-caption">Черновик ответа</small>
                      <ChatText text={partial} />
                    </div>
                  </article>
                )}
              </>
            )}
          </div>
        ) : (
          <div className="studio-empty">
            <div className="studio-feature">
              <div className="studio-intro">
                <div className="studio-intro-kicker">
                  <Sparkles size={16} aria-hidden="true" />
                  {projectId ? "РАБОТА С ПРОЕКТОМ" : "МОНТАЖ ПО ЗАПРОСУ"}
                </div>
                <h2>
                  {projectId ? "Что изменить в ролике?" : "Какой ролик делаем?"}
                </h2>
                <p>
                  {projectId
                    ? "Опиши только то, что нужно поменять. Посмотри предложенный монтаж, прежде чем применять правки."
                    : "Дай идею или приложи исходники. Агент соберёт сцены и покажет монтаж прямо здесь."}
                </p>
              </div>
              <div className="film-mark" aria-hidden="true">
                <div className="film-frame">
                  <span />
                  <b>
                    <Clapperboard size={23} />
                  </b>
                  <span />
                </div>
                <div className="film-timeline">
                  <u />
                  <u />
                  <u />
                  <u />
                </div>
              </div>
            </div>
            <div
              className="studio-prompts"
              role="group"
              aria-label="Идеи запросов"
            >
              {(projectId
                ? [
                    {
                      icon: SquarePen,
                      title: "Усилить первую сцену",
                      detail: "Остальное оставить как есть",
                      message:
                        "Перепиши текст первой сцены так, чтобы он сразу цеплял внимание. Остальные сцены оставь как есть.",
                    },
                  ]
                : prompts
              ).map((prompt) => (
                <button
                  className="studio-prompt"
                  type="button"
                  key={prompt.title}
                  onClick={() => {
                    if (
                      message.trim() &&
                      !confirm("Заменить текущий текст подсказкой?")
                    )
                      return;
                    setMessage(prompt.message);
                    composer.current?.focus();
                  }}
                >
                  <prompt.icon size={17} aria-hidden="true" />
                  <span>
                    <strong>{prompt.title}</strong>
                    <small>{prompt.detail}</small>
                  </span>
                  <ArrowRight size={15} aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <form
        className={
          "studio-compose" +
          (pending ? " is-running" : techniques ? " reference-composing" : "")
        }
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        {pending && <Activity steps={steps} stop={stop} />}
        <div className="compose-options">
          {olderMessages && !pending && history.length > 0 && (
            <button
              type="button"
              className="secondary latest-reply"
              onClick={() => {
                follow.current = true;
                if (conversation.current)
                  conversation.current.scrollTop =
                    conversation.current.scrollHeight;
                setOlderMessages(false);
              }}
            >
              <ArrowDown size={14} /> К последнему сообщению
            </button>
          )}
          {loadError && (
            <LoadState
              message=""
              error={loadError}
              retry={() => void onRetryLoad()}
            />
          )}
          {error && (
            <div className="compose-error">
              <p className="studio-error" role="alert">
                {error}
              </p>
              <button
                type="button"
                className="icon"
                aria-label="Скрыть ошибку"
                onClick={() => setError("")}
              >
                <X size={15} />
              </button>
            </div>
          )}
          <div className="studio-tools-bar">
            <button
              type="button"
              ref={toolsButton}
              className="tools-toggle"
              aria-expanded={toolsOpen}
              aria-controls="montage-controls"
              aria-label="Инструменты монтажа"
              onClick={() => toggleTools(!toolsOpen)}
            >
              <SlidersHorizontal size={16} aria-hidden="true" />
              Инструменты<span className="wide-word"> монтажа</span>
              <ChevronDown size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="tools-toggle reference-toggle"
              aria-expanded={techniques}
              aria-controls={techniques ? "reference-controls" : undefined}
              aria-label="Монтаж по примеру"
              disabled={working}
              onClick={() => {
                setTechniques(!techniques);
                setShareReferenceFrames(false);
                setError("");
              }}
            >
              <ScanLine size={16} aria-hidden="true" /> По примеру
            </button>
            <div
              className="tool-summary"
              title={[
                modes[quality].name,
                format || current?.format || "Автоформат",
                activeStyle,
                skill,
              ]
                .filter(Boolean)
                .join(" · ")}
            >
              <span>
                {modes[quality].name} ·{" "}
                {format || current?.format || "Автоформат"}
                {activeStyle && " · " + activeStyle}
                {skill && " · " + skill}
              </span>
              {reviewAllowed && <small>Кадры → AI</small>}
              {shareCaptions && <small>Субтитры → AI</small>}
            </div>
          </div>
          <div
            className="studio-shelf"
            id="montage-controls"
            data-open={toolsOpen}
            aria-hidden={!toolsOpen}
            inert={!toolsOpen}
            ref={toolPanel}
          >
            <div className="shelf-inner">
              <div className="tool-settings">
                <div
                  className="chat-director"
                  role="group"
                  aria-label="Параметры монтажа"
                >
                  <label>
                    <span>Качество</span>
                    <select
                      aria-label="Качество генерации"
                      aria-describedby="quality-hint"
                      value={quality}
                      disabled={working}
                      onChange={(e) => {
                        const value = e.target.value as Quality;
                        setQuality(value);
                        setReviewFrames(false);
                        remember(pref + "quality", value);
                      }}
                    >
                      {Object.entries(modes).map(([id, m]) => (
                        <option key={id} value={id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>Стиль</span>
                    <select
                      aria-label="Стиль монтажа"
                      value={stylePreset}
                      disabled={working}
                      onChange={(e) => setStylePreset(e.target.value)}
                    >
                      <option value="">
                        {current ? "Как в проекте" : "Авто"}
                      </option>
                      {Object.entries(presets).map(([id, p]) => (
                        <option key={id} value={id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>Кадр</span>
                    <select
                      aria-label="Формат ролика"
                      value={format}
                      disabled={working}
                      onChange={(e) => setFormat(e.target.value)}
                    >
                      <option value="">
                        {current ? (current.format ?? "9:16") : "Авто"}
                      </option>
                      {["9:16", "16:9", "1:1", "4:5"]
                        .filter(
                          (ratio) =>
                            !current || ratio !== (current.format ?? "9:16"),
                        )
                        .map((ratio) => (
                          <option key={ratio} value={ratio}>
                            {ratio}
                          </option>
                        ))}
                    </select>
                  </label>
                </div>
                <div className="mode-hint" id="quality-hint">
                  {modes[quality].hint} ·{" "}
                  {quality === "fast"
                    ? "1 вызов"
                    : "до " + modes[quality].calls + " вызовов"}{" "}
                  модели
                </div>
                <div className="studio-links chat-tools">
                  <select
                    className="hf-mode"
                    aria-label="Графика HyperFrames"
                    value={graphicsMode}
                    disabled={working}
                    onChange={(e) => {
                      setGraphicsMode(e.target.value);
                      remember(pref + "hyperframes", e.target.value);
                    }}
                  >
                    <option value="auto">HyperFrames · Авто</option>
                    <option value="more">HyperFrames · Максимум</option>
                    <option value="off">HyperFrames · Выкл</option>
                  </select>
                  <label
                    className="web-photos"
                    title="Поисковые запросы отправляются в Wikimedia Commons"
                  >
                    <input
                      type="checkbox"
                      checked={webImages}
                      aria-describedby="commons-note"
                      disabled={working}
                      onChange={(e) => {
                        setWebImages(e.target.checked);
                        remember(
                          pref + "photos",
                          e.target.checked ? "on" : "off",
                        );
                      }}
                    />
                    Фото из сети
                  </label>
                  <label
                    className="web-photos"
                    title="Распознать речь локально, если субтитров ещё нет"
                  >
                    <input
                      type="checkbox"
                      checked={autoWhisper}
                      disabled={working}
                      onChange={(e) => {
                        setAutoWhisper(e.target.checked);
                        remember(
                          pref + "whisper",
                          e.target.checked ? "on" : "off",
                        );
                      }}
                    />
                    Whisper · Субтитры
                  </label>
                  <p className="tool-privacy" id="commons-note">
                    <LockKeyhole size={13} aria-hidden="true" />
                    Поиск отправляет текст поисковых запросов в Wikimedia
                    Commons.
                  </p>
                </div>
                {canReview && (
                  <label className="web-photos consent-line">
                    <input
                      type="checkbox"
                      checked={reviewAllowed}
                      disabled={working}
                      onChange={(e) => setReviewFrames(e.target.checked)}
                    />
                    <span>
                      Передать провайдеру ({provider}) до 6 кадров за проверку,
                      включая медиа и видимые субтитры. Только в этом запросе.
                    </span>
                  </label>
                )}

                {current?.captions?.length ? (
                  <label className="web-photos consent-line">
                    <input
                      type="checkbox"
                      checked={shareCaptions}
                      disabled={working}
                      onChange={(e) => setShareCaptions(e.target.checked)}
                    />{" "}
                    Передать агенту текст и таймкоды субтитров
                  </label>
                ) : null}
                <div className="actions studio-links skill-setting">
                  {" "}
                  <button
                    className={skill ? "green" : ""}
                    type="button"
                    disabled={working}
                    onClick={skills}
                  >
                    <Blocks size={15} />
                    {skill ?? "Выбрать скилл"}
                  </button>
                </div>
              </div>
            </div>
          </div>
          {techniques && (
            <ReferenceTools
              blocked={working}
              count={referenceCount}
              remaining={Math.min(
                MAX_REFERENCE_VIDEOS - referenceCount,
                MAX_CHAT_ATTACHMENTS - attachments.length,
              )}
              videos={assets.filter(
                (a) =>
                  a.kind === "video" &&
                  !attachments.some((item) => item.id === a.id),
              )}
              vision={vision}
              consentAvailable={canShareReference}
              consent={shareReferenceFrames}
              onConsent={setShareReferenceFrames}
              onFiles={(files) => void addFiles(files, true)}
              onPick={(id) => {
                if (
                  working ||
                  referenceCount >= MAX_REFERENCE_VIDEOS ||
                  attachments.length >= MAX_CHAT_ATTACHMENTS
                )
                  return;
                const asset = assets.find(
                  (a) => a.id === id && a.kind === "video",
                );
                if (asset && !attachments.some((a) => a.id === id))
                  attach([...attachments, { ...asset, reference: true }]);
              }}
              problem={referenceProblem}
            />
          )}
          {!vision && !techniques && (
            <p className="attach-hint vision-note">
              Модель работает с текстом и параметрами аудио. Для анализа видео
              по замерам включи «По примеру».
            </p>
          )}
          {uploading && (
            <div className="attach-hint" role="status">
              <LoaderCircle className="spin" size={14} /> {uploading}
              <button type="button" className="green" onClick={stop}>
                Остановить
              </button>
            </div>
          )}
          {!pending && attachments.length > 0 && (
            <>
              <AttachmentList
                items={attachments}
                onChange={working ? undefined : attach}
              />
              {(!techniques ||
                shareReferenceFrames ||
                attachments.some(
                  (a) => a.kind === "audio" || (vision && !a.reference),
                )) && (
                <div className="attach-hint">
                  {unavailableImages && (
                    <span className="shot-error">
                      Для отправки убери фото и видео или смени модель.
                    </span>
                  )}
                  {vision &&
                    attachments.some(
                      (a) =>
                        a.kind !== "audio" && (!techniques || !a.reference),
                    ) &&
                    (techniques
                      ? "Провайдер получит фото и выборочные кадры исходников без звука. "
                      : "Провайдер получит фото и выборочные кадры видеовложений без звука. ")}
                  {techniques &&
                    shareReferenceFrames &&
                    "Для этого запроса включена отправка кадров из примеров. "}
                  {attachments.some((a) => a.kind === "audio") &&
                    "Провайдер получит только длительность, ритм и уровни аудио. "}
                  {!techniques && "Референсы не попадут в монтаж."}
                </div>
              )}
            </>
          )}
        </div>
        <div className="compose-box">
          <textarea
            ref={composer}
            aria-label="Сообщение агенту"
            disabled={!!pending || !!applying}
            value={message}
            maxLength={3000}
            rows={2}
            aria-keyshortcuts="Control+K Meta+K"
            placeholder={
              techniques
                ? "Например: возьми темп и карточки из примеров, а сюжет сделай про мой продукт…"
                : current
                  ? "Например: сократи первую сцену, остальные не меняй…"
                  : "Опиши ролик или перетащи сюда файлы…"
            }
            onPaste={(e) => {
              const files = Array.from(e.clipboardData.files);
              if (files.length) {
                e.preventDefault();
                void addFiles(files);
              }
            }}
            onChange={(event) => setMessage(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                void send();
              }
            }}
          />
          <div className="compose-footer">
            <div className="actions studio-links compose-attachments">
              {" "}
              <input
                type="file"
                multiple
                hidden
                ref={fileInput}
                accept={
                  acceptsVisual
                    ? ".jpg,.jpeg,.png,.webp,.mp4,.mov,.webm,.mp3,.wav,.m4a"
                    : ".mp3,.wav,.m4a"
                }
                onChange={(e) => {
                  void addFiles(Array.from(e.target.files ?? []));
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                disabled={working || attachments.length >= MAX_CHAT_ATTACHMENTS}
                onClick={() => fileInput.current?.click()}
              >
                <Paperclip size={15} />
                {acceptsVisual ? "Вложить" : "Аудио"}
              </button>
              <select
                aria-label="Вложить из медиатеки"
                value=""
                disabled={working || attachments.length >= MAX_CHAT_ATTACHMENTS}
                onChange={(e) => {
                  const asset = assets.find((a) => a.id === e.target.value);
                  if (asset)
                    attach([...attachments, { ...asset, reference: false }]);
                }}
              >
                <option value="">Медиатека</option>
                {assets
                  .filter(
                    (a) =>
                      (acceptsVisual || a.kind === "audio") &&
                      !attachments.some((x) => x.id === a.id),
                  )
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
              </select>
            </div>
            <small
              className="keyboard-hint"
              title="Ctrl/⌘ + K для перехода в поле сообщения"
            >
              {message.length > 2600
                ? message.length + " / 3000"
                : "Shift + Enter · новая строка"}
            </small>
            <button
              type="submit"
              className="primary send"
              aria-label="Отправить сообщение"
              aria-describedby={
                referenceProblem ? "reference-requirement" : undefined
              }
              disabled={
                !message.trim() ||
                working ||
                !loaded ||
                unavailableImages ||
                !!referenceProblem ||
                !provider ||
                loading
              }
            >
              <ArrowUp size={19} />
            </button>
          </div>
        </div>
        <div className="actions studio-links composer-context">
          <span className={"agent-state " + (provider ? "ready" : "")}>
            <i aria-hidden="true" />
            {loading
              ? "Проверка подключения"
              : (provider ?? "Агент не подключён")}
          </span>
          <button type="button" onClick={agents} disabled={working}>
            <Plug size={15} />
            {provider ? "Сменить агента" : "Подключить агента"}
          </button>
        </div>
      </form>
      {preview && (
        <dialog
          ref={previewDialog}
          className="cut-dialog"
          aria-label={"Предпросмотр · " + preview.body.name}
          onClose={() => setPreview(null)}
          onClick={(e) => {
            if (e.target === e.currentTarget) previewDialog.current?.close();
          }}
        >
          <div className="cut-panel">
            <header>
              <h2>{preview.body.name}</h2>
              <button
                type="button"
                className="icon"
                aria-label="Закрыть предпросмотр"
                onClick={() => previewDialog.current?.close()}
              >
                <X size={18} />
              </button>
            </header>
            {preview.projectId && !selectedPreviewProject && (
              <p className="shot-error">
                Проект изменился. Здесь только сцены предложения, без дорожек
                исходной версии.
              </p>
            )}
            <Suspense
              fallback={
                <LoaderCircle className="spin" aria-label="Загружаю монтаж" />
              }
            >
              <ChatPlayer
                body={{ ...selectedPreviewProject, ...preview.body }}
                storyboard
              />
            </Suspense>
            <small>
              Предпросмотр ·{" "}
              {
                dimensionsFor(
                  preview.body.format ?? selectedPreviewProject?.format,
                ).width
              }{" "}
              ×{" "}
              {
                dimensionsFor(
                  preview.body.format ?? selectedPreviewProject?.format,
                ).height
              }{" "}
              · MP4 экспортируется в редакторе
            </small>
          </div>
        </dialog>
      )}
    </section>
  );
}
