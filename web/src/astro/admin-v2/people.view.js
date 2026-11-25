// Admin People and Attendance (task T30, calm pass): HTML strings from what people.server.js returns. Pure apart from
// esc() and shared/time.js; every value goes through esc(), every time through shared/time.js in the viewer's zone.
//
// LAYOUT (owner approved calm pass: mockups/cohort-admin/apple-pass-2, DESIGN-LAWS.md and DECLUTTER.md "People";
// the shared pieces are in calm.css)
//   title People (40, phone 32) . the More menu (Choose people, Email selected, Add facilitator, Attendance grid)
//   search . segmented control Participants | Facilitators | Waitlist (a link to the Waitlist screen) . Filter menu
//     (Everyone, Not placed, Not on Slack, At risk, Out of reach with their counts; the track)
//   one grouped list: a row per person (name; track and group as one line; one status word), "Showing 42 of 42"
//   choosing people (More, Choose people): a box on each row, then Email n as the one filled button
//   ATTENDANCE (More, Attendance grid): What the marks mean (a disclosure) and the S1..Sn grid, scrolling sideways
//   PERSON SHEET (right on a desktop, from the bottom on a phone): name, one line, the progress, then rows:
//     Correct a mark, Move group, Next cohort (only what the viewer's powers allow); Onboarding (Confirmed, Slack,
//     Free hours, group, zone, email); Sessions and how each counted; Emails and onboarding; History

import { formatTime, localDate, zoneAbbr, zonedParts } from '../../../../shared/time.js';
import { esc } from '../../static/esc.js';
import { selectHtml } from '../ui/select.js';
import { BODY, CELLS, CERTS, CORRECT_TO, eventLine, FILTERS, LEGEND, progressLine, REASON_MIN, statusWords, SUBJECT } from './people.logic.js';

// Lucide icons (ISC licence, https://lucide.dev): chevron-right, x, check, search, clock
const svg = (d, cls = 'pp-ic') => `<svg class="${cls}" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const IC = {
  chevron: svg('<path d="m9 18 6-6-6-6"/>'),
  x: svg('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'),
  check: svg('<path d="M20 6 9 17l-5-5"/>', 'pp-gl'),
  cross: svg('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>', 'pp-gl'),
  search: svg('<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>'),
  clock: svg('<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>', 'pp-gl'),
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
const num = (n) => Number(n || 0).toLocaleString('en-IN');

/** "Tue 24 Nov" in a zone */
export function dayLabel(ms, zone) {
  const p = zonedParts(ms, zone);
  return `${DAYS[p.weekday]} ${p.day} ${MONTHS[p.month - 1]}`;
}
/** "8:00 to 10:00 pm IST", or "10:30 am to 12:30 pm IST" */
export function timeRange(start, end, zone) {
  const a = formatTime(start, zone).split(' ');
  const b = formatTime(end, zone).split(' ');
  return a[1] === b[1] ? `${a[0]} to ${b.join(' ')}` : `${a[0]} ${a[1]} to ${b.join(' ')}`;
}
/** "9 Nov" */
export function shortDate(ms, zone) {
  const [, m, d] = localDate(ms, zone).split('-').map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}

const chip = (label, tone) => `<span class="pp-chip is-${esc(tone)}"><i aria-hidden="true"></i>${esc(label)}</span>`;
export const certChip = (key) => (CERTS[key] ? chip(CERTS[key].label, CERTS[key].tone) : '');

export function cellHtml(key, k) {
  const c = CELLS[key] || CELLS.none;
  const glyph = c.glyph === 'check' ? IC.check : c.glyph === 'x' ? IC.cross : c.glyph === 'dots' ? '<b aria-hidden="true">...</b>' : c.glyph === 'dash' ? '<b aria-hidden="true">-</b>' : c.glyph === 'clock' ? IC.clock : '';
  const label = k ? `Session ${k}: ${c.label}` : c.label;
  return `<span class="pp-cell is-${esc(c.tone)}${c.soft ? ' is-soft' : ''}" role="img" aria-label="${esc(label)}" title="${esc(label)}">${glyph}</span>`;
}
const personHref = (uid) => `#person-${encodeURIComponent(uid)}`;

