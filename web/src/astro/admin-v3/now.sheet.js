// The Now strip's sheet (docs/build/PHONE-PLAN.md section 14, approved 25 Nov 2026:
// mockups/m28-phone-innovation/nowstrip.html). On any phone page, a swipe up on the Now strip, or a tap on its handle
// (shell.phone.js, through window.aisinNowSheet), opens the live class in place: its faces to tap as they arrive, Check
// in, Message the group, Open the class. Swipe down, Esc or Close and you are back where you were, focus on the strip.
//
//   marks and Check in   the same functions and queue as Class now on the Classes page (classnow.js): kept on this
//                        phone first, sent when there is a signal, never twice
//   Message the group    the group's Slack channel link when the class has one; else the Admin's own Write to people
//                        sheet (People's emailSheet and cohortEmailSelected) for the class's members. Nothing is sent
//                        until the person writes and presses Send
// Loaded only when the sheet is first opened, so a page that never swipes pays nothing.
import { esc } from '../../static/esc.js';
import { backendFor, requestId, reviewOf, showHeld } from '../admin-v2/people.client.js';
import { emailProblem, MAX_EMAIL } from '../admin-v2/people.logic.js';
import { onReconnect } from '../ui/queue.js';
import { closeSheet, openSheet } from '../ui/sheet.js';
import { showToast } from '../ui/toast.js';
import { upgradeFaces } from './parts/face.js';
import * as C from './classnow.js';
import * as P from './people.view.js';
import * as S from './sessions.sheet.view.js';
import { useEscape } from './sessions.view.js';
import { classOf, groupOf, nowSheetBody } from './now.sheet.view.js';
import '../ui/parts.css';
import './sessions.css';
import './now.sheet.css';

useEscape(esc);
P.useEscape(esc);

// ---------- the sheet ----------

let api = null;
let queue = null;
let sendItem = null;
let review = null;
let cur = null; // { now, cls, d, ui, el, back }
let bound = false;

const online = () => {
  if (navigator.onLine === false) return false;
  if (!review?.mock) return true;
  try {
    return sessionStorage.getItem(C.SAMPLE_NO_SIGNAL) !== '1';
  } catch {
    return true;
  }
};

async function ready() {
  review ||= reviewOf();
  api ||= await backendFor(review);
  // R5-4: the queue is the signed in person's, so a live page waits for the shell to say who that is (never 'me')
  const me = review.mock ? window.aisinShell?.me : await C.whenMe();
  queue ||= C.classQueue(me, review.mock);
  sendItem ||= C.makeSender({
    api,
    queue,
    ...(review.mock ? {} : { signedIn: () => window.aisinShell?.me?.uid || '' }),
    zoneOf: () => window.aisinShell?.zone,
    onHeld: (r) => showHeld(api, r, 'Saving the check-in'),
    onConfirmed: () => lowerBadge(), // a check-in only waits here while its class still needs the team
  });
  if (!bound) {
    bound = true;
    document.addEventListener('v2:signout', () => sendItem.stop(), { once: true }); // nothing more goes as them
    onReconnect(() => flush()); // a check-in kept with no signal goes when it is back, while this page is open
    queue.onChange(() => paint());
  }
}

// the sidebar's count beside Classes says how many classes wait for the team; this one has just been dealt with
// (the same as the Classes page does). The shell repaints the strip from it, so "not checked in" goes.
function lowerBadge() {
  const n = document.querySelector('#v2-side .v2-nv[data-key="sessions"] .v2-n');
  if (!n) return;
  const left = (parseInt(n.textContent, 10) || 0) - 1;
  if (left <= 0) return void n.remove();
  const [num, say] = n.querySelectorAll('span');
  if (num) num.textContent = String(left);
  if (say) say.textContent = `, ${left} waiting`;
}

function lineOf(c) {
  const items = queue.list(C.ofClass(c.cls.cohortId, c.cls.sessionId));
  const marks = items.filter((it) => it.data?.kind === 'mark').length;
  const ins = items.filter((it) => it.data?.kind === 'in');
  const error = ins.find((it) => it.error)?.error || '';
  const on = online();
  const line = S.queueWords({ marks, checkin: ins[0]?.data.at ?? null, online: on, sending: queue.busy && on && ins.length > 0, error, saved: queue.saved });
  return { line, lineKind: !on && items.length ? 'off' : '' };
}

