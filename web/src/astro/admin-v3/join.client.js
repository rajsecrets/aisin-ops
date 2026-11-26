// The /join page in the browser (Copy invite link, 25 Nov 2026). The link is /join#t=<token>: the token rides in the
// fragment, so it never reaches a server log or a Referer. The page takes it out of the address bar at once, keeps it in
// this tab's sessionStorage only while the person signs in, and sends it only to the two callables:
//   inviteLinkPeek    who invited you, to what, until when (no sign-in needed)
//   inviteLinkAccept  join (signed in, verified, with the invited email; the server checks everything)
// Review states (this computer and the test hosts only): ?mock=1&state=join-ok | join-ready | join-expired |
// join-wrong-email | join-used | join-cancelled | join-joined. The sample asks no server.

import { reviewAllowed } from '../suite/review.js';
import { joinHtml } from './join.view.js';

const KEEP = 'aisin.inviteToken';
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const ZONE = 'Asia/Kolkata';
const DAY = 86400000;
// a server refusal's reason, as the page's state
const REASON = { gone: 'gone', expired: 'expired', used: 'used', cancelled: 'cancelled', wrongEmail: 'wrong-email', unverified: 'unverified', already: 'already', many: 'many', signIn: 'ok' };

// R5-8: the kept token lasts 30 minutes (long enough to sign in), as { token, until }; an older one, or one in any
// other shape (the old plain string included), is dropped when read, so the page says the link does not work.
export const KEEP_MS = 30 * 60000;
export function makeKeep(store = (() => { try { return sessionStorage; } catch { return null; } })(), now = () => Date.now()) {
  const drop = () => { try { store?.removeItem(KEEP); } catch { /* fine */ } };
  return {
    get: () => {
      let o = null;
      try { o = JSON.parse(store?.getItem(KEEP) || 'null'); } catch { o = null; }
      const ok = o && typeof o === 'object' && typeof o.token === 'string' && TOKEN_RE.test(o.token) && Number.isFinite(o.until) && now() < o.until && o.until <= now() + KEEP_MS;
      if (!ok) { drop(); return ''; }
      return o.token;
    },
    set: (t) => { try { store?.setItem(KEEP, JSON.stringify({ token: t, until: now() + KEEP_MS })); } catch { /* no storage: they open the link again */ } },
    drop,
  };
}

function frameReady(doc) {
  const v2 = doc.getElementById('v2');
  const done = () => !v2 || (v2.dataset.state && v2.dataset.state !== 'loading');
  if (done()) return Promise.resolve();
  return new Promise((resolve) => {
    const mo = new MutationObserver(() => { if (done()) { mo.disconnect(); resolve(); } });
    mo.observe(v2, { attributes: true, attributeFilter: ['data-state'] });
    setTimeout(() => { mo.disconnect(); resolve(); }, 9000);
  });
}

/** The sample: each review state, with fictional people on example.org. */
export function sampleView(state, now = Date.now()) {
  const info = { inviter: 'Kavya Rao', org: 'AI Safety India', role: 'reviewer', maskedEmail: 'p***@example.org', expiresAt: new Date(now + 7 * DAY).toISOString() };
  const me = { email: 'priya@example.org' };
  const s = String(state || 'join-ok').replace(/^join-/, '');
  if (s === 'wrong-email') return { state: 'wrong-email', info, me: { email: 'mallory@example.org' }, message: 'This invite is for p***@example.org. Sign in with that email, or ask for a new invite.' };
  if (['ok', 'ready', 'joined', 'expired', 'used', 'cancelled', 'gone', 'already', 'many', 'network', 'unverified'].includes(s)) return { state: s, info, me };
  return { state: 'ok', info, me };
}