// ---------- the page ----------

// Lucide shapes (ISC licence): list-filter, ellipsis, check, chevron-left
export const IC2 = {
  filter: svg('<path d="M3 6h18"/><path d="M7 12h10"/><path d="M10 18h4"/>', 'pp-ic'),
  more: svg('<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>', 'pp-ic'),
  tick: svg('<path d="M20 6 9 17l-5-5"/>', 'pp-mk'),
  back: svg('<path d="m15 18-6-6 6-6"/>', 'pp-ic'),
};
/** One status word per row (law 10): a tint only when it asks for attention, the word always there. */
export const statusWord = (label, tone) => `<span class="cm-word ${tone === 'warn' || tone === 'bad' ? esc(tone) : 'plain'}">${esc(label)}</span>`;
const certWord = (key) => (CERTS[key] ? statusWord(CERTS[key].label, CERTS[key].tone) : '');

export const pickedWords = (n) => (n ? `${n} chosen` : 'Nobody chosen yet: tick the box beside each name');
// the box that chooses a person for Email selected; the label is the whole target (the name is read with it)
const pickBox = (p, picked, cell = true) => {
  const box = `<label class="pp-pick"><input type="checkbox" data-pick="${esc(p.uid)}"${picked?.has(p.uid) ? ' checked' : ''}><span class="vh">Choose ${esc(p.name)}</span></label>`;
  return cell ? `<td class="pp-pickc">${box}</td>` : box;
};
const allPicked = (vm) => vm.items.length && vm.items.every((p) => vm.picked?.has(p.uid));
const pickAll = (vm) => `<th scope="col" class="pp-pickc"><label class="pp-pick"><input type="checkbox" data-pick-all${allPicked(vm) ? ' checked' : ''}><span class="vh">Choose everyone shown</span></label></th>`;
/** A More or Filter menu item; on: true or false makes it a radio item with a tick. */
export const menuItem = (attrs, label, { on = null, value = '' } = {}) =>
  `<li role="none"><button type="button" class="cm-mi" role="${on == null ? 'menuitem' : 'menuitemradio'}"${on == null ? '' : ` aria-checked="${on}"`} ${attrs}>${on ? IC2.tick : on === false ? '<span class="pp-mk" aria-hidden="true"></span>' : ''}<span class="pp-mil">${esc(label)}</span>${value === '' ? '' : `<span class="cm-val">${esc(value)}</span>`}</button></li>`;
/** The one More menu: a round button and its list (calm.css .cm-more). */
export const moreMenu = (items, label = 'More', cls = '') => `<details class="cm-more${cls ? ` ${cls}` : ''}"><summary class="cm-circ" aria-label="${esc(label)}">${IC2.more}</summary><ul class="cm-menu" role="menu" aria-label="${esc(label)}">${items}</ul></details>`;

