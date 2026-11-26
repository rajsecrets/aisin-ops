// The new Admin (v3), Projects: the drawing and the rules. Built from mockups/m19-projects round 3 after one Apple loop
// (docs/build/PROJECTS-PLAN.md, 25 Nov 2026). Two places, never mixed:
//   AI Safety India    the team's own few dozen projects: Board (Proposed, Active, Done, Showcased) and Portfolio
//   Cohort and hackathon   thousands of submissions: one compact table, drawn a window at a time (projects.client.js)
// The reading queue (the signed-in reviewer's next reads, oldest first), people who could help (People who opted in
// only), gone quiet (no update in 30 days), promotion with four checks, and the submit flow (one question per screen).
// Pure: no DOM, no clock ("today" is always an argument). Every value goes through esc (useEscape).
//
// A project (both places; live: the `projects` collection, ADMIN-V3-BACKEND-PLAN.md 1.9):
//   { id, space: 'aisin' | 'cohort', title, summary, track: 'technical' | 'governance' | 'both', stage,
//     source?: { kind: 'cohort' | 'hackathon', name }, team: [{ uid, name, role }], mentor?: { uid, name },
//     needs: ['mentoring' | 'compute' | 'funding' | 'collaborators'], links: [{ label, url }], problem?, did? (Markdown),
//     submitted: 'YYYY-MM-DD', updated: 'YYYY-MM-DD', readers: [uid], reads: { [uid]: { verdict, note, at } },
//     visibility: 'team' | 'members' | 'public', promotedFrom?: { id, name }, promotedTo?: id, history: [{ at, text }] }
// A helper (from People, opted in): { uid, name, line, track, can: [need], optIn: true }
import { searchHtml } from '../ui/search.js';
import { faceHtml, stackHtml } from '../ui/face.js';
import { namesText } from '../ui/people.js';
import { fieldHtml } from '../ui/fields.js';
import { safeLink, toHtml } from '../ui/richtext.js';
import { viewsHtml } from '../ui/table.js';
import { iconSvg } from '../ui/icons.js';
import * as VD from './projects.verdict.js';

let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
}
const need = () => {
  if (!esc) throw new Error('admin-v3/projects.view.js: call useEscape(esc) first');
};

// ---------- words ----------
export const SPACES = Object.freeze([
  ['aisin', 'AI Safety India'],
  ['cohort', 'Cohort and hackathon'],
]);
export const AISIN_STAGES = Object.freeze([
  ['proposed', 'Proposed'],
  ['active', 'Active'],
  ['done', 'Done'],
  ['showcased', 'Showcased'],
]);
export const COHORT_STAGES = Object.freeze([
  ['submitted', 'Submitted'],
  ['reviewed', 'Reviewed'],
  ['accepted', 'Accepted for showcase'],
  ['promoted', 'Promoted'],
  ['declined', 'Not this time'],
]);
export const TRACKS = Object.freeze({ technical: 'Technical', governance: 'Governance', both: 'Both tracks' });
export const NEEDS = Object.freeze([
  ['mentoring', 'Mentoring'],
  ['compute', 'Compute'],
  ['funding', 'Funding'],
  ['collaborators', 'Collaborators'],
]);
export const VISIBILITY = Object.freeze([
  ['team', 'Team only'],
  ['members', 'Members'],
  ['public', 'Public showcase'],
]);
export const VIEWS = Object.freeze([
  ['all', 'All'],
  ['review', 'To review'],
  ['accepted', 'Accepted'],
  ['promoted', 'Promoted'],
]);
export const QUIET_DAYS = 30;
export const QUEUE_SHOWN = 5;
export const ROW_H = 36; // one row and one group heading, so the window is plain arithmetic
export const ROW_H_PHONE = 64; // on a phone (760 px and under) a row is a list row: the title over a quiet line; no head row
const WRITEUP = /^(paper|report|slides|write ?up|demo|draft|post)$/i;

const word = (list, k) => list.find((x) => x[0] === k)?.[1] || '';
export const stageWord = (p) => word(p?.space === 'aisin' ? AISIN_STAGES : COHORT_STAGES, p?.stage);
export const needWord = (k) => word(NEEDS, k);
const lower = (s) => String(s || '').toLowerCase();
const fmtN = (n) => Number(n || 0).toLocaleString('en-IN');

// ---------- dates ('YYYY-MM-DD', India days) ----------
const okIso = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
export const daysBetween = (a, b) => (okIso(a) && okIso(b) ? Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5) : null);
const DAY_FMT = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
/** "Mon 24 Nov" */
export const dayWords = (iso) => (okIso(iso) ? DAY_FMT.format(new Date(`${iso}T00:00:00Z`)).replace(',', '') : '');

// ---------- the rules ----------
/** No update in 30 days on a live project: Proposed or Active here; Accepted or Promoted for a submission. */
export function isQuiet(p, today) {
  const live = p?.space === 'aisin' ? p.stage === 'active' || p.stage === 'proposed' : p?.stage === 'accepted' || p?.stage === 'promoted';
  const d = daysBetween(p?.updated, today);
  return !!live && d != null && d > QUIET_DAYS;
}
export const quietDays = (p, today) => daysBetween(p?.updated, today);

const toRead = (p) => p?.space === 'cohort' && (p.stage === 'submitted' || p.stage === 'reviewed');

/** The signed-in reviewer's reading queue: assigned to them, not read by them yet, oldest submission first. */
export function readingQueue(list, me) {
  if (!me?.uid) return [];
  return (list || [])
    .filter((p) => toRead(p) && (p.readers || []).includes(me.uid) && !VD.hasRead(p, me))
    .sort((a, b) => String(a.submitted).localeCompare(String(b.submitted)) || String(a.id).localeCompare(String(b.id)));
}

/** People who could help: from People, only those who chose to be visible and open to help, not on the team, who can
 * give something the project needs, on its track. Two at most. */
export function helpersFor(p, people) {
  const team = new Set([...(p?.team || []).map((t) => t.uid), p?.mentor?.uid].filter(Boolean));
  const needs = new Set(p?.needs || []);
  if (!needs.size) return [];
  return (people || [])
    .filter((h) => h && h.optIn === true && h.uid && !team.has(h.uid))
    .filter((h) => (h.can || []).some((c) => needs.has(c)))
    .filter((h) => h.track === 'both' || p.track === 'both' || h.track === p.track)
    .slice(0, 2);
}

