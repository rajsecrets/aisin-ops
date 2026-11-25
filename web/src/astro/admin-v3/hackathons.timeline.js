// The new Admin (v3), Hackathons: the timeline the owner sets (mockups/m5-hackathon, PLAN-R3.md, approved 24 Nov 2026).
// Pure: no DOM, no clock. Dates are 'YYYY-MM-DD'. A phase is { id, name, a, b } with a and b its first and last day.
//
// The rules, in plain words:
//   - An event with no phases of its own uses the usual ones, counted back from the event day (the playbook's spans).
//   - Phases never overlap. A drag stops at the next phase; a phase is at least one day long.
//   - Moving a whole phase moves the steps inside it by the same days. Changing only its length moves no step.
//   - Gates (Go, Booked, Ready, or one the owner adds) sit on one day each, and can be moved or removed.
import * as H from './hackathons.playbook.js';

export const NAME_MAX = 40;
export const okIso = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && H.addDays(v, 0) === v;
const okPid = (v) => typeof v === 'string' && /^[a-z0-9][a-z0-9_-]{0,31}$/i.test(v) && v !== '__proto__' && v !== 'constructor' && v !== 'prototype';
export const cleanName = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);

const TYPES_FROM = (ev) => (H.TYPES.find((t) => t.key === ev.type) || H.TYPES[0]).from;

/** The playbook's phases for an event, as the owner's "Use the usual phases" fills them in. */
export function usualPhases(ev) {
  const from = TYPES_FROM(ev);
  const spans = [
    ['intake', from, -29],
    ['setup', Math.max(from, -28), -22],
    ['launch', Math.max(from, -21), -1],
    ['submit', 1, 1],
    ['close', 2, 3],
  ].filter(([, a, b]) => a <= b);
  const name = (k) => (H.STAGES.find((s) => s.key === k) || { name: k }).name;
  return spans.map(([id, a, b]) => ({ id, name: name(id), a: H.addDays(ev.d, a), b: H.addDays(ev.d, b) }));
}

/** Only phases that make sense: a good id, a name, a start not after the end; sorted by start, no overlap kept. */
export function cleanPhases(list) {
  const seen = new Set();
  const ok = (Array.isArray(list) ? list : [])
    .filter((p) => p && okPid(p.id) && okIso(p.a) && okIso(p.b) && p.a <= p.b && !seen.has(p.id) && seen.add(p.id))
    .map((p) => ({ id: p.id, name: cleanName(p.name) || 'Phase', a: p.a, b: p.b }))
    .sort((x, y) => x.a.localeCompare(y.a));
  const out = [];
  for (const p of ok) if (!out.length || p.a > out[out.length - 1].b) out.push(p);
  return out;
}

/** The phases an event shows: its own when it has a list (an empty list means "not set up yet"), else the usual ones. */
export const hasOwnPhases = (ev) => Array.isArray(ev?.phases);
export const phasesOf = (ev) => (hasOwnPhases(ev) ? cleanPhases(ev.phases) : usualPhases(ev));

/** The phase a day falls in, or null. */
export const phaseOn = (phases, iso) => phases.find((p) => p.a <= iso && iso <= p.b) || null;

const idx = (phases, id) => phases.findIndex((p) => p.id === id);
const days = (a, b) => H.daysBetween(a, b);

/** How far a phase may move: [least, most] days, so it never runs into its neighbours. */
export function moveRoom(phases, id) {
  const i = idx(phases, id);
  if (i < 0) return [0, 0];
  const p = phases[i];
  const prev = phases[i - 1];
  const next = phases[i + 1];
  const lo = prev ? days(p.a, H.addDays(prev.b, 1)) : -3650;
  const hi = next ? days(p.b, H.addDays(next.a, -1)) : 3650;
  return [Math.min(0, lo), Math.max(0, hi)];
}

const clamp = (n, [lo, hi]) => Math.max(lo, Math.min(hi, n));

/** Move a whole phase by delta days (stopped at its neighbours). Returns { phases, by } with the days it really moved. */
export function movePhase(phases, id, delta) {
  const i = idx(phases, id);
  if (i < 0) return { phases, by: 0 };
  const by = clamp(Math.round(delta) || 0, moveRoom(phases, id));
  if (!by) return { phases, by: 0 };
  const out = phases.map((p, j) => (j === i ? { ...p, a: H.addDays(p.a, by), b: H.addDays(p.b, by) } : p));
  return { phases: out, by };
}

