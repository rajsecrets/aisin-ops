// Admin People and Attendance (task T30): the pure rules both the server (people.server.js) and the screen
// (people.view.js) use. No imports, no clock reads, no Firestore, no DOM: the caller passes "now" and the records.
//
// Design: mockups/cohort-admin slides 37 (People: everyone and their onboarding), 38 (Attendance: every session,
// every person, one grid), 39 (One person, the whole story). LOGIC.md 2.4 (participant states), 2.7 (instances),
// 5.5 (mark values, final and provisional misses, held for you, eligible), invariant I20 (attendance has one source).
//
//   cellFor({ mark, session, windowHours, now })   one grid cell: what session k counts as for one person
//   summarize(cells, { status, maxMissed })        done, held for them, misses, the certificate status
//   bestInstance(sessions)                          the instance of a session number that counts (the latest live one)
//   planFor({ tab, filter, trackId })               which members a list asks for (the server turns it into a query)
//   eventLine(event, names)                         an event log entry in plain words, for a person's timeline
//   initials(name), nameVariants(q), isEmailQuery(q)

// ---------- grid cells ----------

// key -> what the screen shows. tone picks the colour (people.css), glyph the mark inside the square.
export const CELLS = Object.freeze({
  attended: { label: 'Attended (feedback sent)', short: 'Attended', tone: 'ok', glyph: 'check' },
  elsewhere: { label: 'In another group, same track', short: 'Attended in another group', tone: 'info', glyph: 'check' },
  missed: { label: 'Missed', short: 'Missed', tone: 'bad', glyph: 'x' },
  missedSoft: { label: 'Missed, can still make up this week', short: 'Missed, can make up', tone: 'bad', glyph: 'x', soft: true },
  notHeld: { label: 'Not held for them', short: 'Not held for them', tone: 'mute', glyph: 'dash' },
  open: { label: 'Form open now', short: 'Form open now', tone: 'open', glyph: 'dots' },
  pending: { label: 'Being counted', short: 'Being counted', tone: 'mute', glyph: 'clock' },
  notYet: { label: 'Not yet', short: 'Upcoming', tone: 'empty', glyph: '' },
  none: { label: 'No session', short: 'No session', tone: 'empty', glyph: '' },
});
// the legend above the grid, in the order of slide 38 (plus Not held, which the slide's sample does not need)
export const LEGEND = Object.freeze(['attended', 'elsewhere', 'missed', 'open', 'notHeld', 'notYet']);

const HOUR = 60 * 60 * 1000;
const CREDITED = new Set(['attended', 'elsewhere']);