export function renderHead(vm) {
  const c = vm.counts || {};
  const att = vm.view === 'attendance';
  const n = vm.picked?.size || 0;
  const tab = (key, label) => `<button type="button" data-tab="${key}" aria-pressed="${vm.tab === key && !vm.filter}">${esc(label)}</button>`;
  const segs = `<div class="cm-seg pp-tabs${att ? ' pp-att' : ''}" role="group" aria-label="People">${tab('participants', 'Participants')}${att ? '' : tab('facilitators', 'Facilitators')}${vm.waitlistHref ? `<a class="pp-wl" href="${esc(vm.waitlistHref)}">Waitlist</a>` : ''}</div>`;
  const filters = Object.entries(FILTERS).map(([k, f]) => menuItem(`data-filter="${k}"`, f.label, { on: vm.filter === k, value: c[k] == null ? '' : num(c[k]) })).join('');
  const tracks = vm.tracks.length > 1
    ? `<li role="none"><hr></li>${menuItem('data-track=""', vm.tracks.length === 2 ? 'Both tracks' : 'All tracks', { on: !vm.trackId })}${vm.tracks.map((t) => menuItem(`data-track="${esc(t.id)}"`, t.short || t.name, { on: vm.trackId === t.id })).join('')}`
    : '';
  const track = vm.tracks.find((t) => t.id === vm.trackId);
  const filterWord = [vm.filter ? FILTERS[vm.filter]?.label : '', track ? track.short || track.name : ''].filter(Boolean).join(', ') || 'Filter';
  const filter = `<details class="cm-more pp-filter"><summary class="cm-btn gray pp-fb">${IC2.filter}<span>${esc(filterWord)}</span></summary><ul class="cm-menu" role="menu" aria-label="Show only">${menuItem('data-filter-clear', 'Everyone', { on: !vm.filter })}${filters}${tracks}</ul></details>`;
  // On a phone the Filter button and the Waitlist link live in More (law 4: 12 items); the desktop keeps them in the bar.
  const ph = (li) => li.replaceAll('<li role="none"', '<li role="none" class="pp-ph"');
  const phoneTabs = ph(`<li role="none"><hr></li>`)
    + ph(menuItem('data-tab="participants"', 'Participants', { on: vm.tab === 'participants' && !vm.filter }))
    + (att ? '' : ph(menuItem('data-tab="facilitators"', 'Facilitators', { on: vm.tab === 'facilitators' && !vm.filter })));
  const phone = phoneTabs
    + ph(`<li role="none"><hr></li>`)
    + ph(menuItem('data-filter-clear', 'Everyone', { on: !vm.filter }))
    + Object.entries(FILTERS).map(([k, f]) => ph(menuItem(`data-filter="${k}"`, f.label, { on: vm.filter === k, value: c[k] == null ? '' : num(c[k]) }))).join('')
    + ph(tracks)
    + (vm.waitlistHref ? ph(`<li role="none"><a class="cm-mi" role="menuitem" href="${esc(vm.waitlistHref)}"><span class="pp-mil">Waitlist</span></a></li>`) : '');
  const more = `${moreMenu(`${menuItem('data-act="select"', vm.selecting ? 'Stop choosing' : 'Choose people')}
  <li role="none"><button type="button" class="cm-mi" role="menuitem" data-act="email" aria-describedby="pp-picked">Email selected${n ? ` (${esc(n)})` : ''}</button></li>
  ${menuItem('data-act="addFacilitator"', 'Add facilitator')}
  ${menuItem(`data-view="${att ? 'checklist' : 'attendance'}"`, att ? 'Show the list' : 'Attendance grid')}${phone}`)}<span id="pp-picked" class="vh">${esc(pickedWords(n))}</span>`;
  const choosing = vm.selecting
    ? `<div class="pp-choose" role="group" aria-label="Choose people"><label class="pp-pick pp-all"><input type="checkbox" data-pick-all${allPicked(vm) ? ' checked' : ''}><span>All shown</span></label><span class="cm-small pp-n">${esc(n ? `${n} chosen` : 'Tick each name')}</span><button type="button" class="cm-btn plain" data-act="selectDone">Done</button><button type="button" class="cm-btn fill" data-act="email">Email ${esc(n || '')}</button></div>`
    : '';
  return `<header class="cm-head pp-head">
  <div><h1 tabindex="-1">${att ? 'Attendance' : 'People'}</h1>${att ? '<p class="cm-lead">Counted from the feedback forms. Open a person to see why, or to correct a mark.</p>' : ''}</div>
  ${more}
</header>
<form class="cm-search pp-search" role="search" data-search><label class="vh" for="pp-q">Search people</label>${IC.search}<input id="pp-q" name="q" type="search" placeholder="Search by name or email" value="${esc(vm.q || '')}" maxlength="80" autocomplete="off"></form>
<div class="pp-bar">${segs}${filter}</div>
${choosing}`;
}