function paint(focus = null) {
  const c = cur;
  if (!c?.el?.isConnected) return;
  const body = c.el.querySelector('.pt-bs-b');
  if (!body) return;
  const zone = window.aisinShell?.zone;
  let ui = { ...c.ui, at: Date.now() };
  if (c.d && c.cls) {
    const kept = C.inOf(queue, c.cls.cohortId, c.cls.sessionId);
    ui = { ...ui, marks: C.marksOf(queue, c.cls.cohortId, c.cls.sessionId), ...lineOf(c), queued: kept ? kept.data.at : null, clash: kept?.info?.clash || null };
  }
  // focus stays where it was when the sheet is drawn again by a change it did not ask for (a send, the signal)
  const a = document.activeElement;
  const had = !!a && c.el.contains(a);
  if (!focus && a && body.contains(a)) focus = a.dataset?.uid ? `[data-uid="${CSS.escape(a.dataset.uid)}"]` : a.dataset?.act ? `[data-act="${CSS.escape(a.dataset.act)}"]` : a.dataset?.nw ? `[data-nw="${CSS.escape(a.dataset.nw)}"]` : null;
  const html = nowSheetBody(c.now, c.d, zone, ui);
  if (body.innerHTML !== html) body.innerHTML = html;
  if (focus) body.querySelector(focus)?.focus({ preventScroll: true });
  if (had && !c.el.contains(document.activeElement)) c.el.focus({ preventScroll: true }); // a button that went away: Esc and Tab still work
  upgradeFaces(body).catch(() => {});
}

async function flush() {
  if (!queue || !sendItem || !online() || !queue.size()) return paint();
  const c = cur;
  const mine = c?.cls ? C.inOf(queue, c.cls.cohortId, c.cls.sessionId) : null;
  const job = queue.flush(sendItem, { lane: C.laneOf });
  paint();
  try {
    await job;
  } catch {
    /* kept, with its words */
  }
  // the open class's check-in went (the signal came back): read the class again, so the sheet says it is done
  if (mine && cur === c && !C.inOf(queue, c.cls.cohortId, c.cls.sessionId)) {
    c.d = await api.sessionDetail(c.cls).catch(() => c.d);
    c.ui = { ...c.ui, busy: null, note: 'Sent. The check-in is saved.' };
  }
  paint();
}

// where the sheet sits: from the top of the floating tab bar up, so the bar stays in view below it
function place(el) {
  const bar = document.querySelector('#v2-tabs .pt-pt');
  const top = bar ? bar.getBoundingClientRect().top : innerHeight;
  if (!(top > 200)) return;
  el.style.bottom = `${Math.round(innerHeight - top + 8)}px`;
  el.style.maxHeight = `${Math.round(top - 8 - 48)}px`;
}

async function checkIn(c) {
  if (c.ui.busy) return;
  const { cohortId, sessionId } = c.cls;
  C.putCheckIn(queue, cohortId, sessionId, Date.now() + (c.skew || 0));
  if (!online()) return paint('[data-act="cn-in"]'); // kept: the button says when, the line says it sends when online
  c.ui = { ...c.ui, busy: 'cn' };
  paint('[data-act="cn-in"]');
  const n = Object.values(C.marksOf(queue, cohortId, sessionId)).filter((m) => m.here).length;
  await flush();
  if (cur !== c) return;
  c.ui = { ...c.ui, busy: null };
  if (!C.inOf(queue, cohortId, sessionId)) {
    closeSheet();
    showToast(`Checked in with ${n} here. Feedback opens for them.`);
    return;
  }
  paint('[data-act="cn-in"]'); // not sent: the line says why, and it stays on this phone
}

function settle(c, send) {
  const it = C.inOf(queue, c.cls.cohortId, c.cls.sessionId);
  if (!it) return paint();
  if (send) {
    queue.put(it.key, { ...it.data, force: true });
    return void flush();
  }
  for (const m of queue.list(C.ofClass(c.cls.cohortId, c.cls.sessionId))) queue.drop(m.key, m.seq);
  c.ui = { ...c.ui, note: 'Kept theirs. The marks on this phone are removed.' };
  paint();
}

