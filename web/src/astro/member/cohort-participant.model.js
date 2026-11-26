// Participant dashboard (task T27): the view model of the four tabs (Today, Course, Group, Me) from the person's own
// records. Pure: no clock, no DOM, no Firebase. The caller passes `now` (the server's time when it has it) and the
// person's zone; every time a person reads is written here with shared/time.js and the zone's short name.
//
// Approved look: slides 53 and 54 (the dashboard and its three moments on the phone), 76 (the four tabs), 80 (tablet).
// Rules: LOGIC 2.4 (participant states), 2.7 and 2.8 (instances and the feedback window), 5.5 (marks, make-ups,
// provisional misses), DECISIONS-v3 (Your row in our own session doc, the certificate rule), the participant review
// fixes G3 (I was on the call), G8 (Your row), G13 (visitor seats), G16 (open requests on Me), G17 (Cannot make it is a
// button), G18 (two clocks), G30 (time zone and Change my group on Me), G34 (the day when a time crosses midnight).
//
// Input (cohort-participant.data.js builds it; cohort-participant.mock.js has samples):
//   { now, zone, me: {uid, name}, cohort, member, group, sessions, visits, marks, sent, people, curriculum, docs,
//     makeUps, requests, reflection, certificate, links, publishAt, problems }
// Every part but now, zone and me may be missing; the page then says less, never something wrong.

import { MEMBER } from '../../../../shared/schemas/cohort-limits.js';
import { getSetting } from '../../../../shared/settings.js';
import { siteUrl } from '../../static/site-links.js';
import { addDaysToDate, feedbackReminderAt, feedbackWindow, formatDateTime, formatTime, isZone, localDate, sessionEnd, toInstant, zoneAbbr, zonedParts } from '../../../../shared/time.js';
import { todayVm } from './cohort-participant.today.js';
import { tableVm } from './cohort-participant.group.js';

export const TABS = Object.freeze([
  ['today', 'Today'],
  ['course', 'Course'],
  ['group', 'Group'],
  ['me', 'Me'],
]);

// the pages this dashboard links to (owned by other tasks; the coordinator may change them in one place)
export const ROUTES = Object.freeze({
  confirm: '/account/confirm', // T14: free hours, zone, Leave the course
  feedback: '/account/feedback', // T23
  requests: '/account/requests', // T26
  chooseGroup: '/account/choose-group', // T19
  settings: '/account/settings', // email preferences
  apply: '/apply',
  courses: siteUrl('/technical-ai-safety'), // a website page: its full address (static/site-links.js)
});

const PLACED = ['Placed', 'OnTrack', 'AtRisk', 'OutOfReach', 'RemovalPending'];
const ATTENDED = ['Attended', 'AttendedElsewhere'];
const OPEN_REQUEST = {
  switchWeek: ['Booked'],
  switchGroup: ['Submitted', 'WaitingForTeam', 'Approved'],
  switchTrack: ['Submitted', 'WaitingForTeam', 'Approved'],
  defer: ['Submitted', 'WaitingForTeam', 'Approved'],
  notPlaced: ['Submitted', 'WaitingForTeam', 'Approved'],
};
const REQUEST_LABEL = {
  switchWeek: 'Another group for one week',
  switchGroup: 'Change my group',
  switchTrack: 'Change my track',
  defer: 'Move to the next cohort',
  notPlaced: 'Pick a group',
};
const STATUS_LABEL = { Booked: 'Booked', Submitted: 'Sent', WaitingForTeam: 'Waiting for the team', Approved: 'Approved, starts soon' };
const DAYS = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
const SHORT_DAYS = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// ---------- small helpers ----------

export const ms = (x) => {
  if (x == null) return null;
  if (typeof x?.toMillis === 'function') return x.toMillis(); // a Firestore Timestamp
  if (typeof x === 'object' && typeof x.seconds === 'number') return x.seconds * 1000 + Math.round((x.nanoseconds || 0) / 1e6);
  try {
    return toInstant(x);
  } catch {
    return null;
  }
};

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "2 hours", "1 hour", "90 minutes" */
export function lengthText(min) {
  if (!Number.isFinite(min) || min <= 0) return '';
  if (min % 60 === 0) return plural(min / 60, 'hour');
  return `${min} minutes`;
}

/** "Priya S." from "Priya Sharma"; "Priya" alone stays "Priya" */
export function shortName(name) {
  const w = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!w.length) return '';
  return w.length === 1 ? w[0] : `${w[0]} ${[...w[w.length - 1]][0].toLocaleUpperCase('en-IN')}.`;
}
export const firstName = (name) => String(name ?? '').trim().split(/\s+/)[0] || '';

const h12 = (p) => `${p.hour % 12 === 0 ? 12 : p.hour % 12}:${String(p.minute).padStart(2, '0')}`;
const ampm = (p) => (p.hour < 12 ? 'am' : 'pm');

/** "7:00 to 9:00 pm IST", "11:00 am to 1:00 pm IST" */
export function timeRange(start, end, zone) {
  const a = zonedParts(start, zone);
  const b = zonedParts(end, zone);
  const left = ampm(a) === ampm(b) ? h12(a) : `${h12(a)} ${ampm(a)}`;
  return `${left} to ${h12(b)} ${ampm(b)} ${zoneAbbr(end, zone)}`;
}

/** "Tue 8 Dec" */
export const dateOnly = (instant, zone) => formatDateTime(instant, zone).split(',')[0];

/** "Tuesday 1 December" */
export function longDate(instant, zone) {
  const p = zonedParts(instant, zone);
  return `${DAYS[p.weekday]} ${p.day} ${MONTHS[p.month - 1]}`;
}

/** "today, 7:00 pm IST", "tomorrow, 7:00 pm IST" or "Tue 8 Dec, 7:00 pm IST" */
export function whenText(instant, now, zone) {
  const d = localDate(instant, zone);
  const today = localDate(now, zone);
  if (d === today) return `today, ${formatTime(instant, zone)}`;
  if (d === addDaysToDate(today, 1)) return `tomorrow, ${formatTime(instant, zone)}`;
  return formatDateTime(instant, zone);
}
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** A closing time: the clock alone when it is still today for the person, else the day too (G34). */
export function untilText(instant, now, zone) {
  return localDate(instant, zone) === localDate(now, zone) ? formatTime(instant, zone) : formatDateTime(instant, zone);
}

