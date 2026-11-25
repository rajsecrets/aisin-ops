// Admin Sessions (task T30, calm pass): HTML strings from what sessions.server.js returns. Every value goes through
// esc(), every time through shared/time.js in the viewer's zone, with the zone's short name. Styles: calm.css (shared),
// people.css (the sheet it shares with People) and sessions.css.
//
// LAYOUT (owner approved calm pass: mockups/cohort-admin/apple-pass-2, DESIGN-LAWS.md and DECLUTTER.md "Sessions")
//   title Sessions (40, phone 32) . one line: how many need the team . the More menu (Add session, Skip a week for all, the track)
//   the week: < Week 3 · 30 November to 6 December >  . segmented control List | Calendar
//   LIST      one grouped list, a row per session: group and track; session, day and time, facilitators; one status
//             word, tinted only when the team must act (Live now in blue); none for the usual On the calendar
//   CALENDAR  seven days (one under the other), a grouped list per day
//   SESSION SHEET: group and session (22), when and track, the status word, Remind the n left (the one filled button),
//     then rows: Call (the Meet link, hosts), Attended and feedback sent, Feedback, Check-in, History; Copy the Meet
//     link, Move and Change check-in are in the sheet's More menu

import { formatTime, localDate, zonedParts } from '../../../../shared/time.js';
import { esc } from '../../static/esc.js';
import { dateHtml, timeHtml } from '../ui/datepick.js';
import { selectHtml } from '../ui/select.js';
import { dayLabel, IC, srow, timeRange } from './people.view.js';
import { CHIPS, NEEDS_TEAM } from './sessions.logic.js';
import { eventTitle } from './people.logic.js';

const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS_LONG = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
const DAY_ORDER = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

const trackShort = (name) => String(name || '').replace(/\bAI\b/g, '').replace(/\bSafety\b/g, '').replace(/\s+/g, ' ').trim() || name;

/** "30 November to 6 December" for a home zone week [start, end) */
export function weekWords(start, end, zone) {
  const a = zonedParts(start, zone);
  const b = zonedParts(end - 1, zone);
  return a.month === b.month ? `${a.day} to ${b.day} ${MONTHS_LONG[b.month - 1]}` : `${a.day} ${MONTHS_LONG[a.month - 1]} to ${b.day} ${MONTHS_LONG[b.month - 1]}`;
}

export function lineWords(row, zone) {
  const l = row.line;
  if (l.kind === 'open') return `Feedback open until ${formatTime(l.closesAt, zone)} · ${l.sent} of ${l.expected} sent`;
  if (l.kind === 'done') return `${l.sent} of ${l.expected} sent feedback`;
  if (l.kind === 'moved') return `Moved from ${dayLabel(l.movedFrom, zone)}, ${formatTime(l.movedFrom, zone)} · the feedback form moved with it`;
  if (l.kind === 'upcoming') return `${l.expected} ${l.expected === 1 ? 'member' : 'members'} · ${l.meet ? 'Meet link added' : 'no Meet link yet'}`;
  if (l.kind === 'skipped') return 'Skipped. The session moves to the next week';
  if (l.kind === 'notHeld') return 'Not held. It counts against no one. A new date is due';
  return '';
}

const when = (row, zone) => `${dayLabel(row.startsAt, zone)}, ${timeRange(row.startsAt, row.endsAt, zone)}`;
const href = (id) => `#session-${encodeURIComponent(id)}`;

const MORE = '<svg class="pp-ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/></svg>';
const BACK = '<svg class="pp-ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>';
const TICK = '<svg class="pp-mk" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
const mi = (attrs, label, on = null) =>
  `<li role="none"><button type="button" class="cm-mi" role="${on == null ? 'menuitem' : 'menuitemradio'}"${on == null ? '' : ` aria-checked="${on}"`} ${attrs}>${on ? TICK : on === false ? '<span class="pp-mk" aria-hidden="true"></span>' : ''}<span class="pp-mil">${esc(label)}</span></button></li>`;
const more = (items, label = 'More') => `<details class="cm-more"><summary class="cm-circ" aria-label="${esc(label)}">${MORE}</summary><ul class="cm-menu" role="menu" aria-label="${esc(label)}">${items}</ul></details>`;
/** One status word (law 10): tinted only when the team must act; Live now in blue; the word always there. */
export const statusWord = (key) => {
  const c = CHIPS[key];
  if (!c) return '';
  const tone = NEEDS_TEAM.includes(key) ? 'warn' : key === 'live' ? 'info' : 'plain';
  return `<span class="cm-word ${tone}">${esc(c.label)}</span>`;
};