export const writeupOf = (p) => (p?.links || []).find((l) => WRITEUP.test(String(l.label || '')) && safeLink(l.url));
export const leadOf = (p) => (p?.team || []).find((t) => t.role === 'Lead' || t.role === 'Owner');

/** The four checks before a project is promoted. draft: { link, support: Set } from the sheet. */
export function promoteChecks(p, draft = {}) {
  const reads = VD.readersOf(p).map((u) => VD.verdictWord(p.reads[u].verdict));
  const link = draft.link || writeupOf(p)?.url || '';
  const support = [...(draft.support || [])];
  const lead = leadOf(p);
  return [
    { key: 'reads', label: 'Two strong reads', ok: VD.twoStrong(p), note: reads.length ? `Reads: ${reads.join(', ')}` : 'No reads yet', fix: reads.length < 2 ? 'Needs a second read first' : '' },
    { key: 'link', label: 'A write-up link', ok: !!safeLink(link), note: link || 'Slides, a report or a demo', fix: safeLink(link) ? '' : 'link' },
    { key: 'lead', label: 'A team lead', ok: !!lead, note: lead ? lead.name : 'Nobody is marked as lead', fix: lead ? '' : 'Ask the team who leads it' },
    { key: 'help', label: 'What we will help with', ok: support.length > 0, note: support.length ? support.map(needWord).join(', ') : 'Pick at least one below', fix: '' },
  ];
}
export const readyToPromote = (p, draft) => promoteChecks(p, draft).every((c) => c.ok);

/** The counts of the cohort and hackathon place, by stage, plus the quiet ones and the reader's queue. */
export function countsOf(list, me, today) {
  const n = Object.fromEntries(COHORT_STAGES.map(([k]) => [k, 0]));
  let quiet = 0;
  for (const p of list || []) {
    if (Object.hasOwn(n, p.stage)) n[p.stage] += 1;
    if (isQuiet(p, today)) quiet += 1;
  }
  return { ...n, quiet, mine: readingQueue(list, me).length, all: (list || []).length };
}

const VIEW_OK = { all: () => true, review: toRead, accepted: (p) => p.stage === 'accepted', promoted: (p) => p.stage === 'promoted' };

/** The filters of the cohort table. f: { view, q, track, kind, stage, quiet, split, mine, needs } */
export function filterCohort(list, f = {}, me = null, today = '') {
  const q = lower(f.q).trim();
  const mine = f.mine ? new Set(readingQueue(list, me).map((p) => p.id)) : null;
  return (list || []).filter(
    (p) =>
      (VIEW_OK[f.view] || VIEW_OK.all)(p) &&
      (!f.track || p.track === f.track) &&
      (!f.kind || p.source?.kind === f.kind) &&
      (!f.stage || p.stage === f.stage) &&
      (!f.quiet || isQuiet(p, today)) &&
      (!f.split || VD.isSplit(p)) &&
      (!f.needs || (p.needs || []).includes(f.needs)) &&
      (!mine || mine.has(p.id)) &&
      (!q || lower(p.title).includes(q) || lower(p.source?.name).includes(q) || (p.team || []).some((t) => lower(t.name).startsWith(q) || lower(t.name).includes(` ${q}`))),
  );
}
/** The counts on the view tabs, under the other filters. */
export const viewCounts = (list, f, me, today) => Object.fromEntries(VIEWS.map(([k]) => [k, filterCohort(list, { ...f, view: k }, me, today).length]));

export const COLUMNS = Object.freeze([
  { key: 'title', label: 'Project', icon: 'text' },
  { key: 'team', label: 'Team', icon: 'person' },
  { key: 'source', label: 'Cohort or hackathon', icon: 'text' },
  { key: 'track', label: 'Track', icon: 'status' },
  { key: 'stage', label: 'Stage', icon: 'status' },
  { key: 'reads', label: 'Reads', icon: 'number' },
  { key: 'submitted', label: 'Submitted', icon: 'date' },
]);
const STAGE_ORDER = Object.fromEntries(COHORT_STAGES.map(([k], i) => [k, i]));
const SORT_VAL = {
  title: (p) => lower(p.title),
  team: (p) => (p.team || []).length,
  source: (p) => lower(p.source?.name),
  track: (p) => p.track,
  stage: (p) => STAGE_ORDER[p.stage] ?? 9,
  reads: (p, me) => VD.verdictScore(p, me) ?? -1,
  submitted: (p) => p.submitted || '',
};
/** Sorted rows: by a column (asc or desc), else newest submission first. Stable. */
export function sortCohort(list, sort, me) {
  const f = sort && SORT_VAL[sort.key];
  const m = sort?.dir === 'desc' ? -1 : 1;
  return (list || [])
    .map((p, i) => ({ p, i }))
    .sort((a, b) => {
      if (!f) return String(b.p.submitted).localeCompare(String(a.p.submitted)) || a.i - b.i;
      const x = f(a.p, me);
      const y = f(b.p, me);
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
      return c ? c * m : a.i - b.i;
    })
    .map((x) => x.p);
}

/** The rows on screen order: the reader's next five first (when nothing narrows the list), then the groups by cohort or
 * hackathon (in the order given), a heading row each; a closed group keeps its heading. Each row is
 * { g: name, n, toRead, open } or { p, mine? }. */
export function flatRows(rows, { group = true, groups = [], closed = new Set(), queue = [], showQueue = false } = {}) {
  const out = [];
  if (showQueue && queue.length) {
    out.push({ g: 'For you', mine: true, n: queue.length });
    for (const p of queue.slice(0, QUEUE_SHOWN)) out.push({ p, mine: true });
  }
  if (!group) {
    for (const p of rows) out.push({ p });
    return out;
  }
  const by = new Map();
  for (const p of rows) {
    const k = p.source?.name || 'Other';
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(p);
  }
  const order = [...groups.filter((g) => by.has(g)), ...[...by.keys()].filter((g) => !groups.includes(g))];
  for (const g of order) {
    const list = by.get(g);
    const open = !closed.has(g);
    out.push({ g, n: list.length, toRead: list.filter(toRead).length, open });
    if (open) for (const p of list) out.push({ p, in: g }); // in: the group heading above it (its cells skip what it names)
  }
  return out;
}

