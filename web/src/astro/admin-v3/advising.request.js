// The new Admin (v3): a Career advice request from the website form, made into an Advising request (SYSTEM-MAP gap,
// night task 13). Small on purpose: the Inbox imports it for its right-click "Create Advising request" and, once made,
// shows a link to it on the message (SYSTEM-MAP gap 4: "Email shows a link to it").
// Sample mode only for now: the request waits in this tab's sessionStorage and advising.mock.js picks it up. The live
// path (a server function that writes advisingCases) is a row in docs/build/ADMIN-V3-BACKEND-PLAN.md.

export const PENDING_KEY = 'aisin.v3.advising.new';
const cut = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

/** A Career advice request: the career advising form, or a Contact message whose "I want to" pill is career advice. */
export function isCareerAdvice(s) {
  if (s?.type === 'advising') return true;
  return s?.type === 'contact' && /career/i.test(String(s?.answers?.topic ?? ''));
}

/** The fields Advising needs from an Inbox submission (never the email address: it stays in the Inbox). */
export function requestFromSubmission(s) {
  const a = s?.answers && typeof s.answers === 'object' ? s.answers : {};
  return { id: cut(s?.id, 60), name: cut(s?.person, 80), city: cut(s?.city, 40), stage: cut(a.stage || a.role, 40), track: cut(a.side, 40), question: cut(a.stuck || a.done || a.message, 600) };
}

/** True when this submission already waits in Advising (so the Inbox shows a link to it). */
export function isQueued(id, store = globalThis.sessionStorage) {
  try {
    const list = JSON.parse(store.getItem(PENDING_KEY) || '[]');
    return Array.isArray(list) && list.some((x) => x?.id === cut(id, 60));
  } catch {
    return false;
  }
}

/** The Advising page, keeping the sample (mock and the sample person) and nothing else from the address. */
export function advisingHref(search = '') {
  const q = new URLSearchParams(search);
  const keep = new URLSearchParams();
  if (q.get('mock') === '1') keep.set('mock', '1');
  const as = q.get('as');
  if (keep.has('mock') && as && /^[a-z0-9-]{1,20}$/i.test(as)) keep.set('as', as);
  const s = keep.toString();
  return `/admin-v3/advising${s ? `?${s}` : ''}`;
}

/** Adds one request to the waiting list; returns false when it is already there or storage is not available. */
export function queueRequest(s, store = globalThis.sessionStorage) {
  try {
    const r = requestFromSubmission(s);
    const list = JSON.parse(store.getItem(PENDING_KEY) || '[]');
    const all = Array.isArray(list) ? list : [];
    if (all.some((x) => x?.id === r.id)) return false;
    all.push(r);
    store.setItem(PENDING_KEY, JSON.stringify(all.slice(-20)));
    return true;
  } catch {
    return false;
  }
}
