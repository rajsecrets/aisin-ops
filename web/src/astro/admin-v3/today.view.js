// The new Admin (v3), Today, as a gallery of cards (mockup M9, approved 24 Nov 2026: mockups/m9-today). The HTML of the
// page from the same view model as admin v2 (admin-v2/today.model.js buildToday). Pure string building; every value goes
// through esc() (src/static/esc.js, passed in with useEscape). Styles: ./today.css.
//
//   the greeting (serif title) and one quiet line: the cohort's week and what waits
//   a bento of cards, sized by what matters now:
//     Next up       the next class (or the one going on), on cream, with a ring counting down to it
//     Needs you     every item, no fold; each row opens its page, "Not now" on the rows that can wait
//     This week     the week's classes as small tickets
//     Done for you  one quiet card that opens the sheet of what ran by itself
// A card opens its page (today.client.js: a click, Enter, or the right-click menu with Open, Copy link, Hide for today).
// Names are plain text here: only the Email section copies an address from a name (owner, 24 Nov 2026).
// The taps the shared client handles (Not now, the sheet) keep their hooks: data-snooze, data-open, data-close.

import { zonedParts } from '../../../../shared/time.js';
import { V3_PAGES } from './pages.js';
import { plain } from './plain.js';
import { nowRecord, startedMinutes, writeNow } from '../ui/phone.js';
import { faceHtml, stackHtml, upgradeFaces } from '../ui/face.js';
import { sampleSeed } from './sample.faces.js';

let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
}
const need = () => {
  if (!esc) throw new Error('admin-v3/today.view.js: call useEscape(esc) first');
};

// line drawings (24 grid, stroke)
const P = {
  bell: '<path d="M6 16V11a6 6 0 0112 0v5l1.5 2h-15L6 16zM10 20a2 2 0 004 0"/>',
  person: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20c0-3.5 3-6 7-6s7 2.5 7 6"/>',
  pen: '<path d="M4 20l1-4L16 5l3 3L8 19l-4 1z"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
  arrow: '<path d="M5 12h13M13 6.5l5.5 5.5-5.5 5.5"/>',
  book: '<path d="M12 6.5C10.3 5.3 8 4.8 4.5 5v13c3.5-.2 5.8.3 7.5 1.5 1.7-1.2 4-1.7 7.5-1.5V5c-3.5-.2-5.8.3-7.5 1.5zM12 6.5v13"/>',
};
const ic = (k) => `<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${P[k]}</svg>`;
// each kind of Needs you item, by the tone the model gives it
const TONE_ICON = { out: 'person', switch: 'pen', place: 'clock', digest: 'bell' };

