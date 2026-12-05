// Chart colors. The first eight are the hand-picked --series-1..8 tokens; later ones are generated in OKLCH
// for both themes and chosen to sit as far as possible (in OKLab) from every color already in use.

/** The --series-1..8 values in tokens.css, light then dark. Keep both lists in step with that file. */
export const FIXED_SERIES = {
  light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
  dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263']
};

// Lightness bands keep generated colors readable on each theme's surface; chroma stays high enough to never read as Other's gray.
const LEVELS = { light: [0.56, 0.66], dark: [0.72, 0.82] };
const CHROMA = 0.14;
const HUE_STEP = 5;

const toLinear = channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
const toGamma = channel => channel <= 0.0031308 ? channel * 12.92 : 1.055 * channel ** (1 / 2.4) - 0.055;

/** @param {string} hex "#rrggbb" @returns {number[]} OKLab [L, a, b] */
function hexToOklab(hex) {
  const [r, g, b] = [1, 3, 5].map(at => toLinear(parseInt(hex.slice(at, at + 2), 16) / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);

  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  ];
}

/** An OKLCH color as "#rrggbb", lowering chroma until it fits sRGB. @returns {{hex: string, lab: number[]}} */
function oklchToHex(lightness, chroma, hue) {
  for (let c = chroma; ; c -= 0.005) {
    const a = c * Math.cos(hue * Math.PI / 180);
    const b = c * Math.sin(hue * Math.PI / 180);
    const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const rgb = [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
    ];

    if (c <= 0 || rgb.every(channel => channel >= -0.0001 && channel <= 1.0001)) {
      const hex = `#${rgb.map(channel => Math.round(Math.min(1, Math.max(0, toGamma(channel))) * 255).toString(16).padStart(2, '0')).join('')}`;

      return { hex, lab: hexToOklab(hex) };
    }
  }
}

const distance = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

/**
 * Generated colors after the fixed eight, as light/dark pairs. Each pick is the candidate whose nearest color
 * already in use (fixed or generated) is farthest away, judged in the theme where it is closest.
 * @returns {{light: string, dark: string}[]}
 */
function generate() {
  const used = { light: FIXED_SERIES.light.map(hexToOklab), dark: FIXED_SERIES.dark.map(hexToOklab) };
  const candidates = [];

  for (let hue = 0; hue < 360; hue += HUE_STEP) {
    for (const level of [0, 1]) {
      candidates.push({ light: oklchToHex(LEVELS.light[level], CHROMA, hue), dark: oklchToHex(LEVELS.dark[level], CHROMA, hue) });
    }
  }

  const picked = [];

  while (candidates.length) {
    const gaps = candidates.map(candidate => Math.min(...['light', 'dark'].map(theme => Math.min(...used[theme].map(lab => distance(lab, candidate[theme].lab))))));
    const best = gaps.indexOf(Math.max(...gaps));

    const [choice] = candidates.splice(best, 1);

    used.light.push(choice.light.lab);
    used.dark.push(choice.dark.lab);
    picked.push({ light: choice.light.hex, dark: choice.dark.hex });
  }

  return picked;
}

let generated;

/**
 * The generated colors past the fixed eight, in the order charts use them.
 * @returns {{light: string, dark: string}[]}
 */
export function generatedSeries() {
  generated ??= generate();

  return generated;
}

/**
 * The CSS color for a chart slot: the fixed tokens first, then generated pairs that follow the theme.
 * @param {number} index Zero-based slot.
 * @returns {string}
 */
export function seriesColor(index) {
  if (index < FIXED_SERIES.light.length) return `var(--series-${index + 1})`;

  const extra = generatedSeries();
  const { light, dark } = extra[(index - FIXED_SERIES.light.length) % extra.length];

  return `light-dark(${light}, ${dark})`;
}
