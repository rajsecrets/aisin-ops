// The new Admin (v3), Hackathons: the page's view (docs/build/ADMIN-V3-HACKATHONS-PLAN.md), drawn from the approved
// mockup (mockups/hackathons-admin/hackathons.src.html). The one question: "which event needs me, and what is the next step?"
// Pure string building: no DOM, no clock, no network. Every value that came from data goes through esc()
// (src/static/esc.js, passed in with useEscape). "Today" is always an argument, never read here.
//
// The source (hackathons.mock.js for ?mock=1, hackathons.client.js for the live one) answers:
//   events()          [{ id, name, city, d, type, modules[], size, owner, onsite, comms, ops, venue }]
//   steps(eventId)    [{ id, title, date, role, stage, module, at?, done, own? }]   in the order shown
// plus the changes (setDone, rename, setRole, setDate, addStep, removeStep, restoreStep, reorder) the client sends.
import * as H from './hackathons.playbook.js';
import * as T from './hackathons.timeline.js';
import { faceHtml } from './parts/face.js';
import { pillHtml } from './parts/people.js';
import { whenText } from './parts/datepick.js';
import { selectHtml } from '../ui/select.js';

export { H, T };

let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
}
const need = () => {
  if (!esc) throw new Error('admin-v3/hackathons.view.js: call useEscape(esc) first');
};

// ---------- small words and dates ----------

export const VIEWS = Object.freeze([['pipeline', 'Pipeline'], ['event', 'Event'], ['new', 'New event'], ['sync', 'Weekly sync']]);
export const MO = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
export const NEW_WEEKS = 12;
const FIELD = Object.freeze({ 'Event owner': 'owner', 'On-site lead': 'onsite', Comms: 'comms', Ops: 'ops' });

export const plural = (n, a, b) => `${n} ${n === 1 ? a : b || a + 's'}`;
export const lower = (s) => String(s).charAt(0).toLowerCase() + String(s).slice(1);
export const listOf = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
export const when = (n) => (n < 0 ? `${plural(-n, 'day')} to go` : n === 0 ? 'today' : `${plural(n, 'day')} after`);
export const dow = (iso) => new Date(iso + 'T00:00Z').getUTCDay();
export const monOf = (iso) => H.addDays(iso, -((dow(iso) + 6) % 7));
export const fmtY = (iso) => `${H.fmt(iso)} ${iso.slice(0, 4)}`;
/** the longest a typed step, name or person may be; the client cuts to these and the inputs carry them as maxlength */
export const LIMITS = { step: 200, name: 80, person: 60, lesson: 200 };
export const cut = (v, n) => String(v == null ? '' : v).slice(0, n);
/** an id the page may use as a key: plain characters, never one that sets an object's prototype */
export const okId = (v) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(v);
/** who may open this page: an admin, or an operator whose Analytics power covers all cohorts (as the other org-wide pages) */
export function orgWide(me) {
  if (!me) return false;
  if (me.role === 'admin') return true;
  const all = me.powers && me.powers['*'];
  return Array.isArray(all) && all.includes('analytics');
}
/** the latest day a new event may be set to: two years after today */
export const maxNewDay = (today) => H.addDays(today, 730);
export const okIso = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00Z'));
export const typeOf = (ev) => H.TYPES.find((t) => t.key === ev.type) || H.TYPES[0];
export const stageName = (k) => (H.STAGES.find((s) => s.key === k) || { name: 'Finished' }).name;
const pc = (i, N) => ((i / N) * 100).toFixed(3) + '%';

export const person = (ev, role) => (FIELD[role] ? ev[FIELD[role]] || '' : '');
/** the names who do a step: the step's own list when it has one, else the person (or people) in its role */
export function whoOf(ev, t) {
  if (Array.isArray(t.who)) return [...new Set(t.who.map((n) => cut(n, LIMITS.person).trim()).filter(Boolean))].slice(0, 12);
  const p = person(ev, t.role);
  return p ? p.split(' and ').map((n) => n.trim()).filter(Boolean) : [];
}
/** the team a step can be given to: everyone in a role of the event, then anyone the event lists, by name */
export function teamOf(ev) {
  const out = [];
  const add = (name, role) => {
    const n = cut(name, LIMITS.person).trim();
    if (n && !out.some((x) => x.id === n)) out.push({ id: n, name: n, short: n, role });
  };
  rolesNeeded(ev).forEach((r) => person(ev, r).split(' and ').forEach((n) => add(n, r)));
  (Array.isArray(ev.team) ? ev.team : []).forEach((p) => add(p && p.name, p && typeof p.role === 'string' ? p.role : ''));
  return out;
}
export const peopleOf = (names) => names.map((n) => ({ id: n, name: n, short: n }));
export const rolesNeeded = (ev) =>
  H.ROLES.filter((r) => r !== 'Online host' || (ev.modules || []).includes('online') || ev.type === 'online').filter((r) => !(r === 'On-site lead' && typeOf(ev).noVenue));

// ---------- a step's state: what the day and the tick say ----------

/** 'done' | 'over' (late) | 'today' | 'todo' */
export function stepState(step, today) {
  if (step.done) return 'done';
  const n = H.daysBetween(today, step.date);
  return n < 0 ? 'over' : n === 0 ? 'today' : 'todo';
}

// ---------- the gates and the calendar rules ----------

/** the checks the Go gate runs on an event (ok false means a problem) */
export function goChecks(ev, others, today) {
  const t = typeOf(ev);
  const days = H.daysBetween(today, ev.d);
  const out = [{ ok: !!ev.owner, text: 'No event owner yet' }];
  if (!t.noVenue) out.push({ ok: !!ev.onsite, text: 'No on-site lead yet' });
  if (t.compressed) out.push({ ok: days >= 14, text: `Only ${plural(Math.max(days, 0), 'day')} to go. Even a fast hub needs 2 weeks` });
  else out.push({ ok: days >= 28, text: days < 0 ? 'The date is in the past' : `Only ${plural(days, 'day')} to go. Go needs at least 4 weeks` });
  H.clashes(ev, others).forEach((c) => out.push({ ok: false, text: c }));
  return out;
}

/** the three gates of an event, each with its checks, what is missing (bad) and its state: todo, done or miss */
export function gateView(ev, others, today, live = false) {
  return T.gatesOfEv(ev).map((g) => {
    const n = H.daysBetween(today, g.date);
    let checks;
    if (g.own) checks = [];
    else if (g.key === 'go') checks = goChecks(ev, others, live ? today : g.date);
    else if (g.key === 'booked') checks = typeOf(ev).noVenue ? [] : [{ ok: !!ev.venue, text: 'No venue booked yet' }];
    else checks = rolesNeeded(ev).filter((r) => r !== 'Program lead').map((r) => ({ ok: !!person(ev, r), text: `No ${lower(r)} yet` }));
    const bad = checks.filter((c) => !c.ok);
    let state = n > 0 ? 'todo' : bad.length ? 'miss' : 'done';
    if (live && g.key === 'go') state = bad.length ? 'miss' : 'done';
    return { ...g, n, bad, state };
  });
}

/** the ids of the other events a draft clashes with (same city and weekend, or the same owner the same week) */
export function clashIds(ev, events) {
  const weekendOf = (d) => (dow(d) === 6 ? d : dow(d) === 0 ? H.addDays(d, -1) : null);
  return events
    .filter((o) => o.id !== ev.id && ((o.city === ev.city && weekendOf(o.d) && weekendOf(o.d) === weekendOf(ev.d)) || (ev.owner && o.owner === ev.owner && monOf(o.d) === monOf(ev.d))))
    .map((o) => o.id);
}

// ---------- the model: events with their steps, gates and stage ----------

