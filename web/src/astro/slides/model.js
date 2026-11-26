// AISIN Slides, the deck (approved round 3, mockups/m15-slides). Pure: no DOM, no clock, so node --test and every
// screen use the same rules.
//
//   KINDS              the 11 slide types: name, what it is for, the Tonal pill hue
//   newSlide(type)     a slide with sensible words, ready to edit
//   addSlide / moveSlide / removeSlide / duplicateSlide / setField    deck edits; each returns a new deck
//   THEMES, themeOf    five deck themes, one hue each through one OKLCH rule, checked for a projector
//   TRACKS             the course colours from the website (rule 12): Technical wine, Governance teal
//   tonal(hex)         a Tonal pill (light background, thin border, darker text) in the hue of a colour
//   normCode / codeWords   the six digit room code

export const LIMITS = Object.freeze({ title: 160, option: 80, end: 40, notes: 2000, deckTitle: 120, options: [2, 6], slides: 60, secs: [5, 120] });

// what the projector says above the question, and the one line the editor shows about why the type exists
export const KINDS = Object.freeze({
  map: { name: 'Pin on a map', why: 'Where a spread out cohort is tonight; it warms the room up', hue: 'teal' },
  poll: { name: 'Multiple choice', why: 'Which topic the room wants, at a glance', hue: 'grey' },
  scale: { name: 'Scale 1 to 10', why: 'How sure the room feels, not just yes or no', hue: 'cyan' },
  cloud: { name: 'Word cloud', why: 'One word each; similar words join, rude ones never reach the screen', hue: 'yellow' },
  qa: { name: 'Questions', why: 'One clean list: the same question asked twenty ways becomes one', hue: 'olive' },
  quiz: { name: 'Quiz', why: 'A reading check with a timer, a top 10 and every person’s own place', hue: 'orange' },
  spectrum: { name: 'Agree spectrum', why: 'AI safety questions are not yes or no: the spread starts the debate', hue: 'blue' },
  shift: { name: 'Before and after', why: 'Did tonight move anyone? Two curves show it', hue: 'pink' },
  claims: { name: 'Argument map', why: 'Hundreds of claims become the few the room backs most', hue: 'brand' },
  quiet: { name: 'Quiet hand', why: 'People who never speak can send a thought; only the facilitator sees it', hue: 'violet' },
  takeaway: { name: 'Takeaway wall', why: 'One line each at the end, saved into the class doc', hue: 'grey' },
});
export const TYPES = Object.freeze(Object.keys(KINDS));
export const CLAIM_GROUPS = Object.freeze(['Risk', 'Safeguard', 'Open']);
// types that have a right answer, a timer, two ends, options
export const HAS_OPTIONS = new Set(['poll', 'quiz']);
export const HAS_ENDS = new Set(['scale', 'spectrum', 'shift']);
// types whose answers are text (cleaned on the server in the live path)
export const TEXT_TYPES = new Set(['cloud', 'qa', 'claims', 'quiet', 'takeaway']);

const clip = (s, n) => String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').slice(0, n);

const DEFAULTS = {
  map: { title: 'Where are you joining from tonight?', which: 'india' },
  poll: { title: 'Which topic should we start with?', options: ['Misuse', 'Loss of control', 'Concentration of power'] },
  scale: { title: 'How sure are you?', lo: 'Not at all', hi: 'Completely' },
  cloud: { title: 'One word: what comes to mind?' },
  qa: { title: 'Ask anything' },
  quiz: { title: 'Reading check', options: ['First answer', 'Second answer', 'Third answer'], correct: 0, secs: 20 },
  spectrum: { title: 'Where do you stand?', left: 'Strongly disagree', right: 'Strongly agree' },
  shift: { title: 'Ask now, and again at the end', left: 'Pause now', right: 'Keep building' },
  claims: { title: 'Risk or safeguard?' },
  quiet: { title: 'A thought you have not said out loud yet' },
  takeaway: { title: 'One line you will take home tonight' },
};

/** a new slide of a type; id from the caller (decks keep their own counter) */
export function newSlide(type, id) {
  if (!KINDS[type]) throw new Error(`Unknown slide type ${type}`);
  const d = DEFAULTS[type];
  return { id: String(id), type, notes: '', ...structuredClone(d) };
}

export const nextId = (deck) => String(1 + Math.max(0, ...deck.slides.map((s) => Number(s.id) || 0)));

