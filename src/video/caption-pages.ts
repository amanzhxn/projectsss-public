import { createTikTokStyleCaptions, type Caption } from "@remotion/captions";

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

// Long imported cues are divided for display only. The project and downloaded
// SRT retain the user's original start, end, text, and segmentation.
function splitLongCue(cue: Caption): Caption[] {
  const text = cue.text.trim();
  const duration = cue.endMs - cue.startMs;
  if (!text) return [];
  if (text.length <= 96 || duration < 1600) return [cue];
  const glyphs = Array.from(graphemes.segment(text), ({ segment }) => segment);
  const count = Math.min(
    Math.ceil(glyphs.length / 90),
    Math.floor(duration / 800),
  );
  if (count < 2) return [cue];
  const pages: Caption[] = [];
  let first = 0;
  for (let i = 1; i <= count; i++) {
    let last = Math.round((i * glyphs.length) / count);
    if (i < count) {
      for (let gap = 0; gap <= 16; gap++) {
        const after = last + gap,
          before = last - gap;
        if (after < glyphs.length && /\s/u.test(glyphs[after])) {
          last = after;
          break;
        }
        if (before > first && /\s/u.test(glyphs[before])) {
          last = before;
          break;
        }
      }
    }
    const startMs = pages.at(-1)?.endMs ?? cue.startMs;
    const endMs =
      i === count
        ? cue.endMs
        : cue.startMs + Math.round((i * duration) / count);
    pages.push({
      ...cue,
      text: glyphs.slice(first, last).join("").trim(),
      startMs,
      endMs,
      pageBreakAfter: true,
    });
    first = last;
  }
  return pages;
}

export function captionPages(captions: Caption[], endsInMs: number[]) {
  const lines = captions
    .flatMap(splitLongCue)
    .sort((a, b) => a.startMs - b.startMs);
  let length = 0;
  return createTikTokStyleCaptions({
    captions: lines.map((cue, i) => {
      length += cue.text.length;
      const next = lines[i + 1];
      const pageBreakAfter =
        cue.pageBreakAfter ||
        length >= 35 ||
        (!!next &&
          // pageBreakAfter belongs to this cue, not to the next cue’s start.
          (next.startMs - cue.endMs >= 320 ||
            endsInMs.some((end) => end > cue.startMs && end <= next.startMs)));
      if (pageBreakAfter) length = 0;
      return { ...cue, pageBreakAfter };
    }),
    combineTokensWithinMilliseconds: 1250,
    breakOnSilenceAfterMilliseconds: 320,
  }).pages.map((page) => ({
    ...page,
    endMs: Math.min(
      page.startMs + page.durationMs,
      page.tokens.reduce((end, t) => Math.max(end, t.toMs), page.startMs),
    ),
  }));
}

export function pageAt(pages: ReturnType<typeof captionPages>, ms: number) {
  let left = 0,
    right = pages.length;
  while (left < right) {
    const middle = (left + right) >>> 1;
    if (pages[middle].startMs <= ms) left = middle + 1;
    else right = middle;
  }
  const page = pages[left - 1];
  return page && ms < page.endMs ? page : null;
}