/** The window of rows to draw for a scroll position: [from, to), with a few rows of margin each side. */
export function windowOf(scrollTop, height, total, { row = ROW_H, head = 32, margin = 8 } = {}) {
  const top = Math.max(0, scrollTop - head);
  const from = Math.max(0, Math.floor(top / row) - margin);
  const to = Math.min(total, Math.ceil((top + Math.max(0, height)) / row) + margin);
  return [from, Math.max(from, to)];
}

// ---------- small parts ----------
const X_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6 6 18"/></svg>';
/** A track pill in the website's course colours (AGENT-GUIDE rule 12): Technical wine, Governance teal. */
export function trackPill(track) {
  need();
  const t = Object.hasOwn(TRACKS, track) ? track : '';
  return t ? `<span class="pt-tag pj-trk pj-trk-${t}">${esc(TRACKS[t])}</span>` : '';
}
const person = (t) => ({ uid: t?.uid, name: t?.name });
const quietDot = (p, today) => (isQuiet(p, today) ? `<span class="pj-qd" role="img" aria-label="Gone quiet, no update for ${esc(quietDays(p, today))} days"></span>` : '');

/** The toolbar part: the place is the title, and a click on it switches place (as the track title on Decisions), so the
 * page has one tab row, its views (declutter review 25 Nov 2026). */
export function barHtml(space) {
  need();
  const n = word(SPACES, space) || SPACES[0][1];
  return `<button type="button" class="pj-space" data-act="space" aria-haspopup="menu" aria-label="${esc(`Projects: ${n}. Change`)}"><span>${esc(n)}</span>${iconSvg('down', { size: 14, cls: 'pj-space-c' })}</button>`;
}

// ---------- states ----------
export function renderLoading() {
  return '<div class="ax-inner pj-state" aria-busy="true"><h1 class="vh">Projects</h1><p class="ax-group ax-empty" role="status">Loading</p></div>';
}
export function renderMessage(text) {
  need();
  return `<div class="ax-inner pj-state"><h1 class="vh">Projects</h1><div class="ax-group ax-empty" role="alert"><p>${esc(text)}</p></div></div>`;
}
/** Live, and nothing stored yet: the plain words, no control that needs a store. */
export function renderEmptyLive() {
  return '<div class="ax-inner pj-state"><h1 class="vh">Projects</h1><div class="ax-group ax-empty"><p>No projects yet. When cohorts and hackathons send in their projects, they show here, with your next ones to read first.</p></div></div>';
}

// ---------- Cohort and hackathon: the counts line, the toolbar line, the table ----------
/** One quiet line, the number that matters: what is left for you to read (it filters). The stage counts are on the
 * view tabs and in Filter, so they are not said twice (declutter review 25 Nov 2026). */
export function countsLineHtml(c, f) {
  need();
  const mine = c.mine ? `<button type="button" class="pj-w pj-you${f.mine ? ' pj-on' : ''}" data-filter="mine" aria-pressed="${!!f.mine}">${esc(fmtN(c.mine))} left for you</button>` : 'Nothing left for you to read.';
  return `<p class="pj-line">${mine}</p>`;
}

const FILTER_WORDS = { track: (v) => TRACKS[v], kind: (v) => (v === 'hackathon' ? 'Hackathons' : 'Cohorts'), stage: (v) => word(COHORT_STAGES, v), needs: (v) => `Needs ${lower(needWord(v))}`, quiet: () => 'Gone quiet', split: () => 'Split reads', mine: () => 'For you' };
/** The chips of the filters that are on, each with its clear button. */
export function chipsHtml(f) {
  need();
  return Object.keys(FILTER_WORDS)
    .filter((k) => f[k])
    .map((k) => `<span class="pj-chip">${esc(FILTER_WORDS[k](f[k]))}<button type="button" data-clear="${esc(k)}" aria-label="Clear ${esc(FILTER_WORDS[k](f[k]))}">${X_ICON}</button></span>`)
    .join('');
}

/** The one toolbar line: views as tabs with counts, the filters that are on, search, Filter (which holds Group by too),
 * and Add a project as the one main button (UI issue U47). */
export function cohortBarHtml(f, counts, { canEdit = false } = {}) {
  need();
  const views = viewsHtml(VIEWS.map(([k, label]) => ({ key: k, label, count: fmtN(counts[k]) })), f.view || 'all');
  return `<div class="pj-bar">${views}<span class="pj-chips" id="pj-chips">${chipsHtml(f)}</span><span class="pj-tools">${searchHtml({ id: 'pj-q', value: f.q || '', placeholder: 'Search', label: 'Search projects, people, cohorts and hackathons', cls: 'pj-search' })}<button type="button" class="p-button pj-mb" data-menu="filter" aria-haspopup="menu">Filter</button>${canEdit ? '<button type="button" class="p-button p-button-primary pj-mb" data-act="add">Add a project</button>' : ''}</span></div>`;
}

/** The phone's views (mockups/m27-phone-declutter/projects.html): three segments, For you (the reader's queue), All
 * and Accepted. To review and Promoted are in the Filter sheet. Which one is on: '' when the sheet's choice is. */
export const PHONE_SEGS = Object.freeze([
  ['mine', 'For you'],
  ['all', 'All'],
  ['accepted', 'Accepted'],
]);
export function phoneSegOf(f) {
  const v = f?.view || 'all';
  if (f?.mine) return v === 'all' ? 'mine' : '';
  return v === 'all' || v === 'accepted' ? v : '';
}
/** The Filter sheet's rows on a phone: [section, [[key, label, on]]]; the same choices as the desktop's Filter and
 * Group menus, with To review and Promoted (the views the segments leave out). Keys as the desktop menu's. */
