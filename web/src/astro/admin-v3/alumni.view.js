// The new Admin (v3), Follow alumni: the drawing (docs/build/ADMIN-V3-ALUMNI-PLAN.md, built from the owner's approved
// mockups/alumni/alumni.src.html). The one question: "where are the people we trained, 6 and 12 months later?"
// Pure string building: no DOM, no clock (the caller passes today), no network. Every value that came from data goes
// through esc() (src/static/esc.js, passed in with useEscape). Links go to pages of this app only.
//
// The data the view reads (the source's load(), see alumni.client.js and alumni.mock.js):
//   { cohort: { id, name, ended: 'YYYY-MM-DD' } | null, today: 'YYYY-MM-DD', months: [6, 12], known: boolean,
//     people: [{ id, name, answers: { <month>: { text, on: 'YYYY-MM-DD' } } }] }
// known is false when nobody stores the answers yet: then no number of answers is drawn (never a zero), no dots, and
// nothing is put first because of an answer.
//
// The pieces: renderTrack (Ended, 6 months, 12 months), renderSummary + renderDots (the big numeral and the people as
// dots), renderPeople + renderRows (the list, folded), renderPerson (one person's page), renderMessage (loading, empty,
// error), barHtml (the one main button), subOf and titleOf (the toolbar's line and title).

import { faceHtml } from './parts/face.js';

let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
}
const need = () => {
  if (!esc) throw new Error('admin-v3/alumni.view.js: call useEscape(esc) first');
};

export const FOLD = 7; // people shown before "Show all"
export const PEOPLE = '/admin-v3/people';
export const SELF = '/admin-v3/alumni';
// an id is any short text without control characters; it only ever reaches a link through encodeURIComponent and esc()
const ID_OK = (id) => typeof id === 'string' && id.length >= 1 && id.length <= 200 && !/[\x00-\x1f\x7f]/.test(id);
/** A note just opened by a tap is not closed by the next tap of the same double tap (ms). */
export const NOTE_GRACE = 400;
export const noteGraceOver = (openedAt, now) => !(Number.isFinite(openedAt) && now - openedAt < NOTE_GRACE);

// links only ever go to a page of this app: a path starting with one "/" (never "//", a scheme or javascript:)
export const safeHref = (href) => {
  const s = String(href || '');
  const flat = s.replace(/[\x00-\x20\x7f]/g, ''); // control characters and spaces gone: what a browser may read it as
  if (flat.startsWith('//') || flat.startsWith('/\\') || flat.includes(':')) return '#';
  return /^\/(?![/\\])[^\x00-\x20\x7f]*$/.test(s) ? s : '#';
};
/** The query a link carries, so review mode survives the click (only ?mock=1). */
export const carry = (mock) => (mock ? '?mock=1' : '');
export const peopleHref = (mock) => safeHref(`${PEOPLE}${carry(mock)}`);
export const selfHref = (mock) => safeHref(`${SELF}${carry(mock)}`);
/** A person's own page is a state of this page: an address hash. */
export const personHref = (id) => (ID_OK(id) ? `#person-${encodeURIComponent(String(id))}` : '#');
/** The person an address hash names, or null. Any id without control characters is taken; it only names a person if the list has them. */
export function parseHash(hash) {
  const m = /^#person-([^/?#]{1,1200})$/.exec(String(hash || ''));
  if (!m) return null;
  let id;
  try {
    id = decodeURIComponent(m[1]);
  } catch {
    return null;
  }
  return ID_OK(id) ? id : null;
}

// ---------- dates (ISO days, no clock, no time zone: a day is a day) ----------

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const okIso = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const parts = (iso) => ({ y: Number(iso.slice(0, 4)), m: Number(iso.slice(5, 7)), d: Number(iso.slice(8, 10)) });
/** "14 April" or, short, "14 Apr" */
export function fmtDay(iso, short = false) {
  if (!okIso(iso)) return '';
  const p = parts(iso);
  const name = MONTHS[p.m - 1];
  return `${p.d} ${short ? name.slice(0, 3) : name}`;
}
/** "12 October 2025" */
export const fmtFull = (iso) => (okIso(iso) ? `${fmtDay(iso)} ${parts(iso).y}` : '');
/** The day n months after iso. A day that the later month does not have becomes that month's last day (31 Aug + 6 months is 28 Feb). */
export function addMonths(iso, n) {
  if (!okIso(iso)) return '';
  const p = parts(iso);
  const t = p.y * 12 + (p.m - 1) + n;
  const y = Math.floor(t / 12);
  const m = t % 12;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return `${String(y).padStart(4, '0')}-${String(m + 1).padStart(2, '0')}-${String(Math.min(p.d, last)).padStart(2, '0')}`;
}
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** The first letters of the first two words of a name. */
export function initials(name) {
  const w = String(name || '').trim().split(/\s+/).filter(Boolean);
  const out = w.slice(0, 2).map((x) => Array.from(x)[0].toUpperCase()).join('');
  return out || '?';
}

