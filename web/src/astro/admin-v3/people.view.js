// The new Admin (v3), People and one person, in the Apple look (owner approved 18 Nov 2026,
// mockups/admin-desk/apple-people.src.html and apple-person.src.html, with the fixes in REVIEW-APPLE.md), made
// minimal on 19 Nov 2026 (MINIMALISM-GUIDE.md): a normal state says nothing, no legend, one main button.
// The HTML of the page from what admin v2's server returns (admin-v2/people.server.js listPeople and personStory).
// Pure string building; every value goes through esc() (src/static/esc.js, passed in with useEscape); links through
// safeHref. Styles: people.css beside this file. The taps: people.client.js. The Waitlist list: people.waitlist.js.
//
//   PEOPLE   the toolbar: People, then Participants n | Facilitators n | Waitlist, a search field, one Filter menu
//            (standing and track) and one "more" menu (Choose people, Add a facilitator)
//            one table: Name, Group, Classes (one dot per class) and a standing word only when it is not normal
//            choosing people: a box on each row, and the one main button "Write to n people"
//   PERSON   a page of its own (#person-<uid>), as in Contacts: the toolbar has Back to People, the one main button
//            Write to <name>, and a "more" menu (Correct a mark, Move group, Next cohort)
//            a face (never initials) and the name, then Course, Attendance (the dots, what is left, class by class folded) and
//            History (the newest five, the rest behind one row)
//   SHEETS   Write to people, Add a facilitator, Correct a mark: each a <dialog class="pv-sheet">

import { searchHtml } from '../ui/search.js';
import { formatDateTime, formatTime, zoneAbbr, zonedParts } from '../../../../shared/time.js';
import { BODY, CELLS, CERTS, CORRECT_TO, eventLine, REASON_MIN, statusWords, SUBJECT } from '../admin-v2/people.logic.js';
import { plain } from './plain.js';
import { nameList } from './people.waitlist.js';
import { dayLabel, isLocked, LOCKED_TEXT, shortDate } from '../admin-v2/people.view.js';
import { faceHtml } from './parts/face.js';
import { selectHtml } from '../ui/select.js';
import { fieldIcon } from '../ui/table.js';

let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
}
const need = () => {
  if (!esc) throw new Error('admin-v3/people.view.js: call useEscape(esc) first');
};

