// The new Admin (v3), Impact: the page's view (docs/build/ADMIN-V3-IMPACT-PLAN.md), drawn from the approved mockup
// (mockups/impact/impact.src.html). The question the page answers: "What did our work add up to, in numbers a funder
// would ask for?"
// Pure string building: no DOM, no clock, no network. Every value that came from data goes through esc()
// (src/static/esc.js, passed in with useEscape). A number that is not stored yet is null and is drawn quietly,
// never as a zero.
//
// The source (impact.mock.js for ?mock=1, impact.client.js for the live one) answers three calls:
//   cohorts()     [{ id, name, year, running, week?, weeks?, applied, accepted, started, finished }]  numbers or null
//   hackathons()  [{ id, name, place, year, cohort, held, came?, teams?, projects? }]
//   alumni()      { [cohortId]: { m6: Wave|null, m12: Wave|null } }   Wave = { asked, answered, split: [n, n, n] }
// plus optional meta { steps, parts, fold } (the step names, the three answers, rows before the fold).
import { csvText } from '../admin-v2/inbox.kit.js';

export { csvText };

let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
}
const need = () => {
  if (!esc) throw new Error('admin-v3/impact.view.js: call useEscape(esc) first');
};

// ---------- the defaults (the source may send its own in meta) ----------

export const STEPS = Object.freeze([
  Object.freeze({ k: 'applied', name: 'Applied' }),
  Object.freeze({ k: 'accepted', name: 'Accepted' }),
  Object.freeze({ k: 'started', name: 'Started' }),
  Object.freeze({ k: 'finished', name: 'Finished', note: 'Got a certificate' }),
]);
export const PARTS = Object.freeze(['Working or studying in AI safety', 'Still learning', 'Not active']);
export const FOLD = 6;
const NY = 'not yet';
const NA = 'n/a';

const arr = (a) => (Array.isArray(a) ? a : []);
const whole = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const str = (v) => (v == null ? '' : String(v));
const sum = (a) => a.reduce((t, v) => t + v, 0);
const num = (v) => Number(v).toLocaleString('en-IN');
const plural = (k, one, many) => `${k} ${k === 1 ? one : many}`;

// ---------- the model: what the page reads, cleaned ----------

function waveOf(w, size) {
  if (!w || typeof w !== 'object') return null;
  const split = arr(w.split).slice(0, size).map(whole);
  if (split.length !== size || split.some((v) => v === null)) return null;
  const asked = whole(w.asked);
  const answered = whole(w.answered);
  if (asked === null || answered === null) return null;
  return { asked, answered, split };
}

/** raw: { cohorts, hackathons, alumni, meta } as the source answered. Returns the model the rest of this file reads. */
export function modelOf(raw = {}) {
  const meta = raw.meta || {};
  const steps = arr(meta.steps).length
    ? arr(meta.steps).map((s) => ({ k: str(s.k), name: str(s.name), note: s.note ? str(s.note) : '' }))
    : STEPS.map((s) => ({ k: s.k, name: s.name, note: s.note || '' }));
  const parts = arr(meta.parts).length ? arr(meta.parts).map(str) : [...PARTS];
  const fold = Number.isInteger(meta.fold) && meta.fold > 0 ? meta.fold : FOLD;
  const alumni = raw.alumni && typeof raw.alumni === 'object' ? raw.alumni : {};
  const cohorts = arr(raw.cohorts).map((c) => {
    const a = alumni[c.id];
    const m6 = waveOf(a?.m6, parts.length);
    const m12 = waveOf(a?.m12, parts.length);
    const out = {
      id: str(c.id),
      name: str(c.name),
      year: Number.isInteger(c.year) ? c.year : null,
      running: !!c.running,
      week: whole(c.week),
      weeks: whole(c.weeks),
      alumni: m6 || m12 ? { m6, m12 } : null,
      failed: arr(c.failed).map(str),
    };
    for (const s of steps) out[s.k] = whole(c[s.k]);
    return out;
  });
  const hackathons = arr(raw.hackathons).map((h) => ({
    id: str(h.id),
    name: str(h.name),
    place: str(h.place),
    year: Number.isInteger(h.year) ? h.year : null,
    cohort: h.cohort == null ? null : str(h.cohort),
    held: !!h.held,
    came: whole(h.came),
    teams: whole(h.teams),
    projects: whole(h.projects),
  }));
  return { cohorts, hackathons, steps, parts, fold };
}