// links only ever go to a page of this app: a path starting with one "/" (never "//", a scheme or javascript:)
export const safeHref = (href) => (/^\/(?![/\\])/.test(String(href || '')) ? String(href) : '#');
// the model makes admin v2 links; a section that has a v3 page (pages.js) opens there, with the same query and hash,
// as the sidebar does. A section with no v3 page gets no link at all (''): the new Admin never opens the old one
// (owner, 19 Nov 2026: keep the two apart).
export const v3Href = (href) => {
  const h = safeHref(href);
  if (!h.startsWith('/admin-v2/') && h !== '/admin-v2') return h;
  const m = /^\/admin-v2\/([a-z]+)(?=$|[?#])/.exec(h);
  return m && V3_PAGES.includes(m[1]) ? `/admin-v3/${h.slice('/admin-v2/'.length)}` : '';
};
// a row that opens its page, or the same row with no link when there is no v3 page for it
const rowLink = (href, inner) => {
  const h = v3Href(href);
  return h && h !== '#' ? `<a class="ax-rowlink" href="${esc(h)}" data-ctx="row">${inner}</a>` : `<div class="ax-rowlink" data-ctx="row">${inner}</div>`;
};

// A "Needs you" row about one person (a mark to correct, a removal) opens that person; the model's own link only names the
// approval, which no page opens. The model gives the person's id as it.uid when it knows it; without it the link stays.
export function itemHref(it) {
  const uid = typeof it.uid === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(it.uid) ? it.uid : '';
  if (!uid || !it.cohortId || !['attendanceClaim', 'removal'].includes(it.kind)) return it.href;
  return `/admin-v3/people?cohort=${encodeURIComponent(it.cohortId)}${it.kind === 'attendanceClaim' ? '&correct=1' : ''}#person-${uid}`;
}

const selectedCohort = (vm) => vm.cohorts.find((c) => c.selected && c.week) || vm.cohorts.find((c) => c.week) || null;

/** "Week 3 of 6, Cohort 2" ('' when no cohort has started). */
export function weekLine(vm) {
  const c = selectedCohort(vm);
  return c?.week?.of > 0 ? `Week ${c.week.n} of ${c.week.of}, ${c.name}` : '';
}

const HOUR = 3600000;
/** The class the hero shows: the one going on now, else the next one still to start (null when none is left this week). */
export function nextClass(vm) {
  const rows = vm.sessions?.rows || [];
  return rows.find((r) => r.live) || rows.find((r) => Number.isFinite(r.start) && r.start > vm.now) || null;
}

/** "1 h 40 min", "25 min", or '' when the class is more than 12 hours away (the hero then names the day). */
export function startsIn(ms) {
  if (!(ms > 0) || ms > 12 * HOUR) return '';
  const m = Math.max(1, Math.round(ms / 60000));
  const h = Math.floor(m / 60);
  return h ? `${h} h ${m % 60} min` : `${m} min`;
}

/** The quiet line under the greeting: the week, then what waits ("A class tonight and 4 things that need you"). */
export function leadLine(vm) {
  const today = (vm.sessions?.rows || []).filter((r) => r.isToday && !r.held).length;
  const cls = today === 1 ? 'A class today' : today > 1 ? `${today} classes today` : '';
  // the Needs you card carries its own count: the line does not repeat it
  const what = cls;
  // one fact once: when nothing waits, the Needs you card says so, and the line under the greeting does not repeat it
  return [weekLine(vm), what].filter(Boolean).join('. ') || (vm.needs ? '' : 'Nothing needs you today');
}

// the model's words say "session"; the new Admin says "class"
const classWord = (l) => String(l ?? '').replace(/\bSessions\b/g, 'Classes').replace(/\bsessions\b/g, 'classes').replace(/\bSession\b/g, 'Class').replace(/\bsession\b/g, 'class');
const noZone = (vm, s) => String(s || '').replace(vm.zoneAbbr ? ` ${vm.zoneAbbr}` : /$^/, '');

// the ring: the 12 hours before the class, how much of them has gone (full while the class is on)
function ring(frac) {
  const R = 92;
  const C = 2 * Math.PI * R;
  const p = Math.max(0, Math.min(1, frac));
  const ticks = Array.from({ length: 24 }, (_, i) => {
    const a = (i / 24) * 2 * Math.PI - Math.PI / 2;
    const r2 = i % 4 ? 112 : 116;
    const f = (v) => (Math.round(v * 10) / 10).toString();
    return `<line x1="${f(120 + 108 * Math.cos(a))}" y1="${f(120 + 108 * Math.sin(a))}" x2="${f(120 + r2 * Math.cos(a))}" y2="${f(120 + r2 * Math.sin(a))}"/>`;
  }).join('');
  return `<svg class="td-ring" viewBox="0 0 240 240" aria-hidden="true" focusable="false"><g class="td-tk">${ticks}</g><circle class="td-trk" cx="120" cy="120" r="${R}"/><circle class="td-arc" cx="120" cy="120" r="${R}" stroke-dasharray="${(C * p).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 120 120)"/></svg>`;
}

function hero(vm, r) {
  const href = v3Href(r.href);
  const left = r.live ? 0 : r.start - vm.now;
  const soon = startsIn(left);
  const when = `${r.isToday ? 'Today' : r.dayLong || r.day}, ${noZone(vm, r.time)} to ${noZone(vm, r.endTime)}`;
  const eyebrow = r.live ? 'In class now' : 'Next up';
  const center = r.live
    ? `<small>Ends in</small><b>${esc(startsIn(Math.max(0, (r.end ?? NaN) - vm.now)) || 'a moment')}</b>` // the end time is in the line beside it (U04)
    : soon
      ? `<small>Starts in</small><b>${esc(soon)}</b><small>${esc(noZone(vm, r.time))}</small>`
      : `<small>Next</small><b>${esc(r.dayLong || r.day)}</b><small>${esc(noZone(vm, r.time))}</small>`;
  const frac = r.live ? 1 : 1 - left / (12 * HOUR);
  const meta = classWord(String(r.meta || '').split(' · ').join(', '));
  return `<article class="td-card td-hero" data-ctx="card" data-card="next" data-name="${esc(r.group)}"${href ? ` data-href="${esc(href)}"` : ''} tabindex="0" aria-label="${esc(`${eyebrow}: ${r.group}, ${when}`)}">
<div class="td-hl"><span class="td-eyb${r.live ? ' live' : ''}"><i></i>${esc(eyebrow)}</span><h2>${esc(r.group)}${r.track ? `, ${esc(r.track)}` : ''}</h2><p class="td-hs">${esc(when)}</p>${meta ? `<p class="td-meta">${esc(meta)}</p>` : ''}${href ? `<div class="td-acts"><a class="td-pri" href="${esc(href)}">Open the class</a></div>` : ''}</div>
<div class="td-hr">${ring(frac)}<div class="td-rt">${center}</div></div>
</article>`;
}

function needsCard(vm, wide) {
  const items = vm.needs.items;
  const cls = `td-card td-needs${wide ? ' wide' : ''}`;
  if (!items.length) return `<article class="${cls} calm" data-card="needs" tabindex="-1"><p class="ax-calm" id="ax-needs">Nothing needs you today</p></article>`;
  const row = (it) => {
    const notNow = it.snoozable
      ? `<button type="button" class="ax-notnow" data-snooze="${esc(it.approvalId)}" data-version="${esc(it.version ?? '')}" data-days="${esc(it.snoozeDays)}" aria-label="Not now: ${esc(it.title)}">Not now</button>`
      : '';
    // one line per item (declutter review 25 Nov 2026); the rest is on the item's page, and read out and shown on hover
    const more = it.text ? classWord(it.text) : '';
    return `<li class="ax-row" data-id="${esc(it.id)}"${more ? ` title="${esc(more)}"` : ''}>${rowLink(itemHref(it), `<i>${ic(TONE_ICON[it.tone] || 'bell')}</i><div><b>${esc(classWord(it.title))}</b>${more ? `<span class="vh">. ${esc(more)}</span>` : ''}</div>`)}${notNow}</li>`;
  };
  return `<article class="${cls}" data-card="needs" aria-labelledby="ax-needs"><header class="td-ch"><h3 id="ax-needs">Needs you</h3><span class="td-ct">${esc(items.length)}</span></header><ul class="td-list">${items.map(row).join('')}</ul></article>`;
}

function weekCard(vm) {
  const rows = vm.sessions?.rows || [];
  if (!rows.length) return '';
  const c = selectedCohort(vm) || vm.cohorts[0];
  const all = v3Href(`/admin-v2/sessions${c ? `?cohort=${encodeURIComponent(c.id)}` : ''}`);
  const next = nextClass(vm);
  // the class in the big card above is not drawn again here (one fact, once)
  const shown = rows.filter((r) => r !== next);
  if (!shown.length) return '';
  const ticket = (r) => {
    const day = Number.isFinite(r.start) ? zonedParts(r.start, vm.zone).day : '';
    const past = !r.live && Number.isFinite(r.start) && r.start < vm.now;
    const st = r.live ? 'In class' : r.held ? 'Held' : r === next ? (r.isToday ? 'Next, today' : 'Next') : r.isToday ? 'Today' : past ? 'Waiting for check-in' : '';
    const cls = `td-tk${r.live ? ' now' : r === next ? ' next' : past ? ' past' : ''}`;
    const inner = `<span class="td-stub"><small>${esc(r.day)}</small><b>${esc(day)}</b></span><span class="td-tb"><b>${esc(r.group)}</b><small>${esc(noZone(vm, r.time))}</small>${r.track ? `<small>${esc(r.track)}</small>` : ''}${st ? `<em${r.live ? ' class="live"' : ''}>${esc(st)}</em>` : ''}</span>`;
    const h = v3Href(r.href);
    return h && h !== '#' ? `<a class="${cls}" href="${esc(h)}">${inner}</a>` : `<span class="${cls}">${inner}</span>`;
  };
  // the week and cohort are in the line under the greeting already
  return `<article class="td-card td-week" data-ctx="card" data-card="week"${all ? ` data-href="${esc(all)}"` : ''} data-name="Classes" aria-labelledby="td-week-h"><header class="td-ch"><h3 id="td-week-h">This week</h3>${vm.zoneAbbr ? `<span class="td-when">${esc(vm.zoneAbbr)}</span>` : ''}${all ? `<a class="td-go" href="${esc(all)}">Open Classes ${ic('arrow')}</a>` : ''}</header><div class="td-tix">${shown.map(ticket).join('')}</div></article>`;
}

/** "68 things done for you today" ('' when nothing ran: a normal state says nothing). */
export function doneLine(n) {
  return n > 0 ? `${n} ${n === 1 ? 'thing' : 'things'} done for you today` : '';
}

// one quiet card; it opens a sheet with what was done, by kind (the shared client opens dialog[data-sheet] from [data-open])
function done(vm) {
  const tiles = (vm.autopilot?.tiles || []).filter((t) => t.n > 0);
  const line = doneLine(tiles.reduce((n, t) => n + t.n, 0));
  if (!line) return '';
  const word = (l) => classWord(l).replace(/^./, (c) => c.toUpperCase());
  const rows = tiles.map((t) => `<li class="ax-row plain"><div>${esc(word(t.label))}</div><span class="ax-end">${esc(t.n)}</span></li>`).join('');
  return `<article class="td-card td-done" data-ctx="card" data-card="done"><button type="button" class="td-donebtn" data-open="done" data-ctx="row" aria-haspopup="dialog"><b>${esc(line)}</b><span class="td-go">See what ran ${ic('arrow')}</span></button></article>
<dialog class="ax-sheet" data-sheet="done" aria-labelledby="ax-done-h"><h2 id="ax-done-h" tabindex="-1">Done for you today</h2><ul class="ax-group">${rows}</ul><div class="ax-sheet-b"><button type="button" class="p-button" data-close>Close</button></div></dialog>`;
}

// the date sits under the large title on a phone (today.css shows it there; the desktop has it beside the toolbar title)
function greet(vm, line) {
  const date = barDate(vm);
  return `<div class="td-greet"><h1 id="ax-today-h" tabindex="-1">${esc(vm.greeting)}</h1>${date ? `<p class="td-date">${esc(date)}</p>` : ''}${line ? `<p class="ax-lead">${esc(line)}</p>` : ''}</div>`;
}

/** The whole Today page (inside the Apple frame's main area). */
export function renderToday(vm) {
  need();
  if (vm.empty) {
    const line = vm.role === 'admin' ? 'No cohort yet.' : 'No cohort is open to you yet. When the team gives you a power in a cohort, it shows here.';
    return `<div class="ax-inner td-wrap">${greet(vm, line)}</div>`;
  }
  const r = nextClass(vm);
  const cards = [r ? hero(vm, r) : '', needsCard(vm, !r), weekCard(vm), done(vm)].join('\n');
  return `<div class="ax-inner td-wrap">
${greet(vm, leadLine(vm))}
${phoneHome(vm)}
<div class="td-bento">
${cards}
</div>
<button type="button" class="td-unhide" data-unhide hidden></button>
</div>`;
}

/** The date beside the toolbar title, e.g. "Tuesday 1 December" (the page writes it into the frame's bar). */
export const barDate = (vm) => String(vm.dateLine || '').split(' · ')[0];

/** The class in progress for the phone's Now strip (ui/phone.js nowRecord), or null when no class is on. */
export function liveNow(vm, at) {
  const r = vm.empty ? null : nextClass(vm);
  if (!r || !r.live) return null;
  return nowRecord({ group: r.group, until: noZone(vm, r.endTime), href: v3Href(r.href), startedMin: startedMinutes(r.meta), at });
}

/** After each draw: the date beside the toolbar title (the frame's #ax-sub), the class in progress kept for the phone's
 * Now strip (the shell reads it on every page), and the cards hidden for today. */
export function afterDraw(vm, root) {
  const doc = root?.ownerDocument;
  const sub = doc?.getElementById('ax-sub');
  if (sub) sub.textContent = barDate(vm);
  let store = null;
  try {
    store = doc?.defaultView?.sessionStorage;
  } catch {
    /* storage blocked: the strip shows nowhere */
  }
  if (store) writeNow(store, liveNow(vm, Date.now()));
  if (root?.querySelector?.('.td-ph img[data-avatar-seed]')) upgradeFaces(root);
  afterHooks.forEach((fn) => fn(vm, root));
}
const afterHooks = new Set();
/** today.client.js listens here to hide the cards put away for today after each draw. */
export const onAfterDraw = (fn) => {
  afterHooks.add(fn);
  return () => afterHooks.delete(fn);
};

export function renderLoading() {
  return '<div class="ax-inner td-wrap" aria-busy="true"><div class="td-greet"><h1>Today</h1><p class="ax-lead">Loading what needs you</p></div></div>';
}

export function renderError(message) {
  need();
  return `<div class="ax-inner td-wrap"><div class="td-greet"><h1>Today</h1><p class="ax-lead" role="alert">Today could not load. ${esc(plain(message, '') || 'Check your connection and try again.')}</p><button type="button" class="p-button ax-btn" data-retry>Try again</button></div></div>`;
}

// ---------- the phone Home (owner chose m28 variation A, "Lock screen", 25 Nov 2026: docs/build/PHONE-PLAN.md section 9) ----------
// Drawn with the page and shown under 760 px only (today.css); the desktop cards are not drawn there, except This week.
//   the date as one quiet line (the face is the bar's, top right: one face, it opens Me)
//   the hero    the class going on now in its course colour with a countdown to its end and Check in; else the next class
//   Needs you   a stack of cards with faces, the top one full and two peeking; no buttons: drag right for the item's own
//               action (it opens the decision where it is made), drag left for Not now (to the back of the stack, in this
//               browser, with Undo: today.stack.js), tap to open, long press for every action. A reviewer's applications
//               to read come first.
// The class number, the group's faces and the person behind each item come from the same view model (today.model.js).

// a sample face that fits the name (review mode only; ui/face.js ignores a seed on the live site)
const face = (p, size) => faceHtml({ uid: p.uid, ...(sampleSeed(p.name) ? { seed: sampleSeed(p.name) } : {}) }, { size });

/** "1:17" for 77 minutes, h:mm, the minutes rounded up so it never says 0:00 while time is left; '' when none is left. */
export function clockLeft(ms) {
  if (!(ms > 0)) return '';
  const m = Math.ceil(ms / 60000);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

/** The course colour of a track: 'gov' (teal), 'tech' (wine) or '' (ink). */
export const trackTone = (t) => (/govern/i.test(t || '') ? 'gov' : /techn/i.test(t || '') ? 'tech' : '');

/** The phone's hero: the class going on now, else the next one. '' when no class is left this week. */
export function lockHero(vm, r) {
  if (!r) return '';
  const href = v3Href(r.href);
  const num = Number.isFinite(r.number) ? `, class ${r.number}` : '';
  const left = r.live ? (r.end ?? NaN) - vm.now : r.start - vm.now;
  const near = r.live || (left > 0 && left <= 12 * HOUR);
  const tomorrow = (r.chips || []).some((c) => c.text === 'Tomorrow');
  const day = tomorrow ? 'Tomorrow' : r.dayLong || r.day || '';
  const when = r.isToday ? 'today' : tomorrow ? 'tomorrow' : day;
  const time = noZone(vm, r.time);
  const end = noZone(vm, r.endTime);
  // the countdown keeps its width as it ticks (tabular figures, today.css); the client moves it once a minute
  const cd = (at) => `<span class="td-cd" data-cd="${esc(at)}" role="timer">${esc(clockLeft(at - vm.now) || '0:00')}</span>`;
  let top;
  let big;
  let line;
  if (r.live) {
    top = '<span class="td-lk-live"><i></i>In class now</span>';
    big = `${cd(r.end)}<span class="td-lk-u">left</span>`;
    line = `${r.group}${num}, until ${end}`;
  } else if (near) {
    top = '<span class="td-lk-e">Starts in</span>';
    big = cd(r.start);
    line = `${r.group}${num}, ${when} at ${time}`;
  } else {
    top = '<span class="td-lk-e">Next class</span>';
    big = `<span class="td-cd td-cd-day">${esc(day)}</span>`;
    line = `${r.group}${num}, ${time}`;
  }
  const faces = (r.faces || []).slice(0, 6).map((uid) => ({ uid }));
  const who = faces.length ? `${stackHtml(faces, { size: 26, max: 6 })}<span>${esc(`${r.seats || faces.length} in the group`)}</span>` : '';
  const act = r.live && href ? `<a class="td-lk-btn" href="${esc(href)}">Check in</a>` : '';
  const label = r.live ? `In class now: ${r.group}${num}, until ${end}` : `Next class: ${r.group}${num}, ${when} at ${time}`;
  return `<article class="td-lk ${trackTone(r.track)}" data-ctx="card" data-card="now" data-name="${esc(r.group)}"${href ? ` data-href="${esc(href)}"` : ''} tabindex="0" aria-label="${esc(label)}">
<div class="td-lk-top">${top}${r.track ? `<span>${esc(r.track)}</span>` : ''}</div>
<div class="td-lk-big">${big}</div>
<p class="td-lk-t">${esc(classWord(line))}</p>
${who || act ? `<div class="td-lk-foot">${who}${act}</div>` : ''}
</article>`;
}

/** What the stack holds, in its first order: a reviewer's applications to read, then every Needs you item. */
export function stackItems(vm) {
  const reads = (vm.reads || []).map((r) => ({ id: `reads:${r.cohortId}`, read: r }));
  return [...reads, ...(vm.needs?.items || [])];
}

/** "127 applications to read" (one: "1 application to read"). */
export const readsTitle = (n) => `${n} ${n === 1 ? 'application' : 'applications'} to read`;

/** The words a swipe right shows behind a card, the item's own action said in full ("Remove from Group C"). */
export function swipeLabel(it) {
  if (it.read) return 'Start reading';
  if (it.kind === 'removal') {
    const where = /\sfrom\s(.+)$/.exec(String(it.title || ''));
    return where ? `Remove from ${where[1]}` : 'Remove';
  }
  if (it.kind === 'attendanceClaim') return 'Correct the mark';
  if (it.kind === 'notHeldNoDate') return 'Set a new date';
  return String(it.action || 'Open');
}

/** Only taking a person out is destructive: its swipe and menu item are crimson. Every other action is ink. */
export const swipeDanger = (it) => !it.read && it.kind === 'removal';

// One card, no buttons (owner chose "Swipe the card", 25 Nov 2026: mockups/m31-needs-you-gesture A): drag right does
// the item's action (data-act, crimson when data-danger), drag left is Not now (data-later; one card alone has nowhere
// to go back to), a tap or Enter opens the item (data-href), a long press or the menu key shows every action
// (today.client.js). today.stack.js moves it.
function stackCard(vm, it, alone = false) {
  const act = swipeLabel(it);
  const attrs = (id, href, title, line) =>
    `class="td-sc" data-id="${esc(id)}"${href ? ` data-href="${esc(href)}"` : ''} data-act="${esc(act)}"${swipeDanger(it) ? ' data-danger' : ''}${alone ? '' : ' data-later'} tabindex="0" aria-haspopup="menu" aria-label="${esc(`${title}.${line ? ` ${line}.` : ''} Enter opens it, the menu key shows every action`)}"`;
  if (it.read) {
    const r = it.read;
    const h = v3Href(`/admin-v2/applications?cohort=${encodeURIComponent(r.cohortId)}`);
    const line = [r.cohortName, r.done ? `You have read ${r.done} of ${r.all}` : ''].filter(Boolean).join('. ');
    return `<li ${attrs(it.id, h, readsTitle(r.left), line)}><i class="td-sc-ic">${ic('book')}</i><div class="td-sc-tx"><b>${esc(readsTitle(r.left))}</b>${line ? `<span title="${esc(line)}">${esc(line)}</span>` : ''}</div></li>`;
  }
  const h = v3Href(itemHref(it));
  const lead = it.who ? face(it.who, 44) : `<i class="td-sc-ic">${ic(TONE_ICON[it.tone] || 'bell')}</i>`;
  const more = it.text ? classWord(it.text) : '';
  const title = classWord(it.title);
  return `<li ${attrs(it.id, h && h !== '#' ? h : '', title, more)}>${lead}<div class="td-sc-tx"><b>${esc(title)}</b>${more ? `<span title="${esc(more)}">${esc(more)}</span>` : ''}</div></li>`;
}

function stackPart(vm) {
  const items = stackItems(vm);
  if (!items.length) return '<section class="td-stw calm" aria-label="Needs you"><p class="td-calm">Nothing needs you today</p></section>';
  return `<section class="td-stw" aria-labelledby="td-ny"><header class="td-sl"><h2 id="td-ny">Needs you</h2><span class="td-ct">${esc(items.length)}</span></header><ol class="td-stk" data-stack>${items.map((it) => stackCard(vm, it, items.length === 1)).join('')}</ol></section>`;
}

/** The phone's Home: the date, the hero, the stack (This week follows, the desktop's own card). */
export function phoneHome(vm) {
  const date = barDate(vm);
  return `<section class="td-ph" aria-label="Home">${date ? `<p class="td-pd">${esc(date)}</p>` : ''}${lockHero(vm, nextClass(vm))}${stackPart(vm)}</section>`;
}
