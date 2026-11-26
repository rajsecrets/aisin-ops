// Admin Feedback (G17): the browser part. Mounts the screen into <div id="feedback"> (feedback.astro), follows the
// shell's cohort and zone, refreshes once a minute while the tab is visible (the forms of tonight's sessions keep
// coming in), and handles the taps:
//   ‹ Week ›                                redraw (no server call)
//   a group row, Sharing with facilitators  one tap away in the same page (#g-<groupId>, #sharing); Back returns
//   Preview (a summary row)                 digestPreview, in a sheet: what the facilitator will read
//   Approve                                 digestApprove (needs Feedback and Approve)
//   Skip                                    the sheet with a reason (required), then digestSkip
//   Hide from facilitator / Show again      an answer's More menu; a reason in a sheet, then feedbackHide (the callable
//                                           in INTEGRATION-G17.md), then Undo (feedbackHide back)
//   Summary mode, How often, Send on, Only with at least   cohortSetup { op: 'save' } with the settings version,
//                                           saved in place, then Undo (the previous value saved back)
//
// Review states (localhost and the test host; the shell drops them on the live host):
//   ?mock=1                 the DATA.md sample (Tue 1 Dec 2026, 9:40 pm IST, week 3 of Cohort 2)
//   &as=owner|operator      the shell's people (operator: attendance and reports, so counts and nameless words)
//   &fbas=facilitating      an operator with Feedback who leads Groups A and C (names hidden there, case 18)
//   &fbas=reports           Reports only
//   &state=ask              Ask me first: six summaries, five waiting for approval
//   &state=low              a low response (Group D session 2: 2 of 6, rolled over)
//   &state=off              summaries off
//   &state=none             no session has started yet
//   &state=empty|loading|error
//   &preview=<digestId>     opens that preview at once (for screenshots)
//   #g-<groupId>, #sharing  opens that group's page or the sharing page

import { isLiveHost } from '../../../../shared/sites.js';
import { callableApi, loadFeedback } from './feedback.data.js';
import * as M from './feedback.model.js';
import * as V2 from './feedback.view.js';
import { announce, focusKey, keepFocus, liveRegion, refocus } from './people.focus.js';

// one polite region on <body>, made at mount (before the first message), reused for every message
function say(_root, text) {
  announce('fb-say', text);
}

const MESSAGES = {
  stale: 'Someone else just changed this. The screen is up to date now.',
  'permission-denied': 'You do not have the power for that in this cohort. Ask an admin.',
  'failed-precondition': 'That cannot be done any more. The feedback summary has already gone or was skipped.',
};
// the shared Undo toast (src/static/cohort/undo.js, served at /cohort/undo.js); null when it cannot load
let undoMod = null;
async function undoToast() {
  try {
    undoMod = undoMod || (await import(/* @vite-ignore */ '/cohort/undo.js'));
    return typeof undoMod.showUndo === 'function' ? undoMod.showUndo : null;
  } catch {
    return null;
  }
}

