// Admin Today (task T08): the browser part. Mounts the page into <div id="today"> (today.body.html), keeps it fresh
// once a minute while the tab is visible, and handles the page's own taps:
//   Show in <home zone> | My zone      re-renders in that zone (remembered in this browser only)
//   a Needs you row                    opens its sheet (the reason, the one filled button, Not now)
//   Not now                            api.snooze({ approvalId, version }); the item leaves the list
//   the sheet's button, a session row  plain links to the screen that decides it (the shell's routes)
//   This week, Ran by itself today     one tap away in the same page (#week, #ran); the browser's Back returns
// Every decision itself (Remove, Correct, New date ...) happens on that screen, through the server, with undo.
//
// Review states (localhost and the test host only; REVIEW_OFF_HOSTS drops them on the live site):
//   ?mock=1                     the DATA.md sample (Tue 1 Dec 2026, 9:40 pm IST)
//   &as=operator                what an operator sees (Neha K., groups, sessions, people, approve; no log)
//   &tz=london                  the viewer lives in London, so the zone switch shows (outside the shell)
//   &state=calm|empty|system|loading|error|new-org   (new-org: the same as empty, no cohort, the Get started card)
//   &w=phone                    framed at 375px (the shell may do this itself)

import { isLiveHost } from '../../../../shared/sites.js';
import { buildToday } from './today.model.js';
import { firestoreStore, loadToday } from './today.data.js';
import * as V2 from './today.view.js';

const ZONE_KEY = 'aisin:today:showIn';
const store = {
  get() {
    try {
      return localStorage.getItem(ZONE_KEY);
    } catch {
      return null;
    }
  },
  set(v) {
    try {
      localStorage.setItem(ZONE_KEY, v);
    } catch {
      /* private window: the choice lasts this visit only */
    }
  },
};

function say(root, text) {
  let live = root.querySelector('.td-say');
  if (!live) {
    live = document.createElement('p');
    live.className = 'td-say';
    live.setAttribute('role', 'status');
    live.setAttribute('aria-live', 'polite');
    root.append(live);
  }
  live.textContent = text;
}

/**
 * load({ showIn }) -> the input of buildToday (today.data.js loadToday, or the mock).
 * api: { snooze({ approvalId, version }) } (the snoozeApproval callable, INTEGRATION-T08.md).
 */
// the viewer with the frame's name (firstName dropped, so the greeting uses this name's first word)
export const withName = (viewer, name) => ({ ...viewer, name, firstName: undefined });

