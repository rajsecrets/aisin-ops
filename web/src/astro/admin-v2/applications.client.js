// Applications (2.11): the browser part. Mounts into <div id="applications"> (applications.astro), follows the shell,
// and reuses the old admin's data calls unchanged (firebase/firebase-admin-db.js): watchApplications, watchCohorts,
// watchReviews (appReviews when the collection-group rule is not there), saveReview, moveSteps, setAssignees, listTeam,
// activity, logExport. Gate: an admin, or an operator with Review or Decide; the rules decide the rest.
//
// Review states (?mock=1, the old admin's sample, src/astro/admin/admin.mock.json; nothing written anywhere):
//   &as=operator|reviewer   the shell's operator: you review as Lina (a reviewer who can select)
//   &state=queue|all|decided  that segment       &state=open    the first application's sheet
//   &state=decide           the decide sheet      &state=assign  the reviewers sheet     &state=empty  no applications

import * as V from './applications.view.js';
import * as K from './inbox.kit.js';

// mockApi and liveApi are exported for the new Admin (admin-v3/applications.client.js), which draws the same data its own way
export async function mockApi(R, shell) {
  const D = (await import('../admin/admin.mock.json')).default;
  const team = V.MOCK_TEAM(D);
  const reviewer = shell?.me?.role !== 'admin';
  const me = reviewer ? { ...team[1], role: 'reviewer' } : team[0];
  // each sample cohort its own applicants, by the sidebar's ids (admin-v3/sample.applications.js, audit 25 Nov U59)
  const { sampleCohortApps } = await import('../admin-v3/sample.applications.js');
  const { apps, cohorts } = sampleCohortApps(R.state === 'empty' ? [] : V.hydrateMock(D), D.cohorts);
  return {
    me, team, apps, cohorts, now: new Date(`${D.now}:00+05:30`), mock: true,
    async save() { await K.wait(150); },
    async move(steps) { await K.wait(250); return { ok: steps.map((s) => s.id), failed: [] }; },
    async assign() { await K.wait(200); },
    async log(a) { return V.mockLog(a, team); },
    async logExport() {},
    watch() {},
  };
}

export async function liveApi() {
  const me = await K.liveMe();
  if (!me || !['admin', 'reviewer'].includes(me.role)) throw { code: 'no-access' };
  const DB = await import(/* @vite-ignore */ '/firebase/firebase-admin-db.js');
  const apps = [];
  const by = new Map();
  const cohorts = {};
  let team = [];
  if (me.role === 'admin') {
    try {
      const t = await DB.listTeam();
      team = (Array.isArray(t) ? t : t?.members || []).map((m) => ({ uid: m.uid, name: m.name || m.email || 'A team member', role: m.role }));
    } catch {
      team = [];
    }
  }
  if (!team.some((t) => t.uid === me.uid)) team.unshift({ uid: me.uid, name: me.name || me.email, role: me.role });
  return {
    me, team, apps, cohorts, now: new Date(), mock: false,
    watch(redraw, fail) {
      DB.watchCohorts((ch) => {
        for (const c of ch) if (c.type !== 'removed') cohorts[c.id] = { name: c.data.name || c.id, startDate: c.data.startDate || '', status: c.data.status || '', form: c.data.form || null };
        redraw();
      }, fail);
      DB.watchApplications((ch) => {
        for (const c of ch) {
          if (!/^[A-Za-z0-9_-]{1,200}$/.test(c.id)) continue;
          if (c.type === 'removed') {
            const i = apps.findIndex((a) => a.id === c.id);
            if (i >= 0) apps.splice(i, 1);
            by.delete(c.id);
            continue;
          }
          const a = Object.assign(by.get(c.id) || {}, V.fromDoc(c.id, c.data), { R: by.get(c.id)?.R || {} });
          if (!by.has(c.id)) {
            by.set(c.id, a);
            apps.push(a);
          }
        }
        redraw();
      }, fail);
      DB.watchReviews(me, (ch) => {
        for (const c of ch) {
          const a = by.get(c.appId);
          if (a && c.type !== 'removed') V.addReview(a, { id: c.id, ...c.data });
        }
        redraw();
      }, () => {});
    },
    save: (a, patch) => DB.saveReview(a.id, me, patch),
    // every read of one application this person may see (all of them once they gave their verdict)
    async reads(a) { for (const r of await DB.appReviews(a.id, me)) V.addReview(a, r); },
    move: (steps) => DB.moveSteps(steps, me),
    assign: (a, to) => DB.setAssignees([{ id: a.id, to }]),
    async log(a) {
      if (me.role !== 'admin') return [];
      const list = await DB.activity(a.id);
      return list.map((e) => ({ at: K.toDate(e.at), txt: e.action === 'status' ? `Moved to ${V.ST[V.norm(e.to)] || e.to}` : e.note || e.action }));
    },
    logExport: (n) => DB.logExport(n, me),
  };
}

