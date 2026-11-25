// Admin Sessions (task T30): the pure rules of the Sessions screen, shared by sessions.server.js and sessions.view.js.
// No imports, no clock reads: the caller passes "now".
//
// Design: mockups/cohort-admin slides 42 (This week across every group) and 43 (The call, the hosts, who sent
// feedback). SPEC 9 "Sessions": status chips Held, Waiting for check-in, Check-in reminded, Live now, On the calendar,
// Moved, Not held, new date due. LOGIC 2.7 (instance states), 2.8 (the window), X14 (weeks are Monday to Sunday in the
// home zone).
//
//   chipFor({ session, now, endsAt, closesAt, reminderAt })   the status chip of one instance
//   lineFor(row, now)                                         what the middle of a row says (window, members, a move)
//   weekAt(firstWeekStart, now, maxWeeks, cohortWeek, zone)   the cohort week that holds now, clamped
//   groupLetter(name)

export const CHIPS = Object.freeze({
  held: { label: 'Held', tone: 'ok' },
  presumed: { label: 'Held, no check-in', tone: 'warn' },
  waiting: { label: 'Waiting for check-in', tone: 'warn' },
  reminded: { label: 'Check-in reminder sent', tone: 'warn' },
  live: { label: 'Live now', tone: 'info' },
  calendar: { label: 'On the calendar', tone: 'info' },
  moved: { label: 'Moved', tone: 'info' },
  notHeld: { label: 'Not held, new date due', tone: 'warn' },
  skipped: { label: 'Skipped this week', tone: 'mute' },
});
// what "the team only acts on" (slide 42: the yellow ones)
export const NEEDS_TEAM = Object.freeze(['waiting', 'reminded', 'presumed', 'notHeld']);

export function toMs(x) {
  if (x == null) return null;
  if (typeof x === 'number') return Number.isFinite(x) ? x : null;
  if (x instanceof Date) return x.getTime();
  if (typeof x.toMillis === 'function') return x.toMillis();
  if (typeof x.seconds === 'number') return x.seconds * 1000;
  return null;
}

/**
 * The chip from the stored state, read again against the clock: a timer that has not run yet never shows a session
 * as upcoming once it started (LOGIC 2.7: Scheduled -> Live at startAt, Live -> Ended at endAt).
 * reminderAt: when the facilitator's check-in reminder goes (checkin.reminderHours after the end).
 */
export function chipFor({ session, now, endsAt, reminderAt = null }) {
  const start = toMs(session?.startsAt);
  const s = session?.status;
  if (s === 'Cancelled') return 'skipped';
  if (s === 'Held') return 'held';
  if (s === 'PresumedHeld') return 'presumed';
  if (s === 'NotHeld') return session.checkIn?.result === 'Moved' ? 'moved' : 'notHeld';
  if (s === 'Unconfirmed') return 'waiting';
  if (start == null) return 'calendar';
  if (now < start) return session.movedFrom ? 'moved' : 'calendar';
  if (now < endsAt) return 'live';
  if (reminderAt != null && now >= reminderAt) return 'reminded';
  return 'waiting';
}

/**
 * The middle of a row (slide 42), as data the view words: one of
 *   { kind: 'open', closesAt, sent, expected }      the window is open now
 *   { kind: 'done', sent, expected }                 the window closed
 *   { kind: 'moved', movedFrom }                     moved, still to come
 *   { kind: 'upcoming', expected, meet }             on the calendar
 *   { kind: 'skipped' } | { kind: 'notHeld' }
 */
export function lineFor(row, now) {
  if (row.chip === 'skipped') return { kind: 'skipped' };
  if (row.chip === 'notHeld') return { kind: 'notHeld' };
  if (row.startsAt != null && now >= row.startsAt) {
    if (row.closesAt != null && now < row.closesAt) return { kind: 'open', closesAt: row.closesAt, sent: row.sent, expected: row.expected };
    return { kind: 'done', sent: row.sent, expected: row.expected };
  }
  if (row.movedFrom != null) return { kind: 'moved', movedFrom: row.movedFrom };
  return { kind: 'upcoming', expected: row.expected, meet: !!row.meet };
}

/** Week n (1 based) of the cohort that holds now, clamped to 1..maxWeeks; cohortWeek is shared/time.js cohortWeek. */
export function weekAt(firstWeekStart, now, maxWeeks, cohortWeek, zone) {
  if (firstWeekStart == null) return null;
  for (let n = 1; n <= maxWeeks; n++) {
    const w = cohortWeek(firstWeekStart, n, zone);
    if (now < w.end) return { n, ...w };
  }
  return { n: maxWeeks, ...cohortWeek(firstWeekStart, maxWeeks, zone) };
}

export const groupLetter = (name) => String(name || '').replace(/^group\s+/i, '').trim().slice(0, 3) || '?';

/** "Priya S." from a full name. */
export function shortName(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return parts[0] || '';
  return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
}

// the check-in results the team may set (LOGIC 4.3 "Check in": the team any time, with a note)
export const CHECKIN_RESULTS = Object.freeze(['Held', 'Moved', 'NotHeld']);
export const NOTE_MIN = 10;