const why = (e) => MESSAGES[e?.message] || MESSAGES[e?.code?.replace?.(/^functions\//, '')] || 'That did not work. Try again.';

/** deps: { load(opts) -> input, api } (feedback.data.js or the mock)
 * views: the module that draws the page (renderFeedback, renderLoading, renderError, renderPreview). The new Admin
 * passes its own (admin-v3/feedback.view.js), which gets the input as a fourth argument (every week, for its trend)
 * and may name afterDraw(vm, root). Admin v2 uses feedback.view.js. */
export function mountFeedback(root, { load, api, intervalMs = 60_000, openPreview = null, views = V2 }) {
  const { renderFeedback, renderLoading, renderError } = views;
  const renderPreview = views.renderPreview || V2.renderPreview;
  let input = null;
  let vm = null;
  const viewOf = () => {
    const h = decodeURIComponent(location.hash.slice(1));
    return h === 'sharing' || h === 'later' || h.startsWith('g-') ? h : 'main';
  };
  const ui = { week: null, group: 'all', hiding: null, view: viewOf() };
  let shellZone = null;
  let shellCohort = null;
  let shellPowers = null;
  const fromShell = (d) => {
    if (d?.zone) shellZone = d.zone;
    if (d?.cohort?.id) shellCohort = d.cohort.id;
    if (Array.isArray(d?.powers)) shellPowers = d.powers;
  };
  fromShell(window.aisinShell);
  let lastCohort = shellCohort;
  for (const type of ['v2:ready', 'v2:zone', 'v2:cohort']) {
    document.addEventListener(type, (e) => {
      fromShell(e.detail);
      if (shellCohort !== lastCohort) {
        lastCohort = shellCohort;
        ui.week = null;
        ui.group = 'all';
        refresh(true);
      } else if (input) draw();
    });
  }

  let layer = document.getElementById('fb-layer');
  if (!layer) {
    layer = document.createElement('div');
    layer.id = 'fb-layer';
    layer.className = 'fb-layer';
    root.after(layer);
  }
  let returnFocus = null;
  let returnKey = null;
  liveRegion('fb-say');
  // where focus goes when the focused control is gone after a redraw (an Approve that went, a Show again that turned
  // into Hide), set by the tap that caused it; the page title last
  let after = [];

  const draw = () => {
    vm = M.buildFeedback({ ...input, ...(shellZone ? { zone: shellZone } : {}), week: ui.week ?? undefined, group: ui.group });
    ui.week = vm.week;
    const key = focusKey(root) || (after.length ? '#fb-none' : null);
    root.innerHTML = renderFeedback(vm, ui, M, input);
    if (!root.querySelector(`.fb-view[data-v="${CSS.escape(ui.view)}"]`)) {
      ui.view = 'main';
      root.innerHTML = renderFeedback(vm, ui, M, input);
    }
    views.afterDraw?.(vm, root);
    if (key) refocus(root, key, [...after, '#fb-h1']);
    after = [];
    const dlg = ui.hiding ? root.querySelector('dialog[data-hide-dialog]') : null;
    if (dlg?.showModal && !dlg.open) {
      dlg.showModal();
      dlg.addEventListener('close', () => {
        if (!ui.hiding) return;
        const id = ui.hiding;
        ui.hiding = null;
        draw();
        root.querySelector(`[data-answer="${CSS.escape(id)}"] summary`)?.focus();
      });
      dlg.querySelector('input')?.focus();
    }
  };

  // the views (Feedback, a group, Sharing) are drawn together; the hash picks one
  const showView = (focus) => {
    ui.view = viewOf();
    let found = false;
    for (const sec of root.querySelectorAll('.fb-view[data-v]')) {
      sec.hidden = sec.dataset.v !== ui.view;
      if (!sec.hidden) found = true;
    }
    if (!found) {
      ui.view = 'main';
      const m = root.querySelector('.fb-view[data-v="main"]');
      if (m) m.hidden = false;
    }
    if (!focus) return;
    root.querySelector(`.fb-view[data-v="${CSS.escape(ui.view)}"] :is(h1, h2.cm-title)`)?.focus();
    root.closest('.v2-content')?.scrollTo?.(0, 0);
  };
  window.addEventListener('hashchange', () => showView(true));

  const refresh = async (first = false) => {
    if (first) root.innerHTML = renderLoading();
    try {
      input = await load({ cohortId: shellCohort, zone: shellZone, powers: shellPowers }, first ? (d) => { input = d; draw(); } : undefined);
      draw();
    } catch (e) {
      console.warn('[FEEDBACK]', e?.code || e);
      if (first || !input) root.innerHTML = renderError(e?.message === 'signed-out' ? 'Sign in with a verified team account to see feedback.' : undefined);
    }
  };

  const closeSheet = () => {
    layer.innerHTML = '';
    layer.hidden = true;
    document.removeEventListener('keydown', onKey);
    // the opener, or the same control in the redrawn page (an approve from the sheet redraws the list behind it)
    if (returnFocus?.isConnected) returnFocus.focus();
    else refocus(root, returnKey, ['#fb-dig-h', '#fb-h1']);
  };
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeSheet();
    }
    if (e.key === 'Tab') {
      const f = [...layer.querySelectorAll('button, textarea, input, select, a[href]')].filter((x) => !x.disabled);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) {
        e.preventDefault();
        f[f.length - 1].focus();
      } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) {
        e.preventDefault();
        f[0].focus();
      }
    }
  };
  const openSheet = async (digestId, mode) => {
    const row = vm?.digests.rows.find((d) => d.id === digestId);
    if (!row) return;
    returnFocus = document.activeElement;
    returnKey = focusKey(root);
    layer.hidden = false;
    layer.innerHTML = '<div class="fb-sheet" aria-busy="true"><p class="fb-mute">Loading the preview</p></div>';
    try {
      const p = await api.preview({ digestId });
      layer.innerHTML = `<div class="fb-scrim" data-close></div>${renderPreview(p, { mode, canApprove: row.canApprove, canSkip: row.canSkip, title: row.title })}`;
      document.addEventListener('keydown', onKey);
      (layer.querySelector('textarea') || layer.querySelector('.fb-sheet h2'))?.setAttribute('tabindex', '-1');
      (layer.querySelector('textarea') || layer.querySelector('.fb-sheet h2'))?.focus();
    } catch (e) {
      closeSheet();
      say(root, why(e));
    }
  };

  // fallbacks: where focus goes if the control that was tapped is gone once the page redraws
  const act = async (fn, done, fallbacks = []) => {
    try {
      await fn();
      say(root, done);
      after = fallbacks;
      await refresh();
    } catch (e) {
      say(root, why(e));
      if (e?.message === 'stale') refresh();
    }
  };

  const CURRENT = { 'auto.digest': 'mode', 'digest.cadence': 'cadence', 'digest.day': 'day', 'digest.minAnswers': 'minAnswers' };
  const saveSetting = (key, value, { undo = true } = {}) => {
    if (!input?.cohort) return;
    const was = vm?.settings?.[CURRENT[key]];
    const patch = M.settingsPatch(input.cohort, key, value);
    const before = input.cohort;
    input = { ...input, cohort: { ...before, ...patch } };
    draw();
    act(
      async () => {
        const r = await api.saveSettings({ id: before.id, patch, version: before.settingsVersion ?? 0 });
        if (r?.version != null) input.cohort.settingsVersion = r.version;
        if (undo && was != null && was !== value) offerUndo('Saved. It applies from the next summary.', async () => saveSetting(key, was, { undo: false }));
      },
      undo ? 'Saved. It applies from the next summary.' : 'Undone. The setting is back.',
    ).catch(() => {});
  };

  // save in place, then Undo (the toast never takes focus; Ctrl Z works too)
  const offerUndo = async (message, back) => {
    const show = await undoToast();
    if (!show) return;
    show({
      holdId: `fb-${Date.now()}`,
      seconds: 10,
      message,
      text: { undone: 'Undone.' },
      cancel: async () => {
        await back();
        return { ok: true };
      },
    });
  };

  const onClick = async (ev) => {
    const t = ev.target;
    const el = (sel) => t.closest(sel);
    if (el('[data-retry]')) return refresh(true);
    if (el('[data-close]')) return closeSheet();
    for (const d of root.querySelectorAll('details.cm-more[open]')) if (!d.contains(t)) d.open = false;
    const backTo = el('a[data-view="main"]');
    if (backTo) {
      ev.preventDefault();
      if (history.length > 1 && location.hash) history.back();
      else {
        history.replaceState(null, '', location.pathname + location.search);
        showView(true);
      }
      return;
    }
    const g = el('[data-group]');
    if (g) {
      ui.group = g.dataset.group;
      draw();
      root.querySelector(`[data-group="${CSS.escape(ui.group)}"]`)?.focus();
      return;
    }
    const w = el('[data-week]');
    if (w && w.dataset.week) {
      ui.week = Number(w.dataset.week);
      // the arrow keeps focus (data-key), the week name when that arrow is now at the end
      after = ['.fb-week summary', 'h1'];
      draw();
      say(root, `Session ${ui.week}`);
      return;
    }
    const pv = el('[data-preview]');
    if (pv) return openSheet(pv.dataset.preview, 'preview');
    const sk = el('[data-skip]');
    if (sk) return openSheet(sk.dataset.skip, 'skip');
    const ap = el('[data-approve]');
    if (ap) {
      ap.disabled = true;
      const inSheet = layer.contains(ap);
      // after an approve in the list: the same row's other button, the next waiting summary, the section heading
      const id = CSS.escape(ap.dataset.approve);
      const rows = [...root.querySelectorAll('[data-digest]')];
      const nextRow = rows[rows.findIndex((r) => r.dataset.digest === ap.dataset.approve) + 1]?.dataset.digest;
      const fallbacks = inSheet ? [] : [`[data-digest="${id}"] button`, ...(nextRow ? [`[data-approve="${CSS.escape(nextRow)}"]`, `[data-digest="${CSS.escape(nextRow)}"] button`] : []), '#fb-dig-h'];
      await act(() => api.approve({ digestId: ap.dataset.approve }), 'Approved. It goes to the facilitator at the set time.', fallbacks);
      if (inSheet) closeSheet();
      return;
    }
    const hide = el('[data-hide]');
    if (hide) {
      ui.hiding = ui.hiding === hide.dataset.hide ? null : hide.dataset.hide;
      draw();
      return;
    }
    if (el('[data-cancel-hide]')) {
      const id = ui.hiding;
      ui.hiding = null;
      root.querySelector('dialog[data-hide-dialog]')?.close();
      draw();
      root.querySelector(`[data-answer="${CSS.escape(id || '')}"] summary`)?.focus();
      return;
    }
    const show = el('[data-show]');
    if (show) {
      show.disabled = true;
      const v = show.dataset.version;
      return act(() => api.hide({ answerId: show.dataset.show, hidden: false, reason: '', version: v ? Number(v) : null }), 'Shown again. The facilitator will see it in the summary.', [`[data-answer="${CSS.escape(show.dataset.show)}"] summary`, '.fb-view:not([hidden]) h2.cm-title']);
    }
    const set = el('[data-set][data-value]');
    if (set && !set.disabled && set.getAttribute('aria-pressed') !== 'true') return saveSetting(set.dataset.set, set.dataset.value);
    const min = el('[data-min]');
    if (min && vm) {
      const n = Math.min(50, Math.max(1, vm.settings.minAnswers + Number(min.dataset.min)));
      if (n === vm.settings.minAnswers) return;
      after = ['[data-min]:not([disabled])'];
      return saveSetting('digest.minAnswers', n);
    }
  };
  root.addEventListener('click', onClick);
  layer.addEventListener('click', onClick);

  root.addEventListener('change', (ev) => {
    const s = ev.target.closest('.pt-pick[data-set]');
    if (s) saveSetting(s.dataset.set, s.value);
  });

  const onSubmit = async (ev) => {
    const hf = ev.target.closest('[data-hide-form]');
    if (hf) {
      ev.preventDefault();
      const fd = new FormData(hf);
      const pick = [...fd.entries()].find(([k]) => k.startsWith('fb-why-'))?.[1] || '';
      const note = String(fd.get('note') || '').trim();
      const reason = [pick, note].filter(Boolean).join('. ');
      const card = hf.closest('[data-answer]');
      const v = card?.dataset.version;
      ui.hiding = null;
      hf.closest('dialog')?.close();
      const answerId = hf.dataset.hideForm;
      const id = CSS.escape(answerId);
      return act(
        async () => {
          const r = await api.hide({ answerId, hidden: true, reason, version: v ? Number(v) : null });
          offerUndo('Hidden. The facilitator will not see it.', async () => {
            await api.hide({ answerId, hidden: false, reason: '', version: r?.version ?? null });
            await refresh();
          });
        },
        'Hidden. The facilitator will not see it.',
        [`[data-answer="${id}"] summary`, '.fb-view:not([hidden]) h2.cm-title'],
      );
    }
    const sf = ev.target.closest('[data-skip-form]');
    if (sf) {
      ev.preventDefault();
      const reason = String(new FormData(sf).get('reason') || '').trim();
      if (!reason) {
        const ta = sf.querySelector('textarea');
        let err = sf.querySelector('#fb-skip-err');
        if (!err) {
          err = document.createElement('p');
          err.id = 'fb-skip-err';
          err.className = 'fb-err';
          err.setAttribute('role', 'alert');
          ta.after(err);
        }
        err.textContent = 'Write why you skip it. Only the team sees this.';
        ta.setAttribute('aria-invalid', 'true');
        ta.setAttribute('aria-errormessage', 'fb-skip-err');
        ta.focus();
        return;
      }
      await act(() => api.skip({ digestId: sf.dataset.skipForm, reason }), 'Skipped. Nothing goes to the facilitator for these sessions.');
      closeSheet();
    }
  };
  root.addEventListener('submit', onSubmit);
  layer.addEventListener('submit', onSubmit);

  let timer = 0;
  const tick = () => {
    clearInterval(timer);
    if (document.visibilityState === 'visible') timer = setInterval(() => {
      if (!ui.hiding && layer.hidden !== false) refresh();
    }, intervalMs);
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !ui.hiding) refresh();
    tick();
  });
  tick();
  layer.hidden = true;
  return refresh(true).then(() => {
    if (openPreview) return openSheet(openPreview, 'preview');
  });
}

