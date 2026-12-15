import {
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useDelayRender } from "remotion";
import { videoFontsReady, videoFontsSettled } from "./fonts";

type FitTextProps = {
  children: ReactNode;
  text: string;
  width: number;
  height: number;
  size: number;
  style?: CSSProperties;
};

// Fit the actual shaped text, not a character count (a line of Ш is much
// wider than a line of i). The in-flow child's dimensions ignore entrance
// transforms. No frame listener: only remeasure on content, font or box change.
export function FitText({
  children,
  text,
  width,
  height,
  size,
  style,
}: FitTextProps) {
  const ref = useRef<HTMLDivElement>(null);
  const { delayRender, continueRender } = useDelayRender();
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || !text.trim()) return;
    const fit = () => {
      // Measure every complete word in the same font/kerning as the title.
      // A single URL or other unbreakable token can still wrap at small sizes.
      const probe = document.createElement("div");
      Object.assign(probe.style, {
        position: "absolute",
        top: "0",
        left: "0",
        visibility: "hidden",
        pointerEvents: "none",
        whiteSpace: "pre",
        width: "max-content",
      });
      probe.setAttribute("aria-hidden", "true");
      probe.textContent = text.trim().split(/\s+/).join("\n");
      node.append(probe);
      let high = Math.floor(size);
      let low = 1;
      node.style.fontSize = high + "px";
      const widest = probe.offsetWidth;
      high = Math.min(
        high,
        Math.max(24, Math.floor((high * (width - 2)) / Math.max(1, widest))),
      );
      // Measure the final string too, even when a typewriter is halfway through it.
      Object.assign(probe.style, {
        whiteSpace: getComputedStyle(node).whiteSpace,
        width: width + "px",
        textWrap: "balance",
      });
      probe.textContent = text;
      const paddedHeight =
        height +
        parseFloat(getComputedStyle(node).paddingTop) +
        parseFloat(getComputedStyle(node).paddingBottom);
      const fits = () =>
        node.offsetHeight <= paddedHeight && probe.offsetHeight <= height;
      node.style.fontSize = high + "px";
      if (!fits()) {
        while (low < high) {
          const mid = Math.ceil((low + high) / 2);
          node.style.fontSize = mid + "px";
          if (fits()) low = mid;
          else high = mid - 1;
        }
        node.style.fontSize = low + "px";
      }
      probe.remove();
    };
    fit();
    if (videoFontsSettled()) return;
    const handle = delayRender("Измерение шрифта");
    let active = true;
    const finish = () => {
      if (!active) return;
      active = false;
      fit();
      continueRender(handle);
    };
    videoFontsReady().then(finish, finish);
    return () => {
      if (active) continueRender(handle);
      active = false;
    };
  }, [
    text,
    width,
    height,
    size,
    style?.fontFamily,
    style?.fontWeight,
    style?.lineHeight,
    style?.letterSpacing,
    style?.textTransform,
    delayRender,
    continueRender,
  ]);
  return (
    <div
      ref={ref}
      dir="auto"
      style={{
        width,
        fontSize: size,
        overflowWrap: "anywhere",
        whiteSpace: "pre-wrap",
        textWrap: "balance",
        ...style,
      }}
    >
      {children}
    </div>
  );
}