/** raw: { events, steps: { [eventId]: [step] }, today }. The model the rest of this file reads. */
export function modelOf({ events = [], steps = {}, today } = {}) {
  const evs = (Array.isArray(events) ? events : []).filter((e) => e && okId(e.id) && okIso(e.d)).sort((a, b) => a.d.localeCompare(b.d));
  const okStep = (t) => t && okId(t.id) && okIso(t.date);
  const items = evs.map((ev) => {
    const phases = T.phasesOf(ev);
    return {
      ev,
      tasks: (Array.isArray(steps[ev.id]) ? steps[ev.id] : []).filter(okStep).map((t) => ({ ...t, who: whoOf(ev, t), state: stepState(t, today) })),
      gates: gateView(ev, evs, today),
      n: H.daysBetween(ev.d, today),
      phases,
      stage: (T.phaseOn(phases, today) || {}).id || (today === ev.d ? 'run' : ''),
    };
  });
  return { today, events: evs, items };
}
export const byId = (m, id) => m.items.find((e) => e.ev.id === id);
export const overOf = (e) => e.tasks.filter((t) => t.state === 'over');
export const nextOf = (e) => e.tasks.filter((t) => t.state !== 'done').sort((a, b) => a.date.localeCompare(b.date))[0];
export const lateAll = (m) => m.items.reduce((n, e) => n + overOf(e).length, 0);
export const firstEventId = (m) => [...m.items].sort((a, b) => overOf(b).length - overOf(a).length)[0]?.ev.id || '';

/** the cities the new event can pick: the cities of the events, then Online */
export const citiesOf = (m) => [...new Set([...m.events.map((e) => e.city).filter((c) => c && c !== 'Online'), 'Online'])].sort((a, b) => (a === 'Online') - (b === 'Online') || a.localeCompare(b));

/** the draft a new event starts as: a Saturday 8 weeks off, in the city with the fewest events */
export function newDraft(m) {
  const cities = citiesOf(m).filter((c) => c !== 'Online');
  const count = (c) => m.events.filter((e) => e.city === c).length;
  const city = [...cities].sort((a, b) => count(a) - count(b) || a.localeCompare(b))[0] || 'Online';
  let d = H.addDays(m.today, 52);
  while (dow(d) !== 6) d = H.addDays(d, 1);
  return { name: 'New hackathon', city, d, type: 'hub', modules: [...H.TYPES[0].modules], size: 'standard', owner: '', onsite: '' };
}

// ---------- why a step matters (one line in the open row) ----------

const WHY = [
  [/^Pick the sprint/, 'Every other date is counted back from this one.'],
  [/^Name the event owner/, 'The Go gate needs an owner and an on-site lead.'],
  [/^Choose the event type/, 'The type and modules decide which tasks this event gets.'],
  [/^Check for clashes/, 'No two events in the same city on the same weekend.'],
  [/^Register the hub/, 'Guests sign up on Apart through this hub.'],
  [/^Placeholder Luma/, 'It holds the date while the venue is being booked.'],
  [/^Book the venue/, 'Promotion starts only once the venue and price are confirmed in writing.'],
  [/^Confirm Wi-Fi/, 'The Ready gate needs the venue confirmed.'],
  [/^Ask Apart/, 'Their answer sets what we pay for.'],
  [/^Book the speaker/, 'The speaker has the 10 AM slot.'],
  [/^Confirm co-host/, 'Their logo goes on the posters.'],
  [/^Full Luma page/, 'This is where people register.'],
  [/^Posters/, 'The posters carry the QR to the Luma page.'],
  [/^LinkedIn, WhatsApp/, 'Promotion starts as soon as the venue is booked.'],
  [/^Speaker poster/, 'It tells people who is speaking.'],
  [/^Second push/, 'A reminder for everyone who saw the first posts.'],
  [/^Approve guests/, 'Check-in on the day includes an Apart sign-up check.'],
  [/^Food order/, 'Lunch is at 1:00 pm on the day.'],
  [/^Confirm the roles/, 'The Ready gate needs every role confirmed.'],
  [/^TV screens/, 'The Ready gate needs the assets tested.'],
  [/^Online host brief/, 'The online host runs the evening session.'],
  [/^Check the venue bill/, 'The bill is checked against check-ins before it is paid.'],
  [/^Report to Apart/, 'Apart gets photos and 3 lines from the hub.'],
  [/^Log the numbers/, 'The lessons go into the library for the next event.'],
];
const STAGE_WHY = { run: 'Part of the day itself.', submit: 'Teams submit the day after the event.', close: 'It closes the event.' };
export const whyOf = (t) => (WHY.find(([re]) => re.test(t.title)) || [0, STAGE_WHY[t.stage] || ''])[1];

// ---------- small parts ----------

/** one round letter per person, a dashed circle when nobody is named */
export function avsHtml(names) {
  need();
  const list = Array.isArray(names) ? names : names ? String(names).split(' and ') : [];
  return `<span class="hk-avs">${list.length ? list.map((n) => faceHtml({ id: n, name: n }, { size: 26, cls: 'hk-av' })).join('') : '<i class="hk-av none"></i>'}</span>`;
}

/** The toolbar's part: the four views as one capsule. */
export function barHtml(view) {
  need();
  return `<div class="p-toolbar-group hk-seg" role="tablist" aria-label="Views">${VIEWS.map(([k, n]) => `<button type="button" role="tab" class="p-toolbar-btn p-toolbar-text-btn" data-v="${esc(k)}" aria-selected="${k === view}">${esc(n)}</button>`).join('')}</div>` +
    // the phone: New event is an action, so it is the plus low on the trailing side, not a tab (declutter review 25 Nov)
    `<button type="button" class="hk-fab pt-fab" data-new${view === 'new' || view === 'event' ? ' hidden' : ''}>New event</button>`;
}

// ================= the month strip (everything is placed in percent of the strip) =================

function spansOf(e) {
  return (e.phases || T.phasesOf(e.ev)).map((p) => [p.id, H.daysBetween(e.ev.d, p.a), H.daysBetween(e.ev.d, p.b), p.name]);
}

/** one lane. o: { mode: 'stages' | 'one' | 'name', slot, cur, gates: 'on' | 'row' | 'below', thin, open, dots, cls, after } */
export function laneHtml(e, o, start, N) {
  need();
  const d0 = H.daysBetween(start, e.ev.d);
  const segs = o.mode === 'one' ? [['all', typeOf(e.ev).from, 3, '']] : spansOf(e);
  let first = null;
  const sp = segs
    .map(([k, a, b, name], n) => {
      const i0 = Math.max(0, d0 + a);
      const i1 = Math.min(N, d0 + b + 1);
      if (i1 <= i0) return '';
      if (first === null) first = i0;
      const label = o.mode === 'stages' ? `<span class="lbl">${esc(name || stageName(k))}</span>` : '';
      return `<span class="sp ${n % 2 ? 'b' : ''} ${k === o.cur ? 'cur' : ''}" data-k="${esc(k)}" style="left:${pc(i0, N)};width:${pc(i1 - i0, N)}">${label}</span>`;
    })
    .join('');
  const nm = o.slot
    ? `<span class="nm slot"><b>${esc(e.ev.name)}</b><span>${esc(e.ev.city)}</span></span>`
    : o.mode !== 'stages' && first !== null
      ? `<span class="nm aft" data-k="nm" style="left:${pc(Math.min(N, d0 + 4), N)}">${esc(e.ev.name)} <span>${esc(e.ev.city)}</span></span>`
      : '';
  const day = d0 >= 0 && d0 < N ? `<b class="day" data-k="day" style="left:${pc(d0 + 0.5, N)}">${+e.ev.d.slice(8)}</b>` : '';
  const gate = (g, lab) => {
    const i = H.daysBetween(start, g.date);
    if (i < 0 || i >= N) return '';
    const say = `${g.name} gate, ${H.fmt(g.date)}${g.state === 'miss' ? ', not met' : g.state === 'done' ? ', passed' : ''}`;
    return `<button type="button" class="hk-gate s-${esc(g.state)}" data-k="g-${esc(g.key)}" data-gate="${esc(g.key)}" data-ev="${esc(e.ev.id)}" data-ctx="gate" style="left:${pc(i + 0.5, N)}" aria-label="${esc(say)}" ${lab ? '' : 'tabindex="-1"'}><i></i>${lab ? esc(g.name) : ''}</button>`;
  };
  const gatesRow = o.gates === 'row' || o.gates === 'below' ? `<div class="gates">${e.gates.map((g) => gate(g, true)).join('')}</div>` : '';
  const gatesOn = o.gates === 'on' ? e.gates.map((g) => gate(g, false)).join('') : '';
  let dots = '';
  if (o.dots && e.tasks.length) {
    const by = {};
    e.tasks.forEach((t) => (by[t.date] = by[t.date] || []).push(t));
    const max = Math.max(...Object.values(by).map((l) => l.length));
    dots = `<div class="dots" style="height:${max * 7}px">${Object.entries(by)
      .map(([date, l]) => `<span class="col" style="left:${pc(H.daysBetween(start, date) + 0.5, N)}">${l.map((t) => `<i class="dt ${t.state === 'done' ? 'done' : ''}" data-t="${esc(t.id)}"></i>`).join('')}</span>`)
      .join('')}</div>`;
  }
  return `<div class="lb ${esc(o.cls || '')}" data-lane="${esc(e.ev.id)}">${o.gates === 'row' ? gatesRow : ''}<div class="lane ${o.thin ? 'thin' : ''} ${o.open ? 'hk-open' : ''}" ${o.open ? `data-open="${esc(e.ev.id)}" data-ctx="event"` : ''}>${sp}${nm}${gatesOn}${day}</div>${o.gates === 'below' ? gatesRow : ''}${dots}${o.after || ''}</div>`;
}

