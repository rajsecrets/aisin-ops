// The new Admin (v3), Classes, as a week strip and class tickets (mockup M2, approved 24 Nov 2026: mockups/m2-classes).
// The HTML of the page from what admin v2's sessionsWeek returns (admin-v2/sessions.server.js); admin-v3/sessions.client.js
// loads it and calls these through its views option. Pure string building; every value goes through esc().
//
//   the week strip: seven days, each class a small mark (crimson when it needs the team); a day scrolls to its tickets
//   the class that needs you first, as a wide ticket that says what to do
//   every other class of the week as a ticket, by day: the stub (day, date, time), the group, the facilitator, the status
//   a ticket opens the class as a sheet (sessions.sheet.view.js, wired in sessions.client.js); right click: Open, Copy link
//   the foot: the zone, once
//
// "class", never "session", in the words on screen. Everyone is shown: no fold.

import { formatTime, zoneAbbr, zonedParts } from '../../../../shared/time.js';
import { needPower, plain } from './plain.js';
import { faceHtml } from './parts/face.js';

let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
}
const need = () => {
  if (!esc) throw new Error('admin-v3/sessions.view.js: call useEscape(esc) first');
};
/** esc() for the sheet views beside this file. */
export const e = (v) => {
  need();
  return esc(v);
};

const P = {
  chev: '<path d="M9 5l7 7-7 7" stroke-width="2.4"/>',
  back: '<path d="M15 5l-7 7 7 7" stroke-width="2.4"/>',
  more: '<circle cx="5" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="19" cy="12" r="1.4" fill="currentColor"/>',
};
export const ic = (k) => `<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${P[k]}</svg>`;

export const SHOWN = 7; // rows before "Show all"

const DAYS = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "7:00 pm", without the zone (the foot names it once) */
export const hm = (ms, zone) => formatTime(ms, zone).split(' ').slice(0, 2).join(' ');
/** "Tue 1 Dec" */
export const dayWords = (ms, zone) => {
  const p = zonedParts(ms, zone);
  return `${DAYS[p.weekday]} ${p.day} ${MONTHS[p.month - 1]}`;
};
/** "Tue 1 Dec, 7:00 to 9:00 pm", or "Sat 5 Dec, 10:30 am to 12:30 pm" */
export function whenWords(start, end, zone) {
  if (start == null) return 'No time yet';
  const day = dayWords(start, zone);
  if (end == null) return `${day}, ${hm(start, zone)}`;
  const [a, am] = hm(start, zone).split(' ');
  const b = hm(end, zone);
  return `${day}, ${b.endsWith(am) ? a : `${a} ${am}`} to ${b}`;
}

/** The server and the old Admin say "session"; this screen says "class". */
export const classWords = (s) =>
  String(s ?? '')
    .replace(/\bSessions\b/g, 'Classes')
    .replace(/\bsessions\b/g, 'classes')
    .replace(/\bSession\b/g, 'Class')
    .replace(/\bsession\b/g, 'class');

export const facWords = (r) => {
  const f = (r.facilitators || []).join(' and ') || 'No facilitator yet';
  return r.substitutes?.length ? `${f}, ${r.substitutes.join(' and ')} standing in` : f;
};

/**
 * The status of a class in words. tone: need and live (crimson), plain (grey). A class on the calendar is normal: the
 * row says nothing. A held class says "Held" in grey, so a check-in shows on the row.
 */
export function statusOf(r, zone) {
  switch (r.chip) {
    case 'presumed':
      return { text: 'Held, no check-in', tone: 'need' };
    case 'waiting':
      return { text: 'Waiting for check-in', tone: 'need' };
    case 'reminded':
      return { text: 'Check-in reminder sent', tone: 'need' };
    case 'live':
      return { text: r.endsAt != null ? `In class until ${hm(r.endsAt, zone)}` : 'In class', tone: 'live' };
    case 'moved':
      return { text: r.movedFrom != null ? `Moved from ${dayWords(r.movedFrom, zone)}` : 'Moved', tone: 'plain' };
    case 'notHeld':
      return { text: 'Not held, new date due', tone: 'need' };
    case 'skipped':
      return { text: 'Skipped this week', tone: 'plain' };
    case 'held':
      return { text: 'Held', tone: 'plain' }; // quiet grey: after Mark held the row has to show it
    default:
      return { text: '', tone: 'plain' }; // on the calendar: normal, so nothing
  }
}

