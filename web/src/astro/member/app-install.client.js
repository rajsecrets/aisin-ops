// /app (task G8): the browser side of the install page. Vanilla module, bundled by Astro from app-install.astro. Draws
// with app-install.view.js and uses T29's modules as they are served: /app/install.js (watchInstall), /app/push.js
// (pushSupport, loadMessaging, enablePush, disablePush) and /app/register.js (startApp). Firebase loads only when the
// person taps Turn on or Turn off (CLAUDE.md rule 7); the push callables are G8's registerPushDevice and
// unregisterPushDevice (firebase/functions/src/cohort/push.js).
//
// Review states (never on the live host): ?mock=1&state=prompt|ios|installed|installed-off|desktop|unsupported|denied|
//   signed-out|no-key|busy|error. Taps work on the sample: Install installs, Turn on goes busy then on.

import { isLiveHost } from '../../../../shared/sites.js';
import { deviceOf, installCard, page, pushBlock, STATES } from './app-install.view.js';

// keep the keyboard place across a re-render (A11Y F-04): the focused control's id, or its tag and data attributes
function focusKey(root) {
  const a = globalThis.document?.activeElement;
  if (!a || a === document.body || !root?.contains?.(a)) return null;
  if (a.id) return `#${CSS.escape(a.id)}`;
  const data = [...a.attributes].filter((x) => x.name.startsWith('data-')).map((x) => `[${x.name}="${CSS.escape(String(x.value))}"]`).join('');
  return data ? `${a.tagName.toLowerCase()}${data}` : null;
}
function refocus(root, key) {
  if (!key) return;
  const el = root.querySelector(key);
  if (el && el !== document.activeElement) el.focus({ preventScroll: true });
}

const LIVE_HOST = { test: (h) => isLiveHost(h) }; // the live hosts: the one list in shared/sites.js
const LATER_KEY = 'aisin-app-install-later';
const PUSH_KEY = 'aisin-app-push';

const load = (p) => import(/* @vite-ignore */ p);
const ls = () => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

function pushFromSupport(sup) {
  if (sup.ok) {
    let has = null;
    try {
      has = ls()?.getItem(PUSH_KEY);
    } catch {
      has = null;
    }
    return has && window.Notification && window.Notification.permission === 'granted' ? 'on' : 'off';
  }
  return sup.reason === 'ios-home-screen' ? 'ios' : sup.reason === 'denied' ? 'denied' : 'unavailable';
}

const fromEnable = { ok: 'on', 'no-key': 'noKey', denied: 'denied', 'not-now': 'off', 'token-failed': 'error', 'no-push': 'unavailable' };

// ---------- the two sources, one interface ----------

function mockApi(q) {
  const s = STATES[q.get('state')] || STATES.prompt;
  const st = { ...s, copied: false };
  return {
    state: st,
    async start(onChange) {
      this.onChange = onChange;
    },
    async install() {
      st.install = 'installed';
      if (st.push === 'ios') st.push = 'off';
    },
    async copy() {
      st.copied = true;
    },
    async pushOn(set) {
      set('busy');
      await new Promise((r) => setTimeout(r, 600));
      return 'on';
    },
    async pushOff() {
      return 'off';
    },
  };
}