function checklistRows(vm) {
  const fac = vm.tab === 'facilitators' && !vm.filter;
  const rows = vm.items
    .map((p) => {
      const where = fac ? (p.groups?.length ? p.groups.join(', ') : p.pool ? 'Substitute pool' : 'No group yet') : p.groupName || 'Not placed';
      const detail = [p.trackName, where].filter(Boolean).join(' · ');
      const word = fac ? statusWord(statusWords(p.status), 'plain') : certWord(p.cert);
      return `<li class="pp-li">${vm.selecting ? pickBox(p, vm.picked, false) : ''}<a class="cm-row pp-row" href="${personHref(p.uid)}" data-person="${esc(p.uid)}"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${esc(p.name)}</span><span class="cm-ts">${esc(detail)}</span></span>${word}${IC.chevron}</span></a></li>`;
    })
    .join('');
  return `<ul class="cm-group pp-list" aria-label="${fac ? 'Facilitators' : 'Participants'}">${rows}</ul>`;
}

function gridTable(vm) {
  const cols = Array.from({ length: vm.columns }, (_, i) => `<th scope="col" class="pp-s"><abbr title="Session ${i + 1}">S${i + 1}</abbr></th>`).join('');
  const rows = vm.items
    .map((p) => {
      const cells = Array.from({ length: vm.columns }, (_, i) => `<td class="pp-s">${cellHtml(p.cells?.[i] || 'none', i + 1)}</td>`).join('');
      return `<tr>${vm.selecting ? pickBox(p, vm.picked) : ''}<th scope="row"><a class="pp-who" href="${personHref(p.uid)}" data-person="${esc(p.uid)}">${esc(p.name)}</a></th><td data-l="Group">${p.groupName ? esc(p.groupName) : '<span class="pp-mute">Not placed</span>'}</td>${cells}<td data-l="Done" class="pp-done">${esc(`${p.done ?? 0} of ${p.of ?? 0}`)}</td><td data-l="Certificate">${certWord(p.cert)}</td></tr>`;
    })
    .join('');
  const legend = LEGEND.map((k) => `<li>${cellHtml(k)}<span>${esc(CELLS[k].label)}</span></li>`).join('');
  return `<details class="pp-key"><summary class="cm-btn plain pp-keyb">What the marks mean</summary><ul class="pp-legend" aria-label="What the marks mean">${legend}</ul></details>
<div class="cm-group pp-scroll" tabindex="0" role="region" aria-label="Attendance grid, scrolls sideways"><table class="pp-table pp-grid"><caption class="vh">Attendance of every participant, session by session</caption><thead><tr>${vm.selecting ? pickAll(vm) : ''}<th scope="col">Name</th><th scope="col">Group</th>${cols}<th scope="col">Done</th><th scope="col">Certificate</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

export function renderList(vm) {
  if (!vm.items.length) {
    const why = vm.q ? `Nobody here matches "${vm.q}". Search finds a full email, or the start of a name.` : vm.filter ? 'Nobody in this list right now.' : 'Nobody in this cohort yet.';
    return `<p class="cm-empty pp-empty">${esc(why)}</p>`;
  }
  const body = vm.view === 'attendance' ? gridTable(vm) : checklistRows(vm);
  const total = vm.total;
  const count = vm.searched ? `${num(vm.items.length)} found` : total != null ? `Showing ${num(vm.items.length)} of ${num(total)}` : `Showing ${num(vm.items.length)}`;
  return `${body}<div class="pp-more"><p class="cm-small" role="status">${esc(count)}</p>${vm.next ? `<button type="button" class="cm-btn plain" data-more>Show ${esc(vm.pageSize || 25)} more</button>` : ''}</div>`;
}

export const renderLoading = (what = 'Loading people') => `<p class="cm-small pp-meta" role="status">${esc(what)}</p>`;
export const renderError = (msg) => `<div class="cm-empty pp-err" role="alert"><p>${esc(msg || 'Could not load this page. Check your connection and try again.')}</p><button type="button" class="cm-btn gray" data-retry>Try again</button></div>`;

// Owner answer 1: People is off for an operator until an admin switches the People power on for them in Team.
export const LOCKED_TEXT = 'Ask an admin for People access.';
export const isLocked = (e) => /permission-denied/.test(String(e?.code || ''));
export const renderLocked = () => `<div class="cm-empty pp-err pp-locked" role="status"><p>${esc(LOCKED_TEXT)}</p></div>`;
export const renderFailure = (e) => (isLocked(e) ? renderLocked() : renderError(e?.message));

// ---------- one person ----------

function sessionLine(s, zone) {
  if (s.cell === 'attended' || s.cell === 'elsewhere') {
    const where = s.otherGroup ? ` in ${s.otherGroup}` : s.cell === 'elsewhere' ? ' in another group' : '';
    if (s.mark?.source === 'correction') return `Corrected by the team${where}`;
    return s.sentAt ? `Feedback sent${where} ${formatTime(s.sentAt, zone)}` : `Feedback sent${where}`;
  }
  if (s.cell === 'missed') return s.mark?.source === 'correction' ? 'Corrected to missed by the team' : s.closesAt ? `No feedback by ${formatTime(s.closesAt, zone)}` : 'No feedback in the window';
  if (s.cell === 'missedSoft') return 'No feedback yet; a same-track group this week still counts';
  if (s.cell === 'open') return s.closesAt ? `Open until ${formatTime(s.closesAt, zone)}` : 'Form open now';
  if (s.cell === 'pending') return 'Waiting for the check-in';
  if (s.cell === 'notHeld') return 'Not held for them; counts against no one';
  return '';
}
const sessionWord = (key) => {
  const c = CELLS[key];
  if (!c || key === 'notYet' || key === 'none') return statusWord('Upcoming', 'plain');
  return statusWord(c.short, c.tone === 'bad' ? 'bad' : 'plain');
};

const STEP_WORDS = { confirmed: 'Place confirmed', freeHours: 'Free hours sent', slack: 'Joined Slack', calendar: 'Calendar invite added', welcome: 'Welcome read' };
/** A row in a sheet: title, one line, a value (no buttons inside rows). title and detail are HTML already escaped. */
export const srow = (title, detail = '', value = '') => `<li class="cm-row"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${title}</span>${detail ? `<span class="cm-ts">${detail}</span>` : ''}</span>${value}</span></li>`;
/** A row that does something (opens a form or a page), in link crimson. */
export const linkRow = (attrs, label, tag = 'a') => `<li><${tag} class="cm-row is-link" ${attrs}><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${esc(label)}</span></span>${IC.chevron}</span></${tag}></li>`;
const doneWord = (v) => (v === 'done' ? '<span class="cm-val">Done</span>' : statusWord('Not yet', 'warn'));

export function renderPerson(story, zone) {
  const p = story.person;
  const sum = story.summary;
  const g = story.group;
  const first = story.sessions.find((s) => s.startsAt != null);
  const when = g && first ? `${g.name}, ${DAYS[zonedParts(first.startsAt, zone).weekday]} ${timeRange(first.startsAt, first.endsAt, zone)}${g.facilitators.length ? ` with ${g.facilitators.join(' and ')}` : ''}` : g ? g.name : p.role === 'participant' ? 'Not placed in a group yet' : '';
  const lives = p.tz && p.tz !== zone ? `Lives in ${p.tz.split('/').pop().replace(/_/g, ' ')} time (${zoneAbbr(first?.startsAt ?? Date.now(), p.tz)})` : null;
  const meta = [p.trackName, p.city].filter(Boolean).join(' · ');
  const bar = p.role === 'participant' ? `<div class="pp-bars" role="img" aria-label="${esc(progressLine(sum))}">${p.cells.map((c) => `<i class="is-${esc(CELLS[c]?.tone || 'empty')}"></i>`).join('')}</div><p class="cm-small pp-line">${esc(progressLine(sum))}</p>` : '';
  const ck = p.checklist || {};
  const details = [
    srow('Confirmed', '', doneWord(ck.confirmed)),
    srow('Slack', '', doneWord(ck.slack)),
    srow('Free hours', '', doneWord(ck.freeHours)),
    when ? srow(p.role === 'participant' ? 'Group' : 'Groups', esc(when), '') : '',
    lives ? srow('Time zone', esc(lives)) : '',
    story.can.contact && p.email ? `<li><a class="cm-row" href="mailto:${esc(p.email)}"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">Email</span><span class="cm-ts">${esc(p.email)}</span></span></span></a></li>` : '',
  ].join('');

  const sessions = p.role === 'participant'
    ? `<section class="cm-sec"><h3 class="cm-label">Sessions, counted from the feedback form</h3><ol class="cm-group pp-rows">${story.sessions
        .map((s) => srow(`Session ${esc(s.number)}${s.startsAt != null ? `, ${esc(dayLabel(s.startsAt, zone))}` : ', no date yet'}`, esc(sessionLine(s, zone)), sessionWord(s.cell)))
        .join('')}</ol></section>`
    : `<section class="cm-sec"><h3 class="cm-label">Groups led</h3>${story.led.length ? story.led.map((l) => `<ol class="cm-group pp-rows" aria-label="${esc(l.name)}">${l.sessions.map((s) => srow(`${esc(l.name)}, session ${esc(s.number)}`, esc(`${dayLabel(s.startsAt, zone)}. ${s.checkIn ? `Check-in: ${statusWords(s.checkIn)}` : statusWords(s.status)}`))).join('')}</ol>`).join('') : `<p class="cm-empty">${p.pool ? 'In the substitute pool, no group of their own.' : 'No group yet.'}</p>`}</section>`;

  const onboarding = story.onboarding.filter((o) => o.at != null).sort((a, b) => a.at - b.at);
  const emails = story.timeline.items.filter((e) => String(e.type).startsWith('email.'));
  const mails = [
    ...emails.map((e) => srow(`Email: ${esc(eventLine(e).detail.toLowerCase() || 'sent')}`, '', `<span class="cm-val">${esc(shortDate(e.at, zone))}</span>`)),
    ...onboarding.map((o) => srow(esc(STEP_WORDS[o.step] || statusWords(o.step)), '', `<span class="cm-val">${esc(shortDate(o.at, zone))}</span>`)),
  ];
  const names = Object.fromEntries(story.timeline.items.filter((e) => e.actorName).map((e) => [e.actorUid, e.actorName]));
  const history = story.timeline.items
    .map((e) => {
      const l = eventLine(e, names);
      return srow(`${esc(l.title)}${l.detail ? ` · ${esc(l.detail)}` : ''}`, `<time>${esc(shortDate(l.at, zone))}, ${esc(formatTime(l.at, zone))}</time> · ${esc(l.by)}${l.reason ? `: ${esc(l.reason)}` : ''}`);
    })
    .join('');
  const href = (section, hash) => `/admin-v2/${section}?cohort=${encodeURIComponent(story.cohort.id)}#${hash}-${encodeURIComponent(p.uid)}`;
  const actions = [
    story.can.correct && p.role === 'participant' ? linkRow('type="button" data-correct', 'Correct a mark', 'button') : '',
    story.can.move && p.role === 'participant' && p.groupId ? linkRow(`href="${esc(href('groups', 'move'))}"`, 'Move group') : '',
    story.can.nextCohort && p.role === 'participant' ? linkRow(`href="${esc(href('groups', 'next-cohort'))}"`, 'Next cohort') : '',
  ].join('');

  return `<div class="pp-sheet-head"><div class="cm-grab" aria-hidden="true"></div><button type="button" class="cm-circ sm pp-x" data-close aria-label="Close">${IC.x}</button></div>
<div class="pp-sheet-body">
  <h2 id="pp-sheet-title" tabindex="-1">${esc(p.name)}</h2>
  <p class="cm-lead">${esc(meta)}${meta ? ' · ' : ''}${p.role === 'participant' ? esc(CERTS[sum.cert]?.label || '') : esc(statusWords(p.status))}</p>
  ${bar}
  ${actions ? `<ul class="cm-group pp-acts">${actions}</ul>` : ''}
  <div data-correct-slot></div>
  <section class="cm-sec"><h3 class="cm-label">Onboarding</h3><ul class="cm-group pp-rows">${details}</ul></section>
  ${sessions}
  <section class="cm-sec"><h3 class="cm-label">Emails and onboarding</h3>${mails.length ? `<ul class="cm-group pp-rows">${mails.join('')}</ul>` : '<p class="cm-empty">Nothing yet.</p>'}</section>
  <section class="cm-sec"><h3 class="cm-label">History</h3>${history ? `<ol class="cm-group pp-hist">${history}</ol>${story.timeline.next ? '<button type="button" class="cm-btn plain" data-older>Show older</button>' : ''}` : '<p class="cm-empty">No changes logged yet.</p>'}</section>
</div>`;
}