/** "Group D, class 3" */
export const classTitle = (r) => `${r.groupName}, class ${r.number}`;

/** "Tue 24 Nov, week 4": where a moved class went. start and end: the shown week's; the week of the new time follows from them. */
export function movedTo(startsAt, week, zone) {
  const day = dayWords(startsAt, zone);
  if (!week || !Number.isFinite(week.start) || !Number.isFinite(week.end)) return day;
  const WEEK = 7 * 86400000;
  const n = startsAt >= week.end ? week.n + 1 + Math.floor((startsAt - week.end) / WEEK) : startsAt < week.start ? week.n - Math.ceil((week.start - startsAt) / WEEK) : week.n;
  return n >= 1 ? `${day}, week ${n}` : day;
}

// a class moved to another week leaves this week's list: a quiet line says where it went (vm.gone: [{ id, title, to }])
function goneRows(vm, list) {
  const here = new Set(list.map((r) => r.id));
  return (vm.gone || [])
    .filter((g) => !here.has(g.id))
    .map((g) => `<li class="ax-row plain ax-ss-gone" data-gone="${esc(g.id)}"><div><b>${esc(g.title)}</b><p>${esc(`Moved to ${g.to}`)}</p></div></li>`)
    .join('');
}

/** The classes of the week in the order shown: what needs the team first, then by time (as the server sent them). */
export const ordered = (items) => [...(items || [])].sort((a, b) => (b.needsTeam ? 1 : 0) - (a.needsTeam ? 1 : 0));

/** "Times are IST." */
export const footWords = (vm) => `Times are ${zoneAbbr(vm.now ?? Date.now(), vm.zone)}.`;

const H1 = '<h1 class="vh" tabindex="-1">Classes</h1>'; // the toolbar and the sidebar say Classes

// a face for a facilitator, seeded from a hash of the name (the server sends names only; the seed is never shown)
const seedOf = (name) => {
  let h = 2166136261;
  for (const ch of String(name)) h = Math.imul(h ^ ch.codePointAt(0), 16777619) >>> 0;
  return `fac-${h.toString(36)}`;
};
const facFace = (name) => faceHtml({ uid: seedOf(name) }, { size: 24 });

/** The kind of a class for its mark and status dot: need, live, held, moved, coming. */
export function kindOf(r) {
  if (r.chip === 'live') return 'live';
  if (r.needsTeam) return 'need';
  if (r.chip === 'held') return 'held';
  if (r.chip === 'moved' || r.chip === 'skipped') return 'moved';
  return 'coming';
}

const DAY_MS = 86400000;
const dayKey = (ms, zone) => {
  const p = zonedParts(ms, zone);
  return `${p.year}-${p.month}-${p.day}`;
};
/** The seven days of the shown week: { key, ms (noon), wd, day, month, today }. */
export function weekDays(vm) {
  const w = vm.week;
  if (!w || !Number.isFinite(w.start)) return [];
  const today = dayKey(vm.now ?? Date.now(), vm.zone);
  return Array.from({ length: 7 }, (_, i) => {
    const ms = w.start + i * DAY_MS + DAY_MS / 2;
    const p = zonedParts(ms, vm.zone);
    const key = dayKey(ms, vm.zone);
    return { key, ms, wd: DAYS[p.weekday], day: p.day, month: MONTHS[p.month - 1], today: key === today };
  });
}

/** What the status line of a ticket says when nothing is out of the ordinary: Today, Tomorrow, or the day. */
export function plainStatus(r, vm) {
  if (r.startsAt == null) return 'No time yet';
  const now = vm.now ?? Date.now();
  const k = dayKey(r.startsAt, vm.zone);
  if (k === dayKey(now, vm.zone)) return 'Today';
  if (k === dayKey(now + DAY_MS, vm.zone)) return 'Tomorrow';
  return dayWords(r.startsAt, vm.zone);
}

