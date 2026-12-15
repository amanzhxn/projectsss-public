import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import {
  Blocks,
  Clapperboard,
  Compass,
  FolderOpen,
  Heart,
  Images,
  Plug,
  Plus,
  Settings as SettingsIcon,
  Sparkles,
  X,
} from "lucide-react";

const sections = [
  {
    label: "Студия",
    pages: [
      { id: "studio", icon: Sparkles, label: "AI-студия" },
      { id: "projects", icon: FolderOpen, label: "Мои проекты" },
    ],
  },
  {
    label: "Библиотека",
    pages: [
      { id: "discover", icon: Compass, label: "Обзор" },
      { id: "favorites", icon: Heart, label: "Избранное" },
      { id: "media", icon: Images, label: "Медиатека" },
    ],
  },
  {
    label: "Рабочие инструменты",
    pages: [
      { id: "skills", icon: Blocks, label: "Скиллы" },
      { id: "agents", icon: Plug, label: "Агенты" },
      { id: "settings", icon: SettingsIcon, label: "Настройки" },
    ],
  },
] as const;
export type WorkspacePage = (typeof sections)[number]["pages"][number]["id"];
export const workspaceName = Object.fromEntries(
  sections.flatMap(({ pages }) => pages.map(({ id, label }) => [id, label])),
) as Record<WorkspacePage, string>;

export function WorkspaceNav({
  profile,
  page,
  onPage,
  onCreate,
  onClose,
  counts,
  busy,
}: {
  profile: ReactNode;
  page: WorkspacePage;
  onPage: (page: WorkspacePage) => void;
  onCreate: () => void;
  onClose?: () => void;
  counts: Partial<Record<WorkspacePage, number>>;
  busy: boolean;
}) {
  return (
    <div className="rail">
      <header className="rail-header">
        <a
          className="brand"
          href="#workspace"
          aria-label="Титан — в студию"
          onClick={(event) => {
            event.preventDefault();
            onPage("studio");
          }}
        >
          <span className="brand-mark" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          титан<span className="brand-tag">STUDIO</span>
        </a>
        {onClose && (
          <button
            className="icon drawer-close"
            aria-label="Закрыть меню"
            onClick={onClose}
            autoFocus
          >
            <X size={19} />
          </button>
        )}
      </header>
      <button
        className="primary new-project"
        onClick={onCreate}
        disabled={busy}
      >
        <Plus size={18} />
        Новый проект
      </button>
      <nav aria-label="Разделы Титана">
        {sections.map(({ label, pages }) => (
          <div className="rail-group" key={label}>
            <div className="nav-label">{label}</div>
            {pages.map(({ id, icon: Icon, label: name }) => (
              <button
                aria-current={page === id ? "page" : undefined}
                className={page === id ? "active" : ""}
                key={id}
                onClick={() => onPage(id)}
              >
                <Icon size={18} aria-hidden="true" />
                <span>{name}</span>
                {typeof counts[id] === "number" && (
                  <small aria-hidden="true">{counts[id]}</small>
                )}
              </button>
            ))}
          </div>
        ))}
      </nav>
      {profile}
    </div>
  );
}

export function useDesktopRail(close: () => void) {
  useEffect(() => {
    const wider = matchMedia("(min-width: 841px)");
    const handle = () => {
      if (wider.matches) close();
    };
    wider.addEventListener("change", handle);
    return () => wider.removeEventListener("change", handle);
  }, [close]);
}

/**
 * A single top-layer surface: native Escape, focus containment and focus
 * restoration even inside the desktop app. A locked surface never dismisses
 * while saving or while the user is resolving a version conflict.
 */
export function WorkspaceDialog({
  children,
  className,
  id,
  label,
  labelledBy,
  dismiss,
  restore = true,
}: {
  children: ReactNode;
  className: string;
  id?: string;
  label?: string;
  labelledBy?: string;
  dismiss?: () => void;
  restore?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const outside = useRef(false);
  useLayoutEffect(() => {
    const el = dialog.current;
    const trigger =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    el?.showModal();
    return () => {
      el?.close();
      if (!restore || !trigger) return;
      requestAnimationFrame(() => {
        // Don't steal focus if navigation or a newly opened dialog already took it.
        if (
          trigger.isConnected &&
          !trigger.closest("[inert]") &&
          (!document.activeElement || document.activeElement === document.body)
        )
          trigger.focus({ preventScroll: true });
      });
    };
  }, [restore]);
  return (
    <dialog
      ref={dialog}
      className={"workspace-dialog " + className}
      id={id}
      aria-label={label}
      aria-labelledby={labelledBy}
      onCancel={(event) => {
        event.preventDefault();
        dismiss?.();
      }}
      onPointerDown={(event) => {
        outside.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (outside.current && event.target === event.currentTarget)
          dismiss?.();
        outside.current = false;
      }}
    >
      {children}
    </dialog>
  );
}

export function LoadState({
  message,
  error,
  retry,
}: {
  message: string;
  error?: string;
  retry?: () => void;
}) {
  return error ? (
    <div className="workspace-load error">
      <p role="alert">{error}</p>
      {retry && (
        <button className="secondary" type="button" onClick={retry}>
          Попробовать ещё раз
        </button>
      )}
    </div>
  ) : (
    <div className="workspace-load" role="status">
      <span className="load-bars" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      {message}
    </div>
  );
}

export function EmptyState({
  icon: Icon = Clapperboard,
  title,
  children,
  actions,
}: {
  icon?: typeof Clapperboard;
  title: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="empty workspace-empty">
      <div className="empty-icon">
        <Icon size={24} aria-hidden="true" />
      </div>
      <h3>{title}</h3>
      <p>{children}</p>
      {actions && <div className="empty-actions">{actions}</div>}
    </div>
  );
}