const TO_WORDS = { Attended: 'Attended', AttendedElsewhere: 'Attended in another group', Missed: 'Missed', NotHeldForThem: 'Not held for them' };

export function renderCorrect(story, zone, problem = '', values = {}) {
  const opts = story.sessions
    .filter((s) => s.startsAt != null && s.cell !== 'notYet' && s.cell !== 'none')
    .map((s) => [String(s.number), `Session ${s.number}, ${dayLabel(s.startsAt, zone)}: ${CELLS[s.cell]?.short || ''}`]);
  if (!opts.length) return '<p class="cm-small" role="status">No session has started yet, so there is nothing to correct.</p>';
  return `<form class="pp-form" data-correct-form novalidate>
  <h3 class="cm-label">Correct a mark</h3>
  <label for="pp-c-n">Session</label>${selectHtml({ id: 'pp-c-n', name: 'number', value: values.number != null ? String(values.number) : opts[0][0], options: opts })}
  <label for="pp-c-to">Should count as</label>${selectHtml({ id: 'pp-c-to', name: 'to', value: values.to || CORRECT_TO[0], options: CORRECT_TO.map((v) => [v, TO_WORDS[v]]) })}
  <label for="pp-c-r">Reason</label><textarea id="pp-c-r" name="reason" rows="3" minlength="${REASON_MIN}" maxlength="1000" aria-describedby="pp-c-help${problem ? ' pp-c-err' : ''}" required></textarea>
  <p id="pp-c-help" class="cm-small">At least ${REASON_MIN} characters. It goes in the log and in one short email to the person.</p>
  ${problem ? `<p id="pp-c-err" class="pp-bad" role="alert">${esc(problem)}</p>` : ''}
  <div class="cm-acts"><button type="submit" class="cm-btn fill">Save correction</button><button type="button" class="cm-btn plain" data-cancel>Cancel</button></div>
</form>`;
}