/** "2 hours", "90 min" */
export const lengthWords = (r) => {
  const m = r.startsAt != null && r.endsAt != null ? Math.round((r.endsAt - r.startsAt) / 60000) : 0;
  if (!(m > 0)) return '';
  return m % 60 ? `${m} min` : `${m / 60} ${m === 60 ? 'hour' : 'hours'}`;
};

// what the team should do about a class that needs it, in one sentence
const ASK = {
  presumed: 'No one checked in. Feedback opens only after a check-in.',
  waiting: 'The facilitator has not said if the class met. Feedback opens only after a check-in.',
  reminded: 'We reminded the facilitator to check in. No answer yet.',
  notHeld: 'This class did not happen. It needs a new date.',
};

function strip(vm, list) {
  const days = weekDays(vm);
  if (!days.length) return '';
  const cells = days
    .map((d) => {
      const mine = list.filter((r) => r.startsAt != null && dayKey(r.startsAt, vm.zone) === d.key);
      const marks = mine.length
        ? mine.map((r) => `<span class="ss-mk ${kindOf(r)}">${esc(r.letter || r.groupName)} <small>${esc(hm(r.startsAt, vm.zone))}</small></span>`).join('')
        : '<span class="ss-none">No class</span>';
      const label = `${d.wd} ${d.day} ${d.month}, ${mine.length} ${mine.length === 1 ? 'class' : 'classes'}`;
      return `<button type="button" class="ss-day${d.today ? ' today' : ''}" data-day="${esc(d.key)}" aria-label="${esc(label)}"><span class="ss-dn"><b>${esc(d.day)}</b><span>${esc(d.today ? 'Today' : d.wd)}</span></span><span class="ss-marks">${marks}</span></button>`;
    })
    .join('');
  return `<div class="ss-strip pt-fade-x" role="group" aria-label="This week">${cells}</div>`;
}

function ticket(r, vm, feat, same = {}) {
  const p = r.startsAt != null ? zonedParts(r.startsAt, vm.zone) : null;
  const k = kindOf(r);
  const s = statusOf(r, vm.zone);
  const say = s.text || plainStatus(r, vm);
  const dateOnly = !s.text && !['Today', 'Tomorrow'].includes(say); // the stub already shows the day: a phone does not print it again
  const fac = r.facilitators?.[0];
  // what every class of the week shares (its number, its length) is said once over the list on a phone (ss-same)
  const part = (t, common) => (t ? `<span${common ? ' class="ss-same"' : ''}>${esc(t)}</span>` : '');
  const meta = [part(`Class ${r.number}`, same.number === r.number), part(r.trackName), part(lengthWords(r), same.length === lengthWords(r))].filter(Boolean).join('');
  const people = r.expected > 0 ? `<span class="ss-n">${esc(r.expected)} ${r.expected === 1 ? 'person' : 'people'}</span>` : '';
  const ask = feat ? ASK[r.chip] || '' : '';
  const stub = p ? `<span>${esc(DAYS[p.weekday])}</span><b>${esc(p.day)}</b><small>${esc(MONTHS[p.month - 1])}</small><em>${esc(hm(r.startsAt, vm.zone))}</em>` : '<span>No time</span>';
  const facPill = fac ? `<span class="ss-fac">${facFace(fac)}${esc(facWords(r))}</span>` : `<span class="ss-fac none">${esc(facWords(r))}</span>`;
  const doIt = feat ? `${ask ? `<p class="ss-ask">${esc(ask)}</p>` : ''}<div class="ss-do"><button type="button" class="ss-go" data-class="${esc(r.id)}" aria-haspopup="dialog">Open the class</button></div>` : '';
  return `<article class="ss-tk${feat ? ' feat' : ''}" data-ctx-class="${esc(r.id)}" data-day="${esc(r.startsAt != null ? dayKey(r.startsAt, vm.zone) : '')}"><div class="ss-stub">${stub}</div><div class="ss-body"><div><h3><button type="button" class="ss-open" data-class="${esc(r.id)}" aria-haspopup="dialog">${esc(r.groupName)}</button></h3><p class="ss-meta">${meta}</p></div><div class="ss-ppl">${facPill}${people}</div>${doIt}<p class="ss-st ${k}${dateOnly ? ' ss-date' : ''}"><i></i>${esc(say)}</p></div></article>`;
}