// views: the module that draws the page (renderToday, renderLoading, renderError); the new Admin passes its own
// (admin-v3/today.view.js), admin v2 uses today.view.js.
export function mountToday(root, { load, api, intervalMs = 60_000, views = V2 }) {
  const { renderToday, renderLoading, renderError } = views;
  let showIn = store.get() === 'mine' ? 'mine' : 'home';
  let input = null;
  // inside the admin v2 shell (T05): its top bar owns the zone switch and the cohort switcher
  let shellZone = null;
  let shellCohort = null;
  // the name to greet: the frame's (shell) person, the same one its sidebar shows. whoAmI alone has only the sign-in
  // display name, which can be empty or differ from the team record.
  let shellName = '';
  const fromShell = (d) => {
    if (d?.zone) shellZone = d.zone;
    if (typeof d?.me?.name === 'string' && d.me.name.trim()) shellName = d.me.name.trim();
    if (d?.cohort?.id) shellCohort = d.cohort.id;
  };
  fromShell(window.aisinShell);
  for (const type of ['v2:ready', 'v2:zone', 'v2:cohort']) {
    document.addEventListener(type, (e) => {
      fromShell(e.detail);
      if (input) draw();
    });
  }
  let timer = 0;
  const hidden = new Set();

  const draw = () => {
    const vm = buildToday({ ...input, ...(shellName && input.viewer ? { viewer: withName(input.viewer, shellName) } : {}), showIn, ...(shellZone ? { zone: shellZone } : {}), ...(shellCohort ? { selectedCohortId: shellCohort } : {}) });
    vm.needs.items = vm.needs.items.filter((i) => !hidden.has(i.id));
    vm.needs.count = vm.needs.items.length;
    if (!vm.needs.count) vm.needs.hint = 'Nothing needs you. Everything else runs by itself.';
    const keep = root.querySelector('.td-say')?.textContent;
    root.innerHTML = renderToday(vm, viewOf());
    if (keep) say(root, keep);
    views.afterDraw?.(vm, root); // the new Admin writes the date into its toolbar
  };

  // the three views (Today, This week, Ran by itself) are drawn together; the hash picks one
  const viewOf = () => ({ '#week': 'week', '#ran': 'ran' })[location.hash] || 'today';
  const showView = (focus) => {
    const v = viewOf();
    for (const sec of root.querySelectorAll('.td-view[data-v]')) sec.hidden = sec.dataset.v !== v;
    if (!focus) return;
    const h = root.querySelector(`.td-view[data-v="${v}"] ${v === 'today' ? 'h1' : 'h2.cm-title'}`);
    if (h) {
      h.tabIndex = -1;
      h.focus();
    }
    root.closest('.v2-content')?.scrollTo?.(0, 0);
  };
  window.addEventListener('hashchange', () => showView(true));
  const closeSheets = () => {
    for (const d of root.querySelectorAll('dialog[open]')) d.close();
  };

  const refresh = async (first = false) => {
    if (first) root.innerHTML = renderLoading();
    try {
      // 2.12: the first read paints what this tab showed last time at once (load calls show), then the fresh data
      input = await load({ showIn }, first ? (d) => { if (!input) { input = d; draw(); } } : undefined);
      draw();
    } catch (e) {
      console.warn('[TODAY]', e?.code || e);
      if (first || !input) root.innerHTML = renderError(e?.message === 'signed-out' ? 'Sign in with a verified team account to see Today.' : undefined);
    }
  };

  root.addEventListener('click', async (ev) => {
    const zone = ev.target.closest('[data-zone]');
    if (zone) {
      showIn = zone.dataset.zone === 'mine' ? 'mine' : 'home';
      store.set(showIn);
      draw();
      root.querySelector(`[data-zone="${showIn}"]`)?.focus();
      return;
    }
    if (ev.target.closest('[data-retry]')) return refresh(true);
    const back = ev.target.closest('a[data-view="today"]');
    if (back) {
      ev.preventDefault();
      if (history.length > 1 && location.hash) history.back();
      else {
        history.replaceState(null, '', location.pathname + location.search);
        showView(true);
      }
      return;
    }
    const open = ev.target.closest('[data-open]');
    if (open) {
      const d = [...root.querySelectorAll('dialog[data-sheet]')].find((x) => x.dataset.sheet === open.dataset.open);
      if (d?.showModal) {
        d.showModal();
        d.querySelector('h2')?.focus();
        d.addEventListener('close', () => open.isConnected && open.focus(), { once: true });
      }
      return;
    }
    if (ev.target.closest('[data-close]')) return closeSheets();
    if (ev.target.matches?.('dialog[open]')) return ev.target.close(); // a tap on the backdrop
    const snooze = ev.target.closest('[data-snooze]');
    if (snooze) {
      const row = snooze.closest('[data-sheet], [data-id]');
      snooze.disabled = true;
      try {
        await api.snooze({ approvalId: snooze.dataset.snooze, version: snooze.dataset.version ? Number(snooze.dataset.version) : null });
        hidden.add(row?.dataset.sheet || row?.dataset.id);
        closeSheets();
        const days = Number(snooze.dataset.days) || 0;
        draw();
        say(root, days ? `Done. It comes back in ${days} ${days === 1 ? 'day' : 'days'}.` : 'Done.');
        root.querySelector('#td-needs-h')?.focus?.();
      } catch (e) {
        snooze.disabled = false;
        say(root, e?.message === 'stale' ? 'Someone else just acted on this. The list is up to date now.' : 'That did not work. Try again.');
        if (e?.message === 'stale') refresh();
      }
    }
  });

  const tick = () => {
    clearInterval(timer);
    if (document.visibilityState === 'visible') timer = setInterval(() => refresh(), intervalMs);
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refresh();
    tick();
  });
  tick();
  return refresh(true);
}