export function phoneFilterRows(f, group) {
  const is = (k, v) => f?.[k] === v;
  return [
    ['Group by', [['group:on', 'Cohort or hackathon', !!group], ['group:off', 'Nothing', !group]]],
    ['Show', [['view:review', 'To review', is('view', 'review')], ['view:promoted', 'Promoted', is('view', 'promoted')], ['quiet', 'Gone quiet', !!f?.quiet], ['split', 'Split reads', !!f?.split]]],
    ['Track', [['track:technical', 'Technical', is('track', 'technical')], ['track:governance', 'Governance', is('track', 'governance')]]],
    ['From', [['kind:cohort', 'Cohorts', is('kind', 'cohort')], ['kind:hackathon', 'Hackathons', is('kind', 'hackathon')]]],
    ['Stage', COHORT_STAGES.map(([k, n]) => [`stage:${k}`, n, is('stage', k)])],
    ['Needs', NEEDS.map(([k, n]) => [`needs:${k}`, n, is('needs', k)])],
  ];
}
const CHECK = '<svg class="pj-fck" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
export function phoneFilterHtml(f, group) {
  need();
  return phoneFilterRows(f, group)
    .map(([h, rows]) => `<h3 class="pj-fh">${esc(h)}</h3><div class="pj-fls">${rows.map(([k, l, on]) => `<button type="button" class="pj-fr" data-pf="${esc(k)}" aria-pressed="${on}"><span>${esc(l)}</span>${on ? CHECK : ''}</button>`).join('')}</div>`)
    .join('');
}
/** The phone's head of the cohort list (hidden above 760 px): the large title, one quiet line (the place, which switches,
 * and what is left for you), one segmented control and one Filter button; Add a project is a plus low on the trailing
 * side, in thumb reach. Search hides under the title until the list is pulled down (projects.client.js). */
export function phoneHeadHtml(f, c, { canEdit = false, space = 'cohort' } = {}) {
  need();
  const n = word(SPACES, space) || SPACES[0][1];
  const on = phoneSegOf(f);
  const segs = PHONE_SEGS.filter(([k]) => k !== 'mine' || c.mine || f.mine)
    .map(([k, l]) => `<button type="button" class="pj-pseg" data-pseg="${esc(k)}" aria-pressed="${on === k}">${esc(l)}${k === 'mine' && c.mine ? `<span>${esc(fmtN(c.mine))}</span>` : ''}</button>`)
    .join('');
  const count = Object.keys(FILTER_WORDS).filter((k) => k !== 'mine' && f[k]).length + (f.view === 'review' || f.view === 'promoted' ? 1 : 0);
  const left = c.mine ? `, ${esc(fmtN(c.mine))} left for you` : '';
  const plus = canEdit ? '<button type="button" class="pj-fab" data-act="add" aria-label="Add a project"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 5v14M5 12h14"/></svg></button>' : '';
  return `<div class="pj-ph"><h1 class="pj-plt">Projects</h1><p class="pj-psub"><button type="button" class="pj-psp" data-act="space" aria-haspopup="menu" aria-label="${esc(`${n}. Change`)}">${esc(n)}${iconSvg('down', { size: 14, cls: 'pj-space-c' })}</button>${left}</p><div class="pj-pctl"><div class="pj-psegs" role="group" aria-label="Show">${segs}</div><button type="button" class="pj-pf" data-pfilter aria-haspopup="dialog"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 7h16M7 12h10M10 17h4"/></svg>Filter${count ? `<span>${esc(count)}</span>` : ''}</button></div>${plus}</div>`;
}

/** The table frame: the head row and an empty body the client fills a window at a time. */
export function tableFrameHtml(sort, total) {
  need();
  const head = COLUMNS.map((c, i) => {
    const dir = sort?.key === c.key ? sort.dir : null;
    const aria = dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : 'none';
    const arr = dir ? `<svg class="pt-arr" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${dir === 'asc' ? 'm7 14 5-5 5 5' : 'm7 10 5 5 5-5'}"/></svg>` : '';
    return `<th scope="col" class="pj-c-${esc(c.key)}${i === 0 ? ' pt-frz' : ''}" aria-sort="${aria}"><button type="button" class="pt-th" data-sort="${esc(c.key)}"><span>${esc(c.label)}</span>${arr}</button></th>`;
  }).join('');
  const cols = COLUMNS.map((c) => `<col class="pj-w-${esc(c.key)}">`).join('');
  return `<div class="pt-tablewrap pj-tw" id="pj-tw"><table class="pt-table pt-d-compact pt-frozen pj-vt" aria-label="Cohort and hackathon projects" aria-rowcount="${esc(total + 1)}"><colgroup>${cols}</colgroup><thead><tr aria-rowindex="1">${head}</tr></thead><tbody id="pj-tb"></tbody></table></div>`;
}

function readsCell(p, ctx) {
  const n = VD.readersOf(p);
  if (n.length && VD.seesReads(p, ctx.me)) return `<span class="pj-rd">${esc(n.map((u) => VD.verdictWord(p.reads[u].verdict)).join(', '))}</span>${VD.isSplit(p) ? ' <span class="pj-split">split</span>' : ''}`;
  if (n.length) return `<span class="pj-q">${esc(n.length === 1 ? '1 read' : `${n.length} reads`)}</span>`;
  const who = (p.readers || []).map((u) => (u === ctx.me?.uid ? 'You' : ctx.names?.get(u) || '')).filter(Boolean);
  return `<span class="pj-q">${esc(who.length ? `${namesText(who)} to read` : 'No reads yet')}</span>`;
}

