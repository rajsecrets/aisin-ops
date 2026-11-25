// One fake clock for the whole real-life run (task G13). Every cohort module takes time the same way: a `now()` that
// returns UTC milliseconds (jobs.js deps.now, createAttendance({ now }), createNotPlaced({ now }),
// createWaitlist({ now }), and deps.now() for onboarding, checkin and feedback). Hand them `clock.now` and they all
// read the same instant. Times shown to a person are still made by shared/time.js in their zone.
//
//   const clock = createClock('2030-03-01T04:30:00Z')
//   clock.now()            the current instant (ms)
//   clock.stamp(t?)        a Date of t (default now): what the modules store
//   clock.set(t)           jump to an instant (never backwards unless { allowBack: true })
//   clock.advance(ms)      move on by ms; clock.advance({ days, hours, minutes })
//   clock.day(n)           the instant of day n of the run: start + n days (day 0 is the start)
//   clock.dayOf(t?)        which day of the run an instant falls on
//   clock.iso()            the current instant as an ISO string, for logs

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function toMs(v) {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'string') {
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : null;
  }
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v.seconds === 'number') return v.seconds * 1000 + Math.floor((v.nanoseconds || 0) / 1e6);
  return null;
}

export function durationMs(d) {
  if (typeof d === 'number') return d;
  if (!d || typeof d !== 'object') throw new TypeError('clock: a duration is ms or { days, hours, minutes, seconds }');
  return (d.days || 0) * DAY + (d.hours || 0) * HOUR + (d.minutes || 0) * MINUTE + (d.seconds || 0) * 1000 + (d.ms || 0);
}

export function createClock(start) {
  const origin = toMs(start);
  if (origin == null) throw new TypeError('createClock needs a start instant (ms, Date or ISO string)');
  let t = origin;
  const listeners = new Set();
  const moveTo = (next, { allowBack = false } = {}) => {
    const n = toMs(next);
    if (n == null) throw new TypeError('clock: not an instant');
    if (n < t && !allowBack) throw new RangeError(`clock: will not go back from ${new Date(t).toISOString()} to ${new Date(n).toISOString()}`);
    const from = t;
    t = n;
    for (const fn of listeners) fn(t, from);
    return t;
  };
  const clock = {
    origin,
    now: () => t,
    stamp: (at) => new Date(at == null ? t : toMs(at)),
    set: (at, o) => moveTo(at, o),
    advance: (d) => moveTo(t + durationMs(d)),
    day: (n) => origin + n * DAY,
    dayOf: (at = t) => Math.floor((toMs(at) - origin) / DAY),
    iso: () => new Date(t).toISOString(),
    onChange: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return clock;
}

export { MINUTE, HOUR, DAY };
