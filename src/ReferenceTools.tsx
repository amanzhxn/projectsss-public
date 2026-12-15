import { useRef, type ReactNode } from "react";
import {
  ArrowRight,
  Clapperboard,
  Film,
  LockKeyhole,
  Upload,
} from "lucide-react";
import { FPS, type Asset } from "./video/model";
import "./reference.css";

export const MAX_REFERENCE_VIDEOS = 4;
export const MAX_CHAT_ATTACHMENTS = 6;

export type TechniqueReferences = {
  mode: "techniques";
  framesShared: number;
  warnings?: string[];
  items: Array<{
    number: number;
    duration: number;
    analyzedSeconds: number;
    width: number;
    height: number;
    status?: "measured" | "unavailable";
    cutSeconds: number[];
    medianShotSeconds: number | null;
    cutsMeasured?: boolean;
    zoomCandidates?: { at: number; direction: "push" | "pull" }[];
    motionPeaks: number[];
    flashSeconds: number[];
    audio: {
      status: "measured" | "absent" | "unavailable";
      accentSeconds: number[];
    };
    warnings?: string[];
  }>;
};

export type ReferenceCheck = {
  axis: string;
  status: "match" | "different" | "unverified";
  detail: string;
};

export type AppliedRecipe = {
  family?: string;
  reference?: number | null;
  operations: Array<{
    scene: number;
    kind:
      | "camera"
      | "overlay"
      | "text"
      | "transition"
      | "panel"
      | "palette"
      | "progress";
    effect: string;
    startFrame?: number;
    endFrame?: number;
  }>;
  warnings?: string[];
  rubric?: ReferenceCheck[];
};

export function ReferenceTools({
  blocked,
  count,
  remaining,
  videos,
  vision,
  consentAvailable,
  consent,
  onConsent,
  onFiles,
  onPick,
  problem,
}: {
  blocked: boolean;
  count: number;
  remaining: number;
  videos: Asset[];
  vision: boolean;
  consentAvailable: boolean;
  consent: boolean;
  onConsent: (value: boolean) => void;
  onFiles: (files: File[]) => void;
  onPick: (id: string) => void;
  problem: string;
}) {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <section
      className="reference-controls"
      id="reference-controls"
      aria-label="Монтаж по примеру"
    >
      <header>
        <span>
          <Clapperboard size={17} aria-hidden="true" />
          <strong>Монтаж по примеру</strong>
        </span>
        <small>
          Примеры: {count} / {MAX_REFERENCE_VIDEOS}
        </small>
      </header>
      <p>
        Возьму ритм и приёмы, не кадры и звук примеров. Твои исходники можно
        приложить отдельно.
      </p>
      <div className="reference-import">
        <input
          type="file"
          ref={picker}
          accept=".mp4,.mov,.webm"
          aria-label="Файлы видеореференсов"
          disabled={blocked || remaining <= 0}
          hidden
          multiple
          onChange={(event) => {
            onFiles(Array.from(event.target.files ?? []));
            event.target.value = "";
          }}
        />
        <button
          className="secondary"
          type="button"
          disabled={blocked || remaining <= 0}
          onClick={() => picker.current?.click()}
        >
          <Upload size={14} aria-hidden="true" /> Добавить пример
        </button>
        <select
          aria-label="Пример из медиатеки"
          disabled={blocked || remaining <= 0 || !videos.length}
          value=""
          onChange={(e) => {
            if (e.target.value) onPick(e.target.value);
          }}
        >
          <option value="">Из медиатеки</option>
          {videos.map((video) => (
            <option key={video.id} value={video.id}>
              {video.name}
            </option>
          ))}
        </select>
      </div>
      <p className="reference-privacy">
        <LockKeyhole size={14} aria-hidden="true" />
        <span>
          Локальный анализ: до 90 с на видео.
          {!vision
            ? " Модель получит только замеры."
            : " Кадры примеров не отправляются без разрешения."}
        </span>
      </p>
      {consentAvailable && (
        <details className="reference-sharing">
          <summary>
            {consent
              ? "Кадры примеров: разрешено на этот запрос"
              : "Разрешить кадры примеров для AI"}
          </summary>
          <label className="reference-consent">
            <input
              type="checkbox"
              checked={consent}
              disabled={blocked}
              onChange={(e) => onConsent(e.target.checked)}
            />
            <span>
              Отправить провайдеру выборочные кадры из примеров. Только в этом
              запросе.
            </span>
          </label>
        </details>
      )}
      {problem && (
        <p id="reference-requirement" className="reference-requirement">
          <ArrowRight size={14} aria-hidden="true" />
          {problem}
        </p>
      )}
    </section>
  );
}

