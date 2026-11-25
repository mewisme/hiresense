/**
 * Shared OKLCH → sRGB conversion and WCAG contrast math used by the theme
 * contrast checker and the email theme generator. No dependencies.
 */

/** @typedef {[number, number, number]} Rgb */

/**
 * Convert OKLCH to clamped linear-light sRGB.
 * @param {number} L lightness 0..1
 * @param {number} C chroma
 * @param {number} h hue in degrees
 * @returns {Rgb}
 */
export function oklchToLinearRgb(L, C, h) {
  const a = C * Math.cos((h * Math.PI) / 180);
  const b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bl = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  return /** @type {Rgb} */ ([r, g, bl].map((x) => Math.min(1, Math.max(0, x))));
}

/** @param {number} v linear 0..1 */
function encode(v) {
  return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
}

/** @param {number} v encoded 0..1 */
function decode(v) {
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

/**
 * @param {Rgb} rgb linear-light
 * @returns {string} `#rrggbb`
 */
export function linearRgbToHex(rgb) {
  return (
    '#' +
    rgb
      .map((v) =>
        Math.round(encode(Math.min(1, Math.max(0, v))) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

/**
 * @param {string} hex `#rrggbb`
 * @returns {Rgb} linear-light
 */
export function hexToLinearRgb(hex) {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) throw new Error(`Invalid hex colour: ${hex}`);
  return /** @type {Rgb} */ ([m[1], m[2], m[3]].map((p) => decode(parseInt(p, 16) / 255)));
}

/** @param {Rgb} linear */
export function relativeLuminance(linear) {
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

/**
 * WCAG contrast ratio between two linear-light colours.
 * @param {Rgb} first
 * @param {Rgb} second
 */
export function contrastLinear(first, second) {
  const x = relativeLuminance(first);
  const y = relativeLuminance(second);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/**
 * WCAG contrast ratio between two `#rrggbb` colours.
 * @param {string} firstHex
 * @param {string} secondHex
 */
export function contrastRatio(firstHex, secondHex) {
  return contrastLinear(hexToLinearRgb(firstHex), hexToLinearRgb(secondHex));
}
