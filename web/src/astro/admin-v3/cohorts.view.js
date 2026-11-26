// The new Admin (v3): the rules of the Applications switch (open or close applications for a cohort), as pure functions.
// From the paused Cohorts draft (12 Nov 2026); its paper look is gone, superseded by the approved Apple look, which
// draws the switch in applications.switch.view.js (mockups/admin-desk/apple-settings, the group "Applications for
// Cohort 3"). The rules: applications-switch-plan.md (sections 3, 4 and 7); closing soon is the last 3 days (owner,
// 12 Nov). The server side is cohortSetup op 'applications' (firebase/functions/src/cohort/admin-api.js), which checks
// everything again: these checks only say early, in words, what the server would refuse.
//
// Pure: no DOM, no Firebase, no clock. The caller hands in the record, the zone and the time.

import { atLocalTime, localDate, zoneAbbr, zonedParts } from '../../../../shared/time.js';

const DAY = 86400000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAY = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const MOVED_ON = Object.freeze(['Reviewing', 'Onboarding', 'Running', 'Closing', 'Closed', 'Archived']);

// ---------- dates in words, in the home zone ----------

// "Mon 7 Dec" or "Mon 7 Dec 2026"
export function dayWords(ms, zone, year = false) {
  const p = zonedParts(ms, zone);
  return `${WEEKDAY[p.weekday]} ${p.day} ${MONTHS[p.month - 1]}${year ? ` ${p.year}` : ''}`;
}
// "9:00 am" (no zone)
export function clockWords(ms, zone) {
  const p = zonedParts(ms, zone);
  return `${p.hour % 12 === 0 ? 12 : p.hour % 12}:${String(p.minute).padStart(2, '0')} ${p.hour < 12 ? 'am' : 'pm'}`;
}
// the year only when it is not this year: "Mon 11 Jan 2027"
const dayNear = (ms, zone, now) => dayWords(ms, zone, zonedParts(ms, zone).year !== zonedParts(now, zone).year);
const at = (date, hhmm, zone) => (date && zone ? atLocalTime(date, hhmm, zone) : null);
const dateIn = (ms, zone) => (ms != null && zone ? localDate(ms, zone) : '');
export const addDays = (date, n) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// "2 days left", "5 hours left"
export function leftWords(ms) {
  if (!(ms > 0)) return 'Closing now';
  if (ms >= DAY) return `${plural(Math.floor(ms / DAY), 'day')} left`;
  if (ms >= 3600000) return `${plural(Math.floor(ms / 3600000), 'hour')} left`;
  return 'Under an hour left';
}
// "Opens in 6 days", "Opens in 5 hours"
export function opensInWords(ms) {
  if (ms >= DAY) return `Opens in ${plural(Math.ceil(ms / DAY), 'day')}`;
  if (ms >= 3600000) return `Opens in ${plural(Math.ceil(ms / 3600000), 'hour')}`;
  return 'Opens within the hour';
}

// ---------- the state words ----------

export const PILL = Object.freeze({ notset: 'Not taking applications', scheduled: 'Scheduled', open: 'Open', closing: 'Closing soon', closed: 'Closed' });

// ---------- the dates the admin works with ----------

// The three dates (YYYY-MM-DD in the home zone) a fresh form starts from: the saved window, else the dates the
// older v2 screen kept (passed in as fallback).
export function draftFrom(win, zone, fallback = {}) {
  return {
    openDate: dateIn(win?.openAt, zone) || fallback.openDate || '',
    closeDate: dateIn(win?.closeAt, zone) || fallback.closeDate || '',
    startDate: dateIn(win?.startAt, zone) || fallback.startDate || '',
    moveDate: '',
    reopenDate: '',
  };
}

// The instants the form means: open 9:00 am (empty or today or earlier = now), close 11:59 pm, course start midnight
export function draftWindow(draft, zone, now) {
  const today = zone ? localDate(now, zone) : '';
  const o = !draft.openDate || draft.openDate <= today ? now : at(draft.openDate, '09:00', zone);
  return { openAt: o, closeAt: at(draft.closeDate, '23:59', zone), startAt: at(draft.startDate, '00:00', zone), opensNow: !draft.openDate || draft.openDate <= today };
}

// The date Reopen until offers first: a week on from today, kept before the course starts
export function reopenDefault(win, zone, now) {
  if (!zone) return '';
  let d = addDays(localDate(now, zone), 7);
  if (win?.startAt != null) {
    const last = addDays(localDate(win.startAt, zone), -1);
    if (d > last) d = last;
  }
  return d;
}

// ---------- the checks (plan section 4), in the words of the plan ----------

const MSG = Object.freeze({
  closeBeforeOpen: 'Applications must close after they open.',
  closePassed: 'The close date has already passed.',
  noClose: 'Pick the date applications close.',
  startBeforeClose: 'The course must start after applications close.',
  noZone: 'Set the home zone in Settings first.',
  notReady: 'Give the cohort a name and turn on a track first.',
});
export const CHECK_WORDS = MSG;