// ---------- Email selected and Add facilitator (sheets) ----------

const sheetHead = (title) => `<div class="pp-sheet-head"><div class="cm-grab" aria-hidden="true"></div><button type="button" class="cm-circ sm pp-x" data-close aria-label="Close">${IC.x}</button></div><h2 id="pp-sheet-title" class="pp-st" tabindex="-1">${esc(title)}</h2>`;
const bad = (id, problem) => (problem ? `<p id="${id}" class="pp-bad" role="alert">${esc(problem)}</p>` : '');
const invalid = (on, err) => (on ? ` aria-invalid="true" aria-errormessage="${err}"` : '');

/** The team email to the chosen people (G21 cohortEmailSelected). field: the one with the problem */
export function renderEmailForm(people, problem = '', values = {}, field = '') {
  const n = people.length;
  const names = people.slice(0, 6).map((p) => p.name).join(', ') + (n > 6 ? ` and ${n - 6} more` : '');
  return `${sheetHead(`Email ${n} ${n === 1 ? 'person' : 'people'}`)}
<form class="pp-form pp-sheet-body" data-email-form novalidate>
  <p class="cm-small">To: ${esc(names)}</p>
  <label for="pp-e-s">Subject</label><input id="pp-e-s" name="subject" type="text" minlength="${SUBJECT.min}" maxlength="${SUBJECT.max}" required autocomplete="off" value="${esc(values.subject || '')}"${invalid(problem && field === 'subject', 'pp-e-err')}>
  <label for="pp-e-b">Message</label><textarea id="pp-e-b" name="body" rows="8" minlength="${BODY.min}" maxlength="${BODY.max}" required aria-describedby="pp-e-h"${invalid(problem && field === 'body', 'pp-e-err')}>${esc(values.body || '')}</textarea>
  <p id="pp-e-h" class="cm-small">Plain text, from the team. People who turned email off are skipped. In test mode it goes to the team only.</p>
  ${bad('pp-e-err', problem)}
  <div class="cm-acts"><button type="submit" class="cm-btn fill">Send</button><button type="button" class="cm-btn plain" data-close>Cancel</button></div>
</form>`;
}

