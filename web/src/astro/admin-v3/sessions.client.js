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
//   Class now        (a phone) tap a face when they arrive, hold it for more, then Check in. Every tap and Check in is
//                    kept on this phone first (ui/queue.js) and sent when the signal is back (PHONE-PLAN.md section 11)

import { atLocalTime, localDate } from '../../../../shared/time.js';
import { backendFor, reviewOf } from '../admin-v2/people.client.js';
import { mountSessions } from '../admin-v2/sessions.client.js';
import { NOTE_MIN } from '../admin-v2/sessions.logic.js';
import { skipWeeks } from '../admin-v2/sessions.view.js';
import { makeSheet, makeToast, setSlot, wireMenus } from './sessions.kit.js';
import { bindMenu, openMenu } from './parts/ctx.js';
import { upgradeFaces } from './parts/face.js';
import * as S from './sessions.sheet.view.js';
import * as V from './sessions.view.js';
import { onReconnect } from '../ui/queue.js';
import * as C from './classnow.js';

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

  // ---------- kept on this phone (Attendance with no signal) ----------
  // One queue per signed in person, so a shared phone never sends someone else's marks. Keys: <cohort>|<class>|<uid>
  // for a face, <cohort>|<class>|in for Check in. The marks go to the server inside the check-in's note (the server has
  // no call for one mark), so a mark waits ('keep') until its class's check-in is confirmed, then leaves with it.
  // The keys, the marks and the send are classnow.js, shared with the Now strip's sheet on every phone page.
  let queue = null;
  let sendItem = null; // classnow.js makeSender, once the data source is ready
  let sentAt = 0; // when the last check-in was confirmed: the line says "Sent" for a moment
  let retry = null;
  const SAMPLE_KEY = C.SAMPLE_NO_SIGNAL;
  const sampleOff = () => {
    if (!review.mock) return false;
    try {
      return sessionStorage.getItem(SAMPLE_KEY) === '1';
    } catch {
      return false;
    }
  };
  const online = () => navigator.onLine !== false && !sampleOff();
  const { inKey, ofClass } = C;
  /** The faces' marks of one class, from the queue: { uid: { here, at, onTime, left } } */
  const marksOf = (cid, sid) => C.marksOf(queue, cid, sid);
  const inOf = (cid, sid) => C.inOf(queue, cid, sid);
  /** The words of the quiet line for one class (the sheet), or for everything kept (the page). */
  function lineOf(cid = null, sid = null) {
    if (!queue) return { line: '', kind: '' };
    const items = queue.list(cid ? ofClass(cid, sid) : null);
    const marks = items.filter((it) => it.data?.kind === 'mark').length;
    const ins = items.filter((it) => it.data?.kind === 'in');
    const error = ins.find((it) => it.error)?.error || '';
    const on = online();
    const line = S.queueWords({ marks, checkin: ins[0]?.data.at ?? null, online: on, sending: queue.busy && on && ins.length > 0, error, sent: !items.length && Date.now() - sentAt < 8000, saved: queue.saved, page: !cid });
    return { line, kind: !on && items.length ? 'off' : line === 'Sent' ? 'ok' : '' };
  }
  const tapNow = (c) => Date.now() + (c?.skew || 0); // the server's clock, so the sample's moment and a phone's wrong clock agree
  const sampleUi = () => (review.mock ? { off: sampleOff() } : null);
  function sayLine() {
    const q = doc.getElementById('ss-q');
    if (q) {
      const t = lineOf().line;
      if (q.textContent !== t) q.textContent = t;
    }
    const sw = doc.querySelector('[data-ss-signal]');
    if (sw) sw.setAttribute('aria-pressed', String(sampleOff()));
    if (cur?.kind === 'class' && cur.d && !cur.ui.form) paint(); // never draws over a form being typed in
  }

  // One kept item to the server: classnow.js makeSender (set up in the boot below, with the toast and the badge here).
  const heldCheckIn = (r) =>
    toast.show('Saving the check-in', {
      seconds: Number.isFinite(r.secondsLeft) ? r.secondsLeft : r.seconds ?? 10,
      undo: () => api.cancelUndo({ holdId: r.holdId }).then(() => toast.show('Undone. Nothing changed.'), () => toast.show('Too late to undo.')),
    });
  const confirmedIn = (x) => {
    if (ctl?.state.data?.items?.find((y) => y.id === x.sessionId)?.needsTeam) lowerBadge();
    sentAt = Date.now();
  };

  /** Send what is kept, when there is a signal. Safe to call often: two calls at once send each item once. */
  async function flushNow() {
    if (!queue || !api || !sendItem || !online() || !queue.size()) return sayLine();
    clearTimeout(retry);
    const before = new Set(queue.list((it) => it.data?.kind === 'in').map((it) => it.key));
    const job = queue.flush(sendItem, { lane: C.laneOf });
    sayLine(); // "Sending"
    let r = null;
    try {
      r = await job;
    } catch {
      r = null;
    }
    const left = new Set(queue.list((it) => it.data?.kind === 'in').map((it) => it.key));
    const went = [...before].filter((k) => !left.has(k));
    // a failed send tries again by itself; a clash waits for the person
    if (r?.failed && queue.list((it) => it.error && !it.info?.clash).length) retry = setTimeout(flushNow, 20000);
    if (went.length) {
      if (cur?.kind === 'class' && went.includes(inKey(cohortId(), cur.id))) {
        const c = cur;
        c.d = await api.sessionDetail({ cohortId: cohortId(), sessionId: c.id }).catch(() => c.d);
        c.ui = { ...c.ui, busy: null, note: 'Sent. The check-in is saved.' };
      }
      reload();
    }
    sayLine();
  }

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

  const paint = (focus) => {
    if (cur?.kind !== 'class' || !cur.d) return;
    const cid = cohortId();
    const kept = inOf(cid, cur.id);
    const { line, kind } = lineOf(cid, cur.id);
    const ui = { ...cur.ui, marks: marksOf(cid, cur.id), line, lineKind: kind, queued: kept ? kept.data.at : null, sample: sampleUi(), clash: kept?.info?.clash || null };
    // the focus stays where it was when the sheet is drawn again by a change it did not ask for (the signal, a send)
    const a = doc.activeElement;
    if (!focus && a && sheet.el?.contains(a)) focus = a.dataset?.uid ? `[data-act="cn-tap"][data-uid="${CSS.escape(a.dataset.uid)}"]` : a.dataset?.act ? `[data-act="${CSS.escape(a.dataset.act)}"]` : null;
    sheet.set(S.classSheet(cur.d, zoneOf(cur.d), ui), focus);
    if (sheet.el) upgradeFaces(sheet.el).catch(() => {}); // Class now's faces, drawn as on the page
  };

  async function openClass(id) {
    const mine = (cur = { kind: 'class', id, d: null, ui: {} });
    sheet.set(S.loadingSheet());
    sheet.whenClosed(() => {
      if (cur === mine) cur = null;
      root.querySelector(`[data-class="${CSS.escape(id)}"]`)?.focus();
    });
    try {
      mine.d = await api.sessionDetail({ cohortId: cohortId(), sessionId: id });
      mine.skew = Number.isFinite(mine.d?.now) ? mine.d.now - Date.now() : 0;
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
    // Class now (a phone): tap a face when they arrive (the tap time says who came late); Check in saves the check-in
    // as Held with who was here in its note. Both are kept on this phone first.
    if (name === 'cn-tap') {
      const uid = t.dataset.uid;
      const m = marksOf(cohortId(), c.id)[uid];
      setMark(c, uid, C.tapMark(m, tapNow(c)));
      return paint(`[data-act="cn-tap"][data-uid="${CSS.escape(uid)}"]`);
    }
    if (name === 'cn-in') return void checkInNow();
    if (name === 'cn-signal') return void toggleSample();
    if (name === 'clash-send' || name === 'clash-keep') return void settleClash(name === 'clash-send');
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

  /** One face's mark, written on this phone (the last tap wins). The change before it is kept for Undo, this visit. */
  function setMark(c, uid, m) {
    const cid = cohortId();
    const before = marksOf(cid, c.id)[uid] || null;
    c.ui = { ...c.ui, prev: { ...(c.ui.prev || {}), [uid]: before } };
    C.putMark(queue, cid, c.id, uid, m);
  }

  // Check in. The signature stays (no arguments, the open class): Today's phone Home links to the class for it.
  async function checkInNow() {
    const c = cur;
    if (c.ui.busy) return;
    const cid = cohortId();
    C.putCheckIn(queue, cid, c.id, tapNow(c));
    if (!online()) return paint('.ss-cn-in'); // kept: the button says when, the line says it sends when online
    c.ui = { ...c.ui, busy: 'cn', problem: '' };
    paint('.ss-cn-in');
    const n = Object.values(marksOf(cid, c.id)).filter((m) => m.here).length;
    await flushNow();
    if (cur !== c) return;
    c.ui = { ...c.ui, busy: null, note: '' };
    if (!inOf(cid, c.id)) return done(`Checked in with ${n} here. Feedback opens for them.`);
    paint('.ss-cn-in'); // not sent: the line says why, and it stays on this phone
  }

  function toggleSample() {
    if (!review.mock) return;
    const off = !sampleOff();
    try {
      sessionStorage.setItem(SAMPLE_KEY, off ? '1' : '0');
    } catch {
      /* the switch is for the sample only */
    }
    if (off) sayLine();
    else flushNow(); // the sample's signal is back
  }

  // a kept check-in met another one: Send mine (the server keeps the newer one) or Keep theirs (mine and its marks go)
  function settleClash(send) {
    const c = cur;
    const cid = cohortId();
    const it = inOf(cid, c.id);
    if (!it) return paint();
    if (send) {
      queue.put(it.key, { ...it.data, force: true });
      return void flushNow();
    }
    for (const m of queue.list(ofClass(cid, c.id))) queue.drop(m.key, m.seq);
    c.ui = { ...c.ui, note: 'Kept theirs. The marks on this phone are removed.' };
    paint();
    sayLine();
  }

  // Press and hold a face (or right click it): Here now or Not here, Came on time, Left early, Undo. The kit menu, a
  // sheet on a phone, drawn inside the class sheet (ui/ctx.js).
  bindMenu(
    doc.body,
    'dialog.ax-sh .ss-cn-p[data-uid]',
    (el) => {
      if (cur?.kind !== 'class' || !cur.d) return [];
      const uid = el.dataset.uid;
      return S.faceMenuItems(marksOf(cohortId(), cur.id)[uid], cur.d.session.startsAt, { undo: Object.hasOwn(cur.ui.prev || {}, uid) });
    },
    (key, el) => {
      const c = cur;
      if (c?.kind !== 'class' || !c.d) return;
      const uid = el.dataset.uid;
      const m = marksOf(cohortId(), c.id)[uid] || {};
      if (key === 'here') setMark(c, uid, { here: true, at: tapNow(c) });
      else if (key === 'away') setMark(c, uid, { here: false });
      else if (key === 'ontime') setMark(c, uid, { here: true, at: m.here ? m.at : tapNow(c), onTime: true, left: m.left });
      else if (key === 'left') setMark(c, uid, { ...m, here: true, left: tapNow(c) });
      else if (key === 'undo') {
        const prev = (c.ui.prev || {})[uid];
        setMark(c, uid, prev || { here: false });
        const rest = { ...c.ui.prev };
        delete rest[uid];
        c.ui = { ...c.ui, prev: rest };
      }
      paint(`[data-act="cn-tap"][data-uid="${CSS.escape(uid)}"]`);
    },
    { doc },
  );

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
    const wk = t.closest('#ax-ss-bar [data-week], #sessions-v3 .ss-pw [data-week]');
    if (wk && ctl) {
      const n = Number(wk.dataset.week);
      if (!Number.isInteger(n) || n === ctl.state.week) return;
      ctl.state.week = n;
      all = false;
      return void ctl.reload();
    }
    if (t.closest('#sessions-v3 [data-ss-signal]')) return void toggleSample();
    const pmore = t.closest('#sessions-v3 [data-ss-more]');
    if (pmore && ctl) {
      const r = pmore.getBoundingClientRect();
      const items = [{ key: 'add', label: 'Add a class' }, ...(ctl.state.data?.week ? [{ key: 'skip', label: 'Skip a week' }] : [])];
      return void openMenu(r.right, r.bottom, items, (k) => (k === 'add' ? openAdd() : openSkip()), { back: pmore, doc });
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

  // the phone's week line: right click (or a long press) on Back or Next names the week it shows
  bindMenu(
    root,
    '.ss-pw [data-ctx="week"]',
    (el) => [{ key: 'go', label: `Show week ${el.dataset.week}` }],
    (key, el) => key === 'go' && el.click(),
    { doc },
  );

  const views = {
    page(vm) {
      if (vm.week?.current) nowWeek = vm.week.n;
      return V.renderPage({ ...vm, all, gone: gone.filter((g) => g.week === vm.week?.n), queueLine: lineOf().line, sample: sampleUi() });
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
    // R5-4: the queue is the signed in person's, so a live page waits for the shell to say who that is (never 'me')
    const me = review.mock ? window.aisinShell?.me : await C.whenMe();
    queue = C.classQueue(me, review.mock);
    sendItem = C.makeSender({ api, queue, zoneOf, onHeld: heldCheckIn, onConfirmed: confirmedIn, ...(review.mock ? {} : { signedIn: () => window.aisinShell?.me?.uid || '' }) });
    document.addEventListener('v2:signout', () => sendItem.stop(), { once: true }); // nothing more goes as them
    queue.onChange(() => sayLine());
    ctl = mountSessions(root, { api, review, views });
    onReconnect(flushNow);
    window.addEventListener('offline', sayLine);
    flushNow(); // what the last visit kept goes now, if there is a signal
  } catch (err) {
    root.innerHTML = V.renderError(err?.message);
  }
  return ctl;
}
