import { Session, Profile, Agents, type User } from "./Account";
import { Skills } from "./Skills";
import React, {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowUpRight,
  Plus,
  Search,
  FolderOpen,
  FolderPlus,
  SearchX,
  LayoutTemplate,
  Heart,
  Images,
  Clapperboard,
  Play,
  X,
  ChevronRight,
  Upload,
  Trash2,
  LoaderCircle,
  SlidersHorizontal,
  Film,
  Menu,
  ArrowRight,
  Info,
  Settings as SettingsIcon,
  Sparkles,
  Music2,
} from "lucide-react";
import "./style.css";
import { Studio } from "./Studio";
import {
  TemplateFeed,
  templateSeconds,
  useMyTemplates,
  type Template,
} from "./ChatTemplates";
import sceneStyles from "./video/styles.json";
import {
  EmptyState,
  LoadState,
  WorkspaceDialog,
  WorkspaceNav,
  useDesktopRail,
  workspaceName,
  type WorkspacePage,
} from "./WorkspaceUI";
import "./workspace.css";
import { AmbientBackdrop, Settings, useAppearance } from "./Settings";
import { api } from "./api";
import {
  isRendering,
  durationOf,
  seconds,
  type Folder,
  ink,
  type Project,
  type Asset,
  type Job,
} from "./video/model";
const Editor = lazy(() =>
  import("./video/Editor").then((module) => ({ default: module.Editor })),
);
// Kept only in this tab until the owner signs back in or the page closes.
const recoveries = new Map<string, Project>();
function App({ user }: { user: User }) {
  const appearance = useAppearance(user.id);
  const attachmentDrafts = useRef(
    new Map<string, (Asset & { reference: boolean })[]>(),
  );
  const drafts = useRef(new Map<string, string>());
  const [folders, setFolders] = useState<Folder[]>([]);
  const [desktop, setDesktop] = useState(false);
  const [folderOpen, setFolderOpen] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [folder, setFolder] = useState("");
  const [newFolder, setNewFolder] = useState("");
  const [disk, setDisk] = useState(false);
  const [folderBusy, setFolderBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [page, setPage] = useState<WorkspacePage>("studio"),
    [agentProjectId, setAgentProjectId] = useState(""),
    [templates, setTemplates] = useState<Template[]>([]),
    [projects, setProjects] = useState<Project[]>([]),
    [favorites, setFavorites] = useState<string[]>([]),
    [assets, setAssets] = useState<Asset[]>([]),
    [category, setCategory] = useState("Все"),
    [look, setLook] = useState(""),
    [query, setQuery] = useState(""),
    [projectQuery, setProjectQuery] = useState(""),
    [mediaKind, setMediaKind] = useState<Asset["kind"] | "all">("all"),
    [mediaQuery, setMediaQuery] = useState(""),
    [mediaHover, setMediaHover] = useState(false),
    [imagePreview, setImagePreview] = useState<Asset | null>(null),
    [sort, setSort] = useState("recommended"),
    [toast, setToast] = useState(""),
    [detail, setDetail] = useState<Template | null>(null),
    [project, setProject] = useState<Project | null>(
      () => recoveries.get(user.id) ?? null,
    ),
    [saving, setSaving] = useState(false),
    [dirty, setDirty] = useState(() => recoveries.has(user.id)),
    [job, setJob] = useState<Job | null>(null),
    [busy, setBusy] = useState(false),
    [loaded, setLoaded] = useState(false),
    [agentWorking, setAgentWorking] = useState(false),
    [mobile, setMobile] = useState(false),
    [info, setInfo] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  const focusHeading = useRef(false);
  const closeMenu = useCallback(() => setMobile(false), []);
  useDesktopRail(closeMenu);
  useLayoutEffect(() => {
    if (!focusHeading.current) return;
    focusHeading.current = false;
    window.scrollTo(0, 0);
    const heading = mainRef.current?.querySelector("h1");
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  }, [page]);
  const { mine, toggle: toggleMine } = useMyTemplates(user.id, projects);
  const allTemplates = [...mine, ...templates];
  const fileInput = useRef<HTMLInputElement>(null),
    toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function notify(message: string) {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 4500);
  }
  function leaveStudio() {
    return (
      !agentWorking ||
      confirm(
        "Выйти из студии и прервать текущий запрос? Текст останется в черновике.",
      )
    );
  }
  function go(next: WorkspacePage) {
    if (next !== page && !leaveStudio()) return;
    if (next !== page) {
      focusHeading.current = true;
      setPage(next);
      setQuery("");
      setCategory("Все");
      setLook("");
    }
    setMobile(false);
  }
  async function load() {
    setLoadError("");
    try {
      const [t, p, f, a, dirs] = await Promise.all([
        api<Template[]>("/templates"),
        api<Project[]>("/projects"),
        api<string[]>("/favorites"),
        api<Asset[]>("/assets"),
        api<{ folders: Folder[]; desktop: boolean }>("/folders"),
      ]);
      setFolders(dirs.folders);
      setDesktop(dirs.desktop);
      setTemplates(t);
      setProjects(p);
      setFavorites(f);
      setAssets(a);
      setLoaded(true);
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }
  const refreshProject = useCallback(async (id: string) => {
    const latest = await api<Project>("/projects/" + id);
    setProjects((list) => list.map((p) => (p.id === id ? latest : p)));
  }, []);
  useEffect(() => {
    void load();
  }, []);
  const projectId = project?.id;
  useEffect(() => {
    if (!projectId) return;
    const controller = new AbortController();
    api<Job | null>(`/projects/${projectId}/render`, {
      signal: controller.signal,
    })
      .then((result) => {
        if (!controller.signal.aborted) setJob((current) => current ?? result);
      })
      .catch((error) => {
        if (!controller.signal.aborted) notify(error.message);
      });
    return () => controller.abort();
  }, [projectId]);
  useEffect(() => {
    if (!job || !isRendering(job)) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let failures = 0;
    async function poll(id: string) {
      try {
        const result = await api<Job>("/jobs/" + id, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        failures = 0;
        setJob((current) =>
          current?.id === id && isRendering(current) ? result : current,
        );
        if (!isRendering(result)) return;
      } catch (e) {
        if (controller.signal.aborted) return;
        if ((e as { status?: number }).status === 404) {
          notify("Задание экспорта не найдено.");
          setJob((current) =>
            current?.id === id && isRendering(current) ? null : current,
          );
          return;
        }
        failures++;
        if (failures === 1)
          notify("Потеряна связь с экспортом. Повторяю проверку.");
      }
      timer = setTimeout(
        () => void poll(id),
        1000 * 2 ** Math.min(failures, 3),
      );
    }
    timer = setTimeout(() => void poll(job.id), 1000);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [job?.id, job?.status]);
  async function cancelRender() {
    if (!job || !isRendering(job) || busy) return;
    setBusy(true);
    try {
      const update = await api<Job>("/jobs/" + job.id, {
        method: "DELETE",
      }).catch((error) => {
        if (error.status === 409) return api<Job>("/jobs/" + job.id);
        throw error;
      });
      setJob((current) => (current?.id === update.id ? update : current));
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const selectedFolder = folders.find((f) => f.id === folder);
  const normalized = (text: string) => text.trim().toLocaleLowerCase("ru");
  const visibleProjects = projects
    .filter(
      (p) =>
        (!folder || (p.folderId ?? "none") === folder) &&
        normalized(p.name).includes(normalized(projectQuery)),
    )
    .sort((a, b) => b.updated.localeCompare(a.updated));
  const visibleAssets = assets.filter(
    (a) =>
      (mediaKind === "all" || a.kind === mediaKind) &&
      normalized(a.name).includes(normalized(mediaQuery)),
  );
  const assetGroups = [
    { id: "all", label: "Все файлы" },
    { id: "video", label: "Видео" },
    { id: "image", label: "Изображения" },
    { id: "audio", label: "Аудио" },
  ] as const;
  const mediaLabel = { video: "Видео", image: "Изображение", audio: "Аудио" };
  async function changeFolder(
    action: "create" | "delete" | "move",
    p?: Project,
    destination?: string,
  ) {
    setFolderBusy(true);
    try {
      if (action === "create") {
        const result = await api<Folder>("/folders", {
          method: "POST",
          body: JSON.stringify({ name: newFolder, disk }),
        });
        setFolders((prev) => [...prev, result]);
        setFolder(result.id);
        setNewFolder("");
        setDisk(false);
        setFolderOpen(false);
      } else if (action === "delete") {
        if (
          !confirm(
            "Удалить папку? Проекты останутся в разделе «Без папки». Копии на диске сохранятся.",
          )
        )
          return;
        await api("/folders/" + folder, { method: "DELETE" });
        setFolders((prev) => prev.filter((f) => f.id !== folder));
        setProjects((prev) =>
          prev.map((p) =>
            p.folderId === folder ? { ...p, folderId: null } : p,
          ),
        );
        setFolder("");
      } else if (p) {
        const result = await api<Project>("/projects/" + p.id + "/folder", {
          method: "PUT",
          body: JSON.stringify({ folderId: destination || null }),
        });
        setProjects((prev) =>
          prev.map((item) => (item.id === p.id ? result : item)),
        );
        notify(result.warning ?? "Проект перемещён");
      }
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setFolderBusy(false);
    }
  }
  async function create(templateId?: string, viaChat = false) {
    if (busy || !leaveStudio()) return;
    const source = mine.find((t) => t.id === templateId)?.project;
    if (templateId?.startsWith("mine:") && !source)
      return notify("Исходный проект не найден.");
    setBusy(true);
    try {
      const p = await api<Project>("/projects", {
        method: "POST",
        body: JSON.stringify({
          templateId: source ? undefined : templateId,
          draft: source
            ? {
                name: ("Копия · " + source.name).slice(0, 80),
                scenes: source.scenes,
                format: source.format,
                captions: source.captions,
                captionStyle: source.captionStyle,
                audio: source.audio,
              }
            : undefined,
          folderId: page === "projects" ? selectedFolder?.id : null,
        }),
      });
      setProjects((ps) => [p, ...ps]);
      if (viaChat) {
        go("studio");
        setAgentProjectId(p.id);
      } else openProject(p);
      setDetail(null);
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function openProject(p: Project) {
    recoveries.delete(user.id);
    if (p.warning) notify(p.warning);
    setProject(structuredClone(p));
    setDirty(false);
    setJob(null);
  }
  function updateProject(updated: Project) {
    recoveries.set(user.id, updated);
    setProject(updated);
    setDirty(true);
  }
  function applyAgent(updated: Project, exportNow: boolean) {
    setProjects((items) => [
      updated,
      ...items.filter((item) => item.id !== updated.id),
    ]);
    setAgentProjectId(updated.id);
    openProject(updated);
    if (exportNow) void render(updated);
  }
  async function save() {
    if (!project) return null;
    setSaving(true);
    try {
      const saved = await api<Project>("/projects/" + project.id, {
        method: "PUT",
        body: JSON.stringify(project),
      });
      recoveries.delete(user.id);
      if (saved.warning) notify(saved.warning);
      setProject(saved);
      setProjects((ps) => ps.map((p) => (p.id === saved.id ? saved : p)));
      setDirty(false);
      return saved;
    } catch (e) {
      if ((e as { status?: number }).status === 409) setConflict(true);
      else notify((e as Error).message);
      return null;
    } finally {
      setSaving(false);
    }
  }
  async function resolveConflict(copy: boolean) {
    if (!project) return;
    setSaving(true);
    try {
      const next = copy
        ? await api<Project>("/projects", {
            method: "POST",
            body: JSON.stringify({
              draft: {
                ...project,
                name: ("Копия · " + project.name).slice(0, 80),
              },
              templateId: project.templateId,
            }),
          })
        : await api<Project>("/projects/" + project.id);
      openProject(next);
      setConflict(false);
      await load();
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  async function closeEditor() {
    if (dirty && !(await save())) return;
    setProject(null);
  }
  async function openAssistant() {
    if (!project) return;
    if (dirty && !(await save())) return;
    setAgentProjectId(project.id);
    go("studio");
    setProject(null);
  }
  async function render(applied?: Project) {
    if (busy || (!project && !applied)) return;
    setBusy(true);
    try {
      const snapshot = applied ?? (dirty ? await save() : project);
      if (!snapshot) return;
      setJob(
        await api<Job>("/projects/" + snapshot.id + "/render", {
          method: "POST",
          body: JSON.stringify({ revision: snapshot.revision }),
        }),
      );
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function toggleFavorite(id: string) {
    const own = mine.find((t) => t.id === id)?.project;
    if (own) {
      notify(toggleMine(own.id));
      setDetail(null);
      setCategory("Все");
      return;
    }
    try {
      const exists = favorites.includes(id);
      await api("/favorites/" + id, { method: exists ? "DELETE" : "PUT" });
      setFavorites((f) =>
        exists ? f.filter((x) => x !== id) : [...new Set([...f, id])],
      );
      if (page === "favorites" && exists) setDetail(null);
    } catch (e) {
      notify((e as Error).message);
    }
  }
  async function upload(file?: File, signal?: AbortSignal) {
    if (!file) return null;
    setBusy(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const asset = await api<Asset>("/assets", {
        method: "POST",
        body: form,
        signal,
        headers: { "X-Titan-User": user.id },
      });
      setAssets((a) => [asset, ...a]);
      notify("Файл добавлен в медиатеку");
      return asset;
    } catch (e) {
      if (!signal?.aborted) notify((e as Error).message);
      return null;
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }
  async function deleteProject(p: Project) {
    if (!confirm(`Удалить проект «${p.name}»?`)) return;
    try {
      await api("/projects/" + p.id, { method: "DELETE" });
      setProjects((ps) => ps.filter((x) => x.id !== p.id));
      if (agentProjectId === p.id) setAgentProjectId("");
      if (mine.some((t) => t.project?.id === p.id)) toggleMine(p.id);
      drafts.current.delete(p.id);
      attachmentDrafts.current.delete(p.id);
      try {
        sessionStorage.removeItem("titan:" + user.id + ":draft:" + p.id);
      } catch {
        /* optional */
      }
    } catch (e) {
      notify((e as Error).message);
    }
  }
  const isFavorite = (t: Template) => !!t.project || favorites.includes(t.id);
  const catalog =
    page === "favorites" ? allTemplates.filter(isFavorite) : allTemplates;
  const categories = ["Все", ...new Set(catalog.map((t) => t.category))];
  const looks = new Set(
    catalog.flatMap((t) => t.scenes.map((scene) => scene.style)),
  );
  const lookChoices = Object.entries(sceneStyles).filter(([id]) =>
    looks.has(id as keyof typeof sceneStyles),
  );
  const filterLook = lookChoices.some(([id]) => id === look) ? look : "";
  const visible = catalog.filter(
    (t) =>
      (!filterLook || t.scenes.some((scene) => scene.style === filterLook)) &&
      (category === "Все" ||
        !categories.includes(category) ||
        category === t.category) &&
      [
        t.name,
        t.description,
        t.category,
        ...t.scenes.map((scene) => scene.style && sceneStyles[scene.style]),
      ]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  if (sort === "name")
    visible.sort((a, b) => a.name.localeCompare(b.name, "ru"));
  else {
    const liked = new Set(templates.filter(isFavorite).map((t) => t.category));
    const rank = (t: Template) =>
      t.project ? 2 : Number(liked.has(t.category));
    visible.sort((a, b) => rank(b) - rank(a));
  }
  const featured = templates.find((t) => t.id === "orbit");
  const catalogFiltered = !!(query.trim() || filterLook || category !== "Все");
  const resetCatalog = () => {
    setQuery("");
    setLook("");
    setCategory("Все");
  };
  const navigation = {
    profile: <Profile user={user} notify={notify} />,
    page,
    counts: {
      projects: projects.length,
      favorites: favorites.length + mine.length,
    },
    onPage: go,
    onCreate: () => {
      setMobile(false);
      void create();
    },
    busy,
  };
  const toastView = toast && (
    <div role="status" className="toast">
      {toast}
      <button
        className="icon"
        onClick={() => setToast("")}
        aria-label="Скрыть уведомление"
      >
        <X size={16} />
      </button>
    </div>
  );
  return (
    <div
      className={"app" + (appearance.reduced ? " titan-motion-reduced" : "")}
    >
      <a className="skip-link" href="#workspace">
        К содержимому
      </a>
      <aside className="sidebar" aria-label="Навигация">
        <WorkspaceNav {...navigation} />
      </aside>
      {mobile && (
        <WorkspaceDialog
          id="workspace-menu"
          className="app-drawer"
          label="Меню Титана"
          dismiss={closeMenu}
        >
          <WorkspaceNav {...navigation} onClose={closeMenu} />
        </WorkspaceDialog>
      )}
      <main
        id="workspace"
        className="workspace-main"
        ref={mainRef}
        tabIndex={-1}
      >
        <header className="topbar">
          <button
            className="icon mobile-toggle"
            onClick={() => setMobile(true)}
            aria-label="Меню"
            aria-haspopup="dialog"
            aria-expanded={mobile}
            aria-controls={mobile ? "workspace-menu" : undefined}
          >
            <Menu size={21} aria-hidden="true" />
          </button>
          <div className="breadcrumb">
            <span className="breadcrumb-root">Титан</span>
            <ChevronRight size={13} aria-hidden="true" />
            <span aria-current="location">{workspaceName[page]}</span>
          </div>
          <div className="top-right">
            <span className="local-status">
              <span className="workspace-dot" aria-hidden="true" />{" "}
              {desktop ? "Настольное приложение" : "Личная мастерская"}
            </span>
            <button
              type="button"
              className="icon settings-shortcut"
              onClick={() => go("settings")}
              aria-label="Открыть настройки"
              title="Настройки"
            >
              <SettingsIcon size={18} aria-hidden="true" />
            </button>
            <button
              className="icon"
              onClick={() => setInfo(true)}
              aria-label="О приложении"
              aria-haspopup="dialog"
            >
              <Info size={18} aria-hidden="true" />
            </button>
            <span className="avatar" title={user.login} aria-hidden="true">
              {user.login[0].toUpperCase()}
            </span>
          </div>
        </header>
        {appearance.ambient && page === "studio" && !project && (
          <AmbientBackdrop />
        )}
        {project && page === "studio" ? null : page === "studio" ? (
          <Studio
            key={agentProjectId}
            drafts={drafts.current}
            attachmentDrafts={attachmentDrafts.current}
            ownerId={user.id}
            loaded={loaded}
            loadError={loadError}
            onRetryLoad={load}
            refreshProject={refreshProject}
            onWorking={setAgentWorking}
            onAssets={(incoming) =>
              setAssets((prev) => [
                ...incoming,
                ...prev.filter((a) => !incoming.some((i) => a.id === i.id)),
              ])
            }
            folders={folders}
            defaultFolder={selectedFolder?.id}
            assets={assets}
            upload={upload}
            agents={() => go("agents")}
            skills={() => go("skills")}
            projects={projects}
            projectId={agentProjectId}
            onSelect={setAgentProjectId}
            onApply={applyAgent}
          />
        ) : page === "agents" ? (
          <Agents studio={() => go("studio")} />
        ) : page === "skills" ? (
          <Skills notify={notify} upload={upload} studio={() => go("studio")} />
        ) : page === "settings" ? (
          <Settings
            owner={user.id}
            appearance={appearance}
            agents={() => go("agents")}
          />
        ) : (
          <div className={"content library-page page-" + page}>
            <div className="page-heading">
              <div>
                <div className="eyebrow">
                  {page === "projects" ? "МОНТАЖНАЯ" : "БИБЛИОТЕКА"}
                </div>
                <h1>
                  {page === "discover"
                    ? "От идеи до первого кадра."
                    : workspaceName[page]}
                </h1>
                <p>
                  {
                    {
                      discover:
                        "Открой готовый монтаж, посмотри в движении и замени материалы на свои.",
                      projects:
                        "Сохраняй монтаж, организуй проекты по папкам и возвращайся к ним позже.",
                      favorites:
                        "Сохранённые монтажи из каталога и твои шаблоны на этом устройстве.",
                      media:
                        "Видео, изображения и аудио для твоих проектов. До 100 МБ на файл.",
                    }[page]
                  }
                </p>
              </div>
              {page === "projects" && (
                <button
                  className="primary"
                  disabled={busy || !loaded}
                  onClick={() => void create()}
                >
                  <Plus size={17} />{" "}
                  {selectedFolder ? "Создать в папке" : "Создать проект"}
                </button>
              )}
              {page === "media" && (
                <button
                  className="primary"
                  disabled={busy || !loaded}
                  onClick={() => fileInput.current?.click()}
                >
                  <Upload size={17} /> Загрузить
                </button>
              )}
            </div>
            {!loaded && (
              <LoadState
                message="Загружаю мастерскую…"
                error={loadError}
                retry={load}
              />
            )}
            {loaded && page === "discover" && featured && (
              <section
                className="hero catalog-hero"
                aria-label="Шаблон в фокусе"
              >
                <img src="/media/orbit.jpg" alt="" />
                <div className="hero-shade" />
                <div className="hero-copy">
                  <span className="hero-kicker">
                    <span />В ФОКУСЕ / КИНО
                  </span>
                  <h2>{featured.name}</h2>
                  <p>{featured.description}</p>
                  <button
                    className="white-button"
                    onClick={() => setDetail(featured)}
                  >
                    <Play size={16} fill="currentColor" /> Смотреть пример
                  </button>
                </div>
                <div className="hero-spec" aria-hidden="true">
                  <span>{featured.format ?? "9:16"}</span>
                  <span>{templateSeconds(featured)} с</span>
                </div>
                <div className="hero-credit">КАДР NASA</div>
              </section>
            )}
            {loaded && ["discover", "favorites"].includes(page) && (
              <>
                <div className="section-top">
                  <div>
                    <h2>
                      {page === "favorites"
                        ? "Сохранённые шаблоны"
                        : "Выбери отправную точку"}{" "}
                      <span>{visible.length}</span>
                    </h2>
                    <p>Готовые сцены, которые станут твоими.</p>
                  </div>
                  <ResourceSearch
                    label="Найти шаблон"
                    value={query}
                    onChange={setQuery}
                  />
                </div>
                <div className="filter-row">
                  <div
                    className="chips"
                    role="group"
                    aria-label="Категории шаблонов"
                  >
                    {categories.map((c) => (
                      <button
                        key={c}
                        className={
                          (categories.includes(category) ? category : "Все") ===
                          c
                            ? "chosen"
                            : ""
                        }
                        aria-pressed={
                          (categories.includes(category) ? category : "Все") ===
                          c
                        }
                        onClick={() => setCategory(c)}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                  <div className="sort catalog-filters">
                    <SlidersHorizontal size={15} />
                    {lookChoices.length > 0 && (
                      <select
                        aria-label="Фильтр по стилю"
                        value={filterLook}
                        onChange={(e) => setLook(e.target.value)}
                      >
                        <option value="">Все стили</option>
                        {lookChoices.map(([id, label]) => (
                          <option key={id} value={id}>
                            {label}
                          </option>
                        ))}
                      </select>
                    )}
                    <select
                      aria-label="Сортировка шаблонов"
                      value={sort}
                      onChange={(e) => setSort(e.target.value)}
                    >
                      <option value="recommended">Подборка</option>
                      <option value="name">По названию</option>
                    </select>
                  </div>
                </div>
                <div className="template-grid">
                  {visible.map((t) => (
                    <article className="template" key={t.id}>
                      <button
                        className={"poster " + t.style}
                        style={{
                          backgroundColor: t.accent,
                          color: t.cover ? undefined : ink(t.accent),
                        }}
                        onClick={() => setDetail(t)}
                        aria-label={
                          (t.project
                            ? "Просмотреть свой шаблон "
                            : "Просмотреть ") + t.name
                        }
                      >
                        {t.cover && <img src={t.cover} alt="" loading="lazy" />}
                        <div className="poster-overlay" />
                        <div className="poster-top">
                          <span>
                            {t.project ? "МОЙ ШАБЛОН" : "ТИТАН ORIGINAL"}
                          </span>
                          <span>{t.format ?? "9:16"}</span>
                        </div>
                        <div className="poster-word">
                          {t.label.split("\n").map((line, i) => (
                            <React.Fragment key={i}>
                              {line}
                              <br />
                            </React.Fragment>
                          ))}
                        </div>
                        <div className="poster-bottom">
                          <span>СЦЕНЫ · {t.scenes.length}</span>
                          <span>
                            {templateSeconds(t)} с{" "}
                            <Play size={10} fill="currentColor" />
                          </span>
                        </div>
                        <div className="poster-hover">
                          <span>
                            <Play size={22} fill="currentColor" />
                          </span>
                          Открыть шаблон
                        </div>
                      </button>
                      <button
                        className={"favorite " + (isFavorite(t) ? "saved" : "")}
                        aria-label={
                          (t.project
                            ? "Убрать из моих шаблонов "
                            : isFavorite(t)
                              ? "Убрать из избранного "
                              : "В избранное ") + t.name
                        }
                        aria-pressed={isFavorite(t)}
                        onClick={() => toggleFavorite(t.id)}
                      >
                        <Heart
                          size={16}
                          fill={isFavorite(t) ? "currentColor" : "none"}
                        />
                      </button>
                      <div className="card-info">
                        <div>
                          <h3>
                            <button onClick={() => setDetail(t)}>
                              {t.name}
                            </button>
                          </h3>
                          <span>
                            {t.category} <b>·</b> {t.format ?? "9:16"} ·{" "}
                            {templateSeconds(t)} с
                          </span>
                        </div>
                        <button
                          className="icon"
                          aria-label={"Использовать " + t.name}
                          disabled={busy}
                          onClick={() => create(t.id)}
                        >
                          <ArrowUpRight size={19} />
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
                {!visible.length && (
                  <EmptyState
                    icon={catalogFiltered ? SearchX : Heart}
                    title={
                      catalogFiltered
                        ? "Нет совпадений"
                        : "Здесь будут любимые шаблоны"
                    }
                    actions={
                      catalogFiltered ? (
                        <button className="secondary" onClick={resetCatalog}>
                          Сбросить фильтры
                        </button>
                      ) : (
                        <button
                          className="secondary"
                          onClick={() => go("discover")}
                        >
                          Открыть все шаблоны
                        </button>
                      )
                    }
                  >
                    {catalogFiltered
                      ? "Измени запрос, стиль или категорию."
                      : "Нажми на сердечко в каталоге, чтобы сохранить шаблон."}
                  </EmptyState>
                )}
              </>
            )}
            {loaded && page === "projects" && (
              <>
                <div className="folder-bar">
                  <div className="library-controls">
                    <ResourceSearch
                      label="Найти проект"
                      value={projectQuery}
                      onChange={setProjectQuery}
                    />
                    <button
                      className="secondary"
                      aria-expanded={folderOpen}
                      aria-controls="new-folder-form"
                      onClick={() => setFolderOpen(!folderOpen)}
                    >
                      <FolderPlus size={16} /> Новая папка
                    </button>
                  </div>
                  <div
                    className="folder-tabs"
                    role="group"
                    aria-label="Папки проектов"
                  >
                    {[
                      { id: "", name: "Все проекты", disk: false },
                      { id: "none", name: "Без папки", disk: false },
                      ...folders,
                    ].map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        aria-pressed={folder === f.id}
                        onClick={() => setFolder(f.id)}
                      >
                        {f.name}
                        {f.disk ? " · диск" : ""}{" "}
                        <small>
                          {
                            projects.filter(
                              (p) => !f.id || (p.folderId ?? "none") === f.id,
                            ).length
                          }
                        </small>
                      </button>
                    ))}
                    {selectedFolder && (
                      <button
                        className="icon folder-delete"
                        type="button"
                        disabled={folderBusy}
                        title="Удалить выбранную папку"
                        aria-label="Удалить папку"
                        onClick={() => changeFolder("delete")}
                      >
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>
                  <form
                    id="new-folder-form"
                    hidden={!folderOpen}
                    onSubmit={(e) => {
                      e.preventDefault();
                      void changeFolder("create");
                    }}
                  >
                    <input
                      required
                      maxLength={64}
                      value={newFolder}
                      onChange={(e) => setNewFolder(e.target.value)}
                      placeholder="Название папки"
                      aria-label="Название папки"
                    />
                    {desktop && (
                      <label>
                        <input
                          type="checkbox"
                          checked={disk}
                          onChange={(e) => setDisk(e.target.checked)}
                        />{" "}
                        Копия на диске
                      </label>
                    )}
                    <button
                      className="secondary"
                      disabled={folderBusy || !newFolder.trim()}
                    >
                      <Plus size={14} />
                      {disk ? "Выбрать каталог" : "Создать папку"}
                    </button>
                  </form>
                  {(disk || selectedFolder?.disk) && (
                    <p>
                      В выбранный каталог сохраняются копии проектов, медиа и
                      новых экспортов MP4. При удалении или переносе проекта
                      файлы остаются на диске.
                    </p>
                  )}
                </div>
                <div className="project-grid">
                  {visibleProjects.map((p) => (
                    <article className="project-card" key={p.id}>
                      <button
                        onClick={() => openProject(p)}
                        className="project-thumbnail"
                        aria-label={"Открыть проект " + p.name}
                        style={{
                          background: p.scenes[0].color,
                          color:
                            p.scenes[0].image || p.scenes[0].video
                              ? "white"
                              : ink(p.scenes[0].color),
                        }}
                      >
                        {p.scenes[0].video && (
                          <video
                            muted
                            playsInline
                            preload="metadata"
                            src={
                              p.scenes[0].video.url +
                              "#t=" +
                              p.scenes[0].video.trim
                            }
                          />
                        )}
                        {p.scenes[0].image && (
                          <img src={p.scenes[0].image} alt="" />
                        )}
                        <strong>{p.scenes[0].text || p.name}</strong>
                        <span>
                          <Film size={14} />
                          {p.format ?? "9:16"} · {p.scenes.length} сц.
                        </span>
                      </button>
                      <div className="card-info">
                        <div>
                          <h3>
                            <button onClick={() => openProject(p)}>
                              {p.name}
                            </button>
                          </h3>
                          <span>
                            {p.templateId && (
                              <>
                                {
                                  templates.find((t) => t.id === p.templateId)
                                    ?.name
                                }{" "}
                                ·{" "}
                              </>
                            )}
                            {new Date(p.updated).toLocaleDateString("ru-RU")} ·{" "}
                            {Number(seconds(durationOf(p.scenes)).toFixed(2))}{" "}
                            сек
                          </span>
                        </div>
                        <button
                          className="icon"
                          aria-label={"Удалить " + p.name}
                          onClick={() => deleteProject(p)}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                      <button
                        type="button"
                        className="reuse-project"
                        aria-pressed={mine.some((t) => t.project?.id === p.id)}
                        title="Использовать сохранённую версию проекта как шаблон на этом устройстве"
                        onClick={() => notify(toggleMine(p.id))}
                      >
                        <Clapperboard size={14} />
                        {mine.some((t) => t.project?.id === p.id)
                          ? "В моих шаблонах"
                          : "Добавить в шаблоны"}
                      </button>
                      <select
                        className="folder-select"
                        disabled={folderBusy}
                        aria-label={"Папка проекта " + p.name}
                        value={p.folderId ?? ""}
                        onChange={(e) =>
                          changeFolder("move", p, e.target.value)
                        }
                      >
                        <option value="">Без папки</option>
                        {folders.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                            {f.disk ? " · диск" : ""}
                          </option>
                        ))}
                      </select>
                    </article>
                  ))}
                  {!visibleProjects.length && (
                    <EmptyState
                      icon={projectQuery.trim() ? SearchX : FolderOpen}
                      title={
                        projectQuery.trim()
                          ? "Нет совпадений"
                          : folder
                            ? "В этой папке нет проектов"
                            : "Первая история ещё впереди"
                      }
                      actions={
                        projectQuery.trim() ? (
                          <button
                            className="secondary"
                            onClick={() => setProjectQuery("")}
                          >
                            Очистить поиск
                          </button>
                        ) : (
                          <button
                            className="secondary"
                            onClick={() => go("discover")}
                          >
                            <LayoutTemplate size={16} /> Открыть шаблоны
                          </button>
                        )
                      }
                    >
                      {projectQuery.trim()
                        ? "Попробуй другое название."
                        : "Создай проект с нуля или начни с готового монтажа."}
                    </EmptyState>
                  )}
                </div>
              </>
            )}
            {loaded && page === "media" && (
              <>
                <div className="library-controls media-controls">
                  <div className="chips" role="group" aria-label="Тип файла">
                    {assetGroups.map(({ id, label }) => (
                      <button
                        key={id}
                        aria-pressed={mediaKind === id}
                        className={mediaKind === id ? "chosen" : ""}
                        onClick={() => setMediaKind(id)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <ResourceSearch
                    label="Найти файл"
                    value={mediaQuery}
                    onChange={setMediaQuery}
                  />
                </div>
                <div
                  className={
                    "asset-grid" + (!assets.length ? " media-empty" : "")
                  }
                >
                  {visibleAssets.map((a) => (
                    <article className="asset-card" key={a.id}>
                      {a.kind === "image" ? (
                        <button
                          className="asset-image"
                          aria-label={"Открыть " + a.name}
                          onClick={() => setImagePreview(a)}
                        >
                          <img src={a.url} alt="" loading="lazy" />
                        </button>
                      ) : a.kind === "video" ? (
                        <video
                          src={a.url}
                          controls
                          playsInline
                          preload="metadata"
                          aria-label={a.name}
                        />
                      ) : (
                        <div className="library-audio">
                          <Music2 size={23} aria-hidden="true" />
                          <audio
                            src={a.url}
                            controls
                            preload="none"
                            aria-label={a.name}
                          />
                        </div>
                      )}
                      <div className="asset-copy">
                        <p title={a.name}>{a.name}</p>
                        <span>
                          {mediaLabel[a.kind]}
                          {a.duration &&
                            " · " + Number(a.duration.toFixed(1)) + " с"}
                        </span>
                        {a.credit && (
                          <details className="photo-source">
                            <summary>Автор и лицензия</summary>
                            {a.credit}
                          </details>
                        )}
                      </div>
                    </article>
                  ))}
                  {!visibleAssets.length && assets.length > 0 && (
                    <EmptyState
                      icon={SearchX}
                      title="Нет файлов по этому фильтру"
                      actions={
                        <button
                          className="secondary"
                          onClick={() => {
                            setMediaQuery("");
                            setMediaKind("all");
                          }}
                        >
                          Показать все файлы
                        </button>
                      }
                    >
                      Попробуй другой тип или название.
                    </EmptyState>
                  )}
                  <button
                    type="button"
                    className={
                      "upload-tile" + (mediaHover ? " drop-active" : "")
                    }
                    disabled={busy}
                    onClick={() => fileInput.current?.click()}
                    onDragOver={(e) => {
                      if (!e.dataTransfer.types.includes("Files")) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = busy ? "none" : "copy";
                      setMediaHover(!busy);
                    }}
                    onDragLeave={() => setMediaHover(false)}
                    onDrop={(e) => {
                      if (!e.dataTransfer.types.includes("Files")) return;
                      e.preventDefault();
                      setMediaHover(false);
                      if (busy) return;
                      if (e.dataTransfer.files.length > 1)
                        return notify("Добавляй по одному файлу.");
                      void upload(e.dataTransfer.files[0]);
                    }}
                  >
                    <span className="empty-icon">
                      <Upload size={22} aria-hidden="true" />
                    </span>
                    <strong>{busy ? "Загружаю…" : "Добавить файл"}</strong>
                    <span>Выбери файл или перетащи его сюда</span>
                  </button>
                </div>
              </>
            )}
            <footer>
              <span>
                титан <b>·</b> Маленькая мастерская больших идей.
              </span>
              <span>
                Сделано для твоих историй{" "}
                <span className="footer-star">✳</span>
              </span>
            </footer>
          </div>
        )}
      </main>
      {detail && (
        <TemplateFeed
          current={detail}
          items={visible}
          busy={busy}
          favorite={isFavorite(detail)}
          onSelect={setDetail}
          onClose={() => setDetail(null)}
          onUse={(viaChat) => void create(detail.id, viaChat)}
          onFavorite={() => void toggleFavorite(detail.id)}
          notice={toastView}
        />
      )}
      {imagePreview && (
        <WorkspaceDialog
          className="image-dialog"
          label={imagePreview.name}
          dismiss={() => setImagePreview(null)}
        >
          <header>
            <h2>{imagePreview.name}</h2>
            <button
              className="icon"
              autoFocus
              aria-label="Закрыть изображение"
              onClick={() => setImagePreview(null)}
            >
              <X size={20} />
            </button>
          </header>
          <img src={imagePreview.url} alt={imagePreview.name} />
        </WorkspaceDialog>
      )}
      {project && (
        <WorkspaceDialog
          className="editor-surface"
          label={"Редактор · " + project.name}
        >
          <Suspense
            fallback={
              <div className="editor editor-loading">
                <LoaderCircle className="spin" size={24} />
                Загрузка редактора…
              </div>
            }
          >
            <Editor
              key={project.id}
              project={project}
              assets={assets}
              job={job}
              locked={saving || busy || conflict}
              saving={saving}
              dirty={dirty}
              onChange={updateProject}
              onClose={closeEditor}
              onAsk={openAssistant}
              onSave={save}
              onRender={() => void render()}
              onCancelRender={cancelRender}
              onUpload={upload}
              onProcessing={setBusy}
              onAsset={(asset) => setAssets((items) => [asset, ...items])}
            />
          </Suspense>
          {!conflict && toastView}
        </WorkspaceDialog>
      )}
      {conflict && project && (
        <WorkspaceDialog
          className="conflict-dialog"
          labelledBy="conflict-heading"
        >
          <section className="panel stack">
            <h2 id="conflict-heading">Версия проекта изменилась</h2>
            <p>
              Сохрани свой монтаж отдельно или загрузи последнюю версию с
              сервера. При загрузке несохранённые правки пропадут.
            </p>
            <button
              className="primary"
              disabled={saving}
              onClick={() => resolveConflict(true)}
            >
              Сохранить копию
            </button>
            <button
              className="secondary"
              disabled={saving}
              onClick={() => resolveConflict(false)}
            >
              Загрузить последнюю версию
            </button>
            <button disabled={saving} onClick={() => setConflict(false)}>
              Продолжить монтаж
            </button>
          </section>
          {toastView}
        </WorkspaceDialog>
      )}
      {info && (
        <WorkspaceDialog
          className="about-dialog"
          labelledBy="about-heading"
          dismiss={() => setInfo(false)}
        >
          <section className="info-modal">
            <button
              className="icon modal-close"
              aria-label="Закрыть"
              autoFocus
              onClick={() => setInfo(false)}
            >
              <X />
            </button>
            <span className="little-orbit">✳</span>
            <h2 id="about-heading">Титан. Начало.</h2>
            <p>
              Локальная видеомастерская. Создавай истории из сцен, добавляй свои
              изображения и экспортируй настоящее видео.
            </p>
            <p>
              Проекты, файлы и настройки агентов привязаны к аккаунту. В
              каталоге скиллов можно делиться инструкциями и видеопримерами.
            </p>
            <p>
              Видео, титры и музыка доступны в редакторе. В AI-студии можно
              обсудить сценарий и применить правки к проекту.
            </p>
            <small>Изображения шаблонов — NASA, NASA-3D-Resources.</small>
            <button className="primary" onClick={() => setInfo(false)}>
              За работу <ArrowRight size={16} />
            </button>
          </section>
        </WorkspaceDialog>
      )}
      <input
        ref={fileInput}
        type="file"
        accept=".jpg,.jpeg,.png,.webp,.mp4,.mov,.webm,.mp3,.wav,.m4a"
        hidden
        onChange={(e) => upload(e.target.files?.[0])}
      />
      {!project && !detail && !info && !mobile && toastView}
    </div>
  );
}
function ResourceSearch({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div
      className="search"
      role="search"
      aria-label={label.replace("Найти ", "Поиск: ")}
    >
      <Search size={16} aria-hidden="true" />
      <input
        ref={input}
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {value && (
        <button
          className="icon"
          aria-label="Очистить поиск"
          type="button"
          onClick={() => {
            onChange("");
            input.current?.focus();
          }}
        >
          <X size={15} />
        </button>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  <Session>{(user) => <App user={user} key={user.id} />}</Session>,
);