function liveApi() {
  const nav = window.navigator;
  const st = { install: 'checking', push: 'checking', device: deviceOf(nav.userAgent || '', nav.maxTouchPoints || 0), copied: false };
  let inst = null;
  let pushMod = null;
  let fbP = null;
  let call = null;
  const fb = () => (fbP ||= load('/firebase/firebase-auth.js'));
  const signedIn = async () => {
    const f = await fb();
    return new Promise((res) => {
      const off = f.auth.onAuthStateChanged((u) => {
        off();
        res(u || null);
      });
    });
  };
  const fn = async (name, data) => {
    const f = await fb();
    if (!call) {
      const { getFunctions, httpsCallable } = await load(`${f.SDK}/firebase-functions.js`);
      const fns = getFunctions(f.app, 'asia-south1');
      call = (n, d) => httpsCallable(fns, n, { timeout: 30000 })(d).then((r) => r.data);
    }
    return call(name, data);
  };
  const messaging = async () => {
    const f = await fb();
    return pushMod.loadMessaging({ app: f.app, SDK: f.SDK });
  };
  const ready = () =>
    Promise.race([nav.serviceWorker ? nav.serviceWorker.ready : Promise.reject(new Error('no worker')), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 10000))]);

  return {
    state: st,
    async start(onChange) {
      // a visit to /app is a clear yes: forget an earlier Not now on the install card
      try {
        ls()?.removeItem(LATER_KEY);
      } catch {
        /* private window */
      }
      try {
        const r = await load('/app/register.js');
        await r.startApp();
      } catch {
        /* no worker: the page still explains how to install */
      }
      try {
        pushMod = await load('/app/push.js');
        st.push = pushFromSupport(pushMod.pushSupport());
      } catch {
        st.push = 'unavailable';
      }
      // push already on: refresh the token quietly, with who is signed in now (push.js registers again for a new person)
      if (st.push === 'on' && pushMod?.refreshPush) {
        (async () => {
          const user = await signedIn();
          if (!user) return;
          const [cfg, m, registration] = await Promise.all([load('/firebase/firebase-config.js'), messaging(), ready()]);
          if (m) await pushMod.refreshPush({ messaging: m, registration, vapidKey: cfg.firebaseConfig && cfg.firebaseConfig.vapidKey, register: (d) => fn('registerPushDevice', d), uid: user.uid });
        })().catch(() => {});
      }
      try {
        const { watchInstall } = await load('/app/install.js');
        inst = watchInstall();
        inst.onChange((k) => {
          st.install = k === 'later' ? 'unsupported' : k;
          if (k === 'installed' && pushMod) st.push = pushFromSupport(pushMod.pushSupport({ standalone: true }));
          onChange();
        });
      } catch {
        st.install = 'unsupported';
      }
    },
    async install() {
      if (inst) await inst.prompt();
    },
    async copy() {
      try {
        await nav.clipboard.writeText(`${location.origin}/app`);
        st.copied = true;
      } catch {
        st.copied = false;
      }
    },
    async pushOn(set) {
      if (!pushMod) return 'unavailable';
      set('busy');
      try {
        const user = await signedIn();
        if (!user) return 'signedOut';
        const [cfg, m, registration] = await Promise.all([load('/firebase/firebase-config.js'), messaging(), ready()]);
        if (!m) return 'unavailable';
        // uid: push.js registers again when a different person signs in on this phone (F1)
        const r = await pushMod.enablePush({
          messaging: m,
          registration,
          vapidKey: cfg.firebaseConfig && cfg.firebaseConfig.vapidKey,
          register: (d) => fn('registerPushDevice', d),
          uid: user.uid,
        });
        return fromEnable[r.reason] || (r.ok ? 'on' : 'error');
      } catch {
        return 'error';
      }
    },
    async pushOff() {
      if (!pushMod) return 'off';
      let m = null;
      try {
        m = await messaging();
      } catch {
        m = null;
      }
      await pushMod.disablePush({ messaging: m, unregister: (d) => fn('unregisterPushDevice', d) });
      return 'off';
    },
  };
}

// ---------- draw ----------

function boot() {
  const root = document.getElementById('apl-root');
  if (!root) return;
  const q = new URLSearchParams(location.search);
  const mock = !LIVE_HOST.test(location.hostname) && q.get('mock') === '1';
  const api = mock ? mockApi(q) : liveApi();
  const S = api.state;

  const draw = () => {
    const k = focusKey(root);
    root.innerHTML = page(S);
    refocus(root, k);
    root.dataset.state = `${S.install} ${S.push}`;
  };
  const redrawSlot = () => {
    if (S.install === 'installed') return draw(); // the reminders open once the app is installed
    const slot = root.querySelector('.apl-slot');
    if (slot) {
      slot.dataset.install = S.install;
      slot.innerHTML = installCard(S.install, { copied: S.copied });
    }
    root.dataset.state = `${S.install} ${S.push}`;
  };
  // only the Reminders block changes, and focus stays on its button (or its status when the button goes)
  const setPush = (p) => {
    S.push = p;
    const old = root.querySelector('.apl-push');
    const hadFocus = old && old.contains(document.activeElement);
    if (old) old.outerHTML = pushBlock(p);
    const sub = root.querySelector('.apl-m-push .apl-rt span');
    const st = root.querySelector('.apl-push .apl-status');
    if (sub && st) sub.textContent = st.textContent;
    root.dataset.state = `${S.install} ${S.push}`;
    if (hadFocus) {
      const next = root.querySelector('.apl-push .apl-btn:not([disabled])') || root.querySelector('.apl-push .apl-status');
      if (next) {
        if (!next.matches('button, a')) next.setAttribute('tabindex', '-1');
        next.focus();
      }
    }
  };

  // the rows that open in place (Reminders, What the app does, How to install)
  root.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-more]');
    if (!b || !root.contains(b)) return;
    const open = b.getAttribute('aria-expanded') !== 'true';
    b.setAttribute('aria-expanded', String(open));
    const body = document.getElementById(b.getAttribute('aria-controls'));
    if (body) body.hidden = !open;
  });
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    const act = b.dataset.act;
    if (act === 'install') {
      await api.install();
      redrawSlot();
      if (mock) setPush(S.push);
    } else if (act === 'copy') {
      await api.copy();
      redrawSlot();
    } else if (act === 'push-on') {
      setPush(await api.pushOn(setPush));
    } else if (act === 'push-off') {
      setPush(await api.pushOff());
    }
  });

  draw();
  api.start(() => {
    redrawSlot();
    setPush(S.push);
  }).then(draw, draw);
}

boot();