/** The periods: All time, each year (only when there is more than one), each cohort. */
export function periodsOf(model) {
  const years = [...new Set(model.cohorts.map((c) => c.year).filter((y) => y !== null))].sort((a, b) => a - b);
  const all = { id: 'all', name: 'All time', cs: model.cohorts, hs: model.hackathons };
  const ys = (years.length > 1 ? years : []).map((y) => ({ id: `y${y}`, name: String(y), cs: model.cohorts.filter((c) => c.year === y), hs: model.hackathons.filter((h) => h.year === y) }));
  const cs = model.cohorts.map((c) => ({ id: `c:${c.id}`, name: c.name, cs: [c], hs: model.hackathons.filter((h) => h.cohort === c.id) }));
  return [all, ...ys, ...cs];
}

/** did the read of this step fail or get refused for this cohort? */
const gap = (c, k) => Array.isArray(c.failed) && c.failed.includes(k);

/** The funnel counts only the cohorts that reached the last step, so every bar speaks of the same people. */
export function counted(cs) {
  const done = cs.filter((c) => c.finished != null || gap(c, 'finished'));
  return done.length ? done : cs;
}

// ---------- the view model ----------

export function impactVm(model, { period = 'all', showAll = false, mock = false } = {}) {
  const periods = periodsOf(model);
  const p = periods.find((x) => x.id === period) || periods[0];
  const cs = counted(p.cs);
  const out = p.cs.filter((c) => !cs.includes(c));
  const running = p.cs.find((c) => c.running);

  const sub = p.cs.length === 1
    ? running ? (running.week && running.weeks ? `Week ${running.week} of ${running.weeks}, running` : 'Running') : 'Finished'
    : `${plural(p.cs.length, 'cohort', 'cohorts')}, ${plural(p.hs.length, 'hackathon', 'hackathons')}`;
  const funLabel = out.length ? `People. ${out.map((c) => c.name + (c.running ? ' is running' : '')).join(', ')}, not counted yet` : 'People';

  const vals = model.steps.map((s) => {
    const known = cs.filter((c) => c[s.k] != null);
    // one refused or failed read makes the whole step unknown, never a smaller total
    const broken = cs.some((c) => gap(c, s.k));
    return { s, has: !broken && known.length > 0, broken, value: sum(known.map((c) => c[s.k])) };
  });
  const top = vals[0] && vals[0].value ? vals[0].value : 1;
  let last = -1;
  vals.forEach((v, i) => {
    if (v.has) last = i;
  });
  const waiting = cs.find((c) => c.running);
  const steps = vals.map((v, i) => ({
    k: v.s.k,
    name: v.s.name,
    note: v.s.note || '',
    has: v.has,
    last: i === last,
    value: v.has ? v.value : null,
    text: v.has ? num(v.value) : !v.broken && waiting && waiting.weeks ? `After week ${waiting.weeks}` : 'Not known yet',
    pct: v.has ? Math.max((v.value / top) * 100, 1.2) : 0,
    aria: v.has ? `${v.s.name} ${num(v.value)}` : `${v.s.name} not known yet`,
  }));

  const wave = (key, title) => {
    const got = cs.filter((c) => c.alumni && c.alumni[key]).map((c) => c.alumni[key]);
    if (!got.length) return null;
    const split = model.parts.map((_, i) => sum(got.map((g) => g.split[i])));
    return { kind: 'wave', title, asked: sum(got.map((g) => g.asked)), answered: sum(got.map((g) => g.answered)), parts: model.parts.map((name, i) => ({ name, value: split[i] })) };
  };
  const wait = (title, say) => ({ kind: 'waiting', title, say });
  const a = wave('m6', '6 months later');
  const b = wave('m12', '12 months later');
  const none = mock ? 'Asked after the cohort ends' : 'Not collected yet'; // live: nothing stores the answers
  const alumni = !a && !b ? [wait('6 and 12 months later', none)] : [a || wait('6 months later', mock ? 'Not asked yet' : 'Not collected yet'), b || wait('12 months later', mock ? 'Not asked yet' : 'Not collected yet')];

  let hack = null;
  if (p.hs.length) {
    const held = p.hs.filter((h) => h.held);
    const every = [...held, ...p.hs.filter((h) => !h.held)];
    hack = {
      shown: every.slice(0, model.fold),
      more: every.slice(model.fold),
      total: held.length > 1 ? { came: sum(held.map((h) => h.came || 0)), teams: sum(held.map((h) => h.teams || 0)), projects: sum(held.map((h) => h.projects || 0)) } : null,
      open: !!showAll,
    };
  }

  if (!hack && !mock) hack = { none: true };
  return { mock, period: { id: p.id, name: p.name }, periods: periods.map((x) => ({ id: x.id, name: x.name, on: x.id === p.id })), sub, funLabel, steps, alumni, hack, parts: model.parts };
}