/** Milliseconds from a number, a Date, an ISO string or a Firestore Timestamp; null when there is none. */
export function toMs(x) {
  if (x == null) return null;
  if (typeof x === 'number') return Number.isFinite(x) ? x : null;
  if (x instanceof Date) return Number.isFinite(x.getTime()) ? x.getTime() : null;
  if (typeof x.toMillis === 'function') return x.toMillis();
  if (typeof x.seconds === 'number') return x.seconds * 1000 + Math.floor((x.nanoseconds || 0) / 1e6);
  if (typeof x === 'string' && /(Z|[+-]\d\d:?\d\d)$/.test(x)) {
    const ms = Date.parse(x);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

// LOGIC 5.5 mark values (marks/{cohortId}_{uid}_{k}.value, T24) -> a cell key
const FROM_MARK = {
  Attended: 'attended',
  AttendedElsewhere: 'elsewhere',
  NotHeldForThem: 'notHeld',
  OpenNow: 'open',
  PendingCheckin: 'pending',
  NotYet: 'notYet',
};

/**
 * What session number k counts as for one person. The mark is the server's truth (only the server writes it, I20);
 * without one the cell is read from the person's own instance and its window, so a fresh session shows "Form open now"
 * before the attendance engine has written anything.
 *   mark         { value, final } or null
 *   session      the instance that counts (bestInstance), { startsAt, status, closesAt? } or null
 *   windowHours  feedback.windowHours for the person's track (the window when the session has no closesAt)
 */
export function cellFor({ mark, session, windowHours = 6, now }) {
  if (mark && typeof mark.value === 'string') {
    if (mark.value === 'Missed') return mark.final === false ? 'missedSoft' : 'missed';
    if (FROM_MARK[mark.value]) {
      // an OpenNow or NotYet mark written earlier is stale once the window moved on: read the instance again
      if (!['OpenNow', 'NotYet'].includes(mark.value) || !session) return FROM_MARK[mark.value];
    }
  }
  if (!session) return mark ? 'notYet' : 'none';
  const start = toMs(session.startsAt);
  if (session.status === 'Cancelled') return 'notYet'; // a skip pushes the session a week on: a new instance comes
  if (start == null || now < start) return 'notYet';
  if (session.status === 'NotHeld') return 'notYet'; // a new date comes; a dropped session has a NotHeldForThem mark
  const close = toMs(session.closesAt) ?? start + windowHours * HOUR;
  if (now < close) return 'open';
  return 'pending';
}

// the certificate column (slide 38): the participant record's state first (LOGIC 2.4), else the final misses
export const CERTS = Object.freeze({
  onTrack: { label: 'On track', tone: 'ok' },
  atRisk: { label: 'At risk', tone: 'warn' },
  outOfReach: { label: 'Out of reach', tone: 'bad' },
  eligible: { label: 'Eligible', tone: 'ok' },
  certified: { label: 'Certified', tone: 'ok' },
  notCompleted: { label: 'Did not complete', tone: 'bad' },
  notPlaced: { label: 'Not placed', tone: 'warn' },
  removed: { label: 'Removed', tone: 'mute' },
  left: { label: 'Left the course', tone: 'mute' },
  movedToNext: { label: 'Next cohort', tone: 'mute' },
  lapsed: { label: 'Reflection not sent', tone: 'warn' },
});
const FROM_STATUS = {
  AtRisk: 'atRisk',
  OutOfReach: 'outOfReach',
  RemovalPending: 'outOfReach',
  Eligible: 'eligible',
  Certified: 'certified',
  NotCompleted: 'notCompleted',
  NotPlaced: 'notPlaced',
  Removed: 'removed',
  Withdrew: 'left',
  MovedToNext: 'movedToNext',
  ReflectionLapsed: 'lapsed',
};

export function certFor(status, finalMisses, maxMissed) {
  if (FROM_STATUS[status]) return FROM_STATUS[status];
  if (finalMisses > maxMissed) return 'outOfReach';
  if (finalMisses === maxMissed && maxMissed >= 0 && finalMisses > 0) return 'atRisk';
  return 'onTrack';
}

/**
 * Totals for one person from their cells (one per session number): done = credited sessions, of = sessions held for
 * them (not "Not held for them"), misses = final misses, soft = provisional ones. LOGIC 5.5: eligible when final
 * misses <= maxMissed; the screen line on slide 39 ("Needs sessions 3 to 6: one more miss and ...") comes from here.
 */
export function summarize(cells, { status, maxMissed = 1 } = {}) {
  let done = 0;
  let notHeld = 0;
  let misses = 0;
  let soft = 0;
  let none = 0;
  for (const c of cells) {
    if (CREDITED.has(c)) done += 1;
    else if (c === 'notHeld') notHeld += 1;
    else if (c === 'missed') misses += 1;
    else if (c === 'missedSoft') soft += 1;
    else if (c === 'none') none += 1;
  }
  const of = cells.length - notHeld - none;
  const left = cells.filter((c) => c === 'notYet' || c === 'open' || c === 'pending').length;
  const cert = certFor(status, misses, maxMissed);
  const spare = maxMissed - misses; // misses still allowed
  return { done, of, misses, soft, left, spare, cert, maxMissed };
}

/** The plain line under a person's progress bar (slide 39). */
export function progressLine(sum) {
  const so = `${sum.done} of ${sum.of} so far.`;
  if (['certified', 'eligible'].includes(sum.cert)) return `${sum.done} of ${sum.of}. The certificate rule is met.`;
  if (sum.cert === 'outOfReach') return `${so} More than ${sum.maxMissed} missed: the certificate is out of reach.`;
  if (sum.left === 0) return `${so} Every session is counted.`;
  if (sum.spare <= 0) return `${so} Needs every session left: one more miss and the certificate is out of reach.`;
  if (sum.spare === 1) return `${so} One more miss is allowed.`;
  return `${so} ${sum.spare} more misses are allowed.`;
}

// ---------- instances ----------

// the instance of one session number that counts: Held first, then the ones running or over, then the scheduled one,
// then a Not held one (a new date is due), Cancelled last; the latest start wins a tie (LOGIC 2.7)
const RANK = { Held: 0, PresumedHeld: 0, Live: 1, Ended: 1, Unconfirmed: 1, Scheduled: 2, NotHeld: 3, Cancelled: 4 };
export function bestInstance(sessions) {
  let best = null;
  for (const s of sessions || []) {
    if (!s) continue;
    if (!best) {
      best = s;
      continue;
    }
    const a = RANK[s.status] ?? 5;
    const b = RANK[best.status] ?? 5;
    if (a < b || (a === b && (toMs(s.startsAt) ?? 0) > (toMs(best.startsAt) ?? 0))) best = s;
  }
  return best;
}

/** { [groupId]: { [number]: instance } } from a flat list of sessions. */
export function instancesByGroup(sessions) {
  const raw = {};
  for (const s of sessions || []) ((raw[s.groupId] ||= {})[s.number] ||= []).push(s);
  const out = {};
  for (const [g, byNumber] of Object.entries(raw)) {
    out[g] = {};
    for (const [k, list] of Object.entries(byNumber)) out[g][k] = bestInstance(list);
  }
  return out;
}

// ---------- which members a list shows ----------

export const TABS = Object.freeze({ participants: 'participant', facilitators: 'facilitator' });
// the chips beside the tabs (slide 37; SPEC 9 "People": Not onboarded, No group, At risk)
export const FILTERS = Object.freeze({
  notPlaced: { label: 'Not placed', role: 'participant', status: ['NotPlaced'] },
  notOnSlack: { label: 'Not on Slack', role: 'participant', field: ['onboarding.slack', '==', null] },
  atRisk: { label: 'At risk', role: 'participant', status: ['AtRisk'] },
  outOfReach: { label: 'Out of reach', role: 'participant', status: ['OutOfReach', 'RemovalPending'] },
});
export const VIEWS = Object.freeze(['checklist', 'attendance']);
export const PAGE = Object.freeze({ default: 50, max: 200 });

/**
 * What the list asks for: { role, status: [..] | null, trackId | null, field: [path, op, value] | null }.
 * A filter wins over the tab (the filters are about participants). Unknown values are refused, not guessed.
 */
export function planFor({ tab = 'participants', filter = null, trackId = null } = {}) {
  if (!Object.hasOwn(TABS, tab)) throw new RangeError(`unknown tab: ${String(tab)}`);
  if (filter != null && !Object.hasOwn(FILTERS, filter)) throw new RangeError(`unknown filter: ${String(filter)}`);
  if (trackId != null && !/^[a-z][a-z0-9-]{0,39}$/.test(trackId)) throw new RangeError('bad track id');
  const f = filter ? FILTERS[filter] : null;
  return { role: f ? f.role : TABS[tab], status: f?.status || null, trackId: trackId || null, field: f?.field || null };
}

export const pageSize = (n) => Math.min(Math.max(Number.isInteger(n) ? n : PAGE.default, 1), PAGE.max);

// ---------- people and search ----------

export function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts.length === 1 ? parts[0].slice(0, 2) : parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export const isEmailQuery = (q) => /^[^@\s]+@[^@\s]+$/.test(String(q || '').trim());

/** The spellings a name prefix search tries: as typed, and with each word capitalised ("ananya k" -> "Ananya K"). */
export function nameVariants(q) {
  const t = String(q || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  if (t.length < 2) return [];
  const cap = t.replace(/(^|\s)(\p{L})/gu, (_, s, c) => s + c.toUpperCase());
  return [...new Set([t, cap])];
}

// ---------- the timeline ----------

// an event type (V2_PATTERNS.EVENT_TYPE) -> plain words. Anything not listed is spelled out from its type.
const EVENT_WORDS = {
  'member.statusChanged': 'Status changed',
  'member.create': 'Place confirmed',
  'member.confirm': 'Place confirmed',
  'member.placed': 'Placed in a group',
  'member.removed': 'Removed from the group',
  'member.restored': 'Removal undone',
  'attendance.mark': 'Attendance marked',
  'attendance.correct': 'Attendance corrected',
  'attendance.claim': 'Said they were on the call',
  'answer.receive': 'Feedback sent',
  'answer.edit': 'Feedback edited',
  'email.sent': 'Email sent',
  'email.bounced': 'Email bounced',
  'request.create': 'Asked for a change',
  'request.decide': 'Request decided',
  'session.checkIn': 'Check-in',
  'session.move': 'Session moved',
  'group.publish': 'Groups published',
  'session.statusChanged': 'Session status changed',
  'session.create': 'Session added',
  'session.add': 'Session added',
  'session.scheduled': 'Session put on the calendar',
  'session.held': 'Session held',
  'session.skipWeek': 'Week skipped',
  'session.checkInUndone': 'Check-in undone',
  'session.checkInRefused': 'Check-in not accepted',
  'session.windowClosed': 'Feedback form closed',
  'session.weeklyEmail': 'Weekly session email sent',
  'session.feedbackRemind': 'Feedback reminder sent',
  'feedback.remind': 'Feedback reminder sent',
  'checkin.save': 'Check-in saved',
  'checkin.changed': 'Check-in changed by the team',
  'window.create': 'Feedback form set up',
  'window.open': 'Feedback form opened',
  'window.close': 'Feedback form closed',
  'window.final': 'Attendance made final',
  'window.void': 'Feedback form cancelled',
  'window.cancel': 'Feedback form cancelled',
  'window.follow': 'Feedback form moved with the session',
  'window.formShareConfirmed': 'Enough forms came in',
  'calendar.write': 'Google Calendar updated',
  'digest.skip': 'Feedback summary skipped',
  // the names the services write (REVIEW copy: history in plain words, never event keys)
  'digest.sent': 'Feedback summary sent',
  'digest.approve': 'Feedback summary approved',
  'digest.build': 'Feedback summary prepared',
  'digest.covered': 'Covered by a later feedback summary',
  'email.nudge': 'Reminder email sent',
  'email.confirmed': 'Confirmation email sent',
  'email.digest': 'Feedback summary emailed',
  'email.teamSent': 'Email sent by the team',
  'email.checkinAsk': 'Check-in asked by email',
  'email.checkinReminder': 'Check-in reminder sent',
  'email.notHeldNotice': 'Not held notice sent',
  'mark.open': 'Feedback form opened for them',
  'mark.pending': 'Waiting for the check-in',
  'mark.credit': 'Counted as attended',
  'mark.missJudged': 'Marked missed',
  'mark.notHeldForThem': 'Not counted for them',
  'mark.final': 'Attendance made final',
  'mark.finalMoved': 'Attendance final date moved',
  'mark.correct': 'Attendance corrected',
  'mark.reset': 'Attendance reset',
  'claim.submit': 'Said they were on the call',
  'claim.answer': 'Facilitator answered the claim',
  'claim.escalate': 'Claim passed to the team',
  'session.moveAsk': 'Asked to move the session',
  'session.movedAfter': 'Session held at another time',
  'session.skipNotice': 'Skipped week notice sent',
  'sub.assign': 'Substitute chosen',
  'sub.cancel': 'Substitute request cancelled',
  'sub.coAlone': 'Co-facilitator leads alone',
  'sub.coDeclined': 'Co-facilitator cannot lead alone',
  'sub.expired': 'Nobody could cover in time',
  'sub.lost': 'Substitute dropped out',
  'sub.teamPick': 'The team picked a substitute',
  'switch.weekCancel': 'Visit cancelled',
  'switch.weekMoved': 'Visit moved with the session',
  'request.approve': 'Request approved',
  'request.decline': 'Request declined',
  'request.withdraw': 'Request withdrawn',
  'offer.send': 'Place offered',
  'offer.sent': 'Place offered',
  'offer.remind': 'Offer reminder sent',
  'offer.confirm': 'Place confirmed',
  'offer.decline': 'Place declined',
  'offer.expire': 'Offer ended',
  'placement.askMoreHours': 'Asked for more free hours',
  'placement.nextCohortOffered': 'Offered a place in the next cohort',
  'placement.pickHeld': 'Picked a group',
  'placement.pickDeclined': 'Group pick declined',
  'member.freeHours': 'Free hours changed',
  'member.imported': 'Brought in from the old system',
  'group.edit': 'Group changed',
  'group.memberRemoved': 'Taken out of the group',
  'group.calendarLinked': 'Google Calendar linked',
  'push.sent': 'App notice sent',
  'approval.create': 'Waiting for the team',
  'approval.approve': 'Approved by the team',
  'approval.decline': 'Declined by the team',
  'approval.snooze': 'Put off for later',
  'approval.done': 'Dealt with',
  'job.fail': 'An automatic step failed',
};

/** An event type in plain words, for any list of history lines. */
export const eventTitle = (type) => EVENT_WORDS[type] || spell(type);

function spell(type) {
  const words = String(type || '')
    .split('.')
    .join(' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .trim();
  return words ? words[0].toUpperCase() + words.slice(1) : 'Change';
}

const STATUS_WORDS = {
  OnTrack: 'on track',
  AtRisk: 'at risk',
  OutOfReach: 'out of reach',
  RemovalPending: 'removal waiting for the team',
  NotPlaced: 'not placed',
  MovedToNext: 'moved to the next cohort',
  ReflectionLapsed: 'reflection not sent',
  NotCompleted: 'did not complete',
};
export const statusWords = (s) => STATUS_WORDS[s] || String(s || '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();

/**
 * One timeline entry in plain words: { at, title, detail, by, reason }. names maps uid -> display name; the system
 * is "Automatic". Only small, known fields of before/after are put into words; free text never is (answers stay out).
 */
export function eventLine(e, names = {}) {
  const a = e?.after && typeof e.after === 'object' ? e.after : {};
  const b = e?.before && typeof e.before === 'object' ? e.before : {};
  let detail = '';
  if (typeof a.status === 'string') detail = b.status ? `${statusWords(b.status)} to ${statusWords(a.status)}` : statusWords(a.status);
  else if (typeof a.value === 'string') detail = b.value ? `${spell(b.value)} to ${spell(a.value)}` : spell(a.value);
  else if (typeof a.template === 'string') detail = spell(a.template);
  else if (typeof a.result === 'string') detail = spell(a.result);
  if (Number.isInteger(a.number)) detail = `Session ${a.number}${detail ? `: ${detail.toLowerCase()}` : ''}`;
  const by = e?.actorUid === 'system' || !e?.actorUid ? 'Automatic' : names[e.actorUid] || 'Someone on the team';
  return { at: toMs(e?.at), title: EVENT_WORDS[e?.type] || spell(e?.type), detail, by, reason: typeof e?.reason === 'string' ? e.reason : '' };
}

// ---------- corrections ----------

// LOGIC 1.1 object 26 and 4.3 "Correct a mark": the values the team may set, and the reason rule
export const CORRECT_TO = Object.freeze(['Attended', 'AttendedElsewhere', 'Missed', 'NotHeldForThem']);
export const REASON_MIN = 10;
export const REASON_MAX = 1000;
export function correctionProblem({ to, reason, number, sessionCount }) {
  if (!CORRECT_TO.includes(to)) return 'Choose what the session should count as.';
  if (!Number.isInteger(number) || number < 1 || number > sessionCount) return 'Choose a session.';
  const r = String(reason || '').trim();
  if (r.length < REASON_MIN) return `Write a reason of at least ${REASON_MIN} characters. The person gets a short email with it.`;
  if (r.length > REASON_MAX) return `Keep the reason under ${REASON_MAX} characters.`;
  return null;
}

// ---------- Email selected and Add facilitator (G21 admin-actions.js checks the same again) ----------

export const MAX_EMAIL = 100;
export const SUBJECT = Object.freeze({ min: 3, max: 120 });
export const BODY = Object.freeze({ min: 10, max: 4000 });
const EMAIL_RE = /^[^@\s,;<>"]+@[^@\s,;<>"]+\.[^@\s,;<>"]+$/;

/** { field, text } for the first problem in a team email, or null */
export function emailProblem({ subject, body }) {
  const s = String(subject || '').trim();
  const b = String(body || '').trim();
  if (s.length < SUBJECT.min || s.length > SUBJECT.max) return { field: 'subject', text: `Write a subject of ${SUBJECT.min} to ${SUBJECT.max} characters.` };
  if (b.length < BODY.min || b.length > BODY.max) return { field: 'body', text: `Write a message of ${BODY.min} to ${BODY.max} characters.` };
  return null;
}

/** { field, text } for the first problem in a new facilitator, or null */
export function facilitatorProblem({ name, email, trackId }, tracks = []) {
  const n = String(name || '').trim();
  const e = String(email || '').trim();
  if (!n || n.length > 100) return { field: 'name', text: 'Write their name.' };
  if (!EMAIL_RE.test(e) || e.length > 254) return { field: 'email', text: 'That email address does not look right.' };
  if (!tracks.some((t) => t.id === trackId)) return { field: 'trackId', text: 'Choose one of this cohort’s tracks.' };
  return null;
}

/** What happens to the invite email (G21 addFacilitator: invite queued, waiting or off) */
export function inviteWords(invite) {
  if (invite === 'waiting') return 'The invite email waits for approval on Today.';
  if (invite === 'off') return 'No invite email: facilitator emails are off for this cohort.';
  return 'The invite email is on its way.';
}