export function renderSessionsHead(vm) {
  const w = vm.week;
  const title = w ? `Week ${w.n} · ${weekWords(w.start, w.end, vm.zone)}` : 'No weeks yet';
  const needs = (vm.items || []).filter((r) => r.needsTeam).length;
  const lead = w && vm.items?.length ? (needs ? `${needs === 1 ? 'One session needs' : `${needs} sessions need`} the team. The rest run by themselves.` : 'Every session runs by itself this week.') : '';
  const views = `<div class="cm-seg ss-views" role="group" aria-label="Show as"><button type="button" data-layout="list" aria-pressed="${vm.layout === 'list'}">List</button><button type="button" data-layout="calendar" aria-pressed="${vm.layout === 'calendar'}">Calendar</button></div>`;
  const track = vm.tracks.find((t) => t.id === vm.trackId);
  const all = vm.tracks.length === 2 ? 'Both tracks' : 'All tracks';
  const tracks = vm.tracks.length > 1
    ? `<li role="none"><hr></li>${mi('data-track=""', all, !vm.trackId)}${vm.tracks.map((t) => mi(`data-track="${esc(t.id)}"`, trackShort(t.name), vm.trackId === t.id)).join('')}`
    : '';
  // On a phone List and Calendar live in More (law 4: 12 items); the desktop keeps the segmented control.
  const phoneViews = `<li role="none" class="pp-ph"><hr></li>${mi('data-layout="list"', 'List', vm.layout === 'list').replace('<li role="none"', '<li role="none" class="pp-ph"')}${mi('data-layout="calendar"', 'Calendar', vm.layout === 'calendar').replace('<li role="none"', '<li role="none" class="pp-ph"')}`;
  const nav = w
    ? `<div class="ss-week"><button type="button" class="cm-circ sm ss-nav" data-key="prev" data-week="${w.n - 1}" aria-label="Week ${w.n - 1}"${w.n <= 1 ? ' disabled' : ''}>${BACK}</button><h2 class="ss-wt" id="ss-wt" tabindex="-1" aria-live="polite">${esc(title)}</h2><button type="button" class="cm-circ sm ss-nav" data-key="next" data-week="${w.n + 1}" aria-label="Week ${w.n + 1}"${w.n >= w.of ? ' disabled' : ''}>${IC.chevron}</button>${w.current ? '' : '<button type="button" class="cm-btn plain" data-key="now" data-week="now">This week</button>'}</div>`
    : `<h2 class="ss-wt" id="ss-wt" tabindex="-1">${esc(title)}</h2>`;
  return `<header class="cm-head pp-head"><div><h1 tabindex="-1">Sessions</h1>${lead ? `<p class="cm-lead">${esc(lead)}</p>` : ''}</div>${more(`${mi('data-act="addSession"', 'Add session')}${mi('data-act="skipWeek"', 'Skip a week for all')}${tracks}${phoneViews}`)}</header>
<div class="pp-bar ss-bar">${nav}<div class="ss-switches">${views}${track ? `<span class="cm-small ss-track">${esc(trackShort(track.name))} only</span>` : ''}</div></div>`;
}

const sessionRow = (r, vm, title) => {
  const detail = `Session ${r.number} · ${when(r, vm.zone)}${r.facilitators.length ? ` · ${r.facilitators.join(', ')}` : ''}${r.substitutes.length ? ` · substitute ${r.substitutes.join(', ')}` : ''}`;
  const line = lineWords(r, vm.zone);
  return `<a class="cm-row ss-row" href="${href(r.id)}" data-session="${esc(r.id)}"${line ? ` title="${esc(line)}"` : ''}><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${title}</span><span class="cm-ts">${esc(detail)}${line ? `<span class="cm-vh">. ${esc(line)}</span>` : ''}</span></span>${r.chip === 'calendar' ? '' : statusWord(r.chip)}${IC.chevron}</span></a>`;
};

function listView(vm) {
  return `<ul class="cm-group ss-list">${vm.items
    .map((r) => `<li class="${r.needsTeam ? 'ss-needs' : ''}">${sessionRow(r, vm, `${esc(r.groupName)}, ${esc(trackShort(r.trackName))}`)}</li>`)
    .join('')}</ul>`;
}

