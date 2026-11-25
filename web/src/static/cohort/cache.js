// The per-tab "last known data" cache (2.12, load speed). A plain ES module, no imports: admin v2 screens and member
// pages use it to paint what they showed last time at once, then refresh quietly from Firebase.
//
//   import { paint, read, write, forget } from '/cohort/cache.js';   (src/static/ is served at the site root)
//   const uid = (await AUTH.ready())?.uid;                              // the person, once auth has settled
//   await paint('today:' + cohortId, uid, () => loadToday(cohortId), (data, { stale }) => render(data, stale));
//
// Rules, so it can never show one person's data to another:
//   - It lives in sessionStorage: this tab only, gone when the tab closes, never written to disk across tabs.
//   - Every entry carries the uid it was read for, and the tab has one owner uid. Writing or reading for a
//     different uid wipes the whole cache first, so a second person in the same tab starts empty.
//   - firebase/firebase-auth.js wipes it on sign-out and whenever Firebase says nobody is signed in (another tab
//     signing out included). Keys start with PREFIX, so that wipe needs no import of this file.
//   - Only what a page already showed: no tokens, no auth responses. An entry over MAX_BYTES is not kept.
//   - Old entries (MAX_AGE_MS, 30 minutes by default) are not painted; the page waits for fresh data as before.

export const PREFIX = 'aisin-c:';
const OWNER = `${PREFIX}owner`;
export const MAX_AGE_MS = 30 * 60 * 1000;
export const MAX_BYTES = 200 * 1024;

const store = (s) => {
  if (s) return s;
  try { return globalThis.sessionStorage || null; } catch { return null; }
};
const okUid = (uid) => typeof uid === 'string' && uid.length > 0 && uid.length <= 128;
const okKey = (key) => typeof key === 'string' && key.length > 0 && key.length <= 200;

// Every key of this cache in the store
function keys(s) {
  const out = [];
  try { for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k && k.startsWith(PREFIX)) out.push(k); } } catch { /* blocked */ }
  return out;
}

// Wipe every entry (sign-out, another person, a page that wants a clean start)
export function forget(s) {
  const st = store(s);
  if (!st) return;
  for (const k of keys(st)) { try { st.removeItem(k); } catch { /* blocked */ } }
}

// Make uid the tab's owner; anyone else's entries go first. Returns false when the store is unusable.
export function own(uid, s) {
  const st = store(s);
  if (!st || !okUid(uid)) return false;
  let cur = null;
  try { cur = st.getItem(OWNER); } catch { return false; }
  if (cur !== uid) {
    forget(st);
    try { st.setItem(OWNER, uid); } catch { return false; }
  }
  return true;
}

// { data, at } for this key and person, or null (missing, someone else's, too old, unreadable)
export function read(key, uid, { maxAge = MAX_AGE_MS, now = Date.now(), storage } = {}) {
  const st = store(storage);
  if (!st || !okKey(key) || !okUid(uid)) return null;
  let owner = null;
  try { owner = st.getItem(OWNER); } catch { return null; }
  if (owner !== uid) { if (owner) forget(st); return null; }
  let e = null;
  try { e = JSON.parse(st.getItem(PREFIX + key) || 'null'); } catch { e = null; }
  if (!e || e.uid !== uid || !Number.isFinite(e.at)) return null;
  if (now - e.at > maxAge || e.at > now + 60000) return null;
  return { data: e.data, at: e.at };
}

// Keep data for this key and person. Returns true when it was kept.
export function write(key, uid, data, { now = Date.now(), storage } = {}) {
  const st = store(storage);
  if (!st || !okKey(key) || !own(uid, st)) return false;
  let text;
  try { text = JSON.stringify({ uid, at: now, data }); } catch { return false; }
  if (text === undefined || text.length > MAX_BYTES) { try { st.removeItem(PREFIX + key); } catch { /* blocked */ } return false; }
  try { st.setItem(PREFIX + key, text); return true; } catch { return false; }
}

// Paint the last known data at once (render(data, { stale: true })), fetch fresh data, keep it and paint it
// (render(data, { stale: false, same })); same is true when it matches what is already on screen, so a page can skip
// the redraw and just drop its "updating" hint. Resolves to the fresh data. When the
// fetch fails after a stale paint, onError(e) is called (if given) and the stale data stays; with nothing painted the
// error is thrown, so the page shows its own error state as before.
export async function paint(key, uid, fetcher, render, { maxAge, onError, storage, now } = {}) {
  const hit = okUid(uid) ? read(key, uid, { maxAge, storage, now }) : null;
  let shown = null;
  if (hit) {
    try { render(hit.data, { stale: true, at: hit.at }); shown = JSON.stringify(hit.data); } catch { shown = null; }
  }
  let fresh;
  try { fresh = await fetcher(); } catch (e) {
    if (shown === null) throw e;
    if (typeof onError === 'function') onError(e);
    return hit.data;
  }
  if (okUid(uid)) write(key, uid, fresh, { storage });
  let same = false;
  try { same = shown !== null && JSON.stringify(fresh) === shown; } catch { same = false; }
  render(fresh, { stale: false, same, at: Date.now() });
  return fresh;
}