/** the strip: weekend shading, the week axis, the lanes, the Today line and (when lens is a number) the week marker */
export function stripHtml({ start, weeks, lanes, lens, pick, label, cls, today }) {
  need();
  const N = weeks * 7;
  let we = '';
  let axis = '';
  const step = weeks > 8 ? 2 : 1;
  for (let w = 0; w < weeks; w++) {
    we += `<i class="we" style="left:${pc(w * 7 + 5, N)};width:${pc(2, N)}"></i>`;
    if (w % step) continue;
    const mon = H.addDays(start, w * 7);
    const d = +mon.slice(8);
    axis += `<span style="left:${pc(w * 7, N)}">${d}${step > 1 || w === 0 || d <= 7 ? ' ' + MO[+mon.slice(5, 7) - 1] : ''}</span>`;
  }
  const ti = H.daysBetween(start, today);
  const todayEl = ti >= 0 && ti < N ? `<i class="today" style="left:${pc(ti + 0.5, N)}"><b>Today</b></i>` : '';
  const lensEl =
    lens == null
      ? ''
      : `<div class="lens" tabindex="0" role="slider" aria-label="Week" aria-valuemin="0" aria-valuemax="${weeks - 1}" aria-valuenow="${lens}" aria-valuetext="Week of ${esc(H.fmt(H.addDays(start, lens * 7)))}" style="left:${pc(lens * 7, N)};width:${pc(7, N)}"></div>`;
  return `<div class="ax-group hk-strip ${pick ? 'pick' : ''} ${lens == null ? '' : 'ring'} ${esc(cls || '')}" role="group" aria-label="${esc(label)}"><div class="grid" data-n="${N}">${we}<div class="axis" aria-hidden="true">${axis}</div>${lanes}${todayEl}${lensEl}</div></div>`;
}

/** the range every event fits: the Monday it starts and the weeks it spans */
export function allRange(m) {
  const firsts = m.items.flatMap((e) => [H.addDays(e.ev.d, typeOf(e.ev).from), ...e.phases.map((p) => p.a), ...e.gates.map((g) => g.date)]);
  const lasts = m.items.flatMap((e) => [H.addDays(e.ev.d, 3), ...e.phases.map((p) => p.b), ...e.gates.map((g) => g.date)]);
  const start = monOf(firsts.sort()[0]);
  const end = lasts.sort().pop();
  return { start, weeks: Math.ceil((H.daysBetween(start, end) + 1) / 7) };
}
/** the range one event fits */
export function eventRange(ev) {
  const phases = T.phasesOf(ev);
  if (!phases.length && T.hasOwnPhases(ev)) {
    const start = monOf(H.addDays(ev.d, typeOf(ev).from));
    return { start, weeks: Math.ceil((H.daysBetween(start, H.addDays(ev.d, 3)) + 1) / 7) };
  }
  return T.rangeOf(ev, phases, T.gatesOfEv(ev));
}

// ================= the week sheet: a grouped list; a step can be ticked, opened, reworded, moved, removed =================

/** One row. it: { key, title, done, short?, flag?, metaHtml?, meta?, why?, extra?, openEvent? }. o: { edit, tick, open } */
export function rowHtml(it, i, o) {
  need();
  const open = o.openKey != null && it.key === o.openKey;
  const tick = o.tick
    ? `<button type="button" class="hk-tick" data-act="done" aria-pressed="${!!it.done}" aria-label="${esc('Done: ' + it.title)}"><i></i></button>`
    : '<span class="hk-tick" aria-hidden="true"><i></i></span>';
  const meta = it.metaHtml != null ? it.metaHtml : it.meta ? `<p class="meta"><span>${esc(it.meta)}</span></p>` : '';
  return `<li class="row${open ? ' open' : ''}${o.edit ? ' ed' : ''}${it.done ? ' done' : ''}${it.sideHtml ? ' side' : ''}" data-i="${i}" data-k="${esc(it.key)}"${it.ctx ? ' data-ctx="step"' : ''}>
    ${tick}
    <div class="rb"><div class="rh"><button type="button" class="rt" data-act="open" aria-expanded="${open}"><span class="ti">${esc(it.title)}</span></button>${o.edit ? `<textarea class="tin" rows="1" maxlength="${LIMITS.step}" aria-label="Step" spellcheck="false" autocomplete="off">${esc(it.title)}</textarea>` : ''}${it.sideHtml ? it.sideHtml : it.short ? `<span class="re${it.flag ? ' f' : ''}">${esc(it.flag || it.short)}</span>` : ''}</div>
      <div class="more"><div class="mi">
        ${meta}
        ${it.why ? `<p class="why">${esc(it.why)}</p>` : ''}
        ${it.extra ? `<div class="extra">${it.extra}</div>` : ''}
        ${it.openEvent ? `<div class="acts"><button type="button" class="p-button" data-open="${esc(it.openEvent)}" data-ctx="event">Open event</button></div>` : ''}
      </div></div></div></li>`;
}

export const addRowHtml = (label) =>
  `<li class="row add"><span class="hk-tick" aria-hidden="true"><i></i></span><div class="rb"><input class="nin" maxlength="${LIMITS.step}" placeholder="${esc(label)}" aria-label="${esc(label)}" autocomplete="off" enterkeyhint="done"></div></li>`;

/** The sheet: its label (labelHtml is already escaped text), the rows, and the add row. empty is the card for no rows. */
export function sheetHtml({ items, labelHtml, openKey, edit = false, tick = false, addLabel = '', emptyHtml = '' }) {
  need();
  const add = addLabel ? addRowHtml(addLabel) : '';
  // openKey undefined: the first step not done is open; null: every row is closed
  const open = openKey === undefined ? (items.find((it) => !it.done) || {}).key : openKey;
  if (!items.length) return `<p class="ax-gh hk-lab"></p><div class="ax-group hk-rest">${emptyHtml}</div>${add ? `<ul class="ax-group hk-sheet">${add}</ul>` : ''}`;
  return `<p class="ax-gh hk-lab" aria-live="polite">${labelHtml}</p><ul class="ax-group hk-sheet">${items.map((it, i) => rowHtml(it, i, { edit, tick, openKey: open })).join('')}${add}</ul>`;
}

// ---------- the Event view ----------

/** the steps this week sheet shows: the ones in the week, and (this week only) the late ones and the ones just ticked */
export function weekSteps(e, { week, thisWeek, today, kept = new Set() }) {
  const sun = H.addDays(week, 6);
  const now = week === thisWeek;
  return e.tasks.filter((t) => (t.date >= week && t.date <= sun) || (now && (t.state === 'over' || kept.has(t.id))));
}

const BIN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5"/></svg>';

