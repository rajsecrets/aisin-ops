// Admin Today (task T08): the view model of the admin home, across cohorts. Pure: no clock reads, no Firestore, no DOM.
// The caller passes "now" (server time) and the records it read; today.view.js turns the result into HTML.
//
// Design: mockups/cohort-admin slides 34 (desktop), 35 (phone) and 67 (what each role sees); SPEC.md "Today";
// LOGIC.md 0.1 (Needs you), 1.1 object 30 (Approval), 3.2 (snooze and age), 4.1 (powers), 5 (zones);
// DECISIONS-v3.md (co-host line per group). Names: "Today" is the admin home across cohorts, never "Overview".
//
//   buildToday(input) -> {
//     zone, zoneAbbr, greeting, dateLine, showIn, cohorts[], autopilot | null, needs { items[], count, hint },
//     sessions { label, rows[] }, tracks[], footnote, empty
//   }
//
// input: {
//   now                    server time (ms, ISO with zone, Date or a Firestore Timestamp)
//   viewer                 { uid, name, firstName?, role: 'admin' | 'operator', zone?, powers? (staff/{uid}.powers),
//                            cohortIds? (an admin grant limited to some cohorts) }
//   org                    { homeZone (IANA), adminCount?, connectors? { calendar, email, slack: 'ok' | other } , settings? }
//   showIn                 'home' (the org's zone, default) or 'mine' (the viewer's zone)
//   cohorts                cohort records (id, name, number, status, tracks, settings, sessionCount, firstWeekStart,
//                          counts?.applications)
//   data[cohortId]         { sessions, groups, members, requests, approvals, events, stats? } as read for that cohort
//   people[uid]            { name, firstName?, lastName?, phone? } for display names only
//   eventsReadable         false when the viewer may not read the event log (operators without auditRead): no strip
//   routes                 optional overrides of the links (see ROUTES)
// }
//
// No date, zone or cohort id is written here: they come from the records and shared/time.js (R8, R14).

import { getSetting } from '../../../../shared/settings.js';
import { OPERATOR, REQUEST } from '../../../../shared/schemas/cohort-limits.js';
import { addDaysToDate, atLocalTime, cohortWeek, formatTime, localDate, toInstant, zoneAbbr, zonedParts } from '../../../../shared/time.js';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const DAYS_LONG = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
const DAYS_SHORT = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Links out of Today: the admin v2 shell's pages (shell.js ROUTE_PREFIX and hrefFor, /admin-v2/<section>?cohort=<id>),
// with the object in the hash. The coordinator can pass other ones in input.routes.
const PREFIX = '/admin-v2/';
const at = (section, cohortId, hash) => `${PREFIX}${section}${cohortId ? `?cohort=${encodeURIComponent(cohortId)}` : ''}${hash ? `#${encodeURIComponent(hash)}` : ''}`;
// the section that decides an Approval, by the power it needs
const SECTION_OF_POWER = { people: 'people', decide: 'people', groups: 'groups', sessions: 'sessions', attendance: 'sessions', certificates: 'feedback', testimonials: 'feedback', growth: 'growth' };
export const ROUTES = {
  log: () => at('settings', null, 'log'),
  cohort: (cohortId) => at('cohorts', cohortId),
  track: (cohortId, trackId) => at('people', cohortId, `track-${trackId}`),
  session: (sessionId, cohortId) => at('sessions', cohortId, `session-${sessionId}`),
  person: (uid, cohortId) => at('people', cohortId, `person-${uid}`),
  approval: (approvalId, cohortId, power) => at(SECTION_OF_POWER[power] || 'today', cohortId, `approval-${approvalId}`),
  request: (requestId, cohortId, power) => at(SECTION_OF_POWER[power] || 'groups', cohortId, `request-${requestId}`),
  settings: (part) => at('settings', null, part),
};

// ---------- small helpers ----------

/** Milliseconds from a number, ISO string, Date or Firestore Timestamp ({toMillis} or {seconds}); null if none. */
export function toMs(x) {
  if (x == null) return null;
  if (typeof x === 'object' && !(x instanceof Date)) {
    if (typeof x.toMillis === 'function') return x.toMillis();
    if (typeof x.seconds === 'number') return x.seconds * 1000 + Math.floor((x.nanoseconds || 0) / 1e6);
  }
  try {
    return toInstant(x);
  } catch {
    return null;
  }
}

const plural = (n, one, many) => (n === 1 ? one : many);

/** "Priya S." from a person record (first name and the first letter of the last name). */
export function shortName(p) {
  if (!p) return '';
  const full = String(p.name || [p.firstName, p.lastName].filter(Boolean).join(' ')).trim();
  if (!full) return '';
  const parts = full.split(/\s+/);
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
}
const firstName = (p) => (p ? String(p.firstName || String(p.name || '').trim().split(/\s+/)[0] || '') : '');