export function addSlide(deck, type, at = deck.slides.length) {
  if (deck.slides.length >= LIMITS.slides) return { deck, slide: null };
  const slide = newSlide(type, nextId(deck));
  const slides = deck.slides.slice();
  slides.splice(Math.max(0, Math.min(at, slides.length)), 0, slide);
  return { deck: { ...deck, slides }, slide };
}
export function moveSlide(deck, id, to) {
  const from = deck.slides.findIndex((s) => s.id === id);
  if (from < 0) return deck;
  const slides = deck.slides.slice();
  const [s] = slides.splice(from, 1);
  slides.splice(Math.max(0, Math.min(to, slides.length)), 0, s);
  return { ...deck, slides };
}
/** returns the new deck and an undo that gives the old one back */
export function removeSlide(deck, id) {
  if (deck.slides.length <= 1) return { deck, undo: null };
  const slides = deck.slides.filter((s) => s.id !== id);
  if (slides.length === deck.slides.length) return { deck, undo: null };
  return { deck: { ...deck, slides }, undo: () => deck };
}
export function duplicateSlide(deck, id) {
  const i = deck.slides.findIndex((s) => s.id === id);
  if (i < 0 || deck.slides.length >= LIMITS.slides) return { deck, slide: null };
  const slide = { ...structuredClone(deck.slides[i]), id: nextId(deck) };
  const slides = deck.slides.slice();
  slides.splice(i + 1, 0, slide);
  return { deck: { ...deck, slides }, slide };
}

/** one field of one slide, cleaned and clipped. key: title | notes | left | right | lo | hi | which | correct | secs | option:<i> | addOption | removeOption:<i> */
export function setField(deck, id, key, value) {
  const slides = deck.slides.map((s) => {
    if (s.id !== id) return s;
    const n = { ...s };
    if (key === 'title') n.title = clip(value, LIMITS.title);
    else if (key === 'notes') n.notes = clip(value, LIMITS.notes);
    else if (['left', 'right', 'lo', 'hi'].includes(key) && key in DEFAULTS[s.type]) n[key] = clip(value, LIMITS.end);
    else if (key === 'which' && s.type === 'map') n.which = value === 'world' ? 'world' : 'india';
    else if (key === 'secs' && s.type === 'quiz') n.secs = Math.max(LIMITS.secs[0], Math.min(LIMITS.secs[1], Math.round(Number(value) || 20)));
    else if (key === 'correct' && s.type === 'quiz') { const c = Number(value); if (Number.isInteger(c) && c >= 0 && c < s.options.length) n.correct = c; }
    else if (key.startsWith('option:') && HAS_OPTIONS.has(s.type)) { const i = Number(key.slice(7)); if (i >= 0 && i < s.options.length) { n.options = s.options.slice(); n.options[i] = clip(value, LIMITS.option); } }
    else if (key === 'addOption' && HAS_OPTIONS.has(s.type) && s.options.length < LIMITS.options[1]) n.options = [...s.options, `Option ${s.options.length + 1}`];
    else if (key.startsWith('removeOption:') && HAS_OPTIONS.has(s.type) && s.options.length > LIMITS.options[0]) {
      const i = Number(key.slice(13));
      n.options = s.options.filter((_, k) => k !== i);
      if (s.type === 'quiz') n.correct = s.correct === i ? 0 : s.correct > i ? s.correct - 1 : s.correct;
    }
    return n;
  });
  return { ...deck, slides };
}
export const setDeck = (deck, key, value) => {
  if (key === 'title') return { ...deck, title: clip(value, LIMITS.deckTitle) || 'Untitled deck' };
  if (key === 'theme') return THEMES.some((t) => t.id === value) ? { ...deck, theme: value } : deck;
  if (key === 'track') return TRACKS[value] || value === '' ? { ...deck, track: value } : deck;
  return deck;
};

/** what is wrong with a deck before it goes live, in plain words (empty when it is ready) */
export function problems(deck) {
  const out = [];
  deck.slides.forEach((s, i) => {
    const n = i + 1;
    if (!String(s.title || '').trim()) out.push(`Slide ${n} has no question.`);
    if (HAS_OPTIONS.has(s.type)) {
      if (s.options.some((o) => !String(o).trim())) out.push(`Slide ${n} has an empty option.`);
      if (new Set(s.options.map((o) => String(o).trim().toLowerCase())).size !== s.options.length) out.push(`Slide ${n} has the same option twice.`);
    }
  });
  return out;
}

// ---------- the room code ----------
/** six digits, typed with or without the space; anything else is null */
export function normCode(raw) {
  const d = String(raw ?? '').replace(/[\s-]/g, '');
  return /^\d{6}$/.test(d) ? d : null;
}
export const codeWords = (code) => { const c = normCode(code); return c ? `${c.slice(0, 3)} ${c.slice(3)}` : ''; };

