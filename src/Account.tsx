import { useRef, useState, useEffect, type ReactNode } from "react";
import {
  ArrowRight,
  Check,
  KeyRound,
  Eye,
  EyeOff,
  ScanLine,
  Film,
  LockKeyhole,
  Plug,
  LogOut,
  LoaderCircle,
} from "lucide-react";
import { api, setIdentity } from "./api";
import { LoadState } from "./WorkspaceUI";
import "./account.css";
const sync = new BroadcastChannel("titan-session");
export type User = { login: string; id: string };

export function Session({ children }: { children: (user: User) => ReactNode }) {
  const [user, setUser] = useState<User | null>(null),
    [register, setRegister] = useState(false),
    [showPassword, setShowPassword] = useState(false),
    [busy, setBusy] = useState(true),
    [error, setError] = useState("");
  function enter(value: User | null) {
    if (value) setError("");
    setIdentity(value?.id);
    setUser(value);
  }
  useEffect(() => {
    api<User | null>("/session")
      .then(enter)
      .catch((e) => setError(e.message))
      .finally(() => setBusy(false));
    function expire() {
      setRegister(false);
      setShowPassword(false);
      enter(null);
      setError("Сессия изменилась. Войди снова, чтобы продолжить.");
    }
    window.addEventListener("session-expired", expire);
    sync.onmessage = () => {
      expire();
      api<User | null>("/session")
        .then(enter)
        .catch(() => enter(null));
    };
    return () => {
      window.removeEventListener("session-expired", expire);
      sync.onmessage = null;
    };
  }, []);
  if (user) return children(user);
  return (
    <main className="signin">
      <div className="signin-layout">
        <section className="signin-art" aria-label="Титан, видеомастерская">
          <span className="signin-index">
            <ScanLine size={17} aria-hidden="true" /> ТИТАН / ВИДЕОМАСТЕРСКАЯ
          </span>
          <div>
            <p className="signin-headline">
              От замысла <em>до&nbsp;монтажа.</em>
            </p>
            <p className="signin-note">
              Опиши идею в AI-студии. Собери, проверь и экспортируй ролик в
              редакторе.
            </p>
          </div>
          <span className="signin-format">
            AI-СТУДИЯ <b>·</b> МОНТАЖ <b>·</b> MP4
          </span>
        </section>
        <form
          className="panel stack signin-form"
          onSubmit={async (e) => {
            e.preventDefault();
            const body = Object.fromEntries(new FormData(e.currentTarget));
            setBusy(true);
            setError("");
            try {
              enter(
                await api<User>(register ? "/register" : "/login", {
                  method: "POST",
                  body: JSON.stringify(body),
                }),
              );
              syncTabs();
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="brand">
            <span className="brand-mark">
              <span />
              <span />
              <span />
            </span>
            титан
          </div>
          <div>
            <h1>{register ? "Создать аккаунт" : "Войти в студию"}</h1>
            <p>
              {register
                ? "Создай своё пространство для проектов и медиа."
                : "Войди, чтобы продолжить работу над своими проектами."}
            </p>
          </div>
          <label>
            Логин
            <input
              name="login"
              autoComplete="username"
              placeholder="Твой логин"
              required
              minLength={3}
              maxLength={32}
            />
          </label>
          <div className="password-field">
            <label htmlFor="titan-password">Пароль</label>
            <div>
              <input
                id="titan-password"
                key={String(register)}
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete={register ? "new-password" : "current-password"}
                placeholder={register ? "От 8 символов" : "Твой пароль"}
                required
                minLength={8}
                maxLength={128}
              />
              <button
                type="button"
                className="icon"
                aria-label={
                  showPassword ? "Скрыть символы" : "Показать символы"
                }
                aria-controls="titan-password"
                onClick={() => setShowPassword(!showPassword)}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>
          {error && (
            <div className="studio-error" role="alert">
              {error}
            </div>
          )}
          <button className="primary" disabled={busy}>
            {busy ? (
              <>
                <LoaderCircle className="spin" size={17} /> Проверяю…
              </>
            ) : register ? (
              "Зарегистрироваться"
            ) : (
              "Войти"
            )}
            <ArrowRight size={16} />
          </button>
          <button
            type="button"
            className="switch-link"
            onClick={() => {
              setError("");
              setShowPassword(false);
              setRegister(!register);
            }}
          >
            {register ? "Уже есть аккаунт? Войти" : "Создать аккаунт"}
          </button>
        </form>
      </div>
    </main>
  );
}
function syncTabs() {
  sync.postMessage("changed");
}
export function Profile({
  user,
  notify,
}: {
  user: User;
  notify: (s: string) => void;
}) {
  return (
    <div className="local-profile">
      <span>{user.login[0].toUpperCase()}</span>
      <div title={user.login}>
        {user.login}
        <small>
          <i /> Мой аккаунт
        </small>
      </div>
      <button
        className="icon"
        aria-label="Выйти"
        title="Выйти"
        onClick={async () => {
          try {
            await api("/logout", { method: "POST" });
            syncTabs();
            location.reload();
          } catch (e) {
            notify((e as Error).message);
          }
        }}
      >
        <LogOut size={16} />
      </button>
    </div>
  );
}
type Provider = {
  id: string;
  label: string;
  model?: string;
  models: string[];
  cli?: boolean;
  vision?: boolean;
  configured: boolean;
};
function ModelPicker({ provider: p }: { provider: Provider }) {
  const [list, setList] = useState(p.models),
    [choice, setChoice] = useState(p.model ?? "auto"),
    [status, setStatus] = useState("");
  async function refreshModels() {
    setStatus("Загрузка…");
    try {
      const { models } = await api<{ models: string[] }>(
        "/providers/" + p.id + "/models",
      );
      setList(models);
      setStatus(
        p.cli ? "Из кэша Codex" : "Получено моделей · " + models.length,
      );
    } catch (e) {
      setList(p.models);
      setStatus((e as Error).message);
    }
  }
  return (
    <>
      <label>
        Модель
        <select
          name={choice === ":custom" ? undefined : "model"}
          value={choice}
          onChange={(e) => setChoice(e.target.value)}
        >
          {p.cli && <option value="auto">Авто · настройки CLI</option>}
          {[...new Set([p.model, ...list, choice])]
            .filter((id) => id && id !== "auto" && id !== ":custom")
            .map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          <option value=":custom">Указать ID вручную</option>
        </select>
      </label>
      {choice === ":custom" && (
        <label>
          ID модели
          <input
            name="model"
            required
            maxLength={120}
            pattern="[a-zA-Z0-9][a-zA-Z0-9_.:\-]{0,119}"
          />
        </label>
      )}
      {p.configured && p.id !== "claude" && (
        <button
          type="button"
          className="secondary"
          disabled={status === "Загрузка…"}
          onClick={refreshModels}
        >
          {p.cli ? "Список из Codex CLI" : "Обновить список у провайдера"}
        </button>
      )}
      <p role={status ? "status" : undefined}>
        {status ||
          "Доступ зависит от аккаунта. Модель должна поддерживать структурированный ответ."}
      </p>
    </>
  );
}
type Settings = {
  providers: Provider[];
  local: boolean;
  active: string | null;
};
export function Agents({ studio }: { studio: () => void }) {
  const [saved, setSaved] = useState(false);
  const [probe, setProbe] = useState<{
    version: string | null;
    authorized: boolean;
    error?: string;
  }>();
  const [checked, setChecked] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const [data, setData] = useState<Settings>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(""),
    [selected, setSelected] = useState("");
  async function load() {
    const result = await api<Settings>("/providers");
    setData(result);
    setSelected(result.active || "openai");
  }
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, []);
  const current = data?.providers.find((p) => p.id === selected);
  useEffect(() => {
    setProbe(undefined);
    if (!current?.cli || !data?.local) return;
    const controller = new AbortController();
    api<NonNullable<typeof probe>>("/providers/" + selected + "/status", {
      signal: controller.signal,
    })
      .then((info) => {
        if (!controller.signal.aborted) setProbe(info);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [selected, refresh, data?.local, current?.cli]);
  async function check() {
    setBusy(selected);
    setError("");
    setChecked(false);
    try {
      await api("/agent/check", {
        method: "POST",
        body: JSON.stringify({ id: selected }),
      });
      setChecked(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
      setRefresh((n) => n + 1);
    }
  }
  async function change(values?: Record<string, unknown>) {
    setBusy(selected);
    setError("");
    setSaved(false);
    try {
      abort.current = new AbortController();
      const result = await api<{ warning?: string }>(
        "/providers/" + selected,
        values
          ? {
              method: "PUT",
              body: JSON.stringify(values),
              signal: abort.current.signal,
            }
          : { method: "DELETE" },
      );
      await load();
      setSaved(!!values);
      setChecked(false);
      if (result.warning) setError(result.warning);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
      setRefresh((n) => n + 1);
    }
  }
  return (
    <section className="content account-page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">НАСТРОЙКИ АККАУНТА</div>
          <h1>Агенты</h1>
          <p>Выбери, кто будет помогать с монтажом в AI-студии.</p>
        </div>
        {data?.active && (
          <button className="secondary" onClick={studio}>
            В студию <ArrowRight size={16} />
          </button>
        )}
      </div>
      <div className="agent-layout">
        <div className="provider-choice" aria-label="Подключения">
          {!data && (
            <LoadState
              message="Загружаю подключения…"
              error={error}
              retry={() => {
                setError("");
                void load().catch((e) => setError(e.message));
              }}
            />
          )}
          {data &&
            [false, true].map((cli) => (
              <div
                className="agent-list"
                key={String(cli)}
                role="group"
                aria-label={
                  cli ? "Подключение через CLI" : "Подключение по API-ключу"
                }
              >
                <h3>{cli ? "Локальный вход" : "По API-ключу"}</h3>
                {cli && !data.local && <p>Только в настольном Титане</p>}
                {data?.providers
                  .filter((p) => !!p.cli === cli)
                  .map((p) => (
                    <button
                      key={p.id}
                      disabled={!!busy}
                      className={p.id === selected ? "chosen" : ""}
                      aria-pressed={p.id === selected}
                      onClick={() => {
                        setSelected(p.id);
                        setChecked(false);
                        setError("");
                        setSaved(false);
                      }}
                    >
                      {cli ? <Plug size={17} /> : <KeyRound size={17} />}
                      {p.label}
                      {p.id === data.active ? (
                        <small>
                          <Check size={13} /> Выбран
                        </small>
                      ) : p.configured ? (
                        <small>Сохранён</small>
                      ) : null}
                    </button>
                  ))}
              </div>
            ))}
        </div>
        <div>
          {current && data && (
            <form
              className="panel stack provider-form"
              aria-label={"Настройки " + current.label}
              key={selected + String(current.configured) + String(data.active)}
              onSubmit={(e) => {
                e.preventDefault();
                const values = new FormData(e.currentTarget);
                const key = values.get("key");
                if (current.cli)
                  void change({
                    login: !probe?.authorized,
                    model: values.get("model"),
                  });
                else {
                  void change({
                    key: key || undefined,
                    model: values.get("model"),
                  });
                  e.currentTarget.querySelector<HTMLInputElement>(
                    "[name=key]",
                  )!.value = "";
                }
              }}
            >
              <div>
                <div className="eyebrow">
                  {current.cli ? "ПОДПИСКА" : "API"}
                </div>
                <h2>{current.label}</h2>
                <div className="capability-list">
                  <span>
                    <Film size={14} aria-hidden="true" />
                    {current.vision === false
                      ? "Текст и параметры аудио"
                      : "Текст и кадры"}
                  </span>
                  <span>
                    {current.cli
                      ? "Доступ зависит от подписки"
                      : "Оплата по тарифу API"}
                  </span>
                </div>
              </div>
              {current.cli ? (
                data.local ? (
                  <>
                    <p role="status">
                      {probe
                        ? (probe.error ??
                          current.label +
                            " " +
                            probe.version +
                            " · " +
                            (probe.authorized
                              ? "Вход подтверждён"
                              : "Нужен вход"))
                        : "Проверяем CLI…"}
                    </p>
                    <p>
                      Войди через{" "}
                      {current.id === "codex" ? "ChatGPT" : "Claude"} в
                      системном браузере. У каждого аккаунта Титана свой
                      профиль. Доступ и лимиты зависят от тарифа.
                    </p>
                    {current.id === data.active && probe?.authorized && (
                      <p>
                        Проверка ответа отправляет короткий тест без проекта и
                        переписки. Он расходует лимит подписки.
                      </p>
                    )}
                  </>
                ) : (
                  <p>
                    Вход по подписке доступен в настольном Титане. В веб-версии
                    выбери подключение по API.
                  </p>
                )
              ) : (
                <>
                  <label>
                    API-ключ
                    <input
                      type="password"
                      name="key"
                      autoComplete="off"
                      minLength={8}
                      maxLength={4096}
                      required={!current.configured}
                      placeholder={
                        current.configured
                          ? "Сохранён · введи новый для замены"
                          : "Вставь ключ провайдера"
                      }
                    />
                  </label>
                  <div className="provider-private">
                    <LockKeyhole size={16} aria-hidden="true" />
                    <p>
                      Ключ хранится зашифрованным. Подключение сохранится сразу,
                      а ключ и доступ к модели проверятся в первом запросе.
                    </p>
                  </div>
                </>
              )}
              {(!current.cli || data.local) && (
                <ModelPicker
                  key={current.id + current.model}
                  provider={current}
                />
              )}
              {(!current.cli || data.local) && (
                <div className="actions">
                  <button
                    className="primary"
                    disabled={!!busy || (!!current.cli && !probe?.version)}
                  >
                    {busy
                      ? "Подожди…"
                      : current.cli
                        ? probe?.authorized
                          ? "Проверить и выбрать"
                          : "Войти через " +
                            (current.id === "codex" ? "ChatGPT" : "Claude")
                        : "Сохранить и выбрать"}
                  </button>
                  {current.cli &&
                    current.id === data.active &&
                    probe?.authorized && (
                      <button
                        type="button"
                        className="secondary"
                        disabled={!!busy}
                        onClick={check}
                      >
                        Проверить ответ
                      </button>
                    )}
                  {current.cli && !probe?.authorized && (
                    <button
                      type="button"
                      className="secondary"
                      disabled={!!busy}
                      onClick={() => change({})}
                    >
                      Проверить вход
                    </button>
                  )}
                  {current.configured && (
                    <button
                      type="button"
                      className="secondary"
                      disabled={!!busy}
                      onClick={() => {
                        if (
                          confirm(
                            "Отключить сохранённое подключение «" +
                              current.label +
                              "»? Проекты и медиа останутся.",
                          )
                        )
                          void change();
                      }}
                    >
                      Отключить
                    </button>
                  )}
                </div>
              )}
              {current.id === data.active &&
                (!current.cli || probe?.authorized) && (
                  <div className="green" role="status">
                    {checked
                      ? "Агент ответил корректно"
                      : saved
                        ? "Настройки сохранены"
                        : "Выбран для AI-студии"}
                  </div>
                )}
            </form>
          )}
          {error && data && (
            <p role="alert" className="studio-error account-error">
              {error}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