/** A facilitator by hand (G21 cohortAddFacilitator). suggestion: the "did you mean" address */
export function renderFacilitatorForm({ tracks = [], values = {}, problem = '', field = '', suggestion = '' } = {}) {
  const opts = tracks.map((t) => [t.id, t.name]);
  const spell = suggestion
    ? `<div class="pp-check" role="group" aria-labelledby="pp-f-dym"><p id="pp-f-dym" class="cm-small">Did you mean <b>${esc(suggestion)}</b>?</p><div class="cm-acts"><button type="button" class="cm-btn fill" data-act="useSuggestion" data-email="${esc(suggestion)}">Use ${esc(suggestion)}</button><button type="button" class="cm-btn plain" data-act="keepSpelling">Keep ${esc(values.email || '')}</button></div></div>`
    : '';
  return `${sheetHead('Add a facilitator')}
<form class="pp-form pp-sheet-body" data-fac-form novalidate>
  <p class="cm-small">They get an invite email to accept their place. Nothing changes for the groups until you place them.</p>
  <label for="pp-f-n">Name</label><input id="pp-f-n" name="name" type="text" maxlength="100" required autocomplete="off" value="${esc(values.name || '')}"${invalid(problem && field === 'name', 'pp-f-err')}>
  <label for="pp-f-e">Email</label><input id="pp-f-e" name="email" type="email" maxlength="254" required autocomplete="off" spellcheck="false" value="${esc(values.email || '')}"${invalid(problem && field === 'email', 'pp-f-err')}>
  <label for="pp-f-t">Track</label>${selectHtml({ id: 'pp-f-t', name: 'trackId', value: values.trackId || '', options: opts, required: true, invalid: !!(problem && field === 'trackId') })}
  ${bad('pp-f-err', problem)}
  ${spell}
  ${suggestion ? '' : '<div class="cm-acts"><button type="submit" class="cm-btn fill">Add facilitator</button><button type="button" class="cm-btn plain" data-close>Cancel</button></div>'}
</form>`;
}
