// The new Admin (v3), Applications, in the Apple look (owner approved 18 Nov 2026, mockups/admin-desk/apple-applications,
// with the fixes of REVIEW-APPLE.md; the table and side peek from M8, 24 Nov 2026). The HTML of the page from the same records and rules as admin v2 Applications
// (admin-v2/applications.view.js: the status machine pathTo, the lists listOf, the score avg4). Pure string building;
// every value goes through esc() (src/static/esc.js, passed in with useEscape), links through safeHref.
//
// The screen answers one question: is this person in? (MINIMALISM-GUIDE.md, 19 Nov 2026)
//   the toolbar: the tabs To review n, Shortlisted n, Decisions, Waitlist n, All n (one set, shared with Decisions),
//     the ONE main button Shortlist, and a "more" menu holding Waitlist, Decline and Export
//   the page (the A look for a pure data table, owner 24 Nov 2026): one quiet line with the one search field and the one
//     Filter button, then the shared compact table (parts/table.js) with every row: name and face, track, role, city,
//     applied, reviews, score (and status on All). Filter opens a sheet: track, applying as, score, reviewer, order
//   a click on a row opens the reading pane in the shared side peek (parts/peek.js), floating over the right: "Applied Thursday 26 November as a participant, Technical AI Safety", Your score
//     (admin v2's four marks, each saved as itself, and their average), About (Role, Location, Profile), Answers
//     (Done in AI safety, Proud of, Why now, then the form's own questions). Nothing else on first view. Under them
//     three rows that open in place: Notes and reviewers (your recommendation and notes; for admins the reviewers'
//     marks and who reviews), More details (the rest of the form), History
//   a cohort with no applications yet: the Applications switch in the pane (applications.switch.view.js)
// The taps, saves and moves: admin-v3/applications.client.js, over admin v2's data calls.

import { avg4, CRIT, fmt1, listOf, mean, ORDER, pathTo, RECS, reviewedBy, scoreOf, SORTS, TRACKS } from '../admin-v2/applications.view.js';
import * as SX from './split.view.js';
import { faceHtml } from './parts/face.js';
import { tableHtml } from './parts/table.js';
import { toHtml } from '../ui/richtext.js';
import { selectHtml } from '../ui/select.js';

let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
  SX.useEscape(fn);
}
const need = () => {
  if (!esc) throw new Error('admin-v3/applications.view.js: call useEscape(esc) first');
};

// links only ever go to a page of this app: a path starting with one "/" (never "//", a scheme or javascript:)
export const safeHref = (href) => (/^\/(?![/\\])/.test(String(href || '')) ? String(href) : '#');

// ---------- the tabs (Applications and Decisions share one set: REVIEW-APPLE.md, Decisions B) ----------

export const TABS = Object.freeze([
  ['needs', 'To review'],
  ['shortlisted', 'Shortlisted'],
  ['decisions', 'Decisions'],
  ['waitlist', 'Waitlist'],
  ['all', 'All'],
]);
/** The tabs that are lists of applications (Decisions is its own page). */
export const LIST_TABS = Object.freeze(['needs', 'shortlisted', 'waitlist', 'all']);

/** The tab bar, a glass group in the toolbar. cur: a TABS key; counts: { needs, shortlisted, waitlist, all } (missing = no number); hrefs: per key. */
export function tabsHtml({ cur, counts = {}, hrefs = {} }) {
  need();
  const tab = ([k, label]) => {
    const n = k === 'decisions' ? null : counts[k];
    const on = k === cur;
    return `<a class="p-toolbar-btn p-toolbar-text-btn ap-tab${on ? ' p-active' : ''}" href="${esc(safeHref(hrefs[k]))}" data-tab="${esc(k)}"${on ? ' aria-current="page"' : ''}>${esc(label)}${Number.isFinite(n) ? `<span class="ap-n">${esc(n)}</span>` : ''}</a>`;
  };
  return `<nav class="p-toolbar-group ap-tabs" aria-label="Applications views">${TABS.map(tab).join('')}</nav>`;
}

/** The links of the tabs, carrying the review keys and the cohort (pure, for the tests). */
export function tabHrefs(search) {
  const from = new URLSearchParams(search || '');
  const q = (extra) => {
    const p = new URLSearchParams();
    for (const k of ['mock', 'as', 'w', 'cohort']) if (from.get(k)) p.set(k, from.get(k));
    for (const [k, v] of Object.entries(extra)) p.set(k, v);
    const s = p.toString();
    return s ? `?${s}` : '';
  };
  return {
    needs: `/admin-v3/applications${q({ seg: 'needs' })}`,
    shortlisted: `/admin-v3/applications${q({ seg: 'shortlisted' })}`,
    waitlist: `/admin-v3/applications${q({ seg: 'waitlist' })}`,
    all: `/admin-v3/applications${q({ seg: 'all' })}`,
    decisions: `/admin-v3/decisions${q({})}`,
  };
}