async function liveApi() {
  const fb = await import(/* @vite-ignore */ '/firebase/firebase-auth.js');
  const Fn = await import(/* @vite-ignore */ `${fb.SDK}/firebase-functions.js`);
  const f = Fn.getFunctions(fb.app, 'asia-south1');
  const call = async (name, data) => {
    try {
      return (await Fn.httpsCallable(f, name, { timeout: 20000 })(data)).data;
    } catch (e) {
      const code = String(e?.code || '').replace(/^functions\//, '');
      const reason = e?.details?.reason || '';
      throw Object.assign(new Error(e?.message || ''), { code, reason });
    }
  };
  const user = await new Promise((res) => {
    const off = fb.auth.onAuthStateChanged((u) => { off(); res(u); });
  });
  return {
    user: user ? { email: user.email || '' } : null,
    peek: (token) => call('inviteLinkPeek', { token }),
    accept: (token) => call('inviteLinkAccept', { token }),
    signOut: () => fb.auth.signOut(),
  };
}

const failState = (e) => (e?.reason && REASON[e.reason]) || (e?.code === 'resource-exhausted' ? 'many' : ['not-found', 'failed-precondition', 'permission-denied', 'invalid-argument'].includes(e?.code) ? 'gone' : 'network');

export async function startJoin(root, { esc, doc = document, loc = location, store, now, api: liveApiFor = liveApi } = {}) {
  const keep = makeKeep(store, now);
  const q = new URLSearchParams(loc.search);
  const mock = reviewAllowed(loc.hostname) && q.get('mock') === '1';
  const withMock = (href) => (mock ? `${href}${href.includes('?') ? '&' : '?'}mock=1` : href);
  const base = { zone: ZONE, signInHref: mock ? '/join?mock=1&state=join-ready' : '/signin?next=%2Fjoin', adminHref: withMock('/admin-v3/today') };
  let v = { ...base, state: 'loading' };
  const draw = (next, focus = true) => {
    v = { ...base, ...next };
    root.innerHTML = joinHtml(v, esc);
    if (focus) root.querySelector('#jn-h')?.focus({ preventScroll: true });
  };

  // the token: the fragment first, else the one kept for the sign-in step; never left in the address bar
  let token = String(loc.hash || '').replace(/^#(t=)?/, '');
  if (!token) token = keep.get();
  if (loc.hash) history.replaceState(history.state, '', loc.pathname + loc.search);
  draw({ state: 'loading' }, false);
  await frameReady(doc);

  if (mock) {
    let s = sampleView(q.get('state'));
    draw(s);
    root.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-act]');
      if (!b) return;
      if (b.dataset.act === 'join') draw({ ...s, state: 'joined' });
      if (b.dataset.act === 'switch') { s = sampleView('join-ready'); draw(s); }
    });
    return;
  }

  if (!TOKEN_RE.test(token)) { keep.drop(); return draw({ state: 'gone' }); }
  let api;
  try { api = await liveApiFor(); } catch { return draw({ state: 'network' }); }
  let info;
  try { info = await api.peek(token); } catch (e) { return draw({ state: failState(e) }); }
  if (!info || info.state !== 'ok') { keep.drop(); return draw({ state: info?.state || 'gone', info }); }
  if (!api.user) {
    keep.set(token); // for the sign-in step only, in this tab
    return draw({ state: 'ok', info });
  }
  draw({ state: 'ready', info, me: api.user });

  root.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-act]');
    if (!b || v.busy) return;
    if (b.dataset.act === 'switch') {
      keep.set(token);
      try { await api.signOut(); } catch { /* the sign in page signs in again anyway */ }
      loc.assign(base.signInHref);
      return;
    }
    if (b.dataset.act !== 'join') return;
    draw({ ...v, busy: true }, false);
    try {
      const r = await api.accept(token);
      keep.drop();
      draw({ state: 'joined', info: { ...info, role: r?.role || info.role } });
    } catch (e) {
      const state = failState(e);
      if (state === 'wrong-email') { keep.set(token); return draw({ state, info, me: api.user, message: e.message }); }
      if (!['network', 'many', 'unverified'].includes(state)) keep.drop();
      draw({ state, info, me: api.user });
    }
  });
}