// Message the group by email: the Admin's own Write to people sheet; Send is the person's, never automatic
function writeToGroup(c) {
  const list = groupOf(c.d);
  if (!list.length) return;
  if (list.length > MAX_EMAIL) return void showToast(`Choose at most ${MAX_EMAIL} people at a time. ${list.length} are in this group.`);
  const back = c.back;
  const group = String(c.now.title || '').replace(/, in class$/, '');
  const rid = requestId(); // one id per sheet, so a double tap or a retry never sends twice
  const s = openSheet({ title: `Write to ${group || 'the group'}`, html: P.emailSheet(list), back, detent: 'large' });
  s.el.classList.add('ax-nw', 'ax-nw-mail');
  place(s.el);
  const draw = (opts, focus) => {
    s.el.querySelector('.pt-bs-b').innerHTML = P.emailSheet(list, opts);
    s.el.querySelector(focus)?.focus();
  };
  let busy = false;
  s.el.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]') && !busy) closeSheet();
  });
  s.el.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const form = e.target;
    const values = { subject: form.subject.value.trim(), body: form.body.value.trim() };
    const problem = emailProblem(values);
    if (problem) return draw({ problem: problem.text, values, field: problem.field }, `[name=${problem.field}]`);
    busy = true;
    draw({ values, busy: true }, '[type=submit]');
    try {
      const r = await api.emailSelected({ cohortId: c.cls.cohortId, uids: list.map((p) => p.uid), subject: values.subject, body: values.body, requestId: rid });
      busy = false;
      closeSheet();
      if (!(await showHeld(api, r, `Sending to ${P.people(list.length)}`))) showToast(P.sentWords(r, list.length));
    } catch (err) {
      busy = false;
      draw({ problem: S.problemWords(err, 'Could not send. Try again.'), values, field: 'body' }, '[name=body]');
    }
  });
}

/**
 * Opens the sheet for the strip's class. now: the strip's record (readNow); back: what had the gesture (the handle).
 * Returns the sheet, or null when there is no class to open.
 */
export async function openNowSheet({ now, back = null } = {}) {
  if (!now?.title) return null;
  const cls = classOf(now.href);
  const mine = { now, cls, d: null, ui: {}, back, skew: 0, el: null };
  cur = mine;
  const s = openSheet({
    id: 'ax-nw',
    title: now.title,
    html: nowSheetBody(now, null, window.aisinShell?.zone, {}),
    back,
    detent: 'large',
    onClose: () => {
      if (cur === mine) cur = null;
      // the strip may have been drawn again while the sheet was open: focus goes to its handle, never to nothing
      const a = document.activeElement;
      if (!a || a === document.body) (document.querySelector('#ax-now [data-now-open]') || document.querySelector('#v2-tabs .v2-tab.on'))?.focus({ preventScroll: true });
    },
  });
  mine.el = s.el;
  s.el.classList.add('ax-nw');
  place(s.el);
  s.el.addEventListener('click', (e) => {
    const c = cur;
    if (c !== mine || !c.d) return;
    const t = e.target.closest('[data-act], [data-nw="mail"]');
    if (!t || t.disabled) return;
    const act = t.dataset.act;
    if (act === 'cn-tap') {
      const uid = t.dataset.uid;
      const m = C.marksOf(queue, c.cls.cohortId, c.cls.sessionId)[uid];
      C.putMark(queue, c.cls.cohortId, c.cls.sessionId, uid, C.tapMark(m, Date.now() + c.skew));
      return paint(`[data-uid="${CSS.escape(uid)}"]`);
    }
    if (act === 'cn-in') return void checkIn(c);
    if (act === 'clash-send' || act === 'clash-keep') return void settle(c, act === 'clash-send');
    if (t.dataset.nw === 'mail') return writeToGroup(c);
  });
  if (!cls) {
    mine.d = null;
    mine.ui = { problem: 'This class opens on its own page.' };
    paint();
    return s;
  }
  try {
    await ready();
    const d = await api.sessionDetail(cls);
    if (cur !== mine) return s;
    mine.d = d;
    mine.skew = Number.isFinite(d?.now) ? d.now - Date.now() : 0;
  } catch (err) {
    if (cur !== mine) return s;
    mine.ui = { problem: S.problemWords(err, 'Could not open the class. Check your connection and try again.') };
  }
  paint();
  flush(); // what an earlier visit kept goes now, if there is a signal
  return s;
}