/** the open row's line: who and when in words (read only); the editable row says those in its own controls */
export function eventMetaHtml(e, t, { canEdit }) {
  need();
  const ev = e.ev;
  const at = t.at ? `<span class="q">${esc(lower(t.at))}</span>` : '';
  const who = (t.who || whoOf(ev, t)).join(' and ');
  if (!canEdit) return `<p class="meta"><span>${esc(who ? `${who}, ${lower(t.role)}` : t.role)}</span><span>${esc(whenText({ start: t.date, end: T.okIso(t.end) ? t.end : null }))}</span>${at}</p>`;
  return `<p class="meta"><span class="q">${esc(t.role)}</span></p>`;
}

/** the editable row's side: the people on it, its day (a button that opens the date picker), Remove as an icon */
export function stepSideHtml(e, t, { late }) {
  need();
  const people = peopleOf(t.who || whoOf(e.ev, t));
  const when = whenText({ start: t.date, end: T.okIso(t.end) ? t.end : null, time: t.at || '' });
  return `<span class="hk-side">${pillHtml(people, { id: t.id })}<button type="button" class="hk-when${late ? ' late' : ''}" data-when="${esc(t.id)}" aria-haspopup="dialog" aria-label="${esc(`Date: ${late ? 'late, ' : ''}${when}. Change`)}">${late ? 'Late, ' : ''}${esc(when)}</button><span class="hk-ia"><button type="button" class="hk-ib" data-act="remove" aria-label="${esc('Remove: ' + t.title)}" title="Remove">${BIN}</button></span></span>`;
}

export function eventItem(e, t, o) {
  const late = t.state === 'over';
  return {
    key: t.id,
    title: t.title,
    done: t.state === 'done',
    late: t.date < o.today,
    flag: late ? `Was due ${H.fmt(t.date)}` : t.state === 'today' ? 'Today' : '',
    short: H.fmt(t.date),
    why: whyOf(t),
    metaHtml: eventMetaHtml(e, t, o),
    sideHtml: o.canEdit ? stepSideHtml(e, t, { late }) : '',
    ctx: !!o.canEdit,
    step: t,
  };
}

/** the label over the sheet: "3 left this week, 1 late" or "All done this week" (late is crimson) */
export function leftLabel(items, wk) {
  const left = items.filter((it) => !it.done);
  const late = left.filter((it) => it.late).length;
  return left.length ? `${left.length} left ${esc(wk)}${late ? `, <span class="need">${late} late</span>` : ''}` : `All done ${esc(wk)}`;
}

export function eventEmptyHtml(now, canGo) {
  return `<h2 class="big">Nothing planned ${now ? 'this week' : 'that week'}</h2><div class="acts">${canGo ? (now ? '<button type="button" class="p-button" data-wk="1">Look at next week</button>' : '<button type="button" class="p-button" data-wk="0">Back to this week</button>') : ''}</div>`;
}

/** the whole sheet of the Event view for a week */
/** the steps of one phase: the ones whose first day is inside it */
export const phaseSteps = (e, p) => (p ? e.tasks.filter((t) => t.date >= p.a && t.date <= p.b) : []);

export function eventSheetHtml(m, e, ui, canEdit) {
  const range = eventRange(e.ev);
  const thisWeek = monOf(m.today);
  const ph = ui.stage ? e.phases.find((p) => p.id === ui.stage) : null;
  if (ph) {
    const items = phaseSteps(e, ph).map((t) => eventItem(e, t, { range, canEdit, today: m.today }));
    return sheetHtml({
      items,
      labelHtml: leftLabel(items, `in ${ph.name}`),
      openKey: ui.openKey,
      edit: canEdit,
      tick: canEdit,
      addLabel: canEdit ? 'New step' : '',
      emptyHtml: `<h2 class="big">Nothing planned in ${esc(ph.name)}</h2>`,
    });
  }
  const now = ui.week === thisWeek;
  const items = weekSteps(e, { week: ui.week, thisWeek, today: m.today, kept: ui.kept }).map((t) => eventItem(e, t, { range, canEdit, today: m.today }));
  const wk = now ? 'this week' : `week of ${H.fmt(ui.week)}`;
  return sheetHtml({
    items,
    labelHtml: leftLabel(items, wk),
    openKey: ui.openKey,
    edit: canEdit,
    tick: canEdit,
    addLabel: canEdit ? 'New step' : '',
    emptyHtml: eventEmptyHtml(now, true),
  });
}

const short = (iso) => H.fmt(iso).replace(/^\w+ /, '');

/** the event's lane on its own strip: the gates and the event day on the row above, the owner's phases (drag to move,
 *  drag an end to change its dates), their dates under them (a button that opens the date picker), the "+" that adds
 *  one, and the dots of the steps. With no phases, the card that sets them up. */
export function phaseLaneHtml(e, start, N, { edit = false, sel = '', today = '' } = {}) {
  need();
  const ev = e.ev;
  const at = (iso) => H.daysBetween(start, iso);
  const bars = e.phases
    .map((p) => {
      const i0 = Math.max(0, at(p.a));
      const i1 = Math.min(N, at(p.b) + 1);
      if (i1 <= i0) return '';
      const st = p.b < today ? 'isdone' : p.a <= today ? 'cur' : 'next';
      const span = `${H.fmt(p.a)} to ${H.fmt(p.b)}`;
      const words = p.a === p.b ? short(p.a) : `${short(p.a)} to ${short(p.b)}`;
      const bar = `<button type="button" class="ph ${st}${sel === p.id ? ' sel' : ''}${edit ? ' ed' : ''}" data-phase="${esc(p.id)}" style="left:${pc(i0, N)};width:${pc(i1 - i0, N)}" title="${esc(`${p.name}, ${span}`)}" aria-pressed="${sel === p.id}" aria-label="${esc(`${p.name}, ${span}.${edit ? ' Drag to move, drag an end to change its dates, right click for more' : ''}`)}">${edit ? '<i class="hd a" data-edge="a" aria-hidden="true"></i>' : ''}<span class="lbl">${esc(p.name)}</span>${edit ? '<i class="hd b" data-edge="b" aria-hidden="true"></i>' : ''}</button>`;
      const dates = edit
        ? `<button type="button" class="phd" data-phdates="${esc(p.id)}" style="left:${pc(i0, N)}" aria-label="${esc(`${p.name} dates: ${span}. Change`)}">${esc(words)}</button>`
        : `<span class="phd" style="left:${pc(i0, N)}">${esc(words)}</span>`;
      return { bar, dates };
    })
    .filter(Boolean);
  const add = edit && e.phases.length ? '<button type="button" class="ph-add" data-addphase="1" aria-label="Add a phase after the last one" title="Add a phase">+</button>' : '';
  const d0 = at(ev.d);
  const day = d0 >= 0 && d0 < N ? `<button type="button" class="day" data-evday="1" style="left:${pc(d0 + 0.5, N)}" aria-label="${esc(`Event day, ${H.fmt(ev.d)}${ev.dFrom === 'luma' ? ', from Luma' : edit ? '. Change' : ''}`)}"${edit ? '' : ' disabled'}>${+ev.d.slice(8)}</button>` : '';
  const gates = e.gates
    .map((g) => {
      const i = at(g.date);
      if (i < 0 || i >= N) return '';
      const say = `${g.name} gate, ${H.fmt(g.date)}${g.state === 'miss' ? ', not met' : g.state === 'done' ? ', passed' : ''}`;
      return `<button type="button" class="hk-gate s-${esc(g.state)}${edit ? ' ed' : ''}" data-k="g-${esc(g.key)}" data-gate="${esc(g.key)}" data-ev="${esc(ev.id)}" style="left:${pc(i + 0.5, N)}" aria-label="${esc(say + (edit ? '. Drag to move, right click for more' : ''))}"><i></i>${esc(g.name)}</button>`;
    })
    .join('');
  let dots = '';
  if (e.tasks.length) {
    const by = {};
    e.tasks.forEach((t) => (by[t.date] = by[t.date] || []).push(t));
    const max = Math.max(...Object.values(by).map((l) => l.length));
    dots = `<div class="dots" style="height:${max * 7}px">${Object.entries(by)
      .map(([date, l]) => `<span class="col" style="left:${pc(at(date) + 0.5, N)}">${l.map((t) => `<i class="dt ${t.state === 'done' ? 'done' : ''}" data-t="${esc(t.id)}"></i>`).join('')}</span>`)
      .join('')}</div>`;
  }
  const empty = e.phases.length
    ? ''
    : `<div class="hk-setup"><h2 class="big">Set up the timeline</h2><p class="why">${edit ? 'Add the phases, or start from the usual ones. Every date can be changed after.' : 'No phases are set for this event yet.'}</p>${edit ? '<div class="acts"><button type="button" class="p-button p-button-primary" data-usual="1">Use the usual phases</button><button type="button" class="p-button" data-addphase="1">Add a phase</button></div>' : ''}</div>`;
  return `<div class="lb ev" data-lane="${esc(ev.id)}"><div class="gates">${gates}</div><div class="lane phases">${bars.map((x) => x.bar).join('')}${day}${add}</div><div class="phds">${bars.map((x) => x.dates).join('')}</div>${dots}${empty}</div>`;
}