/** "A, B and C" */
export function listWords(items) {
  const a = items.filter(Boolean);
  if (a.length <= 1) return a.join('');
  return `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
}

/** The letter of a group ("A" from "Group A" or "A"). */
const groupLetter = (g) => String(g?.name || '').replace(/^group\s+/i, '').trim();
const groupLabel = (g) => (g ? `Group ${groupLetter(g)}` : 'A group');

/** A short track word for a session row: "Technical" from "Technical AI Safety", "Governance" from "AI Governance". */
export function trackShort(track) {
  const name = String(track?.name || '');
  const short = name.replace(/\bAI\b/g, '').replace(/\bSafety\b/g, '').replace(/\s+/g, ' ').trim();
  return short || name;
}

function tracksOf(cohort) {
  const t = cohort?.tracks;
  if (Array.isArray(t)) return t.filter((x) => x && x.active !== false);
  if (t && typeof t === 'object') return Object.entries(t).map(([id, v]) => ({ id, ...v })).filter((x) => x.active !== false);
  return [];
}

/** A resolved cohort anchor (written by the server from the settings): cohort[key], cohort.anchors[key] or cohort.dates[key]. */
export function anchorOf(cohort, key) {
  return toMs(cohort?.[key] ?? cohort?.anchors?.[key] ?? cohort?.dates?.[key]);
}

const safeSetting = (cohort, trackId, key, org, fallback) => {
  try {
    const v = getSetting(cohort, trackId, key, org);
    return v ?? fallback;
  } catch {
    return fallback;
  }
};

function sessionCountOf(cohort, trackId, org) {
  if (Number.isInteger(cohort?.sessionCount)) return cohort.sessionCount;
  return safeSetting(cohort, trackId, 'sessionCount', org, null);
}

/** Week n of a cohort that holds `now` (home zone weeks, clash X14), or null before week 1 or after the last week. */
export function cohortWeekAt(cohort, now, homeZone, org) {
  const first = anchorOf(cohort, 'firstWeekStart');
  if (first == null) return null;
  const count = sessionCountOf(cohort, null, org) ?? 0;
  for (let n = 1; n <= Math.max(count, 1); n++) {
    const { start, end } = cohortWeek(first, n, homeZone);
    if (now >= start && now < end) return { n, of: count, start, end };
  }
  return null;
}

// ---------- powers (LOGIC 4.1; the rules' opPowers) ----------

const isAdmin = (viewer) => viewer?.role === 'admin';

export function powersFor(viewer, cohortId) {
  if (isAdmin(viewer)) return new Set(OPERATOR.powers);
  if (viewer?.role !== OPERATOR.role) return new Set();
  const p = viewer.powers || {};
  return new Set([...(p[cohortId] || []), ...(p[OPERATOR.allCohorts] || [])]);
}

export function can(viewer, cohortId, power) {
  if (isAdmin(viewer)) return !Array.isArray(viewer.cohortIds) || viewer.cohortIds.includes(cohortId);
  return powersFor(viewer, cohortId).has(power);
}
const canAny = (viewer, cohortId, powers) => powers.some((p) => can(viewer, cohortId, p));

const HIDDEN_STATUSES = new Set(['Closed', 'Archived']);

export function visibleCohorts(viewer, cohorts) {
  return (cohorts || [])
    .filter((c) => c && !HIDDEN_STATUSES.has(c.status))
    .filter((c) => (isAdmin(viewer) ? !Array.isArray(viewer.cohortIds) || viewer.cohortIds.includes(c.id) : powersFor(viewer, c.id).size > 0))
    .sort((a, b) => (a.number ?? 0) - (b.number ?? 0) || String(a.name).localeCompare(String(b.name)));
}

// ---------- the zone the page shows ----------

export function displayZone({ org, viewer, showIn, cohorts }) {
  const home = org?.homeZone || (cohorts || []).find((c) => c?.homeZone)?.homeZone;
  if (showIn === 'mine' && viewer?.zone) return viewer.zone;
  return home || viewer?.zone || 'UTC';
}

// ---------- header ----------

export function greetingFor(now, zone, name) {
  const h = zonedParts(now, zone).hour;
  const part = h >= 5 && h < 12 ? 'Good morning' : h >= 12 && h < 17 ? 'Good afternoon' : 'Good evening';
  return name ? `${part}, ${name}` : part;
}

/** "Tuesday 1 December" */
export function longDate(instant, zone) {
  const p = zonedParts(instant, zone);
  return `${DAYS_LONG[p.weekday]} ${p.day} ${MONTHS_LONG[p.month - 1]}`;
}
/** "Wed 2 Dec" */
export function shortDate(instant, zone) {
  const p = zonedParts(instant, zone);
  return `${DAYS_SHORT[p.weekday]} ${p.day} ${MONTHS_SHORT[p.month - 1]}`;
}
/** "8:00 to 10:00 pm IST" (one zone name, one am or pm when both ends share it) */
export function timeRange(start, end, zone) {
  const a = formatTime(start, zone);
  const b = formatTime(end, zone);
  const [ta, pa, za] = a.split(' ');
  const [, pb, zb] = b.split(' ');
  if (za === zb && pa === pb) return `${ta} to ${b}`;
  if (za === zb) return `${ta} ${pa} to ${b}`;
  return `${a} to ${b}`;
}
/** "1 hour 40 min" */
export function duration(ms) {
  const m = Math.max(0, Math.floor(ms / MIN));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${r} min`;
  return r ? `${h} ${plural(h, 'hour', 'hours')} ${r} min` : `${h} ${plural(h, 'hour', 'hours')}`;
}

function statusLabel(status) {
  return String(status || 'Planning').replace(/^./, (c) => c.toUpperCase());
}

// ---------- autopilot: what ran today, counted from the event log ----------
// Event types are LOGIC 3.4's Audit column. email.batch carries after.count. The five tiles of the design always show;
// the extra ones (SPEC: waitlist offers passed on, digests sent) only when they ran.

const EMAIL_KINDS = {
  sessionReminder: 'reminders',
  feedbackReminder: 'reminders',
  checkinReminder: 'reminders',
  draftReminder: 'reminders',
  lastDayReminder: 'reminders',
  missedEmail: 'catch ups',
  welcome: 'welcome',
  confirmed: 'welcome',
  weeklyEmail: 'weekly emails',
  confirmNudge: 'nudges',
  confirmNudges: 'nudges',
  waitlistOffer: 'offers',
  offer: 'offers',
  checkinAsk: 'check-in asks',
  digest: 'digests',
};

export const AUTOPILOT = [
  { key: 'emails', one: 'email sent', many: 'emails sent', types: ['email', 'email.batch', 'email.send', 'decision.send'], prefix: 'email.', always: true },
  { key: 'calendar', one: 'calendar invite updated', many: 'calendar invites updated', types: ['calendar.write', 'calendar.sync', 'calendar.cohost'], always: true },
  { key: 'forms', one: 'feedback form received', many: 'feedback forms received', types: ['answer.receive'], always: true },
  { key: 'held', one: 'session held', many: 'sessions held', types: ['checkin.save', 'session.held', 'session.checkIn'], always: true },
  { key: 'moved', one: 'session moved', many: 'sessions moved', types: ['session.move', 'session.movedAfter'], always: true },
  { key: 'passOn', one: 'waitlist offer passed on', many: 'waitlist offers passed on', types: ['offer.passOn', 'waitlist.pass'] },
  { key: 'digests', one: 'digest sent', many: 'digests sent', types: ['digest.send', 'digest.sent'] },
];

