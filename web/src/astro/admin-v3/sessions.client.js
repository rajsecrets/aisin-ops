// The new Admin (v3), Classes: the taps. The week and its data are admin v2's (admin-v2/sessions.client.js
// mountSessions, drawn through its views option by sessions.view.js); the sheets are this page's own
// (sessions.sheet.view.js inside sessions.kit.js), and every change goes through the same callables the old Admin
// uses (admin-v2/people.client.js backendFor: sessionDetail, moveSession, teamCheckIn, remindFeedback, addSession,
// skipWeek, cancelUndo; people.mock.js answers them in memory for ?mock=1, so the sample never writes anywhere).
//
//   a ticket         opens the class: Move to another time, Mark held or not held, Who came, Remind, History
//                    (a click anywhere on it, or its name; right click: Open, Copy link)
//   a day of the strip  scrolls to that day's first ticket
//   the "more" menu  Add a class, Skip a week (the plan is shown first; nothing changes before "Skip the week")
//   #session-<id>    in the address (as Today links) opens that class here

import { atLocalTime, localDate } from '../../../../shared/time.js';
import { backendFor, reviewOf } from '../admin-v2/people.client.js';
import { mountSessions } from '../admin-v2/sessions.client.js';
import { NOTE_MIN } from '../admin-v2/sessions.logic.js';
import { skipWeeks } from '../admin-v2/sessions.view.js';
import { makeSheet, makeToast, setSlot, wireMenus } from './sessions.kit.js';
import { bindMenu } from './parts/ctx.js';
import { upgradeFaces } from './parts/face.js';
import * as S from './sessions.sheet.view.js';
import * as V from './sessions.view.js';

const HASH = /^#session-([A-Za-z0-9_-]{1,200})$/;