// ---------- colour: one OKLCH rule (mockups/m15-slides r2) ----------
export function oklchToLinear(L, C, h) {
  const a = C * Math.cos((h * Math.PI) / 180), b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const c = (v) => Math.min(1, Math.max(0, v));
  return [c(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), c(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), c(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)];
}
const enc = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
const dec = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
export const toHex = (lin) => `#${lin.map((v) => Math.round(enc(v) * 255).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
export const hexToLinear = (hex) => [1, 3, 5].map((i) => dec(parseInt(String(hex).slice(i, i + 2), 16) / 255));
const lum = (lin) => 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
export const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
/** the OKLCH hue (degrees) of a hex colour */
export function hueOf(hex) {
  const [r, g, b] = hexToLinear(hex);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return Math.round(((Math.atan2(B, A) * 180) / Math.PI + 360) % 360);
}

// The course colours of the website (web brand.css: level-2a, level-2b, level-2c). Never blue or violet for a track.
export const TRACKS = Object.freeze({
  technical: Object.freeze({ name: 'Technical AI Safety', short: 'Technical', dot: '#5A1A2A' }),
  governance: Object.freeze({ name: 'AI Governance', short: 'Governance', dot: '#123B3D' }),
  taig: Object.freeze({ name: 'Technical AI Governance', short: 'TAIG', dot: '#1E2042', reserved: true }),
});
/** the Tonal rule of the kit's pills (ui/pill.js), in the hue of a colour: background, border, text */
export function tonal(hex) {
  const h = hueOf(hex);
  const fit = (L, C) => { let c = C; for (;;) { const lin = oklchToLinear(L, c, h); const back = toHex(lin); if (c <= 0.004 || inGamut(L, c, h)) return back; c -= 0.004; } };
  // dark text near the website colour itself (wine reads as wine, not crimson), a pale background and a quiet border
  return { bg: fit(0.96, 0.016), bd: fit(0.86, 0.04), fg: fit(0.36, 0.09), h };
}
function inGamut(L, C, h) {
  const a = C * Math.cos((h * Math.PI) / 180), b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].every((v) => v >= -0.0005 && v <= 1.0005);
}

// background, surface, text, muted, accent, accent fill: fixed lightness and chroma; only the hue and a chroma factor change
export const RULE = Object.freeze({
  dark: { bg: [0.2, 0.05], sf: [0.27, 0.055], tx: [0.97, 0.012], mu: [0.8, 0.035], ac: [0.84, 0.06], af: [0.36, 0.07] }, // a quiet accent: no pink or bright cyan on a dark slide
  light: { bg: [0.985, 0.008], sf: [0.945, 0.02], tx: [0.24, 0.03], mu: [0.47, 0.035], ac: [0.5, 0.15], af: [0.91, 0.045] },
});
// Technical takes the website's wine hue, Governance its teal (rule 12). Only our colours: paper, the dark stage, crimson,
// wine and teal; the lavender blue, the green and the saffron went (UI issue U30), and a deck that had one shows the stage
export const THEMES = Object.freeze([
  { id: 'paper', name: 'Paper', mode: 'light', h: 70, k: 0.55, note: 'Warm white, for a bright room' },
  { id: 'stage', name: 'Dark stage', mode: 'dark', h: hueOf('#9B1C2E'), k: 0.25, note: 'The default for a projector' }, // near ink with a breath of crimson, never magenta
  { id: 'crimson', name: 'Technical', mode: 'dark', h: hueOf(TRACKS.technical.dot), k: 1, note: 'The Technical AI Safety wine', track: 'technical' },
  { id: 'teal', name: 'Governance', mode: 'dark', h: hueOf(TRACKS.governance.dot), k: 0.9, note: 'The AI Governance teal', track: 'governance' },
  { id: 'red', name: 'Crimson', mode: 'dark', h: hueOf('#9B1C2E'), k: 1, note: 'The AI Safety India crimson' },
].map((t) => Object.freeze(t)));
export const DEFAULT_THEME = 'stage';

const CACHE = new Map();
/** the six colours of a theme as hex, its contrast numbers and whether it passes for a projector */
export function themeOf(id) {
  const t = THEMES.find((x) => x.id === id) || THEMES.find((x) => x.id === DEFAULT_THEME);
  if (CACHE.has(t.id)) return CACHE.get(t.id);
  const c = {};
  for (const [k, [L, C]] of Object.entries(RULE[t.mode])) { const lin = oklchToLinear(L, C * t.k, t.h); c[k] = { lin, hex: toHex(lin) }; }
  const checks = { text: ratio(c.tx.lin, c.bg.lin), muted: ratio(c.mu.lin, c.bg.lin), accent: ratio(c.ac.lin, c.bg.lin), onSurface: ratio(c.tx.lin, c.sf.lin) };
  const out = Object.freeze({ ...t, hex: Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v.hex])), checks, pass: checks.text >= 7 && checks.muted >= 4.5 && checks.accent >= 4.5 && checks.onSurface >= 7 });
  CACHE.set(t.id, out);
  return out;
}
/** the theme as CSS custom properties, set through the CSSOM (the page's policy refuses style attributes) */
export function applyTheme(el, id) {
  const t = themeOf(id);
  for (const [k, v] of Object.entries(t.hex)) el.style.setProperty(`--sl-${k}`, v);
  el.dataset.mode = t.mode;
  return t;
}
