// The one "today" of every sample (?mock=1, review mode only, never the live site). Before this file the samples each
// had their own day: Today and Feedback said Tue 1 December, Classes said 17 to 22 November, Hackathons said 18
// November, and Docs and Forms read the real clock. Now every sample reads the day written here.
//
//   SAMPLE_NOW      the moment: Tue 1 Dec 2026, 9:40 pm IST (16:10 UTC), the day of the cohort design (DATA.md), Cohort 2, week 3 of 6
//   SAMPLE_DAY      the calendar day in IST, "2026-12-01"
//   dayOffset(n)    the calendar day n days from SAMPLE_DAY, "2026-12-04"
//   atOffset(n)     SAMPLE_NOW plus n days, in ms
//   installSampleClock(win, search, hostOk)
//                   makes the browser's own clock start at SAMPLE_NOW (and run on from there), so a sample that asks the
//                   clock (the sample of a page this file cannot edit) gets the same day. Review mode only. It is a
//                   plain function declaration with no outer name, because layouts/AdminApple.astro writes it into the
//                   page's head as text, so it runs before any page script. Keep it that way.
//
// Nothing here is read on the live site: installSampleClock does nothing unless the address has mock=1 on a host that
// allows review mode.

export const SAMPLE_NOW = Date.UTC(2026, 11, 1, 16, 10);
export const SAMPLE_DAY = '2026-12-01';

const DAY_MS = 86400000;

export const atOffset = (n) => SAMPLE_NOW + n * DAY_MS;
export const dayOffset = (n) => new Date(Date.UTC(2026, 11, 1) + n * DAY_MS).toISOString().slice(0, 10);

/** days from the first calendar day to the second ("2026-11-18" to "2026-12-01" is 13) */
export const daysFrom = (a, b) => Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / DAY_MS);

export function installSampleClock(win, search, hostOk) {
  try {
    if (!win || !win.Date || !hostOk || new URLSearchParams(search || '').get('mock') !== '1') return false;
    if (win.__aisinSampleClock) return true;
    var RealDate = win.Date;
    var offset = Date.UTC(2026, 11, 1, 16, 10) - RealDate.now();
    // a plain function that shares the real Date's prototype, not a subclass: every date, even one the browser makes itself
    // (structuredClone, JSON of a Firestore stamp), is an instance of both, so "x instanceof Date" never changes its answer
    var SampleDate = function SampleDate() {
      var at = RealDate.now() + offset;
      if (!new.target) return new RealDate(at).toString();
      return arguments.length ? new (Function.prototype.bind.apply(RealDate, [null].concat(Array.prototype.slice.call(arguments))))() : new RealDate(at);
    };
    Object.setPrototypeOf(SampleDate, RealDate);
    SampleDate.prototype = RealDate.prototype;
    SampleDate.now = function () {
      return RealDate.now() + offset;
    };
    win.Date = SampleDate;
    win.__aisinSampleClock = true;
    return true;
  } catch (e) {
    return false;
  }
}
