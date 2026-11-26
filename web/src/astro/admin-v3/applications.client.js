// The new Admin (v3), Applications, in the browser. Mounts into <div id="applications"> (applications.astro), inside the
// Apple frame (layouts/AdminApple.astro). The data and the saves are admin v2's, unchanged: mockApi and liveApi from
// admin-v2/applications.client.js (watchApplications, watchCohorts, watchReviews, saveReview, moveSteps; the rules decide),
// and admin v2's status machine (pathTo). Only the drawing (applications.view.js) and the taps are new:
//   the page is the shared compact table (every row); a click on a row opens the application in the side peek, which
//   floats over the right (parts/peek.js); J and K move to the next one; the arrow keys walk the rows
//   the tabs To review, Shortlisted, All switch the list (?seg=); Decisions opens /admin-v3/decisions
//   Shortlist moves at once, with Undo; Waitlist and Decline ask first, then Undo
//   Your score: the four marks of admin v2's rubric, each saved at once as itself (the same call as admin v2)
//   a cohort with no applications yet shows the Applications switch in the reading pane
//   the power check runs again on every cohort change in the sidebar; a cohort the person has no power in shows the gate
//   one move at a time (a double click moves one person); a note is kept across a redraw and saved after a short pause
//
// Review states (localhost and the test host only, as admin v2): ?mock=1 the old admin's sample (nothing written)
//   &as=operator            you review as a reviewer
//   &seg=needs|shortlisted|all   that tab
//   &state=empty            no applications (the switch shows, for the shell's sample cohort)
//   &state=switch-notset|switch-scheduled|switch-closing|switch-closed   the switch in that state
//   &state=decided          every sample application has a decision (with &cohortstatus=Onboarding the Next line shows)
//   &cohortstatus=Onboarding|Running|...   the sample cohort in that status (nextstep.js; review mode only)

import { esc } from '../../static/esc.js';
import { addDaysInZone } from '../../../../shared/time.js';
import { avg4, csvRows, fmt1, pathTo } from '../admin-v2/applications.view.js';
import { liveApi, mockApi } from '../admin-v2/applications.client.js';
import * as K from '../admin-v2/inbox.kit.js';
import * as NS from './nextstep.js';
import { upgradeFaces } from './parts/face.js';
import { bindMenu, copyWithToast } from '../ui/ctx.js';
import { PHONE_MEDIA } from '../ui/phone.js';
import { mountPeek } from './parts/peek.js';
import { mountTable, nextSort } from './parts/table.js';
import * as V from './applications.view.js';
import { tabHrefs } from './applications.view.js';
import { liveSwitchApi, mockSwitchApi, mountSwitch } from './applications.switch.client.js';
import { emptyIntroHtml, useEscape as useEscapeSwitch } from './applications.switch.view.js';
import { openAlert, openMenu, showToast } from './applications.ui.js';
import { mountLadder } from './applications.ladder.client.js';

const DAY = 864e5;
export const TAB_KEYS = [...V.LIST_TABS];
export { tabHrefs };

/** The review sample's cohort for a switch state (the shell's sample record, moved into that state). */
export function mockSwitchCohort(c, state, now, zone, addDays) {
  const r = { ...c, status: 'Applications open' };
  if (state === 'switch-notset') return { ...r, status: 'Planning', openAt: null, closeAt: null };
  if (state === 'switch-scheduled') return { ...r, openAt: addDays(now, 5, zone), closeAt: addDays(now, 26, zone) };
  if (state === 'switch-closing') return { ...r, openAt: addDays(now, -20, zone), closeAt: now + 2 * DAY };
  if (state === 'switch-closed') return { ...r, openAt: addDays(now, -30, zone), closeAt: addDays(now, -2, zone) };
  return r;
}