/** One table row, or one group heading. i: the row's place in the whole list (for aria-rowindex). */
export function rowHtml(r, i, ctx) {
  need();
  if (r.g != null) {
    const label = r.mine ? `<span class="pt-grp-l">${esc(r.g)}</span><span class="pt-grp-n">${esc(fmtN(r.n))} left, oldest first</span>` : `<button type="button" class="pj-gb" data-grp="${esc(r.g)}" aria-expanded="${r.open !== false}">${iconSvg(r.open === false ? 'down' : 'up', { size: 14, cls: 'pj-gc' })}<span class="pt-grp-l">${esc(r.g)}</span><span class="pt-grp-n">${esc(fmtN(r.n))}</span>${r.toRead ? `<span class="pt-grp-note">${esc(fmtN(r.toRead))} to read</span>` : ''}</button>`;
    return `<tr class="pt-grp${r.mine ? ' pj-gm' : ''}" data-ctx="grp" data-g="${esc(r.mine ? '' : r.g)}" aria-rowindex="${i + 2}"><th scope="colgroup" colspan="${COLUMNS.length}">${label}</th></tr>`;
  }
  const p = r.p;
  const on = ctx.open === p.id;
  const sel = ctx.sel?.has(p.id);
  return `<tr class="pt-row${on ? ' pt-on' : ''}${sel ? ' pj-sel' : ''}" data-row="${esc(p.id)}" data-ctx="row" tabindex="-1" aria-rowindex="${i + 2}" aria-selected="${on || !!sel}"><th scope="row" class="pt-frz pj-c-title">${quietDot(p, ctx.today)}<span class="pj-tt" title="${esc(p.title)}">${esc(p.title)}</span></th><td>${stackHtml((p.team || []).map(person), { size: 20 })}</td>${r.in ? '<td class="pj-src"></td>' : `<td class="pj-src" title="${esc(p.source?.name || '')}">${esc(p.source?.name || '')}</td>`}<td>${r.in && TRACKS[p.track] && r.in.includes(TRACKS[p.track]) ? '' : trackPill(p.track)}</td><td class="pj-stg" title="${esc(stageWord(p))}">${esc(stageWord(p))}</td><td>${readsCell(p, ctx)}</td><td class="pj-date">${esc(dayWords(p.submitted))}</td></tr>`;
}

/** The body for rows [from, to): a spacer above and below keeps the scroll height of every row. */
export function windowHtml(rows, from, to, ctx) {
  need();
  let h = `<tr class="pj-pad" aria-hidden="true" data-pad="top"><td colspan="${COLUMNS.length}"></td></tr>`;
  for (let i = from; i < to; i += 1) h += rowHtml(rows[i], i, ctx);
  h += `<tr class="pj-pad" aria-hidden="true" data-pad="bottom"><td colspan="${COLUMNS.length}"></td></tr>`;
  if (!rows.length) h = `<tr class="pt-empty"><td colspan="${COLUMNS.length}">Nothing matches. Clear a filter to see more.</td></tr>`;
  return h;
}

// ---------- AI Safety India: the line, the toolbar, Board and Portfolio ----------
export function aisinLineHtml(list, today, f) {
  need();
  const active = list.filter((p) => p.stage === 'active').length;
  const promoted = list.filter((p) => p.promotedFrom).length;
  const quiet = list.filter((p) => isQuiet(p, today)).length;
  return `<p class="pj-line">${esc(fmtN(list.length))} projects, ${esc(fmtN(active))} active${promoted ? `, ${esc(fmtN(promoted))} promoted from cohorts and hackathons` : ''}${quiet ? `, <button type="button" class="pj-w${f.quiet ? ' pj-on' : ''}" data-filter="quiet" aria-pressed="${!!f.quiet}">${esc(fmtN(quiet))} gone quiet</button>` : ''}.</p>`;
}
export function aisinBarHtml(layout, f, { canEdit = false } = {}) {
  need();
  const seg = `<div class="pt-views" role="tablist" aria-label="Layout">${[['board', 'Board'], ['portfolio', 'Portfolio']].map(([k, n]) => `<button type="button" role="tab" class="pt-view" data-layout="${k}" aria-selected="${k === layout}">${n}</button>`).join('')}</div>`;
  return `<div class="pj-bar">${seg}<span class="pj-chips" id="pj-chips">${chipsHtml({ track: f.track, quiet: f.quiet })}</span><span class="pj-tools"><button type="button" class="p-button pj-mb" data-menu="afilter" aria-haspopup="menu">Filter</button>${canEdit ? `<button type="button" class="p-button p-button-primary pj-new" data-act="new">New project</button>` : ''}</span></div>`;
}
export const aisinFilter = (list, f, today) => (list || []).filter((p) => (!f.track || p.track === f.track || p.track === 'both') && (!f.quiet || isQuiet(p, today)));

const cardFoot = (p, today) => {
  if (isQuiet(p, today)) return `<span class="pj-cq"><span class="pj-qd" aria-hidden="true"></span>Quiet for ${esc(quietDays(p, today))} days</span>`;
  if (p.needs?.length) return `<span class="pj-cn">Needs ${esc(lower(p.needs.map(needWord).join(', ')))}</span>`;
  return '';
};
export function cardHtml(p, today, { drag = false } = {}) {
  need();
  return `<article class="pj-card" data-open="${esc(p.id)}" data-ctx="card" tabindex="0" aria-label="${esc(p.title)}"${drag ? ' draggable="true"' : ''}><div class="pj-ct">${trackPill(p.track)}</div><h3>${esc(p.title)}</h3>${p.promotedFrom ? `<p class="pj-from">Promoted from ${esc(p.promotedFrom.name)}</p>` : ''}<p class="pj-sum">${esc(p.summary || '')}</p><div class="pj-cf">${stackHtml((p.team || []).map(person), { size: 22 })}${cardFoot(p, today)}</div></article>`;
}
export function boardHtml(list, today, { canEdit = false } = {}) {
  need();
  return `<div class="pj-board">${AISIN_STAGES.map(([k, n]) => {
    const l = list.filter((p) => p.stage === k);
    return `<section class="pj-col" data-stage-col="${esc(k)}" aria-label="${esc(n)}"><h2>${esc(n)}<span>${esc(l.length)}</span></h2><div class="pj-drop">${l.map((p) => cardHtml(p, today, { drag: canEdit })).join('') || '<p class="pj-none">Nothing here</p>'}</div></section>`;
  }).join('')}</div>`;
}
/** The cover is drawn from the track's colour and the title: no stock pictures. */
export function coverHtml(p) {
  need();
  const n = [...String(p.title || '')].reduce((a, c) => a + c.charCodeAt(0), 0) % 6;
  const t = Object.hasOwn(TRACKS, p.track) ? p.track : 'both';
  return `<div class="pj-cover pj-cv-${t} pj-r${n}" aria-hidden="true"><i></i><span>${esc(t === 'both' ? 'Technical and Governance' : TRACKS[t])}</span></div>`;
}
export function portfolioHtml(list, today) {
  need();
  if (!list.length) return '<p class="ax-group ax-empty">Nothing here</p>';
  return `<div class="pj-grid">${list.map((p) => `<article class="pj-pcard" data-open="${esc(p.id)}" data-ctx="card" tabindex="0" aria-label="${esc(p.title)}">${coverHtml(p)}<div class="pj-pb"><p class="pj-ps">${esc(stageWord(p))}</p><h3>${esc(p.title)}</h3>${p.promotedFrom ? `<p class="pj-from">Promoted from ${esc(p.promotedFrom.name)}</p>` : ''}<p class="pj-sum">${esc(p.summary || '')}</p><div class="pj-cf">${stackHtml((p.team || []).map(person), { size: 22 })}${cardFoot(p, today)}</div></div></article>`).join('')}</div>`;
}

