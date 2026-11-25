// Starts the app on a page (task T29): registers /sw.js, tells it when the page is busy, and runs the calm update
// flow from DECISIONS-v3 ("Phones download in the background and switch when next opened, never during a live
// session or while typing; a must-have fix asks once with Restart, drafts kept"). Plain ES module.
//
//   import { startApp } from '/app/register.js';
//   const app = await startApp();                       // null where service workers are missing
//   app.setLive(instance.endAtMs);                      // a live session on this page: no switch until it ends
//   app.beforeRestart(() => saveDraftNow());            // runs before Restart reloads the page
//
// The worker switches versions itself on the next open of an app page (see /sw.js). This file covers the two other
// moments: a phone that brings the app back from the background after a long while (calm: switch and reload before
// anyone types), and a must-have fix (ask once, with Restart).

import { showUpdateBar } from './ui.js';

const TYPING_MS = 20000;
const CHECK_MS = 30 * 60 * 1000;
const RESUME_AFTER_MS = 15 * 60 * 1000;
const ASKED_KEY = 'aisin-app-asked';

const ls = (win) => { try { return win.localStorage; } catch { return null; } };

// Whether a page should switch now when it comes back into view: pure, for the tests
export function calmToSwitch({ pending, hiddenForMs, typingUntil = 0, liveUntil = 0, now }) {
  if (!pending) return false;
  if (hiddenForMs < RESUME_AFTER_MS) return false;
  return typingUntil <= now && liveUntil <= now;
}

// Ask once per version
export function shouldAsk({ critical, version, asked }) {
  return !!critical && !!version && asked !== version;
}

export async function startApp({ win = globalThis.window, doc = globalThis.document, url = '/sw.js', ui = true } = {}) {
  const sw = win.navigator && win.navigator.serviceWorker;
  if (!sw) return null;
  let reg;
  try { reg = await sw.register(url, { scope: '/', updateViaCache: 'none' }); } catch { return null; }
  if (!reg) return null; // a browser that blocks workers can resolve with nothing

  let state = { current: null, pending: null, critical: false };
  let typingUntil = 0;
  let liveUntil = 0;
  let hiddenAt = 0;
  const hooks = new Set();
  const post = (m) => { const c = sw.controller || reg.active; if (c) c.postMessage(m); };

  const ask = (m) => new Promise((resolve) => {
    const c = sw.controller || reg.active;
    if (!c || typeof MessageChannel === 'undefined') return resolve(state);
    const ch = new MessageChannel();
    const t = setTimeout(() => resolve(state), 5000);
    ch.port1.onmessage = (e) => { clearTimeout(t); if (e.data && e.data.type === 'app-state') state = e.data; resolve(state); };
    c.postMessage(m, [ch.port2]);
  });

  // force: the person tapped Restart. Without it (a calm return) the worker checks every open window itself. Either
  // way the worker may say not now (another window shows a live session): then the page stays as it is (M3).
  async function restart(force = false) {
    for (const fn of hooks) { try { await fn(); } catch { /* keep going: the draft store already has the last save */ } }
    const st = await ask({ type: 'promote', force: force === true });
    if (!st || !st.pending) win.location.reload();
  }

  function offerRestart(version) {
    const store = ls(win);
    let asked = null;
    try { asked = store && store.getItem(ASKED_KEY); } catch { asked = null; }
    if (!ui || !shouldAsk({ critical: true, version, asked })) return;
    try { store && store.setItem(ASKED_KEY, version); } catch { /* private window: may ask again next time */ }
    showUpdateBar({ doc, onRestart: () => restart(true) });
  }

  sw.addEventListener('message', (e) => {
    const m = e.data || {};
    if (m.type === 'app-update-ready') {
      state = { ...state, pending: m.version, critical: !!m.critical };
      if (m.critical) offerRestart(m.version);
    }
    if (m.type === 'app-updated') state = { ...state, current: m.version, pending: null, critical: false };
  });

  // typing: any input in the page counts for 20 seconds
  const onInput = () => {
    const was = typingUntil > Date.now();
    typingUntil = Date.now() + TYPING_MS;
    if (!was) post({ type: 'busy', reason: 'typing', until: typingUntil });
  };
  doc.addEventListener('input', onInput, true);

  doc.addEventListener('visibilitychange', async () => {
    if (doc.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
    const hiddenForMs = hiddenAt ? Date.now() - hiddenAt : 0;
    hiddenAt = 0;
    await ask({ type: 'check' });
    if (calmToSwitch({ pending: state.pending, hiddenForMs, typingUntil, liveUntil, now: Date.now() })) await restart();
    else if (state.pending && state.critical) offerRestart(state.pending);
  });

  setInterval(() => { if (doc.visibilityState === 'visible') ask({ type: 'check' }); }, CHECK_MS);
  // the worker file itself: the browser looks at most once a day by itself; look on each open too
  reg.update().catch(() => {});

  if (sw.controller) state = await ask({ type: 'hello' });
  else sw.addEventListener('controllerchange', () => { ask({ type: 'hello' }); }, { once: true });
  if (state.pending && state.critical) offerRestart(state.pending);

  return {
    registration: reg,
    state: () => state,
    check: (force = false) => ask({ type: 'check', force }),
    restart: () => restart(true), // a Restart the person chose
    beforeRestart(fn) { hooks.add(fn); return () => hooks.delete(fn); },
    // a live session shown on this page, until its end (ms); 0 or null to clear
    setLive(untilMs) {
      liveUntil = Number(untilMs) || 0;
      post({ type: 'busy', reason: 'live', until: liveUntil });
    },
  };
}