// T25 checkin.js writes session.checkIn with after.checkIn (INTEGRATION-ALL C19); the older names stay for the mocks
const isHeldEvent = (e) =>
  e.type === 'session.held' ||
  (e.type === 'session.checkIn' && e.after?.checkIn === 'Held') ||
  (e.type === 'checkin.save' && (e.after?.result === 'Held' || e.after?.status === 'Held'));

function eventCount(e) {
  if (e.type.startsWith('email.') || e.type === 'decision.send') return Number.isInteger(e.after?.count) && e.after.count > 0 ? e.after.count : 1;
  return 1;
}

const refId = (objectRef, coll) => {
  const m = /^([a-zA-Z]+)\/(.+)$/.exec(String(objectRef || ''));
  return m && (!coll || m[1] === coll) ? m[2] : null;
};

function sessionOfEvent(e, sessionsById) {
  const id = e.after?.sessionId || refId(e.objectRef, 'sessions');
  return id ? sessionsById.get(id) : undefined;
}

export function buildAutopilot({ events, since, until, sessionsById, groupsById, people, liveCount }) {
  const today = (events || []).filter((e) => {
    const at = toMs(e.at);
    return at != null && at >= since && at <= until;
  });
  const tiles = [];
  for (const spec of AUTOPILOT) {
    let hits = today.filter((e) => spec.types.includes(e.type) || (spec.prefix && String(e.type).startsWith(spec.prefix)));
    if (spec.key === 'held') hits = hits.filter(isHeldEvent);
    const n = hits.reduce((a, e) => a + eventCount(e), 0);
    if (!n && !spec.always) continue;
    let sub = '';
    if (spec.key === 'emails') {
      const kinds = [];
      for (const e of hits) {
        const k = EMAIL_KINDS[e.after?.templateKey || e.after?.template];
        if (k && !kinds.includes(k)) kinds.push(k);
      }
      sub = kinds.slice(0, 3).join(', ').replace(/^./, (c) => c.toUpperCase());
    } else if (spec.key === 'calendar') {
      sub = n ? 'Google emailed the change' : '';
    } else if (spec.key === 'forms') {
      const letters = [];
      for (const e of hits) {
        const s = sessionOfEvent(e, sessionsById);
        const g = groupsById.get(e.after?.groupId || s?.groupId);
        const l = g && groupLetter(g);
        if (l && !letters.includes(l)) letters.push(l);
      }
      letters.sort();
      sub = letters.length ? `${plural(letters.length, 'Group', 'Groups')} ${listWords(letters)}` : '';
    } else if (spec.key === 'held') {
      sub = liveCount ? `${liveCount} live now` : '';
    } else if (spec.key === 'moved' && hits.length) {
      const last = hits.reduce((a, e) => (toMs(e.at) > toMs(a.at) ? e : a));
      const s = sessionOfEvent(last, sessionsById);
      const g = groupsById.get(last.after?.groupId || s?.groupId);
      const who = last.actorUid && last.actorUid !== 'system' ? shortName(people?.[last.actorUid]) : '';
      sub = [g ? groupLabel(g) : '', who ? `by ${who}` : ''].filter(Boolean).join(', ');
    }
    tiles.push({ key: spec.key, n, label: plural(n, spec.one, spec.many), sub });
  }
  return { tiles, live: liveCount || 0 };
}

// ---------- Needs you ----------
// Each item is an Approval (LOGIC 1.1 object 30). Until the server writes every kind, the flags it can see in the
// records it already has (a session with no check-in, a Not held with no new date, a request waiting for the team, a
// removal pending, a substitute flagged) are shown too, once per subject; an Approval for the same subject wins.

export const KINDS = {
  removal: { power: 'people', action: 'Remove', tone: 'out', rank: 1, title: 'A removal waits for you' },
  attendanceClaim: { power: 'attendance', action: 'Correct', tone: 'switch', rank: 2, title: 'A mark to correct' },
  notHeldNoDate: { power: 'sessions', action: 'New date', tone: 'place', rank: 3, title: 'A session needs a new date' },
  noCheckin: { power: 'sessions', action: 'Contact', tone: 'digest', rank: 4, title: 'A facilitator has not checked in' },
  checkinConflict: { power: 'sessions', action: 'Check', tone: 'digest', rank: 4, title: 'Two check-ins disagree' },
  noSubstitute: { power: 'sessions', action: 'Assign', tone: 'place', rank: 3, title: 'No substitute yet' },
  moveRequest: { power: 'sessions', action: 'Decide', tone: 'place', rank: 5, title: 'A session move to decide' },
  calendarFailed: { power: 'sessions', action: 'Retry', tone: 'digest', rank: 3, title: 'A Google Calendar update failed' },
  switchNeedsLook: { power: 'groups', action: 'Decide', tone: 'switch', rank: 5, title: 'A switch to decide' },
  trackChange: { power: 'groups', action: 'Decide', tone: 'switch', rank: 5, title: 'A track change to decide' },
  nextCohort: { power: 'groups', action: 'Decide', tone: 'switch', rank: 5, title: 'A move to the next cohort' },
  notPlaced: { power: 'groups', action: 'Place', tone: 'place', rank: 5, title: 'Someone is not placed' },
  belowMin: { power: 'groups', action: 'Check', tone: 'place', rank: 5, title: 'A group is below its minimum' },
  publishGroups: { power: 'groups', action: 'Publish', tone: 'place', rank: 6, title: 'Groups ready to publish' },
  decisionBatch: { power: 'decide', action: 'Review', tone: 'switch', rank: 6, title: 'Decisions ready to send' },
  didNotComplete: { power: 'certificates', action: 'Review', tone: 'out', rank: 6, title: 'Did not complete' },
  reflectionReopen: { power: 'certificates', action: 'Reopen', tone: 'switch', rank: 7, title: 'A reflection to reopen' },
  testimonial: { power: 'testimonials', action: 'Publish', tone: 'switch', rank: 7, title: 'A testimonial to publish' },
  inviteFacilitate: { power: 'people', action: 'Invite', tone: 'switch', rank: 7, title: 'Invite to facilitate' },
  facilitatorsBack: { power: 'people', action: 'Invite', tone: 'switch', rank: 7, title: 'Invite facilitators back' },
  lowFormShare: { power: 'attendance', action: 'Check', tone: 'digest', rank: 5, title: 'Few feedback forms came in' },
  bounce: { power: 'people', action: 'Fix', tone: 'digest', rank: 5, title: 'An email bounced' },
  lowConfirmRate: { power: 'people', action: 'Check', tone: 'digest', rank: 4, title: 'Few people confirmed' },
  concern: { power: 'people', action: 'Reply', tone: 'digest', rank: 4, title: 'A facilitator raised a concern' },
  inboxReply: { power: 'people', action: 'Reply', tone: 'digest', rank: 6, title: 'A reply in the inbox' },
  rollover: { power: 'people', action: 'Review', tone: 'switch', rank: 7, title: 'People moving to the next cohort' },
  ambassadorBadge: { power: 'growth', action: 'Review', tone: 'switch', rank: 8, title: 'An ambassador badge' },
  googleSignIn: { power: null, action: 'Sign in', tone: 'digest', rank: 2, title: 'Google sign-in expired', adminOnly: true },
  goLive: { power: null, action: 'Go live', tone: 'place', rank: 8, title: 'Ready to go live', adminOnly: true },
  secondAdmin: { power: null, action: 'Add', tone: 'digest', rank: 9, title: 'Second admin missing', adminOnly: true },
};