// ---------- the page ----------

const H1 = '<h1 class="vh" id="ax-im-h" tabindex="-1">Impact</h1>';
const CHECK = '<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 12.5l4 4 8-9"/></svg>';
const MORE = '<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="6" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="18" cy="12" r="1.4"/></svg>';
const UPDOWN = '<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M8 10l4-4 4 4M8 14l4 4 4-4"/></svg>';

const stepHtml = (s) =>
  `<div class="ax-im-st${s.last ? ' last' : ''}" role="listitem" data-k="${esc(s.k)}" aria-label="${esc(s.aria)}"><div class="l"><span class="nm">${esc(s.name)}</span><span class="q">${esc(s.note)}</span></div>` +
  `<div class="v${s.has ? '' : ' q'}">${esc(s.text)}</div><div class="t${s.has ? '' : ' none'}"><i data-w="${esc(s.pct.toFixed(1))}"></i></div></div>`;

function alumniHtml(r, parts) {
  if (r.kind === 'waiting') return `<div class="ax-im-al"><div class="top"><span class="nm">${esc(r.title)}</span><span class="q">${esc(r.say)}</span></div><div class="seg none"></div></div>`;
  const cols = r.parts.map((x) => `minmax(0,${esc(x.value)}fr)`).join(' ');
  const say = `${r.title}: ${r.parts.map((x) => `${x.value} ${x.name.toLowerCase()}`).join(', ')}`;
  return `<div class="ax-im-al"><div class="top"><span class="nm">${esc(r.title)}</span><span class="q">${esc(`${num(r.answered)} of ${num(r.asked)} answered`)}</span></div>` +
    `<div class="seg" style="grid-template-columns:${cols}" role="img" aria-label="${esc(say)}">${r.parts.map((x, i) => `<i${i === parts.length - 1 ? ' class="o"' : ''}></i>`).join('')}</div>` +
    `<div class="keys" style="grid-template-columns:${cols}">${r.parts.map((x) => `<div><b>${esc(num(x.value))}</b><span>${esc(x.name)}</span></div>`).join('')}</div></div>`;
}

const hackRow = (h) =>
  `<div class="ax-im-hr"><span class="w"><span class="nm">${esc(h.name)}</span><span class="q">${esc(h.place)}</span></span>` +
  (h.held
    ? `<span class="c">${h.came == null ? '' : esc(num(h.came))}</span><span class="c">${h.teams == null ? '' : esc(num(h.teams))}</span><span class="c">${h.projects == null ? '' : esc(num(h.projects))}</span>`
    : '<span class="q no">Not held yet</span>') +
  '</div>';