/** the band that marks the phase being shown */
function bandHtml(p, start, N) {
  const i0 = Math.max(0, H.daysBetween(start, p.a));
  const i1 = Math.min(N, H.daysBetween(start, p.b) + 1);
  return i1 > i0 ? `<i class="band" style="left:${pc(i0, N)};width:${pc(i1 - i0, N)}"><b>Showing ${esc(p.name)}</b></i>` : '';
}

/** the Event view: the heading with the event menu and the Team button, the Now line, the strip, and the sheet's holder.
 *  ui.stage: a phase id, to show that phase's own span and steps instead of a week. */
export function renderEvent(m, e, ui, canEdit) {
  need();
  const ev = e.ev;
  const range = eventRange(ev);
  let w = Math.round(H.daysBetween(range.start, ui.week) / 7);
  w = Math.max(0, Math.min(range.weeks - 1, w));
  const roles = rolesNeeded(ev);
  const people = [...new Set(roles.map((r) => person(ev, r)).filter(Boolean).flatMap((p) => p.split(' and ')))];
  const openRoles = roles.filter((r) => !person(ev, r));
  const N = range.weeks * 7;
  const ph = ui.stage ? e.phases.find((p) => p.id === ui.stage) : null;
  const lane = phaseLaneHtml(e, range.start, N, { edit: canEdit, sel: ph ? ph.id : '', today: m.today });
  const now = T.nowLine(e.phases, m.today);
  const nowHtml = now.text ? `<p class="hk-now"><b>${now.kind === 'now' ? 'Now' : 'Next'}:</b> ${esc(now.text)}</p>` : '<p class="hk-now"></p>';
  const strip = stripHtml({ start: range.start, weeks: range.weeks, lens: ph || !e.phases.length ? null : w, pick: true, label: `${ev.name}, the plan by date`, lanes: (ph ? bandHtml(ph, range.start, N) : '') + lane, today: m.today, cls: canEdit ? 'own' : '' });
  return `<div class="hk-head">
      <div>${selectHtml({ id: 'hk-evsel', title: true, cls: 'hk-h1 hk-h1sel', label: 'Event', value: ev.id, options: m.items.map((x) => [x.ev.id, x.ev.name]) })}
        <p class="hk-sub">${esc(ev.city)}, ${esc(H.fmt(ev.d))}, ${esc(when(e.n))}</p></div>
      <button type="button" class="hk-team" id="hk-teambtn" aria-expanded="false" aria-label="Team and modules"><span class="hk-avs">${people.map((p) => faceHtml({ id: p, name: p }, { size: 26, cls: 'hk-av' })).join('')}${openRoles.map(() => '<i class="hk-av none"></i>').join('')}</span><span class="hk-tl">${openRoles.length ? plural(openRoles.length, 'role') + ' open' : 'Team'}</span>${people.length ? '' : '<span class="hk-tlp">No team yet</span>'}</button>
    </div>
    <div class="hk-nowbar">${nowHtml}${canEdit && e.phases.length ? '<p class="hk-hint">Drag a phase to move it, or its ends to change its dates. Right click for more.</p>' : ''}</div>
    ${strip}${phonePlanHtml(e, m.today, canEdit, !ph && e.phases.length > 0)}
    <div class="hk-focus" id="hk-evfocus">${ph ? `<div class="hk-sh"><h2 class="hk-h2">${esc(ph.name)}</h2><span class="hk-rng">${esc(H.fmt(ph.a))} to ${esc(H.fmt(ph.b))}</span></div>` : ''}<div id="hk-evsheet">${eventSheetHtml(m, e, { ...ui, week: H.addDays(range.start, w * 7) }, canEdit)}</div></div>
    ${phoneEventHtml(m, e, { week: H.addDays(range.start, w * 7), all: !!ui.all }, canEdit)}`;
}

/** Week before and Week after, for a phone, where the strip's week marker is too small to drag (data-<attr>: -1, 1) */
export function weekStepsHtml(attr) {
  const arrow = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${d}"/></svg>`;
  return `<div class="hk-pwk"><button type="button" class="p-button" data-${attr}="-1">${arrow('m15 6-6 6 6 6')}Week before</button><button type="button" class="p-button" data-${attr}="1">Week after${arrow('m9 6 6 6-6 6')}</button></div>`;
}

/** The plan on a phone (760 px and under; hackathons.css shows it there in place of the strip, which is a desktop
 * editor): the week before and after, for the steps under it, then the phases and checks as a folded list. */
export function phonePlanHtml(e, today, canEdit, weeks = true) {
  need();
  const wk = weeks ? weekStepsHtml('wkstep') : '';
  const { ph, gates } = planRows(e, today);
  if (!ph.length && !gates.length) return `<div class="hk-pplan">${wk}</div>`;
  return `<div class="hk-pplan">${wk}<details class="hk-pdet"><summary>The plan<span>${esc(`${ph.length} phases, ${gates.length} checks`)}</span></summary><ul>${ph.join('')}${gates.join('')}</ul>${canEdit ? '<p class="hk-pfoot">Change the phases and checks on a computer.</p>' : ''}</details></div>`;
}

/** the plan's rows (phases, then checks), shared by the folded plan and the plan sheet of the phone Event */
function planRows(e, today) {
  const ph = e.phases.map((p) => {
    const st = p.b < today ? 'Done' : p.a <= today ? 'Now' : '';
    return `<li><span><b>${esc(p.name)}</b><small>${esc(p.a === p.b ? H.fmt(p.a) : `${H.fmt(p.a)} to ${H.fmt(p.b)}`)}</small></span>${st ? `<em class="${st === 'Now' ? 'now' : ''}">${esc(st)}</em>` : ''}</li>`;
  });
  const gates = e.gates.map((g) => {
    const st = g.state === 'miss' ? 'Not met' : g.state === 'done' ? 'Passed' : '';
    const why = g.state === 'miss' && g.bad?.length ? `Not met: ${g.bad.map((c) => lower(c.text)).join(', ')}` : g.needs || '';
    return `<li><span><b>${esc(`${g.name} check, ${H.fmt(g.date)}`)}</b>${why ? `<small>${esc(why)}</small>` : ''}</span>${st ? `<em class="${g.state === 'miss' ? 'late' : ''}">${esc(st)}</em>` : ''}</li>`;
  });
  return { ph, gates };
}

// ---------- the Event view on a phone: variation A made calmer (docs/build/PHONE-PLAN.md section 12) ----------
// One question: what do I do next for this event? The name as the large title and one quiet line; the phase as one quiet
// line with a thin progress line; "This week"; one Next card with Done (the one crimson thing); the rest as one line rows.
// Everything else (the team, the checks, Why it matters, Assign) waits behind a tap, in a sheet.