export async function boot(root) {
  const R = K.reviewOf(location.search, location.hostname);
  const shell = await K.waitShell();
  if (!K.allowed(shell, ['review', 'decide'])) {
    root.innerHTML = K.gate('ap-h', 'Applications', 'You need the Review applications power for this. Ask an admin.');
    return;
  }
  let api;
  try {
    api = R.mock ? await mockApi(R, shell) : await liveApi();
  } catch (e) {
    root.innerHTML = K.gate('ap-h', 'Applications', e?.code === 'no-access' ? 'Reading applications needs an admin or reviewer account. Ask an admin.' : 'The applications could not load. Try again in a minute.');
    return;
  }
  const me = api.me;
  const openCohort = () => Object.entries(api.cohorts).find(([, c]) => c.status === 'open')?.[0] || 'all';
  const S = { seg: ['queue', 'all', 'decided'].includes(R.state) ? R.state : 'needs', q: '', cohort: openCohort(), track: '', status: '', sort: 'new', shown: V.PAGE };
  let sh = null;
  let cur = null;
  const vm = () => ({ apps: api.apps, S, me, cohorts: api.cohorts, now: api.now, shown: S.shown, admin: me.role === 'admin' });
  const draw = () => {
    const had = document.activeElement?.id === 'ap-q';
    root.innerHTML = V.renderList(vm());
    if (had) {
      const q = root.querySelector('#ap-q');
      q.focus();
      q.setSelectionRange(q.value.length, q.value.length);
    }
  };
  const isClosed = (a) => api.cohorts[a.cohort]?.status === 'closed';
  const list = () => V.listOf(api.apps, S, me);

  // ----- the application sheet -----
  const appVm = (a) => {
    const l = list();
    const i = l.findIndex((x) => x.id === a.id);
    return { me, team: api.team, closed: isClosed(a), cohorts: api.cohorts, next: l[i + 1] || null };
  };
  let notesTimer = null;
  const saveReview = async (a, patch) => {
    const was = JSON.parse(JSON.stringify(a.R[me.uid] || null));
    const r = (a.R[me.uid] ||= { scores: {}, rec: '', notes: '', name: me.name });
    if (patch.scores) r.scores = patch.scores;
    if ('recommendation' in patch) r.rec = patch.recommendation;
    if ('notes' in patch) r.notes = patch.notes;
    const say = sh?.el.querySelector('#ap-saved');
    if (say) say.textContent = 'Saving';
    try {
      await api.save(a, patch);
      if (say?.isConnected) say.textContent = 'Saved';
    } catch (e) {
      if (was) a.R[me.uid] = was;
      else delete a.R[me.uid];
      if (say?.isConnected) say.textContent = `Not saved (${e?.code || 'error'})`;
    }
  };
  const onAppAct = async (act, b) => {
    const a = cur;
    if (!a) return;
    if (act === 'score' || act === 'rec') {
      const r = a.R[me.uid] || { scores: {} };
      if (act === 'score') {
        const scores = { ...r.scores, [b.dataset.k]: Number(b.dataset.v) };
        for (const x of b.parentElement.children) x.setAttribute('aria-checked', String(x === b)), x.setAttribute('aria-pressed', String(x === b));
        await saveReview(a, { scores });
        const p = sh.el.querySelector('.kit-pad > p.cm-small');
        if (p) p.textContent = `Your score: ${V.fmt1(V.avg4(scores))}`;
      } else {
        for (const x of b.parentElement.children) x.setAttribute('aria-checked', String(x === b)), x.setAttribute('aria-pressed', String(x === b));
        await saveReview(a, { recommendation: b.dataset.v });
      }
      return;
    }
    if (act === 'next') {
      const n = appVm(a).next;
      if (n) {
        cur = n;
        sh.set(V.renderApp(n, appVm(n)));
        wireNotes();
      }
      return;
    }
    if (act === 'decide') {
      if (me.role !== 'admin') return move(a, 'shortlisted');
      return sub(V.renderDecide(a, me));
    }
    if (act === 'move') {
      const to = b.dataset.id;
      if (V.FINAL.includes(to)) return sub(V.renderConfirm(a, to), (x) => (x === 'confirm' ? move(a, to) : null));
      return move(a, to);
    }
    if (act === 'assign') {
      const picked = [...(a.assignedTo || [])];
      return sub(V.renderAssign(a, api.team, picked), async (x, _b, s2) => {
        if (x !== 'save-assign') return;
        const to = [...s2.el.querySelectorAll('input[data-uid]:checked')].map((i) => i.dataset.uid).slice(0, 2);
        const was = a.assignedTo;
        a.assignedTo = to;
        s2.close();
        try {
          await api.assign(a, to);
          K.toast(to.length ? `Reviewers saved for ${a.f}.` : 'Reviewers removed.');
        } catch (e) {
          a.assignedTo = was;
          K.toast(`Not saved (${e?.code || 'error'}).`);
        }
        reopen(a);
      });
    }
    if (act === 'history') {
      let log = [];
      try {
        log = (await api.log(a)).map((l) => ({ txt: l.txt, when: K.dTime(l.at) }));
      } catch {
        log = [];
      }
      return sub(V.renderHistory(a, log));
    }
  };
  // a second sheet over the first (the first closes, and comes back after)
  const sub = (html, onAct) => {
    const a = cur;
    sh?.close();
    const s2 = K.openSheet(html, {
      onAct: (x, b) => {
        if (x === 'cancel') return s2.close();
        if (x === 'move') return onAppAct('move', b);
        return onAct?.(x, b, s2);
      },
      onClose: () => {
        if (a && !sh) reopen(a);
      },
    });
    sh = null;
    return s2;
  };
  const move = async (a, to) => {
    const steps = V.pathTo(a.status, to, me);
    const from = a.status;
    if (steps) a.status = to;
    for (const d of document.querySelectorAll('dialog.kit-sheet')) d.close();
    if (!steps) return K.toast(`${a.f} cannot move to ${V.ST[to]} from here.`);
    const raw = a.raw || from;
    let prev = raw;
    const plan = steps.map((s) => {
      const st = { id: a.id, from: prev, to: s };
      prev = s;
      return st;
    });
    draw();
    let ok = true;
    for (const st of plan) {
      const r = await api.move([st]).catch((e) => ({ failed: [{ code: e?.code || 'error' }] }));
      if (r.failed?.length) {
        ok = false;
        K.toast(`Not moved (${r.failed[0].code}).`);
        break;
      }
    }
    if (!ok) {
      a.status = from;
      return draw();
    }
    a.raw = to;
    draw();
    K.toast(`${a.f} moved to ${V.ST[to]}.`, to === 'withdrawn' ? null : async () => {
      const back = V.pathTo(to, from, me);
      if (!back) return K.toast('That move cannot be undone here.');
      a.status = from;
      draw();
      let p = to;
      for (const s of back) {
        await api.move([{ id: a.id, from: p, to: s }]).catch(() => {});
        p = s;
      }
      a.raw = from;
      K.toast('Back where it was.');
    });
  };
  const wireNotes = () => {
    const ta = sh?.el.querySelector('#ap-notes');
    if (!ta) return;
    ta.addEventListener('input', () => {
      clearTimeout(notesTimer);
      const a = cur;
      notesTimer = setTimeout(() => saveReview(a, { notes: ta.value }), 700);
    });
  };
  const reopen = (a) => {
    cur = a;
    sh = K.openSheet(V.renderApp(a, appVm(a)), { onAct: onAppAct, wide: true, onClose: () => { sh = null; } });
    wireNotes();
  };

  // ----- the list -----
  root.addEventListener('input', (e) => {
    if (e.target.id !== 'ap-q') return;
    S.q = e.target.value;
    S.shown = V.PAGE;
    draw();
  });
  root.addEventListener('click', (e) => {
    const s = e.target.closest('[data-seg]');
    if (s) {
      S.seg = s.dataset.v;
      S.shown = V.PAGE;
      draw();
      root.querySelector(`[data-seg][data-v="${s.dataset.v}"]`)?.focus();
      return;
    }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    K.closeMenus(root);
    const act = b.dataset.act;
    if (act === 'open') return reopen(api.apps.find((a) => a.id === b.dataset.id));
    if (act === 'more-rows') {
      S.shown += V.PAGE;
      return draw();
    }
    if (act === 'clear') {
      Object.assign(S, { track: '', status: '', sort: 'new' });
      return draw();
    }
    if (act === 'emails') return location.assign(`/admin-v2/inbox${location.search}#emails`);
    if (act === 'export') {
      const l = list();
      K.downloadCsv(V.csvRows(l, me), `applications-${K.istKey(new Date())}.csv`);
      api.logExport(l.length).catch(() => {});
      return K.toast(`Exported ${K.plural(l.length, 'application')}.`);
    }
    if (act === 'filter') {
      const f = K.openSheet(V.renderFilter(S, api.cohorts), {
        onAct: (x) => {
          if (x === 'reset-filter') Object.assign(S, { cohort: openCohort(), track: '', status: '', sort: 'new' });
          else Object.assign(S, { cohort: f.el.querySelector('#f-co').value, track: f.el.querySelector('#f-tr').value, status: f.el.querySelector('#f-st').value, sort: f.el.querySelector('#f-so').value });
          S.shown = V.PAGE;
          f.close();
          draw();
        },
      });
    }
  });

  draw();
  api.watch?.(draw, (e) => {
    root.innerHTML = K.gate('ap-h', 'Applications', e?.code === 'permission-denied' ? 'Reading applications needs an admin or reviewer account. Ask an admin.' : 'The applications could not load. Try again in a minute.');
  });
  const first = list()[0] || api.apps[0];
  if (first && ['open', 'decide', 'assign'].includes(R.state)) {
    reopen(first);
    if (R.state === 'decide') onAppAct('decide');
    if (R.state === 'assign' && me.role === 'admin') onAppAct('assign');
  }
}
