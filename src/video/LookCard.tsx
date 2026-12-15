import type { CSSProperties } from "react";
import presets from "./presets.json";
import { framePlan, type Look } from "./look";

const layouts = {
  bleed: "На весь кадр",
  split: "Разворот",
  gallery: "Галерея",
  type: "Типографика",
};
const movement = {
  still: "Статика",
  dolly: "Наезд",
  pull: "Отъезд",
  punch: "Импульс",
  slice: "Диагональ",
  slide: "Сдвиг",
  scan: "Сканирование",
  iris: "Раскрытие рамки",
  orbit: "Орбита",
  lift: "Подъём",
};

export function LookCard({
  id,
  width,
  height,
}: {
  id: Look;
  width: number;
  height: number;
}) {
  const { canvas, accent, ink, camera, layout, direction } = presets[id];
  const { media, label, align, gravity } = framePlan(
    id,
    width,
    height,
    true,
    true,
    false,
    0,
  );
  const lineWidth = label.width * 0.66;
  const lineHeight = Math.min(width, height) * 0.045;
  const x =
    align === "right"
      ? label.left + label.width - lineWidth
      : align === "center"
        ? label.left + (label.width - lineWidth) / 2
        : label.left;
  const y =
    gravity === "flex-end"
      ? label.top + label.height - lineHeight * 2.5
      : gravity === "flex-start"
        ? label.top
        : label.top + label.height * 0.5 - lineHeight;
  return (
    <figure
      className="look-card"
      style={{ "--look-accent": accent } as CSSProperties}
    >
      <svg
        role="presentation"
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="xMidYMid meet"
      >
        <rect width={width} height={height} fill={canvas} />
        <rect
          {...{
            x: media.left,
            y: media.top,
            width: media.width,
            height: media.height,
          }}
          fill={ink}
          opacity=".18"
        />
        <rect x={x} y={y} width={lineWidth} height={lineHeight} fill={ink} />
        <rect
          x={x}
          y={y + lineHeight * 1.5}
          width={lineWidth * 0.62}
          height={lineHeight}
          fill={accent}
        />
      </svg>
      <figcaption>
        <strong>{layouts[layout as keyof typeof layouts]}</strong>
        <span>{movement[camera as keyof typeof movement]}</span>
        <p>{direction}</p>
      </figcaption>
    </figure>
  );
}
