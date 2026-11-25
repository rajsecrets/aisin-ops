// Meet and Calendar: time zones and words for times. Pure: no DOM, no clock reads, no imports, so the Admin's Calendar,
// the guest pages (/meet/answer, /meet/book) and the Node tests run the same file.
//
// Ported from the owner's Focus Dial app (read only copy, 24 Nov 2026; docs/build/CALENDAR-PLAN.md section 9):
//   web/src/meet/meetTime.js   localParts, offsetMin, localToUtc, isDayFor
//   meet-site/src/time.js      gmtLabel, partsOf, layout, merge, runsIn, slotsInRect
//   web/src/meet/fmt.js        coverOf, rangeText, pickedText, toggleDate, monthCells, zoneLine
// Our words on top: 12 hour times ("3 pm", "3:30 pm"), "to" for ranges, never a dash.
//
// Instants are UTC milliseconds. A day key is 'YYYY-MM-DD'. A minute of the day is 0 to 1439 in a named IANA zone.

export const MIN = 6e4;
export const DAY_MS = 864e5;
export const HOME_ZONE = 'Asia/Kolkata';
// a time between 7 am and 10 pm in someone's own zone is "day" for them; outside it is night (the moon)
export const DAY_START_MIN = 7 * 60;
export const DAY_END_MIN = 22 * 60;

export const MON = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
export const MONTH = Object.freeze(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']);
export const WD = Object.freeze(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);

const ZONE_RE = /^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){0,2}$|^UTC$/;
const zf = new Map();
/** A zone we can use: a real IANA name, else the home zone (never throws on user text). */
export function cleanZone(zone) {
  const z = String(zone || '');
  if (!ZONE_RE.test(z)) return HOME_ZONE;
  try {
    fmtOf(z);
    return z;
  } catch {
    return HOME_ZONE;
  }
}
function fmtOf(zone) {
  let f = zf.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    zf.set(zone, f);
  }
  return f;
}

/** { date: 'YYYY-MM-DD', min } of an instant in a zone. */
export function localParts(zone, ms) {
  const p = {};
  for (const x of fmtOf(zone).formatToParts(new Date(ms))) p[x.type] = x.value;
  return { date: `${p.year}-${p.month}-${p.day}`, min: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}
/** The zone's offset from UTC at that instant, in minutes (India +330). */
export function offsetMin(zone, ms) {
  const { date, min } = localParts(zone, ms);
  const [y, m, d] = date.split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) + min * MIN - Math.floor(ms / MIN) * MIN) / MIN);
}
/** The instant of a wall clock time in a zone; null when that time does not exist (a clock change gap). */
export function localToUtc(zone, date, min) {
  const [y, m, d] = String(date).split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d) + min * MIN;
  if (!Number.isFinite(wall)) return null;
  const want = { date: new Date(wall).toISOString().slice(0, 10), min: (((Math.round(wall / MIN) % 1440) + 1440) % 1440) };
  const fits = (t) => {
    const p = localParts(zone, t);
    return p.date === want.date && p.min === want.min;
  };
  const c = new Set();
  for (const probe of [wall - 2160 * MIN, wall, wall + 2160 * MIN]) c.add(wall - offsetMin(zone, probe) * MIN);
  const ok = [...c].filter(fits).sort((a, b) => a - b);
  return ok.length ? ok[0] : null;
}
/** Is a meeting of len minutes from start daytime (7 am to 10 pm, the same day) in this zone? */
export function isDayFor(zone, start, len) {
  const s = localParts(zone, start);
  const e = localParts(zone, start + len * MIN);
  if (s.min < DAY_START_MIN) return false;
  return e.date === s.date ? e.min <= DAY_END_MIN : false;
}

// ---------- day keys ----------
export const kp = (key) => {
  const [y, m, d] = String(key).split('-').map(Number);
  return { y, m, d, wd: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
};
export const isKey = (key) => /^\d{4}-\d{2}-\d{2}$/.test(String(key)) && new Date(`${key}T00:00:00Z`).toISOString().slice(0, 10) === key;
export const addDays = (key, n) => {
  const { y, m, d } = kp(key);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
/** The Monday of the week holding key. */
export const mondayOf = (key) => addDays(key, -((kp(key).wd + 6) % 7));
export const daysBetween = (a, b) => Math.round((Date.UTC(kp(b).y, kp(b).m - 1, kp(b).d) - Date.UTC(kp(a).y, kp(a).m - 1, kp(a).d)) / DAY_MS);
/** 42 day keys of a month's grid, Monday first. month: 'YYYY-MM'. */
export function monthCells(month) {
  const [y, m] = String(month).split('-').map(Number);
  const back = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, i) => new Date(Date.UTC(y, m - 1, 1 - back + i)).toISOString().slice(0, 10));
}
export const monthName = (month) => {
  const [y, m] = String(month).split('-').map(Number);
  return `${MONTH[m - 1]} ${y}`;
};
export const toggleDate = (dates, k) => (dates.includes(k) ? dates.filter((x) => x !== k) : [...dates, k].sort());