/** Move one end of a phase ('a' the start, 'b' the end) by delta days. At least one day long; never into a neighbour. */
export function resizePhase(phases, id, edge, delta) {
  const i = idx(phases, id);
  if (i < 0 || (edge !== 'a' && edge !== 'b')) return { phases, by: 0 };
  const p = phases[i];
  const d = Math.round(delta) || 0;
  let by = 0;
  if (edge === 'a') {
    const prev = phases[i - 1];
    const lo = prev ? days(p.a, H.addDays(prev.b, 1)) : -3650;
    const hi = days(p.a, p.b);
    by = clamp(d, [Math.min(0, lo), Math.max(0, hi)]);
  } else {
    const next = phases[i + 1];
    const lo = days(p.b, p.a);
    const hi = next ? days(p.b, H.addDays(next.a, -1)) : 3650;
    by = clamp(d, [Math.min(0, lo), Math.max(0, hi)]);
  }
  if (!by) return { phases, by: 0 };
  const out = phases.map((q, j) => (j === i ? { ...q, [edge]: H.addDays(q[edge], by) } : q));
  return { phases: out, by };
}

/** Set a phase's first and last day exactly (the date picker). Refused (null) when it would overlap another phase. */
export function setPhaseDays(phases, id, a, b) {
  const i = idx(phases, id);
  if (i < 0 || !okIso(a)) return null;
  const end = okIso(b) && b >= a ? b : a;
  if (phases.some((p, j) => j !== i && p.a <= end && a <= p.b)) return null;
  return cleanPhases(phases.map((p, j) => (j === i ? { ...p, a, b: end } : p)));
}

export const renamePhase = (phases, id, name) => (cleanName(name) ? phases.map((p) => (p.id === id ? { ...p, name: cleanName(name) } : p)) : phases);
export const removePhase = (phases, id) => phases.filter((p) => p.id !== id);

/** A new id no phase has. */
export function newPhaseId(phases) {
  let n = 1;
  while (phases.some((p) => p.id === `p${n}`)) n++;
  return `p${n}`;
}

/**
 * Add a phase on a day, or (no day) after the last one. It takes the free days around that day, up to 7, and never
 * overlaps. Returns { phases, id } or null when the day is already inside a phase.
 */
export function addPhase(phases, { day = null, name = 'New phase', len = 7 } = {}) {
  let a = day;
  if (!okIso(a)) a = phases.length ? H.addDays(phases[phases.length - 1].b, 1) : null;
  if (!okIso(a) || phaseOn(phases, a)) return null;
  const next = phases.find((p) => p.a > a);
  let b = H.addDays(a, Math.max(1, len) - 1);
  if (next && b >= next.a) b = H.addDays(next.a, -1);
  const id = newPhaseId(phases);
  return { phases: cleanPhases([...phases, { id, name: cleanName(name) || 'New phase', a, b }]), id };
}

/** Steps inside the phase (by their first day) moved by `by` days; their end day moves too. Others unchanged. */
export function followSteps(steps, phase, by) {
  if (!by || !phase) return steps.map((t) => ({ ...t }));
  return steps.map((t) => {
    if (!(t.date >= phase.a && t.date <= phase.b)) return { ...t };
    const out = { ...t, date: H.addDays(t.date, by) };
    if (okIso(t.end)) out.end = H.addDays(t.end, by);
    return out;
  });
}

/** The ids of the steps a whole-phase move would carry. */
export const stepsInside = (steps, phase) => (phase ? steps.filter((t) => t.date >= phase.a && t.date <= phase.b).map((t) => t.id) : []);

// ---------- gates ----------

