// The avatar circles (v2.1, brief 2 element 4): one markup for every place that shows people as overlapping circles,
// the home hero, the hub pages (src/astro/components/AvatarStack.astro) and the server's event pages ("Hosted by").
// Plain ES module with one import, the one escape (./esc.js), so the server (Node) and Astro render the same HTML.
// Styles: src/styles/avatars.css. Behaviour: src/astro/scripts/avatars.js (Escape closes a tooltip, a tap on a
// button circle shows its name). Both are inlined by the page that shows a stack.
//
// Server-side renderer (workstream W2, the event pages' "Hosted by"): avatarStack() below is a pure function with zero
// dependencies (its one import is the one escape, ./esc.js, which server/ already imports the same way). Every name,
// role, URL and caption it is given is escaped, so Luma host names can be passed as they come.
//   import { readFileSync } from 'node:fs';
//   import { avatarStack, AVATAR_CSS_FILE, AVATAR_JS_FILE } from '../src/static/avatars.js';
//   const css = readFileSync(new URL(`../${AVATAR_CSS_FILE}`, import.meta.url), 'utf8'); // once, at start-up
//   const js = readFileSync(new URL(`../${AVATAR_JS_FILE}`, import.meta.url), 'utf8');
//   const html = avatarStack({
//     label: 'Hosted by',                                  // the list's accessible name (required)
//     size: 'sm',                                          // 'sm' 36px, 'md' 44px (default), 'lg' 48px
//     people: [{ name: 'Prem Tawar', role: 'Host' }],      // + href (a real destination only), photo, drawing, initials
//     caption: [['Hosted by '], ['Prem Tawar', true]],     // text segments, [text, bold]; or a string; or omit
//   });                                                    // '' when people is empty: hide the block then
//   Put `<style>${css}</style>` and `<script>${js}</script>` once in the page (server/csp.js hashes inline blocks;
//   there is no /avatars.css file to link). A person's photo is { jpg, webp?, avif? } (root-absolute URLs, e.g. a
//   crop in /assets/_r/); without one, pass drawing: drawingUrl(name) when AVATAR_DRAWINGS_DIR has
//   `${avatarSlug(name)}.svg` (an illustrated face on an accent colour); with neither the circle shows the initials
//   on a brand colour. Colours are picked from the name, so the same person looks the same everywhere. Set --av-ring on .av to the surface colour behind a dark stack.
//
// Rules (docs/design/V2.1_BRIEF.md, brief 2 element 4, and the owner's v2.1 decision): a real photo where the site has
// one; otherwise the committed illustrated face (Notionists, CC0, never fetched at runtime); never a stock photo; a circle
// is a link only when it has a real destination (href), otherwise a button with an aria-label; the "+" circle shows
// only a number from src/data/facts.json, never a made-up count.
import { esc } from './esc.js';

export const AVATAR_CSS_FILE = 'src/styles/avatars.css';
export const AVATAR_JS_FILE = 'src/astro/scripts/avatars.js';
export const AVATAR_SIZES = ['sm', 'md', 'lg'];
const TONES = 5; // .av-t1 to .av-t5 in avatars.css: crimson, then the four level colours
const ACCENTS = 4; // .av-a1 to .av-a4: the accent tokens sand, pink, aqua, orchid, behind an illustrated face
/** Where the illustrated faces live (Notionists, CC0; src/static/assets/avatars/README.md) and their public folder. */
export const AVATAR_DRAWINGS_DIR = 'src/static/assets/avatars';