const POWER_LABEL = {
  people: 'People',
  sessions: 'Sessions',
  groups: 'Groups',
  attendance: 'Attendance',
  decide: 'Decide',
  certificates: 'Certificates',
  testimonials: 'Testimonials',
  growth: 'Growth',
};

// Requests waiting for the team, by kind (shared/schemas/cohort-limits.js REQUEST.kinds) -> the Approval kind
const REQUEST_KIND = { switchGroup: 'switchNeedsLook', switchTrack: 'trackChange', defer: 'nextCohort', notPlaced: 'notPlaced' };

function canSee(viewer, cohortId, kindKey, powerNeeded) {
  const k = KINDS[kindKey];
  if (k?.adminOnly) return isAdmin(viewer);
  const power = powerNeeded || k?.power;
  if (isAdmin(viewer)) return can(viewer, cohortId, power);
  // an operator decides an Ask me first item with `approve` plus the item's own power (LOGIC 4.1)
  return can(viewer, cohortId, 'approve') && (!power || can(viewer, cohortId, power));
}

function primaryLabel(kindKey, contact) {
  if (kindKey === 'noCheckin' && contact) return contact.phone ? `Call ${firstName(contact)}` : `Email ${firstName(contact)}`;
  return KINDS[kindKey]?.action || 'Open';
}

function ageLine({ createdAt, now, ageDays, power, viewer }) {
  if (createdAt == null || now - createdAt < ageDays * DAY) return '';
  const days = Math.floor((now - createdAt) / DAY);
  const owner = isAdmin(viewer) && power ? ` · ${POWER_LABEL[power] || power} power` : '';
  return `Waiting ${days} ${plural(days, 'day', 'days')}${owner}`;
}

export function snoozeDaysFor(kindKey, cohort, org) {
  // LOGIC 3.2: removal 7 days (R7); every other kind needsYou.snoozeDays
  if (kindKey === 'removal') return 7;
  return safeSetting(cohort, null, 'needsYou.snoozeDays', org, 2);
}

function memberLine(m, groupsById) {
  const g = groupsById.get(m.groupId);
  return g ? groupLabel(g) : '';
}

/**
 * The person a Needs you item is about: { uid, name } or null. A member item names the member; a class item the one who
 * marked it, else the group's lead facilitator; a request its asker; an approval its contact when nothing else names one.
 */
export function whoOf(item, { data, people }) {
  const d = data?.[item.cohortId] || {};
  const sessionById = (id) => (d.sessions || []).find((x) => x.id === id);
  const leadOf = (s) => (d.groups || []).find((g) => g.id === s?.groupId)?.facilitatorUids?.[0] || null;
  const tail = String(item.id || '').slice(String(item.id || '').indexOf(':') + 1);
  let uid = null;
  if (item.approvalId) {
    const a = (d.approvals || []).find((x) => x.id === item.approvalId);
    const ref = String(a?.subjectRef || '');
    const m = /^members\/[^_]+_(.+)$/.exec(ref);
    const s = /^sessions\/(.+)$/.exec(ref);
    if (m) uid = m[1];
    else if (s) uid = sessionById(s[1])?.checkIn?.by || leadOf(sessionById(s[1]));
    uid ||= a?.contactUid || null;
  } else if (item.kind === 'removal') uid = tail;
  else if (item.kind === 'noCheckin' || item.kind === 'notHeldNoDate') uid = sessionById(tail)?.checkIn?.by || leadOf(sessionById(tail));
  else if (item.kind === 'noSubstitute') {
    const r = (d.requests || []).find((x) => x.id === tail);
    uid = leadOf(sessionById(r?.payload?.sessionId));
  } else {
    uid = (d.requests || []).find((x) => x.id === tail)?.requesterUid || null;
  }
  const name = uid && typeof people?.[uid]?.name === 'string' ? people[uid].name : '';
  return name ? { uid, name } : null;
}