export async function boot({ esc, root = document.getElementById('sessions-v3') } = {}) {
  if (!root) return null;
  V.useEscape(esc);
  const doc = root.ownerDocument;
  const review = reviewOf();
  const sheet = makeSheet(doc);
  const toast = makeToast(doc);
  wireMenus(doc);

  let ctl = null;
  let api = null;
  let nowWeek = null; // the week that holds today, kept from the first load, so other weeks can still mark it
  let all = false; // every row of the week shown, not only the first seven
  let cur = null; // the open sheet: { kind: 'class' | 'add' | 'skip', ... }
  const gone = []; // classes moved out of the week they were in this visit: { id, title, to, week }, shown as a quiet line

  // A link to one class: this page opens its own sheet, so the mark leaves the address before the old Admin's client
  // (which would open its own sheet) reads it.
  const takeHash = () => {
    const m = HASH.exec(location.hash);
    if (!m) return null;
    history.replaceState(null, '', location.pathname + location.search);
    return decodeURIComponent(m[1]);
  };
  let wanted = takeHash();
  window.addEventListener('hashchange', () => {
    const id = takeHash();
    if (id && ctl) openClass(id);
  });

  const cohortId = () => ctl?.state.cohortId;
  const zoneOf = (d) => ctl?.state.zone || d?.homeZone || ctl?.state.data?.homeZone;
  const reload = () => ctl?.reload();
  const formOf = () => sheet.el?.querySelector('form[data-form]') || null;
  const values = () => Object.fromEntries([...new FormData(formOf())].map(([k, v]) => [k, String(v).trim()]));

  // A held action (the server waits some seconds before it starts): the sheet closes and the toast offers Undo.
  function held(r, message) {
    if (r?.state !== 'held' || typeof r.holdId !== 'string') return false;
    sheet.close();
    toast.show(message, {
      seconds: Number.isFinite(r.secondsLeft) ? r.secondsLeft : r.seconds ?? 10,
      undo: () =>
        api.cancelUndo({ holdId: r.holdId }).then(
          () => {
            toast.show('Undone. Nothing changed.');
            reload();
          },
          () => toast.show('Too late to undo.'),
        ),
    });
    reload();
    return true;
  }
  const done = (text) => {
    sheet.close();
    toast.show(text);
    reload();
  };
  // The sidebar's red count beside Classes is read when the page opens; the frame has no call to read it again, so a
  // class the team has just dealt with lowers it here (gone when it reaches none).
  function lowerBadge() {
    const n = doc.querySelector('#v2-side .v2-nv[data-key="sessions"] .v2-n');
    if (!n) return;
    const left = (parseInt(n.textContent, 10) || 0) - 1;
    if (left <= 0) return void n.remove();
    const [num, say] = n.querySelectorAll('span');
    if (num) num.textContent = String(left);
    if (say) say.textContent = `, ${left} waiting`;
  }

  // ---------- one class ----------

  const paint = (focus) => cur?.kind === 'class' && cur.d && sheet.set(S.classSheet(cur.d, zoneOf(cur.d), cur.ui), focus);

  async function openClass(id) {
    const mine = (cur = { kind: 'class', id, d: null, ui: {} });
    sheet.set(S.loadingSheet());
    sheet.whenClosed(() => {
      if (cur === mine) cur = null;
      root.querySelector(`[data-class="${CSS.escape(id)}"]`)?.focus();
    });
    try {
      mine.d = await api.sessionDetail({ cohortId: cohortId(), sessionId: id });
    } catch (err) {
      if (cur === mine) sheet.set(S.failedSheet(S.problemWords(err, '')));
      return;
    }
    if (cur === mine) paint();
  }

  async function classAct(name, t) {
    const c = cur;
    const ui = c.ui;
    if (name === 'move' || name === 'mark') {
      c.ui = { form: name };
      return paint();
    }
    if (name === 'back') {
      c.ui = {};
      return paint(`[data-act="${ui.form}"]`);
    }
    if (name === 'who' || name === 'hist') {
      c.ui = { open: ui.open === name ? null : name };
      return paint(`[data-act="${name}"]`);
    }
    if (name === 'all') {
      c.ui = { ...ui, all: true };
      return paint(`[data-act="${ui.open}"]`);
    }
    if (name === 'remind') {
      t.disabled = true;
      try {
        const asked = Math.max(0, (c.d.counts?.expected ?? 0) - (c.d.counts?.sent ?? 0)); // the number on the button
        const r = await api.remindFeedback({ cohortId: cohortId(), sessionId: c.id });
        if (held(r, 'Sending the reminder')) return;
        c.d = await api.sessionDetail({ cohortId: cohortId(), sessionId: c.id }).catch(() => c.d);
        c.ui = { note: S.remindWords(r, asked) };
        reload();
      } catch (err) {
        c.ui = { note: S.problemWords(err, 'Could not send the reminder. Try again.') };
      }
      if (cur === c) paint('[data-close]');
    }
  }

  async function copyLink(t) {
    let note = 'Meet link copied.';
    try {
      await navigator.clipboard.writeText(t.dataset.copy);
    } catch {
      note = 'Could not copy the link.';
    }
    if (cur?.kind !== 'class') return;
    cur.ui = { ...cur.ui, note };
    paint('[data-copy]');
  }

  async function submitMove(v) {
    const c = cur;
    const stop = (problem, focus) => {
      c.ui = { form: 'move', values: v, problem };
      if (cur === c) paint(focus);
    };
    let startsAt = null;
    try {
      startsAt = v.date && v.time ? atLocalTime(v.date, v.time, c.d.session.groupZone) : null;
    } catch {
      startsAt = null;
    }
    if (startsAt == null) return stop('Choose a date and a start time.', v.date ? '[name=time]' : '[name=date]');
    c.ui = { form: 'move', values: v, busy: true };
    paint('[name=date]');
    try {
      const r = await api.moveSession({ cohortId: cohortId(), sessionId: c.id, startsAt, reason: v.reason, version: c.d.session.version });
      const week = ctl.state.data?.week;
      const to = V.movedTo(startsAt, week, zoneOf(c.d));
      if (held(r, `Moving the class to ${to}`)) return;
      // a class that left this week stays on it as a quiet line: where it went
      if (week && (startsAt < week.start || startsAt >= week.end)) gone.push({ id: c.id, title: V.classTitle(c.d.session), to, week: week.n });
      done(`Class moved to ${to}. Members get one email.`);
    } catch (err) {
      stop(S.problemWords(err, 'Could not move the class. Try again.'), '[name=date]');
    }
  }

  async function submitMark(v) {
    const c = cur;
    const stop = (problem, focus) => {
      c.ui = { form: 'mark', values: v, problem };
      if (cur === c) paint(focus);
    };
    if (!v.result) return stop('Choose what happened.', '[name=result]');
    if ((v.note || '').length < NOTE_MIN) return stop(`Write a note of at least ${NOTE_MIN} characters.`, '[name=note]');
    c.ui = { form: 'mark', values: v, busy: true };
    paint('[name=note]');
    try {
      const r = await api.teamCheckIn({ cohortId: cohortId(), sessionId: c.id, result: v.result, note: v.note, version: c.d.session.version });
      if (held(r, 'Saving the check-in')) return;
      if (ctl.state.data?.items?.find((x) => x.id === c.id)?.needsTeam) lowerBadge();
      done('Saved. Attendance is counted again.');
    } catch (err) {
      stop(S.problemWords(err, 'Could not save. Try again.'), '[name=note]');
    }
  }

  // ---------- Add a class, Skip a week (the "more" menu) ----------

  const groupsInfo = (groupId = null) => api.sessionsWeek({ cohortId: cohortId(), addInfo: true, ...(groupId ? { groupId } : {}) });
  const backToMenu = (mine) => () => {
    if (cur === mine) cur = null;
    doc.querySelector('#ax-ss-more [data-menu]')?.focus();
  };

  const drawAdd = (focus) => cur?.kind === 'add' && sheet.set(S.addSheet({ ...cur.info, values: cur.values, problem: cur.problem, busy: cur.busy }), focus);
  async function openAdd() {
    const mine = (cur = { kind: 'add', info: { groups: [], next: null }, values: {}, problem: '', busy: false });
    drawAdd();
    sheet.whenClosed(backToMenu(mine));
    try {
      Object.assign(mine.info, await groupsInfo());
    } catch (err) {
      mine.problem = S.problemWords(err, 'Could not load the groups. Try again.');
    }
    if (cur !== mine) return;
    mine.values = { ...mine.values, ...values() };
    drawAdd('[name=groupId]');
  }
  async function pickGroup() {
    const c = cur;
    c.values = values();
    c.problem = '';
    if (!c.values.groupId) return drawAdd('[name=groupId]');
    try {
      const r = await groupsInfo(c.values.groupId);
      c.info.next = r.next;
      const g = c.info.groups.find((x) => x.id === c.values.groupId);
      // a week after the last one, at the group's usual start, as a starting point
      if (r.next?.lastStartsAt != null && g) c.values = { ...c.values, date: localDate(r.next.lastStartsAt + 7 * 86400000, g.zone), time: c.values.time || g.startLocal || '' };
    } catch (err) {
      c.problem = S.problemWords(err, 'Could not read that group. Try again.');
    }
    if (cur === c) drawAdd('[name=groupId]');
  }
  async function submitAdd(v) {
    const c = cur;
    c.values = v;
    const stop = (problem, focus) => {
      c.problem = problem;
      c.busy = false;
      if (cur === c) drawAdd(focus);
    };
    const g = c.info.groups.find((x) => x.id === v.groupId);
    if (!g || c.info.next?.groupId !== g.id) return stop('Choose a group.', '[name=groupId]');
    let startsAt = null;
    try {
      startsAt = v.date && v.time ? atLocalTime(v.date, v.time, g.zone) : null;
    } catch {
      startsAt = null;
    }
    if (startsAt == null) return stop('Choose a date and a start time.', v.date ? '[name=time]' : '[name=date]');
    c.problem = '';
    c.busy = true;
    drawAdd('[name=date]');
    const n = c.info.next.number;
    try {
      const r = await api.addSession({ cohortId: cohortId(), groupId: g.id, number: n, startsAt, reason: v.reason });
      if (!held(r, `Adding class ${n} to ${g.name}`)) done(r?.state === 'already' ? `Class ${n} of ${g.name} is already there.` : `Class ${n} added to ${g.name}.`);
    } catch (err) {
      stop(S.problemWords(err, 'Could not add the class. Try again.'), '[name=date]');
    }
  }

  const scopeOf = (v) => (v?.startsWith('t:') ? { trackId: v.slice(2) } : v?.startsWith('g:') ? { groupId: v.slice(2) } : {});
  const drawSkip = (focus) => {
    if (cur?.kind !== 'skip') return;
    sheet.set(cur.plan ? S.skipPreview(cur.plan, zoneOf(ctl.state.data), cur) : S.skipSheet(cur), focus);
  };
  async function openSkip() {
    const data = ctl.state.data;
    const weeks = skipWeeks(data?.week, data?.homeZone || zoneOf(data));
    if (!weeks.length) return toast.show('This cohort has no weeks to skip yet.');
    const mine = (cur = { kind: 'skip', weeks, tracks: data?.tracks || [], groups: [], values: { weekOf: weeks[0].weekOf, scope: '' }, plan: null, problem: '', busy: false });
    drawSkip();
    sheet.whenClosed(backToMenu(mine));
    // the one-group choices arrive a moment later; the form keeps what was already chosen
    try {
      mine.groups = (await groupsInfo()).groups || [];
    } catch {
      return;
    }
    if (cur !== mine || mine.plan || mine.busy) return;
    const a = doc.activeElement;
    mine.values = values();
    drawSkip(a?.name ? `[name=${a.name}]` : null);
  }
  async function askSkip(preview) {
    const c = cur;
    c.busy = true;
    c.problem = '';
    drawSkip(preview ? '[name=weekOf]' : '[data-act="skip-go"]');
    try {
      const r = await api.skipWeek({ cohortId: cohortId(), weekOf: c.values.weekOf, ...scopeOf(c.values.scope), reason: c.values.reason, preview });
      c.busy = false;
      if (preview) {
        c.plan = r;
        if (cur === c) drawSkip();
        return;
      }
      if (!held(r, 'Skipping the week')) done(S.skippedWords(r));
    } catch (err) {
      c.busy = false;
      c.plan = null;
      c.problem = S.problemWords(err, 'Could not skip the week. Try again.');
      if (cur === c) drawSkip('[name=weekOf]');
    }
  }

  // ---------- the taps ----------

  doc.addEventListener('click', (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    // inside the sheet
    if (t.closest('dialog.ax-sh')) {
      if (!cur) return;
      const copy = t.closest('[data-copy]');
      if (copy) return void copyLink(copy);
      const a = t.closest('[data-act]');
      if (!a || a.disabled) return;
      const name = a.dataset.act;
      if (cur.kind === 'class' && cur.d) return void classAct(name, a);
      if (cur.kind === 'skip' && name === 'skip-back') {
        cur.plan = null;
        return drawSkip('[name=weekOf]');
      }
      if (cur.kind === 'skip' && name === 'skip-go' && !cur.busy) return void askSkip(false);
      return;
    }
    // the toolbar: the weeks, then the "more" menu
    const wk = t.closest('#ax-ss-bar [data-week]');
    if (wk && ctl) {
      const n = Number(wk.dataset.week);
      if (!Number.isInteger(n) || n === ctl.state.week) return;
      ctl.state.week = n;
      all = false;
      return void ctl.reload();
    }
    const more = t.closest('#ax-ss-more [data-act]');
    if (more && ctl) return void (more.dataset.act === 'add' ? openAdd() : openSkip());
    // the week strip: a day scrolls to its first ticket
    const day = t.closest('#sessions-v3 .ss-day[data-day]');
    if (day) {
      const tk = root.querySelector(`.ss-tk[data-day="${CSS.escape(day.dataset.day)}"]`);
      if (tk) {
        tk.scrollIntoView({ block: 'center', behavior: 'smooth' });
        tk.querySelector('.ss-open')?.focus({ preventScroll: true });
        tk.classList.remove('ss-hit');
        void tk.offsetWidth; // restart the flash when the same day is clicked again
        tk.classList.add('ss-hit'); // a quiet flash says which ticket the day points to
        setTimeout(() => tk.classList.remove('ss-hit'), 1200);
      } else toast.show('No class that day.', { seconds: 3 });
      return;
    }
    // the list: a ticket's name or button, or a click anywhere else on the ticket
    const card = !t.closest('button, a') && t.closest('#sessions-v3 [data-ctx-class]');
    if (card && ctl) return void openClass(card.dataset.ctxClass);
    const row = t.closest('#sessions-v3 [data-class]');
    if (row && ctl) return void openClass(row.dataset.class);
    const showAll = t.closest('#sessions-v3 [data-all]');
    if (showAll) {
      all = true;
      const hidden = [...root.querySelectorAll('li[hidden]')];
      for (const li of hidden) li.hidden = false;
      showAll.closest('li')?.remove();
      hidden[0]?.querySelector('button')?.focus();
    }
  });
  doc.addEventListener('submit', (e) => {
    const f = e.target instanceof Element ? e.target.closest('dialog.ax-sh form[data-form]') : null;
    if (!f || !cur) return;
    e.preventDefault();
    if (cur.busy || cur.ui?.busy) return;
    const v = values();
    const kind = f.dataset.form;
    if (kind === 'move') submitMove(v);
    else if (kind === 'mark') submitMark(v);
    else if (kind === 'add') submitAdd(v);
    else if (kind === 'skip') {
      cur.values = v;
      askSkip(true);
    }
  });
  doc.addEventListener('change', (e) => {
    if (cur?.kind === 'add' && e.target instanceof Element && e.target.matches('dialog.ax-sh #ax-ad-g')) pickGroup();
  });

  // right click on a ticket: Open, Copy link (the address that opens this class here)
  const linkOf = (id) => {
    const u = new URL(location.href);
    u.hash = `session-${id}`;
    return u.href;
  };
  bindMenu(
    root,
    '[data-ctx-class]',
    () => [{ key: 'open', label: 'Open the class' }, { key: 'link', label: 'Copy link' }],
    async (key, el) => {
      const id = el.dataset.ctxClass;
      if (key === 'open' && ctl) return void openClass(id);
      if (key === 'link') {
        try {
          await navigator.clipboard.writeText(linkOf(id));
          toast.show('Link copied.', { seconds: 3 });
        } catch {
          toast.show('Could not copy the link.', { seconds: 3 });
        }
      }
    },
    { doc },
  );

  const views = {
    page(vm) {
      if (vm.week?.current) nowWeek = vm.week.n;
      return V.renderPage({ ...vm, all, gone: gone.filter((g) => g.week === vm.week?.n) });
    },
    loading: V.renderLoading,
    error: V.renderError,
    afterDraw(vm, r) {
      V.afterDraw({ ...vm, nowWeek }, r, setSlot);
      upgradeFaces(r).catch(() => {}); // the drawn faces replace the plain head and shoulders when they are ready
      if (!wanted) return;
      const id = wanted;
      wanted = null;
      openClass(id);
    },
  };
  try {
    api = await backendFor(review);
    ctl = mountSessions(root, { api, review, views });
  } catch (err) {
    root.innerHTML = V.renderError(err?.message);
  }
  return ctl;
}