function calendarView(vm) {
  const w = vm.week;
  const days = DAY_ORDER.map((d, i) => {
    const date = localDate(w.start + i * 86400000 + 12 * 3600000, vm.zone);
    const items = vm.items.filter((r) => localDate(r.startsAt, vm.zone) === date);
    const [, m, day] = date.split('-').map(Number);
    return `<li class="ss-day"><h3 class="cm-label">${esc(DAYS_LONG[d])} ${esc(day)} ${esc(MONTHS_LONG[m - 1].slice(0, 3))}</h3>${items.length ? `<ul class="cm-group">${items.map((r) => `<li class="${r.needsTeam ? 'ss-needs' : ''}">${sessionRow(r, vm, `${esc(r.groupName)}, ${esc(trackShort(r.trackName))}`)}</li>`).join('')}</ul>` : '<p class="cm-small ss-none">No sessions</p>'}</li>`;
  }).join('');
  return `<ol class="ss-cal" aria-label="This week by day">${days}</ol>`;
}

export function renderSessionsBody(vm) {
  if (!vm.week) return '<p class="cm-empty pp-empty">This cohort has no first week yet. Sessions appear once groups are published.</p>';
  if (!vm.items.length) return '<p class="cm-empty pp-empty">No sessions this week.</p>';
  return vm.layout === 'calendar' ? calendarView(vm) : listView(vm);
}

// ---------- one session ----------

const COHOST = { added: 'real co-host', fallback: 'co-host not possible, fallback on', pending: 'co-host being added' };

const GCAL_NOTE = 'Google Calendar made every event with its Meet link and added each member as a guest. Facilitators move a session in our app, never in Google Calendar; we update the event, Google emails the change, and the form opens at the new start. Each guest sees the time in their own zone.';