// Ready to open: the list, each { key, ok, label }, and the one message to show (the first that fails)
export function readyChecks({ cohort, draft, zone, now, others = [] }) {
  const w = zone ? draftWindow(draft, zone, now) : { openAt: null, closeAt: null, startAt: null };
  const closeOk = w.closeAt != null && w.openAt != null && w.closeAt > w.openAt;
  const notPast = w.closeAt != null && w.closeAt > now;
  // no course start yet is fine (the server checks it only when one is set, as here)
  const startOk = w.startAt == null || (w.closeAt != null && w.startAt > w.closeAt);
  const on = (cohort?.tracks || []).filter((t) => t.active !== false).length;
  const named = !!String(cohort?.name ?? '').trim();
  const other = others[0] || null;
  const list = [
    // the words match what the page shows: no close date yet is "pick one", never "has already passed" (first-run test)
    { key: 'close', ok: closeOk && notPast, label: 'Close date is after the open date', message: w.closeAt == null ? MSG.noClose : !notPast ? MSG.closePassed : MSG.closeBeforeOpen },
    { key: 'start', ok: startOk, label: 'Course starts after applications close', message: MSG.startBeforeClose },
    { key: 'zone', ok: !!zone, label: zone ? `Home zone is set (${zoneAbbr(now, zone)})` : 'Home zone is set', message: MSG.noZone },
    {
      key: 'other',
      ok: !other,
      label: 'No other cohort is taking applications',
      message: other ? `${other.name} is taking applications until ${other.until}. Close it first.` : '',
    },
    { key: 'named', ok: named && on > 0, label: named && on ? `Name set, ${plural(on, 'track')} on` : 'Name set, a track on', message: MSG.notReady },
  ];
  // the zone first: without it no date can be read
  const order = ['zone', 'close', 'start', 'other', 'named'];
  const first = order.map((k) => list.find((x) => x.key === k)).find((x) => !x.ok);
  return { list, ready: !first, message: first ? first.message : '' };
}

// A new close date for Reopen or Move the close date: still ahead, and before the course starts
export function closeCheck(date, win, zone, now) {
  const c = at(date, '23:59', zone);
  if (!zone) return MSG.noZone;
  if (c == null || c <= now) return MSG.closePassed;
  if (win?.startAt != null && win.startAt <= c) return MSG.startBeforeClose;
  return '';
}

// ---------- what each press does ----------

// The buttons of a state: { act, label, fill, disabled }. act is the callable's action.
export function buttonsFor({ state, draft, saved, win = null, zone, now, ready, movedOn }) {
  const w = zone ? draftWindow(draft, zone, now) : { opensNow: true };
  if (state === 'notset') {
    if (w.opensNow) return [{ act: 'open', label: 'Open applications now', fill: true, disabled: !ready }];
    return [{ act: 'schedule', label: `Schedule for ${dayWords(w.openAt, zone)}`, fill: true, disabled: !ready }];
  }
  if (state === 'scheduled') {
    const changed = ['openDate', 'closeDate', 'startDate'].some((k) => (draft[k] || '') !== (saved[k] || ''));
    const out = [
      { act: 'open', label: 'Open now instead', fill: true, disabled: !ready },
      { act: 'cancel', label: 'Cancel schedule', fill: false, disabled: false },
    ];
    if (changed) out.push({ act: 'schedule', label: 'Save dates', fill: false, disabled: !ready || w.opensNow });
    return out;
  }
  if (state === 'open' || state === 'closing') {
    const out = [{ act: 'close', label: 'Close now', fill: false, disabled: false }];
    if (draft.moveDate && draft.moveDate !== saved.closeDate) out.push({ act: 'reopen', label: 'Save new close date', fill: true, disabled: !!closeCheck(draft.moveDate, win, zone, now) });
    return out;
  }
  if (state === 'closed' && !movedOn) return [{ act: 'reopen', label: 'Reopen until', fill: true, disabled: false }];
  return [];
}

// The input the callable gets for a press (plan section 5): dates as YYYY-MM-DD in the home zone
export function inputFor({ id, act, state, draft, saved, zone, now, version }) {
  const today = zone ? localDate(now, zone) : '';
  let { openDate, closeDate, startDate } = state === 'notset' || state === 'scheduled' ? draft : saved;
  if (act === 'open') openDate = today;
  if (act === 'reopen') closeDate = state === 'closed' ? draft.reopenDate : draft.moveDate;
  return { op: 'applications', id, action: act, openDate: openDate || '', closeDate: closeDate || '', startDate: startDate || '', version: version ?? 0 };
}

// What Undo sends after a press: the action that puts back the window as it was (plan section 7)
export function undoFor(act, before) {
  const dates = { openDate: before.openDate || '', closeDate: before.closeDate || '', startDate: before.startDate || '' };
  if (act === 'open' || act === 'schedule') return before.state === 'scheduled' ? { action: 'schedule', ...dates } : { action: 'cancel', ...dates };
  if (act === 'cancel') return { action: 'schedule', ...dates };
  if (act === 'close') return { action: 'reopen', ...dates };
  if (act === 'reopen') return before.state === 'closed' ? { action: 'close', ...dates } : { action: 'reopen', ...dates };
  return null;
}