// ---------- the side panel ----------
function helpBlock(p, ctx) {
  if (!p.needs?.length) return '';
  const list = helpersFor(p, ctx.people);
  const rows = list
    .map((h) => {
      const done = ctx.introduced?.has(`${p.id}:${h.uid}`);
      const act = done ? '<span class="pj-meta">Maithili introduced them</span>' : ctx.canEdit ? `<button type="button" class="p-button pj-sm" data-intro="${esc(h.uid)}">Introduce</button>` : '';
      return `<li data-person="${esc(h.uid)}" data-ctx="person">${faceHtml(h, { size: 28 })}<span><b>${esc(h.name)}</b><small>${esc(h.line || '')}</small></span>${act}</li>`;
    })
    .join('');
  return `<h4>Needs ${esc(lower(p.needs.map(needWord).join(', ')))}</h4>${rows ? `<ul class="pj-help">${rows}</ul>` : '<p class="pj-meta">Nobody in People is open to this yet.</p>'}`;
}
function quietLine(p, ctx) {
  if (!isQuiet(p, ctx.today)) return '';
  const done = ctx.nudged?.has(p.id);
  return `<p class="pj-ql"><span class="pj-qd" aria-hidden="true"></span><span>No update for ${esc(quietDays(p, ctx.today))} days.</span>${done ? '<span class="pj-meta">Maithili checked in today</span>' : ctx.canEdit ? `<button type="button" class="pj-w" data-nudge="${esc(p.id)}">Ask Maithili to check in</button>` : ''}</p>`;
}
const teamList = (p) =>
  `<ul class="pj-team">${(p.team || []).map((t) => `<li data-person="${esc(t.uid)}" data-ctx="person">${faceHtml(t, { size: 28 })}<span>${esc(t.name)}${t.role ? `<small>${esc(t.role)}</small>` : ''}</span></li>`).join('')}${p.mentor ? `<li data-person="${esc(p.mentor.uid)}" data-ctx="person">${faceHtml(p.mentor, { size: 28 })}<span>${esc(p.mentor.name)}<small>Mentor</small></span></li>` : ''}</ul>`;
const linksList = (p) => {
  const ok = (p.links || []).filter((l) => safeLink(l.url));
  return ok.length ? `<h4>Links</h4><p class="pj-links">${ok.map((l) => `<a href="${esc(safeLink(l.url))}" target="_blank" rel="noopener noreferrer" data-ctx="link">${esc(l.label || 'Link')}</a>`).join('')}</p>` : '';
};
const md = (label, text) => (String(text || '').trim() ? `<h4>${esc(label)}</h4><div class="pj-md">${toHtml(text)}</div>` : '');

function verdictBlock(p, ctx) {
  const mine = p.reads?.[ctx.me?.uid];
  const others = VD.readersOf(p).filter((u) => u !== ctx.me?.uid);
  const sees = VD.seesReads(p, ctx.me);
  const otherHtml = others.length
    ? sees
      ? `<ul class="pj-reads">${others.map((u) => `<li>${faceHtml({ uid: u, name: ctx.names?.get(u) || '' }, { size: 20 })}<span>${esc(ctx.names?.get(u) || 'A reader')}</span><b>${esc(VD.verdictWord(p.reads[u].verdict))}</b>${p.reads[u].note ? `<small>${esc(p.reads[u].note)}</small>` : ''}</li>`).join('')}</ul>${VD.isSplit(p) ? '<p class="pj-meta">Split: a third read decides.</p>' : ''}`
      : `<p class="pj-meta">${esc(others.length === 1 ? '1 other read' : `${others.length} other reads`)}, hidden until you give yours.</p>`
    : '<p class="pj-meta">No other reads yet.</p>';
  if (mine && VD.verdictRank(mine.verdict) >= 0) return `<h4>Reads</h4><p class="pj-mine">Your read: <b>${esc(VD.verdictWord(mine.verdict))}</b></p>${otherHtml}`;
  const canRead = toRead(p) && ctx.canRead;
  if (!canRead) return `<h4>Reads</h4>${otherHtml}`;
  return `<h4>Your read</h4><div class="pj-verdict" role="radiogroup" aria-label="Your read">${VD.VERDICTS.map(([k, n], i) => `<button type="button" role="radio" aria-checked="false" data-verdict="${esc(k)}">${esc(n)}<kbd>${i + 1}</kbd></button>`).join('')}</div><input class="pt-finput pj-note" id="pj-note" type="text" maxlength="200" placeholder="One line for the next reader (optional)" aria-label="A note for the next reader" autocomplete="off">${otherHtml}`;
}
function cohortFoot(p, ctx) {
  if (!ctx.canDecide) return '';
  if (p.stage === 'reviewed' && VD.readersOf(p).length >= 2) return `<div class="pj-pf"><button type="button" class="p-button p-button-primary" data-act="accept">Accept for showcase</button></div>`;
  if (p.stage === 'accepted') return `<div class="pj-pf"><button type="button" class="p-button p-button-primary" data-act="promote">Promote to AI Safety India project</button></div>`;
  if (p.stage === 'promoted' && p.promotedTo) return `<div class="pj-pf"><span class="pj-meta">Now an AI Safety India project</span><button type="button" class="p-button" data-act="goto" data-id="${esc(p.promotedTo)}">Open it</button></div>`;
  return '';
}