// ---------- the decisions (toolbar): one main button, the rest in the "more" menu ----------

// what each one moves an application to (admin v2's status words: waitlist, rejected, shortlisted)
export const ACTS = Object.freeze([
  { to: 'waitlist', label: 'Waitlist…', asks: true },
  { to: 'rejected', label: 'Decline…', asks: true },
  { to: 'shortlisted', label: 'Shortlist', asks: false, main: true },
]);
export const DONE_WORD = Object.freeze({ waitlist: 'waitlisted', rejected: 'declined', shortlisted: 'shortlisted' });
/** The status of an application in the new Admin's words. */
export const STATUS = Object.freeze({ received: 'New', review: 'In review', shortlisted: 'Shortlisted', interview: 'Interview', accepted: 'Accepted', waitlist: 'Waitlisted', rejected: 'Declined', withdrawn: 'Withdrawn' });


/** Can this move be taken back? Only when the status machine has a way from where it went to where it was. */
export const undoable = (from, to, me) => !!pathTo(to, from, me);

/** The powers this page needs, and what a person with none in the chosen cohort is told. */
export const REVIEW_POWERS = Object.freeze(['review', 'decide']);
export const NO_POWER_HERE = 'You need the Review applications power in this cohort. Ask an admin.';

/**
 * One move at a time: a tap is refused while the one before runs and for `ms` after it starts (a double click on
 * Shortlist would otherwise land on the next person's button). start() says whether this tap may go; end() frees it.
 */
export function tapGuard(clock = Date.now, ms = 400) {
  let busy = false;
  let until = 0;
  return {
    start() {
      if (busy || clock() < until) return false;
      busy = true;
      until = clock() + ms;
      return true;
    },
    end() {
      busy = false;
    },
  };
}

/** May this person move this application there now (the same rule as admin v2: pathTo, never on a closed cohort). */
export const canMove = (a, to, me, closed = false) => !!a && !closed && a.status !== to && !!pathTo(a.status, to, me);

const IC_MORE = '<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="5.5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="18.5" cy="12" r="1.2"/></svg>';
const IC_CHEV = '<svg class="ax-ic ap-chev" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 5l7 7-7 7"/></svg>';

/** The "more" button of a toolbar (Applications and Decisions): three dots in a glass circle. Its menu: moreHtml. */
export function moreBtnHtml() {
  return `<button type="button" class="p-toolbar-btn p-toolbar-circle ap-more" data-act="more" aria-haspopup="menu" aria-expanded="false" aria-label="More" title="More">${IC_MORE}</button>`;
}

/** The toolbar's right end: the one main button, Shortlist, then the "more" button. */
export function actsHtml(a, me, closed = false) {
  need();
  const x = ACTS.find((y) => y.main);
  const ok = canMove(a, x.to, me, closed);
  return `<div class="ap-acts" role="group" aria-label="Decide"><button type="button" class="p-button p-button-primary ap-main" data-move="${esc(x.to)}"${a?.id ? ` data-id="${esc(a.id)}"` : ''}${ok ? '' : ` disabled aria-disabled="true" title="${esc(a?.id ? 'This application cannot be shortlisted now' : 'Open an application to shortlist it')}"`}>${esc(x.label)}</button>${moreBtnHtml()}</div>`;
}

/**
 * The inside of the "more" menu: Waitlist and Decline for the open application, then Export for the list on screen.
 * a: the open application (or null); n: how many the list holds; canExport: admins only, as admin v2.
 */
export function moreHtml({ a = null, me, closed = false, n = 0, canExport = false }) {
  need();
  const item = (key, label, ok, dialog = false) => `<button type="button" role="menuitem" data-menu="${esc(key)}"${dialog ? ' aria-haspopup="dialog"' : ''}${ok ? '' : ' disabled aria-disabled="true"'}>${esc(label)}</button>`;
  const moves = ACTS.filter((x) => !x.main).map((x) => item(x.to, x.label, canMove(a, x.to, me, closed), true));
  const exp = canExport ? `<hr>${item('export', n === 1 ? 'Export 1 application' : `Export ${n} applications`, n > 0)}` : '';
  return `${moves.join('')}${exp}`;
}

// ---------- dates in words (the home zone) ----------