export function buildNeeds(ctx) {
  const { viewer, now, zone, org, cohorts, data, people, routes } = ctx;
  const items = [];
  const seen = new Set();
  const multi = cohorts.length > 1;

  for (const cohort of cohorts) {
    const d = data[cohort.id] || {};
    const groupsById = new Map((d.groups || []).map((g) => [g.id, g]));
    const sessions = d.sessions || [];
    const ageDays = safeSetting(cohort, null, 'needsYou.ageDays', org, 2);
    const tag = multi ? cohort.name : '';

    // 1. Approvals: Waiting, or Not now whose time to ask again has come
    for (const a of d.approvals || []) {
      const again = toMs(a.askAgainAt);
      const open = a.state === 'Waiting' || (a.state === 'NotNow' && again != null && again <= now);
      if (!open || !canSee(viewer, cohort.id, a.kind, a.powerNeeded)) continue;
      const k = KINDS[a.kind] || { action: 'Open', tone: 'digest', rank: 9, title: 'Something waits for you' };
      const subject = a.subjectRef || (Array.isArray(a.subjectIds) ? a.subjectIds.join(',') : a.subjectId) || a.id;
      seen.add(`${a.kind}|${subject}`);
      const contact = a.contactUid ? people?.[a.contactUid] : null;
      items.push({
        id: a.id,
        approvalId: a.id,
        version: a.version ?? null,
        cohortId: cohort.id,
        kind: a.kind,
        tone: k.tone,
        rank: k.rank,
        title: a.preview?.title || k.title,
        text: a.preview?.text || '',
        action: a.preview?.action || primaryLabel(a.kind, contact),
        href: a.href || routes.approval(a.id, cohort.id, a.powerNeeded || k.power),
        snoozable: true,
        snoozeDays: snoozeDaysFor(a.kind, cohort, org),
        age: ageLine({ createdAt: toMs(a.createdAt), now, ageDays, power: a.powerNeeded || k.power, viewer }),
        createdAt: toMs(a.createdAt) ?? now,
        tag,
      });
    }

    const flag = (kind, subject, item) => {
      if (seen.has(`${kind}|${subject}`) || !canSee(viewer, cohort.id, kind)) return;
      seen.add(`${kind}|${subject}`);
      const k = KINDS[kind];
      items.push({
        kind,
        tone: k.tone,
        rank: k.rank,
        cohortId: cohort.id,
        approvalId: null,
        version: null,
        snoozable: false,
        snoozeDays: 0,
        tag,
        age: ageLine({ createdAt: item.createdAt, now, ageDays, power: k.power, viewer }),
        createdAt: item.createdAt ?? now,
        ...item,
      });
    };

    // 2. A session whose window closed with no check-in (E29)
    for (const s of sessions) {
      if (s.status !== 'Unconfirmed') continue;
      const g = groupsById.get(s.groupId);
      const lead = people?.[g?.facilitatorUids?.[0]];
      const end = toMs(s.startsAt) + (s.durationMin || 0) * MIN;
      const asked = (d.events || []).filter((e) => (e.type === 'checkin.ask' || e.type === 'checkin.reminder') && refId(e.objectRef, 'sessions') === s.id).length;
      const chased = lead && asked ? ` We emailed ${shortName(lead)} ${asked === 1 ? 'once' : `${asked} times`}; no answer yet.` : ' No check-in yet.';
      flag('noCheckin', `sessions/${s.id}`, {
        id: `noCheckin:${s.id}`,
        title: `${groupLabel(g)}, session ${s.number} has not checked in`, // names the class, so it never reads as the one in progress
        text: `Session ${s.number} ended ${formatTime(end, zone)}.${chased}`,
        action: primaryLabel('noCheckin', lead),
        href: routes.session(s.id, cohort.id),
        createdAt: toMs(s.updatedAt) ?? end,
      });
    }

    // 3. Not held, and no new date after notHeld.newDateDays (E34)
    for (const s of sessions) {
      if (s.status !== 'NotHeld') continue;
      const days = safeSetting(cohort, s.trackId, 'notHeld.newDateDays', org, 2);
      const at = toMs(s.checkIn?.at) ?? toMs(s.updatedAt);
      if (at == null || now - at < days * DAY) continue;
      const later = sessions.some((x) => x !== s && x.groupId === s.groupId && x.number === s.number && toMs(x.startsAt) > toMs(s.startsAt) && x.status !== 'Cancelled');
      if (later) continue;
      const g = groupsById.get(s.groupId);
      const by = people?.[s.checkIn?.by];
      flag('notHeldNoDate', `sessions/${s.id}`, {
        id: `notHeldNoDate:${s.id}`,
        title: `${groupLabel(g)}, session ${s.number} was not held`,
        text: `${by ? `${shortName(by)} marked it Not held on ${shortDate(at, zone)}. ` : ''}No new date within ${days} ${plural(days, 'day', 'days')}, so it is yours.`,
        href: routes.session(s.id, cohort.id),
        createdAt: at,
      });
    }

    // 4. Requests waiting for the team, and substitutes nobody covered
    for (const r of d.requests || []) {
      const who = people?.[r.requesterUid];
      const name = shortName(who) || 'Someone';
      if (r.status === 'WaitingForTeam' && REQUEST_KIND[r.kind]) {
        const kind = REQUEST_KIND[r.kind];
        if (!can(viewer, cohort.id, REQUEST.power[r.kind]) && !isAdmin(viewer)) continue;
        const to = groupsById.get(r.payload?.toGroupId);
        const titles = {
          switchNeedsLook: `${name} asks to change group${to ? ` to ${groupLabel(to)}` : ''}`,
          trackChange: `${name} asks to change track`,
          nextCohort: `${name} asks to move to the next cohort`,
          notPlaced: `${name} picked a group${to ? `: ${groupLabel(to)}` : ''}`,
        };
        flag(kind, `requests/${r.id}`, {
          id: `${kind}:${r.id}`,
          title: titles[kind],
          text: r.reason ? String(r.reason) : to && to.memberUids?.length >= to.capacity ? `${groupLabel(to)} is full.` : '',
          href: routes.request(r.id, cohort.id, REQUEST.power[r.kind]),
          createdAt: toMs(r.createdAt),
        });
      } else if (r.kind === 'substitute' && r.status === 'Flagged') {
        const s = sessions.find((x) => x.id === r.payload?.sessionId);
        const g = groupsById.get(s?.groupId || r.payload?.groupId);
        flag('noSubstitute', `requests/${r.id}`, {
          id: `noSubstitute:${r.id}`,
          title: `No substitute yet for ${groupLabel(g)}${s ? `, session ${s.number}` : ''}`,
          text: s ? `It starts ${shortDate(toMs(s.startsAt), zone)}, ${formatTime(toMs(s.startsAt), zone)}. Assign, move or merge it.` : 'Assign, move or merge it.',
          href: routes.request(r.id, cohort.id, 'sessions'),
          createdAt: toMs(r.updatedAt) ?? toMs(r.createdAt),
        });
      }
    }

    // 5. Removal pending: the certificate is out of reach (E47)
    for (const m of d.members || []) {
      if (m.role !== 'participant' || (m.status !== 'RemovalPending' && m.status !== 'OutOfReach')) continue;
      const p = people?.[m.uid];
      const where = memberLine(m, groupsById);
      flag('removal', `members/${m.id || `${cohort.id}_${m.uid}`}`, {
        id: `removal:${m.uid}`,
        title: `Remove ${shortName(p) || 'a participant'}${where ? ` from ${where}` : ''}`,
        text: 'The certificate is out of reach. A kind email with a place in the next cohort is ready.',
        href: routes.person(m.uid, cohort.id),
        createdAt: toMs(m.updatedAt),
      });
    }
  }

  // 6. The admin's system health (slide 67: "Everything, plus system health")
  if (isAdmin(viewer)) {
    const sys = (kind, item) => {
      const k = KINDS[kind];
      items.push({ kind, tone: k.tone, rank: k.rank, approvalId: null, version: null, snoozable: false, snoozeDays: 0, tag: '', age: '', createdAt: now, action: k.action, ...item });
    };
    const c = org?.connectors || {};
    if (c.calendar && c.calendar !== 'ok') {
      sys('googleSignIn', { id: 'sys:calendar', title: 'Google sign-in expired', text: 'Sessions keep their Meet links. Sign in again so calendar changes reach people.', href: routes.settings('connectors') });
    }
    for (const [key, word] of [['email', 'Email'], ['slack', 'Slack']]) {
      if (c[key] && c[key] !== 'ok') sys('googleSignIn', { id: `sys:${key}`, title: `${word} is not connected`, text: 'Messages wait until it is connected again.', action: 'Connect', href: routes.settings('connectors') });
    }
    if (Number.isInteger(org?.adminCount) && org.adminCount < 2) {
      sys('secondAdmin', { id: 'sys:admin', title: 'Second admin missing', text: 'Add one so the organisation is never locked out.', href: routes.settings('team') });
    }
  }

  // the person each item is about, for a face on the new Admin's phone Home (null when no one is named)
  for (const i of items) i.who = whoOf(i, ctx);
  // name the cohort on an item only when the list mixes cohorts
  if (new Set(items.map((i) => i.cohortId).filter(Boolean)).size < 2) for (const i of items) i.tag = '';
  items.sort((a, b) => a.rank - b.rank || a.createdAt - b.createdAt || String(a.id).localeCompare(String(b.id)));
  return {
    items,
    count: items.length,
    hint: items.length ? 'One tap each. Everything else runs by itself.' : 'Nothing needs you. Everything else runs by itself.',
  };
}