const GATE_NAME_MAX = 24;
/** The gates an event shows: its own list when it has one, else the playbook's. Each { key, name, date, own? }. */
export function gatesOfEv(ev) {
  const base = H.gatesFor(ev);
  if (!Array.isArray(ev?.gates)) return base.map((g) => ({ ...g }));
  const seen = new Set();
  return ev.gates
    .filter((g) => g && okPid(g.key) && okIso(g.date) && !seen.has(g.key) && seen.add(g.key))
    .map((g) => {
      const b = base.find((x) => x.key === g.key);
      return b ? { ...b, date: g.date } : { key: g.key, name: cleanName(g.name).slice(0, GATE_NAME_MAX) || 'Gate', needs: 'A check the owner set', date: g.date, own: true };
    })
    .sort((x, y) => x.date.localeCompare(y.date));
}
/** The plain list an event stores for its gates. */
export const gatesToStore = (gates) => gates.map((g) => (g.own ? { key: g.key, name: g.name, date: g.date } : { key: g.key, date: g.date }));
export const moveGate = (gates, key, date) => (okIso(date) ? gates.map((g) => (g.key === key ? { ...g, date } : g)).sort((x, y) => x.date.localeCompare(y.date)) : gates);
export const removeGate = (gates, key) => gates.filter((g) => g.key !== key);
export function addGate(gates, date, name = 'Check') {
  if (!okIso(date)) return gates;
  let n = 1;
  while (gates.some((g) => g.key === `g${n}`)) n++;
  return [...gates, { key: `g${n}`, name: cleanName(name).slice(0, GATE_NAME_MAX) || 'Check', needs: 'A check the owner set', date, own: true }].sort((x, y) => x.date.localeCompare(y.date));
}

// ---------- the range the strip shows ----------

/** The Monday the strip starts on and its weeks: every phase, gate and the event day, with a few days after. */
export function rangeOf(ev, phases, gates) {
  const mon = (iso) => H.addDays(iso, -((new Date(iso + 'T00:00Z').getUTCDay() + 6) % 7));
  const all = [ev.d, H.addDays(ev.d, 3), ...phases.flatMap((p) => [p.a, p.b]), ...gates.map((g) => g.date)].filter(okIso).sort();
  const start = mon(all[0]);
  const end = all[all.length - 1];
  return { start, weeks: Math.max(1, Math.ceil((H.daysBetween(start, end) + 1) / 7)) };
}

/** "Now: Launch and fill, until Fri 27 Nov", or the next one, or '' */
export function nowLine(phases, today) {
  const p = phaseOn(phases, today);
  if (p) return { kind: 'now', phase: p, text: `${p.name}, until ${H.fmt(p.b)}` };
  const n = phases.find((x) => x.a > today);
  if (n) return { kind: 'next', phase: n, text: `${n.name}, from ${H.fmt(n.a)}` };
  return { kind: 'none', phase: null, text: '' };
}

// ---------- the event day from Luma (SYSTEM-MAP gap 2, night task 13) ----------
// Luma is the source of truth for event dates: when Luma data is present, the event day is read from it, never typed
// here. A Luma event is the shape /api/luma-events gives ({ name, start, timezone, url }). The match: the event's own
// Luma address (ev.luma) first, else the same name (case and spaces ignored). The day is the start's date in the
// event's time zone (India when Luma gives none). No match, or a start that is not a date, leaves the event as it is.
const sameName = (a, b) => String(a ?? '').replace(/\s+/g, ' ').trim().toLowerCase() === String(b ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
const httpsUrl = (u) => { try { const x = new URL(String(u ?? '')); return x.protocol === 'https:' ? x.origin + x.pathname.replace(/\/+$/, '') : ''; } catch { return ''; } };
export function dayIn(start, tz = 'Asia/Kolkata') {
  const t = new Date(String(start ?? ''));
  if (!String(start ?? '') || Number.isNaN(+t)) return '';
  const fmt = (zone) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
  let d = '';
  try { d = fmt(tz || 'Asia/Kolkata'); } catch { d = fmt('Asia/Kolkata'); }
  return okIso(d) ? d : '';
}
export function lumaOf(ev, luma) {
  const list = Array.isArray(luma) ? luma.filter((l) => l && typeof l === 'object') : [];
  const own = httpsUrl(ev?.luma);
  return (own && list.find((l) => httpsUrl(l.url) === own)) || (ev?.name && list.find((l) => sameName(l.name, ev.name))) || null;
}
/** The events with their day read from Luma where Luma has them (dFrom: 'luma'); the rest unchanged. */
export function withLuma(events, luma) {
  return (Array.isArray(events) ? events : []).map((ev) => {
    const l = lumaOf(ev, luma);
    const d = l ? dayIn(l.start, l.timezone) : '';
    return d ? { ...ev, d, dFrom: 'luma' } : ev;
  });
}