/** the day at the end of a phone row: "Today" or "26 Nov" (a late one is the same day in ink; its button says "late") */
export const phoneDay = (t) => (t.state === 'today' ? 'Today' : short(t.date));
/** how far today is from the first phase's start to the event day, 0 to 1 */
export function planFrac(e, today) {
  const a = e.phases.length ? e.phases[0].a : null;
  if (!a) return 0;
  const all = H.daysBetween(a, e.ev.d);
  return all > 0 ? Math.max(0, Math.min(1, H.daysBetween(a, today) / all)) : 1;
}
/** the steps the phone shows for a week, not done, by day: this week also has every late one */
export function phoneSteps(e, { week, thisWeek, today }) {
  return weekSteps(e, { week, thisWeek, today })
    .filter((t) => t.state !== 'done')
    .map((t, i) => [t, i])
    .sort((x, y) => x[0].date.localeCompare(y[0].date) || x[1] - y[1])
    .map(([t]) => t);
}
const ARROW = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${d}"/></svg>`;

/** rows a phone list shows before "Show all" (MINIMALISM-GUIDE section 3: 5 to 7) */
export const PHONE_ROWS = 6;
/** the whole phone Event: ui { week, all } (the Monday shown; all: every row, not the first PHONE_ROWS). canEdit draws
 *  Done, the swipe and New step. */
export function phoneEventHtml(m, e, ui, canEdit) {
  need();
  const ev = e.ev;
  const thisWeek = monOf(m.today);
  const range = eventRange(ev);
  const w = Math.round(H.daysBetween(range.start, ui.week) / 7);
  const now = T.nowLine(e.phases, m.today);
  const phase = now.text
    ? `<button type="button" class="hk-pe-ph" data-pe="plan" aria-haspopup="dialog" aria-label="${esc(`The plan. ${now.kind === 'now' ? '' : 'Next: '}${now.text}. Open the plan`)}"><span>${esc(now.text)}</span><span class="hk-pe-bar" aria-hidden="true"><i style="width:${(planFrac(e, m.today) * 100).toFixed(1)}%"></i></span></button>`
    : '';
  const isNow = ui.week === thisWeek;
  const lab = isNow ? 'This week' : `Week of ${H.fmt(ui.week)}`;
  const wk = `<div class="hk-pe-wk" data-pe-wk>${w > 0 ? `<button type="button" class="hk-pe-arr" data-pewk="-1" aria-label="Week before">${ARROW('m15 6-6 6 6 6')}</button>` : '<span class="hk-pe-arr" aria-hidden="true"></span>'}<p class="hk-pe-lab" aria-live="polite">${esc(lab)}</p>${w < range.weeks - 1 ? `<button type="button" class="hk-pe-arr" data-pewk="1" aria-label="Week after">${ARROW('m9 6 6 6-6 6')}</button>` : '<span class="hk-pe-arr" aria-hidden="true"></span>'}</div>`;
  const left = phoneSteps(e, { week: ui.week, thisWeek, today: m.today });
  const first = isNow ? left[0] : null;
  const rest = first ? left.slice(1) : left;
  const who = (t) => (t.who && t.who.length ? listOf(t.who) : 'Nobody yet');
  const card = first
    ? `<div class="hk-pe-card" data-pk="${esc(first.id)}"><p class="hk-pe-k"><span>Next</span><span>${esc(first.state === 'over' ? `Late since ${H.fmt(first.date)}` : first.state === 'today' ? 'Today' : H.fmt(first.date))}</span></p><h2 class="hk-pe-ct"><button type="button" class="hk-pe-open" data-pstep="${esc(first.id)}" aria-haspopup="dialog">${esc(first.title)}</button></h2><p class="hk-pe-who">${esc(who(first))}</p>${canEdit ? `<button type="button" class="p-button p-button-primary hk-pe-done" data-pdone="${esc(first.id)}">Done</button>` : ''}</div>`
    : '';
  const empty = !left.length ? `<p class="hk-pe-none">${isNow ? 'All done this week' : 'Nothing planned that week'}</p>` : '';
  const fold = !ui.all && rest.length > PHONE_ROWS + 1;
  const rows = (fold ? rest.slice(0, PHONE_ROWS) : rest)
    .map((t) => `<li class="hk-pe-row${t.state === 'over' ? ' late' : ''}" data-pk="${esc(t.id)}"><button type="button" class="hk-pe-rb" data-pstep="${esc(t.id)}" aria-haspopup="dialog" aria-label="${esc(`${t.title}, ${t.state === 'over' ? `late since ${H.fmt(t.date)}` : H.fmt(t.date)}`)}"><span class="t">${esc(t.title)}</span><span class="d">${esc(phoneDay(t))}</span></button></li>`)
    .join('');
  const more = fold ? `<li class="hk-pe-add"><button type="button" class="hk-pe-rb" data-pmore="1"><span class="t">${esc(`Show all ${rest.length}`)}</span></button></li>` : '';
  const add = canEdit ? '<li class="hk-pe-add"><button type="button" class="hk-pe-rb" data-pnew="1"><span class="t">New step</span></button></li>' : '';
  const list = rows || add ? `<ul class="hk-pe-list">${rows}${more}${add}</ul>` : '';
  return `<div class="hk-pe" id="hk-pe">
    <h1 class="hk-pe-t"><button type="button" data-pe="event" aria-haspopup="dialog" aria-label="${esc(`${ev.name}. Change event, see the team`)}">${esc(ev.name)}</button></h1>
    <p class="hk-pe-q">${esc(`${ev.city}, ${H.fmt(ev.d)}, ${when(e.n)}`)}</p>
    ${phase}${wk}${card}${empty}${list}</div>`;
}

/** the sheet a tap on the title opens: the events to switch to, then the team */
export function phoneEventSheetHtml(m, e) {
  need();
  const evs = m.items
    .map((x) => `<li><button type="button" class="hk-ps-r" data-pev="${esc(x.ev.id)}" aria-current="${x.ev.id === e.ev.id}"><span><b>${esc(x.ev.name)}</b><small>${esc(`${x.ev.city}, ${H.fmt(x.ev.d)}`)}</small></span>${x.ev.id === e.ev.id ? `<i class="hk-ps-on">${ARROW('m5 12.5 4.5 4.5L19 7.5')}</i>` : ''}</button></li>`)
    .join('');
  const ev = e.ev;
  const team = rolesNeeded(ev)
    .map((r) => `<li class="hk-ps-i"><span>${esc(r)}</span><em${person(ev, r) ? '' : ' class="no"'}>${esc(person(ev, r) || 'Nobody yet')}</em></li>`)
    .join('');
  return `<ul class="hk-ps-g">${evs}</ul><p class="hk-ps-h">Team</p><ul class="hk-ps-g">${team}</ul>`;
}

/** the plan sheet: the checks not met said once on top, then the phases and checks */
export function phonePlanSheetHtml(e, today, canEdit) {
  need();
  const { ph, gates } = planRows(e, today);
  const miss = e.gates.filter((g) => g.state === 'miss').length;
  return `${miss ? `<p class="hk-ps-q">${esc(plural(miss, 'check') + ' not met')}</p>` : ''}<ul class="hk-ps-g hk-pdet-l">${ph.join('')}${gates.join('')}</ul>${canEdit ? '<p class="hk-ps-f">Change the phases and checks on a computer.</p>' : ''}`;
}

/** the step sheet: who and when, Why it matters, then the actions (Remove last, in red) */
export function phoneStepSheetHtml(e, t, canEdit) {
  need();
  const who = t.who && t.who.length ? `${listOf(t.who)}, ${lower(t.role)}` : `${t.role}, nobody yet`;
  const day = t.state === 'over' ? `Late since ${H.fmt(t.date)}` : whenText({ start: t.date, end: T.okIso(t.end) ? t.end : null, time: t.at || '' });
  const why = whyOf(t);
  const acts = canEdit
    ? `<ul class="hk-ps-g">${[['done', t.done ? 'Mark not done' : 'Mark done'], ['assign', 'Assign people'], ['when', 'Change date']].map(([k, l]) => `<li><button type="button" class="hk-ps-r" data-pact="${k}">${esc(l)}</button></li>`).join('')}<li><button type="button" class="hk-ps-r danger" data-pact="rm">Remove</button></li></ul>`
    : '';
  return `<p class="hk-ps-q">${esc(who)}</p><p class="hk-ps-q">${esc(day)}</p>${why ? `<p class="hk-ps-h">Why it matters</p><p class="hk-ps-p">${esc(why)}</p>` : ''}${acts}`;
}