const fmt = (zone, o) => new Intl.DateTimeFormat('en-GB', { timeZone: zone || 'Asia/Kolkata', ...o });
const dateKey = (d, zone) => fmt(zone, { year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
/** "Thursday 26 November" */
export const dayLong = (d, zone) => (d ? fmt(zone, { weekday: 'long', day: 'numeric', month: 'long' }).format(d).replace(',', '') : '');
/** The list's day: the time today, the weekday this week, else "12 Nov" */
export function whenShort(d, now, zone) {
  if (!d || !Number.isFinite(+d)) return '';
  if (dateKey(d, zone) === dateKey(now, zone)) return fmt(zone, { hour: 'numeric', minute: '2-digit', hour12: true }).format(d).replace(/\s?(am|pm)$/i, (m) => ` ${m.trim().toLowerCase()}`);
  const days = (+now - +d) / 864e5;
  if (days >= 0 && days < 6) return fmt(zone, { weekday: 'short' }).format(d);
  return fmt(zone, { day: 'numeric', month: 'short' }).format(d);
}
/** History's time: "12 Nov, 4:05 pm" */
export function whenLog(d, zone) {
  if (!d || !Number.isFinite(+d)) return '';
  const t = fmt(zone, { hour: 'numeric', minute: '2-digit', hour12: true }).format(d).replace(/\s?(am|pm)$/i, (m) => ` ${m.trim().toLowerCase()}`);
  return `${fmt(zone, { day: 'numeric', month: 'short' }).format(d)}, ${t}`;
}

// ---------- the lists, the search and the one filter ----------

/** The filter's own parts (the track, the status and the order ride on admin v2's list state S). */
export const NO_FILTER = Object.freeze({ as: '', score: '', reviewer: '' });
export const ROLES = Object.freeze([['', 'Everyone'], ['participant', 'Participants'], ['facilitator', 'Facilitators']]);
export const SCORES = Object.freeze([['', 'Any score'], ['4', '4 and above'], ['3', '3 and above'], ['low', 'Below 3'], ['none', 'Not scored']]);
const roleOf = (a) => (/facil/i.test(String(a?.as || '')) ? 'facilitator' : 'participant');

/** Does this application pass the filter F { as, score, reviewer }? The score is the one this person may see (scoreOf). */
export function passes(a, F, me) {
  if (!F) return true;
  if (F.as && roleOf(a) !== F.as) return false;
  if (F.score) {
    const sc = scoreOf(a, me).score;
    if (F.score === 'none') {
      if (sc != null) return false;
    } else if (sc == null || (F.score === 'low' ? sc >= 3 : sc < Number(F.score))) return false;
  }
  if (F.reviewer && !((a.assignedTo || []).includes(F.reviewer) || !!a.R?.[F.reviewer])) return false;
  return true;
}

/** The rows of a tab: needs (To review), shortlisted, waitlist, all. S: admin v2's list state { cohort, q, track, status, sort }; F: the filter. */
export function rowsOf(apps, tab, S, me, F = null) {
  const s = tab === 'shortlisted' || tab === 'waitlist' ? { ...S, seg: 'all', status: tab } : tab === 'needs' ? { ...S, seg: 'needs', status: '' } : { ...S, seg: 'all' };
  const list = listOf(apps, s, me);
  return F ? list.filter((a) => passes(a, F, me)) : list;
}
/** The numbers on the tabs: the whole cohort, whatever is searched or filtered. */
export function countsOf(apps, S, me) {
  const s = { cohort: S.cohort, q: '', track: '', status: '', sort: 'new' };
  return Object.fromEntries(LIST_TABS.map((k) => [k, rowsOf(apps, k, s, me).length]));
}

/** The people the Reviewer filter offers: an admin sees the team, a reviewer only themself (reviews are blind). */
export const reviewerChoices = (team, me) => (me?.role === 'admin' ? (team || []).map((t) => [t.uid, t.name]) : me?.uid ? [[me.uid, 'Me']] : []);

/** The filter in words, for the one quiet line under the search ([] when nothing is filtered). */
export function filterWords({ S, F = NO_FILTER, tab, team = [], me }) {
  const pick = (list, v) => list.find((x) => x[0] === v)?.[1] || '';
  return [
    S.track,
    F.as ? pick(ROLES, F.as) : '',
    F.score ? pick(SCORES, F.score) : '',
    F.reviewer ? `Reviewer ${pick(reviewerChoices(team, me), F.reviewer) || 'chosen'}` : '',
    tab === 'all' && S.status ? STATUS[S.status] || '' : '',
    S.sort && S.sort !== 'new' ? pick(SORTS, S.sort) : '',
  ].filter(Boolean);
}

/** The head of the list column: the one search field, the one Filter button, and what is filtered (with Clear). */
export function headHtml({ S, F = NO_FILTER, tab, team = [], me }) {
  need();
  const words = filterWords({ S, F, tab, team, me });
  return `<div class="ap-find">${SX.findHtml({ id: 'ap-q', value: S.q || '', placeholder: 'Name, email or city', label: 'Search applications' })}<button type="button" class="ap-filter" data-act="filter" aria-haspopup="dialog">Filter</button></div>${words.length ? `<p class="ap-filters"><span>${esc(words.join(', '))}</span><button type="button" data-act="clear">Clear</button></p>` : ''}`;
}

const pickHtml = (id, label, opts, cur) =>
  `<div class="ap-field"><span id="${esc(id)}-l">${esc(label)}</span>${selectHtml({ id, labelledBy: `${id}-l`, value: String(cur || ''), options: opts.map(([v, l]) => [String(v), l]) })}</div>`;

/** The Filter sheet: track, applying as, score, reviewer, the order; on All also the status. Show applies, Reset clears. */
export function filterHtml({ S, F = NO_FILTER, tab, team = [], me }) {
  need();
  const who = reviewerChoices(team, me);
  const fields = [
    pickHtml('ap-f-track', 'Track', [['', 'Every track'], ...TRACKS.map((t) => [t, t])], S.track),
    pickHtml('ap-f-as', 'Applying as', ROLES, F.as),
    pickHtml('ap-f-score', me?.role === 'admin' ? 'Score' : 'Your score', SCORES, F.score),
    who.length ? pickHtml('ap-f-reviewer', 'Reviewer', [['', 'Anyone'], ...who], F.reviewer) : '',
    tab === 'all' ? pickHtml('ap-f-status', 'Status', [['', 'Every status'], ...ORDER.map((k) => [k, STATUS[k]])], S.status) : '',
    pickHtml('ap-f-sort', 'Order', SORTS, S.sort || 'new'),
  ];
  return `<form method="dialog" class="ap-alert-in ap-sheet"><h2 id="ap-alert-h">Filter</h2>${fields.join('')}<div class="ap-alert-b"><button type="button" class="p-button" data-alert="reset">Reset</button><button type="button" class="p-button p-button-primary" data-alert="ok" data-autofocus>Show</button></div></form>`;
}

// ---------- the reading pane ----------

/** Your score: the average of your four marks (admin v2's rubric), or null while none is given. */
export const yourScore = (a, me) => avg4(a?.R?.[me?.uid]?.scores);
/** One mark changed, the others kept: exactly what admin v2 saves (applications.client.js, onAppAct 'score'). */
export const scoresWith = (scores, k, n) => ({ ...(scores || {}), [k]: n });

const article = (w) => (/^[aeiou]/i.test(w) ? 'an' : 'a');
export function appliedLine(a, zone) {
  const as = String(a.as || '').trim().toLowerCase();
  const parts = [`Applied ${dayLong(a.at, zone)}`];
  if (as) parts[0] += ` as ${article(as)} ${as}`;
  if (a.track) parts.push(a.track);
  return parts.join(', ');
}
const plainLink = (u) => String(u || '').replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');

const kv = (k, v) => `<div class="ap-kv"><span>${esc(k)}</span><p>${v ? esc(v) : '<i class="ap-none">Not given</i>'}</p></div>`;
// an applicant's own words: their Markdown (bullets, bold, links) through the kit's safe toHtml, nothing else
const kvRich = (k, v) => `<div class="ap-kv"><span>${esc(k)}</span>${v ? toHtml(v) : '<p><i class="ap-none">Not given</i></p>'}</div>`;

// ----- the three rows under the answers: each opens in place -----

const reviewers = (a) => Object.keys(a.R || {}).filter((u) => avg4(a.R[u].scores) != null);
const nameOf = (a, team, u) => (team || []).find((t) => t.uid === u)?.name || a.R?.[u]?.name || 'A reviewer';
const recWord = (k) => RECS.find((r) => r[0] === k)?.[1] || '';

/** Your recommendation, Yes, Maybe or No: the fifth line of Your score, right under the four marks (never folded away). */
export function recHtml(a, { me, closed = false } = {}) {
  need();
  const mine = a.R?.[me?.uid] || { rec: '' };
  return `<div class="ap-mark ap-rec"><span id="ap-rec-l">You recommend</span><div class="ap-seg" role="radiogroup" aria-labelledby="ap-rec-l">${RECS.map(
    ([k, l]) => `<button type="button" role="radio" class="ap-sc${mine.rec === k ? ' on' : ''}" aria-checked="${mine.rec === k}" data-rec="${esc(k)}"${closed ? ' disabled' : ''}>${esc(l)}</button>`,
  ).join('')}</div></div>`;
}

/** Notes and reviewers: your notes; for an admin, every reviewer's marks and who reviews. */
export function notesHtml(a, { me, team = [], closed = false } = {}) {
  need();
  const admin = me?.role === 'admin';
  const mine = a.R?.[me?.uid] || { scores: {}, rec: '', notes: '' };
  const notes = `<label class="ap-notes" for="ap-notes"><span>Your notes</span><textarea id="ap-notes" rows="3" maxlength="4000" placeholder="${admin ? 'Seen by admins only' : 'Seen by you and admins'}"${closed ? ' readonly' : ''}>${esc(mine.notes || '')}</textarea></label><p class="ap-saved ap-nsaved" id="ap-nsaved" aria-live="polite"></p>`;
  if (!admin) return notes;
  const ids = reviewers(a);
  const cell = (v) => (v == null ? '' : esc(fmt1(v)));
  const first = (u) => nameOf(a, team, u).split(' ')[0];
  const table = ids.length
    ? `<table class="ap-rt"><thead><tr><th scope="col">Mark</th>${ids.map((u) => `<th scope="col">${esc(first(u))}</th>`).join('')}<th scope="col">Average</th></tr></thead><tbody>${CRIT.map(
        ([k, l]) => `<tr><th scope="row">${esc(l)}</th>${ids.map((u) => `<td>${cell(a.R[u].scores[k])}</td>`).join('')}<td>${cell(mean(ids.map((u) => a.R[u].scores[k]).filter(Number.isInteger)))}</td></tr>`,
      ).join('')}<tr class="ap-rt-sum"><th scope="row">Score</th>${ids.map((u) => `<td>${cell(avg4(a.R[u].scores))}</td>`).join('')}<td>${cell(scoreOf(a, me).score)}</td></tr></tbody></table>`
    : '<p class="ap-quiet">No one has scored this yet.</p>';
  // what each reviewer said, only where they said something (your own words are in the field above)
  const said = Object.keys(a.R || {})
    .filter((u) => u !== me?.uid && (a.R[u].rec || a.R[u].notes))
    .map((u) => `<div class="ap-kv"><span>${esc(nameOf(a, team, u))}</span><p>${esc([recWord(a.R[u].rec), a.R[u].notes].filter(Boolean).join('. '))}</p></div>`);
  const asg = (a.assignedTo || []).map((u) => nameOf(a, team, u));
  const who = `<div class="ap-kv ap-who"><span>Reviewers</span><p>${asg.length ? esc(asg.join(', ')) : '<i class="ap-none">No one yet</i>'}${closed ? '' : `<button type="button" class="ap-link" data-act="assign" aria-haspopup="dialog">${asg.length ? 'Change' : 'Choose'}</button>`}</p></div>`;
  return `${notes}${table}<div class="ap-kvs ap-said">${said.join('')}${who}</div>`;
}

/** More details: the rest of what the form asked (admin v2's About and Logistics rows that are not on first view). */
export function moreDetailsHtml(a) {
  need();
  return `<div class="ap-kvs">${kv('Email', a.email)}${kv('Career stage', a.stage)}${kv('Background', a.bg)}${kv('Heard from', a.ref)}${kv('Nominee', a.nom)}${kv('Share with partners', a.share ? 'Yes' : 'No')}${kv('Updates by email', a.upd ? 'Yes' : 'No')}</div>`;
}

export const LOG_FIRST = 7;
/** History: log null while it loads, else [{ txt, when }] newest first; the first seven, then Show all. */
export function historyHtml(log, all = false) {
  need();
  if (log == null) return '<p class="ap-quiet">Loading</p>';
  if (!log.length) return '<p class="ap-quiet">Nothing recorded yet.</p>';
  const shown = all ? log : log.slice(0, LOG_FIRST);
  return `<div class="ap-kvs">${shown.map((l) => `<div class="ap-kv"><span>${esc(l.when)}</span><p>${esc(l.txt)}</p></div>`).join('')}</div>${log.length > shown.length ? `<button type="button" class="ap-link ap-all" data-act="all-history">Show all ${esc(log.length)}</button>` : ''}`;
}

const fold = (k, label, end, open, inner) =>
  `<li class="ap-fold"><button type="button" class="ap-fold-h" data-fold="${esc(k)}" aria-expanded="${open ? 'true' : 'false'}"${open ? ` aria-controls="ap-fold-${esc(k)}"` : ''}><span>${esc(label)}</span><span class="ap-fold-end">${esc(end)}${IC_CHEV}</span></button>${open ? `<div class="ap-fold-in" id="ap-fold-${esc(k)}">${inner}</div>` : ''}</li>`;

/**
 * The reading pane of one application.
 * o: { me, zone, closed, saved, team, open: { notes, more, history }, log, allLog, status }
 *   status: also say where the application stands (the All tab, where the tab does not say it)
 */
export function paneHtml(a, { me, zone, closed = false, saved = '', team = [], open = {}, log = null, allLog = false, status = false }) {
  need();
  // Your score, under the name as the mockup draws it: the four marks of admin v2's rubric, each 1 to 5 and saved
  // as itself, then their average
  const marks = a.R?.[me?.uid]?.scores || {};
  const av = yourScore(a, me);
  const rows = CRIT.map(([k, l]) => {
    const seg = [1, 2, 3, 4, 5]
      .map((n) => `<button type="button" role="radio" class="ap-sc${marks[k] === n ? ' on' : ''}" aria-checked="${marks[k] === n}" data-k="${esc(k)}" data-score="${n}" aria-label="${esc(l)} ${n} of 5"${closed ? ' disabled' : ''}>${n}</button>`)
      .join('');
    return `<div class="ap-mark"><span id="ap-k-${esc(k)}">${esc(l)}</span><div class="ap-seg" role="radiogroup" aria-labelledby="ap-k-${esc(k)}">${seg}</div></div>`;
  }).join('');
  const A = a.answers || {};
  const custom = Object.entries(a.formAnswers || {}).map(([k, v]) => kvRich(k, Array.isArray(v) ? v.join(', ') : String(v ?? '')));
  const sub = `${appliedLine(a, zone)}${status && STATUS[a.status] ? `. ${STATUS[a.status]}.` : ''}`;
  const n = reviewers(a).length;
  const notesEnd = me?.role === 'admin' ? `${n} of 2 reviews` : ''; // a reviewer's recommendation is shown once, under the marks
  const folds = [
    fold('notes', 'Notes and reviewers', notesEnd, !!open.notes, open.notes ? notesHtml(a, { me, team, closed }) : ''),
    fold('more', 'More details', '', !!open.more, open.more ? moreDetailsHtml(a) : ''),
    fold('history', 'History', '', !!open.history, open.history ? historyHtml(log, allLog) : ''),
  ];
  return `<article class="ap-read" data-id="${esc(a.id)}">
<h1 id="ap-name" tabindex="-1">${esc(a.name)}</h1><p class="ap-sub">${esc(sub)}</p>
<div class="ap-score" role="group" aria-labelledby="ap-score-l"><p class="ap-score-h"><span id="ap-score-l">Your score</span><b id="ap-avg">${av == null ? 'Not yet' : esc(fmt1(av))}</b><span class="ap-saved" id="ap-saved" aria-live="polite">${esc(saved)}</span></p>${rows}${recHtml(a, { me, closed })}</div>
<h2 class="ax-gh">About</h2>
<div class="ax-group ap-kvs">${kv('Role', a.role)}${kv('Location', a.loc)}${kv('Profile', plainLink(a.link))}</div>
<h2 class="ax-gh">Answers</h2>
<div class="ax-group ap-kvs">${kvRich('Done in AI safety', A.pw)}${kvRich('Proud of', A.po)}${kvRich('Why now', A.wn)}${custom.join('')}</div>
<ul class="ax-group ap-folds">${folds.join('')}</ul>
</article>`;
}

/** The Reviewers sheet: up to two people review an application (admin v2's rule). picked: the uids ticked now. */
export function assignHtml(a, team, picked = []) {
  need();
  const rows = (team || []).map((t) => {
    const on = picked.includes(t.uid);
    return `<label class="ap-check"><input type="checkbox" data-uid="${esc(t.uid)}"${on ? ' checked' : ''}${!on && picked.length >= 2 ? ' disabled' : ''}><span>${esc(t.name)}${reviewedBy(a, t.uid) ? '<small>Reviewed this</small>' : ''}</span></label>`;
  });
  return `<form method="dialog" class="ap-alert-in ap-sheet"><h2 id="ap-alert-h">Reviewers</h2><p>Up to two people for ${esc(a.name)}.</p><div class="ap-checks">${rows.join('')}</div><div class="ap-alert-b"><button type="button" class="p-button" data-alert="cancel">Cancel</button><button type="button" class="p-button p-button-primary" data-alert="ok">Save</button></div></form>`;
}

// ---------- the page: the A look (a pure data table) ----------

/** The table's columns: the face and name, then the plain facts; Status only on All, where the tab does not say it. */
export function appColumns({ tab, me, now, zone }) {
  need();
  const sc = (a) => scoreOf(a, me).score;
  const cols = [
    { key: 'name', label: 'Name', icon: 'person', value: (a) => a.name, cell: (a) => `${faceHtml({ uid: a.uid || a.id, photo: a.photo }, { size: 20 })}<span class="apx-nm">${esc(a.name)}</span>` },
    { key: 'track', label: 'Track', icon: 'text', value: (a) => a.track || '', cell: (a) => esc(a.track || 'No track') },
    { key: 'role', label: 'Role', icon: 'text', value: (a) => a.role || a.stage || '', cell: (a) => esc(a.role || a.stage || '') },
    { key: 'city', label: 'City', icon: 'text', value: (a) => a.city || '', cell: (a) => esc(a.city || '') },
    { key: 'applied', label: 'Applied', icon: 'date', type: 'date', value: (a) => (a.at ? +a.at : null), cell: (a) => esc(whenShort(a.at, now, zone)) },
    { key: 'reviews', label: 'Reviews', icon: 'number', type: 'number', align: 'end', value: (a) => reviewers(a).length, cell: (a) => (reviewers(a).length ? esc(`${reviewers(a).length} of 2`) : '') }, // no review yet is blank
    { key: 'score', label: me?.role === 'admin' ? 'Score' : 'Your score', icon: 'number', type: 'number', align: 'end', value: sc, cell: (a) => (sc(a) == null ? '' : esc(fmt1(sc(a)))) }, // unscored is a blank cell: print only what is there (declutter 25 Nov 2026)
  ];
  if (tab === 'all') cols.push({ key: 'status', label: 'Status', icon: 'status', value: (a) => ORDER.indexOf(a.status), cell: (a) => esc(STATUS[a.status] || a.status) });
  return cols;
}

/**
 * The page inside the frame's main area: one quiet line with the search and Filter, then the table (every row; no
 * "show more"). A click on a row opens the application in the side peek (paneHtml, drawn by the client).
 * vm: { apps, tab, S, F, me, team, now, zone, sort, active, emptyPane }
 *   emptyPane: what shows instead of the table when the cohort has no applications yet (the Applications switch)
 */
export function renderPage(vm) {
  need();
  const { tab, S, me, now, zone } = vm;
  const F = vm.F || NO_FILTER;
  const team = vm.team || [];
  const list = rowsOf(vm.apps, tab, S, me, F);
  const narrowed = !!String(S.q || '').trim() || filterWords({ S, F, tab, team, me }).length > 0;
  const empty = narrowed ? 'No applications match.' : tab === 'needs' ? 'Every application here has two reviews.' : tab === 'shortlisted' ? 'No one is shortlisted yet.' : tab === 'waitlist' ? 'No one is on the waitlist.' : 'No applications yet.';
  const need2 = list.filter((a) => reviewers(a).length < 2 && ['received', 'review'].includes(a.status)).length;
  // a Reviews or Score column with nothing in any row is not drawn (U07)
  // the tab already says how many (U09): the line only adds what the tab does not
  const line = list.length && tab !== 'needs' && need2 ? `${need2} still need two reviews` : '';
  const body =
    !list.length && !narrowed && vm.emptyPane
      ? `<div class="apx-empty">${vm.emptyPane}</div>`
      : tableHtml({ columns: appColumns({ tab, me, now, zone }).filter((c) => !['reviews', 'score'].includes(c.key) || list.some((a) => c.cell(a))), rows: list, rowKey: (a) => a.id, sort: vm.sort || null, density: 'compact', frozen: true, label: 'Applications', empty, active: vm.active || null });
  // a phone (vm.phone, under 760 px) gets the phone rows instead of the table
  if (vm.phone && (list.length || narrowed || !vm.emptyPane)) return `<div class="apx apx-on-ph"><h1 class="apx-plt">Applications</h1><div class="apx-seg" id="ap-segslot"></div>${phoneHtml(vm)}</div>`; // the large title, then the segmented control (the client moves the bar's tabs in)
  return `<div class="apx"><h1 class="vh">Applications</h1><div class="apx-head"><p class="apx-line">${esc(line)}</p>${headHtml({ S, F, tab, team, me })}</div>${body}</div>`;
}

// ---------- the phone (under 760 px: docs/build/PHONE-PLAN.md phase 2, mockups/m26-phone screens-1) ----------
// The list as phone rows (a face, the name, one quiet line, the day it came) under one big number, how many are left for
// you to read, with Start reading low on the screen. Reading is one applicant per screen with four verdicts at the
// bottom, now "Your ladder" (applications.ladder.js). applications.css shows these under 760 px only; the desktop keeps its table and side peek.

/** The four verdicts of the phone, as the existing save keeps them: each of the four marks and the recommendation. */
export const VERDICTS = Object.freeze([
  { label: 'Strong no', mark: 1, rec: 'no' },
  { label: 'No', mark: 2, rec: 'no' },
  { label: 'Yes', mark: 4, rec: 'yes' },
  { label: 'Strong yes', mark: 5, rec: 'yes' },
]);
/** The marks a verdict saves: every mark of the rubric set to the verdict's one. */
export const verdictScores = (v) => Object.fromEntries(CRIT.map(([k]) => [k, VERDICTS[v].mark]));

/** Your reading queue: what waits for a review and has none from you, and how many of the waiting ones you have read. */
export function queueOf(apps, S, me, F = null) {
  const all = rowsOf(apps, 'needs', S, me, F);
  const todo = all.filter((a) => !reviewedBy(a, me?.uid));
  return { todo, done: all.length - todo.length, all: all.length };
}

/** The page on a phone: the big number, the phone rows, Start reading in thumb reach. */
export function phoneHtml(vm) {
  need();
  const list = rowsOf(vm.apps, vm.tab, vm.S, vm.me, vm.F || NO_FILTER);
  const q = queueOf(vm.apps, vm.S, vm.me, vm.F || NO_FILTER);
  const left = q.todo.length;
  const PH_ROWS = 7; // the first seven, then Show all (APPLE-MOBILE-GUIDE section 8: content first, not a wall of rows)
  const cut = !vm.allRows && list.length > PH_ROWS;
  const rows = (cut ? list.slice(0, PH_ROWS) : list)
    .map((a) => {
      const line = [a.track || 'No track', a.city].filter(Boolean).join(', ');
      return `<li><button type="button" class="apx-r" data-read="${esc(a.id)}" data-ctx="row">${faceHtml({ uid: a.uid || a.id, photo: a.photo }, { size: 40 })}<span class="apx-rt"><b>${esc(a.name)}</b><span title="${esc(line)}">${esc(line)}</span></span><span class="apx-re">${esc(whenShort(a.at, vm.now, vm.zone))}</span></button></li>`;
    })
    .join('');
  const empty = '<p class="apx-pe">No applications here.</p>';
  const more = cut ? `<li><button type="button" class="apx-r apx-all" data-show-all>${esc(`Show all ${list.length}`)}</button></li>` : '';
  return `<div class="apx-ph"><div class="apx-hero"><b class="apx-big">${esc(left)}</b><p><b>left for you to read</b><span>${esc(`You have read ${q.done} of ${q.all}`)}</span></p></div>${list.length ? `<ul class="apx-ls">${rows}${more}</ul>` : empty}<div class="apx-go"><button type="button" class="p-button p-button-primary apx-start" data-read-start${left ? '' : ' disabled'}>${left ? 'Start reading' : 'Nothing left to read'}</button></div></div>`;
}

// Reading on a phone is "Your ladder": applications.ladder.js (the screens) and applications.ladder.client.js.

/** The toolbar's part of the page: the tabs, the one main button and the "more" button. */
export function barHtml({ tab, counts, hrefs, sel, me, closed }) {
  need();
  return `${tabsHtml({ cur: tab, counts, hrefs })}${actsHtml(sel, me, closed)}`;
}

// ---------- the confirm, the toast, the states ----------

/** The alert before Waitlist or Decline (admin v2 asks first for these: FINAL). */
export function alertHtml(a, to) {
  need();
  const words = {
    waitlist: [`Waitlist ${a.name}?`, 'They move to the waitlist. No email is sent with a move; letters go from Decisions.', 'Waitlist'],
    rejected: [`Decline ${a.name}?`, 'They move to Declined. No email is sent with a move; letters go from Decisions.', 'Decline'],
  }[to];
  if (!words) return '';
  return `<form method="dialog" class="ap-alert-in"><h2 id="ap-alert-h">${esc(words[0])}</h2><p>${esc(words[1])}</p><div class="ap-alert-b"><button type="button" class="p-button" data-alert="cancel">Cancel</button><button type="button" class="p-button p-button-primary" data-alert="ok" data-to="${esc(to)}">${esc(words[2])}</button></div></form>`;
}

/** The toast after a move or a press: the words and, when it can be undone, Undo. */
export function toastHtml(text, undo = false) {
  need();
  return `<span>${esc(text)}</span>${undo ? '<button type="button" class="p-toolbar-btn p-toolbar-text-btn" data-undo>Undo</button>' : ''}`;
}

export function renderLoading() {
  return '<div class="ap-state" aria-busy="true"><p>Loading the applications</p></div>';
}
export function renderGate(line) {
  need();
  return `<div class="ap-state" role="alert"><h1 id="ap-name" tabindex="-1">Applications</h1><p>${esc(line)}</p></div>`;
}