// ---------- this week's sessions ----------

function answersFor(s, events) {
  if (Number.isInteger(s.answerCount)) return s.answerCount;
  const who = new Set();
  for (const e of events || []) {
    if (e.type !== 'answer.receive') continue;
    if (e.after?.sessionId === s.id || refId(e.objectRef, 'sessions') === s.id) who.add(e.actorUid || e.after?.uid || e.id);
  }
  return who.size;
}

function lastMove(s, events) {
  let last = null;
  for (const e of events || []) {
    if (e.type !== 'session.move' || refId(e.objectRef, 'sessions') !== s.id) continue;
    if (!last || toMs(e.at) > toMs(last.at)) last = e;
  }
  return last;
}

export function isLive(s, now) {
  const start = toMs(s.startsAt);
  const end = start + (s.durationMin || 0) * MIN;
  return s.status === 'Live' || (s.status === 'Scheduled' && now >= start && now < end);
}

export function sessionRow(s, { now, zone, cohort, org, group, track, people, events, routes }) {
  const start = toMs(s.startsAt);
  const end = start + (s.durationMin || 0) * MIN;
  const windowHours = safeSetting(cohort, s.trackId || group?.trackId, 'feedback.windowHours', org, 6);
  const closes = start + windowHours * HOUR;
  const lead = people?.[group?.facilitatorUids?.[0]];
  const sub = (s.substituteUids || []).map((u) => people?.[u]).find(Boolean);
  const fac = shortName(sub || lead);
  const chips = [];
  let note = '';
  const seats = (group?.memberUids?.length || 0) + (s.visitorUids?.length || 0);
  const sent = answersFor(s, events);
  const live = isLive(s, now);
  const today = localDate(now, zone);
  const day = localDate(start, zone);

  if (s.status === 'Cancelled') {
    chips.push({ text: 'Cancelled', tone: 'plain' });
  } else if (s.status === 'NotHeld') {
    chips.push({ text: 'Not held', tone: 'warn' });
  } else if (live) {
    chips.push({ text: 'Live now', tone: 'red' });
    note = `Started ${duration(now - start)} ago`;
  } else if (now >= end) {
    if (s.status === 'Held' || s.status === 'PresumedHeld') chips.push({ text: 'Held', tone: 'ok' });
    else chips.push({ text: 'Waiting for check-in', tone: 'warn' });
    if (now < closes) {
      chips.push({ text: `Feedback open until ${formatTime(closes, zone)}`, tone: 'info' });
      note = `${sent} of ${seats} sent so far`;
    } else {
      note = `${sent} of ${seats} sent`;
    }
  } else {
    if (day === today) chips.push({ text: 'Later today', tone: 'plain' });
    else if (day === addDaysToDate(today, 1)) chips.push({ text: 'Tomorrow', tone: 'plain' });
    note = `${shortDate(start, zone)}, ${timeRange(start, end, zone)}`;
  }

  const moved = toMs(s.movedFrom) != null && s.status !== 'Cancelled';
  if (moved) {
    chips.push({ text: 'Moved', tone: 'info' });
    const ev = lastMove(s, events);
    const by = ev && ev.actorUid !== 'system' ? shortName(people?.[ev.actorUid]) : '';
    const inApp = ev?.actorRole === 'facilitator' ? ' in the app' : '';
    if (!live && now < end) note = `From ${shortDate(toMs(s.movedFrom), zone)}${by ? `, by ${by}${inApp}` : ''}`;
  }

  // DECISIONS-v3 (Google check): each group shows whether its facilitators are co-hosts or the fallback is on
  const cohost = group?.calendar?.cohost;
  const cohostLine = cohost === 'added' ? 'Co-host: added' : cohost === 'fallback' ? 'Co-host: not possible, fallback on' : '';

  const zp = zonedParts(start, zone);
  return {
    id: s.id,
    cohortId: cohort.id,
    start,
    day: DAYS_SHORT[zp.weekday],
    dayLong: DAYS_LONG[zp.weekday], // the new Admin's This week (18 Nov 2026)
    isToday: localDate(start, zone) === localDate(now, zone),
    held: s.status === 'Held',
    time: formatTime(start, zone),
    endTime: formatTime(end, zone),
    end, // the new Admin's ring counts down to it
    group: groupLabel(group),
    track: trackShort(track),
    meta: [`Session ${s.number}`, fac, note].filter(Boolean).join(' · '),
    cohost: cohostLine,
    chips,
    live,
    moved,
    href: routes.session(s.id, cohort.id),
    // the new Admin's phone Home: the class number, the group's faces (ids only) and its size, and who leads it
    number: s.number,
    faces: (group?.memberUids || []).slice(0, 12),
    seats,
    lead: fac,
  };
}