// ---------- boot ----------

async function mockDeps(params) {
  const { mockInput, mockPreview } = await import('./feedback.mock.js');
  const as = params.get('fbas') || (params.get('as') === 'operator' ? 'operator' : 'owner');
  const state = params.get('state') || 'full';
  let data = null;
  const wait = (v) => new Promise((r) => setTimeout(() => r(v), 200));
  const find = (id) => data.digests.find((d) => d.id === id);
  return {
    load: async ({ cohortId } = {}) => {
      if (!data || (cohortId && data.cohort.id !== cohortId)) data = mockInput({ as, state, cohortId: cohortId || undefined });
      return structuredClone(data);
    },
    api: {
      preview: async ({ digestId }) => wait(mockPreview(data, digestId)),
      approve: async ({ digestId }) => {
        find(digestId).state = 'Ready';
        return wait({ state: 'Ready' });
      },
      skip: async ({ digestId }) => {
        find(digestId).state = 'Skipped';
        return wait({ state: 'Skipped' });
      },
      hide: async ({ answerId, hidden, reason }) => {
        const a = data.answers.find((x) => x.answerId === answerId);
        Object.assign(a, { hidden, hiddenReason: hidden ? reason : '', version: (a.version || 0) + 1 });
        return wait({ ok: true, version: a.version });
      },
      saveSettings: async ({ patch }) => {
        data.cohort = { ...data.cohort, ...patch, settingsVersion: (data.cohort.settingsVersion || 0) + 1 };
        return wait({ ok: true, version: data.cohort.settingsVersion });
      },
    },
  };
}