/**
 * The phone's one week line (under 760 px; sessions.css hides it above): Back and Next between the weeks, the week in
 * words, and More (Add a class, Skip a week, as the kit menu). The toolbar's week buttons and More are not drawn there.
 */
export function phoneWeekHtml(vm) {
  const w = vm.week;
  if (!w) return '';
  const nowN = w.current ? w.n : vm.nowWeek;
  const go = (n, word, k) =>
    n >= 1 && n <= w.of ? `<button type="button" class="ss-pw-b" data-week="${esc(n)}" data-ctx="week" aria-label="${esc(`${word}, week ${n}`)}">${ic(k)}</button>` : '<span class="ss-pw-b" aria-hidden="true"></span>';
  const more = vm.can?.move ? `<button type="button" class="ss-pw-b" data-ss-more aria-haspopup="menu" aria-label="More">${ic('more')}</button>` : '';
  return `<div class="ss-pw">${go(w.n - 1, 'Back', 'back')}<p class="ss-pw-t">${esc(`Week ${w.n} of ${w.of}`)}${w.n === nowN ? '<span class="ax-ss-now">now</span>' : ''}</p>${go(w.n + 1, 'Next', 'chev')}${more}</div>`;
}

/** The classes of the week by time, for the tickets. */
const byTime = (items) => [...(items || [])].sort((a, b) => (a.startsAt ?? Infinity) - (b.startsAt ?? Infinity));

/** The whole page (inside the frame's main area). Everyone is shown, no fold. */
/**
 * The quiet line over the week: what is kept on this phone (vm.queueLine, the words sessions.sheet.view.js queueWords
 * makes), and in the sample only the switch that plays "no signal" (vm.sample: { off }). Always drawn, so the client can
 * say a new state in it without drawing the page again.
 */
export function queueLineHtml(vm) {
  need();
  const sw = vm.sample ? `<button type="button" class="ss-cn-sig" data-ss-signal aria-pressed="${!!vm.sample.off}">Sample: no signal</button>` : '';
  return `<div class="ss-qw"><p class="ss-q" id="ss-q" role="status">${esc(vm.queueLine || '')}</p>${sw}</div>`;
}

export function renderPage(vm) {
  need();
  if (!vm.week) return `<div class="ax-inner ax-ss">${H1}<p class="ax-group ax-empty">This cohort has no first week yet. Classes appear once groups are published.</p></div>`;
  if (!vm.items?.length) return `<div class="ax-inner ax-ss">${H1}${phoneWeekHtml(vm)}${queueLineHtml(vm)}${strip(vm, [])}<p class="ax-group ax-empty ss-gap">No classes in week ${esc(vm.week.n)}.</p></div>`;
  const list = byTime(vm.items);
  const feat = ordered(list).find((r) => r.needsTeam) || null;
  const rest = list.filter((r) => r !== feat);
  const held = list.filter((r) => r.chip === 'held' || r.chip === 'presumed').length;
  const gone = goneRows(vm, list);
  const count = `${list.length} ${list.length === 1 ? 'class' : 'classes'}${held ? `, ${held} held` : ''}`;
  const one = (f) => (list.length > 1 && list.every((r) => f(r) === f(list[0])) ? f(list[0]) : null);
  const same = { number: one((r) => r.number), length: one((r) => lengthWords(r)) || null };
  const sameWords = [same.number != null ? `Class ${same.number}` : '', same.length ? `${same.length} each` : ''].filter(Boolean).join(', ');
  return `<div class="ax-inner ax-ss">${H1}
${phoneWeekHtml(vm)}${queueLineHtml(vm)}${strip(vm, list)}
${feat ? `<p class="ss-lab"><span>Needs you</span></p><div class="ss-tix">${ticket(feat, vm, true, same)}</div>` : ''}
${rest.length ? `<p class="ss-lab"><span>This week, by day${sameWords ? `<span class="ss-samew">, ${esc(sameWords.replace(/^C/, 'c'))}</span>` : ''}</span><span>${esc(count)}</span></p><div class="ss-tix">${rest.map((r) => ticket(r, vm, false, same)).join('')}</div>` : ''}
${gone ? `<ul class="ax-group ss-gone">${gone}</ul>` : ''}
<p class="ax-ss-foot">${esc(footWords(vm))}</p></div>`;
}