/** The next Monday 00:00 in the home zone (the end of this week, clash X14). */
export function homeWeekEnd(now, homeZone) {
  const today = localDate(now, homeZone);
  const i = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].indexOf(zonedParts(now, homeZone).weekday);
  return atLocalTime(addDaysToDate(today, 7 - i), '00:00', homeZone);
}

export function buildSessions(ctx) {
  const { viewer, now, zone, org, cohorts, data, people, routes, homeZone } = ctx;
  const rows = [];
  const fromDay = atLocalTime(localDate(now, zone), '00:00', zone);
  let label = '';
  const running = [];
  for (const cohort of cohorts) {
    if (!canAny(viewer, cohort.id, ['sessions', 'attendance', 'groups'])) continue;
    const d = data[cohort.id] || {};
    if (!(d.sessions || []).length) continue;
    const week = cohortWeekAt(cohort, now, homeZone, org);
    // this week: Monday 00:00 to the next Monday in the home zone (clash X14), from today on
    const weekEnd = week?.end ?? homeWeekEnd(now, homeZone);
    running.push({ cohort, week });
    const groupsById = new Map((d.groups || []).map((g) => [g.id, g]));
    const tracks = new Map(tracksOf(cohort).map((t) => [t.id, t]));
    for (const s of d.sessions) {
      const start = toMs(s.startsAt);
      if (start == null || start < fromDay || start >= weekEnd) continue;
      const group = groupsById.get(s.groupId);
      const track = tracks.get(s.trackId || group?.trackId);
      rows.push(sessionRow(s, { now, zone, cohort, org, group, track, people, events: d.events, routes }));
    }
  }
  rows.sort((a, b) => a.start - b.start || a.group.localeCompare(b.group));
  const abbr = zoneAbbr(now, zone);
  if (running.length === 1 && running[0].week) {
    const n = tracksOf(running[0].cohort).length;
    const tracksWord = n === 2 ? 'both tracks' : n > 2 ? `all ${n} tracks` : n === 1 ? tracksOf(running[0].cohort)[0].name : '';
    label = [`Week ${running[0].week.n}`, tracksWord, `shown in ${abbr}`].filter(Boolean).join(' · ');
  } else {
    label = `Shown in ${abbr}`;
  }
  return { label, rows, empty: rows.length ? '' : 'No more sessions this week.' };
}

// ---------- a card per track of each running cohort ----------

const ACTIVE_MEMBER = new Set(['Placed', 'OnTrack', 'AtRisk', 'OutOfReach', 'RemovalPending', 'Eligible', 'Certified']);

const pct = (v) => (typeof v === 'number' && Number.isFinite(v) ? `${Math.round(v <= 1 ? v * 100 : v)}%` : 'Not yet');
const score = (v) => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(1) : 'Not yet');

export function buildTracks(ctx) {
  const { viewer, cohorts, data, routes } = ctx;
  const cards = [];
  const multi = cohorts.filter((c) => c.status === 'Running').length > 1;
  for (const cohort of cohorts) {
    if (cohort.status !== 'Running') continue;
    if (!canAny(viewer, cohort.id, ['people', 'groups', 'reports', 'attendance'])) continue;
    const d = data[cohort.id] || {};
    for (const t of tracksOf(cohort)) {
      const groups = (d.groups || []).filter((g) => g.trackId === t.id && g.status !== 'Merged' && g.status !== 'AccessEnded');
      const letters = groups.map(groupLetter).filter(Boolean).sort();
      const members = (d.members || []).filter((m) => m.role === 'participant' && m.trackId === t.id && ACTIVE_MEMBER.has(m.status));
      const atRisk = members.filter((m) => m.status === 'AtRisk').length;
      const st = d.stats?.tracks?.[t.id] || {};
      cards.push({
        cohortId: cohort.id,
        trackId: t.id,
        name: t.name,
        cohort: multi ? cohort.name : '',
        sub: [letters.length ? `${plural(letters.length, 'Group', 'Groups')} ${letters.join(', ')}` : 'No groups yet', `${members.length} ${plural(members.length, 'person', 'people')}`].join(' · '),
        figures: [
          { value: pct(st.attendance), label: 'attendance' },
          { value: String(atRisk), label: 'at risk' },
          { value: score(st.feedback), label: 'feedback score' },
        ],
        href: routes.track(cohort.id, t.id),
      });
    }
  }
  return cards;
}

