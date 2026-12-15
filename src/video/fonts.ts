// Manrope lacks these eight Kazakh letters. A tiny, unicode-limited subset
// keeps both preview and export independent of the host's fallback fonts.
export const kazakhRange = "U+049A-049B,U+04A2-04A3,U+04B0-04B1,U+04D8-04D9";
export const kazakhSample = "ҚқҢңҰұӘә";
export const videoSans = "TitanKazakh, TitanManrope, sans-serif";
export const videoSerif = 'TitanKazakh, Georgia, "Times New Roman", serif';
export const videoMono = 'TitanKazakh, "Liberation Mono", monospace';

export const videoFontsReady = () =>
  Promise.all([
    document.fonts.load("800 44px TitanManrope"),
    document.fonts.load("800 44px TitanKazakh", kazakhSample),
  ]);
export const videoFontsSettled = () =>
  document.fonts.check("800 44px TitanManrope") &&
  document.fonts.check("800 44px TitanKazakh", kazakhSample);