/** A name as a file name: lower case, every run of other characters one hyphen ("Chekuri Yukthamukhi" -> "chekuri-yukthamukhi"). */
export function avatarSlug(name) {
  return String(name ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
/** The public URL of a person's illustrated face. Check that AVATAR_DRAWINGS_DIR has the file before passing it. */
export const drawingUrl = (name) => `/assets/avatars/${avatarSlug(name)}.svg`;

/** Initials: the first letter of the first and the last word ("Chekuri Yukthamukhi" -> "CY", "Neha" -> "N"). */
export function initials(name) {
  const words = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '';
  const first = [...words[0]][0] ?? '';
  const last = words.length > 1 ? ([...words.at(-1)][0] ?? '') : '';
  return (first + last).toUpperCase();
}

function hash(name) {
  let h = 0;
  for (const ch of String(name ?? '')) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return h;
}
/** A brand tone from the name (1 to 5), the same on every page and build: the colour behind initials. */
export const tone = (name) => (hash(name) % TONES) + 1;
/** An accent token from the name (1 to 4), the same on every page and build: the colour behind an illustrated face. */
export const accent = (name) => (hash(name) % ACCENTS) + 1;

/** One face: the photo, else the illustrated face (p.drawing, a URL) on an accent colour, else the initials. */
export function face(p, t = tone(p.name), a = accent(p.name)) {
  const ph = p.photo;
  if (ph?.jpg) {
    const src = (type, url) => (url ? `<source type="${type}" srcset="${esc(url)}">` : '');
    return `<picture class="av-ph">${src('image/avif', ph.avif)}${src('image/webp', ph.webp)}<img src="${esc(ph.jpg)}" width="112" height="112" alt="" loading="lazy" decoding="async"></picture>`;
  }
  if (p.drawing) return `<span class="av-dr av-a${a}"><img src="${esc(p.drawing)}" width="112" height="112" alt="" loading="lazy" decoding="async"></span>`;
  return `<span class="av-in av-t${t}" aria-hidden="true">${esc(p.initials || initials(p.name))}</span>`;
}

function caption(c) {
  if (!c) return '';
  const parts = typeof c === 'string' ? [[c]] : c;
  return `<p class="av-cap">${parts.map(([t, b]) => (b ? `<b>${esc(t)}</b>` : esc(t))).join('')}</p>`;
}

/**
 * The stack: <div class="av av-<size>"> with a <ul> of circles, an optional "+" circle and an optional caption.
 *   people   [{ name, role?, href?, photo?, drawing?, initials? }]: photo first, then drawing, then initials
 *   label    the list's accessible name (required)
 *   more     the "+" circle's text, e.g. facts.numbers.cohort1Trained.value ("30+"); decorative (the caption says it)
 *   caption  a string, or segments [[text], [text, true (bold)]]
 *   size     'sm' | 'md' | 'lg'
 *   cls      extra classes on the wrapper
 * @typedef {{ name: string, role?: string, href?: string, initials?: string, photo?: { jpg: string, webp?: string, avif?: string }, drawing?: string }} AvatarPerson
 * @param {{ people?: AvatarPerson[], label: string, more?: string, caption?: string | [string, boolean?][], size?: 'sm' | 'md' | 'lg', cls?: string }} options
 * @returns {string} the HTML, or '' when there is nobody to show
 */
export function avatarStack({ people = [], label, more, caption: cap, size = 'md', cls = '' } = {}) {
  if (!label) throw new Error('avatarStack: give the list a label');
  if (!AVATAR_SIZES.includes(size)) throw new Error(`avatarStack: size must be one of ${AVATAR_SIZES.join(', ')}`);
  if (!people.length) return '';
  const n = people.length + (more ? 1 : 0);
  let prev = '';
  const items = people
    .map((p, i) => {
      if (!p?.name) throw new Error('avatarStack: every person needs a name');
      const said = p.role ? `${p.name}, ${p.role}` : p.name;
      const tip = `<span class="av-tip" aria-hidden="true"><b>${esc(p.name)}</b>${p.role ? ` ${esc(p.role)}` : ''}</span>`;
      // the name's colour, or the next one when the neighbour already has it, so two circles side by side never match
      let t = tone(p.name);
      let a = accent(p.name);
      if (p.photo?.jpg) prev = '';
      else if (p.drawing) {
        if (`a${a}` === prev) a = (a % ACCENTS) + 1;
        prev = `a${a}`;
      } else {
        if (`t${t}` === prev) t = (t % TONES) + 1;
        prev = `t${t}`;
      }
      const inner = `${face(p, t, a)}${tip}`;
      const circle = p.href
        ? `<a class="av-c" href="${esc(p.href)}" aria-label="${esc(said)}">${inner}</a>`
        : `<button class="av-c" type="button" aria-label="${esc(said)}">${inner}</button>`;
      return `<li class="av-i" style="--z:${n - i}">${circle}</li>`;
    })
    .join('');
  const plus = more ? `<li class="av-i av-more" style="--z:0" aria-hidden="true"><span class="av-c">${esc(more)}</span></li>` : '';
  return `<div class="av av-${size}${cls ? ` ${esc(cls)}` : ''}"><ul class="av-list" aria-label="${esc(label)}">${items}${plus}</ul>${caption(cap)}</div>`;
}
