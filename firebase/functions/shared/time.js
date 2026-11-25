// Time for the cohort system (LOGIC.md section 5), with the built-in Intl API only. Pure functions, no clock reads:
// the caller passes "now". Rules:
//   - An instant is stored in UTC (milliseconds since the epoch, or an ISO string ending in Z) plus the IANA zone it
//     was set in. No zone or date is written in this file (R8, R14).
//   - Gaps in hours or minutes are exact elapsed time; gaps in days keep the wall clock in the anchor's zone (5.2).
//   - A local time that does not exist (clocks go forward) moves to the next valid minute; a local time that happens
//     twice (clocks go back) uses the first one (5.2 rule 1).
//   - Every time a person reads has the zone's short name for that date: IST, PKT, GMT or BST, EST or EDT (5.1).

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const SLOT_MINUTES = 30;
export const WEEKDAYS = Object.freeze(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
const WEEK_SLOTS = (7 * 24 * 60) / SLOT_MINUTES;

// ---------- instants ----------

// Milliseconds since the epoch from a number, a Date or an ISO string with a zone (Z or +05:30). A string without a
// zone is refused: it would be read in the server's own zone.
export function toInstant(x) {
  if (typeof x === 'number' && Number.isFinite(x)) return x;
  if (x instanceof Date && Number.isFinite(x.getTime())) return x.getTime();
  if (typeof x === 'string' && /(Z|[+-]\d\d:?\d\d)$/.test(x)) {
    const ms = Date.parse(x);
    if (Number.isFinite(ms)) return ms;
  }
  throw new TypeError(`not an instant: ${String(x)}`);
}

export const toIso = (x) => new Date(toInstant(x)).toISOString();

export function isZone(zone) {
  if (typeof zone !== 'string' || !zone) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function assertZone(zone) {
  if (!isZone(zone)) throw new RangeError(`not an IANA time zone: ${String(zone)}`);
}

// ---------- reading an instant in a zone ----------

const partsFormat = new Map();
function partsFor(zone) {
  let f = partsFormat.get(zone);
  if (!f) {
    assertZone(zone);
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      weekday: 'short',
    });
    partsFormat.set(zone, f);
  }
  return f;
}

// The wall clock in a zone: { year, month (1 to 12), day, hour (0 to 23), minute, second, weekday ('mon' to 'sun') }
export function zonedParts(instant, zone) {
  const out = {};
  for (const { type, value } of partsFor(zone).formatToParts(new Date(toInstant(instant)))) {
    if (type === 'weekday') out.weekday = value.slice(0, 3).toLowerCase();
    else if (type !== 'literal') out[type] = Number(value);
  }
  if (out.hour === 24) out.hour = 0;
  return out;
}

// Minutes east of UTC at that instant (330 for IST, 300 for PKT, 0 or 60 for London, -300 or -240 for New York)
export function offsetMinutes(instant, zone) {
  const ms = toInstant(instant);
  const p = zonedParts(ms, zone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / MINUTE);
}

// Short names Intl does not give in English for every zone (en-US says "GMT+5:30" for India, "GMT+1" for London in
// summer). Keyed by zone, then by offset in minutes. Anything else falls back to Intl, then to "GMT+5:30" style.
const ABBR = {
  'Asia/Kolkata': { 330: 'IST' },
  'Asia/Calcutta': { 330: 'IST' },
  'Asia/Karachi': { 300: 'PKT' },
  'Asia/Kathmandu': { 345: 'NPT' },
  'Asia/Dhaka': { 360: 'BST' },
  'Asia/Colombo': { 330: 'IST' },
  'Asia/Dubai': { 240: 'GST' },
  'Asia/Singapore': { 480: 'SGT' },
  'Europe/London': { 0: 'GMT', 60: 'BST' },
  'Europe/Dublin': { 0: 'GMT', 60: 'IST' },
  'Europe/Lisbon': { 0: 'WET', 60: 'WEST' },
  'Europe/Paris': { 60: 'CET', 120: 'CEST' },
  'Europe/Berlin': { 60: 'CET', 120: 'CEST' },
  'Europe/Amsterdam': { 60: 'CET', 120: 'CEST' },
  'Australia/Sydney': { 600: 'AEST', 660: 'AEDT' },
  'Australia/Melbourne': { 600: 'AEST', 660: 'AEDT' },
  UTC: { 0: 'UTC' },
  'Etc/UTC': { 0: 'UTC' },
};