// The toast after a press
export function toastFor(act, beforeState) {
  if (act === 'open') return 'Applications are open';
  if (act === 'schedule') return beforeState === 'scheduled' ? 'New dates saved' : 'Applications scheduled';
  if (act === 'cancel') return 'Schedule cancelled';
  if (act === 'close') return 'Applications closed';
  if (act === 'reopen') return beforeState === 'closed' ? 'Applications reopened' : 'Close date moved';
  return 'Saved';
}

// The confirm dialog of a press (plan section 7): title, the bold line, the rest, the three dates and the button
export function confirmFor({ act, state, name, draft, saved, win, zone, now, count }) {
  const abbr = zone ? zoneAbbr(now, zone) : '';
  const long = (ms, time) => (ms == null ? 'Not set' : `${dayWords(ms, zone, true)}${time ? `, ${clockWords(ms, zone)} ${abbr}` : ''}`);
  const short = (ms) => `${dayWords(ms, zone)}, ${clockWords(ms, zone)} ${abbr}`;
  const d = state === 'notset' || state === 'scheduled' ? draftWindow(draft, zone, now) : win;
  let opens = d.openAt;
  let closes = d.closeAt;
  const starts = d.startAt;
  const n = Number.isFinite(count) ? count : null;
  let out;
  if (act === 'open') {
    opens = now;
    out = { title: `Open applications for ${name}?`, bold: 'Real people can apply as soon as you press this.', text: 'The website shows "Applications open" within 10 minutes.', button: 'Open applications', cancel: 'Cancel' };
  } else if (act === 'schedule' && state === 'scheduled') {
    out = { title: `Save the new dates for ${name}?`, bold: `Real people can apply from ${short(opens)}.`, text: `Until then the website says applications open on ${dayWords(opens, zone)}.`, button: 'Save dates', cancel: 'Cancel' };
  } else if (act === 'schedule') {
    out = { title: `Schedule applications for ${name}?`, bold: `Real people can apply from ${short(opens)}.`, text: `Until then the website says applications open on ${dayWords(opens, zone)}.`, button: 'Schedule', cancel: 'Cancel' };
  } else if (act === 'cancel') {
    out = { title: `Cancel the schedule for ${name}?`, bold: `Applications do not open on ${dayWords(saved.openAt ?? opens, zone)}.`, text: 'The cohort goes back to not taking applications.', button: 'Cancel schedule', cancel: 'Keep the schedule' };
  } else if (act === 'close') {
    closes = now;
    const kept = n == null ? 'The applications already in are kept.' : `The ${plural(n, 'application')} already in ${n === 1 ? 'is' : 'are'} kept.`;
    out = { title: 'Close applications now?', bold: 'No one can start or send an application after this.', text: kept, button: 'Close now', cancel: 'Cancel' };
  } else if (act === 'reopen') {
    closes = at(state === 'closed' ? draft.reopenDate : draft.moveDate, '23:59', zone);
    out =
      state === 'closed'
        ? { title: `Reopen applications for ${name}?`, bold: `Real people can apply again until ${short(closes)}.`, text: 'The website shows it within 10 minutes.', button: 'Reopen', cancel: 'Cancel' }
        : { title: `Move the close date for ${name}?`, bold: `Applications now close ${short(closes)}.`, text: 'The website shows the new date within 10 minutes.', button: 'Save new close date', cancel: 'Cancel' };
  } else return null;
  out.rows = [
    ['Opens', act === 'open' ? 'Now' : long(opens, true)],
    ['Closes', act === 'close' ? 'Now' : long(closes, true)],
    ['Course starts', long(starts, false)],
  ];
  return out;
}


// The words for a failed press: the server's message key (plan section 4), else a plain sentence, else the page's own
const KEY_WORDS = Object.freeze({
  closeBeforeOpen: MSG.closeBeforeOpen,
  closePassed: MSG.closePassed,
  startBeforeClose: MSG.startBeforeClose,
  noHomeZone: MSG.noZone,
  noZone: MSG.noZone,
  notReady: MSG.notReady,
  notAdmin: 'Only the owner and admins can open or close applications.',
  stale: 'Someone else changed this cohort. Reload the page and try again.',
  signIn: 'Sign in again to do this.',
  unverified: 'Verify your email address first.',
  noCohort: 'This cohort no longer exists. Reload the page.',
  movedOn: 'The cohort has moved on, so applications cannot reopen.',
});
export function errorWords(e) {
  const key = typeof e?.message === 'string' ? e.message.replace(/^.*\//, '').trim() : '';
  if (KEY_WORDS[key]) return KEY_WORDS[key];
  const d = e?.details;
  if (d && typeof d.message === 'string' && /\s/.test(d.message)) return d.message;
  const m = e?.message;
  if (typeof m === 'string' && /\s/.test(m) && /[.!?]$/.test(m.trim()) && !/\b(function|undefined|TypeError|firebase|functions\/)/i.test(m)) return m;
  if (e?.code === 'functions/permission-denied') return KEY_WORDS.notAdmin;
  if (e?.code === 'functions/aborted') return KEY_WORDS.stale;
  return 'That did not go through. Try again.';
}