/** The weeks, for the toolbar: one glass group, the shown week pressed, the current week marked "now". */
export function weekBarHtml(vm) {
  need();
  const w = vm.week;
  if (!w || !(w.of > 1)) return '';
  const nowN = w.current ? w.n : vm.nowWeek;
  const btns = Array.from({ length: w.of }, (_, i) => i + 1)
    .map((n) => `<button type="button" class="p-toolbar-btn p-toolbar-text-btn" data-week="${esc(n)}" aria-pressed="${n === w.n}">Week ${esc(n)}${n === nowN ? '<span class="ax-ss-now">now</span>' : ''}</button>`)
    .join('');
  return `<div class="p-toolbar-group ax-ss-weeks" role="group" aria-label="Week">${btns}</div>`;
}

/** The "more" menu of the toolbar: Add a class and Skip a week, for someone with the Sessions power. */
export function moreHtml(vm) {
  need();
  if (!vm.can?.move) return '';
  const skip = vm.week ? '<button type="button" role="menuitem" data-act="skip" aria-haspopup="dialog">Skip a week</button>' : '';
  return `<button type="button" class="p-toolbar-circle ax-kit-more" data-menu aria-haspopup="menu" aria-expanded="false" aria-controls="ax-ss-menu" aria-label="More">${ic('more')}</button><div class="ax-kit-menu" id="ax-ss-menu" role="menu" aria-label="More" hidden><button type="button" role="menuitem" data-act="add" aria-haspopup="dialog">Add a class</button>${skip}</div>`;
}

export function renderLoading(text = 'Loading this week') {
  need();
  return `<div class="ax-inner ax-ss" aria-busy="true">${H1}<p class="ax-group ax-empty" role="status">${esc(text)}</p></div>`;
}

// the server's refusal for a missing power ("You need the Sessions, Attendance or Groups power in this cohort.")
export const isPowerRefusal = (message) => /^You need the .{1,80} power/i.test(String(message || '').trim());

export function renderError(message) {
  need();
  // nothing broke and trying again cannot help: say which power, the same line as every other page, with no button
  if (isPowerRefusal(message)) return `<div class="ax-inner ax-ss">${H1}<div class="ax-group ax-empty" role="alert"><p>${esc(needPower('Classes'))}</p></div></div>`;
  return `<div class="ax-inner ax-ss">${H1}<div class="ax-group ax-empty" role="alert"><p><b>Classes could not load.</b> ${esc(classWords(plain(message, '')) || 'Check your connection and try again.')}</p><button type="button" class="p-button ax-ss-btn" data-retry>Try again</button></div></div>`;
}

/** After each draw: the weeks (after the title) and the "more" menu (before the frame's search), in the toolbar. */
export function afterDraw(vm, root, setSlot = (el, html) => (el.innerHTML = html)) {
  const doc = root?.ownerDocument;
  const bar = doc?.querySelector('.ax-bar');
  if (!bar) return;
  const slot = (id, cls, place) => {
    let s = doc.getElementById(id);
    if (!s) {
      s = doc.createElement('div');
      s.id = id;
      s.className = cls;
      place(s);
    }
    return s;
  };
  const sub = doc.getElementById('ax-sub');
  const tools = doc.getElementById('v2-topr');
  const weeks = slot('ax-ss-bar', 'ax-ss-bar', (s) => (sub ? sub.after(s) : bar.append(s)));
  setSlot(weeks, weekBarHtml(vm));
  // a narrow bar: the chosen week scrolls into view inside the weeks (audit 25 Nov: it was cut on the left)
  const on = weeks.querySelector?.('[aria-pressed="true"]');
  if (on && weeks.scrollWidth > weeks.clientWidth) weeks.scrollLeft = Math.max(0, on.offsetLeft - weeks.offsetLeft - (weeks.clientWidth - on.offsetWidth) / 2);
  setSlot(slot('ax-ss-more', 'ax-kit-bar', (s) => (tools ? tools.before(s) : bar.append(s))), moreHtml(vm));
}