export function renderSession(d, zone) {
  const r = d.session;
  const l = r.line;
  const hosts = d.facilitators.map((f) => `${f.name}${f.role === 'co' ? ' (co)' : ''}`).join(', ');
  const meet = d.call.meetLink
    ? `<li><a class="cm-row is-link" href="${esc(d.call.meetLink)}" rel="noopener" target="_blank"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt ss-meet">${esc(d.call.meetLink.replace(/^https:\/\//, ''))}</span><span class="cm-ts">Meet link</span></span>${IC.chevron}</span></a></li>`
    : srow('No Meet link yet', 'It appears when Google Calendar makes the event.');
  const call = `<section class="cm-sec"><h3 class="cm-label">Call${d.call.meetLink ? ` · made by Google Calendar, ${esc(d.call.guests)} guests` : ''}</h3><ul class="cm-group pp-rows">
  ${meet}
  ${srow('Facilitators', `${esc(hosts || 'None yet')}${d.call.cohost && hosts ? `, ${esc(COHOST[d.call.cohost] || '')}` : ''}`)}
  ${d.substitutes.length ? srow('Substitute', esc(d.substitutes.map((s) => s.name).join(', '))) : ''}
</ul><p class="cm-foot">${esc(GCAL_NOTE)}</p></section>`;
  const started = r.startsAt <= d.now;
  const who = d.senders
    ? `<section class="cm-sec"><h3 class="cm-label">Attended · feedback sent, ${esc(d.counts.sent)} of ${esc(d.counts.expected)}${l.kind === 'open' ? ' so far' : ''}</h3>${started ? `<ul class="cm-group pp-rows">${d.senders.map((p) => srow(`${esc(p.name)}${p.visitor ? ', visiting' : ''}`, esc(p.city || ''), `<span class="cm-val">${p.sentAt != null ? `Sent ${esc(formatTime(p.sentAt, zone))}` : 'Not yet'}</span>`)).join('')}</ul>` : '<p class="cm-empty">The form opens when the session starts.</p>'}</section>`
    : `<section class="cm-sec"><h3 class="cm-label">Feedback sent</h3><p class="cm-empty">${esc(d.counts.sent)} of ${esc(d.counts.expected)}. Names need the Attendance or Feedback with names power.</p></section>`;
  const fbRows = [
    l.kind === 'open' ? srow('Feedback open', '', `<span class="cm-val">until ${esc(formatTime(l.closesAt, zone))}</span>`) : '',
    d.reminderAt != null ? srow('Reminder to the rest', '', `<span class="cm-val">${esc(formatTime(d.reminderAt, zone))}</span>`) : '',
    d.finalAt != null ? srow('Attendance final', esc(`${dayLabel(d.finalAt, zone)}, ${formatTime(d.finalAt, zone)}${r.chip === 'waiting' || r.chip === 'reminded' ? ', or at the check-in' : ', when the form closes'}`)) : '',
  ].join('');
  const fb = fbRows ? `<section class="cm-sec"><h3 class="cm-label">Feedback</h3><ul class="cm-group pp-rows">${fbRows}</ul></section>` : '';
  const ci = d.checkIn
    ? `<section class="cm-sec"><h3 class="cm-label">Check-in</h3><ul class="cm-group pp-rows">${srow(esc(d.checkIn.result === 'NotHeld' ? 'Not held' : d.checkIn.result), `${esc(d.checkIn.by)}, ${esc(dayLabel(d.checkIn.at, zone))} ${esc(formatTime(d.checkIn.at, zone))}${d.checkIn.note ? `: ${esc(d.checkIn.note)}` : ''}`)}</ul></section>`
    : '';
  const hist = d.timeline.items.length
    ? `<section class="cm-sec"><h3 class="cm-label">History</h3><ol class="cm-group pp-hist">${d.timeline.items.map((e) => srow(esc(eventTitle(e.type)), `<time>${esc(dayLabel(e.at, zone))}, ${esc(formatTime(e.at, zone))}</time> · ${esc(e.actorName || 'Automatic')}${e.reason ? `: ${esc(e.reason)}` : ''}`)).join('')}</ol></section>`
    : '';
  const left = Math.max(0, d.counts.expected - d.counts.sent);
  const menu = [
    d.call.meetLink ? mi(`data-copy="${esc(d.call.meetLink)}"`, 'Copy the Meet link') : '',
    d.can.move ? mi('data-move', 'Move') : '',
    d.can.checkIn ? mi('data-checkin', 'Change check-in') : '',
  ].join('');
  const remind = d.can.remind && left ? `<div class="cm-stack"><button type="button" class="cm-btn fill" data-remind>Remind the ${esc(left)} left</button></div>` : '';
  return `<div class="pp-sheet-head"><div class="cm-grab" aria-hidden="true"></div><div class="ss-sbar">${menu ? more(menu, 'More for this session') : ''}<button type="button" class="cm-circ sm pp-x" data-close aria-label="Close">${IC.x}</button></div></div>
<div class="pp-sheet-body">
  <h2 id="pp-sheet-title" tabindex="-1">${esc(r.groupName)} · Session ${esc(r.number)}</h2>
  <p class="cm-lead">${esc(when(r, zone))} · ${esc(r.trackName)}${r.groupZone && r.groupZone !== zone ? ` · the group's time is ${esc(formatTime(r.startsAt, r.groupZone))}` : ''}</p>
  <p class="ss-word">${statusWord(r.chip)}</p>
  ${remind}
  <div data-form-slot></div>
  ${call}${who}${fb}${ci}${hist}
</div>`;
}

export function renderMoveForm(d, problem = '') {
  const z = d.session.groupZone;
  const date = localDate(d.session.startsAt, z);
  const p = zonedParts(d.session.startsAt, z);
  const hhmm = `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
  return `<form class="pp-form" data-move-form novalidate>
  <h3 class="cm-label">Move this session</h3>
  <p class="cm-small">In the group's own time (${esc(formatTime(d.session.startsAt, z).split(' ').pop())}). The calendar, the doc and the form follow; members get one email.</p>
  <label for="ss-m-d">New date</label>${dateHtml({ id: 'ss-m-d', name: 'date', value: date, required: true, label: 'New date' })}
  <label for="ss-m-t">New start</label>${timeHtml({ id: 'ss-m-t', name: 'time', step: 30, value: hhmm, required: true })}
  <label for="ss-m-r">Reason</label><textarea id="ss-m-r" name="reason" rows="2" maxlength="500"></textarea>
  ${problem ? `<p class="pp-bad" role="alert">${esc(problem)}</p>` : ''}
  <div class="cm-acts"><button type="submit" class="cm-btn fill">Move session</button><button type="button" class="cm-btn plain" data-cancel>Cancel</button></div>
</form>`;
}