/** The side panel of a project, either place. ctx: { me, today, people, names, canEdit, canRead, canDecide, nudged, introduced } */
export function panelHtml(p, ctx) {
  need();
  if (!p) return '<p class="pj-meta">This project is no longer here.</p>';
  if (p.space === 'aisin') {
    const meta = [p.promotedFrom ? `Promoted from ${p.promotedFrom.name}` : 'AI Safety India project', `visible to ${lower(word(VISIBILITY, p.visibility) || 'members')}`].join(', ');
    return `${coverHtml(p)}<div class="pj-pk"><div class="pj-ct"><span class="pj-ps">${esc(stageWord(p))}</span>${trackPill(p.track)}</div><h2 id="pj-pk-t">${esc(p.title)}</h2><p class="pj-lead">${esc(p.summary || '')}</p><p class="pj-meta">${esc(meta)}</p>${quietLine(p, ctx)}<h4>Team</h4>${teamList(p)}${helpBlock(p, ctx)}${linksList(p)}${(p.history || []).length ? `<h4>History</h4><ol class="pj-hist">${p.history.map((h) => `<li><span>${esc(dayWords(h.at))}</span>${esc(h.text)}</li>`).join('')}</ol>` : ''}</div>`;
  }
  const mineToRead = (p.readers || []).includes(ctx.me?.uid) && !VD.hasRead(p, ctx.me) && toRead(p);
  const meta = `From ${p.source?.name || 'a cohort'}${p.submitted ? `, sent in ${dayWords(p.submitted)}` : ''}${mineToRead ? ', yours to read' : ''}`;
  return `<div class="pj-pk"><div class="pj-ct"><span class="pj-ps">${esc(stageWord(p))}</span>${trackPill(p.track)}</div><h2 id="pj-pk-t">${esc(p.title)}</h2>${p.summary ? `<p class="pj-lead">${esc(p.summary)}</p>` : ''}<p class="pj-meta">${esc(meta)}</p>${quietLine(p, ctx)}<h4>Team</h4>${teamList(p)}${md('The problem', p.problem)}${md('What they did', p.did)}${linksList(p)}${helpBlock(p, ctx)}${verdictBlock(p, ctx)}</div>${cohortFoot(p, ctx)}`;
}

// ---------- Promote: four plain checks; Promote turns on only when all four are met ----------
export function promoteSheetHtml(p, draft, ctx) {
  need();
  const checks = promoteChecks(p, draft);
  const ok = checks.filter((c) => c.ok).length;
  const tick = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m6.5 12.5 3.5 3.5 7.5-8"/></svg>';
  const li = (c) => {
    const fix = !c.ok && c.fix === 'link' ? `<span class="pj-addl">${fieldHtml({ id: 'pj-wl', label: 'Write-up link', kind: 'url', value: draft.linkRaw || '' })}<button type="button" class="p-button" data-addlink>Add</button></span>` : !c.ok && c.fix ? `<small class="pj-fix">${esc(c.fix)}</small>` : '';
    return `<li class="${c.ok ? 'pj-ok' : ''}"><i aria-hidden="true">${c.ok ? tick : ''}</i><span><b>${esc(c.label)}</b><small>${esc(c.note)}</small>${fix}</span><span class="vh">${c.ok ? 'done' : 'not yet'}</span></li>`;
  };
  const owner = draft.owner || null;
  const help = [...(draft.support || [])][0];
  return `<h2 id="pj-sheet-t">Promote to an AI Safety India project</h2><p class="pj-lead">${esc(p.title)}</p><p class="pj-meta">It keeps its team, links and history, and gets an owner from our team and our support.</p>
<ul class="pj-ready" aria-label="Ready to promote">${checks.map(li).join('')}</ul>
<div class="pj-r2"><span>Owner</span><button type="button" class="pt-pill" data-owner aria-haspopup="dialog">${owner ? `${faceHtml(owner, { size: 20 })}<span>${esc(owner.name)}</span>` : '<span>Choose an owner</span>'}</button></div>
<div class="pj-r2"><span>We will help with</span><div class="pj-chips2">${NEEDS.map(([k, n]) => `<button type="button" class="pj-tog" data-sup="${esc(k)}" aria-pressed="${!!draft.support?.has(k)}">${esc(n)}</button>`).join('')}</div></div>
<div class="pj-r2"><span>Visible to</span><div class="pt-views pj-vis" role="radiogroup" aria-label="Visible to">${VISIBILITY.map(([k, n]) => `<button type="button" role="radio" class="pt-view" data-vis="${esc(k)}" aria-checked="${k === (draft.vis || 'members')}" aria-selected="${k === (draft.vis || 'members')}">${esc(n)}</button>`).join('')}</div></div>
<div class="pj-msg">${faceHtml(ctx.maithili, { size: 28 })}<p><b>Maithili will write to the team</b>Your project is now an AI Safety India project. ${esc(owner ? owner.name.split(' ')[0] : 'Your owner')} is your contact${help ? `, and we will help with ${esc(lower(needWord(help)))}` : ''}.</p></div>
<div class="pj-sf"><span class="pj-meta">${ok} of 4 ready</span><button type="button" class="p-button" data-close>Cancel</button><button type="button" class="p-button p-button-primary" data-promote${ok < 4 || !owner ? ' disabled aria-disabled="true"' : ''}>Promote</button></div>`;
}

// ---------- Submit a project: one question per screen (the Setup assistant style) ----------
/** The questions. space: 'cohort' asks where it came from; sources: [name, kind] for that select. */
export function submitSteps(space, sources = []) {
  const first = [
    { id: 'title', label: 'Project name' },
    { id: 'summary', label: 'One line about it', help: 'Someone new should get it in one read' },
  ];
  if (space === 'cohort') first.push({ id: 'source', label: 'Cohort or hackathon', kind: 'select', options: sources.map(([n]) => [n, n]) });
  first.push({ id: 'track', label: 'Track', kind: 'radio', options: Object.entries(TRACKS) });
  return [
    { t: 'What is your project called?', f: first },
    { t: 'What problem does it work on?', f: [{ id: 'problem', label: 'The problem', kind: 'longtext', maxWords: 150, help: 'Type - for a list' }] },
    { t: 'What did you do, and what came out?', f: [{ id: 'did', label: 'What you did and the outcome', kind: 'longtext', maxWords: 200 }] },
    {
      t: 'Where can people see it?',
      f: [
        { id: 'repo', label: 'Repo or code', kind: 'url', optional: true },
        { id: 'writeup', label: 'Write-up, slides or demo', kind: 'url', optional: true },
      ],
    },
  ];
}
export const SUBMIT_TOTAL = 6; // the four question screens, team and help, check your answers

