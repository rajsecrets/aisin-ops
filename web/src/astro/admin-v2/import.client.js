// Admin v2 > Cohorts > Import (task T11): the browser side of the import preview. Vanilla module, bundled by Astro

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
// from import.astro. Renders with import.view.js; the server (previewImport, runImport in
// firebase/functions/src/cohort/import.js) decides access, builds the plan and writes. The browser never writes.
//
// Which cohort: data-cohort on #imp-root (the AdminV2 shell's cohort switcher), else ?cohort=<id>.
// LIVE: signs in through /firebase/firebase-auth.js (same SDK and app as every admin page), reads cohorts/{id} for its
// name and tracks, and calls the two callables in asia-south1. Any change to a choice asks for a new preview, so the
// digest runImport checks is always the one on screen.
// Review states (off on aisafetyindia.org, like every admin page): ?mock=1 &state=problems|ready|done|changed|busy|
//   empty|loading  &filter=all|places|waitlist|problems|out  &confirm=1  &open=write,problems,people  &w=phone. Sample data from import.mock.json.

import { isLiveHost } from '../../../../shared/sites.js';
import { moveInOrder, render } from './import.view.js';

const LIVE_HOST = { test: (h) => isLiveHost(h) }; // the live hosts: the one list in shared/sites.js

export function start(root) {
  const q = new URLSearchParams(location.search);
  const mock = !LIVE_HOST.test(location.hostname) && q.get('mock') === '1';
  let zone = 'UTC';
  try {
    zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {}
  const S = {
    plan: null,
    tracks: [],
    cohortName: '',
    zone,
    filter: q.get('filter') || 'all',
    wview: 'totals',
    page: 1,
    choices: { tracks: {}, skip: [], waitlistOrder: {} },
    step: 'preview',
    result: null,
    error: null,
    mock,
  };
  const cohortId = root.dataset.cohort || q.get('cohort') || '';
  // the disclosure rows stay as the reader left them across a re-render; open questions start open
  const open = new Set();
  let askedOpen = false;
  root.addEventListener(
    'toggle',
    (ev) => {
      const d = ev.target;
      if (!d?.matches?.('details[data-k]')) return;
      if (d.open) open.add(d.dataset.k);
      else open.delete(d.dataset.k);
    },
    true,
  );
  const draw = () => {
    const y = window.scrollY;
    const k = focusKey(root);
    if (!askedOpen && S.plan?.blocking) {
      open.add('problems');
      askedOpen = true;
    }
    if (q.get('open')) for (const x of q.get('open').split(',')) open.add(x);
    root.innerHTML = render(S);
    for (const d of root.querySelectorAll('details[data-k]')) d.open = open.has(d.dataset.k);
    window.scrollTo(0, y);
    refocus(root, k);
  };
  // the More menus close on a tap outside them and on Escape; Escape or the scrim also closes the confirm sheet
  document.addEventListener('click', (ev) => {
    for (const m of root.querySelectorAll('details.cm-more[open]')) if (!m.contains(ev.target)) m.open = false;
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    const m = root.querySelector('details.cm-more[open]');
    if (m) {
      m.open = false;
      m.querySelector('summary')?.focus();
      return;
    }
    if (S.step === 'confirm') {
      S.step = 'preview';
      draw();
      root.querySelector('[data-act="confirm"]')?.focus();
    }
  });

  // ---------- data: live or sample ----------
  let api;
  if (mock) {
    const M = JSON.parse(document.getElementById('imp-data')?.textContent || '{}');
    const st = q.get('state') || 'problems';
    S.tracks = M.tracks || [];
    S.cohortName = M.cohortName || '';
    const base = () => structuredClone(st === 'ready' || st === 'done' ? M.ready : st === 'empty' ? M.empty : M.problems);
    // the sample "server": a choice clears the problem it answers; nothing is written
    const apply = (plan, choices) => {
      for (const r of plan.rows) {
        if (choices.skip.includes(r.appId)) {
          r.action = 'skip';
          r.problems = [];
        } else if (choices.tracks[r.appId]) {
          r.trackId = choices.tracks[r.appId];
          r.action = r.sourceStatus === 'waitlist' ? 'waitlist' : 'member';
          r.status = r.sourceStatus === 'waitlist' ? 'Waiting' : r.role === 'facilitator' ? 'Invited' : 'Confirmed';
          r.problems = r.problems.filter((c) => c !== 'no-track');
        }
      }
      plan.problems = plan.problems.filter((p) => !p.appId || !(choices.skip.includes(p.appId) || (p.code === 'no-track' && choices.tracks[p.appId])));
      for (const [t, ids] of Object.entries(choices.waitlistOrder)) {
        plan.waitlist[t] = ids;
        ids.forEach((id, i) => {
          const r = plan.rows.find((x) => x.appId === id);
          if (r) r.rank = i + 1;
        });
      }
      plan.blocking = plan.problems.filter((p) => p.level === 'block').length;
      const n = (f) => plan.rows.filter(f).length;
      Object.assign(plan.counts, {
        participants: n((r) => r.action === 'member' && r.role === 'participant'),
        facilitators: n((r) => r.action === 'member' && r.role === 'facilitator'),
        waitlist: n((r) => r.action === 'waitlist'),
        skipped: n((r) => r.action === 'skip'),
      });
      return plan;
    };
    api = {
      preview: async (choices) => apply(base(), choices),
      run: async () => (st === 'busy' || st === 'changed' ? { ok: false, error: st } : { ok: true, written: { members: 4, waitlist: 2 }, kept: 0 }),
    };
    if (st === 'done') {
      S.step = 'done';
      S.result = { written: { members: 4, waitlist: 2 }, kept: 0 };
    }
    if (st === 'changed' || st === 'busy') S.error = st;
    if (q.get('confirm') === '1') S.step = 'confirm';
    if (st === 'loading') {
      draw();
      return;
    }
  } else {
    let mod = null;
    const fb = async () => {
      if (mod) return mod;
      const base = '/firebase/firebase-auth.js';
      const A = await import(/* @vite-ignore */ base);
      const [F, Fn] = await Promise.all([import(/* @vite-ignore */ `${A.SDK}/firebase-firestore.js`), import(/* @vite-ignore */ `${A.SDK}/firebase-functions.js`)]);
      mod = { A, F, Fn };
      return mod;
    };
    const call = async (name, data) => {
      const { A, Fn } = await fb();
      const fn = Fn.httpsCallable(Fn.getFunctions(A.app, 'asia-south1'), name, { timeout: 300000 });
      return (await fn(data)).data;
    };
    api = {
      cohort: async () => {
        const { A, F } = await fb();
        const s = await F.getDoc(F.doc(A.db, 'cohorts', cohortId));
        return s.exists() ? s.data() : null;
      },
      preview: async (choices) => {
        const r = await call('previewImport', { cohortId, choices });
        if (!r.ok) throw Object.assign(new Error(r.error), { code: r.error });
        return r;
      },
      run: (choices, digest) => call('runImport', { cohortId, choices, digest }),
    };
  }

  const fail = (e) => {
    const code = String(e?.code || e?.message || '').replace(/^functions\//, '');
    S.step = 'error';
    S.error = code || 'error';
    S.errorText =
      code === 'permission-denied'
        ? 'You need admin access, or the Manage people and Decide places powers for this cohort.'
        : code === 'unauthenticated'
          ? 'Sign in first.'
          : code === 'invalid-argument'
            ? 'Choose a cohort first.'
            : '';
    draw();
  };

  const refresh = async () => {
    try {
      S.plan = await api.preview(S.choices);
      if (S.step === 'error') S.step = 'preview';
      draw();
    } catch (e) {
      fail(e);
    }
  };

  // ---------- events ----------
  root.addEventListener('click', async (ev) => {
    if (ev.target.closest('[data-scrim]') && S.step === 'confirm') {
      S.step = 'preview';
      draw();
      root.querySelector('[data-act="confirm"]')?.focus();
      return;
    }
    const b = ev.target.closest('button[data-act]');
    if (!b || b.disabled) return;
    const act = b.dataset.act;
    const app = b.dataset.app;
    const track = b.dataset.track;
    if (act === 'filter') {
      S.filter = b.dataset.filter;
      S.page = 1;
      draw();
      root.querySelector(`[data-filter="${S.filter}"]`)?.focus();
      return;
    }
    if (act === 'wview') {
      S.wview = b.dataset.view;
      draw();
      root.querySelector(`[data-act="wview"][data-view="${S.wview}"]`)?.focus();
      return;
    }
    if (act === 'page') {
      S.page = Number(b.dataset.page) || 1;
      draw();
      return;
    }
    if (act === 'skip') {
      if (!S.choices.skip.includes(app)) S.choices.skip.push(app);
      return refresh();
    }
    if (act === 'up' || act === 'down') {
      const order = S.plan.waitlist[track] || [];
      S.choices.waitlistOrder[track] = moveInOrder(order, app, act);
      await refresh();
      root.querySelector(`[data-act="${act}"][data-app="${CSS.escape(app)}"]:not([disabled])`)?.focus();
      return;
    }
    if (act === 'reset-order') {
      delete S.choices.waitlistOrder[track];
      return refresh();
    }
    if (act === 'refresh') {
      S.error = null;
      S.step = 'preview';
      return refresh();
    }
    if (act === 'confirm') {
      S.step = 'confirm';
      draw();
      root.querySelector('[data-act="run"]')?.focus();
      return;
    }
    if (act === 'cancel') {
      S.step = 'preview';
      draw();
      root.querySelector('[data-act="confirm"]')?.focus();
      return;
    }
    if (act === 'run') {
      S.step = 'running';
      draw();
      try {
        const r = await api.run(S.choices, S.plan.digest);
        if (r.ok) {
          S.step = 'done';
          S.result = r;
          S.error = null;
          if (!mock) S.plan = await api.preview(S.choices);
        } else {
          S.step = 'preview';
          S.error = r.error;
          if (r.rows) S.plan = r; // 'changed' and 'problems' come back with the new plan
        }
        draw();
        root.querySelector('.imp-banner')?.focus?.();
      } catch (e) {
        fail(e);
      }
    }
  });
  root.addEventListener('change', (ev) => {
    const s = ev.target.closest('.pt-pick[data-pick="track"]');
    if (!s) return;
    if (s.value) S.choices.tracks[s.dataset.app] = s.value;
    else delete S.choices.tracks[s.dataset.app];
    refresh();
  });

  // ---------- first paint ----------
  draw();
  if (mock) return refresh();
  if (!cohortId) return fail({ code: 'invalid-argument' });
  api
    .cohort()
    .then((c) => {
      S.cohortName = c?.name || cohortId;
      S.tracks = Array.isArray(c?.tracks) ? c.tracks.map((t) => ({ id: t.id, name: t.name })) : [];
      return refresh();
    })
    .catch(fail);
}

const root = typeof document !== 'undefined' ? document.getElementById('imp-root') : null;
if (root) start(root);
