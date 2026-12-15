import { useId, useState } from "react";
import {
  ArrowRight,
  Layers,
  LockKeyhole,
  Palette,
  Plug,
  Sparkles,
} from "lucide-react";
import { modes, type Quality } from "./ChatContent";
import "./settings.css";

function read(owner: string, key: string) {
  try {
    return localStorage.getItem("titan:" + owner + ":" + key);
  } catch {
    return null;
  }
}

function save(owner: string, key: string, value: string): boolean {
  try {
    localStorage.setItem("titan:" + owner + ":" + key, value);
    return true;
  } catch {
    return false;
  }
}

export function useAppearance(owner: string) {
  const [ambient, setAmbient] = useState(
    () => read(owner, "ambient") !== "off",
  );
  const [reduced, setReduced] = useState(
    () => read(owner, "motion") === "reduce",
  );
  return {
    ambient,
    reduced,
    changeAmbient(value: boolean) {
      setAmbient(value);
      return save(owner, "ambient", value ? "on" : "off");
    },
    changeMotion(value: boolean) {
      setReduced(value);
      return save(owner, "motion", value ? "reduce" : "system");
    },
  };
}

export function AmbientBackdrop() {
  return (
    <div className="titan-ambient" aria-hidden="true">
      <div className="ambient-halo" />
      <div className="ambient-floor" />
    </div>
  );
}

function SettingSwitch({
  label,
  detail,
  checked,
  change,
}: {
  label: string;
  detail: string;
  checked: boolean;
  change: (checked: boolean) => void;
}) {
  const help = useId();
  return (
    <label className="setting-row setting-switch-row">
      <span className="setting-copy">
        <strong>{label}</strong>
        <small id={help}>{detail}</small>
      </span>
      <span className="switch-ui">
        <input
          type="checkbox"
          role="switch"
          checked={checked}
          aria-label={label}
          aria-describedby={help}
          onChange={(event) => change(event.target.checked)}
        />
        <span className="switch-track" aria-hidden="true">
          <i />
        </span>
      </span>
    </label>
  );
}

export function Settings({
  owner,
  appearance,
  agents,
}: {
  owner: string;
  appearance: ReturnType<typeof useAppearance>;
  agents: () => void;
}) {
  const [saveError, setSaveError] = useState(false);
  const [quality, setQuality] = useState<Quality>(() => {
    const stored = read(owner, "quality");
    return stored === "fast" || stored === "masterpiece"
      ? stored
      : "professional";
  });
  const [tools, setTools] = useState(() => read(owner, "tools") === "on");
  return (
    <section className="content settings-page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">ЛИЧНАЯ МАСТЕРСКАЯ</div>
          <h1>Настройки</h1>
          <p>Настрой вид Титана и то, с чего начинается монтаж в чате.</p>
        </div>
      </div>
      <div className="settings-grid">
        <section
          className="settings-card"
          aria-labelledby="appearance-settings"
        >
          <header>
            <span className="settings-icon">
              <Palette size={20} aria-hidden="true" />
            </span>
            <div>
              <h2 id="appearance-settings">Оформление</h2>
              <p>Графит и мягкий лаймовый свет.</p>
            </div>
            <span
              className={
                "appearance-sample" +
                (appearance.ambient ? " ambient-sample" : "")
              }
              aria-hidden="true"
            >
              <Sparkles size={18} />
            </span>
          </header>
          <SettingSwitch
            label="Фоновые эффекты"
            detail="Мягкая неоновая подсветка и движение на фоне. Не влияет на видео."
            checked={appearance.ambient}
            change={(value) => setSaveError(!appearance.changeAmbient(value))}
          />
          <SettingSwitch
            label="Меньше анимации"
            detail="Оставляет фон статичным и выключает движение интерфейса. Системное ограничение действует всегда."
            checked={appearance.reduced}
            change={(value) => setSaveError(!appearance.changeMotion(value))}
          />
          <p className="system-motion" role="status">
            Система уже ограничивает анимацию.
          </p>
        </section>
        <section className="settings-card" aria-labelledby="studio-settings">
          <header>
            <span className="settings-icon">
              <Layers size={20} aria-hidden="true" />
            </span>
            <div>
              <h2 id="studio-settings">AI-студия</h2>
              <p>Что будет выбрано при открытии чата.</p>
            </div>
          </header>
          <label className="setting-row quality-setting">
            <span className="setting-copy">
              <strong>Качество по умолчанию</strong>
              <small>{modes[quality].hint}</small>
            </span>
            <select
              aria-label="Качество по умолчанию"
              value={quality}
              onChange={(event) => {
                const value = event.target.value as Quality;
                setQuality(value);
                setSaveError(!save(owner, "quality", value));
              }}
            >
              {Object.entries(modes).map(([id, mode]) => (
                <option key={id} value={id}>
                  {mode.name}
                </option>
              ))}
            </select>
          </label>
          <SettingSwitch
            label="Открывать инструменты в чате"
            detail="Панель всё равно можно свернуть в любой момент."
            checked={tools}
            change={(value) => {
              setTools(value);
              setSaveError(!save(owner, "tools", value ? "on" : "off"));
            }}
          />
        </section>
        <section
          className="settings-card provider-settings"
          aria-labelledby="provider-settings"
        >
          <header>
            <span className="settings-icon">
              <Plug size={20} aria-hidden="true" />
            </span>
            <div>
              <h2 id="provider-settings">Подключения</h2>
              <p>Провайдер, модель и способ входа.</p>
            </div>
          </header>
          <button type="button" className="secondary" onClick={agents}>
            Настроить агентов <ArrowRight size={16} aria-hidden="true" />
          </button>
        </section>
      </div>
      {saveError ? (
        <p className="settings-note" role="status">
          Браузер не сохранил последнее изменение. Проверь настройки хранения
          данных.
        </p>
      ) : (
        <p className="settings-note">
          <LockKeyhole size={15} aria-hidden="true" /> Эти параметры сохраняются
          для твоего аккаунта на этом устройстве.
        </p>
      )}
    </section>
  );
}