function gmtName(offset) {
  if (offset === 0) return 'GMT';
  const sign = offset > 0 ? '+' : '-';
  const a = Math.abs(offset);
  const h = Math.floor(a / 60);
  const m = a % 60;
  return `GMT${sign}${h}${m ? `:${String(m).padStart(2, '0')}` : ''}`;
}

export function zoneAbbr(instant, zone) {
  const ms = toInstant(instant);
  const offset = offsetMinutes(ms, zone);
  const known = ABBR[zone]?.[offset];
  if (known) return known;
  const name = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'short' })
    .formatToParts(new Date(ms))
    .find((x) => x.type === 'timeZoneName')?.value;
  if (name && !/^(GMT|UTC)[+-]/.test(name)) return name;
  return gmtName(offset);
}

const pad = (n) => String(n).padStart(2, '0');

// "7:00 pm IST"
export function formatTime(instant, zone) {
  const p = zonedParts(instant, zone);
  const h12 = p.hour % 12 === 0 ? 12 : p.hour % 12;
  return `${h12}:${pad(p.minute)} ${p.hour < 12 ? 'am' : 'pm'} ${zoneAbbr(instant, zone)}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_NAMES = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };

// "Tue 1 Dec, 7:00 pm IST"
export function formatDateTime(instant, zone) {
  const p = zonedParts(instant, zone);
  return `${DAY_NAMES[p.weekday]} ${p.day} ${MONTHS[p.month - 1]}, ${formatTime(instant, zone)}`;
}

// A session time for someone outside the group's zone (LOGIC 3.3 rule 1):
// "1:30 pm GMT (7:00 pm IST, your group's time)"; one time when the two read the same.
export function formatForPerson(instant, personZone, groupZone) {
  const mine = formatTime(instant, personZone);
  const theirs = formatTime(instant, groupZone);
  return mine === theirs ? mine : `${mine} (${theirs}, your group's time)`;
}

// The local calendar date in a zone, "YYYY-MM-DD"
export function localDate(instant, zone) {
  const p = zonedParts(instant, zone);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

// ---------- from a wall clock to an instant ----------

const DATE_RE = /^(\d{4})-(\d\d)-(\d\d)$/;
const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function parseDate(date) {
  const m = DATE_RE.exec(date);
  if (!m) throw new TypeError(`not a YYYY-MM-DD date: ${String(date)}`);
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

export function parseHHMM(hhmm) {
  const m = HHMM_RE.exec(hhmm);
  if (!m) throw new TypeError(`not an HH:MM time: ${String(hhmm)}`);
  return { hour: Number(m[1]), minute: Number(m[2]) };
}

// The instant of a wall clock time in a zone. { year, month, day, hour, minute } may overflow (day 32, minute 90):
// it is normalised as a plain calendar first. Gap: the next valid minute. Overlap: the first occurrence.
export function zonedToInstant({ year, month, day, hour = 0, minute = 0 }, zone) {
  assertZone(zone);
  const local = Date.UTC(year, month - 1, day, hour, minute);
  if (!Number.isFinite(local)) throw new TypeError('not a wall clock time');
  const offsets = new Set([-DAY, 0, DAY].map((d) => offsetMinutes(local + d, zone)));
  const hits = [...offsets]
    .map((o) => local - o * MINUTE)
    .filter((ms) => wallMs(ms, zone) === local)
    .sort((a, b) => a - b);
  if (hits.length) return hits[0];
  // In a gap: the first instant whose wall clock is past the missing time, found by halving to the minute
  let lo = local - Math.max(...offsets) * MINUTE;
  let hi = local - Math.min(...offsets) * MINUTE;
  while (hi - lo > MINUTE) {
    const mid = lo + Math.floor((hi - lo) / MINUTE / 2) * MINUTE;
    if (wallMs(mid, zone) > local) hi = mid;
    else lo = mid;
  }
  return hi;
}

function wallMs(ms, zone) {
  const p = zonedParts(ms, zone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
}

// "At hh:mm in a zone on a date" (5.2): atLocalTime('2026-12-08', '23:59', 'Asia/Kolkata')
export function atLocalTime(date, hhmm, zone) {
  return zonedToInstant({ ...parseDate(date), ...parseHHMM(hhmm) }, zone);
}

// A days gap from an instant: the same wall clock N calendar days later in the zone (5.2)
export function addDaysInZone(instant, days, zone) {
  const p = zonedParts(instant, zone);
  return zonedToInstant({ year: p.year, month: p.month, day: p.day + days, hour: p.hour, minute: p.minute }, zone);
}

// The date N days after a date, as a plain calendar
export function addDaysToDate(date, days) {
  const { year, month, day } = parseDate(date);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

// ---------- windows, deadlines and reminders (LOGIC 5.3) ----------

const hours = (h) => {
  if (typeof h !== 'number' || !Number.isFinite(h) || h < 0) throw new RangeError(`not a number of hours: ${String(h)}`);
  return h * HOUR;
};

// Feedback window: opens at s, closes s + W hours, whatever the clocks do
export function feedbackWindow(startAt, windowHours) {
  const s = toInstant(startAt);
  return { opensAt: s, closesAt: s + hours(windowHours) };
}

// e = s + L
export const sessionEnd = (startAt, sessionMinutes) => toInstant(startAt) + sessionMinutes * MINUTE;

// Feedback reminder at e + h hours, only while the window is still open (G-T3); null when it would land at or after
// the close, which is how the settings screen knows to disable that choice
export function feedbackReminderAt({ startAt, sessionMinutes, windowHours, reminderHours }) {
  if (reminderHours === 'off' || reminderHours === false || reminderHours == null) return null;
  const at = sessionEnd(startAt, sessionMinutes) + hours(reminderHours);
  return at < feedbackWindow(startAt, windowHours).closesAt ? at : null;
}

// Check-in reminder at e + h hours
export const checkinReminderAt = ({ startAt, sessionMinutes, reminderHours }) => sessionEnd(startAt, sessionMinutes) + hours(reminderHours);

// No check-in flag at the window close; checkin.deadlineAt = s + W + deadline hours, then PresumedHeld
export const noCheckinFlagAt = ({ startAt, windowHours }) => feedbackWindow(startAt, windowHours).closesAt;
export const checkinDeadlineAt = ({ startAt, windowHours, deadlineHours }) =>
  feedbackWindow(startAt, windowHours).closesAt + hours(deadlineHours);

// Session reminder s minus N minutes
export const sessionReminderAt = (startAt, minutes) => toInstant(startAt) - minutes * MINUTE;

// G-T1 and G-T2: W >= L + 1 hour, and W no longer than the shortest gap between two sessions of a group
export function windowFits({ windowHours, sessionMinutes, shortestGapMinutes }) {
  const w = hours(windowHours);
  if (w < sessionMinutes * MINUTE + HOUR) return false;
  return shortestGapMinutes == null || w <= shortestGapMinutes * MINUTE;
}

// Offer expiry (LOGIC 2.2): decision and rollover = the cohort's confirm deadline; waitlist = sentAt + replyHours
export function offerExpiresAt({ kind, sentAt, replyHours, confirmDeadlineAt }) {
  if (kind === 'waitlist') return toInstant(sentAt) + hours(replyHours);
  if (kind === 'decision' || kind === 'rollover') return toInstant(confirmDeadlineAt);
  throw new RangeError(`unknown offer kind: ${String(kind)}`);
}

// Waitlist offer reminders: sentAt + 24 hours and expiresAt minus 6 hours, as many as the setting asks (0 to 2
// are defined by LOGIC 5.3), only those still before the expiry and after the send
export function waitlistReminders({ sentAt, expiresAt, count }) {
  const s = toInstant(sentAt);
  const e = toInstant(expiresAt);
  return [s + 24 * HOUR, e - 6 * HOUR].slice(0, Math.max(0, Math.min(2, count))).filter((t) => t > s && t < e);
}

// One deadline instant for everyone, shown in each person's zone ("Tue 8 Dec, 11:29 pm PKT")
export function deadlineFor(instant, zone) {
  const at = toInstant(instant);
  return { at, iso: toIso(at), date: localDate(at, zone), text: formatDateTime(at, zone) };
}

// The cohort confirm deadline: decision date + N days at 23:59 home (5.3)
export const confirmDeadlineAt = ({ decisionDate, days, homeZone, at = '23:59' }) =>
  atLocalTime(addDaysToDate(decisionDate, days), at, homeZone);

// "09:00 their zone on the date N days before a deadline, or the deadline minus 6 hours if that is earlier"
// (reminders.lastDay, onboard.nudgeDays with days 0 for the last call)
export function nudgeAt({ deadline, days, zone, at = '09:00', capHours = 6 }) {
  const d = toInstant(deadline);
  const t = atLocalTime(addDaysToDate(localDate(d, zone), -days), at, zone);
  return days === 0 ? Math.min(t, d - capHours * HOUR) : t;
}

// Weekly email: 18:00 their zone on the session's local date in their zone minus N days
export const weeklyEmailAt = ({ startAt, zone, days = 2, at = '18:00' }) =>
  atLocalTime(addDaysToDate(localDate(startAt, zone), -days), at, zone);

// Course reflection: closesAt = openedAt + N days, same wall clock in the person's zone; the reopen email at 09:00
// their zone on the day after closesAt; reopenedUntil = that email + M days
export function reflectionTimes({ openedAt, zone, openDays, reopenDays, reopenAt = '09:00' }) {
  const closesAt = addDaysInZone(openedAt, openDays, zone);
  const reopenEmailAt = atLocalTime(addDaysToDate(localDate(closesAt, zone), 1), reopenAt, zone);
  return { closesAt, reopenEmailAt, reopenedUntil: addDaysInZone(reopenEmailAt, reopenDays, zone) };
}

// Night rule (3.3 rule 2): a non-urgent send inside the quiet hours waits until quietSendAt their zone
export function nightRule({ sendAt, zone, quietStart = '22:00', quietEnd = '07:00', sendAtTime = '09:00', urgent = false }) {
  const t = toInstant(sendAt);
  if (urgent) return t;
  const p = zonedParts(t, zone);
  const mins = p.hour * 60 + p.minute;
  const qs = toMinutes(quietStart);
  const qe = toMinutes(quietEnd);
  const quiet = qs > qe ? mins >= qs || mins < qe : mins >= qs && mins < qe;
  if (!quiet) return t;
  const today = localDate(t, zone);
  const next = (hhmm) => {
    const x = atLocalTime(today, hhmm, zone);
    return x >= t ? x : atLocalTime(addDaysToDate(today, 1), hhmm, zone);
  };
  const inQuiet = (x) => {
    const q = zonedParts(x, zone);
    const m = q.hour * 60 + q.minute;
    return qs > qe ? m >= qs || m < qe : m >= qs && m < qe;
  };
  // held mail goes at the next quietSendAt, unless that is itself quiet: then at the end of the quiet hours
  const held = next(sendAtTime);
  return inQuiet(held) ? next(quietEnd) : held;
}

const toMinutes = (hhmm) => {
  const { hour, minute } = parseHHMM(hhmm);
  return hour * 60 + minute;
};

// Cohort week n (1 based): Monday 00:00 home + 7(n minus 1) days, to the next Monday 00:00 (clash X14)
export function cohortWeek(firstWeekStart, n, homeZone) {
  const start = addDaysInZone(firstWeekStart, 7 * (n - 1), homeZone);
  return { start, end: addDaysInZone(start, 7, homeZone) };
}

// ---------- the weekly free hours grid ----------
// A slot is a local weekday and clock time in the zone the person marked it in: "mon-19:00", "sun-23:30". Slot ids
// never hold an instant, so they mean the same wall clock in every week, before and after a clock change. They are
// turned into UTC per week (5.2 rule 3) by freeBlocks().

export function slotId(weekday, hhmm) {
  if (!WEEKDAYS.includes(weekday)) throw new RangeError(`not a weekday: ${String(weekday)}`);
  const { hour, minute } = parseHHMM(hhmm);
  if (minute % SLOT_MINUTES) throw new RangeError(`slots start on the hour or half hour: ${hhmm}`);
  return `${weekday}-${pad(hour)}:${pad(minute)}`;
}

export function parseSlotId(id) {
  const m = /^([a-z]{3})-(\d\d:\d\d)$/.exec(id);
  if (!m) throw new TypeError(`not a slot id: ${String(id)}`);
  slotId(m[1], m[2]);
  const { hour, minute } = parseHHMM(m[2]);
  return { weekday: m[1], hour, minute, index: WEEKDAYS.indexOf(m[1]) * 48 + hour * 2 + minute / SLOT_MINUTES };
}

// The slot an instant falls in, in a zone
export function slotAt(instant, zone) {
  const p = zonedParts(instant, zone);
  return slotId(p.weekday, `${pad(p.hour)}:${pad(p.minute - (p.minute % SLOT_MINUTES))}`);
}

// Every slot of the week, Monday 00:00 first (336)
export const allSlots = () =>
  Array.from({ length: WEEK_SLOTS }, (_, i) =>
    slotId(WEEKDAYS[Math.floor(i / 48)], `${pad(Math.floor((i % 48) / 2))}:${pad((i % 2) * 30)}`),
  );

// Unbroken free blocks in UTC, [{ start, end }], for the weeks starting on the Monday `monday` ('YYYY-MM-DD', in the
// slots' zone). Slots are joined on the wall clock first, Sunday night running into Monday of the next week, and
// only then turned into instants, so a block that crosses a clock change keeps its real length (one hour shorter
// when the clocks go forward, one hour longer when they go back).
export function freeBlocks(slots, zone, monday, weeks = 1) {
  assertZone(zone);
  const { year, month, day } = parseDate(monday);
  if (new Date(Date.UTC(year, month - 1, day)).getUTCDay() !== 1) throw new RangeError(`not a Monday: ${monday}`);
  const marked = [...new Set(slots.map((s) => parseSlotId(s).index))].sort((a, b) => a - b);
  const idx = [];
  for (let w = 0; w < weeks; w++) for (const i of marked) idx.push(w * WEEK_SLOTS + i);
  const runs = [];
  for (const i of idx) {
    const last = runs[runs.length - 1];
    if (last && last[1] === i) last[1] = i + 1;
    else runs.push([i, i + 1]);
  }
  const at = (i) => zonedToInstant({ year, month, day, hour: 0, minute: i * SLOT_MINUTES }, zone);
  return runs.map(([a, b]) => ({ start: at(a), end: at(b) })).filter((b) => b.end > b.start);
}

// Split blocks into the ones long enough for a session and the "Too short" ones (5.4 rule 1)
export function splitBlocks(blocks, sessionMinutes) {
  const need = sessionMinutes * MINUTE;
  return {
    usable: blocks.filter((b) => b.end - b.start >= need),
    tooShort: blocks.filter((b) => b.end - b.start < need),
  };
}

// Every start on the hour or half hour (in UTC; true for every zone whose offset is a whole half hour) where a
// session of that length fits inside one unbroken block
export function sessionStarts(blocks, sessionMinutes) {
  const need = sessionMinutes * MINUTE;
  const step = SLOT_MINUTES * MINUTE;
  const out = [];
  for (const b of blocks) {
    for (let t = Math.ceil(b.start / step) * step; t + need <= b.end; t += step) out.push(t);
  }
  return out;
}

// True when [start, start + L) lies inside one block
export const fitsBlocks = (blocks, startAt, sessionMinutes) => {
  const s = toInstant(startAt);
  const e = s + sessionMinutes * MINUTE;
  return blocks.some((b) => b.start <= s && e <= b.end);
};

// "2 hours", "1 hour", "1 hour 30 minutes", "45 minutes": a length in plain words (session length messages)
export const durationWords = (minutes) => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const parts = [];
  if (h) parts.push(`${h} hour${h === 1 ? '' : 's'}`);
  if (m || !h) parts.push(`${m} minutes`);
  return parts.join(' ');
};
