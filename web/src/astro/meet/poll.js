// Meet: the poll and the booking page, as pure logic (no DOM, no clock reads). Used by the Admin's Calendar
// (admin-v3/calendar.*) and the guest pages (meet/answer, meet/book). Ported from Focus Dial (read only copy):
//   web/src/meet/meetTime.js    pollSlots, rankTimes
//   web/src/meet/resultsLib.js  heatLevel, freeCounts, slotWho, bestDetail (bestLines), autoSlots, changeCount, paint
//   web/src/meet/fmt.js         statusOf, pollBody checks (pollProblem)
//   server/src/meet/*.ts        the limits: 60 answers, 31 dates, title 100, name 60, a 14 character code
//
// A poll: { id, code, title, dates: ['YYYY-MM-DD'], startMin, endMin, stepMin: 30, lengthMin: 30 | 60, zone,
//   owner: { name, uid }, status: 'open' | 'booked' | 'closed', booked: { start, end, eventId } | null,
//   me: { mode: 'auto' | 'manual', slots: Set | null }, answers: [{ id, name, zone, at, slots: Set }] }
// A person, for ranking: { id, name, zone, slots: Set of slot instants }.

import { MIN, cityOf, dayWords, timeWords, spanOf, andJ, isDayFor, localToUtc, localParts, kp, merge, addDays, isKey, cleanZone } from './time.js';

export const LIMITS = Object.freeze({ answers: 60, dates: 31, title: 100, name: 60, lengths: [30, 60], step: 30 });
export const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
export const CODE_RE = /^[A-HJ-NP-Za-km-z2-9]{14}$/;

/** A 14 character code from 14 random numbers in 0..255 (crypto.getRandomValues in the browser, randomBytes on the server). */
export function newCode(bytes) {
  return Array.from(bytes || [], (b) => CODE_CHARS[b % CODE_CHARS.length]).join('').slice(0, 14);
}