export function renderCheckInForm(d, problem = '') {
  const cur = d.checkIn?.result || null;
  const opt = (v, label) => `<label class="ss-radio"><input type="radio" name="result" value="${v}"${cur === v ? ' checked' : ''} required> ${esc(label)}</label>`;
  return `<form class="pp-form" data-checkin-form novalidate>
  <fieldset><legend class="cm-label">Change the check-in</legend>${opt('Held', 'Held')}${opt('Moved', 'Moved (it happened at another time)')}${opt('NotHeld', 'Not held')}</fieldset>
  <label for="ss-c-n">Note for the facilitator</label><textarea id="ss-c-n" name="note" rows="2" minlength="10" maxlength="500" required></textarea>
  <p class="cm-small">At least 10 characters. Attendance is counted again, and anyone already told gets a short correction.</p>
  ${problem ? `<p class="pp-bad" role="alert">${esc(problem)}</p>` : ''}
  <div class="cm-acts"><button type="submit" class="cm-btn fill">Save check-in</button><button type="button" class="cm-btn plain" data-cancel>Cancel</button></div>
</form>`;
}

// ---------- Skip a week for all and Add session (G21 cohortSkipWeek, cohortAddSession) ----------

const DAY_MS = 86400000;
const sheetHead = (title) => `<div class="pp-sheet-head"><div class="cm-grab" aria-hidden="true"></div><button type="button" class="cm-circ sm pp-x" data-close aria-label="Close">${IC.x}</button></div><h2 id="pp-sheet-title" class="pp-st" tabindex="-1">${esc(title)}</h2>`;
const bad = (problem) => (problem ? `<p id="ss-f-err" class="pp-bad" role="alert">${esc(problem)}</p>` : '');
const errAttr = (on) => (on ? ' aria-invalid="true" aria-errormessage="ss-f-err"' : '');

/** The weeks that can still be skipped: the shown week to the last, as a home zone date inside each (weekOf). */
export function skipWeeks(week, zone) {
  if (!week) return [];
  const out = [];
  for (let k = week.n; k <= week.of; k++) {
    const start = week.start + (k - week.n) * 7 * DAY_MS;
    out.push({ n: k, weekOf: localDate(start + 12 * 3600000, zone), words: weekWords(start, start + 7 * DAY_MS, zone) });
  }
  return out;
}

const scopeOptions = (tracks, groups) => [['', 'Every group'], ...(tracks.length > 1 ? tracks.map((t) => [`t:${t.id}`, `Every group in ${t.name}`]) : []), ...groups.map((g) => [`g:${g.id}`, `${g.name} only`])];

/** Step 1: which week, which groups, why. values: { weekOf, scope, reason } */
export function renderSkipForm({ weeks = [], tracks = [], groups = [], values = {}, problem = '', field = '' } = {}) {
  const opts = weeks.map((w) => [w.weekOf, `Week ${w.n} · ${w.words}`]);
  return `${sheetHead('Skip a week')}
<form class="pp-form pp-sheet-body" data-skip-form novalidate>
  <p class="cm-small">Every session from that week on moves one week later, in each group's own time. The count stays the same; the course ends a week later. You see what moves before anything changes.</p>
  <label for="ss-s-w">Week</label>${selectHtml({ id: 'ss-s-w', name: 'weekOf', value: values.weekOf || '', options: opts, required: true, invalid: !!(problem && field === 'weekOf') })}
  <label for="ss-s-g">Groups</label>${selectHtml({ id: 'ss-s-g', name: 'scope', value: values.scope || '', options: scopeOptions(tracks, groups) })}
  <label for="ss-s-r">Reason</label><textarea id="ss-s-r" name="reason" rows="2" maxlength="500" aria-describedby="ss-s-h">${esc(values.reason || '')}</textarea>
  <p id="ss-s-h" class="cm-small">Optional. It goes in the log and in the short notice members get.</p>
  ${bad(problem)}
  <div class="cm-acts"><button type="submit" class="cm-btn fill">See what moves</button><button type="button" class="cm-btn plain" data-close>Cancel</button></div>
</form>`;
}

const PROBLEM_WORDS = {
  started: 'has already started this week',
  pastAccessEnd: 'would end after the cohort closes',
  clash: 'would clash with another session of the group',
  facilitatorClash: 'would clash with another group of the same facilitator',
};