// links only ever go to a page of this app: a path starting with one "/" (never "//", a scheme or javascript:)
export const safeHref = (href) => (/^\/(?![/\\])/.test(String(href || '')) ? String(href) : '#');
// an email link only for a plain address (no spaces, quotes, angle brackets, a second "?", or "%" that a mail app
// could decode into a new line or header)
export const mailHref = (email) => (/^[^@\s<>"'?&#,;:%/\\]+@[^@\s<>"'?&#,;:%/\\]+\.[^@\s<>"'?&#,;:%/\\]+$/.test(String(email || '')) ? `mailto:${email}` : '#');

// the mockup's line drawings (24 grid, stroke)
const P = {
  chev: '<path d="M9 5l7 7-7 7" stroke-width="2.4"/>',
  back: '<path d="M15 5l-7 7 7 7" stroke-width="2.4"/>',
  find: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/>',
  more: '<path d="M6 12h.01M12 12h.01M18 12h.01" stroke-width="3"/>',
};
const ic = (k) => `<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${P[k]}</svg>`;

const num = (n) => Number(n || 0).toLocaleString('en-IN');
const DAYS = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || '';
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');
export const people = (n) => `${num(n)} ${n === 1 ? 'person' : 'people'}`;

/** One word for the weekly meeting across the new Admin: "class" (the shared logic says "session"). */
export const classWords = (s) =>
  String(s || '')
    .replace(/\bSessions\b/g, 'Classes')
    .replace(/\bSession\b/g, 'Class')
    .replace(/\bsessions\b/g, 'classes')
    .replace(/\bsession\b/g, 'class');

// ---------- the dots: one per class ----------

// attended: filled. missed: a ring with a line. open now or being counted: a ring with a dot. not held for them: a
// dash. still to come: a grey ring. Each dot says what it is (title and the spoken label), so there is no legend.
const DOT = { attended: 'y', elsewhere: 'y', missed: 'x', missedSoft: 'x soft', open: 'now', pending: 'now', notHeld: 'dash', notYet: '', none: '' };
export function dotsHtml(cells = []) {
  if (!cells.length) return '';
  const said = cells.map((c, i) => `Class ${i + 1}: ${(CELLS[c] || CELLS.none).label.toLowerCase()}`);
  return `<span class="pv-dots" role="img" aria-label="${esc(said.join('. '))}">${cells.map((c, i) => `<i class="${esc(DOT[c] ?? '')}" title="${esc(said[i])}"></i>`).join('')}</span>`;
}

// ---------- standing ----------

// the states that say nothing (guide 3: "Do not print On track on 38 rows; print only the 4 that are not")
const NORMAL_CERT = new Set(['onTrack', 'eligible']);
const NORMAL_FAC = new Set(['Active', 'Assigned', 'Pool']); // Pool is already said in the Groups column
// the same words as the Certificates tiles (review: "One miss left", not "At risk")
const CERT_WORDS = Object.freeze({ atRisk: 'One miss left', outOfReach: 'Cannot finish' });
export const certWord = (key) => CERT_WORDS[key] || CERTS[key]?.label || '';

/** The standing word of a row, only when it is not normal: "Cannot finish" in crimson (it needs you), a warning in
 *  ink, the rest quiet. A normal row gets an empty cell. */
export function standingHtml(p) {
  if (p.role === 'facilitator') return NORMAL_FAC.has(p.status) || !p.status ? '<span></span>' : `<span>${esc(cap(statusWords(p.status)))}</span>`;
  const c = CERTS[p.cert];
  if (!c || NORMAL_CERT.has(p.cert)) return '<span></span>';
  if (p.cert === 'outOfReach') return '<span class="pv-need">Cannot finish</span>';
  return `<span${c.tone === 'warn' || c.tone === 'bad' ? ' class="pv-warn"' : ''}>${esc(certWord(p.cert))}</span>`;
}

// ---------- the People page ----------

/** Follow alumni: one quiet link under the list, for the people who can open that page (an admin, or a People grant in
 *  any cohort, as alumni.client.js mayViewCohort asks per cohort). In review mode it is always drawn. */
export const ALUMNI = '/admin-v3/alumni';
export const mayFollowAlumni = (me, mock = false) =>
  mock === true || (!!me && (me.role === 'admin' || Object.values(me.powers || {}).some((l) => Array.isArray(l) && l.includes('peopleView'))));
export const alumniHtml = ({ show = false, mock = false } = {}) =>
  show ? `<div class="pv-follow"><a href="${esc(safeHref(`${ALUMNI}${mock ? '?mock=1' : ''}`))}" data-alumni>Follow alumni${ic('chev')}</a></div>` : '';

/** The page inside the frame's main area; the client draws the list into [data-body]. */
export function renderPage(body = '', { alumni = false, mock = false } = {}) {
  need();
  return `<div class="ax-inner pv-wide"><h1 class="vh" tabindex="-1">People</h1><div data-body>${body}</div>${alumniHtml({ show: alumni, mock })}</div>`;
}

/** The tabs in the toolbar: Participants n | Facilitators n | Waitlist. A filter is about participants. */
export function segHtml(vm) {
  need();
  const c = vm?.counts || {};
  const tab = (k, label) => {
    const on = k === 'participants' ? vm?.tab === k || (!!vm?.filter && vm?.tab !== 'waitlist') : vm?.tab === k && !vm?.filter;
    return `<button type="button" class="pv-segb${on ? ' on' : ''}" data-tab="${k}" aria-pressed="${on}">${esc(label)}${c[k] == null ? '' : ` ${esc(num(c[k]))}`}</button>`;
  };
  return `<span class="pv-seg" role="group" aria-label="Show">${tab('participants', 'Participants')}${tab('facilitators', 'Facilitators')}${tab('waitlist', 'Waitlist')}</span>`;
}

// the words of the Filter menu, the ones the Certificates tiles and the Standing column use
export const FILTER_WORDS = Object.freeze({ notPlaced: 'Not placed', notOnSlack: 'Not on Slack', atRisk: 'One miss left', outOfReach: 'Cannot finish' });
const trackOf = (vm) => (vm?.tracks || []).find((t) => t.id === vm?.trackId);

/** What the Filter button says: the filter and track in use, else "Filter". On the Waitlist it names the track. */
export function filterWord(vm) {
  if (vm?.tab === 'waitlist') return (vm.wlTracks || []).find((t) => t.id === vm.wlTrack)?.name || 'Track';
  const t = trackOf(vm);
  return [vm?.filter ? FILTER_WORDS[vm.filter] || 'Some people' : '', t ? t.short || t.name : ''].filter(Boolean).join(', ') || 'Filter';
}

/** The toolbar's frame, drawn once: a place for the tabs, the search field (kept while you type), and the buttons. */
export function barShell(q = '') {
  need();
  return `<span data-slot="seg"></span><span class="pv-acts">${searchHtml({ tag: 'form', formAttrs: 'role="search" data-search', cls: 'pv-search', id: 'pv-q', name: 'q', value: q, placeholder: 'Search', label: 'Search people by name or email', maxlength: 80 })}<span class="pv-acts" data-slot="acts"></span></span>`;
}

/** The buttons after the search field: Filter, then "more"; while choosing, Done and the one main button. */
export function actsHtml(vm) {
  need();
  const wl = vm?.tab === 'waitlist';
  const word = filterWord(vm);
  const used = !wl && word !== 'Filter';
  const filter = wl && (vm.wlTracks || []).length < 2 ? '' : `<button type="button" class="pv-tb${used ? ' on' : ''}" data-menu="filter" aria-haspopup="menu" aria-expanded="false">${esc(word)}</button>`;
  if (vm?.selecting && !wl) {
    const n = vm.picked?.size || 0;
    const main = n ? `<button type="button" class="p-button p-button-primary pv-btn" data-act="email">Write to ${esc(people(n))}</button>` : '<span class="pv-hint" role="status">Tick the names</span>';
    return `${filter}<button type="button" class="pv-tb" data-act="selectDone">Done</button>${main}`;
  }
  const more = moreMenu(vm) ? `<button type="button" class="p-toolbar-circle pv-moreb" data-menu="more" aria-haspopup="menu" aria-expanded="false" aria-label="More">${ic('more')}</button>` : '';
  return `${filter}${more}`;
}

const mi = (attrs, label, { on = null, value = '' } = {}) =>
  `<button type="button" class="pv-mi" role="${on == null ? 'menuitem' : 'menuitemradio'}"${on == null ? '' : ` aria-checked="${on}"`} ${attrs}><span>${esc(label)}</span>${value === '' ? '' : `<span class="pv-miv">${esc(value)}</span>`}</button>`;
const SEP = '<hr>';

/** The Filter menu: Everyone, the four standings with their counts, then the tracks. On the Waitlist: the tracks. */
export function filterMenu(vm) {
  need();
  if (vm?.tab === 'waitlist') return (vm.wlTracks || []).map((t) => mi(`data-wl-track="${esc(t.id)}"`, t.name, { on: t.id === vm.wlTrack })).join('');
  const c = vm?.counts || {};
  const standing = Object.entries(FILTER_WORDS).map(([k, w]) => mi(`data-filter="${k}"`, w, { on: vm?.filter === k, value: c[k] == null ? '' : num(c[k]) })).join('');
  const tracks = vm?.tracks || [];
  const byTrack = tracks.length > 1 ? `${SEP}${mi('data-track=""', 'All tracks', { on: !vm.trackId })}${tracks.map((t) => mi(`data-track="${esc(t.id)}"`, t.short || t.name, { on: vm.trackId === t.id })).join('')}` : '';
  return `${mi('data-filter-clear', 'Everyone', { on: !vm?.filter })}${standing}${byTrack}`;
}

/** The "more" menu of the list: only what the viewer may do (the People power), else nothing and no button. */
export function moreMenu(vm) {
  need();
  if (vm?.tab === 'waitlist') return vm.wlClose ? mi(`data-wl-approve="${esc(vm.wlClose)}"`, 'Close the list') : '';
  if (!vm?.can?.contact) return '';
  return `${mi('data-act="select"', 'Choose people to write to')}${mi('data-act="addFacilitator"', 'Add a facilitator')}${mi('data-act="consent"', 'Who chose to be found')}`;
}

const pickBox = (attrs, label, on) => `<label class="pv-pick"><input type="checkbox" ${attrs}${on ? ' checked' : ''}><span class="vh">${esc(label)}</span></label>`;

function row(p, fac, vm) {
  // "Not placed" in the group column and as the standing: the phone shows it once (data-same steps aside there)
  const where = fac ? (p.groups?.length ? p.groups.join(', ') : p.pool ? 'Substitute pool' : 'No group yet') : p.groupName || 'Not placed';
  const pick = vm.selecting ? pickBox(`data-pick="${esc(p.uid)}"`, `Choose ${p.name}`, vm.picked?.has(p.uid)) : '';
  // a face, never initials; the name is plain text (copying an address is Email's, else the right-click menu)
  const mail = p.email && mailHref(p.email) !== '#' ? ` data-email="${esc(p.email)}"` : '';
  return `<li class="pp-li">${pick}<a class="pv-tr" href="#person-${esc(encodeURIComponent(p.uid))}" data-person="${esc(p.uid)}" data-ctx="person"${mail}><b>${faceHtml({ uid: p.uid }, { size: 24 })}<span>${esc(p.name)}</span></b><span><span class="vh">Group: </span>${esc(where)}</span><span>${fac ? '' : dotsHtml(p.cells)}</span>${!fac && !p.groupName && p.cert === 'notPlaced' ? standingHtml(p).replace('<span', '<span data-same') : standingHtml(p)}</a></li>`;
}

export function renderList(vm) {
  need();
  const fac = vm.tab === 'facilitators' && !vm.filter;
  if (!vm.items.length) {
    const why = vm.q ? `Nobody here matches "${vm.q}". Search finds a full email, or the start of a name.` : vm.filter ? 'Nobody in this list right now.' : 'Nobody in this cohort yet.';
    return `<p class="ax-group ax-empty">${esc(why)}</p>`;
  }
  const all = vm.selecting ? pickBox('data-pick-all', 'Choose everyone shown', vm.items.every((p) => vm.picked?.has(p.uid))) : '';
  // each header with its field icon, as the kit table draws Applications and Decisions (U44)
  const head = `<li class="pv-hrow">${all}<span class="pv-tr pv-h" aria-hidden="true"><span>${fieldIcon('person')}Name</span><span>${fieldIcon('text')}${fac ? 'Groups' : 'Group'}</span><span>${fac ? '' : `${fieldIcon('date')}Classes`}</span><span>${fieldIcon('status')}Status</span></span></li>`;
  // the count is in the tab; the line under the table shows only while there is more to load
  // everyone is shown (owner rule): while the next page loads, only a quiet status line, never a "Show more" button
  const more = vm.next ? `<p class="pv-foot"><span role="status">${esc(vm.total != null ? `Loading everyone, ${num(vm.items.length)} of ${num(vm.total)}` : 'Loading everyone')}</span></p>` : '';
  return `<ul class="ax-group pv-table${vm.selecting ? ' pv-picking' : ''}" aria-label="${fac ? 'Facilitators' : 'Participants'}">${head}${vm.items.map((p) => row(p, fac, vm)).join('')}</ul>${more}`;
}

export function renderLoading(what = 'Loading people') {
  need();
  return `<p class="ax-group ax-empty" role="status">${esc(what)}</p>`;
}

/** A failed read: no access (no names, nothing else), or a retry. */
export function renderFailure(e) {
  need();
  if (isLocked(e)) return `<p class="ax-group ax-empty pv-locked" role="status">${esc(LOCKED_TEXT)}</p>`;
  return `<div class="ax-group ax-empty" role="alert"><p>${esc(plain(e?.message, 'Could not load this page. Check your connection and try again.'))}</p><button type="button" class="p-button pv-btn" data-retry>Try again</button></div>`;
}

// ---------- one person ----------

/** What the "more" menu of a person holds, by the viewer's powers. Move group and Next cohort open Groups, where the
 *  old Admin does them too (the server has no step for them from People). */
export function personMenu(story) {
  need();
  const p = story?.person;
  if (!p || p.role !== 'participant') return '';
  const can = story.can || {};
  const href = (hash) => safeHref(`/admin-v3/groups?cohort=${encodeURIComponent(story.cohort?.id || '')}#${hash}-${encodeURIComponent(p.uid)}`);
  const link = (h, label) => `<a class="pv-mi" role="menuitem" href="${esc(h)}"><span>${esc(label)}</span></a>`;
  return [
    can.correct && correctable(story).length ? mi('data-act="correct"', 'Correct a mark') : '',
    can.move && p.groupId ? link(href('move'), 'Move group') : '',
    can.nextCohort ? link(href('next-cohort'), 'Next cohort') : '',
  ].join('');
}

/** The person's toolbar: Back to People; with the People power the one main button, Write to <name>; then "more". */
export function personBar(story) {
  need();
  const p = story?.person;
  const write = story?.can?.contact && p?.uid ? `<button type="button" class="p-button p-button-primary pv-btn" data-act="write">Write to ${esc(firstName(p.name) || 'them')}</button>` : '';
  const more = personMenu(story) ? `<button type="button" class="p-toolbar-circle pv-moreb" data-menu="person" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(`More for ${p.name}`)}">${ic('more')}</button>` : '';
  return `<a class="pv-back" href="#" data-back>${ic('back')}<span>People</span></a>${write || more ? `<span class="pv-acts">${more}${write}</span>` : ''}`;
}

/** "Missed 2 of 2 classes", "Came to 3 of 3 classes", or "No class counted yet". */
export function attendanceTitle(sum) {
  const missed = (sum?.misses || 0) + (sum?.soft || 0);
  const counted = (sum?.done || 0) + missed;
  if (!counted) return 'No class counted yet';
  const word = counted === 1 ? 'class' : 'classes';
  return missed ? `Missed ${missed} of ${counted} ${word}` : `Came to ${sum.done} of ${counted} ${word}`;
}

/** The line under it: what is left, by name, never a guessed gender. */
export function standingLine(sum, name) {
  const who = firstName(name) || 'They';
  const needs = Math.max(0, (sum.of || 0) - (sum.maxMissed ?? 1));
  const rule = `The course needs ${needs} of ${sum.of}`;
  if (['certified', 'eligible'].includes(sum.cert)) return 'The certificate rule is met.';
  if (sum.cert === 'outOfReach') return `${rule}, so ${who} can no longer finish.`;
  if (sum.left === 0) return 'Every class is counted.';
  if (sum.spare <= 0) return `${rule}: one more miss and ${who} cannot finish.`;
  if (sum.spare === 1) return 'One more miss is allowed.';
  return `${sum.spare} more misses are allowed.`;
}

const plainRow = (title, end = '', sub = '') => `<li class="ax-row plain"><div><b>${title}</b>${sub ? `<p>${sub}</p>` : ''}</div>${end ? `<span class="ax-end">${end}</span>` : ''}</li>`;

// onboarding steps still open, in plain words; a finished step says nothing
const TODO = [['confirmed', 'confirm the place'], ['slack', 'join Slack'], ['freeHours', 'send free hours']];
export const stillToDo = (checklist) => TODO.filter(([k]) => checklist?.[k] === 'waiting').map(([, w]) => w);

function course(story, zone) {
  const p = story.person;
  const g = story.group;
  const rows = [];
  if (p.role === 'participant') {
    const first = (story.sessions || []).find((s) => s.startsAt != null);
    const when = g && first ? `${g.name}, ${DAYS[zonedParts(first.startsAt, zone).weekday]} ${formatTime(first.startsAt, zone)}` : g ? g.name : 'Not placed yet';
    const href = `/admin-v3/groups?cohort=${encodeURIComponent(story.cohort.id)}`;
    rows.push(g
      ? `<li class="ax-row plain"><a class="ax-rowlink" href="${esc(safeHref(href))}" data-ctx="row"><b>Group</b><span class="ax-end">${esc(when)}${ic('chev')}</span></a></li>`
      : plainRow('Group', esc(when)));
  } else {
    const led = (story.led || []).map((l) => l.name);
    rows.push(plainRow(led.length === 1 ? 'Group' : 'Groups', esc(led.length ? led.join(', ') : p.pool ? 'Substitute pool' : 'No group yet')));
  }
  if (p.trackName) rows.push(plainRow('Track', esc(p.trackName)));
  if (g?.facilitators?.length) rows.push(plainRow(g.facilitators.length === 1 ? 'Facilitator' : 'Facilitators', esc(g.facilitators.join(', '))));
  if (story.can?.contact && p.email && mailHref(p.email) !== '#') rows.push(`<li class="ax-row plain"><a class="ax-rowlink" href="${esc(mailHref(p.email))}" data-ctx="row" data-email="${esc(p.email)}"><b>Email</b><span class="ax-end">${esc(p.email)}</span></a></li>`);
  if (p.tz && p.tz !== zone) rows.push(plainRow('Time zone', esc(`${p.tz.split('/').pop().replace(/_/g, ' ')} (${zoneAbbr(story.now ?? Date.now(), p.tz)})`)));
  const todo = stillToDo(p.checklist);
  if (todo.length) rows.push(plainRow('Still to do', esc(cap(todo.join(', ')))));
  return `<h2 class="ax-gh">Course</h2><ul class="ax-group">${rows.join('')}</ul>`;
}

// how one class was counted, in a line (admin v2's words, with "class")
function classLine(s, zone) {
  if (s.cell === 'attended' || s.cell === 'elsewhere') {
    const where = s.otherGroup ? ` in ${s.otherGroup}` : s.cell === 'elsewhere' ? ' in another group' : '';
    if (s.mark?.source === 'correction') return `Came${where}, corrected by the team`;
    return s.sentAt ? `Came${where}, feedback sent ${formatTime(s.sentAt, zone)}` : `Came${where}`;
  }
  if (s.cell === 'missed') return s.mark?.source === 'correction' ? 'Missed, corrected by the team' : s.closesAt ? `Missed: no feedback by ${formatTime(s.closesAt, zone)}` : 'Missed: no feedback in time';
  if (s.cell === 'missedSoft') return 'Missed so far: another group this week still counts';
  if (s.cell === 'open') return s.closesAt ? `Feedback form open until ${formatTime(s.closesAt, zone)}` : 'Feedback form open now';
  if (s.cell === 'pending') return 'Waiting for the check-in';
  if (s.cell === 'notHeld') return 'Not held for them, counts against no one';
  return 'Still to come';
}

function attendance(story, zone) {
  const p = story.person;
  if (p.role !== 'participant' || !story.summary) return '';
  const sum = story.summary;
  const now = story.now ?? Date.now();
  const live = (story.sessions || []).find((s) => s.startsAt != null && s.startsAt <= now && now < (s.endsAt ?? s.startsAt));
  const next = (story.sessions || []).filter((s) => s.startsAt != null && s.startsAt > now).sort((a, b) => a.startsAt - b.startsAt)[0];
  const nextRow = live
    ? plainRow('Next class', '<span class="ax-live">In class now</span>')
    : next
      ? plainRow('Next class', esc(formatDateTime(next.startsAt, zone)))
      : '';
  const lines = (story.sessions || [])
    .map((s) => `<li><span>${esc(`Class ${s.number}${s.startsAt != null ? `, ${dayLabel(s.startsAt, zone)}` : ''}`)}</span><span>${esc(classLine(s, zone))}</span></li>`)
    .join('');
  const fold = lines ? `<li class="ax-row plain pv-foldrow"><details class="pv-fold"><summary>Class by class</summary><ol>${lines}</ol></details></li>` : '';
  return `<h2 class="ax-gh">Attendance</h2><ul class="ax-group">${plainRow(esc(attendanceTitle(sum)), dotsHtml(p.cells), esc(standingLine(sum, p.name)))}${nextRow}${fold}</ul>`;
}

export const HISTORY_SHOWN = 5;

/** History: the newest five; the rest wait behind one row ("Show all 12", or "Show older" when the server has more). */
function historyHtml(story, zone, all) {
  const items = story.timeline?.items || [];
  const names = Object.fromEntries(items.filter((e) => e.actorName).map((e) => [e.actorUid, e.actorName]));
  const folded = !all && items.length > HISTORY_SHOWN;
  const rows = (folded ? items.slice(0, HISTORY_SHOWN) : items)
    .map((e) => {
      const l = eventLine(e, names);
      const title = classWords(`${l.title}${l.detail ? `, ${l.detail.charAt(0).toLowerCase()}${l.detail.slice(1)}` : ''}`);
      const sub = `${l.by}${l.reason ? `: ${l.reason}` : ''}`;
      return plainRow(esc(title), l.at == null ? '' : `<time>${esc(shortDate(l.at, zone))}</time>`, esc(classWords(sub)));
    })
    .join('');
  const label = folded ? (story.timeline?.next ? 'Show older' : `Show all ${items.length}`) : story.timeline?.next ? 'Show older' : '';
  const more = label ? `<li class="ax-row plain pv-foldrow"><button type="button" class="pv-rowbtn" data-act="history">${esc(label)}</button></li>` : '';
  return `<h2 class="ax-gh">History</h2>${rows ? `<ul class="ax-group">${rows}${more}</ul>` : '<p class="ax-group ax-empty">No changes logged yet.</p>'}`;
}

/** One person's page. zone: the viewer's (the frame's) zone, else the org's. historyAll: the fold is open. */
export function renderPersonPage(story, zone, { historyAll = false } = {}) {
  need();
  const p = story.person;
  const z = zone || story.homeZone || 'UTC';
  const role = p.role === 'facilitator' ? 'Facilitator' : 'Participant';
  return `<div class="ax-inner pv-narrow">
<div class="pv-hero">${faceHtml({ uid: p.uid }, { size: 64, cls: 'pv-avatar' })}<div><h1 tabindex="-1">${esc(p.name)}</h1><p class="ax-lead">${esc(`${role} in ${story.cohort?.name || 'this cohort'}`)}</p></div></div>
${course(story, z)}
${attendance(story, z)}
${historyHtml(story, z, historyAll)}
</div>`;
}

export function renderPersonLoading() {
  need();
  return '<div class="ax-inner pv-narrow" aria-busy="true"><h1 class="vh" tabindex="-1">Person</h1><p class="ax-group ax-empty" role="status">Loading the person</p></div>';
}

export function renderPersonFailure(e) {
  need();
  return `<div class="ax-inner pv-narrow"><h1 tabindex="-1">Could not open</h1>${renderFailure(e)}</div>`;
}

// ---------- the sheets (each the inside of a <dialog class="pv-sheet">) ----------

const bad = (id, problem) => (problem ? `<p id="${id}" class="pv-bad" role="alert">${esc(problem)}</p>` : '');
const invalid = (on, err) => (on ? ` aria-invalid="true" aria-errormessage="${err}"` : '');
const buttons = (ok, busyWord, busy) => `<div class="pv-sheet-b"><button type="button" class="p-button" data-close${busy ? ' disabled' : ''}>Cancel</button><button type="submit" class="p-button p-button-primary"${busy ? ' disabled aria-busy="true"' : ''}>${esc(busy ? busyWord : ok)}</button></div>`;

/** Write to the chosen people (the old Admin's send path: cohortEmailSelected, held 10 seconds with Undo). */
export function emailSheet(list, { problem = '', values = {}, field = '', busy = false } = {}) {
  need();
  const n = list.length;
  const to = n === 1 ? list[0].name : people(n);
  const names = n > 1 ? `<p class="pv-quiet">${esc(nameList(list.map((p) => p.name)))}</p>` : '';
  return `<form class="pv-form" data-form="email" novalidate>
<h2 id="pv-sheet-h">Write to ${esc(to)}</h2>${names}
<label for="pv-e-s">Subject</label><input id="pv-e-s" name="subject" type="text" minlength="${SUBJECT.min}" maxlength="${SUBJECT.max}" required autocomplete="off" data-autofocus value="${esc(values.subject || '')}"${invalid(problem && field === 'subject', 'pv-e-err')}>
<label for="pv-e-b">Message</label><textarea id="pv-e-b" name="body" rows="8" minlength="${BODY.min}" maxlength="${BODY.max}" required aria-describedby="pv-e-h"${invalid(problem && field === 'body', 'pv-e-err')}>${esc(values.body || '')}</textarea>
<p id="pv-e-h" class="pv-quiet">Plain text, from the team. People who turned email off are skipped.</p>
${bad('pv-e-err', problem)}
${buttons('Send', 'Sending', busy)}
</form>`;
}

/** Add a facilitator by hand (cohortAddFacilitator). suggestion: the "did you mean" address. */
export function facilitatorSheet({ tracks = [], values = {}, problem = '', field = '', suggestion = '', busy = false } = {}) {
  need();
  const opts = tracks.map((t) => [t.id, t.name]);
  const end = suggestion
    ? `<p id="pv-f-dym" class="pv-bad" role="alert">Did you mean ${esc(suggestion)}?</p><div class="pv-sheet-b"><button type="button" class="p-button" data-act="keepSpelling"${busy ? ' disabled' : ''}>Keep ${esc(values.email || '')}</button><button type="button" class="p-button p-button-primary" data-act="useSuggestion" data-email="${esc(suggestion)}" data-autofocus${busy ? ' disabled' : ''}>Use ${esc(suggestion)}</button></div>`
    : `${bad('pv-f-err', problem)}${buttons('Add', 'Adding', busy)}`;
  return `<form class="pv-form" data-form="facilitator" novalidate>
<h2 id="pv-sheet-h">Add a facilitator</h2>
<label for="pv-f-n">Name</label><input id="pv-f-n" name="name" type="text" maxlength="100" required autocomplete="off" data-autofocus value="${esc(values.name || '')}"${invalid(problem && field === 'name', 'pv-f-err')}>
<label for="pv-f-e">Email</label><input id="pv-f-e" name="email" type="email" maxlength="254" required autocomplete="off" spellcheck="false" value="${esc(values.email || '')}"${invalid(problem && field === 'email', 'pv-f-err')}>
<label for="pv-f-t">Track</label>${selectHtml({ id: 'pv-f-t', name: 'trackId', value: values.trackId || '', options: opts, required: true, invalid: !!(problem && field === 'trackId'), describedBy: problem && field === 'trackId' ? 'pv-f-err' : '' })}
<p class="pv-quiet">They get an invite email. No group changes until you place them.</p>
${end}
</form>`;
}

const TO_WORDS = { Attended: 'Came', AttendedElsewhere: 'Came, in another group', Missed: 'Missed', NotHeldForThem: 'Not held for them' };
/** The classes whose mark may be corrected: the ones that have started. */
export const correctable = (story) => (story?.sessions || []).filter((s) => s.startsAt != null && s.cell !== 'notYet' && s.cell !== 'none');

/** Correct a mark (attendanceCorrect): the class, what it should count as, and a reason that goes in the log. */
export function correctSheet(story, zone, { problem = '', values = {}, busy = false } = {}) {
  need();
  const z = zone || story.homeZone || 'UTC';
  const opts = correctable(story).map((s) => [String(s.number), `Class ${s.number}, ${dayLabel(s.startsAt, z)}: ${classWords(CELLS[s.cell]?.short || '').toLowerCase()}`]);
  const to = CORRECT_TO.map((v) => [v, TO_WORDS[v]]);
  return `<form class="pv-form" data-form="correct" novalidate>
<h2 id="pv-sheet-h">Correct a mark for ${esc(firstName(story.person.name) || 'this person')}</h2>
<label for="pv-c-n">Class</label>${selectHtml({ id: 'pv-c-n', name: 'number', value: values.number != null ? String(values.number) : '', options: opts, autofocus: true })}
<label for="pv-c-to">Should count as</label>${selectHtml({ id: 'pv-c-to', name: 'to', value: values.to || '', options: to })}
<label for="pv-c-r">Reason</label><textarea id="pv-c-r" name="reason" rows="3" minlength="${REASON_MIN}" maxlength="1000" required aria-describedby="pv-c-h"${invalid(!!problem, 'pv-c-err')}>${esc(values.reason || '')}</textarea>
<p id="pv-c-h" class="pv-quiet">The reason goes in the log and in one short email to the person.</p>
${bad('pv-c-err', problem)}
${buttons('Save', 'Saving', busy)}
</form>`;
}

/** The line a quiet toast says for a moment (plain text; the client sets it with textContent). */
export const sentWords = (r, n) => (r?.state === 'already' ? 'That email was already sent. Nothing went twice.' : `Sent to ${r?.sent ?? n}.${r?.skipped ? ` ${r.skipped} skipped: they turned email off or their address bounced.` : ''}`);
