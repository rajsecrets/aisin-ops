// The one sample of Cohort 2's groups, tracks, facilitators and classes (?mock=1, review mode only, never the live site).
// Before this file Today, Calendar, Groups, Library and Docs each wrote their own week: Group C met on Monday at 6 pm on
// Calendar, Thursday at 7:30 pm on Today and some other day on Groups; class 3 was "Detecting danger" in Library and
// "Specification gaming" in Docs (audit 25 Nov, U01, U33, U46). Now every page's sample reads the week from here.
//
// The facts are the ones of mockups/cohort-admin/DATA.md, the source of the People sample (admin-v2/people.seed.js):
//   six groups, A to C Technical AI Safety, D to F AI Governance, one two hour class a week each, six classes
//   class 1 in the week of Mon 16 Nov 2026, so the sample day (Tue 1 Dec, sample.today.js) is in week 3 of 6
//   Group E's class 3 moved a day on, from Sat 5 Dec to Sun 6 Dec (Today's sample says Dhruv moved it)
// Plain data and small pure helpers, no imports, so the old Admin's samples and the load seed can read it too.

export const HOME_ZONE = 'Asia/Kolkata';
export const FIRST_WEEK = '2026-11-16'; // the Monday of class 1, in the home zone
export const CLASS_COUNT = 6;
export const CLASS_MINUTES = 120;
const IST_MIN = 330; // the home zone's offset from UTC in minutes (India has no clock change)

export const TRACKS = Object.freeze({
  technical: Object.freeze({ id: 'technical', name: 'Technical AI Safety', short: 'Technical' }),
  governance: Object.freeze({ id: 'governance', name: 'AI Governance', short: 'Governance' }),
});

/** The facilitators of the sample (the People sample's named facilitators). Omar leads no group: the substitute pool. */
export const FACILITATORS = Object.freeze({
  priya: Object.freeze({ key: 'priya', name: 'Priya Sharma', track: 'technical' }),
  rahul: Object.freeze({ key: 'rahul', name: 'Rahul Desai', track: 'technical' }),
  nisha: Object.freeze({ key: 'nisha', name: 'Nisha Verma', track: 'technical' }),
  omar: Object.freeze({ key: 'omar', name: 'Omar Farooq', track: 'technical', pool: true }),
  sana: Object.freeze({ key: 'sana', name: 'Sana Khan', track: 'governance' }),
  dhruv: Object.freeze({ key: 'dhruv', name: 'Dhruv Patel', track: 'governance' }),
  leela: Object.freeze({ key: 'leela', name: 'Leela Rao', track: 'governance' }),
});

// letter, track, facilitators (the first leads), weekday (0 = Monday), local start, members
const G = (letter, track, facilitators, weekday, start, size) => Object.freeze({ letter, name: `Group ${letter}`, track, facilitators: Object.freeze(facilitators), weekday, start, size });
export const GROUPS = Object.freeze([
  G('A', 'technical', ['priya'], 1, '19:00', 8),
  G('B', 'technical', ['rahul'], 2, '20:00', 8),
  G('C', 'technical', ['priya', 'nisha'], 3, '19:30', 8),
  G('D', 'governance', ['sana'], 1, '20:00', 6),
  G('E', 'governance', ['dhruv'], 5, '10:30', 6),
  G('F', 'governance', ['leela'], 5, '16:00', 6),
]);

/** classes that moved from their weekly time: letter -> { class number: days later } */
export const MOVES = Object.freeze({ E: Object.freeze({ 3: 1 }) });

/** past classes with no check-in yet: letter -> { class number: 'Unconfirmed' }. Today flags them (Group B, class 2 has not
 *  checked in) and Classes shows the same, so the two never disagree. Not Group D: Rohan M. missed its class 2 in the People
 *  sample (slides 37 and 38), and a missed mark needs a class that was held. */
export const CHECKINS = Object.freeze({ B: Object.freeze({ 2: 'Unconfirmed' }) });

/** One name per class number, per track. Technical: the Library's units (library.units.json, the BlueDot course). */
export const CLASSES = Object.freeze({
  technical: Object.freeze(['The technical challenge with AI', 'Training safer models', 'Detecting danger', 'Understanding AI', 'Minimising harm', 'Start contributing']),
  governance: Object.freeze(['Why AI needs governing', 'Who governs AI today', 'Compute governance', 'Rules for frontier AI', 'Working across borders', 'Start contributing']),
});

export const groupOf = (letter) => GROUPS.find((g) => g.letter === String(letter).replace(/^Group /, '').toUpperCase()) || null;
export const facilitatorsOf = (letter) => (groupOf(letter)?.facilitators || []).map((k) => FACILITATORS[k]);
export const classTitle = (track, n) => CLASSES[track]?.[n - 1] || '';

const DAY_MS = 86400000;
const dayMs = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
const isoOf = (ms) => new Date(ms).toISOString().slice(0, 10);

/** The calendar day (home zone) of class n of a group, "2026-12-01" */
export function classDay(letter, n) {
  const g = groupOf(letter);
  if (!g || n < 1 || n > CLASS_COUNT) return null;
  return isoOf(dayMs(FIRST_WEEK) + ((n - 1) * 7 + g.weekday + (MOVES[g.letter]?.[n] || 0)) * DAY_MS);
}

/** The UTC start of class n of a group, in ms; planned: the weekly time, before any move */
export function classStart(letter, n, { planned = false } = {}) {
  const g = groupOf(letter);
  if (!g || n < 1 || n > CLASS_COUNT) return null;
  const [h, m] = g.start.split(':').map(Number);
  const day = dayMs(FIRST_WEEK) + ((n - 1) * 7 + g.weekday + (planned ? 0 : MOVES[g.letter]?.[n] || 0)) * DAY_MS;
  return day + (h * 60 + m - IST_MIN) * 60000;
}

/** "7:00 pm" for "19:00" */
export function timeText(hhmm) {
  const [h, m] = String(hhmm).split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

/** The cohort week (1 to CLASS_COUNT) that holds a calendar day, or null outside the course */
export function weekOfDay(iso) {
  const n = Math.floor((dayMs(iso) - dayMs(FIRST_WEEK)) / (7 * DAY_MS)) + 1;
  return n >= 1 && n <= CLASS_COUNT ? n : null;
}

/** Every class of every group: { letter, track, n, title, start, end } */
export function allClasses() {
  return GROUPS.flatMap((g) => Array.from({ length: CLASS_COUNT }, (_, i) => {
    const start = classStart(g.letter, i + 1);
    return { letter: g.letter, group: g.name, track: g.track, n: i + 1, title: classTitle(g.track, i + 1), start, end: start + CLASS_MINUTES * 60000 };
  }));
}