/** the New step sheet: one field and Add */
export function phoneNewStepHtml() {
  need();
  return `<form class="hk-ps-new" data-pnewf><input class="hk-ps-in" maxlength="${LIMITS.step}" placeholder="New step" aria-label="New step" autocomplete="off" enterkeyhint="done"><button type="submit" class="hk-ps-add">Add</button></form>`;
}

export function teamPopHtml(e) {
  need();
  const ev = e.ev;
  const roles = rolesNeeded(ev);
  return `<dl>${roles.map((r) => `<dt>${esc(r)}</dt><dd class="${person(ev, r) ? '' : 'no'}">${esc(person(ev, r) || 'Nobody yet')}</dd>`).join('')}</dl><p class="ln">Modules on: ${esc(listOf(H.MODULES.filter((x) => (ev.modules || []).includes(x.key)).map((x) => x.name)))}</p>`;
}

export function gatePopHtml(e, key) {
  need();
  const g = e.gates.find((x) => x.key === key);
  if (!g) return '';
  return `<p class="pt">${esc(g.name)} gate, ${esc(H.fmt(g.date))}</p><p class="pq">${esc(g.needs)}.</p>${g.state === 'miss' ? `<p class="pq">Not met: ${esc(g.bad.map((c) => lower(c.text)).join(', '))}.</p>` : ''}`;
}

// ---------- the Pipeline view ----------

/** the one line under the Pipeline title: the calendar rules that are broken, or '' */
export function brokenRules(m) {
  const noPartner = [...new Set(m.events.filter((ev) => !ev.venue).map((ev) => ev.city))];
  return [...new Set(m.events.flatMap((ev) => H.clashes(ev, m.events))), ...(noPartner.length ? [`${listOf(noPartner)} has no venue partner yet`] : [])];
}

export function renderPipeline(m) {
  need();
  const { start, weeks } = allRange(m);
  const N = weeks * 7;
  const lanes = m.items
    .map((e) => {
      const t = nextOf(e);
      const over = overOf(e).length;
      let after = '';
      if (t) {
        const x = ((Math.max(0, Math.min(N - 1, H.daysBetween(start, t.date))) + 0.5) / N) * 100;
        const who = person(e.ev, t.role) || t.role;
        const q = t.state === 'over' ? `${who}, was due ${H.fmt(t.date)}` : t.state === 'today' ? `${who}, today` : `${who}, ${H.fmt(t.date)}`;
        after = `<div class="nx"><i class="stem" style="left:${x.toFixed(3)}%"></i><button type="button" class="next" data-open="${esc(e.ev.id)}" data-ctx="event" style="--x:${x.toFixed(3)}%" aria-label="${esc('Open ' + e.ev.name)}">${avsHtml(person(e.ev, t.role))}<span class="tx"><span class="t" title="${esc(t.title)}">${esc(t.title)}</span><span class="q" title="${esc(q)}">${esc(q)}</span></span>${over ? `<span class="re need">${over} late</span>` : ''}</button></div>`;
      }
      return laneHtml(e, { mode: 'stages', slot: true, cur: e.stage, gates: 'on', open: true, after }, start, N);
    })
    .join('');
  const broken = brokenRules(m);
  return `<div class="hk-head"><div><h1 class="hk-h1">Hackathons</h1>${broken.length ? `<p class="hk-sub">${esc(broken.join('. '))}.</p>` : ''}</div></div>${stripHtml({ start, weeks, lanes, label: 'All events by date', cls: 'named pl', today: m.today })}${pipelineListHtml(m)}`;
}

/** The pipeline on a phone (760 px and under; hackathons.css shows it there and the strip above it): one row per event,
 * the name and its date, the city and stage, the next step and who does it (crimson when late), the next check.
 * A tap opens the event, as the lane does; the long press and swipe give the lane's menu. */
export function pipelineListHtml(m) {
  need();
  const rows = m.items
    .map((e) => {
      const t = nextOf(e);
      const who = t ? person(e.ev, t.role) || t.role : '';
      const step = t ? `${t.title}, ${who ? `${who}, ` : ''}${t.state === 'over' ? `was due ${H.fmt(t.date)}` : t.state === 'today' ? 'today' : H.fmt(t.date)}` : 'Nothing waiting';
      const g = (e.gates || []).find((x) => x.state !== 'done');
      const gate = g ? `${g.name} check, ${H.fmt(g.date)}${g.state === 'miss' ? ', not met' : ''}` : '';
      const late = overOf(e).length;
      return `<li><button type="button" class="hk-pr" data-open="${esc(e.ev.id)}" data-ctx="event" aria-label="${esc(`Open ${e.ev.name}`)}"><span class="hk-pr-t"><b>${esc(e.ev.name)}</b><span class="hk-pr-e">${esc(H.fmt(e.ev.d))}</span></span><span class="hk-pr-q">${esc([e.ev.city, stageName(e.stage)].filter(Boolean).join(', '))}</span><span class="hk-pr-q${t?.state === 'over' ? ' late' : ''}" title="${esc(`${step}${late > 1 ? `, ${late} late` : ''}`)}">${esc(step)}${late > 1 ? esc(`, ${late} late`) : ''}</span>${gate ? `<span class="hk-pr-q${g.state === 'miss' ? ' late' : ''}">${esc(gate)}</span>` : ''}</button></li>`;
    })
    .join('');
  return `<ul class="hk-plist" aria-label="All events by date">${rows}</ul>`;
}

// ---------- the New event view ----------

/** the form, drawn once: the sentence, the chips, the holder of the strip, the verdict. d: the draft. */
export function renderNew(m, d, { canCreate = false } = {}) {
  need();
  const cities = citiesOf(m);
  return `<p class="hk-sent">Run <input class="fld" id="hk-fname" maxlength="${LIMITS.name}" aria-label="Name" autocomplete="off" value="${esc(d.name)}"> on <button type="button" class="fld" id="hk-dbtn" aria-label="Date" aria-haspopup="dialog">${esc(fmtY(d.d))}</button>, ${selectHtml({ id: 'hk-fcity', cls: 'fld', label: 'City', value: d.city, options: cities.map((c) => [c, c]), custom: { label: 'Other place...', placeholder: 'Type a city' } })}</p>
    <p class="hk-sent2">It is ${selectHtml({ id: 'hk-ftype', cls: 'fld', label: 'Type', value: d.type, options: H.TYPES.map((t) => [t.key, lower(t.name)]) })} for ${selectHtml({ id: 'hk-fsize', cls: 'fld', label: 'Size', value: d.size, options: H.SIZES.map((s) => [s.key, lower(s.rsvps)]) })} people. Owner <input class="fld" id="hk-fowner" maxlength="${LIMITS.person}" placeholder="a name" aria-label="Event owner" autocomplete="off" value="${esc(d.owner)}">, on-site lead <input class="fld" id="hk-fonsite" maxlength="${LIMITS.person}" placeholder="a name" aria-label="On-site lead" autocomplete="off" value="${esc(d.onsite)}"></p>
    <div class="hk-chips" id="hk-fmods"><span>With</span>${H.MODULES.map((x) => `<button type="button" class="chip" data-m="${esc(x.key)}" aria-pressed="${d.modules.includes(x.key)}" title="${esc(x.adds)}">${esc(x.name)}</button>`).join('')}</div>
    <div id="hk-nstrip"></div>
    <div class="hk-verdict"><p id="hk-nsay" aria-live="polite"></p>${canCreate ? '<button type="button" class="p-button" id="hk-create"></button>' : ''}</div>`;
}