// ---------- cohort cards (the switcher row at the top right) ----------

export function buildCohortCards({ cohorts, now, homeZone, org, routes, selectedId }) {
  return cohorts.map((c) => {
    const week = c.status === 'Running' ? cohortWeekAt(c, now, homeZone, org) : null;
    const apps = Number.isInteger(c.counts?.applications) ? c.counts.applications : Number.isInteger(c.applicationCount) ? c.applicationCount : null;
    let detail = statusLabel(c.status);
    if (week) detail = `Running · week ${week.n} of ${week.of}`;
    else if (c.status === 'Applications open' && apps != null) detail = `Applications open · ${apps} in`;
    return { id: c.id, name: c.name, detail, running: c.status === 'Running', selected: c.id === selectedId, week, href: routes.cohort(c.id) };
  });
}

// ---------- the page ----------

/**
 * A reviewer's applications left to read, per cohort the viewer may see: [{ cohortId, cohortName, left, done, all }].
 * From input.reads (the data layer counts them); anything malformed is dropped.
 */
export function readsOf(reads, cohorts) {
  if (!Array.isArray(reads)) return [];
  const names = new Map((cohorts || []).map((c) => [c.id, c.name]));
  return reads
    .filter((r) => r && names.has(r.cohortId) && Number.isInteger(r.left) && r.left > 0)
    .map((r) => ({ cohortId: r.cohortId, cohortName: names.get(r.cohortId) || '', left: r.left, done: Number.isInteger(r.done) ? r.done : 0, all: Number.isInteger(r.all) ? r.all : r.left }));
}

export function buildToday(input) {
  const now = toMs(input.now);
  if (now == null) throw new TypeError('buildToday needs now (server time)');
  const viewer = input.viewer || {};
  const org = input.org || {};
  const routes = { ...ROUTES, ...(input.routes || {}) };
  const cohorts = visibleCohorts(viewer, input.cohorts);
  const showIn = input.showIn === 'mine' && viewer.zone ? 'mine' : 'home';
  // inside the admin v2 shell its top bar owns the zone switch (v2:zone); input.zone is the zone it chose
  const zone = input.zone || displayZone({ org, viewer, showIn, cohorts });
  const homeZone = displayZone({ org, viewer, showIn: 'home', cohorts });
  const data = input.data || {};
  const people = input.people || {};
  const ctx = { viewer, now, zone, homeZone, org, cohorts, data, people, routes };

  const cards = buildCohortCards({ cohorts, now, homeZone, org, routes, selectedId: input.selectedCohortId });
  const weeks = cards.filter((c) => c.week).map((c) => `${c.name}, week ${c.week.n} of ${c.week.of}`);
  const dateLine = [longDate(now, zone), formatTime(now, zone), ...weeks].join(' · ');

  // autopilot: today in the shown zone, across the cohorts whose log the viewer may read
  let autopilot = null;
  const readable = cohorts.filter((c) => input.eventsReadable !== false && can(viewer, c.id, 'auditRead'));
  if (readable.length) {
    const since = atLocalTime(localDate(now, zone), '00:00', zone);
    const all = { events: [], sessions: new Map(), groups: new Map(), live: 0, liveGroups: [] };
    for (const c of readable) {
      const d = data[c.id] || {};
      all.events.push(...(d.events || []));
      for (const s of d.sessions || []) {
        all.sessions.set(s.id, s);
        if (isLive(s, now)) {
          all.live++;
          all.liveGroups.push(s.groupId);
        }
      }
      for (const g of d.groups || []) all.groups.set(g.id, g);
    }
    autopilot = buildAutopilot({ events: all.events, since, until: now, sessionsById: all.sessions, groupsById: all.groups, people, liveCount: all.live });
    const letters = [...new Set(all.liveGroups.map((id) => groupLetter(all.groups.get(id))).filter(Boolean))].sort();
    autopilot.liveLabel = letters.length ? `${plural(letters.length, 'Group', 'Groups')} ${listWords(letters)}` : '';
    autopilot.logHref = routes.log();
  }

  const needs = buildNeeds(ctx);
  const sessions = buildSessions(ctx);
  // the new Admin's People tile (owner approved 18 Nov 2026): everyone still in the chosen cohort (or the running
  // ones), counted from the members this viewer may read. A count only, no names.
  const countIn = cards.some((c) => c.selected) ? cards.filter((c) => c.selected) : cards.filter((c) => c.running);
  const GONE = ['Removed', 'Withdrawn', 'Declined', 'Left'];
  const peopleCount = countIn.reduce((n, c) => n + (data[c.id]?.members || []).filter((mb) => !GONE.includes(mb.status)).length, 0);
  const tracks = buildTracks(ctx);
  const name = viewer.firstName || firstName(viewer);
  const footnote = isAdmin(viewer)
    ? Array.isArray(viewer.cohortIds)
      ? 'Your cohorts · all powers'
      : 'Every cohort · all powers'
    : name
      ? `Only what ${name} was granted`
      : 'Only what you were granted';

  return {
    now,
    zone,
    homeZone,
    zoneAbbr: zoneAbbr(now, zone),
    homeAbbr: zoneAbbr(now, homeZone),
    showIn,
    shellZone: !!input.zone,
    canShowMine: !!viewer.zone && viewer.zone !== homeZone,
    greeting: greetingFor(now, zone, name),
    dateLine,
    cohorts: cards,
    autopilot,
    needs,
    sessions,
    tracks,
    peopleCount,
    role: isAdmin(viewer) ? 'admin' : 'operator',
    footnote,
    empty: cohorts.length === 0,
    // the person looking (the phone Home's face) and what waits for them to read (a reviewer's queue, when given)
    me: { uid: typeof viewer.uid === 'string' ? viewer.uid : '', name: typeof viewer.name === 'string' ? viewer.name : '' },
    reads: readsOf(input.reads, cohorts),
  };
}