function hackHtml(h) {
  if (h.none) return '<section class="ax-im-hksec"><p class="ax-gh">Hackathons</p><div class="ax-group ax-im-hk"><p class="ax-empty">No hackathon numbers yet</p></div></section>';
  const total = h.total
    ? `<div class="ax-im-hr tot"><span class="w"><span class="nm">Total</span></span><span class="c">${esc(num(h.total.came))}</span><span class="c">${esc(num(h.total.teams))}</span><span class="c">${esc(num(h.total.projects))}</span></div>`
    : '';
  const fold = h.more.length
    ? `<div class="ax-im-fold${h.open ? ' open' : ''}" id="ax-im-fold"><div>${h.more.map(hackRow).join('')}</div></div>` +
      `<button class="ax-im-all" type="button" id="ax-im-all" aria-expanded="${h.open}" aria-controls="ax-im-fold" data-n="${esc(h.more.length)}">${esc(h.open ? 'Show fewer' : `Show ${h.more.length} more`)}</button>`
    : '';
  return `<section class="ax-im-hksec"><p class="ax-gh">Hackathons</p><div class="ax-group ax-im-hk"><div class="ax-im-hh"><span></span><span>Came</span><span>Teams</span><span>Projects</span></div>${h.shown.map(hackRow).join('')}${fold}${total}</div></section>`;
}

export function renderPage(vm) {
  need();
  return `<div class="ax-inner ax-im">${H1}<p class="ax-gh" id="ax-im-fl">${esc(vm.funLabel)}</p>` +
    `<div class="ax-group ax-im-fun" id="ax-im-fun" role="list" aria-label="People by step">${vm.steps.map(stepHtml).join('')}</div>` +
    `<p class="ax-gh">Where they are later</p><div class="ax-group ax-im-aft" id="ax-im-aft">${vm.alumni.map((r) => alumniHtml(r, vm.parts)).join('')}</div>` +
    `${vm.hack ? hackHtml(vm.hack) : ''}</div>`;
}

export function renderLoading() {
  return `<div class="ax-inner ax-im" aria-busy="true">${H1}<p class="ax-group ax-empty" role="status">Loading the numbers</p></div>`;
}
export function renderEmpty() {
  return `<div class="ax-inner ax-im">${H1}<p class="ax-group ax-empty">No cohort has started yet. The numbers show here once one does.</p></div>`;
}
export function renderMessage(text, retry = false) {
  need();
  return `<div class="ax-inner ax-im">${H1}<div class="ax-group ax-empty" role="alert"><p>${esc(text)}</p>${retry ? '<button type="button" class="p-button ax-im-btn" data-retry>Try again</button>' : ''}</div></div>`;
}

/** The toolbar's part: the period picker (one capsule and its menu) and the one main button. vm may be null. */
export function barHtml(vm) {
  need();
  if (!vm) return '';
  const items = vm.periods
    .map((x) => `<button type="button" role="menuitemradio" tabindex="-1" data-p="${esc(x.id)}" aria-checked="${x.on}">${CHECK}${esc(x.name)}</button>`)
    .join('');
  return `<div class="ax-im-perwrap"><div class="p-toolbar-group"><button type="button" class="p-toolbar-btn p-toolbar-text-btn ax-im-per" id="ax-im-per" aria-haspopup="menu" aria-expanded="false" aria-controls="ax-im-menu" aria-label="${esc(`Period, ${vm.period.name}`)}"><span>${esc(vm.period.name)}</span>${UPDOWN}</button></div>` +
    `<div class="ax-im-menu" id="ax-im-menu" role="menu" aria-label="Period" hidden>${items}</div></div>` +
    // on a phone Export CSV waits in More (the one crimson button left the top of the screen: phone review round 2, item 13)
    '<button type="button" class="p-toolbar-circle ax-im-more" id="ax-im-more" aria-haspopup="menu" aria-label="More">' + MORE + '</button>' +
    '<button type="button" class="p-button p-button-primary ax-im-main" id="ax-im-export">Export CSV</button>';
}