const ruSeconds = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
function readout(value: number) {
  return ruSeconds.format(value) + " с";
}
function isSecond(value: number) {
  return Number.isFinite(value) && value >= 0;
}
function CueList({ label, values }: { label: string; values?: number[] }) {
  const cues = values?.filter(isSecond) ?? [];
  return (
    <div className="reference-cues">
      <dt>{label}</dt>
      <dd>
        {cues.length ? (
          <>
            {cues.slice(0, 8).map(readout).join(" · ")}
            {cues.length > 8 && " · ещё " + (cues.length - 8)}
          </>
        ) : (
          "Не обнаружено"
        )}
      </dd>
    </div>
  );
}
const kindLabels = {
  camera: "Камера",
  overlay: "Графика",
  text: "Титры",
  transition: "Переход",
  panel: "Панель",
  palette: "Цветовая схема",
  progress: "Прогресс",
};
const effects: Record<string, string> = {
  push: "Наезд",
  pull: "Отъезд",
  punch: "Резкое приближение",
  pan: "Сдвиг кадра",
  zoom: "Приближение",
  whips: "Быстрый поворот",
  shake: "Пульсация камеры",
  flash: "Световой акцент",
  progress: "Индикатор прогресса",
  chapter: "Шкала глав",
  terminal: "Окно терминала",
  browser: "Окно приложения",
  collage: "Коллаж",
  ink: "Тёмная палитра",
  paper: "Бумажная палитра",
  cream: "Кремовая палитра",
  acid: "Лаймовые акценты",
  window: "Оконная рамка",
  stack: "Стопка карточек",
  timeline: "Лента этапов",
  diagram: "Диаграмма",
  waveform: "Волна",
  drift: "Плавный сдвиг",
  snap: "Резкое приближение",
  callout: "Выноска",
  impact: "Короткий световой акцент",
  scene: "Шкала сцены",
  wipe: "Шторка",
  cut: "Склейка",
  fade: "Затухание",
  cards: "Карточки",
  counter: "Счётчик",
  highlight: "Подсветка",
  type: "Печать",
  typing: "Печать",
  reveal: "Проявление",
  words: "Титры по словам",
  slam: "Удар",
  pop: "Пружина",
};

const familyNames: Record<string, string> = {
  "lime-countdown": "Лаймовые акценты и карточки",
  "mint-terminal": "Терминал и лента этапов",
  "paper-diagrams": "Светлое окно и схемы",
  "cream-flow": "Бумажные главы",
};
const axisNames: Record<string, string> = {
  cadence: "Темп склеек",
  layers: "Композиция и слои",
  palette: "Цвет",
  motion: "Движение",
  typography: "Титры",
  audio: "Звук",
};

function resultTime({
  startFrame,
  endFrame,
}: AppliedRecipe["operations"][number]) {
  if (startFrame === undefined || !isSecond(startFrame)) return null;
  const start = readout(startFrame / FPS);
  return endFrame !== undefined && isSecond(endFrame)
    ? start + " → " + readout(endFrame / FPS) + " в сцене"
    : start + " от начала сцены";
}