/** Step 2: the plan from preview: true. Confirm only when nothing is in the way. */
export function renderSkipPreview(p, zone) {
  const names = new Map((p.groups || []).map((g) => [g.groupId, g.name]));
  const rows = (p.groups || [])
    .map((g) => `<li><b>${esc(g.name)}</b><ul>${g.sessions.map((s) => `<li>Session ${esc(s.number)}: ${esc(dayLabel(s.from, zone))}, ${esc(formatTime(s.from, zone))} to ${esc(dayLabel(s.to, zone))}, ${esc(formatTime(s.to, zone))}</li>`).join('')}</ul></li>`)
    .join('');
  const probs = (p.problems || []).map((x) => `<li>${esc(names.get(x.groupId) || 'A group')}${x.number ? `, session ${esc(x.number)}` : ''} ${esc(PROBLEM_WORDS[x.reason] || 'cannot move')}</li>`).join('');
  const left = [...(p.untouched || []).map((u) => u.name), ...(p.already || []).map((a) => `${a.name} (skipped already)`)];
  const can = !probs && rows;
  return `${sheetHead('Skip a week')}
<div class="pp-sheet-body" data-skip-preview>
  <h3 class="cm-label" id="ss-p-h" tabindex="-1">${can ? 'This is what moves' : 'This week cannot be skipped yet'}</h3>
  ${rows ? `<ul class="cm-group ss-plan" aria-labelledby="ss-p-h">${rows}</ul>` : '<p class="cm-small">No group meets in that week.</p>'}
  ${probs ? `<div role="alert"><p class="pp-bad">In the way:</p><ul class="cm-group ss-plan">${probs}</ul></div>` : ''}
  ${left.length ? `<p class="cm-small">Left as they are: ${esc(left.join(', '))}.</p>` : ''}
  <p class="cm-small">Times in ${esc(formatTime(p.week?.start ?? Date.now(), zone).split(' ').pop())}. The calendar and the forms follow, and members get one short notice.</p>
  <div class="cm-acts">${can ? '<button type="button" class="cm-btn fill" data-act="skipConfirm">Skip the week</button>' : ''}<button type="button" class="cm-btn plain" data-act="skipBack">Change</button></div>
</div>`;
}

/** Add session k + 1 to one group, in the group's own time. info: sessionsWeek addInfo (groups, next) */
export function renderAddForm({ groups = [], next = null, values = {}, problem = '', field = '' } = {}) {
  const g = groups.find((x) => x.id === values.groupId) || null;
  const opts = groups.map((x) => [x.id, `${x.name}${x.trackName ? ` · ${trackShort(x.trackName)}` : ''}`]);
  const zoneName = g ? formatTime(next?.lastStartsAt ?? Date.now(), g.zone).split(' ').pop() : '';
  const which = g && next?.groupId === g.id ? `<p class="cm-small" id="ss-a-n" role="status">This is session ${esc(next.number)} of ${esc(g.name)}${next.lastStartsAt != null ? `. The last one is ${esc(dayLabel(next.lastStartsAt, g.zone))}, ${esc(formatTime(next.lastStartsAt, g.zone))}` : ''}.</p>` : '';
  return `${sheetHead('Add a session')}
<form class="pp-form pp-sheet-body" data-add-form novalidate>
  <p class="cm-small">One more session for one group: the calendar event, the Meet link and the feedback form follow.</p>
  <label for="ss-a-g">Group</label>${selectHtml({ id: 'ss-a-g', name: 'groupId', value: values.groupId || '', placeholder: 'Choose a group', options: opts, required: true, invalid: !!(problem && field === 'groupId') })}
  ${which}
  <label for="ss-a-d">Date</label>${dateHtml({ id: 'ss-a-d', name: 'date', value: values.date || '', required: true, invalid: !!(problem && field === 'date'), label: 'Date' })}
  <label for="ss-a-t">Start${zoneName ? ` (${esc(zoneName)}, the group's time)` : ''}</label>${timeHtml({ id: 'ss-a-t', name: 'time', step: 30, value: values.time || g?.startLocal || '', required: true, invalid: !!(problem && field === 'time') })}
  <label for="ss-a-r">Reason</label><textarea id="ss-a-r" name="reason" rows="2" maxlength="500">${esc(values.reason || '')}</textarea>
  ${bad(problem)}
  <div class="cm-acts"><button type="submit" class="cm-btn fill">Add session</button><button type="button" class="cm-btn plain" data-close>Cancel</button></div>
</form>`;
}