/** The group's time beside the person's when the two read differently (G18), else ''. */
function groupClock(instant, zone, groupZone) {
  if (!groupZone || groupZone === zone || !isZone(groupZone)) return '';
  const theirs = formatTime(instant, groupZone);
  return formatTime(instant, zone) === theirs ? '' : `${theirs}, your group's time`;
}

const url = (path, params) => {
  const q = Object.entries(params || {})
    .filter(([, v]) => v != null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  return q ? `${path}?${q}` : path;
};

// ---------- instances and marks ----------

/** The instance of each session number that stands now: not Cancelled, the latest start (a new date after Not held). */
export function instancesByNumber(sessions) {
  const by = new Map();
  for (const s of sessions || []) {
    if (!s || s.status === 'Cancelled' || !Number.isInteger(s.number)) continue;
    const start = ms(s.startsAt);
    if (start == null) continue;
    const prev = by.get(s.number);
    if (!prev || start > prev.start || (start === prev.start && (s.version || 0) > (prev.version || 0))) {
      by.set(s.number, { ...s, start });
    }
  }
  return by;
}

function windowOf(inst, windowHours) {
  const w = feedbackWindow(inst.start, windowHours);
  const extended = ms(inst.windowClosesAt);
  return { opensAt: w.opensAt, closesAt: extended ?? w.closesAt };
}

/**
 * The mark of each session number for this person (LOGIC 5.5). The server's marks win; a number the server did not
 * send is read from the instance alone, with only what the instance can tell: not yet, form open, sent, waiting for a
 * check-in, not held. It never guesses Attended or Missed.
 */
export function marksFor({ count, inst, marks, sent, now, windowHours }) {
  const given = new Map((marks || []).filter((m) => Number.isInteger(m?.number)).map((m) => [m.number, m]));
  const sentIds = new Set(sent || []);
  const out = [];
  for (let n = 1; n <= count; n++) {
    const i = inst.get(n);
    const g = given.get(n);
    let value = g?.value;
    if (!value || value === 'OpenNow' || value === 'NotYet') {
      if (!i) value = value || 'NotYet';
      else if (i.status === 'NotHeld') value = 'NotHeld';
      else if (i.start > now) value = 'NotYet';
      else if (now < windowOf(i, windowHours).closesAt) value = sentIds.has(i.id) ? 'Sent' : 'OpenNow';
      else if (i.status === 'Unconfirmed') value = 'PendingCheckin';
      else value = value || (sentIds.has(i.id) ? 'Sent' : 'Waiting');
    }
    out.push({
      number: n,
      value,
      final: g?.final !== false,
      makeUpCloseAt: ms(g?.makeUpCloseAt),
      hostGroupName: g?.hostGroupName || '',
      hostStart: ms(g?.hostStartsAt),
    });
  }
  return out;
}

/** Counts toward the certificate (LOGIC 5.5 "Held for you", R2, R3). */
export function progressCounts({ marks, maxMissed, finalMisses }) {
  const notForYou = marks.filter((m) => m.value === 'NotHeldForThem').length;
  const held = marks.length - notForYou;
  const attended = marks.filter((m) => ATTENDED.includes(m.value)).length;
  const missed = Number.isInteger(finalMisses) ? finalMisses : marks.filter((m) => m.value === 'Missed' && m.final).length;
  const needed = Math.max(0, held - maxMissed);
  return { held, attended, missed, needed, canMiss: Math.max(0, maxMissed - missed) };
}

// ---------- the build ----------

/** The whole view model of the dashboard. */
export function buildParticipant(input) {
  const now = ms(input?.now) ?? 0;
  const zone = isZone(input?.zone) ? input.zone : 'UTC';
  const me = input?.me || {};
  const cohort = input?.cohort || null;
  const member = input?.member || null;
  const people = input?.people || {};
  const links = input?.links || {};
  const base = {
    now,
    zone,
    zoneAbbr: zoneAbbr(now, zone),
    dateLine: longDate(now, zone),
    firstName: firstName(me.name),
    tabs: TABS.map(([id, label]) => ({ id, label })),
    problems: input?.problems || [],
  };

  if (!cohort || !member || member.role === 'facilitator') {
    return { ...base, state: 'none', hello: base.firstName ? `Hi ${base.firstName}` : 'Your course', moment: noneMoment() };
  }

  const trackId = member.trackId;
  const track = (cohort.tracks || []).find((t) => t.id === trackId) || null;
  const set = (key) => getSetting(cohort, trackId, key);
  const count = set('sessionCount');
  const maxMissed = set('maxMissed');
  const windowHours = set('feedback.windowHours');
  const reflectionRequired = set('reflectionRequired');
  const group = input?.group && input.group.id === member.groupId ? input.group : null;
  const groupZone = group?.schedule?.tz || null;
  const own = (input?.sessions || []).filter((s) => !group || s.groupId === group.id);
  const inst = instancesByNumber(own);
  const marks = marksFor({ count, inst, marks: input?.marks, sent: input?.sent, now, windowHours });
  const counts = progressCounts({ marks, maxMissed, finalMisses: member.finalMisses });
  const curriculum = new Map((input?.curriculum || []).map((c) => [c.number, c]));
  const docs = input?.docs || {};
  const status = member.status;
  const closed = MEMBER.closedStatuses.includes(status);
  const facNames = (group?.facilitatorUids || []).map((u) => shortName(people[u]?.name)).filter(Boolean);
  const ctx = { now, zone, groupZone, group, cohort, trackId, inst, marks, counts, maxMissed, windowHours, curriculum, docs, links, facNames, set, status, input };

  const eyebrow = [cohort.name, track?.name, group?.name].filter(Boolean).join(', ');
  const vm = {
    ...base,
    state: closed ? 'closed' : 'active',
    status,
    cohortId: cohort.id,
    eyebrow,
    hello: base.firstName ? `Hi ${base.firstName}` : 'Your course',
    calendarNote: group && PLACED.includes(status) ? `Invites are in your Google Calendar. Times are in your time zone (${base.zoneAbbr}).` : `Times are in your time zone (${base.zoneAbbr}).`,
    moment: moment(ctx),
    progress: closed && status !== 'MovedToNext' ? null : progress(ctx, reflectionRequired),
    weeks: weeks(ctx),
    reflectionRow: reflectionRow(ctx),
    group: groupVm(ctx, people, me),
    me: meVm(ctx, member, me, closed),
    changes: closed ? [] : changes(ctx),
  };
  // Me A (M30, approved 25 Nov 2026): the path to the certificate, her card and her facilitator
  vm.path = vm.progress ? pathVm(ctx, reflectionRequired) : null;
  vm.card = cardVm(ctx, member, me, track, closed);
  vm.facilitator = facilitatorVm(ctx, people, me);
  vm.courseTitle = [track?.name, cohort.name].filter(Boolean).join(', ');
  vm.barShare = count ? Math.min(1, counts.attended / count) : 0;
  // Today A (M30, approved 25 Nov 2026): the next or live class as a ticket and the sheet before it
  vm.today = todayVm(ctx, vm.moment, nextInstance(ctx));
  // Group A (M30, approved 25 Nov 2026, made cleaner): the round table, who wrote this week's row, the newest rows
  vm.table = tableVm(ctx, vm.facilitator, people, me);
  return vm;
}

function noneMoment() {
  return {
    kind: 'none',
    eyebrow: 'Your course',
    title: 'You are not in a course yet',
    text: 'When you join a cohort, your classes, your group and your certificate show here.',
    primary: { label: 'See the course', href: ROUTES.courses },
  };
}

// ---------- Today: the one next thing (slides 53, 54) ----------

function sessionBits(ctx, i) {
  const c = ctx.curriculum.get(i.number);
  const readings = c?.readings || [];
  const minutes = readings.reduce((a, r) => a + (Number(r.minutes) || 0), 0);
  const doc = ctx.docs[i.number] || null;
  const meet = i.meetLink || ctx.group?.calendar?.meetLink || '';
  const acts = [];
  if (doc) acts.push({ label: 'Class doc', sub: 'Your row first', href: doc, icon: 'doc' });
  if (readings.length) acts.push({ label: plural(readings.length, 'reading'), sub: minutes ? `about ${minutes} min` : '', href: c?.readingsHref || `#course-${i.number}`, icon: 'read' });
  return { title: c?.title || '', readings, doc, meet, acts };
}

function nextInstance(ctx) {
  const visits = (ctx.input?.visits || []).map((v) => ({ ...v, start: ms(v.startsAt), visit: true })).filter((v) => v.start != null);
  const away = new Set(visits.map((v) => v.number));
  const own = [...ctx.inst.values()].filter((i) => !away.has(i.number) && i.status !== 'NotHeld');
  return [...own, ...visits].sort((a, b) => a.start - b.start);
}

function moment(ctx) {
  const { status, now, zone } = ctx;
  const links = ctx.links;
  if (status === 'Confirmed') {
    const at = ms(ctx.input?.publishAt);
    return {
      kind: 'confirmed',
      eyebrow: 'Your place is confirmed',
      title: 'Your group comes soon',
      text: at ? `Your group and its time come on ${dateOnly(at, zone)}. We email you, and the invite lands in your Google Calendar.` : 'Your group and its time come once groups are published. We email you, and the invite lands in your Google Calendar.',
      primary: { label: 'Change my free hours', href: url(ROUTES.confirm, { cohort: ctx.cohort.id }), secondary: true },
    };
  }
  if (status === 'NotPlaced') {
    const by = ms(ctx.input?.pickBy);
    return {
      kind: 'notplaced',
      eyebrow: 'Pick your group',
      title: 'Choose a group that fits',
      text: `No group fitted all your free hours, so you choose one of the groups in your track that still has a seat.${by ? ` Pick by ${formatDateTime(by, zone)}.` : ''}`,
      primary: { label: 'See the groups', href: url(ROUTES.chooseGroup, { cohort: ctx.cohort.id }) },
    };
  }
  if (status === 'Eligible') {
    const r = ctx.input?.reflection || {};
    const closes = ms(r.closesAt);
    return {
      kind: 'reflection',
      eyebrow: 'Course reflection',
      title: 'Your certificate is one step away',
      text: `You came to enough sessions. Write your Course reflection${closes ? ` by ${formatDateTime(closes, zone)}` : ''} and your certificate comes by email. About 10 minutes.`,
      primary: r.href ? { label: 'Write my reflection', href: r.href } : null,
    };
  }
  if (status === 'ReflectionLapsed') {
    return { kind: 'lapsed', eyebrow: 'Course reflection', title: 'Your reflection link closed', text: 'Write to the team and they can open it again for you.', primary: { label: 'Write to us', href: 'mailto:contact@aisafetyindia.org', secondary: true } };
  }
  if (status === 'Certified') {
    const c = ctx.input?.certificate;
    return { kind: 'certified', eyebrow: 'Well done', title: 'Your certificate is ready', text: 'It lives on the website for good. Anyone can check it with its number.', primary: c?.href ? { label: 'See my certificate', href: c.href } : null };
  }
  if (status === 'NotCompleted') {
    return { kind: 'notcompleted', eyebrow: 'This cohort has ended for you', title: 'You did not complete this cohort', text: 'Thank you for the weeks you came. You are welcome in the next cohort.', primary: { label: 'Apply again', href: ROUTES.apply, secondary: true } };
  }
  if (status === 'Removed') return { kind: 'closed', eyebrow: 'Your place has ended', title: 'You are no longer in this cohort', text: 'You missed more classes than this course allows. You are welcome to apply for the next cohort.', primary: { label: 'Apply again', href: ROUTES.apply, secondary: true } };
  if (status === 'Withdrew') return { kind: 'closed', eyebrow: 'You left the course', title: 'You left this cohort', text: 'You can apply again for a later cohort.', primary: { label: 'Apply again', href: ROUTES.apply, secondary: true } };
  if (status === 'MovedToNext') return { kind: 'closed', eyebrow: 'Moved to the next cohort', title: 'See you in the next cohort', text: 'Your place moved to the next cohort. We email you when it opens.' };
  if (!PLACED.includes(status)) return { kind: 'wait', eyebrow: 'Your course', title: 'Nothing to do right now', text: 'We email you when there is a next step.' };

  // placed: the moment comes from the sessions
  const list = nextInstance(ctx);
  const live = list.find((i) => now >= i.start && now < sessionEnd(i.start, i.durationMin || 0));
  if (live) return liveMoment(ctx, live);

  const open = [...ctx.inst.values()]
    .filter((i) => i.status !== 'NotHeld' && now >= sessionEnd(i.start, i.durationMin || 0) && now < windowOf(i, ctx.windowHours).closesAt)
    .sort((a, b) => b.start - a.start)[0];
  const openMark = open && ctx.marks.find((m) => m.number === open.number);
  if (open && openMark?.value === 'OpenNow') return openMoment(ctx, open);

  const miss = ctx.marks.find((m) => m.value === 'Missed' && !m.final && m.makeUpCloseAt && m.makeUpCloseAt > now);
  if (miss) return missedMoment(ctx, miss);

  if (status === 'OutOfReach' || status === 'RemovalPending') {
    return {
      kind: 'outofreach',
      eyebrow: 'Your certificate',
      title: 'The certificate is out of reach',
      text: 'You missed more classes than this course allows. You can still come to your group for now, or move to the next cohort and start fresh.',
      primary: { label: 'Move to the next cohort', href: url(ROUTES.requests, { cohort: ctx.cohort.id, kind: 'defer' }) },
      sentNote: open && openMark?.value === 'Sent' ? `Class ${open.number} feedback is sent.` : '',
    };
  }

  const next = list.find((i) => i.start > now);
  if (next) return nextMoment(ctx, next, open && openMark?.value === 'Sent' ? open : null);
  return { kind: 'wait', eyebrow: ctx.group?.name || 'Your group', title: 'Your classes are done', text: 'Your Course reflection opens once your attendance is final. We email you.' };
}

function eyebrowFor(ctx, i, tail) {
  const who = i.visit ? i.groupName : ctx.group?.name;
  return [who, `Class ${i.number}`, tail].filter(Boolean).join(', ');
}

function liveMoment(ctx, i) {
  const { now, zone } = ctx;
  const b = sessionBits(ctx, i);
  const end = sessionEnd(i.start, i.durationMin || 0);
  const w = windowOf(i, ctx.windowHours);
  const mark = ctx.marks.find((m) => m.number === i.number);
  return {
    kind: 'live',
    eyebrow: eyebrowFor(ctx, i, 'now'),
    label: `On now, until ${formatTime(end, zone)}`,
    name: b.title || `Class ${i.number}`,
    lead: `Class ${i.number}${ctx.facNames.length ? ` with ${ctx.facNames.join(' and ')}` : ''}`,
    title: 'Your class is on now',
    text: [b.title, `until ${formatTime(end, zone)}${ctx.facNames.length ? ` with ${ctx.facNames.join(' and ')}` : ''}`].filter(Boolean).join(', '),
    primary: b.meet ? { label: 'Join the call', href: b.meet, icon: 'join', external: true } : null,
    acts: b.acts,
    box: mark?.value === 'Sent' ? null : { title: `Feedback is open until ${untilText(w.closesAt, now, zone)}.`, text: 'Sending it marks you present.' },
    feedback: mark?.value === 'Sent' ? null : { label: 'Give feedback', sub: 'About 2 minutes', href: url(ROUTES.feedback, { session: i.id }) },
    progressNote: true,
  };
}

function openMoment(ctx, i) {
  const { now, zone } = ctx;
  const w = windowOf(i, ctx.windowHours);
  const reminderH = ctx.set('feedback.reminderHours');
  let reminder = '';
  if (typeof reminderH === 'number' && ctx.set('auto.feedbackReminder') !== 'Off') {
    try {
      const at = feedbackReminderAt({ startAt: i.start, sessionMinutes: i.durationMin || 0, windowHours: ctx.windowHours, reminderHours: reminderH });
      if (at && at > now && at < w.closesAt) reminder = ` One reminder email comes at ${untilText(at, now, zone)} if it is still open.`;
    } catch {
      reminder = '';
    }
  }
  return {
    kind: 'open',
    eyebrow: eyebrowFor(ctx, i, 'ended'),
    title: 'Thanks for coming',
    box: { title: `Feedback is open until ${untilText(w.closesAt, now, zone)}.`, text: 'Sending it marks you present.' },
    feedback: { label: 'Give feedback', sub: 'About 2 minutes', href: url(ROUTES.feedback, { session: i.id }), hero: true },
    text: `Not marked yet for Class ${i.number}.${reminder}`,
  };
}

function missedMoment(ctx, m) {
  const { now, zone, counts, maxMissed } = ctx;
  const after = counts.missed + 1;
  const risk =
    after > maxMissed ? 'If this stays missed, the certificate is out of reach.' : after === maxMissed ? 'One more and the certificate is out of reach.' : `You can still miss ${plural(maxMissed - after, 'more class', 'more classes')} after this one.`;
  const options = (ctx.input?.makeUps || [])
    .map((g) => ({ ...g, start: ms(g.startsAt) }))
    .filter((g) => g.start != null && g.start > now && (g.seatsLeft ?? 1) > 0)
    .sort((a, b) => a.start - b.start)
    .map((g) => ({
      id: g.sessionId || g.groupId,
      title: `${g.groupName}, ${formatDateTime(g.start, zone)}`,
      sub: [(g.facilitatorNames || []).join(' and '), Number.isInteger(g.seatsLeft) ? (g.seatsLeft === 1 ? '1 space for visitors' : `${g.seatsLeft} spaces for visitors`) : ''].filter(Boolean).join(', '),
      href: url(ROUTES.requests, { cohort: ctx.cohort.id, kind: 'switchWeek', session: g.sessionId, group: g.groupId }),
      groupName: g.groupName,
    }));
  const first = options[0];
  const until = m.makeUpCloseAt ? ` You can make it up until ${untilText(m.makeUpCloseAt, now, zone)}.` : '';
  const i = ctx.inst.get(m.number) || { number: m.number };
  return {
    kind: 'missed',
    eyebrow: eyebrowFor(ctx, i, 'missed'),
    title: `You missed Class ${m.number}`,
    text: `${risk} ${options.length ? 'If another group in your track still meets this week, join it and it counts.' : 'No other group in your track has space this week.'}${until}`,
    options,
    primary: first ? { label: `Join ${first.groupName} this week`, href: first.href } : null,
    alt: [
      first ? { label: "Send that group's form in its window.", href: '' } : null,
      { label: 'Or move to the next cohort.', href: url(ROUTES.requests, { cohort: ctx.cohort.id, kind: 'defer' }) },
    ].filter(Boolean),
    // T24's attendanceClaim callable, called from this page (requests has no claim kind; INTEGRATION-ALL C34)
    claim: ctx.links.claim === false ? null : { label: 'I was on the call', sessionId: i.id, cohortId: ctx.cohort.id },
  };
}

function nextMoment(ctx, i, sentWeek) {
  const { now, zone } = ctx;
  const b = sessionBits(ctx, i);
  const theirs = i.visit ? '' : groupClock(i.start, zone, ctx.groupZone);
  const fac = i.visit ? (i.facilitatorNames || []).join(' and ') : ctx.facNames.join(' and ');
  const meta = [`Class ${i.number}`, b.title, `${lengthText(i.durationMin)}${fac ? ` with ${fac}` : ''}`].filter(Boolean).join(', ');
  return {
    kind: 'next',
    eyebrow: eyebrowFor(ctx, i, i.visit ? 'visiting' : ''),
    // the calm pass (apple-pass-2 course.html): the time is the label, the session name is the title
    label: cap(whenText(i.start, now, zone)),
    name: b.title || `Class ${i.number}`,
    lead: [`Class ${i.number}${fac ? ` with ${fac}` : ''}`, lengthText(i.durationMin), i.visit ? `with ${i.groupName}` : '', theirs ? `(${theirs})` : ''].filter(Boolean).join(', ').replace(', (', ' ('),
    title: `Class ${whenText(i.start, now, zone)}`,
    text: theirs ? `${meta} (${theirs})` : meta,
    primary: b.meet ? { label: 'Join the call', href: b.meet, icon: 'join', external: true } : null,
    acts: b.acts,
    prep: b.doc ? { title: 'Before you join', text: 'Write your row in the class doc: one idea that was new, one you doubt, one question. Your group sees first names only.' } : null,
    risk: ctx.status === 'AtRisk' ? 'You cannot miss another class and keep your certificate.' : '',
    sentNote: sentWeek ? `Class ${sentWeek.number} feedback is sent. Thank you.` : '',
  };
}

// ---------- progress toward the certificate ----------

function progress(ctx, reflectionRequired) {
  const { marks, counts, now, zone, inst } = ctx;
  const today = localDate(now, zone);
  const cells = marks.map((m) => {
    const i = inst.get(m.number);
    const isToday = i && localDate(i.start, zone) === today;
    let k = '';
    if (ATTENDED.includes(m.value)) k = 'd';
    else if (m.value === 'Missed') k = m.final ? 'x' : 'p';
    else if (m.value === 'NotHeldForThem') k = 'n';
    else if (m.value === 'OpenNow' || m.value === 'Sent' || (isToday && m.value === 'NotYet')) k = 't';
    const label = isToday ? 'Today' : `Class ${m.number}`;
    return { k, label, title: `Class ${m.number}: ${chipFor(ctx, m).text}` };
  });
  let text;
  if (ctx.status === 'OutOfReach' || ctx.status === 'RemovalPending') text = 'The certificate is out of reach for this cohort.';
  else if (ctx.status === 'Certified') text = 'You came to enough classes and sent your reflection.';
  else if (ctx.status === 'Eligible' || ctx.status === 'ReflectionLapsed') text = reflectionRequired ? 'You came to enough sessions. Your Course reflection is the last step.' : 'You came to enough sessions.';
  else {
    const then = reflectionRequired ? ', then your Course reflection' : '';
    const miss = counts.canMiss > 0 ? ` You can miss ${counts.canMiss} more.` : ' You cannot miss another one.';
    text = `Needs ${plural(counts.needed, 'class', 'classes')}${then}.${miss}`;
  }
  const extra = [];
  const pend = marks.find((m) => m.value === 'Sent' || m.value === 'OpenNow');
  if (pend) extra.push(`Class ${pend.number} counts once ${pend.value === 'Sent' ? 'the check-in is in' : 'sent'}`);
  if (counts.missed) extra.push(`${counts.missed} missed`);
  return {
    cells,
    goalAfter: counts.needed,
    reflection: reflectionRequired,
    attended: counts.attended,
    held: counts.held,
    summary: `${counts.attended} of ${counts.held} attended`,
    mini: [`${counts.attended} of ${counts.held} attended`, ...extra].join(', '),
    text,
  };
}

// ---------- Course: every week ----------

export function chipFor(ctx, m) {
  const { now, zone, inst } = ctx;
  const i = inst.get(m.number);
  const isToday = i && localDate(i.start, zone) === localDate(now, zone);
  switch (m.value) {
    case 'Attended':
      return { text: 'Attended', tone: 'ok' };
    case 'AttendedElsewhere':
      return { text: m.hostGroupName ? `Attended in ${m.hostGroupName}` : 'Attended in another group', tone: 'info' };
    case 'Missed':
      return m.final ? { text: 'Missed', tone: 'red' } : { text: 'Can make up', tone: 'warn' };
    case 'NotHeldForThem':
      return { text: 'Not held for you', tone: 'plain' };
    case 'OpenNow':
      return { text: 'Feedback open', tone: 'red' };
    case 'Sent':
      return { text: 'Feedback sent', tone: 'ok' };
    case 'PendingCheckin':
    case 'Waiting':
      return { text: 'Waiting for check-in', tone: 'plain' };
    case 'NotHeld':
      return { text: 'New date coming', tone: 'plain' };
    default:
      return isToday ? { text: 'Today', tone: 'red' } : { text: 'Upcoming', tone: 'plain' };
  }
}

function weeks(ctx) {
  const { marks, inst, curriculum, docs, now, zone } = ctx;
  const today = localDate(now, zone);
  return marks.map((m) => {
    const i = inst.get(m.number);
    const c = curriculum.get(m.number);
    const readings = c?.readings || [];
    let when = '';
    if (m.value === 'AttendedElsewhere' && m.hostStart) when = formatDateTime(m.hostStart, zone);
    else if (i && localDate(i.start, zone) === today) when = `Today, ${formatTime(i.start, zone)}`;
    else if (i && i.start > now) when = formatDateTime(i.start, zone);
    else if (i) when = dateOnly(i.start, zone);
    if (m.value === 'Missed' && !m.final && m.makeUpCloseAt) when = `Missed. Make up by ${formatDateTime(m.makeUpCloseAt, zone)}`;
    return {
      n: m.number,
      id: `course-${m.number}`,
      title: c?.title || `Class ${m.number}`,
      when,
      readings: readings.map((r) => ({ title: r.title || 'Reading', href: r.href || '', minutes: Number(r.minutes) || 0 })),
      readingsText: readings.length ? plural(readings.length, 'reading') : '',
      doc: docs[m.number] || '',
      chip: chipFor(ctx, m),
      now: !!i && localDate(i.start, zone) === today,
    };
  });
}

function reflectionRow(ctx) {
  const r = ctx.input?.reflection || {};
  const { status, now, zone } = ctx;
  if (status === 'Certified') return { text: 'Course reflection', value: 'Sent', href: '' };
  if (status === 'Eligible' && r.href) {
    const closes = ms(r.closesAt);
    return { text: 'Course reflection', value: closes ? `Open until ${formatDateTime(closes, zone)}` : 'Open now', href: r.href };
  }
  if (!ctx.set('reflectionRequired')) return null;
  const count = ctx.marks.length;
  return { text: 'Course reflection', value: `Opens after Class ${count}`, href: '', now };
}

// ---------- Group ----------

function groupVm(ctx, people, me) {
  const g = ctx.group;
  if (!g) {
    return {
      none: true,
      title: 'Your group',
      text: ctx.status === 'NotPlaced' ? 'Pick a group and it shows here.' : 'Your group, its time and its people show here once groups are published.',
    };
  }
  const { now, zone } = ctx;
  const any = [...ctx.inst.values()].sort((a, b) => Math.abs(a.start - now) - Math.abs(b.start - now))[0];
  let when = '';
  let theirs = '';
  if (any) {
    const end = sessionEnd(any.start, any.durationMin || 0);
    const day = zonedParts(any.start, zone).weekday;
    when = `${DAYS[day]}s, ${timeRange(any.start, end, zone)}`;
    if (ctx.groupZone && groupClock(any.start, zone, ctx.groupZone)) {
      const gd = zonedParts(any.start, ctx.groupZone).weekday;
      theirs = `Your group's time: ${DAYS[gd]}s, ${timeRange(any.start, end, ctx.groupZone)}`;
    }
  }
  const nameOf = (u) => people[u]?.name || '';
  const facilitators = (g.facilitatorUids || []).map((u) => ({ uid: u, name: shortName(nameOf(u)) || 'Facilitator', role: 'Facilitator' }));
  const members = (g.memberUids || []).map((u) => ({ uid: u, name: u === me.uid ? 'You' : firstName(nameOf(u)), me: u === me.uid }));
  const named = members.filter((m) => m.name).length;
  const slackName = g.calendar?.slackChannel || '';
  const canSwitch = PLACED.includes(ctx.status) && ctx.status !== 'RemovalPending' && [...ctx.inst.values()].some((i) => i.start > now);
  return {
    none: false,
    title: g.name,
    when,
    theirs,
    facilitators,
    members,
    count: plural(members.length, 'member'),
    namesMissing: named < members.length,
    slack: slackName ? { name: slackName.startsWith('#') ? slackName : `#${slackName}`, href: ctx.links.slack || '' } : null,
    meet: g.calendar?.meetLink ? { href: g.calendar.meetLink } : null,
    switchWeek: canSwitch ? { label: 'Cannot make it this week', sub: 'Join another group in your track just this week', href: url(ROUTES.requests, { cohort: ctx.cohort.id, kind: 'switchWeek' }) } : null,
  };
}

// ---------- Me ----------

/** "9 hours a week, Tue, Thu, Sat" from the member's free half hours */
export function freeHoursText(slots) {
  const list = Array.isArray(slots) ? slots : [];
  if (!list.length) return { text: 'Not shared yet', sub: '' };
  const days = [...new Set(list.map((s) => String(s).slice(0, 3)))].filter((d) => SHORT_DAYS[d]);
  const order = Object.keys(SHORT_DAYS);
  days.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const h = list.length / 2;
  return { text: `${Number.isInteger(h) ? h : h.toFixed(1)} ${h === 1 ? 'hour' : 'hours'} a week`, sub: days.map((d) => SHORT_DAYS[d]).join(', ') };
}

function changes(ctx) {
  const id = ctx.cohort.id;
  const out = [{ key: 'hours', label: 'Change my free hours', href: url(ROUTES.confirm, { cohort: id }) }];
  if (PLACED.includes(ctx.status) && ctx.status !== 'RemovalPending') {
    if ([...ctx.inst.values()].some((i) => i.start > ctx.now)) out.push({ key: 'week', label: 'Cannot make it this week', sub: 'Join another group in your track just this week', href: url(ROUTES.requests, { cohort: id, kind: 'switchWeek' }) });
    out.push({ key: 'group', label: 'Change my group', href: url(ROUTES.requests, { cohort: id, kind: 'switchGroup' }) });
  }
  if (['Confirmed', 'NotPlaced', ...PLACED].includes(ctx.status)) out.push({ key: 'next', label: 'Move to the next cohort', href: url(ROUTES.requests, { cohort: id, kind: 'defer' }) });
  return out;
}

function meVm(ctx, member, me, closed) {
  const { zone, now } = ctx;
  const fh = freeHoursText(member.availability);
  const openReqs = (ctx.input?.requests || [])
    .filter((r) => OPEN_REQUEST[r.kind]?.includes(r.status))
    .map((r) => ({
      id: r.id,
      label: REQUEST_LABEL[r.kind] || 'Request',
      status: STATUS_LABEL[r.status] || r.status,
      when: ms(r.createdAt) ? `Asked ${dateOnly(ms(r.createdAt), zone)}` : '',
      href: url(ROUTES.requests, { cohort: ctx.cohort.id, id: r.id }),
    }));
  const cert = ctx.input?.certificate;
  const certs = cert?.href ? [{ label: cert.label || 'Participant certificate', sub: cert.number ? `Number ${cert.number}` : '', href: cert.href }] : [];
  const p = ctx.counts;
  return {
    title: 'Me',
    small: [me.name, zone.split('/').pop().replace(/_/g, ' ')].filter(Boolean).join(', '),
    freeHours: closed ? null : { text: fh.text, sub: fh.sub, href: url(ROUTES.confirm, { cohort: ctx.cohort.id }) },
    zone: { text: `${zone.replace(/_/g, ' ')} (${zoneAbbr(now, zone)})`, sub: 'Every time here and in our emails uses it', href: closed ? '' : url(ROUTES.confirm, { cohort: ctx.cohort.id }) },
    notifications: { text: 'Reminders and emails', sub: 'Class reminders, the feedback form, time changes', href: ROUTES.settings },
    certificate: certs.length ? null : { text: `${p.attended} of ${p.held} attended`, sub: ctx.set('reflectionRequired') ? `Needs ${p.needed} plus your Course reflection` : `Needs ${p.needed}`, href: '#course' },
    certs,
    requests: openReqs,
    leave: closed ? null : ['Confirmed', 'NotPlaced', 'Placed', 'OnTrack', 'AtRisk'].includes(ctx.status) ? { label: 'Leave the course', href: url(ROUTES.confirm, { cohort: ctx.cohort.id }) } : null,
  };
}

// ---------- Me A: the path to the certificate (mockups/m30-member-portal/me.html, variation A) ----------

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const word = (n) => WORDS[n] || String(n);
/** "8:00 pm": the clock alone (the time zone row on Me names the zone once) */
export const clockOnly = (instant, zone) => formatTime(instant, zone).replace(/ \S+$/, '');
/** "18 Nov" */
export function dayMonth(instant, zone) {
  const p = zonedParts(instant, zone);
  return `${p.day} ${SHORT_MONTHS[p.month - 1]}`;
}
/** "9, 16 and 23 Dec", "30 Dec and 6 Jan": the month once per run of days in it */
export function joinDates(instants, zone) {
  const ps = instants.map((t) => zonedParts(t, zone));
  const bits = ps.map((p, k) => (k === ps.length - 1 || ps[k + 1].month !== p.month ? `${p.day} ${SHORT_MONTHS[p.month - 1]}` : String(p.day)));
  return bits.length < 2 ? bits.join('') : `${bits.slice(0, -1).join(', ')} and ${bits[bits.length - 1]}`;
}

/**
 * The one sentence that answers "am I on track", the calm line under it, and the stops: one per class, then the
 * reflection seal. From the marks (a class made up with another group counts), the sessions and their dates (a booked
 * visit gives its own date), the certificate rule (sessionCount, maxMissed, reflectionRequired) and the status.
 */
export function pathVm(ctx, reflectionRequired) {
  const { marks, counts, now, zone, inst, status } = ctx;
  const today = localDate(now, zone);
  const visits = new Map((ctx.input?.visits || []).map((v) => [v.number, { ...v, start: ms(v.startsAt) }]).filter(([, v]) => v.start != null));
  const startOf = (n) => visits.get(n)?.start ?? inst.get(n)?.start ?? null;
  // the next class to go to: the first not yet held, today or later
  const nextN = PLACED.includes(status) ? marks.find((m) => m.value === 'NotYet' && startOf(m.number) != null && sessionEnd(startOf(m.number), inst.get(m.number)?.durationMin || 0) > now)?.number : undefined;
  const stops = marks.map((m) => {
    const n = m.number;
    const at = m.value === 'AttendedElsewhere' && m.hostStart ? m.hostStart : startOf(n);
    const date = at != null ? dayMonth(at, zone) : '';
    const day = at != null ? String(zonedParts(at, zone).day) : '';
    const base = { n, date, day, label: date, sub: `Class ${n}` };
    if (ATTENDED.includes(m.value)) return { ...base, state: 'done', sub: m.value === 'AttendedElsewhere' ? `with ${m.hostGroupName || 'another group'}` : `Class ${n}` };
    if (m.value === 'Missed') return { ...base, state: m.final ? 'miss' : 'makeup', sub: m.final ? 'Missed' : 'Can make up' };
    if (m.value === 'NotHeldForThem') return { ...base, state: 'skip', sub: 'Before you joined' };
    if (m.value === 'NotHeld') return { ...base, state: 'todo', label: 'New date', date: '', day: '', sub: `Class ${n}` };
    if (['OpenNow', 'Sent', 'PendingCheckin', 'Waiting'].includes(m.value)) return { ...base, state: 'wait', sub: m.value === 'OpenNow' ? 'Feedback open' : 'Waiting for check-in' };
    if (n === nextN) {
      const d = localDate(at, zone);
      const when = d === today ? 'Today' : d === addDaysToDate(today, 1) ? 'Tomorrow' : date;
      const v = visits.get(n);
      return { ...base, state: 'next', label: when, sub: clockOnly(at, zone), when: `${when}, ${clockOnly(at, zone)}`, visit: v ? v.groupName || '' : '' };
    }
    const v = visits.get(n);
    return { ...base, state: 'todo', sub: v?.groupName ? `with ${v.groupName}` : `Class ${n}` };
  });
  // the line between two stops is lit (wine) when the left one is done and the right one is reached
  stops.forEach((s, k) => {
    const right = stops[k + 1];
    s.lit = s.state === 'done' && !!right && ['done', 'next', 'wait'].includes(right.state);
  });
  const r = ctx.input?.reflection || {};
  const seal = reflectionRequired
    ? status === 'Certified'
      ? { state: 'done', label: 'Reflection', sub: 'Sent' }
      : status === 'Eligible'
        ? { state: 'next', label: 'Reflection', sub: ms(r.closesAt) ? `by ${dayMonth(ms(r.closesAt), zone)}` : 'Open now' }
        : { state: 'todo', label: 'Reflection', sub: 'about 10 min' }
    : null;
  if (seal && stops.length) stops[stops.length - 1].lit = stops[stops.length - 1].state === 'done' && seal.state !== 'todo';

  // the sentence and the calm line
  const { needed, held, attended, missed, canMiss } = counts;
  const left = Math.max(0, needed - attended);
  const then = reflectionRequired ? 'then your reflection' : 'then your certificate';
  const rule = `Your certificate needs ${needed} of the ${held} classes.`;
  const more = (n) => `${n}${attended ? ' more' : ''} ${n === 1 ? 'class' : 'classes'}`;
  let tone = 'track';
  let sentence;
  let calm;
  let cta = null;
  if (status === 'Certified') {
    tone = 'done';
    sentence = 'Your certificate is ready';
    calm = 'You came to enough classes and sent your reflection.';
    if (ctx.input?.certificate?.href) cta = { label: 'See my certificate', href: ctx.input.certificate.href };
  } else if (status === 'Eligible') {
    tone = 'done';
    sentence = reflectionRequired ? 'Your reflection is the last step' : 'You came to enough classes';
    calm = reflectionRequired ? 'You came to enough classes. Write it and your certificate comes by email.' : 'Your certificate comes by email.';
    if (r.href) cta = { label: 'Write my reflection', href: r.href };
  } else if (status === 'ReflectionLapsed') {
    tone = 'done';
    sentence = 'Your reflection link closed';
    calm = 'You came to enough classes. Write to the team and they can open it again for you.';
    cta = { label: 'Write to us', href: 'mailto:contact@aisafetyindia.org' };
  } else if (status === 'OutOfReach' || status === 'RemovalPending') {
    tone = 'out';
    sentence = 'The certificate is out of reach this time';
    calm = 'You missed more classes than this course allows. You can still come to your group, or move to the next cohort and start fresh.';
  } else if (left === 0) {
    tone = 'done';
    sentence = 'You came to enough classes';
    calm = reflectionRequired ? 'Your reflection opens once your attendance is final. We email you.' : 'Your certificate comes once your attendance is final.';
  } else if (canMiss === 0) {
    tone = 'behind';
    sentence = `${more(left)}, and you cannot miss one`;
    calm = `${rule} ${missed ? `You missed ${word(missed)}, so come to every class left.` : 'Come to every class.'}`;
  } else {
    sentence = `${more(left)}, ${then}`;
    calm = `${rule} You can miss ${word(canMiss)}${missed ? ' more' : ''} and still get it.`;
    if (!ctx.group) calm += ' Your class dates come with your group.';
  }

  // the phone line: the next class, then the dates left, then the reflection
  const next = stops.find((s) => s.state === 'next' && s.when);
  let phone = '';
  if (next && tone !== 'out') {
    const after = stops.filter((s) => s.state === 'todo' && s.n > next.n && startOf(s.n) != null).map((s) => startOf(s.n));
    const tail = [after.length ? joinDates(after, zone) : '', seal ? 'your reflection' : ''].filter(Boolean);
    phone = `${next.when}.${tail.length ? ` Then ${tail.join(', and ')}.` : ''}`;
  }
  return {
    tone,
    sentence,
    calm,
    cta,
    stops,
    seal,
    phone,
    foot: ['track', 'behind'].includes(tone) && PLACED.includes(status) ? 'Missed a class? Join another group that week and it still counts.' : '',
  };
}

const DAY_ORDER = Object.keys(SHORT_DAYS);

/** Her card: face, name, track and group; free hours as a small week with her class inside; the time zone and its clock. */
export function cardVm(ctx, member, me, track, closed) {
  const { now, zone, group, inst } = ctx;
  const slots = new Set((Array.isArray(member.availability) ? member.availability : []).filter((s) => /^[a-z]{3}-\d\d:[03]0$/.test(String(s)) && SHORT_DAYS[String(s).slice(0, 3)]));
  // her class: the nearest own class from now (the group's usual time), in her zone
  const own = [...inst.values()].filter((i) => i.status !== 'NotHeld').sort((a, b) => Math.abs(a.start - now) - Math.abs(b.start - now))[0];
  const cls = new Set();
  let classDay = '';
  if (own) {
    classDay = DAYS[zonedParts(own.start, zone).weekday];
    const n = Math.max(1, Math.round((own.durationMin || 0) / 30));
    for (let k = 0; k < n; k++) {
      const p = zonedParts(own.start + k * 30 * 60e3, zone);
      cls.add(`${p.weekday}-${String(p.hour).padStart(2, '0')}:${p.minute < 30 ? '00' : '30'}`);
    }
  }
  const idx = (s) => Number(s.slice(4, 6)) * 2 + (s.slice(7) === '30' ? 1 : 0);
  const all = [...slots, ...cls].map(idx);
  const lo = Math.min(18, ...all.map((i) => i - (i % 2))); // 9:00 at the latest
  const hi = Math.max(46, ...all.map((i) => i + 1 + ((i + 1) % 2))); // 23:00 at the earliest
  const week = DAY_ORDER.map((d) => ({
    day: SHORT_DAYS[d],
    letter: SHORT_DAYS[d][0],
    cls: [...cls].some((s) => s.startsWith(d)),
    cells: Array.from({ length: hi - lo }, (_, k) => {
      const i = lo + k;
      const id = `${d}-${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`;
      return cls.has(id) ? 'c' : slots.has(id) ? 'f' : '';
    }),
  }));
  const h = slots.size / 2;
  const hours = slots.size ? `${Number.isInteger(h) ? h : h.toFixed(1)} free ${h === 1 ? 'hour' : 'hours'} a week.` : 'Free hours not shared yet.';
  const fits = own && slots.size ? ([...cls].every((s) => slots.has(s)) ? `Your ${classDay} class fits.` : `Your ${classDay} class is outside them.`) : '';
  const city = zone === 'UTC' ? 'UTC' : zone.split('/').pop().replace(/_/g, ' ');
  const change = closed ? '' : url(ROUTES.confirm, { cohort: ctx.cohort.id });
  return {
    uid: me.uid || '',
    name: me.name || '',
    line: [track?.name, group?.name].filter(Boolean).join(', '),
    week: slots.size || cls.size ? week : null,
    hours,
    fits,
    hoursHref: change,
    zoneText: `${city} time, ${clockOnly(now, zone)} now`,
    zoneSub: 'Every time here uses it',
    zoneHref: change,
  };
}

const SLACK_ID = /^[UW][A-Z0-9]{6,20}$/;
const EMAIL = /^[^\s@<>"'`\\]+@[^\s@<>"'`\\]+\.[a-z]{2,}$/i;

/** The facilitator: face, name, one Message button (a Slack direct message when their Slack member id is in the data,
 *  else email), and the group's faces. No contact in the data: no button (the page never makes one up). */
export function facilitatorVm(ctx, people, me) {
  const g = ctx.group;
  if (!g) return null;
  const facs = (g.facilitatorUids || []).filter((u) => people[u]?.name);
  const members = (g.memberUids || []).map((u) => ({ uid: u, name: u === me.uid ? '' : firstName(people[u]?.name), me: u === me.uid }));
  const first = facs[0];
  let message = null;
  if (first) {
    const p = people[first];
    const label = `Message ${firstName(p.name)}`;
    if (SLACK_ID.test(String(p.slackId || ''))) message = { label, href: `https://slack.com/app_redirect?channel=${p.slackId}`, external: true };
    else if (EMAIL.test(String(p.email || ''))) message = { label, href: `mailto:${p.email}` };
  }
  return {
    uid: first || '',
    name: facs.map((u) => people[u].name).join(' and '),
    role: facs.length > 1 ? 'Your facilitators' : 'Your facilitator',
    message,
    members,
    count: plural(members.length, 'person', 'people'),
  };
}