export function ReferenceResult({
  analysis,
  recipe,
}: {
  analysis: TechniqueReferences;
  recipe?: AppliedRecipe | null;
}) {
  const operations = recipe?.operations ?? [];
  const shareNote =
    analysis.framesShared > 0
      ? "Выборочные кадры примеров отправлены провайдеру с разрешения."
      : analysis.framesShared === 0
        ? "Кадры примеров провайдеру не отправлялись."
        : "Нет данных о передаче кадров.";
  let conclusion: ReactNode =
    "В этот монтаж перенесённых приёмов не добавлено. Можно уточнить приём или выбрать более короткий пример.";
  if (operations.length > 0) {
    conclusion = (
      <ul className="reference-operations">
        {operations.map((operation, i) => {
          const time = resultTime(operation);
          return (
            <li key={i}>
              <strong>
                {Object.hasOwn(effects, operation.effect)
                  ? effects[operation.effect]
                  : operation.effect}
              </strong>
              <span>
                Сцена {operation.scene} · {kindLabels[operation.kind]}
                {time && " · " + time}
              </span>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <details className="reference-result">
      <summary>
        <span>
          <Film size={16} aria-hidden="true" /> Референсы и приёмы
        </span>
        <small>
          Видео: {analysis.items.length} · Приёмы: {operations.length}
        </small>
      </summary>
      <p>{shareNote} Замеры дают ориентиры, а не точную копию.</p>
      <div className="reference-measurements">
        <h4>Что найдено в примерах</h4>
        {analysis.items.map((item, index) => (
          <details
            key={item.number + ":" + index}
            className="reference-measurement"
          >
            <summary>
              <span>Пример №{item.number}</span>
              {item.status !== "unavailable" && item.analyzedSeconds > 0 && (
                <small>
                  {item.analyzedSeconds < item.duration - 0.05
                    ? "первые " +
                      readout(item.analyzedSeconds) +
                      " из " +
                      readout(item.duration)
                    : readout(item.analyzedSeconds)}
                  {item.width > 0 &&
                    item.height > 0 &&
                    " · " + item.width + " × " + item.height}
                </small>
              )}
            </summary>
            {item.status === "unavailable" || !(item.analyzedSeconds > 0) ? (
              <p>Не удалось получить замеры этого примера.</p>
            ) : (
              <dl>
                {item.cutsMeasured === false ? (
                  <div className="reference-cues">
                    <dt>Кандидаты склеек</dt>
                    <dd>Замеры недоступны</dd>
                  </div>
                ) : (
                  <CueList label="Кандидаты склеек" values={item.cutSeconds} />
                )}
                {item.medianShotSeconds != null &&
                  isSecond(item.medianShotSeconds) && (
                    <div className="reference-cues">
                      <dt>Медианная длина плана</dt>
                      <dd>{readout(item.medianShotSeconds)}</dd>
                    </div>
                  )}
                <CueList label="Пики движения" values={item.motionPeaks} />
                {item.zoomCandidates && item.zoomCandidates.length > 0 && (
                  <CueList
                    label="Признаки приближения или отъезда"
                    values={item.zoomCandidates.map(
                      (candidate) => candidate.at,
                    )}
                  />
                )}
                <CueList label="Вспышки яркости" values={item.flashSeconds} />
                {item.audio?.status === "measured" ? (
                  <CueList
                    label="Звуковые акценты"
                    values={item.audio.accentSeconds}
                  />
                ) : (
                  <div className="reference-cues">
                    <dt>Звуковые акценты</dt>
                    <dd>
                      {item.audio?.status === "absent"
                        ? "Нет аудиодорожки"
                        : "Замеры недоступны"}
                    </dd>
                  </div>
                )}
              </dl>
            )}
            {item.warnings?.map((warning, i) => (
              <p key={i} className="shot-error">
                {warning}
              </p>
            ))}
          </details>
        ))}
        {analysis.warnings?.map((warning, i) => (
          <p key={i} className="shot-error">
            {warning}
          </p>
        ))}
      </div>
      <section className="reference-applied">
        <h4>Приёмы в предложенном монтаже</h4>
        {recipe?.family && Object.hasOwn(familyNames, recipe.family) && (
          <p>
            {familyNames[recipe.family]}
            {recipe.reference ? " · ориентир №" + recipe.reference : ""}
          </p>
        )}
        {operations.length ? conclusion : <p>{conclusion}</p>}
        {recipe?.rubric && <ReferenceRubric checks={recipe.rubric} />}
        {recipe?.warnings?.map((warning, i) => (
          <p key={i} className="shot-error">
            {warning}
          </p>
        ))}
      </section>
    </details>
  );
}

export function ReferenceRubric({ checks }: { checks: ReferenceCheck[] }) {
  return checks.length > 0 ? (
    <details className="reference-rubric">
      <summary>Что удалось сверить с референсами</summary>
      <ul>
        {checks.map((item, i) => (
          <li key={i}>
            <strong>
              {Object.hasOwn(axisNames, item.axis)
                ? axisNames[item.axis]
                : item.axis}
            </strong>{" "}
            ·{" "}
            {
              {
                match: "Согласуется",
                different: "Есть отличие",
                unverified: "Не проверено",
              }[item.status]
            }
            <p>{item.detail}</p>
          </li>
        ))}
      </ul>
    </details>
  ) : null;
}
