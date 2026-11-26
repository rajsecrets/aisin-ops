// Shared part (D1): a person's face. Their profile picture when there is one, otherwise their Notionists face drawn from
// a stable seed (the user id) by static/cohort/avatar.js. Never initials: the fallback before the drawing loads is a
// plain head and shoulders (no name is passed to the fallback). Approved in M4 Email v2 (24 Nov 2026).
//
//   faceHtml({ uid: 'u1', name: 'Ritu Malhotra' }, { size: 28 })      -> <img ...>  then upgradeFaces(root)
//   assignFaces(thread.people)                                        -> Map id -> seed, no two people share a face
import { avatarImg, loadDiceBear, upgradeAvatars } from '../../static/cohort/avatar.js';
import { esc } from '../../static/esc.js';
import { reviewAllowed } from '../suite/review.js';

export const PHOTO_HOSTS = ['images.lumacdn.com', 'lu.ma'];

/** A picture address we will show: our own site path, https, or a data: image. Anything else is dropped. */
export function safePhoto(src) {
  const s = String(src ?? '').trim();
  if (/^\/(?![/\\])[\w\-./%]+$/.test(s)) return s;
  // https only from the hosts the CSP img-src allows (tools/csp.mjs); any other host would show a broken image or track
  const m = /^https:\/\/([\w.-]+)\/[\w\-./%?=&]*$/i.exec(s);
  if (m && PHOTO_HOSTS.includes(m[1].toLowerCase())) return s;
  if (/^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(s)) return s;
  return '';
}

// seed: sample data only, the cast seed (mockups/avatars-cast/CAST.json), so one sample person has one face on every page.
// On the live site a record's seed is ignored (R3-4): a live person's face always comes from their own id.
const inSample = () => {
  try {
    return typeof location !== 'undefined' && reviewAllowed(location.hostname) && new URLSearchParams(location.search).get('mock') === '1';
  } catch {
    return false;
  }
};
// a sample id the sample code registered (admin-v3/sample.cast.js) is drawn with its name's cast seed, also in sample only
const sampleSeedOf = (p) => (globalThis.__aisinSampleSeeds instanceof Map ? globalThis.__aisinSampleSeeds.get(String(p?.uid ?? p?.id ?? '')) : '') || '';
const keyOf = (p) => String((inSample() && (p?.seed || sampleSeedOf(p))) || p?.uid || p?.id || p?.email || p?.name || '');

/**
 * Seeds for the faces in one conversation, so two different people never share a face. A person keeps their own seed
 * (their id) unless someone earlier in the list already has it, or the same picture; then a second seed is used.
 * Returns Map(key -> { seed, photo }).
 */
export function assignFaces(people) {
  const out = new Map();
  const seeds = new Set();
  const photos = new Set();
  for (const p of people || []) {
    const key = keyOf(p);
    if (!key || out.has(key)) continue;
    let photo = safePhoto(p.photo);
    if (photo && photos.has(photo)) photo = '';
    if (photo) photos.add(photo);
    let seed = key;
    for (let n = 2; seeds.has(seed); n++) seed = `${key}#${n}`;
    seeds.add(seed);
    out.set(key, { seed, photo });
  }
  return out;
}

/** One face. faces: the Map from assignFaces when the person is part of a conversation. */
export function faceHtml(person, { size = 28, faces = null, cls = '' } = {}) {
  const s = Number(size) > 0 ? Math.round(Number(size)) : 28;
  const f = faces?.get(keyOf(person));
  const photo = f ? f.photo : safePhoto(person?.photo);
  const c = `pt-face${cls ? ` ${cls}` : ''}`;
  if (photo) return `<img class="${esc(c)}" src="${esc(photo)}" width="${s}" height="${s}" alt="" decoding="async">`;
  const seed = f ? f.seed : keyOf(person) || 'someone';
  // the face at once when the drawing has loaded (it starts loading with this file), else a plain paper circle until
  // it does: never a grey head that turns into a face a second later (phone review round 2, item 17)
  return avatarImg(seed, { size: s, cls: c, now: true, blank: true });
}

// a page that shows faces starts loading their drawing now, before it draws its first face
if (typeof window !== 'undefined') loadDiceBear();

/** Up to n faces stacked, for a pill or a row. Everyone is named in the text beside it, so the faces are decoration. */
export function stackHtml(people, { size = 20, max = 3, faces = null } = {}) {
  const list = (people || []).slice(0, max);
  if (!list.length) return '<span class="pt-stack pt-stack-none" aria-hidden="true"></span>';
  return `<span class="pt-stack" aria-hidden="true">${list.map((p) => faceHtml(p, { size, faces })).join('')}</span>`;
}

/** Swaps the fallbacks under root for the drawn faces (lazy: the drawing library loads only when a face is shown). */
export const upgradeFaces = (root) => upgradeAvatars(root);