/** what the New event view shows for a draft: the strip pieces, the verdict and the button's word */
export function newPlan(m, d) {
  need();
  const ev = { id: 'new', ...d, venue: '' };
  const tasks = H.tasksFor(ev);
  const gates = gateView(ev, m.events, m.today, true);
  const bad = gates[0].bad.map((c) => c.text);
  const late = tasks.filter((x) => x.date < m.today).length;
  if (late && ev.d >= m.today) bad.push(`${plural(late, 'task')} would start late`);
  const hits = clashIds(ev, m.events);
  let start = monOf(H.addDays(m.today, -7));
  if (H.daysBetween(start, ev.d) + 7 > NEW_WEEKS * 7) start = monOf(H.addDays(ev.d, -(NEW_WEEKS - 2) * 7));
  const N = NEW_WEEKS * 7;
  const e = { ev: { ...ev, name: d.name || 'New event' }, tasks: [], gates: gates.map((g) => ({ ...g, state: 'todo' })) };
  const laneNew = laneHtml(e, { mode: 'stages', gates: 'below', cls: hits.length ? 'hit touch' : '' }, start, N);
  const others = [...m.items]
    .sort((a, b) => hits.includes(a.ev.id) - hits.includes(b.ev.id) || a.ev.d.localeCompare(b.ev.d))
    .map((x) => laneHtml(x, { mode: 'one', thin: true, cls: hits.includes(x.ev.id) ? 'hit' : '' }, start, N))
    .join('');
  const ok = !bad.length;
  const say = ok
    ? `<b>Good to go.</b> ${esc(plural(tasks.length, 'task'))}, ${esc(H.fmt(tasks[0].date))} to ${esc(H.fmt(tasks[tasks.length - 1].date))}.`
    : `<b class="need">Not ready to go.</b> ${esc(bad.join('. '))}.`;
  return { start, hits, laneNew, others, sig: start + '|' + hits.join(), ok, bad, say, button: ok ? 'Create event' : 'Save draft', tasks: tasks.length, strip: stripHtml({ start, weeks: NEW_WEEKS, lanes: others + laneNew, pick: true, label: 'The plan beside the other events', today: m.today }) };
}

// ---------- the Weekly sync view ----------

/** the agenda of a week: late steps, gates, events, one lesson, the open decisions. Each is a row of the sheet. */
export function agenda(m, mon) {
  need();
  const sun = H.addDays(mon, 6);
  const now = mon === monOf(m.today);
  const inWeek = (d) => d >= mon && d <= sun;
  const out = [];
  const where = (e) => `${e.ev.name}, ${e.ev.city}`;
  if (now) {
    m.items.forEach((e) => {
      const o = overOf(e);
      if (o.length) out.push({ kick: 'Overdue', short: where(e), title: `${plural(o.length, 'task')} ${o.length === 1 ? 'is' : 'are'} late`, why: `The oldest: ${lower(o[0].title)}, due ${H.fmt(o[0].date)}.`, openEvent: e.ev.id });
    });
  }
  m.items.forEach((e) =>
    e.gates.forEach((g) => {
      if (now && g.state === 'miss') out.push({ kick: 'Gate', short: where(e), title: `${g.name} gate is not met`, why: `${g.bad.map((c) => c.text).join('. ')}.`, openEvent: e.ev.id });
      else if (inWeek(g.date) && g.state !== 'miss') out.push({ kick: 'Gate', short: 'Gate', title: `${g.name} gate, ${H.fmt(g.date)}`, meta: where(e), why: `${g.needs}.`, openEvent: e.ev.id });
    }),
  );
  m.items.forEach((e) => {
    if (inWeek(e.ev.d)) out.push({ kick: 'Event', short: 'Event', title: `${e.ev.name} runs ${H.fmt(e.ev.d)}`, meta: e.ev.city, why: 'Morning blast at 8:00 am, check-in at 9:45 am.', openEvent: e.ev.id });
    else if (e.tasks.some((t) => t.stage === 'close' && inWeek(t.date))) out.push({ kick: 'Event', short: 'Event', title: `${e.ev.name} closes ${H.fmt(H.addDays(e.ev.d, 3))}`, meta: e.ev.city, why: 'Report to Apart, the photo album, the numbers and 3 lessons.', openEvent: e.ev.id });
  });
  out.push({
    kick: 'Playbook',
    short: 'Playbook',
    title: 'One lesson for the playbook',
    why: 'Write it in one line and say where it goes.',
    extra: `<input id="hk-lesson" maxlength="${LIMITS.lesson}" placeholder="The lesson" aria-label="Lesson" autocomplete="off">${selectHtml({ cls: 'hk-goes', label: 'Goes into', value: `${H.STAGES[0]?.name || ''} stage`, options: [...H.STAGES.map((s) => `${s.name} stage`), ...H.MODULES.map((x) => `${x.name} module`), 'A new module'].map((t) => [t, t]) })}`,
  });
  H.OPEN.forEach((o) => out.push({ kick: 'Open decision', short: 'Decision', title: o }));
  return out.map((it, i) => ({ ...it, key: `a${i}`, done: false }));
}

export function syncLabel(n, now, mon) {
  return !n ? 'All talked through' : now ? `${n} to talk through this week` : `${n} to talk through, week of ${esc(H.fmt(mon))}`;
}
export const syncSub = (mon) => `${H.fmt(mon)} to ${H.fmt(H.addDays(mon, 6))}`;

/** the sheet of the Weekly sync for a week. done: the keys ticked so far. */
export function syncSheetHtml(m, mon, doneKeys = new Set(), openKey = null, tick = true) {
  const now = mon === monOf(m.today);
  const items = agenda(m, mon).map((it) => ({ ...it, done: doneKeys.has(it.key) }));
  const n = items.filter((it) => !it.done).length;
  return {
    items,
    html: sheetHtml({
      items,
      labelHtml: syncLabel(n, now, mon),
      openKey: openKey == null ? (items.find((it) => !it.done) || {}).key : openKey,
      tick,
      emptyHtml: `<h2 class="big">That is the sync</h2><p class="why">Everything for the week has been talked through.</p><div class="acts">${now ? '' : '<button type="button" class="p-button" data-wk="0">Back to this week</button>'}</div>`,
    }),
  };
}

export function renderSync(m, ui, tick = true) {
  need();
  const { start, weeks } = allRange(m);
  const w = Math.max(0, Math.min(weeks - 1, H.daysBetween(start, ui.syncWeek) / 7));
  const lanes = m.items.map((e) => laneHtml(e, { mode: 'name', slot: true, cur: e.stage, thin: true }, start, weeks * 7)).join('');
  return `<div class="hk-head"><div><h1 class="hk-h1">Weekly sync</h1><p class="hk-sub" id="hk-syncsub">${esc(syncSub(H.addDays(start, w * 7)))}</p></div></div>
    ${stripHtml({ start, weeks, lanes, lens: w, pick: true, label: 'Pick the week', cls: 'named', today: m.today })}<div class="hk-pplan">${weekStepsHtml('syncstep')}</div><div class="hk-focus" id="hk-syfocus">${syncSheetHtml(m, H.addDays(start, w * 7), ui.syncDone || new Set(), null, tick).html}</div>`;
}

// ---------- the states of the page ----------

export function renderLoading() {
  return '<div class="ax-inner hk-state" aria-busy="true"><h1 class="vh">Hackathons</h1><p class="ax-group ax-empty" role="status">Loading</p></div>';
}
/** live, no events: the plain words, and no control that needs a store */
export function renderEmptyLive() {
  return '<div class="ax-inner hk-state"><h1 class="vh">Hackathons</h1><div class="ax-group ax-empty"><p>Nothing here yet. No hackathons are stored in the app.</p><p class="hk-q">Events will come from Luma once it is connected, and their steps once there is a place to keep them.</p></div></div>';
}
export function renderMessage(text, retry = false) {
  need();
  return `<div class="ax-inner hk-state"><h1 class="vh">Hackathons</h1><div class="ax-group ax-empty" role="alert"><p>${esc(text)}</p>${retry ? '<button type="button" class="p-button hk-retry" data-retry>Try again</button>' : ''}</div></div>`;
}
export function flashHtml(text, undo) {
  need();
  return `<span>${esc(text)}</span>${undo ? '<button type="button">Undo</button>' : ''}`;
}
