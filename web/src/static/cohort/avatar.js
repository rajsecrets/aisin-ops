// Notionists avatars for people without a photo (T01, release 2.11; DECISIONS-v3: "generated from their user id so it
// never changes"). The face is drawn here with the vendored DiceBear library (../vendor/dicebear-notionists.js, code
// MIT, artwork CC0), never fetched from api.dicebear.com: the same seed gives byte for byte the file the API gives.
// When the library cannot load (offline, blocked, an old browser) the local fallback is a calm circle with the
// person's initials on paper-2, or a plain head and shoulders when there is no name. Plain ES module: the browser and
// Node (functions, tests) load the same file; the library is imported lazily, so a page pays for it only when it
// shows a face.
//
//   import { avatarImg, upgradeAvatars } from '/cohort/avatar.js';
//   list.innerHTML = people.map((p) => avatarImg(p.uid, { name: p.name, size: 32 })).join('');   // instant, no shift
//   upgradeAvatars(list);                                     // swaps in the Notionists faces when they are ready
//   const svg = await avatarSvg(uid);                          // the face as SVG text (data URI: avatarDataUri)
//
// The seed is the person's user id, never their name or email, so a rename keeps the face and nothing personal is
// put into the image. Images are data: URIs (allowed by the CSP img-src), so no id inside one SVG clashes with another.
import { esc } from '../esc.js';

/** The background the owner chose (DECISIONS-v3), brand --paper-2. */
export const AVATAR_BG = 'ede9e1';
const FALLBACK_INK = '#544F48'; // brand --ink-2, 7.3:1 on paper-2
const LIB_URL = new URL('../vendor/dicebear-notionists.js', import.meta.url).href;
const MAX_CACHE = 500;

let lib = null; // the import promise, once
let loader = (url) => import(url);
const cache = new Map();

/** Tests only: swap the loader (e.g. one that fails) and forget what was loaded. */
export function _setLoader(fn) {
  loader = fn || ((url) => import(url));
  lib = null;
  cache.clear();
}

/** The DiceBear library, or null when it cannot load. Loaded at most once per page. */
export function loadDiceBear() {
  if (!lib) {
    lib = Promise.resolve()
      .then(() => loader(LIB_URL))
      .then((m) => (m && typeof m.createAvatar === 'function' && m.notionists ? m : null))
      .catch(() => null);
  }
  return lib;
}

const cleanSeed = (seed) => (typeof seed === 'string' || typeof seed === 'number' ? String(seed).trim() : '');

/** Up to two initials from a display name ("Aditya Raj" is "AR", "meera" is "M"); '' with no letters. */
export function initials(name) {
  const words = String(name ?? '')
    .trim()
    .split(/\s+/)
    .filter((w) => /\p{L}/u.test(w));
  if (!words.length) return '';
  const first = (w) => [...w.replace(/^[^\p{L}]+/u, '')][0] || '';
  const pick = words.length === 1 ? [words[0]] : [words[0], words[words.length - 1]];
  return pick.map(first).join('').toLocaleUpperCase('en-IN');
}

/** The local fallback as SVG text: initials, or a head and shoulders, on a paper-2 circle. Same input, same bytes. */
export function fallbackSvg({ name, size = 40 } = {}) {
  const ini = initials(name);
  const s = Number(size) > 0 ? Math.round(Number(size)) : 40;
  const body = ini
    ? `<text x="50" y="50" dy=".35em" text-anchor="middle" font-family="Satoshi, system-ui, sans-serif" font-size="${ini.length > 1 ? 38 : 44}" font-weight="500" fill="${FALLBACK_INK}">${esc(ini)}</text>`
    : `<circle cx="50" cy="40" r="17" fill="${FALLBACK_INK}"/><path d="M18 92c3-19 16-30 32-30s29 11 32 30z" fill="${FALLBACK_INK}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${s}" height="${s}"><circle cx="50" cy="50" r="50" fill="#${AVATAR_BG}"/>${body}</svg>`;
}

const dataUri = (svg) => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
export const fallbackDataUri = (opts) => dataUri(fallbackSvg(opts));

/**
 * The Notionists face for a seed (the user id) as SVG text, round, on paper-2. Falls back to fallbackSvg() when the seed
 * is empty or the library cannot load. `inline: true` gives every id a random suffix so several faces can sit inline
 * in one document (not cached, not deterministic); the default, for data URIs, is deterministic and cached.
 */
export async function avatarSvg(seed, { name, size, inline = false } = {}) {
  const id = cleanSeed(seed);
  if (!id) return fallbackSvg({ name, size });
  const key = `${id}\u0000${size ?? ''}`;
  if (!inline && cache.has(key)) return cache.get(key);
  const m = await loadDiceBear();
  if (!m) return fallbackSvg({ name, size });
  let svg;
  try {
    const opts = { seed: id, backgroundColor: [AVATAR_BG], radius: 50 };
    if (size) opts.size = Math.round(Number(size));
    if (inline) opts.randomizeIds = true;
    svg = m.createAvatar(m.notionists, opts).toString();
  } catch {
    return fallbackSvg({ name, size });
  }
  if (!inline) {
    if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
    cache.set(key, svg);
  }
  return svg;
}

/** The face as a data: URI for an <img src>. */
export const avatarDataUri = async (seed, opts) => dataUri(await avatarSvg(seed, opts));

/**
 * An <img> right away with the local fallback, a fixed size (no layout shift) and data-avatar-seed, for upgradeAvatars().
 * alt is '' by default: the name is nearly always written beside the face; pass alt when it is not.
 */
export function avatarImg(seed, { name, size = 40, alt = '', cls = '' } = {}) {
  const s = Number(size) > 0 ? Math.round(Number(size)) : 40;
  const id = cleanSeed(seed);
  return `<img class="avatar${cls ? ` ${esc(cls)}` : ''}" src="${esc(fallbackDataUri({ name, size: s }))}" width="${s}" height="${s}" alt="${esc(alt)}" decoding="async"${id ? ` data-avatar-seed="${esc(id)}"` : ''}>`;
}

/** Swaps every img[data-avatar-seed] under root for its Notionists face. Resolves to how many were swapped. */
export async function upgradeAvatars(root = globalThis.document) {
  if (!root?.querySelectorAll) return 0;
  const imgs = [...root.querySelectorAll('img[data-avatar-seed]')];
  if (!imgs.length || !(await loadDiceBear())) return 0;
  let n = 0;
  for (const img of imgs) {
    const seed = img.getAttribute('data-avatar-seed');
    img.src = await avatarDataUri(seed);
    img.removeAttribute('data-avatar-seed');
    n++;
  }
  return n;
}