async function liveDeps(root) {
  // the same Firebase app, auth and SDK version every admin page uses (firebase/firebase-auth.js); the cache module
  // loads beside them (2.12), and feedback.data.js is a static import now, so it ships with this page's script
  const [authMod, C] = await Promise.all([import(root.dataset.auth || '/firebase/firebase-auth.js'), import(/* @vite-ignore */ '/cohort/cache.js').catch(() => null)]);
  const { SDK, app } = authMod;
  const fns = await import(`${SDK}/firebase-functions.js`);
  const functions = fns.getFunctions(app, root.dataset.region || 'asia-south1');
  const api = callableApi((name) => fns.httpsCallable(functions, name));
  let uid;
  return {
    // show(data): the last known data for this person and cohort, before the fresh read finishes (cache.js rules)
    load: async ({ cohortId, zone }, show) => {
      const id = cohortId || window.aisinShell?.cohort?.id;
      if (!id) throw new Error('no-cohort');
      const z = zone || Intl.DateTimeFormat().resolvedOptions().timeZone;
      const fetcher = () => loadFeedback(api, { cohortId: id, zone: z });
      if (uid === undefined) uid = (await authMod.AUTH.ready())?.uid || null;
      if (!C || !uid) return fetcher();
      return C.paint(`feedback:${id}:${z}`, uid, fetcher, (d, { stale }) => stale && show?.(d));
    },
    api,
  };
}

/**
 * The page calls boot({ esc }) with esc() from /esc.js (src/static/esc.js).
 * @param {{ esc?: (s: unknown) => string, root?: HTMLElement | null }} [options]
 */
export async function boot({ esc, root = document.getElementById('feedback'), views = V2 } = {}) {
  if (!root) return;
  V2.useEscape(esc);
  if (views !== V2) views.useEscape(esc);
  const { renderLoading, renderError } = views;
  const params = new URLSearchParams(location.search);
  const live = isLiveHost(location.hostname);
  const mock = !live && params.get('mock') === '1';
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
    await mountFeedback(root, { ...deps, openPreview: mock ? params.get('preview') : null, views });
  } catch (e) {
    console.warn('[FEEDBACK] boot', e?.code || e);
    root.innerHTML = renderError(e?.message === 'signed-out' ? 'Sign in with a verified team account to see feedback.' : undefined);
  }
}