// ---------- words ----------
/** A minute of the day as "3:00 pm", "3:30 pm", "12:00 am": the one way the app writes a time (BASICS-LESSONS.md). */
export function clock(min) {
  const m0 = ((Math.round(min) % 1440) + 1440) % 1440;
  const H = Math.floor(m0 / 60);
  return `${H % 12 || 12}:${String(m0 % 60).padStart(2, '0')} ${H >= 12 ? 'pm' : 'am'}`;
}
/** The hour labels down the side of a time grid only: "3 pm" (a label for a whole hour, never a time of something). */
export function hourLabel(min) {
  const H = Math.floor((((Math.round(min) % 1440) + 1440) % 1440) / 60);
  return `${H % 12 || 12} ${H >= 12 ? 'pm' : 'am'}`;
}
/** "3:00 to 4:00 pm", "11:00 am to 12:30 pm". b may be 1440 (midnight at the end). */
export function spanWords(a, b) {
  const x = clock(a);
  const y = clock(b);
  return x.slice(-2) === y.slice(-2) && b < 1440 ? `${x.slice(0, -3)} to ${y}` : `${x} to ${y}`;
}
export const dayKeyWords = (key) => {
  const p = kp(key);
  return `${WD[p.wd]} ${p.d} ${MON[p.m - 1]}`;
};
export const dayWords = (zone, ms) => dayKeyWords(localParts(zone, ms).date);
export const timeWords = (zone, ms) => clock(localParts(zone, ms).min);
export const spanOf = (zone, a, b) => spanWords(localParts(zone, a).min, localParts(zone, b).min || 1440);
export const lenWords = (m) => (m === 60 ? '1 hour' : m > 60 && m % 60 === 0 ? `${m / 60} hours` : `${m} minutes`);
export const andJ = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);

const CITY = Object.freeze({ 'Asia/Kolkata': 'India', 'Asia/Calcutta': 'India', UTC: 'UTC' });
export const cityOf = (z) => CITY[z] || String(z).split('/').pop().replace(/_/g, ' ');
export const gmtLabel = (off) => {
  const s = off < 0 ? '-' : '+';
  const a = Math.abs(off);
  const h = Math.floor(a / 60);
  const m = a % 60;
  return `GMT${s}${h}${m ? `:${String(m).padStart(2, '0')}` : ''}`;
};
export const zoneLine = (zone, ms) => `${cityOf(zone)} time (${gmtLabel(offsetMin(zone, ms))})`;

/** The cover of a poll card: { month: 'NOV', days: '26 to 28' }. */
export function coverOf(dates) {
  const a = kp(dates[0]);
  const b = kp(dates[dates.length - 1]);
  return { month: MON[a.m - 1].toUpperCase(), days: dates.length === 1 ? String(a.d) : `${a.d} to ${b.d}` };
}
/** "Wed 26 to Fri 28 Nov", "Mon 30 Nov to Wed 2 Dec". */
export function rangeText(dates) {
  const a = kp(dates[0]);
  const b = kp(dates[dates.length - 1]);
  if (dates.length === 1) return `${WD[a.wd]} ${a.d} ${MON[a.m - 1]}`;
  return `${WD[a.wd]} ${a.d}${a.m === b.m ? '' : ` ${MON[a.m - 1]}`} to ${WD[b.wd]} ${b.d} ${MON[b.m - 1]}`;
}
export function pickedText(dates) {
  const n = dates.length;
  if (!n) return 'Tap the dates that could work.';
  const day = (k) => {
    const p = kp(k);
    return `${WD[p.wd]} ${p.d}`;
  };
  return `${n} ${n === 1 ? 'day' : 'days'}: ${n <= 6 ? dates.map(day).join(', ') : `${day(dates[0])} to ${day(dates[n - 1])}`}`;
}

// ---------- ranges and the guest grid (meet-site time.js) ----------
/** Sorted, joined ranges [[a, b], ...]. */
export function merge(r) {
  const x = r.map((a) => [a[0], a[1]]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const y of x) {
    const l = out[out.length - 1];
    if (l && y[0] <= l[1]) l[1] = Math.max(l[1], y[1]);
    else out.push(y);
  }
  return out;
}
/** A meeting cut into the pieces that fall on each local day of a zone: [{ date, from, to }] in minutes. */
export function partsOf(zone, start, end) {
  const s = localParts(zone, start);
  const e = localParts(zone, end);
  if (e.date === s.date) return [{ date: s.date, from: s.min, to: e.min > s.min ? e.min : Math.min(1440, s.min + Math.round((end - start) / MIN)) }];
  const out = [{ date: s.date, from: s.min, to: 1440 }];
  if (e.min > 0) out.push({ date: e.date, from: 0, to: e.min });
  return out;
}
/** The guest grid in the guest's own zone: columns (dates), each slot's pieces, and the open bands of each column. */
export function layout(slots, stepMin, zone) {
  const parts = [];
  for (const slot of slots) for (const p of partsOf(zone, slot, slot + stepMin * MIN)) parts.push({ slot, ...p });
  const cols = [...new Set(parts.map((p) => p.date))].sort();
  const segs = parts.map((p) => ({ slot: p.slot, ci: cols.indexOf(p.date), from: p.from, to: p.to }));
  const bands = cols.map((_, ci) => merge(segs.filter((s) => s.ci === ci).map((s) => [s.from, s.to])));
  return { cols, segs, bands };
}
export const runsIn = (segs, ci, chosen) => merge(segs.filter((s) => s.ci === ci && chosen.has(s.slot)).map((s) => [s.from, s.to]));
/** The slots inside a dragged rectangle of columns c0..c1 and minutes lo..hi. */
export function slotsInRect(segs, c0, c1, lo, hi) {
  const a = Math.min(c0, c1);
  const b = Math.max(c0, c1);
  const out = new Set();
  for (const s of segs) if (s.ci >= a && s.ci <= b && s.from < hi && s.to > lo) out.add(s.slot);
  return out;
}
