// The kit's tag pill: the Tonal system the owner chose on 24 Nov 2026 (mockups/m14-colours, system B). Engineered, not
// picked by eye: every hue is computed from one rule in OKLCH and clamped to what an sRGB screen can show.
//
//   hue h = the brand crimson's hue (19.8) + k x 40, k = 0..8, plus a grey (chroma 0)
//   background  oklch(0.955 0.028 h)   (step 3)
//   border      oklch(0.860 0.075 h)   (step 6), 1 px inside
//   text        oklch(0.470 0.130 h)   (step 11)
//   chroma is lowered only where sRGB cannot show it; lightness and hue never move
//
// Every text and background pair is at least 5.7:1 (tested). Hex values are the fallback for browsers without oklch.
// "brand" is the crimson hue: it is never picked automatically, so crimson keeps its meaning (Declined uses it by name).
//
//   pillHtml('Technical')                     -> a known value keeps its hue everywhere (Technical is always wine)
//   pillHtml('Evals')                         -> auto hue from the text, stable
//   pillHtml('Accepted', { color: 'olive' })  -> a hue by name (green, red and purple still work as old names)
import { esc } from '../../static/esc.js';

export const PALETTE = Object.freeze({
  grey: Object.freeze({ bg: '#F0F0F0', bd: '#D1D1D1', fg: '#5B5B5B', okBg: 'oklch(0.955 0.000 0.0)', okBd: 'oklch(0.860 0.000 0.0)', okFg: 'oklch(0.470 0.000 0.0)' }),
  brand: Object.freeze({ bg: '#FFEBEA', bd: '#FFBEBD', fg: '#96353C', okBg: 'oklch(0.955 0.022 19.8)', okBd: 'oklch(0.860 0.075 19.8)', okFg: 'oklch(0.470 0.130 19.8)' }),
  orange: Object.freeze({ bg: '#FFECDE', bd: '#F6C6A0', fg: '#874900', okBg: 'oklch(0.955 0.028 59.8)', okBd: 'oklch(0.860 0.075 59.8)', okFg: 'oklch(0.470 0.111 59.8)' }),
  yellow: Object.freeze({ bg: '#F4F1DC', bd: '#DCD39A', fg: '#685B00', okBg: 'oklch(0.955 0.028 99.8)', okBd: 'oklch(0.860 0.075 99.8)', okFg: 'oklch(0.470 0.098 99.8)' }),
  olive: Object.freeze({ bg: '#E7F5E3', bd: '#B8DEAF', fg: '#2C6B1B', okBg: 'oklch(0.955 0.028 139.8)', okBd: 'oklch(0.860 0.075 139.8)', okFg: 'oklch(0.470 0.130 139.8)' }),
  teal: Object.freeze({ bg: '#DDF7F1', bd: '#9AE2D3', fg: '#006A5C', okBg: 'oklch(0.955 0.028 179.8)', okBd: 'oklch(0.860 0.075 179.8)', okFg: 'oklch(0.470 0.085 179.8)' }),
  cyan: Object.freeze({ bg: '#DDF5FD', bd: '#99DDF3', fg: '#00657C', okBg: 'oklch(0.955 0.028 219.8)', okBd: 'oklch(0.860 0.075 219.8)', okFg: 'oklch(0.470 0.086 219.8)' }),
  blue: Object.freeze({ bg: '#E8F1FF', bd: '#B7D3FF', fg: '#2B58A2', okBg: 'oklch(0.955 0.021 259.8)', okBd: 'oklch(0.860 0.069 259.8)', okFg: 'oklch(0.470 0.130 259.8)' }),
  violet: Object.freeze({ bg: '#F2EDFF', bd: '#D8C7FC', fg: '#674698', okBg: 'oklch(0.955 0.025 299.8)', okBd: 'oklch(0.860 0.075 299.8)', okFg: 'oklch(0.470 0.130 299.8)' }),
  // course hues from the website's brand.css (rule 12): never picked automatically
  wine: Object.freeze({ bg: '#FEEAED', bd: '#FEBDC7', fg: '#94344B', okBg: 'oklch(0.955 0.022 9.0)', okBd: 'oklch(0.860 0.075 9.0)', okFg: 'oklch(0.470 0.130 9.0)' }),
  deepteal: Object.freeze({ bg: '#DCF6F7', bd: '#95E0E4', fg: '#04686C', okBg: 'oklch(0.955 0.028 199.7)', okBd: 'oklch(0.860 0.075 199.7)', okFg: 'oklch(0.470 0.079 199.7)' }),
  indigo: Object.freeze({ bg: '#EDEFFF', bd: '#C6CDFF', fg: '#4D4FA2', okBg: 'oklch(0.955 0.021 278.6)', okBd: 'oklch(0.860 0.069 278.6)', okFg: 'oklch(0.470 0.130 278.6)' }),
  pink: Object.freeze({ bg: '#FEE9F6', bd: '#F3BEE1', fg: '#883872', okBg: 'oklch(0.955 0.028 339.8)', okBd: 'oklch(0.860 0.075 339.8)', okFg: 'oklch(0.470 0.130 339.8)' }),
});
export const HUES = Object.freeze(Object.keys(PALETTE));
// the old names keep working
const ALIAS = Object.freeze({ green: 'olive', red: 'brand', purple: 'violet' });
// values the owner sees across pages map to the same hue in every table (from mockups/m14-colours)
export const NAMED = Object.freeze({
  'technical': 'wine',
  'technical ai safety': 'wine',
  'governance': 'deepteal',
  'ai governance': 'deepteal',
  'technical ai governance': 'indigo',
  'student': 'cyan',
  'early career': 'teal',
  'mid career': 'olive',
  'senior': 'orange',
  'to review': 'grey',
  'second read': 'yellow',
  'accepted': 'olive',
  'waitlist': 'orange',
  'declined': 'brand',
  'evals': 'blue',
  'policy': 'violet',
  'interpretability': 'cyan',
  'alignment': 'olive',
});
const COURSE = new Set(['wine', 'deepteal', 'indigo']);
const AUTO = HUES.filter((x) => x !== 'grey' && x !== 'brand' && !COURSE.has(x));

/** The hue for a piece of text: a known value's hue, else a stable hash (FNV-1a) over the trimmed, lower-cased text. */
export function colorFor(text) {
  const t = String(text ?? '').trim().toLowerCase();
  if (NAMED[t]) return NAMED[t];
  let h = 0x811c9dc5;
  for (const c of t) {
    h ^= c.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return AUTO[h % AUTO.length];
}

/** One tag pill. color: a hue name (or an old name), or omitted for the hue from the text. */
export function pillHtml(text, { color = '' } = {}) {
  const c = ALIAS[color] || color;
  const hue = PALETTE[c] ? c : colorFor(text);
  return `<span class="pt-tag pt-c-${hue}">${esc(text)}</span>`;
}

/** WCAG contrast ratio between two #RRGGBB colours. */
export function contrast(a, b) {
  const lum = (hex) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