/** Every slot instant of a poll, sorted (a clock change gap is left out). */
export function pollSlots(p) {
  const out = new Set();
  for (const date of p.dates) for (let m = p.startMin; m + p.stepMin <= p.endMin; m += p.stepMin) {
    const t = localToUtc(p.zone, date, m);
    if (t !== null) out.add(t);
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * The best times: more people free first; with the same count, a time that is day for everyone free; then earlier.
 * Each row: { start, end, free: [ids], notFree: [ids], night: [ids], dayForAll }.
 */
export function rankTimes(slots, stepMin, lengthMin, people, limit = 10) {
  const all = new Set(slots);
  const n = Math.max(1, Math.round(lengthMin / stepMin));
  const rows = [];
  for (const start of slots) {
    const cells = Array.from({ length: n }, (_, i) => start + i * stepMin * MIN);
    if (!cells.every((c) => all.has(c))) continue;
    const free = [];
    const notFree = [];
    const night = [];
    for (const p of people) {
      if (cells.every((c) => p.slots.has(c))) {
        free.push(p.id);
        if (!isDayFor(p.zone, start, lengthMin)) night.push(p.id);
      } else notFree.push(p.id);
    }
    if (!free.length) continue;
    rows.push({ start, end: start + lengthMin * MIN, free, notFree, night, dayForAll: !night.length });
  }
  rows.sort((a, b) => b.free.length - a.free.length || Number(b.dayForAll) - Number(a.dayForAll) || a.start - b.start);
  return rows.slice(0, limit);
}

/** Five ink steps: 0 nobody, 4 everyone. */
export function heatLevel(free, total) {
  if (!free || !total) return 0;
  if (free >= total) return 4;
  if (total <= 4) return Math.min(3, Math.max(1, Math.round((free * 4) / total)));
  return 1 + Math.floor((3 * (free - 1)) / (total - 1));
}
export const freeCounts = (people) => {
  const m = new Map();
  for (const p of people) for (const s of p.slots) m.set(s, (m.get(s) || 0) + 1);
  return m;
};
/** Paint one column from slot a to slot b: on adds, off removes. */
export function paintCol(mine, column, a, b, on) {
  const i = column.indexOf(a);
  const j = column.indexOf(b);
  const next = new Set(mine);
  if (i < 0 || j < 0) return next;
  for (let k = Math.min(i, j); k <= Math.max(i, j); k++) {
    if (on) next.add(column[k]);
    else next.delete(column[k]);
  }
  return next;
}
/** Automatic: every slot with nothing in the calendar (busy: [[start, end]] instants, never titles). */
export const autoSlots = (slots, busy, step) => slots.filter((t) => !busy.some(([a, b]) => a < t + step * MIN && b > t));
/** How many separate changes Manual has from Automatic (a run of touching slots counts once). */
export function changeCount(slots, auto, mine, stepMin) {
  const a = new Set(auto);
  const m = new Set(mine);
  let n = 0;
  let prev = null;
  for (const t of slots) {
    const diff = a.has(t) !== m.has(t);
    const joined = prev && prev.diff && t - prev.t === stepMin * MIN;
    if (diff && !joined) n++;
    prev = diff ? { t, diff } : null;
  }
  return n;
}

// ---------- a poll as people see it ----------
export const autoOf = (p, busy) => autoSlots(pollSlots(p), busy || [], p.stepMin);
export const mySlots = (p, busy) => (p.me?.mode === 'manual' && p.me.slots ? p.me.slots : new Set(autoOf(p, busy)));
export const peopleOf = (p, busy) => [{ id: 'owner', name: p.owner.name, zone: p.zone, slots: mySlots(p, busy), owner: true }, ...p.answers.map((a) => ({ ...a, owner: false }))];
export const bestOf = (p, busy, n = 3) => rankTimes(pollSlots(p), p.stepMin, p.lengthMin, peopleOf(p, busy), n);
export const answeredText = (p) => (p.answers.length ? `${p.answers.length + 1} answered` : 'Just you so far');

export function statusOf(p, busy) {
  if (p.status === 'booked' && p.booked) return { kind: 'booked', text: `Booked: ${dayWords(p.zone, p.booked.start)}, ${timeWords(p.zone, p.booked.start)}` };
  if (p.status === 'closed') return { kind: 'closed', text: 'Closed' };
  const b = p.answers.length ? bestOf(p, busy, 1)[0] : null;
  return { kind: 'open', text: b ? `Best so far: ${dayWords(p.zone, b.start)}, ${timeWords(p.zone, b.start)}` : 'No answers yet' };
}
/** One best time in words, each free person on their own clock: "4 pm for you and Zoya, 10:30 am for Dev". */
export function bestLines(people, b, me) {
  const name = (x) => (x.id === me ? 'you' : x.name);
  const groups = [];
  for (const x of [...people.filter((q) => q.id === me), ...people.filter((q) => q.id !== me)]) {
    if (!b.free.includes(x.id)) continue;
    const t = timeWords(x.zone, b.start);
    let g = groups.find((y) => y.t === t);
    if (!g) groups.push((g = { t, n: [] }));
    g.n.push(name(x));
  }
  const nf = people.filter((x) => b.notFree.includes(x.id));
  const night = people.filter((x) => b.night.includes(x.id));
  return {
    times: groups.map((g) => `${g.t} for ${andJ(g.n)}`).join(', '),
    night: night.length ? `Night for ${andJ(night.map(name))}` : '',
    notFree: nf.length ? `Not free: ${nf.map((x) => `${name(x)} (${timeWords(x.zone, b.start)})`).join(', ')}` : '',
  };
}
/** Who is free at one slot, each with their own place and time. */
export function slotWho(p, people, t) {
  const row = (x) => ({ id: x.id, name: x.name, owner: x.owner, local: `${cityOf(x.zone)}, ${timeWords(x.zone, t)}` });
  return { title: `${dayWords(p.zone, t)}, ${spanOf(p.zone, t, t + p.stepMin * MIN)}`, free: people.filter((x) => x.slots.has(t)).map(row), notFree: people.filter((x) => !x.slots.has(t)).map(row) };
}
/** Is a meeting at `at` made only of the poll's own slots (so making it books the poll)? */
export function inPoll(p, at) {
  const cells = new Set(pollSlots(p));
  return Array.from({ length: Math.max(1, p.lengthMin / p.stepMin) }, (_, i) => at + i * p.stepMin * MIN).every((c) => cells.has(c));
}

/** What is wrong with a new poll, in plain words, or ''. */
export function pollProblem(d, today) {
  const title = String(d?.title ?? '').trim();
  if (!title) return 'Give the poll a name';
  if (title.length > LIMITS.title) return `Keep the name under ${LIMITS.title} characters`;
  const dates = Array.isArray(d?.dates) ? d.dates : [];
  if (!dates.length) return 'Pick at least one date';
  if (dates.length > LIMITS.dates) return `Pick at most ${LIMITS.dates} dates`;
  if (dates.some((k) => !isKey(k) || (today && k < today))) return 'Pick dates from today on';
  if (!LIMITS.lengths.includes(d.lengthMin)) return 'Pick 30 minutes or 1 hour';
  if (!(d.startMin >= 0 && d.endMin <= 1440 && d.endMin - d.startMin >= d.lengthMin)) return 'The hours must be at least one meeting long';
  return '';
}
/** A guest's answer, cleaned: a name (60 at most, no markup), their zone, only the poll's own slots. Error text or the answer. */
export function cleanAnswer(p, raw) {
  const name = String(raw?.name ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, LIMITS.name);
  if (!name) return { error: 'Write your name' };
  if (p.status !== 'open') return { error: 'This poll is closed' };
  if (!raw?.id && p.answers.length >= LIMITS.answers) return { error: 'This poll has all the answers it can take' };
  const allowed = new Set(pollSlots(p));
  const slots = new Set([...(raw?.slots || [])].filter((s) => allowed.has(s)));
  return { name, zone: cleanZone(raw?.zone), slots };
}

// ---------- the booking page ----------
/**
 * Free start times of a booking page on one day. rule: { zone, windows: { 1: [[840, 1080]], ... } (weekday 0 = Sunday,
 * minutes in the advisor's zone), lengthMin, stepMin, bufferMin, noticeMin }. busy: [[start, end]] instants (Google
 * free and busy plus our classes and advising; never titles). now: the instant now. Returns sorted instants.
 */
export function bookingSlots(rule, date, busy, now) {
  const zone = cleanZone(rule.zone);
  const wins = rule.windows?.[kp(date).wd] || [];
  const len = rule.lengthMin || 30;
  const step = rule.stepMin || len;
  const buf = rule.bufferMin || 0;
  const earliest = now + (rule.noticeMin ?? 120) * MIN;
  const out = [];
  for (const [a, b] of merge(wins)) {
    for (let m = a; m + len <= b; m += step) {
      const t = localToUtc(zone, date, m);
      if (t === null || t < earliest) continue;
      const end = t + len * MIN;
      if (busy.some(([x, y]) => x < end + buf * MIN && y > t - buf * MIN)) continue;
      out.push(t);
    }
  }
  return out;
}
/** The next n dates (from today) that have at least one free slot. */
export function bookingDays(rule, today, busy, now, n = 5, look = 21) {
  const out = [];
  for (let i = 0; i < look && out.length < n; i++) {
    const d = addDays(today, i);
    if (bookingSlots(rule, d, busy, now).length) out.push(d);
  }
  return out;
}
/** One booking per email per week (the spam rule). bookings: [{ email, start }]. */
export function bookedThisWeek(bookings, email, at) {
  const e = String(email || '').trim().toLowerCase();
  return (bookings || []).some((b) => String(b.email).toLowerCase() === e && Math.abs(b.start - at) < 7 * 864e5);
}
export const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/;

/** The day key of an instant in a zone (shorthand for views). */
export const keyIn = (zone, ms) => localParts(zone, ms).date;