// ---------- boot ----------

async function mockDeps(params) {
  const { mockInput } = await import('./today.mock.js');
  const opts = { as: params.get('as') || 'admin', zone: params.get('tz') || 'home', state: params.get('state') || 'full' };
  if (opts.state === 'new-org') opts.state = 'empty'; // the shell's name for a new organisation: no cohort, the Get started card
  return {
    load: async () => mockInput(opts),
    api: { snooze: () => new Promise((r) => setTimeout(r, 250)) },
  };
}

export async function liveDeps(root) {
  // 2.12: nothing is awaited here. The modules, the person and the Firestore store are set up the first time load()
  // runs, and a stale paint from the tab cache goes out before that setup finishes.
  let setupP = null;
  const setup = () =>
    (setupP ||= (async () => {
      // the same Firebase app, auth and SDK version every admin page uses (firebase/firebase-auth.js, firebase-team.js)
      const authMod = await import(root.dataset.auth || '/firebase/firebase-auth.js');
      const { db, SDK, app } = authMod;
      const [team, fs, fns] = await Promise.all([import(root.dataset.team || '/firebase/firebase-team.js'), import(`${SDK}/firebase-firestore.js`), import(`${SDK}/firebase-functions.js`)]);
      const functions = fns.getFunctions(app, root.dataset.region || 'asia-south1');
      const call = (name) => fns.httpsCallable(functions, name);
      const me = await team.whoAmI();
      if (!me || !me.verified) throw new Error('signed-out');
      me.zone = me.zone || Intl.DateTimeFormat().resolvedOptions().timeZone;
      const names = async (uids) => (await call('cohortNames')({ uids })).data?.people || {};
      const serverNow = async () => (await call('serverTime')({})).data?.now ?? null;
      const listApprovals = async (d) => (await call('listApprovals')(d)).data;
      const orgSettings = async () => (await call('orgSettings')({})).data;
      return { call, st: firestoreStore({ db, fs, me, names, serverNow, listApprovals, orgSettings }) };
    })());
  const tab = async () => {
    try {
      const [A, C] = await Promise.all([import(root.dataset.auth || '/firebase/firebase-auth.js'), import(/* @vite-ignore */ '/cohort/cache.js')]);
      return { C, uid: (await A.AUTH.ready())?.uid };
    } catch {
      return { C: null, uid: null };
    }
  };
  return {
    // show(data): the last known data for this person in this tab, before the fresh read finishes (cache.js rules)
    load: async (opts, show) => {
      const { C, uid } = await tab();
      const fetcher = async () => loadToday((await setup()).st, opts);
      if (!C || !uid) return fetcher();
      return C.paint('today', uid, fetcher, (d, { stale }) => stale && show?.(d));
    },
    api: {
      async snooze({ approvalId, version }) {
        const r = await (await setup()).call('snoozeApproval')({ approvalId, version });
        if (r.data?.stale) throw new Error('stale');
      },
    },
  };
}

/**
 * The page calls boot({ esc }) with esc() from /esc.js (src/static/esc.js).
 * @param {{ esc?: (s: unknown) => string, root?: HTMLElement | null }} [options]
 */
export async function boot({ esc, root = document.getElementById('today'), views = V2 } = {}) {
  if (!root) return;
  V2.useEscape(esc);
  if (views !== V2) views.useEscape(esc);
  const { renderLoading, renderError } = views;
  // review states never run on the live host (v2.10 red team C1, as the shell's readReview)
  const live = isLiveHost(location.hostname);
  const params = live ? new URLSearchParams() : new URLSearchParams(location.search);
  const mock = params.get('mock') === '1';
  const state = params.get('state');
  if (mock && state === 'loading') {
    root.innerHTML = renderLoading();
    return;
  }
  if (mock && state === 'error') {
    root.innerHTML = renderError();
    return;
  }
  try {
    const deps = mock ? await mockDeps(params) : await liveDeps(root);
    await mountToday(root, { ...deps, views });
  } catch (e) {
    console.warn('[TODAY] boot', e?.code || e);
    root.innerHTML = renderError(e?.message === 'signed-out' ? 'Sign in with a verified team account to see Today.' : undefined);
  }
}