export async function boot({ root = document.getElementById('applications') } = {}) {
  V.useEscape(esc);
  NS.useEscape(esc);
  const R = K.reviewOf(location.search, location.hostname);
  root.innerHTML = V.renderLoading();
  const shell = await K.waitShell();
  if (!K.allowed(shell, ['review', 'decide'])) {
    root.innerHTML = V.renderGate('You need the Review applications power for this. Ask an admin.');
    return;
  }
  let api;
  try {
    api = R.mock ? await mockApi(R, shell) : await liveApi();
  } catch (e) {
    root.innerHTML = V.renderGate(e?.code === 'no-access' ? 'Reading applications needs an admin or reviewer account. Ask an admin.' : 'The applications could not load. Try again in a minute.');
    return;
  }
  const switchState = R.mock && /^switch/.test(R.state || '') ? R.state : null;
  if (switchState) api.apps.length = 0;
  // a new organisation (the frame has no cohort at all): the sample's applications are not shown, the empty page is
  if (api.mock && !(shell?.cohorts || []).length) api.apps.length = 0;
  // review only: every sample application decided, so the Next line can be looked at
  if (R.mock && R.state === 'decided') api.apps.forEach((a, i) => { a.status = ['accepted', 'waitlist', 'rejected'][i % 3]; });
  const me = api.me;
  const zone = shell?.org?.homeZone || K.TZ;
  const now = () => (api.mock ? +api.now : Date.now());
  const openCohort = () => Object.entries(api.cohorts).find(([, c]) => c.status === 'open')?.[0] || 'all';
  // the cohort chosen in the sidebar; the review sample has its own cohorts, so its open one stands in there
  let sc = shell?.cohort || null;
  const sampleHas = (id) => api.apps.some((a) => a.cohort === id);
  // the sample stands in for a sidebar cohort it has no rows for, except a new cohort (Planning): that one shows its
  // own empty page and the switch, as on the site (first-run test: the switch was only reachable with ?state=switch-)
  const isNew = (c) => /^planning$/i.test(String(c?.status || ''));
  const cohortOf = () => (sc?.id && (!api.mock || sampleHas(sc.id) || switchState || R.state === 'empty' || isNew(sc)) ? sc.id : openCohort());
  const S = { q: '', cohort: cohortOf(), track: '', status: '', sort: 'new' };
  const F = { ...V.NO_FILTER }; // the Filter sheet: applying as, score, reviewer
  const team = api.team || [];
  const seg = new URLSearchParams(location.search).get('seg');
  // live: the switch waits for the first answers of the watches, so it never shows for a moment before the list
  const ui = { tab: TAB_KEYS.includes(seg) ? seg : 'needs', sel: new URLSearchParams(location.search).get('app') || null, saved: '', heard: api.mock ? 2 : 0,
    sort: null, open: { notes: false, more: false, history: false }, log: null, allLog: false };
  const hrefsNow = () => tabHrefs(R.live ? `?${new URLSearchParams({ ...(sc?.id ? { cohort: sc.id } : {}) })}` : location.search);
  let hrefs = hrefsNow();

  // the toolbar's part: after the title and the cohort's name (the frame's #ax-sub)
  const doc = root.ownerDocument;
  const sub = doc.getElementById('ax-sub');
  let bar = doc.getElementById('ap-bar');
  if (!bar) {
    bar = doc.createElement('div');
    bar.id = 'ap-bar';
    bar.className = 'ap-bar';
    (sub || doc.querySelector('.ax-bar'))?.after(bar);
  }
  // the name follows the cohort chosen in the sidebar (the review sample has its own cohort names, never shown)
  const cohortName = () => (sc?.name ? sc.name : S.cohort && S.cohort !== 'all' ? api.cohorts[S.cohort]?.name || '' : 'All cohorts');
  // the power check, run at the start and again on every cohort change (the shell's can() reads the chosen cohort)
  const mayHere = () => K.allowed(window.aisinShell || shell, V.REVIEW_POWERS);
  let gated = false;
  const guard = V.tapGuard();

  // the Applications switch, made once and moved into the pane when the cohort has no applications yet
  let swHost = null;
  const switchHost = () => {
    if (swHost || !sc) return swHost;
    swHost = doc.createElement('div');
    swHost.className = 'ap-switch';
    let rec = { ...sc };
    if (switchState) rec = mockSwitchCohort(sc, switchState, now(), zone, addDaysInZone);
    // the switch shows only while this cohort has no applications here, so its count is that, never a stale record count
    const count = api.apps.filter((a) => a.cohort === sc.id).length;
    mountSwitch(swHost, {
      cohort: rec,
      zone: shell?.org?.homeZone || null,
      canAct: me.role === 'admin' && shell?.me?.role === 'admin',
      count,
      others: shell?.cohorts || [],
      now,
      esc,
      api: api.mock ? mockSwitchApi(rec, zone, now) : liveSwitchApi(),
    });
    return swHost;
  };

  // the Next line (nextstep.js): every application of this cohort has a decision and the letters went out. Only for the
  // cohort the sidebar has chosen, whose status it is; a review stand-in status (?cohortstatus=) stands for the sample cohort.
  const reviewStatus = NS.reviewStatus(location.search, location.hostname);
  const nextLine = () => {
    if (!S.cohort || S.cohort === 'all' || (!reviewStatus && sc?.id !== S.cohort)) return null;
    const mine = api.apps.filter((x) => x.cohort === S.cohort).map((x) => x.status);
    return NS.nextNote('applications', { status: NS.statusNow(window.aisinShell?.cohort || sc, reviewStatus), applications: NS.decisionCounts(mine), shell: window.aisinShell || shell || null });
  };

  const closedOf = (a) => api.cohorts[a?.cohort]?.status === 'closed';
  const rows = () => V.rowsOf(api.apps, ui.tab, S, me, F);
  // the open application: the one in the peek (none while the peek is shut)
  const selected = () => rows().find((a) => a.id === ui.sel) || api.apps.find((a) => a.id === ui.sel) || null;
  const shown = () => (peek.isOpen ? selected() : null);
  const pane = () => peek.el;

  // the side peek: the reading pane of one application (paneHtml), floating over the right
  const peek = mountPeek({
    label: 'Application',
    keys: () => [...root.querySelectorAll('tr[data-row]')].map((r) => r.getAttribute('data-row')),
    render: (id) => {
      if (id !== ui.sel) {
        flushNotes();
        ui.log = null;
        ui.allLog = false;
        ui.saved = '';
      }
      ui.sel = id;
      const a = selected();
      return a ? V.paneHtml(a, { me, zone, closed: closedOf(a), saved: ui.saved, team, open: ui.open, log: ui.log, allLog: ui.allLog, status: true }) : '<p class="ap-empty">This application is not in the list any more.</p>';
    },
    onShow: () => {
      const nt = pane().querySelector('#ap-notes');
      if (nt && ui.draft && ui.draft.id === ui.sel) nt.value = ui.draft.text;
      upgradeFaces(pane());
      bar.innerHTML = V.barHtml({ tab: ui.tab, counts: V.countsOf(api.apps, S, me), hrefs, sel: shown(), me, closed: closedOf(shown()) });
      if (ui.open.history && ui.log == null) loadLog();
    },
    onClose: () => {
      flushNotes();
      bar.innerHTML = V.barHtml({ tab: ui.tab, counts: V.countsOf(api.apps, S, me), hrefs, sel: null, me, closed: false });
    },
    doc,
  });
  peek.el.classList.add('apx-peek');

  const draw = () => {
    if (gated) return;
    const ae = doc.activeElement;
    const keep = { pane: pane().querySelector('.pt-pk-body')?.scrollTop || 0, row: ae?.matches?.('tr[data-row]') ? ae.getAttribute('data-row') : null };
    const a = shown();
    const inCohort = api.apps.some((x) => S.cohort === 'all' || x.cohort === S.cohort);
    const ready = ui.heard >= 2;
    const showSwitch = ready && !inCohort && !!sc && S.cohort === sc.id;
    // no applications in this cohort, or no cohort at all: one true sentence and the next step, never an empty table
    // head under "Every application here has two reviews" (first-run test 25 Nov 2026)
    const noneYet = ready && !inCohort && (!sc || S.cohort === sc.id);
    useEscapeSwitch(esc);
    const intro = noneYet ? emptyIntroHtml({ cohortName: sc?.name || '', newCohortHref: '/admin-v3/settings#cohort-new', formsHref: R.mock ? '/forms/?mock=1' : '/forms/', canAct: me.role === 'admin' }) : '';
    const n0 = ae?.id === 'ap-notes' ? [ae.selectionStart, ae.selectionEnd] : null;
    const q0 = ae?.id === 'ap-q' ? [ae.selectionStart, ae.selectionEnd] : null;
    root.innerHTML = V.renderPage({ allRows: ui.allRows, apps: api.apps, tab: ui.tab, S, F, me, team, now: now(), zone, sort: ui.sort, active: a?.id || null, phone: !!globalThis.matchMedia?.(PHONE_MEDIA).matches, emptyPane: noneYet ? `${intro}${showSwitch ? '<div id="ap-switch-slot"></div>' : ''}` : ready ? '' : V.renderLoading() });
    if (showSwitch) root.querySelector('#ap-switch-slot')?.replaceWith(switchHost());
    bar.innerHTML = V.barHtml({ tab: ui.tab, counts: V.countsOf(api.apps, S, me), hrefs, sel: a, me, closed: closedOf(a) });
    // a phone: the tabs sit under the large title in the page; anywhere else they go back to the toolbar
    const segSlot = root.querySelector('#ap-segslot');
    if (segSlot) segSlot.append(bar);
    else if (!bar.isConnected || root.contains(bar)) (sub || doc.querySelector('.ax-bar'))?.after(bar);
    if (sub) sub.textContent = cohortName();
    NS.putNext(root, nextLine());
    upgradeFaces(root);
    if (keep.row) root.querySelector(`tr[data-row="${CSS.escape(keep.row)}"]`)?.focus({ preventScroll: true });
    if (peek.isOpen) {
      peek.refresh();
      const body = pane().querySelector('.pt-pk-body');
      if (body) body.scrollTop = keep.pane;
    }
    // a half written note is put back as it was typed, with the cursor where it was
    const nt = pane().querySelector('#ap-notes');
    if (nt && ui.draft && ui.draft.id === ui.sel) nt.value = ui.draft.text;
    if (nt && n0) { nt.focus({ preventScroll: true }); try { nt.setSelectionRange(n0[0], n0[1]); } catch {} }
    if (q0) { const q = root.querySelector('#ap-q'); if (q) { q.focus({ preventScroll: true }); try { q.setSelectionRange(q0[0], q0[1]); } catch {} } }
  };
  // History is read when its row opens, and again when another application is opened with the row still open
  const loadLog = async () => {
    const a = selected();
    if (!a) return;
    try {
      const l = (await api.log(a)) || [];
      if (selected()?.id !== a.id) return;
      ui.log = [...l].sort((x, y) => +new Date(y.at || 0) - +new Date(x.at || 0)).map((x) => ({ txt: x.txt || '', when: x.at ? V.whenLog(new Date(x.at), zone) : '' }));
    } catch {
      ui.log = [];
    }
    draw();
  };
  const select = (id, focus = true) => {
    flushNotes();
    const row = root.querySelector(`tr[data-row="${CSS.escape(id)}"]`);
    peek.open(id, row);
    if (!focus) row?.focus({ preventScroll: true });
  };

  // ----- the score -----
  // one mark, saved as admin v2 saves it: the reviewer's scores with this one mark changed (api.save, saveReview)
  const saveScore = async (a, k, n) => {
    const was = JSON.parse(JSON.stringify(a.R[me.uid] || null));
    const r = (a.R[me.uid] ||= { scores: {}, rec: '', notes: '', name: me.name });
    const patch = { scores: V.scoresWith(r.scores, k, n) };
    r.scores = patch.scores;
    for (const b of pane().querySelectorAll(`[data-score][data-k="${CSS.escape(k)}"]`)) {
      const on = Number(b.dataset.score) === n;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    }
    const avg = pane().querySelector('#ap-avg');
    if (avg) avg.textContent = fmt1(avg4(r.scores)) || 'Not yet';
    const say = (t) => {
      ui.saved = t;
      const el = pane().querySelector('#ap-saved');
      if (el) el.textContent = t;
    };
    say('Saving');
    try {
      await api.save(a, patch);
      say('Saved');
    } catch (e) {
      if (was) a.R[me.uid] = was;
      else delete a.R[me.uid];
      say(`Not saved (${e?.code || 'error'})`);
      draw();
    }
  };

  // ----- reading on a phone: "Your ladder" (PHONE-PLAN.md section 13, applications.ladder.*) -----
  // Read and keep a line, place the person on one of the four steps of the existing verdict, side by side with your
  // last one there, and the ten on your ladder. The saves go through the same call as the marks (api.save, saveReview),
  // written on this phone first (ui/queue.js). The screen covers the tabs (a focus screen); Close or Esc leaves it.
  const ladder = mountLadder({
    doc,
    api,
    me,
    queue: () => {
      const q = V.queueOf(api.apps, S, me, F);
      return { todo: q.todo.map((x) => x.id), done: q.done, all: q.all };
    },
    cohort: () => S.cohort,
    cohortName: () => cohortName(),
    closedOf,
    onClose: () => draw(),
  });
  const openRead = (id, back) => ladder.open(id, back);
  const closeRead = () => ladder.close();

  // ----- a move (admin v2's move, step by step through the status machine, with Undo) -----
  const runSteps = async (a, from, to) => {
    const steps = pathTo(from, to, me);
    if (!steps || !mayHere()) return false;
    let prev = a.raw || from;
    for (const s of steps) {
      const r = await api.move([{ id: a.id, from: prev, to: s }]).catch((e) => ({ failed: [{ code: e?.code || 'error' }] }));
      if (r?.failed?.length) {
        showToast(V.toastHtml(`Not moved (${r.failed[0].code}).`));
        return false;
      }
      prev = s;
    }
    return true;
  };
  const move = async (a, to) => {
    const from = a.status;
    if (!pathTo(from, to, me)) return showToast(V.toastHtml(`${a.name} cannot move there from here.`));
    if (!guard.start()) return; // one move at a time: a second tap while this runs, or within 400 ms, does nothing
    try {
      const l = rows();
      const i = l.findIndex((x) => x.id === a.id);
      const next = l[i + 1] || l[i - 1] || null;
      a.status = to;
      draw();
      if (peek.isOpen && !rows().some((x) => x.id === a.id) && next) peek.open(next.id);
      if (!(await runSteps(a, from, to))) {
        a.status = from;
        ui.sel = a.id;
        return draw();
      }
      a.raw = to;
      // Undo is offered only when the status machine has a way back from here
      const back = V.undoable(from, to, me);
      showToast(V.toastHtml(`${a.name} ${V.DONE_WORD[to] || 'moved'}.`, back), back ? async () => {
        if (!guard.start()) return;
        try {
          a.status = from;
          ui.sel = a.id;
          draw();
          if (await runSteps(a, to, from)) {
            a.raw = from;
            showToast(V.toastHtml('Back where it was.'));
          } else {
            a.status = to;
            draw();
          }
        } finally {
          guard.end();
        }
      } : null);
    } finally {
      guard.end();
    }
  };

  // ----- your recommendation and notes (the same save as the marks), the Filter sheet, the reviewers -----
  // the page keeps a reviewer's recommendation as `rec`; the save (firebase-admin-db.js saveReview) and the rules call it
  // `recommendation`. Sending `rec` was dropped without an error, so the screen said Saved and nothing was kept.
  const toSave = ({ rec, ...rest }) => (rec === undefined ? rest : { ...rest, recommendation: rec });
  const saveMine = async (a, patch, redraw) => {
    const was = JSON.parse(JSON.stringify(a.R[me.uid] || null));
    const r = (a.R[me.uid] ||= { scores: {}, rec: '', notes: '', name: me.name });
    Object.assign(r, patch);
    if (redraw) draw();
    // the recommendation says Saved beside the marks (where it sits); a note says it under the note
    const say = (t) => {
      if (patch.rec !== undefined) ui.saved = t;
      const el = pane().querySelector(patch.rec !== undefined ? '#ap-saved' : '#ap-nsaved');
      if (el) el.textContent = t;
    };
    say('Saving');
    try {
      await api.save(a, toSave(patch));
      say('Saved');
    } catch (e) {
      if (was) a.R[me.uid] = was;
      else delete a.R[me.uid];
      draw();
      say(`Not saved (${e?.code || 'error'})`);
    }
  };
  // a note being typed: kept as a draft by the application it belongs to, saved after a short pause and on leaving the field
  let nT = 0;
  const flushNotes = async () => {
    clearTimeout(nT);
    const d = ui.draft;
    if (!d || d.saving) return;
    const a = api.apps.find((x) => x.id === d.id);
    if (!a || (a.R[me.uid]?.notes || '') === d.text) {
      if (ui.draft === d) ui.draft = null;
      return;
    }
    d.saving = true;
    await saveMine(a, { notes: d.text }, false);
    d.saving = false;
    // saved: the draft is no longer needed, unless more was typed meanwhile (the next flush saves that)
    if (ui.draft === d && (a.R[me.uid]?.notes || '') === d.text) ui.draft = null;
  };
  const openFilter = () =>
    openAlert(V.filterHtml({ S, F, tab: ui.tab, team, me }), (answer, _b, al) => {
      if (answer === 'reset') {
        Object.assign(F, V.NO_FILTER);
        Object.assign(S, { track: '', status: '', sort: 'new' });
      } else if (answer === 'ok') {
        const v = (id) => al.el.querySelector(`#${id}`)?.value ?? null;
        S.track = v('ap-f-track') ?? S.track;
        F.as = v('ap-f-as') ?? F.as;
        F.score = v('ap-f-score') ?? F.score;
        F.reviewer = v('ap-f-reviewer') ?? F.reviewer;
        if (v('ap-f-status') != null) S.status = v('ap-f-status');
        S.sort = v('ap-f-sort') || 'new';
      } else return;
      al.close();
      draw();
    });
  const openAssign = () => {
    const a = selected();
    if (!a || me.role !== 'admin') return;
    openAlert(V.assignHtml(a, team, a.assignedTo || []), async (answer, b, al) => {
      if (answer !== 'ok') {
        // ticking: no more than two; the others grey out, as the sheet says
        return;
      }
      const to = [...al.el.querySelectorAll('input[data-uid]:checked')].map((i) => i.dataset.uid).slice(0, 2);
      const was = a.assignedTo || [];
      b?.setAttribute('aria-busy', 'true');
      try {
        await api.assign(a, to);
        a.assignedTo = to;
        al.close();
        draw();
        showToast(V.toastHtml(to.length ? 'Reviewers saved.' : 'No reviewers now.'));
      } catch (e) {
        a.assignedTo = was;
        b?.removeAttribute('aria-busy');
        showToast(V.toastHtml(`Not saved (${e?.code || 'error'}).`));
      }
    }).el.addEventListener('change', (e) => {
      const box = e.currentTarget.querySelectorAll('input[data-uid]');
      const n = [...box].filter((i) => i.checked).length;
      for (const i of box) i.disabled = !i.checked && n >= 2;
    });
  };
  const askMove = (a, to) => {
    const act = V.ACTS.find((x) => x.to === to);
    if (!act?.asks) return move(a, to);
    openAlert(V.alertHtml(a, to), (answer, _b, al) => {
      if (answer !== 'ok') return;
      al.close();
      move(a, to);
    });
  };

  // ----- taps -----
  mountTable(root, {
    onRow: (id) => select(id),
    // right click a row (owner rule 9): read it, or copy the email (never by clicking the name outside Email)
    menu: (id) => {
      const a = api.apps.find((x) => x.id === id);
      return [{ key: 'open', label: 'Read the application' }, ...(a?.email ? [{ key: 'email', label: 'Copy email' }] : [])];
    },
    onMenu: (key, id) => {
      if (key === 'open') return select(id);
      const a = api.apps.find((x) => x.id === id);
      if (key === 'email' && a?.email) copyWithToast(a.email, 'Copied the email');
    },
    onSort: (k) => {
      ui.sort = nextSort(ui.sort, k);
      draw();
      root.querySelector(`[data-sort="${CSS.escape(k)}"]`)?.focus();
    },
  });
  // the phone rows: a tap reads that person; Start reading begins your queue; right click or a long press has the menu
  const phoneMq = globalThis.matchMedia?.(PHONE_MEDIA) || null;
  phoneMq?.addEventListener?.('change', () => {
    if (!phoneMq.matches) closeRead();
    draw();
  });
  root.addEventListener('click', (e) => {
    const r = e.target.closest('[data-read]');
    if (r) return openRead(r.dataset.read, r);
    const s = e.target.closest('[data-read-start]');
    if (s && !s.disabled) openRead(null, s);
    if (e.target.closest('[data-show-all]')) {
      ui.allRows = true;
      draw();
    }
  });
  bindMenu(
    root,
    '.apx-r[data-ctx="row"]',
    (el) => {
      const a = api.apps.find((x) => x.id === el.dataset.read);
      return [{ key: 'open', label: 'Read the application' }, ...(a?.email ? [{ key: 'email', label: 'Copy email' }] : [])];
    },
    (key, el) => {
      if (key === 'open') return openRead(el.dataset.read, el);
      const a = api.apps.find((x) => x.id === el.dataset.read);
      if (key === 'email' && a?.email) copyWithToast(a.email, 'Copied the email');
    },
    { doc },
  );
  const onPaneClick = (e) => {
    const s = e.target.closest('[data-score]');
    if (s && !s.disabled) {
      const a = selected();
      if (a && s.dataset.k) saveScore(a, s.dataset.k, Number(s.dataset.score));
      return;
    }
    const f = e.target.closest('[data-fold]');
    if (f) {
      const k = f.dataset.fold;
      if (!(k in ui.open)) return;
      ui.open[k] = !ui.open[k];
      draw();
      pane().querySelector(`[data-fold="${CSS.escape(k)}"]`)?.focus({ preventScroll: true });
      if (k === 'history' && ui.open.history && ui.log == null) loadLog();
      return;
    }
    const rec = e.target.closest('[data-rec]');
    if (rec && !rec.disabled) {
      const a = selected();
      if (a) saveMine(a, { rec: (a.R[me.uid]?.rec || '') === rec.dataset.rec ? '' : rec.dataset.rec }, true);
      return;
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'filter') return openFilter();
    if (act === 'clear') {
      Object.assign(F, V.NO_FILTER);
      Object.assign(S, { track: '', status: '', sort: 'new' });
      return draw();
    }
    if (act === 'all-history') {
      ui.allLog = true;
      return draw();
    }
    if (act === 'assign') return openAssign();
  };
  root.addEventListener('click', onPaneClick);
  pane().addEventListener('click', onPaneClick);
  // search as you type; your notes save after a short pause and when you leave the field
  let qT = 0;
  const onInput = (e) => {
    if (e.target.id === 'ap-notes') {
      const id = e.target.closest('.ap-read')?.dataset.id;
      if (!id) return;
      ui.draft = { id, text: e.target.value.slice(0, 4000) };
      clearTimeout(nT);
      nT = setTimeout(flushNotes, 800);
      return;
    }
    if (e.target.id !== 'ap-q') return;
    S.q = e.target.value;
    clearTimeout(qT);
    qT = setTimeout(draw, 160);
  };
  root.addEventListener('input', onInput);
  pane().addEventListener('input', onInput);
  root.addEventListener('submit', (e) => e.preventDefault());
  pane().addEventListener('submit', (e) => e.preventDefault());
  const onChange = (e) => {
    if (e.target.id !== 'ap-notes') return;
    const id = e.target.closest('.ap-read')?.dataset.id;
    if (!id) return;
    ui.draft = { id, text: e.target.value.slice(0, 4000) };
    flushNotes();
  };
  root.addEventListener('change', onChange);
  pane().addEventListener('change', onChange);
  bar.addEventListener('click', (e) => {
    const t = e.target.closest('a[data-tab]');
    if (t && TAB_KEYS.includes(t.dataset.tab) && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
      e.preventDefault();
      ui.tab = t.dataset.tab;
      peek.close();
      ui.sel = null;
      ui.sort = null;
      ui.log = null;
      history.replaceState(null, '', t.getAttribute('href'));
      draw();
      bar.querySelector(`[data-tab="${CSS.escape(ui.tab)}"]`)?.focus();
      return;
    }
    const more = e.target.closest('[data-act="more"]');
    if (more) {
      const a = shown();
      const l = rows();
      openMenu(more, V.moreHtml({ a, me, closed: closedOf(a), n: l.length, canExport: me.role === 'admin' }), (key) => {
        if (key === 'export') {
          // the record first, then the file: no file is made without a record of it
          const csv = csvRows(l, me);
          const n = l.length;
          return api.logExport(n).then(
            () => {
              K.downloadCsv(csv, `applications-${K.istKey(new Date())}.csv`);
              showToast(V.toastHtml(n === 1 ? 'Exported 1 application.' : `Exported ${n} applications.`));
            },
            () => showToast(V.toastHtml('Not exported. The export could not be recorded, so no file was made.')),
          );
        }
        if (a && V.ACTS.some((x) => x.to === key)) askMove(a, key);
      });
      return;
    }
    const b = e.target.closest('[data-move]');
    if (!b || b.disabled) return;
    // the button carries the id of the application it was drawn for; a tap on a button for another one does nothing
    const a = api.apps.find((x) => x.id === b.dataset.id);
    if (a && a.id === ui.sel) askMove(a, b.dataset.move);
  });

  // the cohort switch in the sidebar: follow it (the frame changes the address and sends v2:cohort, no reload)
  doc.addEventListener('v2:cohort', (e) => {
    flushNotes();
    sc = window.aisinShell?.cohort || e.detail?.cohort || null;
    S.cohort = cohortOf();
    hrefs = hrefsNow();
    swHost = null;
    peek.close();
    ui.sel = null;
    ui.log = null;
    // the power check again, for the chosen cohort: no power there, no applications on the screen
    gated = !mayHere();
    if (gated) {
      root.innerHTML = V.renderGate(V.NO_POWER_HERE);
      bar.innerHTML = '';
      if (sub) sub.textContent = cohortName();
      return;
    }
    draw();
  });
  draw();
  if (ui.sel && api.apps.some((a) => a.id === ui.sel)) peek.open(ui.sel);
  api.watch?.(() => {
    ui.heard++;
    draw();
  }, (e) => {
    root.innerHTML = V.renderGate(e?.code === 'permission-denied' ? 'Reading applications needs an admin or reviewer account. Ask an admin.' : 'The applications could not load. Try again in a minute.');
    bar.innerHTML = '';
  });
}
