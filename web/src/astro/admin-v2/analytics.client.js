// Analytics (2.11): the browser part. Mounts into <div id="analytics"> (analytics.astro) and reuses the old admin's
// calls (firebase/firebase-admin-db.js): loadAnalytics, countAccounts, watchApplications (submitted per day),
// watchCohorts (the cohort range), watchStatus and watchIncidents (the uptime check). Gate: an admin, or an operator
// with the Analytics power (off by default); the rules keep analyticsDaily to admins.
//
// Review states (?mock=1, the old admin's seeded series and applications, admin.mock.json):
//   &state=loading|empty|error   the three states       &state=down   the site down, with an ongoing incident
//   &state=chart|funnel|pages|sources|luma|status   that sheet open

import * as A from './applications.view.js';
import * as V from './analytics.view.js';
import * as K from './inbox.kit.js';

const SHEETS = ['chart', 'funnel', 'pages', 'sources', 'luma', 'numbers', 'counted', 'status'];

async function mockApi(R) {
  const D = (await import('../admin/admin.mock.json')).default;
  const now = new Date(`${D.now}:00+05:30`);
  const apps = A.hydrateMock(D);
  return {
    now, apps, cohort: { id: 'cohort-2', name: D.cohorts['cohort-2'].name, opensAt: '2026-09-01T00:00:00+05:30' }, mock: true,
    async load(r) {
      if (R.state === 'loading') return new Promise(() => {});
      if (R.state === 'error') throw { code: 'unavailable' };
      await K.wait(200);
      const empty = R.state === 'empty';
      const sub = (rr) => Object.values(V.submitsOf(apps.filter((a) => a.cohort === 'cohort-2'), rr.start, rr.end)).reduce((a, x) => a + x, 0);
      return { docs: empty ? [] : V.mockDocs(r), started: empty ? 0 : Math.round(sub(r) * 1.42), prevStarted: empty || !r.prev ? 0 : Math.round(sub(r.prev) * 1.4) };
    },
    watchStatus(cb) { cb(V.mockStatus(now, R.state === 'down')); },
  };
}

async function liveApi() {
  const me = await K.liveMe();
  if (!me || me.role !== 'admin') throw { code: 'permission-denied' };
  const DB = await import(/* @vite-ignore */ '/firebase/firebase-admin-db.js');
  const apps = [];
  const api = {
    now: new Date(), apps, cohort: null, mock: false,
    watchApps(redraw) {
      DB.watchCohorts((ch) => {
        const open = ch.find((c) => c.type !== 'removed' && c.data.status === 'open');
        if (open) api.cohort = { id: open.id, name: open.data.name || open.id, opensAt: K.toDate(open.data.opensAt) };
        redraw();
      }, () => {});
      const by = new Map();
      DB.watchApplications((ch) => {
        for (const c of ch) if (c.type !== 'removed' && !by.has(c.id)) { const a = A.fromDoc(c.id, c.data); by.set(c.id, a); apps.push(a); }
        redraw(true);
      }, () => {});
    },
    async load(r) {
      const from = r.prev ? r.prev.start : r.start;
      const [docs, started, prevStarted] = await Promise.all([
        DB.loadAnalytics(from, r.end),
        DB.countAccounts(new Date(V.keyMs(r.start)), new Date(V.keyMs(r.end) + 864e5)).catch(() => null),
        r.prev ? DB.countAccounts(new Date(V.keyMs(r.prev.start)), new Date(V.keyMs(r.start))).catch(() => null) : Promise.resolve(null),
      ]);
      return { docs, started, prevStarted };
    },
    watchStatus(cb) {
      const s = { st: null, inc: [] };
      DB.watchStatus((st) => { s.st = st; cb({ ...s }); }, () => {});
      DB.watchIncidents((inc) => { s.inc = inc; cb({ ...s }); }, () => {});
    },
  };
  return api;
}

export async function boot(root) {
  const R = K.reviewOf(location.search, location.hostname);
  const shell = await K.waitShell();
  if (!K.allowed(shell, ['analytics'])) {
    root.innerHTML = K.gate('an-h', 'Analytics', 'You need the Analytics power for this. Ask an admin.');
    return;
  }
  let api;
  try {
    api = R.mock ? await mockApi(R) : await liveApi();
  } catch (e) {
    root.innerHTML = K.gate('an-h', 'Analytics', e?.code === 'permission-denied' ? 'Analytics is for admins. Ask an admin for access.' : 'Analytics could not load. Try again in a minute.');
    return;
  }
  const S = { range: '30', state: 'loading', D: null, status: null, err: '', src: 'sources', key: '' };
  const inCohort = () => (api.cohort ? api.apps.filter((a) => a.cohort === api.cohort.id) : api.apps);
  const range = () => {
    if (S.range === 'cohort' && !api.cohort) S.range = '30';
    const first = inCohort().map((a) => K.istKey(a.at)).sort()[0];
    return V.rangeOf(S.range, api.now, api.cohort, first);
  };
  const vm = () => ({ D: S.D, state: S.state, range: S.range, cohort: api.cohort, status: S.status, mock: api.mock, now: api.now, err: S.err, src: S.src });
  const draw = () => {
    const f = document.activeElement?.closest?.('[data-seg]');
    root.innerHTML = V.renderPage(vm());
    if (f) root.querySelector(`[data-seg="${f.dataset.seg}"][data-v="${f.dataset.v}"]`)?.focus();
  };
  const load = async () => {
    const r = range();
    const key = [S.range, r.start, r.end].join('|');
    S.key = key;
    S.state = 'loading';
    draw();
    try {
      const x = await api.load(r);
      if (S.key !== key) return;
      const submits = V.submitsOf(inCohort(), r.prev ? r.prev.start : r.start, r.end);
      S.D = V.shape(r, x.docs, submits, x.started, x.prevStarted);
      S.state = S.D.any ? 'normal' : 'empty';
    } catch (e) {
      if (S.key !== key) return;
      S.state = 'error';
      S.err = e?.code || 'error';
    }
    draw();
  };
  let sh = null;
  const open = (kind) => {
    if (!S.D || (S.state !== 'normal' && kind !== 'status' && kind !== 'counted')) return;
    sh = K.openSheet(V.renderSheet(kind, vm()), { wide: true, onClose: () => { sh = null; } });
    sh.el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-seg="src"]');
      if (!b) return;
      S.src = b.dataset.v;
      sh.set(V.renderSheet('sources', vm()));
      sh.el.querySelector(`[data-seg="src"][data-v="${S.src}"]`)?.focus();
    });
  };
  root.addEventListener('click', (e) => {
    const sg = e.target.closest('[data-seg="range"]');
    if (sg) {
      if (sg.dataset.v !== S.range) {
        S.range = sg.dataset.v;
        load();
      }
      return;
    }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    K.closeMenus(root);
    const act = b.dataset.act;
    if (act === 'retry') return load();
    if (act === 'csv' && S.D) {
      K.downloadCsv(V.csvRows(S.D), `analytics-${S.D.r.start}-to-${S.D.r.end}.csv`);
      return K.toast('Analytics downloaded.');
    }
    if (SHEETS.includes(act)) open(act);
  });
  api.watchStatus((s) => {
    S.status = s;
    if (S.state !== 'loading') draw();
  });
  let again = null;
  api.watchApps?.((apps) => {
    if (!apps) return draw();
    clearTimeout(again);
    again = setTimeout(load, 400); // the submitted counts come from the applications
  });
  await load();
  if (SHEETS.includes(R.state)) open(R.state);
}
