import presets from "../src/video/presets.json" with { type: "json" };

// Recipes store a director's choice per beat, not a flattened video. The
// resulting native scenes can be remixed with any local asset or rewritten by
// the agent. Do not pin media URLs or copy styling into renderer conditionals.
function beat(style, text, image = null, seconds, motion) {
  const preset = presets[style];
  return {
    style,
    text,
    image,
    color: preset.canvas,
    duration: seconds ?? preset.seconds,
    ...(motion ? { motion } : {}),
  };
}

export const templates = [
  {
    id: "orbit",
    name: "За пределами",
    category: "Кино",
    description: "Космический масштаб. Крупная типографика и кадры NASA.",
    cover: "/media/orbit.jpg",
    style: "photo",
    label: "BEYOND\nTHE ORDINARY",
    accent: "#d5f28a",
    scenes: [
      beat("cinematic", "ЗА ПРЕДЕЛАМИ", "/media/orbit.jpg", 2.8),
      beat("film", "ПРИВЫЧНОГО", "/media/moon.jpg", 2.1),
      beat("cinematic", "ТВОЯ НОВАЯ ИСТОРИЯ", "/media/orbit.jpg", 4.1),
    ],
  },
  {
    id: "type",
    name: "Говори громче",
    category: "Типографика",
    description:
      "Слова в главной роли. Контраст, ритм и никаких лишних деталей.",
    cover: null,
    style: "type",
    label: "MAKE\nSOME\nNOISE.",
    accent: "#d5f28a",
    scenes: [
      beat("kinetic", "ЕСТЬ ИДЕЯ?", null, 2.4),
      beat("social", "СКАЖИ ГРОМЧЕ.", null, 3.1),
      beat("kinetic", "ТЕБЯ УСЛЫШАТ.", null, 3.5),
    ],
  },
  {
    id: "moon",
    name: "Лунная хроника",
    category: "Истории",
    description: "Три сцены для маленькой документальной истории.",
    cover: "/media/moon.jpg",
    style: "photo",
    label: "A SMALL\nSTEP.",
    accent: "#eee7db",
    scenes: [
      beat("documentary", "ОДИН МАЛЕНЬКИЙ ШАГ", "/media/moon.jpg", 3.1),
      beat("editorial", "БОЛЬШОЕ НАЧАЛО", "/media/orbit.jpg", 2.4),
      beat("storytelling", "ПРОДОЛЖЕНИЕ ЗА ТОБОЙ", "/media/moon.jpg", 3.5),
    ],
  },
  {
    id: "signal",
    name: "Новый сигнал",
    category: "Технологии",
    description: "Лаконичная подача для запуска продукта или новой идеи.",
    cover: null,
    style: "signal",
    label: "THE NEXT\nTHING\nIS HERE.",
    accent: "#b7a2ed",
    scenes: [
      beat("futuristic", "НОВЫЙ СИГНАЛ", null, 2.1),
      beat("motion", "МЕНЬШЕ ШУМА", null, 3.7),
      beat("precision", "БОЛЬШЕ СМЫСЛА", null, 3.2),
    ],
  },
  {
    id: "titan",
    name: "Другая планета",
    category: "Кино",
    description: "Тёплая палитра Титана и история об исследовании.",
    cover: "/media/titan.jpg",
    style: "photo",
    label: "STAY\nCURIOUS.",
    accent: "#e5b78a",
    scenes: [
      beat("luxury", "НЕ ПЕРЕСТАВАЙ ИСКАТЬ", "/media/titan.jpg", 3.3),
      beat("cinematic", "НОВЫЕ МИРЫ РЯДОМ", "/media/titan.jpg", 2.6),
      beat("film", "НАЧНИ С СЕБЯ", "/media/titan.jpg", 3.1),
    ],
  },
  {
    id: "minimal",
    name: "Тихая сила",
    category: "Минимализм",
    description: "Спокойный темп и чистая композиция для важных мыслей.",
    cover: null,
    style: "minimal",
    label: "less,\nbut better.",
    accent: "#dedbd3",
    scenes: [
      beat("minimalist", "меньше,", null, 2.4),
      beat("precision", "но лучше.", null, 3.1),
      beat("minimalist", "оставь главное.", null, 3.5),
    ],
  },
  {
    id: "object-study",
    name: "В центре внимания",
    category: "Продукт",
    description:
      "Реклама с демонстрацией предмета. Поставьте фото товара или видео его работы в нужную сцену.",
    cover: null,
    style: "minimal",
    label: "FORM\nFOLLOWS\nUSE.",
    accent: "#cee9dd",
    scenes: [
      beat("commercial", "Сначала — задача", null, 2),
      beat("showcase", "Один предмет", null, 2.7),
      beat("precision", "Деталь меняет всё", null, 2.9),
      beat("commercial", "Посмотри в деле", null, 2.2, "rise"),
    ],
  },
  {
    id: "jump-cut",
    name: "Поймать момент",
    category: "Короткие видео",
    description:
      "Reels и TikTok: быстрый заход, короткий ответ и пауза. Замените кадры собственными клипами.",
    cover: "/media/moon.jpg",
    style: "photo",
    label: "CUT\nTO THE\nBEAT.",
    accent: "#ffd052",
    scenes: [
      beat("tiktok", "А если посмотреть ближе?", "/media/orbit.jpg", 2.1),
      beat("reels", "Ещё ближе", "/media/moon.jpg", 1.4),
      beat("ugc", "Так я увидел Луну", "/media/moon.jpg", 2.8),
      beat("social", "А что видишь ты?", null, 2.4, "words"),
    ],
  },
  {
    id: "workshop",
    name: "Мастерская",
    category: "Обучение",
    description:
      "Объяснение в три шага. Покажите исходник, нужное действие и результат без обрезки экрана.",
    cover: null,
    style: "signal",
    label: "STEP\nBY STEP",
    accent: "#cddfbe",
    scenes: [
      beat("educational", "Выбери одну мысль", null, 2.9),
      beat(
        "educational",
        "Подбери к ней кадр",
        "/media/titan.jpg",
        3.5,
        "reveal",
      ),
      beat("educational", "Проверь, читается ли титр", null, 3.6, "rise"),
    ],
  },
  {
    id: "field-notes",
    name: "Полевые заметки",
    category: "Истории",
    description:
      "Дневник: личное вступление, архивный фрагмент в стиле VHS, деталь и вывод.",
    cover: "/media/titan.jpg",
    style: "photo",
    label: "FIELD\nNOTES",
    accent: "#eed4ad",
    scenes: [
      beat("ugc", "Эту ночь я запомню", "/media/moon.jpg", 2.9),
      beat("vhs", "Старые записи", "/media/orbit.jpg", 2.7),
      beat("storytelling", "Мы ждали рассвета", "/media/titan.jpg", 3.2),
      beat("film", "И дождались", "/media/orbit.jpg", 3.8),
    ],
  },
  {
    id: "brief",
    name: "Коротко о главном",
    category: "Презентации",
    description:
      "Деловой ролик. Контекст, факты и следующий шаг. Схемы можно заменить своими кадрами.",
    cover: null,
    style: "minimal",
    label: "THE\nBRIEF.",
    accent: "#bddddd",
    scenes: [
      beat("corporate", "Зачем мы собрались?", null, 3),
      beat("documentary", "Вот с чего всё началось", "/media/moon.jpg", 3.6),
      beat("corporate", "Что будем делать дальше?", null, 3.4, "words"),
    ],
  },
  {
    id: "paper-title",
    name: "Белый лист",
    category: "Минимализм",
    description:
      "Три титра на тёплой бумаге: раскрытие, пауза и мягкое появление финальной строки. Сделайте из них вступление или короткий манифест.",
    cover: null,
    style: "minimal",
    label: "Белый\nлист",
    accent: "#f4f1eb",
    format: "9:16",
    scenes: [
      beat("minimalist", "Форма\nи тишина.", null, 2.4, "reveal"),
      beat("minimalist", "Не больше,\nчем нужно.", null, 2.1, "still"),
      beat("minimalist", "Оставь воздух.", null, 2.7, "rise"),
    ],
  },
  {
    id: "object-light",
    name: "Предмет и свет",
    category: "Продукт",
    description:
      "Витрина 4:5: силуэт, деталь и подпись. В первых двух сценах замените демонстрационную геометрию фото или видео своего предмета.",
    cover: null,
    style: "minimal",
    label: "Форма\nи свет",
    accent: "#dce9e2",
    format: "4:5",
    scenes: [
      beat("precision", "Чистая форма", null, 2.6, "focus"),
      beat("showcase", "В свете видна деталь", null, 3, "rise"),
      beat("minimalist", "Имя продукта", null, 2.3, "still"),
    ],
  },
  {
    id: "quiet-edit",
    name: "Тихое наблюдение",
    category: "Истории",
    description:
      "Фотоэссе без спешки. Общий план, крупная деталь и пустое поле для заключительной мысли. В примере используются кадры из библиотеки «Титана».",
    cover: "/media/orbit.jpg",
    style: "photo",
    label: "Тихий\nкосмос",
    accent: "#eee7db",
    format: "9:16",
    scenes: [
      beat("documentary", "Луна издалека", "/media/orbit.jpg", 3.1, "still"),
      {
        ...beat(
          "editorial",
          "Вблизи виден рельеф",
          "/media/moon.jpg",
          3.5,
          "rise",
        ),
        transition: "cut",
      },
      beat("minimalist", "Масштаб меняет взгляд.", null, 3.2, "still"),
    ],
  },
];