/** After each draw: the line beside the title (the frame's #ax-sub) and the toolbar's part, before the frame's search. */
export function afterDraw(vm, root) {
  need();
  const doc = root?.ownerDocument;
  const bar = doc?.querySelector('.ax-bar');
  if (!bar) return null;
  const sub = doc.getElementById('ax-sub');
  if (sub) sub.textContent = vm ? vm.sub : '';
  let slot = doc.getElementById('ax-im-bar');
  if (!slot) {
    slot = doc.createElement('div');
    slot.id = 'ax-im-bar';
    slot.className = 'ax-im-bar';
    const tools = doc.getElementById('v2-topr');
    if (tools) tools.before(slot);
    else bar.append(slot);
  }
  const was = slot.contains(doc.activeElement) ? doc.activeElement : null;
  const sel = was ? (was.id === 'ax-im-export' ? '#ax-im-export' : '#ax-im-per') : '';
  slot.innerHTML = barHtml(vm);
  if (sel) slot.querySelector(sel)?.focus();
  return slot;
}

// ---------- the file: what the page says, same counted cohorts, a total row, "not yet" where a number does not exist ----------

export const CSV_HEAD = Object.freeze([
  'Period', 'Name', 'Kind', 'Applied', 'Accepted', 'Started', 'Finished',
  'Answered at 6 months', '6 months working or studying in AI safety', '6 months still learning', '6 months not active',
  'Answered at 12 months', '12 months working or studying in AI safety', '12 months still learning', '12 months not active',
  'Came', 'Teams', 'Projects',
]);

/** the rows of the file for one period of the model. The head names the three answers as the page does. */
export function csvRows(model, periodId = 'all') {
  const periods = periodsOf(model);
  const p = periods.find((x) => x.id === periodId) || periods[0];
  const cs = counted(p.cs);
  const at = (v) => (v == null ? NY : v);
  const head = [...CSV_HEAD];
  const lower = (name) => name.charAt(0).toLowerCase() + name.slice(1);
  model.parts.slice(0, 3).forEach((name, i) => {
    head[8 + i] = `6 months ${lower(name)}`;
    head[12 + i] = `12 months ${lower(name)}`;
  });
  const al = (c, k) => {
    const a = c.alumni && c.alumni[k];
    return a ? [a.answered, ...a.split] : [NY, NY, NY, NY];
  };
  const rows = [head];
  p.cs.forEach((c) =>
    rows.push([p.name, c.name, `Cohort${c.running ? ', running' : ''}`, at(c.applied), at(c.accepted), at(c.started), at(c.finished), ...al(c, 'm6'), ...al(c, 'm12'), NA, NA, NA]),
  );
  p.hs.forEach((h) =>
    rows.push([p.name, `${h.name}, ${h.place}`, 'Hackathon', NA, NA, NA, NA, NA, NA, NA, NA, NA, NA, NA, NA, h.held ? at(h.came) : 'not held yet', h.held ? at(h.teams) : 'not held yet', h.held ? at(h.projects) : 'not held yet']),
  );
  if (p.cs.length + p.hs.length > 1) {
    const wave = (k, i) => {
      const g = cs.filter((c) => c.alumni && c.alumni[k]).map((c) => c.alumni[k]);
      return g.length ? sum(g.map((a) => (i < 0 ? a.answered : a.split[i]))) : NY;
    };
    const held = p.hs.filter((h) => h.held);
    const hs = (f) => (held.length ? sum(held.map((h) => h[f] || 0)) : p.hs.length ? 'not held yet' : NA);
    const stp = (k) => {
      if (cs.some((c) => gap(c, k))) return NY;
      const g = cs.filter((c) => c[k] != null);
      return g.length ? sum(g.map((c) => c[k])) : NY;
    };
    rows.push([
      p.name, `Total${cs.length < p.cs.length ? `, ${cs.map((c) => c.name).join(' and ')} only` : ''}`, 'Total',
      stp('applied'), stp('accepted'), stp('started'), stp('finished'),
      wave('m6', -1), wave('m6', 0), wave('m6', 1), wave('m6', 2), wave('m12', -1), wave('m12', 0), wave('m12', 1), wave('m12', 2),
      hs('came'), hs('teams'), hs('projects'),
    ]);
  }
  return rows;
}

