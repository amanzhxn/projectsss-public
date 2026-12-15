import { useLayoutEffect } from "react";
import { useCurrentFrame, useDelayRender } from "remotion";
import { videoFontsReady } from "./fonts";

function textRects(root: Element, selector: string) {
  const boxes: DOMRect[] = [];
  for (const element of root.querySelectorAll(selector)) {
    const nodes = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let item = nodes.nextNode(); item; item = nodes.nextNode()) {
      if (!item.textContent?.trim()) continue;
      range.selectNodeContents(item);
      for (const box of range.getClientRects()) {
        if (box.width && box.height) boxes.push(box);
      }
    }
  }
  return boxes;
}

/** Only mounted for local server QA. Emit flags, never the text or asset URLs. */
export function FrameDiagnostics() {
  const frame = useCurrentFrame();
  const { delayRender, continueRender } = useDelayRender();
  useLayoutEffect(() => {
    const handle = delayRender("Проверка вёрстки кадра");
    let active = true;
    const release = () => {
      if (!active) return;
      active = false;
      continueRender(handle);
    };
    const check = () => {
      if (!active) return;
      const root = document.querySelector("[data-titan-frame]");
      if (!root) return;
      const bounds = root.getBoundingClientRect();
      const outside = (rect: DOMRect) =>
        rect.left < bounds.left - 1 ||
        rect.top < bounds.top - 1 ||
        rect.right > bounds.right + 1 ||
        rect.bottom > bounds.bottom + 1;
      const title = textRects(root, "[data-titan-title]");
      const captions = textRects(root, "[data-titan-caption]");
      const minHeight = Math.min(bounds.width, bounds.height) * 0.025;
      const bubble = root
        .querySelector("[data-titan-caption]")
        ?.getBoundingClientRect();
      const collision =
        bubble &&
        title.some(
          (r) =>
            r.left < bubble.right &&
            r.right > bubble.left &&
            r.top < bubble.bottom &&
            r.bottom > bubble.top,
        );
      const fontLoaded = ["TitanManrope", "TitanKazakh"].every((family) =>
        [...document.fonts].some(
          (font) => font.family === family && font.status === "loaded",
        ),
      );
      console.info(
        "titan-layout:" +
          JSON.stringify({
            frame,
            titleOutside: title.some(outside),
            titleTiny: title.some((rect) => rect.height < minHeight),
            captionOutside:
              captions.some(outside) || !!(bubble && outside(bubble)),
            captionTiny: captions.some((rect) => rect.height < minHeight),
            collision: !!collision,
            fontMissing: !!(title.length || captions.length) && !fontLoaded,
          }),
      );
    };
    void videoFontsReady().then(check, check).finally(release);
    return release;
  }, [frame, delayRender, continueRender]);
  return null;
}