// ---------- the view model ----------

/**
 * What the page shows for one choice of check.
 *   data      the source's answer (see the top of this file)
 *   m         the check on screen (6 or 12); anything else opens the last check that went out
 *   all       the list is open (Show all)
 *   reminded  { <month>: Set or array of ids } reminded today (review mode only)
 *   mock      review mode: links keep ?mock=1, Remind may be drawn
 *   canRemind the source can send reminders (review mode only)
 */
export function build(data, { m = null, all = false, reminded = {}, mock = false, canRemind = false } = {}) {
  const d = data || {};
  const cohort = d.cohort && okIso(d.cohort.ended) ? d.cohort : null;
  const months = [...new Set((Array.isArray(d.months) ? d.months : []).map(Number).filter((x) => Number.isInteger(x) && x > 0))].sort((a, b) => a - b);
  const today = okIso(d.today) ? d.today : '';
  const known = d.known === true;
  const checks = cohort ? months.map((n) => { const on = addMonths(cohort.ended, n); return { m: n, on, sent: !!today && on <= today }; }) : [];
  if (!cohort || !checks.length) return { state: 'empty', mock, cohortName: '', checks: [], people: [], rows: [] };
  const pick = checks.find((c) => c.m === Number(m)) || checks.filter((c) => c.sent).pop() || checks[0];
  const remSet = (n) => new Set(reminded?.[n] || []);
  const listed = Array.isArray(d.people) ? d.people : [];
  const kept = listed.filter((p) => p && ID_OK(String(p.id)));
  const hidden = listed.length - kept.length; // people whose id cannot be linked: counted, never dropped silently
  const people = kept
    .map((p) => {
      const a = {};
      for (const c of checks) {
        const x = p.answers?.[c.m];
        if (x && typeof x.text === 'string' && x.text.trim()) a[c.m] = { text: x.text, on: okIso(x.on) ? x.on : '' };
      }
      return { id: String(p.id), name: String(p.name || '').trim() || 'Unnamed', a };
    });
  const answered = (p, n) => known && !!p.a[n];
  const line = (p, c) => {
    if (answered(p, c.m)) return p.a[c.m].text;
    if (!known) return c.sent || checks.some((x) => x.m < c.m && x.sent) ? 'Not known yet' : 'Not asked yet';
    if (c.sent) return `No answer yet${remSet(c.m).has(p.id) ? ', reminded today' : ''}`;
    const before = checks.filter((x) => x.m < c.m && answered(p, x.m)).pop();
    if (before) return `At ${before.m} months: ${p.a[before.m].text}`;
    const asked = checks.filter((x) => x.m < c.m && x.sent).pop();
    return asked ? `No answer at ${asked.m} months` : 'Not asked yet';
  };
  const gotN = people.filter((p) => answered(p, pick.m)).length;
  const order = people
    .slice()
    .sort((a, b) => (pick.sent && known ? Number(answered(a, pick.m)) - Number(answered(b, pick.m)) : 0) || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
  const rows = order.map((p) => ({ id: p.id, name: p.name, ini: initials(p.name), done: answered(p, pick.m), line: line(p, pick) }));
  const left = known && pick.sent ? people.filter((p) => !answered(p, pick.m)) : [];
  const set = remSet(pick.m);
  const pending = left.filter((p) => !set.has(p.id));
  // everyone is shown (owner, 24 Nov 2026: no "Show all" folds); the fold markup stays hidden and unused
  const foldable = false;
  return {
    state: 'list', mock, known, canRemind: !!canRemind && mock,
    cohortName: String(cohort.name || '').trim() || 'Cohort', ended: cohort.ended,
    checks, m: pick.m, check: pick, total: people.length, hidden, answered: gotN,
    rows, foldable, open: foldable && !!all,
    pending: pending.map((p) => p.id), people,
    personLine: (p, c) => line(p, c),
    answeredBy: (p, n) => answered(p, n),
    remindedAt: (p, n) => remSet(n).has(p.id),
  };
}

/** The line beside the toolbar title: "Cohort 1, ended 12 October 2025". */
export const subOf = (vm) => (vm && vm.state === 'list' ? `${vm.cohortName}, ended ${fmtFull(vm.ended)}` : '');
/** The toolbar title. */
export const titleOf = (vm, person = null) => (person ? person.name : 'Follow alumni');

// ---------- the drawing ----------

const svg = (path, cls = 'al-i') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${path}</svg>`;
const BACK = svg('<path d="M15 6l-6 6 6 6"/>');
const NEXT = '<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 5l7 7-7 7" stroke-width="2.4"/></svg>';
const DOWN = svg('<path d="M6 9l6 6 6-6"/>');

const back = (href, label, attr) => `<a class="al-back" href="${esc(safeHref(href))}" ${attr}>${BACK}<span>${esc(label)}</span></a>`;

/** Ended, then each check, drawn as time. The ring (al-halo) is moved by the page to the check on screen. */
export function renderTrack(vm) {
  need();
  const n = vm.checks.length + 1;
  const lines = vm.checks.map((c) => `<i${c.sent ? '' : ' class="later"'}></i>`).join('');
  const stops = vm.checks
    .map((c) => `<button type="button" class="al-stop" data-m="${esc(c.m)}" data-sent="${c.sent ? 1 : 0}" aria-pressed="${c.m === vm.m}"><span class="al-node${c.sent ? '' : ' later'}"></span>${esc(c.m)} months</button>`)
    .join('');
  return `<div class="al-track" id="al-track" role="group" aria-label="Check" style="grid-template-columns:repeat(${esc(n)},1fr)"><span class="al-lines" style="width:${esc((100 * (n - 1)) / n)}%">${lines}</span><span class="al-halo" id="al-halo"></span><div class="al-stop"><span class="al-node"></span>Ended</div>${stops}</div>`;
}

/** The big numeral and the words under it. A number that is not stored is drawn quietly as n/a, never as a zero. */
export function renderSummary(vm) {
  need();
  const c = vm.check;
  let num;
  let word;
  let sub = '';
  const unset = `The ${vm.checks.map((x) => x.m).join(' and ')} month check has not been set up yet.`;
  const hid = vm.hidden ? `${plural(vm.hidden, 'person', 'people')} not shown.` : '';
  if (c.sent) {
    if (!vm.known) return `<p>${esc([unset, hid].filter(Boolean).join(' '))}</p>`; // no count: nothing says who answered
    num = `<span class="al-num">${esc(vm.answered)}</span>`;
    word = `of ${vm.total} have answered`;
    sub = `It went out by itself on ${fmtDay(c.on)}.`;
  } else {
    num = `<span class="al-num">${esc(fmtDay(c.on, true))}</span>`;
    word = `is when the ${c.m} month check goes out`;
    sub = vm.known ? `It goes out by itself, to all ${vm.total}.` : unset;
  }
  if (hid) sub = `${sub} ${hid}`;
  return `<div class="al-n">${num}<span class="al-w">${esc(word)}</span></div>${sub ? `<p>${esc(sub)}</p>` : ''}`;
}

/** The people as dots: one each, filled for each who answered. Only for a check that went out and answers that are stored. */
export function dotsShown(vm) {
  return !!vm.known && !!vm.check.sent;
}
export function renderDots(vm) {
  need();
  const on = dotsShown(vm) ? vm.answered : 0;
  const label = dotsShown(vm) ? `${vm.answered} of ${vm.total} have answered` : 'Not sent yet';
  return `<div class="al-dots" id="al-dots" role="img" aria-label="${esc(label)}"${dotsShown(vm) ? '' : ' hidden'}>${vm.rows.map((_, i) => `<i${i < on ? ' class="on"' : ''}></i>`).join('')}</div>`;
}

/** One row per person: a face, the name, one quiet line. The row is a link to the person's own page. remind (the
 * phone's Remind row, remindRowHtml) sits after the last person with no answer yet. */
export function renderRows(rows, remind = '') {
  need();
  const last = remind ? rows.map((r) => r.done).lastIndexOf(false) : -1;
  return rows
    .map((r, i) => `<li class="ax-row"><a class="ax-rowlink" href="${esc(personHref(r.id))}" data-id="${esc(r.id)}" data-ctx="row">${faceHtml({ id: r.id }, { size: 28, cls: `al-face${r.done ? '' : ' no'}` })}<div><b>${esc(r.name)}</b><p>${esc(r.line)}</p></div><span class="ax-end">${NEXT}</span></a></li>${i === last ? remind : ''}`)
    .join('');
}

/** The phone's Remind: a row at the end of the people with no answer yet, in place of the toolbar's button (declutter
 * review 25 Nov 2026). Drawn only when the toolbar's button would be; the computer never shows it. */
export function remindRowHtml(vm) {
  need();
  if (!barHtml(vm)) return '';
  return `<li class="ax-row al-remrow"><button type="button" class="al-remind" data-remind>${esc(`Remind ${plural(vm.pending.length, 'person', 'people')}`)}</button></li>`;
}

export const allLabel = (vm) => (vm.open ? 'Show fewer' : `Show all ${vm.rows.length}`);

/** The list: seven rows, then the rest folded behind "Show all N". The two lists and the button stay in place when the check changes. */
export function renderPeople(vm) {
  need();
  const head = vm.foldable ? vm.rows.slice(0, FOLD) : vm.rows;
  const rest = vm.foldable ? vm.rows.slice(FOLD) : [];
  const empty = vm.rows.length ? '' : '<p class="ax-empty">Nobody in this cohort yet</p>';
  return `<ul class="al-list" id="al-first">${renderRows(head, remindRowHtml(vm))}</ul>${empty}<div class="al-more${vm.open ? ' open' : ''}" id="al-more"${vm.foldable ? '' : ' hidden'}><ul class="al-list" id="al-rest">${renderRows(rest)}</ul></div>` +
    `<button type="button" class="al-all" id="al-all" aria-expanded="${vm.open}" aria-controls="al-more"${vm.foldable ? '' : ' hidden'}><span>${esc(allLabel(vm))}</span>${DOWN}</button>`;
}

/** The list page. */
export function renderPage(vm) {
  need();
  if (vm.state !== 'list') return renderMessage('No cohort has ended yet', { mock: vm.mock });
  return `<div class="ax-inner ax-al"><h1 class="vh" id="al-h" tabindex="-1">Follow alumni</h1>` +
    // one way back: the toolbar's arrow to People (declutter review 25 Nov 2026: the arrow and a "People" link both)
    renderTrack(vm) +
    `<div class="ax-group al-sum"><div class="al-big" id="al-big">${renderSummary(vm)}</div>${renderDots(vm)}</div>` +
    `<h2 class="ax-gh">People</h2><div class="ax-group al-people" id="al-people">${renderPeople(vm)}</div></div>`;
}

/** One person's own page: their answer at each check. */
export function renderPerson(vm, id) {
  need();
  const p = (vm.people || []).find((x) => x.id === id);
  if (!p) return renderMessage('That person is not in this cohort', { mock: vm.mock, to: 'list' });
  const items = vm.checks
    .map((c) => {
      const a = p.a[c.m];
      const have = vm.answeredBy(p, c.m);
      const rem = vm.remindedAt(p, c.m);
      const main = have ? a.text : c.sent ? (vm.known ? 'No answer yet' : 'Not known yet') : 'Not asked yet';
      const when = have ? `answered ${a.on ? fmtDay(a.on) : ''}`.trim() : c.sent ? (rem ? 'reminded today' : vm.known ? `asked ${fmtDay(c.on)}` : fmtDay(c.on)) : `goes out ${fmtDay(c.on)}`;
      return `<li class="ax-row plain al-ans"><div><b${have ? '' : ' class="q"'}>${esc(main)}</b><p>${esc(`${c.m} months, ${when}`)}</p></div></li>`;
    })
    .join('');
  return `<div class="ax-inner ax-al"><h1 class="vh al-pname" id="al-h" tabindex="-1">${esc(p.name)}</h1>${back(selfHref(vm.mock), 'Follow alumni', 'data-list')}` +
    `<h2 class="ax-gh">Where they are now</h2><ul class="ax-group">${items}</ul></div>`;
}

/** Loading, no finished cohort, or an error: one quiet line in a group. */
export function renderMessage(text, { mock = false, busy = false, to = 'people' } = {}) {
  need();
  const link = to === 'list' ? back(selfHref(mock), 'Follow alumni', 'data-list') : back(PEOPLE + carry(mock), 'People', 'data-people');
  return `<div class="ax-inner ax-al"${busy ? ' aria-busy="true"' : ''}><h1 class="vh" id="al-h" tabindex="-1">Follow alumni</h1>${link}<p class="ax-group ax-empty" role="status">${esc(text)}</p></div>`;
}
export const renderLoading = () => renderMessage('Loading', { busy: true });
export const renderError = (mock = false) => renderMessage('Follow alumni could not load. Try again in a minute.', { mock });

/** The toolbar's one main button: remind the people who have not answered. Review mode only; nothing otherwise. */
export function barHtml(vm) {
  need();
  if (!vm || vm.state !== 'list' || !vm.canRemind || !vm.pending.length) return '';
  return `<button type="button" class="p-button al-go" id="al-go">${esc(`Remind ${plural(vm.pending.length, 'person', 'people')}`)}</button>`;
}

/** The small note at the foot, with Undo. */
export const noteHtml = (text) => `<span>${esc(text)}</span><button type="button" data-undo>Undo</button>`;