/** impact-all-time.csv, impact-cohort-1.csv: letters, digits and hyphens only, whatever the cohort is called */
export function csvName(periodName) {
  const slug = str(periodName).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return `impact-${slug || 'all-time'}.csv`;
}

// ---------- the live source's pure parts ----------

/** the cohort statuses that have started: the others have nothing yet to add up */
export const STARTED = Object.freeze(['Onboarding', 'Running', 'Closing', 'Closed', 'Archived']);
const RUNNING = Object.freeze(['Onboarding', 'Running', 'Closing']);
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** the year of an instant, in India time */
export const yearOf = (ms, zone = 'Asia/Kolkata') => {
  if (!Number.isFinite(ms)) return null;
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric' }).format(new Date(ms)));
};

/** The counts one cohort needs, as reads: [{ key, coll, where: [[field, op, value]] }]. Closed cohorts also count certificates. */
export function countPlan(cohort) {
  const plan = [
    { key: 'applied', coll: 'applications', where: [['cohortId', '==', cohort.id]] },
    { key: 'accepted', coll: 'applications', where: [['cohortId', '==', cohort.id], ['status', '==', 'accepted']] },
    { key: 'started', coll: 'members', where: [['cohortId', '==', cohort.id], ['role', '==', 'participant']] },
  ];
  if (!RUNNING.includes(cohort.status) && cohort.name) plan.push({ key: 'finished', coll: 'certificates', where: [['cohort', '==', cohort.name]] });
  return plan;
}

/** A shell cohort record and its counts as the source's cohort. counts: { applied?, accepted?, started?, finished? }; a 0 is not stored. */
export function cohortRecord(c, counts = {}, now = 0) {
  const running = RUNNING.includes(c.status);
  const first = Number.isFinite(c.firstWeekStart) ? c.firstWeekStart : null;
  const weeks = Number.isInteger(c.sessionCount) && c.sessionCount > 0 ? c.sessionCount : null;
  let week = null;
  if (running && first !== null && weeks !== null && now >= first) week = Math.min(weeks, Math.floor((now - first) / WEEK_MS) + 1);
  const keep = (k) => (Number.isFinite(counts[k]) && counts[k] > 0 ? counts[k] : null);
  // a read that was refused or failed is kept apart from a number that is not stored: the totals must not add up around it
  const failed = arr(counts.failed).map(str).filter((k) => !(running && k === 'finished'));
  return {
    id: str(c.id),
    name: str(c.name),
    year: yearOf(first ?? (Number.isFinite(c.openAt) ? c.openAt : null)),
    running,
    week,
    weeks,
    applied: keep('applied'),
    accepted: keep('accepted'),
    started: keep('started'),
    finished: running ? null : keep('finished'),
    failed,
  };
}

/** Who may open this page: an admin, or an operator whose Analytics power covers all cohorts. Never the one selected cohort. */
export function orgWide(me) {
  if (!me) return false;
  if (me.role === 'admin') return true;
  const all = me.powers && me.powers['*'];
  return Array.isArray(all) && all.includes('analytics');
}

/** the shell's cohorts that have started, oldest first */
export const startedCohorts = (list) =>
  arr(list)
    .filter((c) => STARTED.includes(c.status))
    .sort((a, b) => (a.number || 0) - (b.number || 0) || str(a.name).localeCompare(str(b.name)));