export function submitHtml(step, data, ctx) {
  need();
  const steps = submitSteps(ctx.space, ctx.sources);
  const kick = ctx.space === 'aisin' ? 'AI Safety India project' : 'Cohort or hackathon project';
  const bar = `<div class="pj-prog" role="img" aria-label="Step ${Math.min(step + 1, SUBMIT_TOTAL)} of ${SUBMIT_TOTAL}">${Array.from({ length: SUBMIT_TOTAL }, (_, k) => `<i class="${k <= step ? 'pj-on' : ''}"></i>`).join('')}</div>`;
  const back = `<button type="button" class="p-button" data-sback>${step ? 'Back' : 'Cancel'}</button>`;
  if (step < steps.length) {
    const s = steps[step];
    return `${bar}<form class="pj-form" novalidate><p class="pj-kick">${esc(kick)}. Step ${step + 1} of ${SUBMIT_TOTAL}</p><h1 id="pj-st" tabindex="-1">${esc(s.t)}</h1><div class="pj-fields">${s.f.map((d) => fieldHtml({ ...d, id: `pj-f-${d.id}`, name: d.id, value: data[d.id] || '' })).join('')}</div><div class="pj-fb">${back}<button type="submit" class="p-button p-button-primary">Continue</button></div></form>`;
  }
  if (step === steps.length) {
    const team = data.team || [];
    return `${bar}<div class="pj-form"><p class="pj-kick">${esc(kick)}. Step ${step + 1} of ${SUBMIT_TOTAL}</p><h1 id="pj-st" tabindex="-1">Who worked on it, and what would help?</h1><div class="pt-field"><p class="pt-flabel" id="pj-team-l">Team</p><button type="button" class="pt-pill" data-team aria-haspopup="dialog" aria-labelledby="pj-team-l">${stackHtml(team, { size: 20 })}<span>${esc(namesText(team.map((t) => String(t.name || '').split(' ')[0])))}</span></button><p class="pt-ferr" id="pj-team-err" ${team.length ? 'hidden' : 'hidden'}></p></div><div class="pt-field"><p class="pt-flabel">What would help next <span class="pt-fopt">(optional)</span></p><div class="pj-chips2">${NEEDS.map(([k, n]) => `<button type="button" class="pj-tog" data-need="${esc(k)}" aria-pressed="${(data.needs || []).includes(k)}">${esc(n)}</button>`).join('')}</div></div><div class="pj-fb">${back}<button type="button" class="p-button p-button-primary" data-snext>Continue</button></div></div>`;
  }
  if (step === steps.length + 1) {
    const rows = [
      ['Project name', esc(data.title), 0],
      ['One line', esc(data.summary), 0],
      ...(ctx.space === 'cohort' ? [['Cohort or hackathon', esc(data.source), 0]] : []),
      ['Track', esc(TRACKS[data.track] || ''), 0],
      ['The problem', toHtml(data.problem || ''), 1],
      ['What you did', toHtml(data.did || ''), 2],
      ['Links', esc([data.repo, data.writeup].filter(Boolean).join(', ') || 'None'), 3],
      ['Team', esc(namesText((data.team || []).map((t) => t.name))), 4],
      ['What would help', esc((data.needs || []).map(needWord).join(', ') || 'Nothing for now'), 4],
    ];
    return `${bar}<div class="pj-form"><p class="pj-kick">Step ${step + 1} of ${SUBMIT_TOTAL}</p><h1 id="pj-st" tabindex="-1">Check your answers</h1><dl class="pj-check">${rows.map(([k, v, s]) => `<div><dt>${esc(k)}</dt><dd>${v}</dd><button type="button" class="pj-w" data-goto="${s}" aria-label="Change ${esc(lower(k))}">Change</button></div>`).join('')}</dl><div class="pj-fb">${back}<button type="button" class="p-button p-button-primary" data-ssend>${ctx.space === 'aisin' ? 'Add project' : 'Submit project'}</button></div></div>`;
  }
  const line = ctx.space === 'aisin' ? 'It is on the board under Proposed. Move it along as it grows.' : 'Two people from the team will read it. If it is accepted, it goes on the members showcase, and we may ask to support it as an AI Safety India project.';
  return `<div class="pj-form pj-done"><h1 id="pj-st" tabindex="-1">Thank you, we have the project</h1><p>${esc(line)}</p>${ctx.space === 'aisin' ? '' : `<div class="pj-msg">${faceHtml(ctx.maithili, { size: 28 })}<p><b>Maithili will get back to the team</b>They get an email with the readers' notes.</p></div>`}<div class="pj-fb"><button type="button" class="p-button" data-sagain>Add another</button><button type="button" class="p-button p-button-primary" data-sdone>Back to projects</button></div></div>`;
}

/** The new project from the answers (the store gives it an id and the dates). */
export function projectFrom(data, space, me) {
  const links = [data.repo && { label: 'Repo', url: data.repo }, data.writeup && { label: 'Write up', url: data.writeup }].filter((l) => l && safeLink(l.url));
  const team = (data.team || []).map((t, i) => ({ uid: t.uid, name: t.name, role: i ? 'Member' : 'Lead' }));
  const base = { space, title: String(data.title || '').trim(), summary: String(data.summary || '').trim(), track: Object.hasOwn(TRACKS, data.track) ? data.track : 'both', team, needs: (data.needs || []).filter((k) => NEEDS.some((n) => n[0] === k)), links, problem: data.problem || '', did: data.did || '', readers: [], reads: {}, visibility: 'members', history: [] };
  if (space === 'aisin') return { ...base, stage: 'proposed', mentor: me?.uid ? { uid: me.uid, name: me.name } : null };
  return { ...base, stage: 'submitted', source: { kind: /hackathon|sprint/i.test(String(data.source || '')) ? 'hackathon' : 'cohort', name: String(data.source || '') } };
}
