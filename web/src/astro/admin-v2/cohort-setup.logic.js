// Cohort setup (task T09): the pure part of the screens that create a cohort, edit its tracks with their overrides,
// and change its settings (rules, windows and automations with their modes). No DOM, no Firebase, no clock: the view
// (cohort-setup.view.js) and any server callable can run the same checks. Tests: cohort-setup.test.mjs.
//
// Truth used, never copied:
//   shared/settings.js        every key, its default, what it allows, where it is stored (storageOf) and the cascade
//                             (resolveSetting: track override > cohort > default)
//   shared/schemas/cohort.js  the record shape { system, tracks: [{ id, name, description, active, overrides }],
//   + cohort-limits.js        sessionLengthMin, sessionCount, settings: { windows, automations } } and its limits
//   shared/time.js            every date shown, in the org's home zone with the zone's name
//   LOGIC.md                  E1 (create, duplicate), 2.14 (status), 3.1 (54 automations), 4.3 (who), 5.3 and 5.7
//                             (windows and guards G-T1, G-T3, G-R1)
//
// Nothing here writes a date, a zone or a cohort id (R8, R14): dates come from the admin, the zone from the org record.

import { COHORT_V2, GROUP, V2_PATTERNS } from '../../../../shared/schemas/cohort-limits.js';
import { DEFAULTS, GOVERNANCE_OVERRIDES, MODES, SPECS, isAllowed, isLocked, resolveSetting, storageOf } from '../../../../shared/settings.js';
import { addDaysInZone, atLocalTime, formatDateTime, localDate, toInstant, zonedParts } from '../../../../shared/time.js';

// ---------- words ----------

export const MODE_LABEL = Object.freeze({ Automatic: 'Automatic', AskFirst: 'Ask me first', Off: 'Off' });
export const FORMATS = Object.freeze([
  ['weekly', 'Weekly'],
  ['flexible', 'Flexible'],
  ['intensive', 'Intensive'],
]);
// statuses where the running cohort guard (G-R1) applies: sessions exist, so attendance rules change people's marks
export const RUNNING = Object.freeze(['Running', 'Closing']);
// statuses where a track can still be removed outright (no applications can exist before applications open)
const REMOVABLE = Object.freeze(['Planning']);
// statuses after which the format is fixed (groups and sessions are made from it)
const FORMAT_FIXED = Object.freeze(['Onboarding', 'Running', 'Closing', 'Closed', 'Archived']);
export const CLOSED = Object.freeze(['Closed', 'Archived']);

// the keys whose change while running needs the G-R1 preview (attendance, window and certificate rules)
export const GUARDED_KEYS = Object.freeze([
  'sessionCount',
  'sessionLengthMin',
  'feedback.windowHours',
  'feedback.offlineGraceHours',
  'checkin.deadlineHours',
  'attendance.claimHours',
  'attendance.claimsPerCohort',
  'attendance.minFormShare',
  'maxMissed',
  'reflectionRequired',
  'projectRequired',
]);

const hoursText = (min) => {
  const h = min / 60;
  return `${Number.isInteger(h) ? h : h.toFixed(1)} ${h === 1 ? 'hour' : 'hours'}`;
};
export const lengthText = (min) => hoursText(min);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---------- the editable fields, by screen ----------
// [key, label, unit or null, help or null]. The kind of control comes from SPECS[key].allowed.

const F = (key, label, unit = null, help = null) => Object.freeze({ key, label, unit, help });

// Rules (completion and certificates): the slide "Completion rules you can change"
export const RULES = Object.freeze([
  {
    title: 'The course',
    fields: [
      F('sessionCount', 'Sessions', null, 'The rules count sessions, not weeks.'),
      F('sessionLengthMin', 'Session length', 'minutes', 'Free hours ask for unbroken blocks this long.'),
    ],
  },
  {
    title: 'Attendance',
    fields: [
      F('feedback.windowHours', 'Feedback form open for', 'hours', 'A session counts when the form is sent inside this window, from the start.'),
      F('feedback.reminderHours', 'Reminder to anyone not sent', 'hours after the end', 'Only choices that land before the form closes can be picked.'),
      F('attendance.minFormShare', 'Ask the team when fewer forms come in than', 'percent', null),
    ],
  },
  {
    title: 'Certificate',
    fields: [
      F('maxMissed', 'Sessions a person may miss', null, 'Counted only over the sessions held for that person.'),
      F('reflectionRequired', 'Course reflection needed first', null, null),
      F('projectRequired', 'Action plan or short project needed', null, null),
    ],
  },
  {
    title: 'Missed sessions',
    fields: [F('removal.notNowDays', 'If you tap Not now on a removal, ask again after', 'days', 'No missed session emails meanwhile.')],
  },
]);

// Groups: the track numbers that have no cohort level (storageOf(key).cohort === null): set per track only
export const GROUP_FIELDS = Object.freeze([
  F('groupMin', 'Smallest group', 'people'),
  F('groupTarget', 'Group size to aim for', 'people'),
  F('groupMax', 'Largest group', 'people', '"Has space" means fewer members than this.'),
  F('visitorCap', 'Visitors per session', 'people', "People joining another group for a week. Visitors never take a member's space."),
  F('facilitatorsPerGroup', 'Facilitators per group', null),
]);

// Windows and reminders (LOGIC 5.3): every scalar key the cohort record can hold
export const WINDOWS = Object.freeze([
  {
    title: 'Before the course',
    fields: [F('reminders.draftDays', 'Reminder to finish applying', 'days before applications close'), F('reminders.lastDay', 'Last day reminder')],
  },
  {
    title: 'Waitlist and places',
    fields: [
      F('waitlist.replyHours', 'Time to reply to a waitlist offer', 'hours'),
      F('waitlist.offerReminders', 'Reminders per offer', null),
      F('waitlist.sanityConfirmShare', 'Pause offers while fewer have confirmed than', 'percent'),
      F('notPlaced.pickDays', 'Time to pick a group when not placed', 'days'),
    ],
  },
  {
    title: 'Every session',
    fields: [
      F('session.reminderMinutes', 'Session reminder', 'minutes before'),
      F('feedback.offlineGraceHours', 'A form written offline can still arrive within', 'hours'),
      F('nofac.linkMinutes', 'Show "No facilitator yet" after', 'minutes'),
      F('checkin.reminderHours', 'Check-in reminder to the facilitator', 'hours after the end'),
      F('checkin.deadlineHours', 'No check-in: presumed held after the form closes plus', 'hours'),
      F('notHeld.newDateDays', 'After Not held, a new date is due within', 'days'),
      F('sub.flagHours', 'Flag a missing substitute', 'hours before'),
      F('move.minNoticeHours', 'Least notice for a move', 'hours'),
      F('schedule.slackWeeks', 'Spare weeks after the last session', 'weeks'),
      F('docs.participantEditDays', 'Participants can edit the session doc for', 'days'),
    ],
  },
  {
    title: 'Attendance claims',
    fields: [
      F('attendance.claimHours', '"I was on the call" allowed until the form closes plus', 'hours'),
      F('attendance.claimsPerCohort', 'Claims per person in a cohort', null),
    ],
  },
  {
    title: 'Feedback summary to facilitators',
    fields: [
      F('digest.cadence', 'How often'),
      F('digest.day', 'Day'),
      F('digest.hour', 'Time, in each facilitator\'s zone'),
      F('digest.minAnswers', 'Send only with at least', 'answers', 'Always without names.'),
    ],
  },
  {
    title: 'Course reflection',
    fields: [
      F('reflection.openDays', 'Open for', 'days'),
      F('reflection.reopenDay', 'One more email on day', null),
      F('reflection.reopenDays', 'The personal link reopens it for', 'days'),
    ],
  },
  {
    title: 'Emails and undo',
    fields: [
      F('email.quietStart', 'Quiet hours start, in each person\'s zone'),
      F('email.quietEnd', 'Quiet hours end'),
      F('email.quietSendAt', 'Held emails go at'),
      F('undo.seconds', 'Undo time for sends and removals', 'seconds'),
    ],
  },
  {
    title: 'The team\'s queue',
    fields: [
      F('needsYou.snoozeDays', 'Not now on Needs you hides an item for', 'days'),
      F('needsYou.ageDays', 'Show an item\'s age after', 'days'),
      F('requests.ageDays', 'Show a request\'s age after', 'days'),
      F('review.borderlineScore', 'A second read for scores of', null),
    ],
  },
]);

// The 54 automations of LOGIC 3.1 in the areas of the deck (slides 26 to 32), with a plain name and when it runs.
// when(v) reads the live setting through v(key), so the line never shows a stale number.
const A = (key, name, when) => Object.freeze({ key, name, when });
export const AUTOMATIONS = Object.freeze([
  {
    title: 'Applications',
    rows: [
      A('auto.applyOpen', 'Application page opens', () => 'On the open date, 9:00 am in the home zone'),
      A('auto.applyClose', 'Application page closes', () => 'On the close date, 11:59 pm in the home zone'),
      A('auto.reviewShare', 'Share out to reviewers', () => 'When applications close'),
      A('auto.draftReminder', 'Reminder to finish applying', (v) => (v('reminders.draftDays') === 'off' ? 'Turned off in Windows' : `${plural(v('reminders.draftDays'), 'day')} before the close`)),
      A('auto.lastDayReminder', 'Last day reminder', () => 'On the last day, in each person\'s zone'),
      A('auto.decisionEmails', 'Decision emails', () => 'Sent in batches by track, after a preview'),
    ],
  },
  {
    title: 'Onboarding',
    rows: [
      A('auto.welcome', '"You are confirmed" email', () => 'When someone sends their free hours'),
      A('auto.confirmNudges', 'Nudges to confirm', () => 'Before the confirm deadline, then a last call'),
      A('auto.waitlistOffer', 'Offer a place to the waitlist', () => 'In rank order, week 1 only'),
      A('auto.waitlistPassOn', 'Offer moves down the list', (v) => `No reply in ${plural(v('waitlist.replyHours'), 'hour')}: the next person`),
      A('auto.waitlistClose', 'Waitlist closes', () => 'At the end of week 1'),
      A('auto.slack', 'Slack invite and group channel', () => 'When groups are published'),
      A('auto.facilitatorDetails', 'Facilitator invite and details link', () => 'When a facilitator is accepted or added'),
      A('auto.facilitatorTraining', 'Facilitator training and mock session', () => 'Never compulsory'),
    ],
  },
  {
    title: 'Groups and the calendar',
    rows: [
      A('auto.suggestGroups', 'Heat map and suggested groups', () => 'As free hours come in'),
      A('auto.publishGroups', 'Publish groups and calendar invites', () => 'After the confirm deadline'),
      A('auto.notPlacedChoice', 'Choice email for anyone not placed', (v) => `${plural(v('notPlaced.pickDays'), 'day')} to pick, own track only`),
      A('auto.assignPick', 'Assign the pick', () => 'When the person picks a group'),
      A('auto.calendarSync', 'Calendar sync', () => 'Changes made here update Google Calendar'),
      A('auto.skipAdd', 'Skip or add a session', () => 'Calendar follow-up after a change'),
    ],
  },
  {
    title: 'Every session',
    rows: [
      A('auto.weeklyEmail', 'Weekly session email', () => 'Before each session, in each person\'s zone'),
      A('auto.sessionReminder', 'Session reminder', (v) => (v('session.reminderMinutes') === 'off' ? 'Turned off in Windows' : `${plural(v('session.reminderMinutes'), 'minute')} before`)),
      A('auto.liveNow', 'Live now status', () => 'While the call runs'),
      A('auto.feedbackOpen', 'Feedback form opens', (v) => `At the start, open ${plural(v('feedback.windowHours'), 'hour')}`),
      A('auto.feedbackReminder', 'Feedback reminder', (v) => (v('feedback.reminderHours') === 'off' ? 'Turned off in Rules' : `${plural(v('feedback.reminderHours'), 'hour')} after the end`)),
      A('auto.checkinAsk', 'Ask the facilitator to check in', () => 'When the call ends'),
      A('auto.checkinReminder', 'Check-in reminder', (v) => `${plural(v('checkin.reminderHours'), 'hour')} after the end`),
      A('auto.noCheckinFlag', 'No check-in flag to the team', () => 'When the form closes'),
      A('auto.newDateAfterNotHeld', 'New date after Not held', (v) => `Due within ${plural(v('notHeld.newDateDays'), 'day')}, then the team`),
      A('auto.attendanceMark', 'Attendance mark', () => 'From the feedback form only'),
      A('auto.push', 'App notifications', () => 'A copy of each email on the phone'),
    ],
  },
  {
    title: 'Substitutes, attendance and switching',
    rows: [
      A('auto.substituteRequest', 'Substitute request', () => 'Co-facilitator first, then the pool'),
      A('auto.substituteAdded', 'Substitute added', () => 'When someone accepts'),
      A('auto.noSubstituteFlag', 'No substitute flag', (v) => `${plural(v('sub.flagHours'), 'hour')} before the session`),
      A('auto.missedEmail', 'Missed session email', () => 'Once the miss is final'),
      A('auto.removeOutOfReach', 'Remove when the certificate is out of reach', (v) => `Kind email; Not now asks again in ${plural(v('removal.notNowDays'), 'day')}`),
      A('auto.switchOneWeek', 'Join another group for one week', (v) => `Same track, up to ${plural(v('visitorCap'), 'visitor')} a session`),
      A('auto.switchWithSpace', 'Change group for good, with space', () => 'By itself when the new group has space'),
      A('auto.switchNeedsLook', 'Change to a full group or another track', () => 'Never a flat no; the team looks'),
      A('auto.moveNextCohort', 'Move to the next cohort', () => 'With a reason'),
    ],
  },
  {
    title: 'Feedback and closing',
    rows: [
      A('auto.digest', 'Feedback summary to facilitators', (v) => `${v('digest.cadence') === 'weekly' ? 'Weekly' : 'As set in Windows'}, at least ${plural(v('digest.minAnswers'), 'answer')}`),
      A('auto.mondayTeamEmail', 'Monday email to the team', () => 'Every Monday morning'),
      A('auto.eligibility', 'Eligibility check', () => 'After each group\'s last session'),
      A('auto.reflection', 'Course reflection', (v) => `Only eligible people, open ${plural(v('reflection.openDays'), 'day')}`),
      A('auto.reflectionReopen', 'Course reflection reopened', (v) => `On day ${v('reflection.reopenDay')}, open ${plural(v('reflection.reopenDays'), 'more day')}`),
      A('auto.certificate', 'Certificate', () => 'Once the reflection is sent'),
      A('auto.didNotComplete', 'Email to those who did not complete', () => 'With their count and the next cohort'),
      A('auto.facilitatorRatings', 'Facilitators rate participants', () => 'At the end'),
      A('auto.facilitatorCertificates', 'Facilitator certificates', () => 'At the end'),
    ],
  },
  {
    title: 'After the course',
    rows: [
      A('auto.inviteToFacilitate', 'Invite to facilitate', () => 'People their facilitators flagged'),
      A('auto.publishTestimonial', 'Publish a testimonial', () => 'Only with the person\'s consent'),
      A('auto.alumniChannel', 'Alumni channel', () => 'When the cohort closes'),
    ],
  },
]);

// ---------- values ----------

export const specOf = (key) => {
  const s = SPECS[key];
  if (!s) throw new RangeError(`unknown setting: ${String(key)}`);
  return s;
};
export const isMode = (key) => specOf(key).allowed.kind === 'mode';
export const allowedModes = (key) => MODES.filter((m) => specOf(key).allowed.values.includes(m));
export { isLocked, MODES };

// A value the screen may store for a key: what settings.js allows, plus the record limits it does not know about
// (a group never holds more than GROUP.capacity.max, visitors at most GROUP.visitorCap.max, R1)
export function valueOk(key, value) {
  if (!isAllowed(key, value)) return false;
  if ((key === 'groupMin' || key === 'groupTarget' || key === 'groupMax') && value > GROUP.capacity.max) return false;
  if (key === 'visitorCap' && value > GROUP.visitorCap.max) return false;
  return true;
}

// The cascade, as the server reads it
export const effective = (cohort, trackId, key) => resolveSetting(cohort, trackId ?? null, key);
export const valueOf = (cohort, trackId, key) => effective(cohort, trackId, key).value;

// What a track would read without its own override (the cohort level, then the default)
export const inherited = (cohort, key) => resolveSetting(cohort, null, key);

// Can this key be changed on this screen at that level? null = cohort level (all tracks)
export function editableAt(key, trackId) {
  const where = storageOf(key);
  if (where.scope === 'org') return false;
  if (trackId == null) {
    if (!where.cohort) return false;
    // the maps under settings hold scalars only (shared/schemas/cohort.js settingValue)
    const k = specOf(key).allowed.kind;
    return !['dayAt', 'intList', 'list'].includes(k) || where.cohort !== 'settings.windows';
  }
  return where.track;
}

const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

function pruneSettings(next) {
  const s = next.settings;
  if (!s) return;
  for (const m of ['windows', 'automations']) if (s[m] && !Object.keys(s[m]).length) delete s[m];
  if (!Object.keys(s).length) delete next.settings;
}

// Set (or clear, with value undefined) a key at the cohort level (trackId null) or as a track override. Returns a
// new record; the input is never changed. A track override equal to what the track would inherit is removed, and a
// cohort map value equal to the default is removed, so the record holds only real changes.
export function setValue(cohort, trackId, key, value) {
  if (!editableAt(key, trackId)) throw new RangeError(`not editable here: ${key}`);
  if (value !== undefined && !valueOk(key, value)) throw new RangeError(`not allowed for ${key}: ${JSON.stringify(value)}`);
  const next = clone(cohort) || {};
  if (trackId != null) {
    const t = (next.tracks || []).find((x) => x.id === trackId);
    if (!t) throw new RangeError(`no track ${trackId}`);
    const o = { ...(t.overrides || {}) };
    delete o[key];
    if (value !== undefined && JSON.stringify(inherited(next, key).value) !== JSON.stringify(value)) o[key] = value;
    if (Object.keys(o).length > COHORT_V2.track.maxOverrides) throw new RangeError('too many changes for one track');
    if (Object.keys(o).length) t.overrides = o;
    else delete t.overrides;
    return next;
  }
  const where = storageOf(key).cohort;
  if (where === 'settings.windows' || where === 'settings.automations') {
    const map = where.split('.')[1];
    next.settings = next.settings || {};
    const m = { ...(next.settings[map] || {}) };
    delete m[key];
    if (value !== undefined && JSON.stringify(DEFAULTS[key]) !== JSON.stringify(value)) m[key] = value;
    if (Object.keys(m).length > COHORT_V2.maxSettings) throw new RangeError('too many settings');
    next.settings[map] = m;
    pruneSettings(next);
    return next;
  }
  if (value === undefined) delete next[where];
  else next[where] = value;
  return next;
}

// ---------- tracks ----------

const TRACK_ID = new RegExp(V2_PATTERNS.TRACK_ID);

// A track id from its name: lower case words and hyphens, unique in the cohort, never changed once saved
export function trackIdFor(name, taken = []) {
  let base =
    String(name || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .replace(/^[^a-z]+/, '')
      .slice(0, 34) || 'track';
  base = base.replace(/-+$/g, '') || 'track';
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  if (!TRACK_ID.test(id)) throw new RangeError(`bad track id: ${id}`);
  return id;
}

// The two default tracks (B2): Technical AI Safety and AI Governance, Governance in groups of 6 with a 7th seat
export function defaultTracks() {
  return [
    { id: 'technical', name: 'Technical AI Safety', description: 'How AI systems fail and how researchers try to make them safe.', active: true },
    {
      id: 'governance',
      name: 'AI Governance',
      description: 'How governments, labs and standards bodies can steer AI. No coding needed.',
      active: true,
      overrides: { ...GOVERNANCE_OVERRIDES },
    },
  ];
}

export function addTrack(cohort, name) {
  const tracks = cohort.tracks || [];
  if (tracks.length >= COHORT_V2.maxTracks) throw new RangeError(`at most ${COHORT_V2.maxTracks} tracks`);
  const n = String(name || '').trim();
  if (!n || n.length > COHORT_V2.track.name.max) throw new RangeError('a track needs a name');
  const id = trackIdFor(n, tracks.map((t) => t.id));
  const next = clone(cohort);
  next.tracks = [...tracks.map(clone), { id, name: n, active: false }];
  return { cohort: next, id };
}

export function updateTrack(cohort, id, patch) {
  const next = clone(cohort);
  const t = (next.tracks || []).find((x) => x.id === id);
  if (!t) throw new RangeError(`no track ${id}`);
  if ('name' in patch) {
    const n = String(patch.name ?? '').trim();
    if (!n || n.length > COHORT_V2.track.name.max) throw new RangeError('a track needs a name');
    t.name = n;
  }
  if ('description' in patch) {
    const d = String(patch.description ?? '').trim();
    if (d.length > COHORT_V2.track.description.max) throw new RangeError('description too long');
    if (d) t.description = d;
    else delete t.description;
  }
  if ('active' in patch) t.active = patch.active === true;
  return next;
}

export function moveTrack(cohort, id, step) {
  const next = clone(cohort);
  const i = (next.tracks || []).findIndex((x) => x.id === id);
  const j = i + step;
  if (i < 0 || j < 0 || j >= next.tracks.length) return next;
  [next.tracks[i], next.tracks[j]] = [next.tracks[j], next.tracks[i]];
  return next;
}

// Remove a track: only while the cohort is Planning and nobody is in it; otherwise turn it off
export function canRemoveTrack(cohort, id, people = 0) {
  return REMOVABLE.includes(cohort.status) && people === 0 && (cohort.tracks || []).some((t) => t.id === id) && cohort.tracks.length > 1;
}
export function removeTrack(cohort, id, people = 0) {
  if (!canRemoveTrack(cohort, id, people)) throw new RangeError('this track can only be turned off');
  const next = clone(cohort);
  next.tracks = next.tracks.filter((t) => t.id !== id);
  return next;
}

// The overrides of a track that really differ from what it would inherit, with both values
export function trackChanges(cohort, id) {
  const t = (cohort.tracks || []).find((x) => x.id === id);
  if (!t?.overrides) return [];
  return Object.keys(t.overrides)
    .filter((k) => Object.hasOwn(SPECS, k) && valueOk(k, t.overrides[k]))
    .filter((k) => JSON.stringify(t.overrides[k]) !== JSON.stringify(inherited(cohort, k).value))
    .map((k) => ({ key: k, value: t.overrides[k], inherited: inherited(cohort, k).value }));
}

// "5 of 6 plus Course reflection"
export function certificateText(cohort, trackId) {
  const n = valueOf(cohort, trackId, 'sessionCount');
  const need = Math.max(0, n - valueOf(cohort, trackId, 'maxMissed'));
  const extra = [valueOf(cohort, trackId, 'reflectionRequired') && 'Course reflection', valueOf(cohort, trackId, 'projectRequired') && 'a project'].filter(Boolean);
  return `${need} of ${n}${extra.length ? ` plus ${extra.join(' and ')}` : ''}`;
}

// ---------- checks (LOGIC 5.7 and the record limits) ----------

// The feedback reminder choices for one track, each with ok = false when it lands at or after the close (G-T3)
export function reminderChoices(cohort, trackId) {
  const L = valueOf(cohort, trackId, 'sessionLengthMin');
  const W = valueOf(cohort, trackId, 'feedback.windowHours');
  const spec = specOf('feedback.reminderHours').allowed;
  return [...spec.values.map((h) => ({ value: h, ok: L + h * 60 < W * 60 })), { value: 'off', ok: true }];
}

const trackIds = (cohort) => (cohort.tracks || []).map((t) => t.id);

// Every problem that blocks a save: [{ trackId (null = all tracks), key, message }]. Checked for the cohort level and
// for each track, since a track reads the cohort value unless it has its own.
export function problems(cohort) {
  const out = [];
  const add = (trackId, key, message) => out.push({ trackId, key, message });
  const name = String(cohort.name ?? '').trim();
  if (!name) add(null, 'name', 'The cohort needs a name.');
  const tracks = cohort.tracks || [];
  if (!tracks.length) add(null, 'tracks', 'A cohort needs at least one track.');
  if (tracks.length > COHORT_V2.maxTracks) add(null, 'tracks', `At most ${COHORT_V2.maxTracks} tracks.`);
  if (tracks.length && !tracks.some((t) => t.active !== false)) add(null, 'tracks', 'Turn on at least one track, or nobody can apply.');
  const ids = new Set();
  for (const t of tracks) {
    if (!TRACK_ID.test(t.id || '')) add(t.id, 'id', 'Use lower case words joined by hyphens, like ai-governance.');
    if (ids.has(t.id)) add(t.id, 'id', 'Two tracks share an id.');
    ids.add(t.id);
    if (!String(t.name ?? '').trim()) add(t.id, 'name', 'A track needs a name.');
    if (t.overrides && Object.keys(t.overrides).length > COHORT_V2.track.maxOverrides) add(t.id, 'overrides', 'Too many changes for one track.');
  }
  for (const tid of [null, ...trackIds(cohort)]) {
    const v = (k) => valueOf(cohort, tid, k);
    const L = v('sessionLengthMin');
    const W = v('feedback.windowHours');
    if (W * 60 < L + 60) add(tid, 'feedback.windowHours', `The form must stay open at least 1 hour after the session ends (${lengthText(L)} plus 1).`);
    const r = v('feedback.reminderHours');
    if (r !== 'off' && L + r * 60 >= W * 60) add(tid, 'feedback.reminderHours', 'The reminder would come after the form closes.');
    if (v('maxMissed') >= v('sessionCount')) add(tid, 'maxMissed', 'Sessions a person may miss must be fewer than the sessions in the course.');
    if (tid != null) {
      if (!(v('groupMin') <= v('groupTarget') && v('groupTarget') <= v('groupMax'))) add(tid, 'groupTarget', 'Smallest must be at most the aim, and the aim at most the largest.');
      if (v('groupMax') > GROUP.capacity.max) add(tid, 'groupMax', `A group holds at most ${GROUP.capacity.max}.`);
    }
    if (v('reflection.reopenDay') <= v('reflection.openDays')) add(tid, 'reflection.reopenDay', 'The extra email comes after the reflection closes.');
  }
  return out;
}

// ---------- create and duplicate (E1) ----------

// The cohort number after the highest one, and an id that is free (cohort-3, cohort-3-2 ...)
export function nextNumber(cohorts) {
  return cohorts.reduce((m, c) => Math.max(m, Number.isInteger(c.number) ? c.number : Number(/(\d+)\s*$/.exec(c.name || '')?.[1] || 0)), 0) + 1;
}
const COHORT_ID = new RegExp(V2_PATTERNS.ID);
export function cohortIdFor(name, taken) {
  const base =
    String(name || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'cohort';
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  if (!COHORT_ID.test(id)) throw new RangeError(`bad cohort id: ${id}`);
  return id;
}

// What a duplicate takes and what it leaves (E1), for the screen and the check
export const COPY_LIST = Object.freeze({
  copied: ['Tracks and their changes', 'Sessions and session length', 'Rules and windows', 'Automations and their modes', 'Course format', 'Apply form and questions'],
  cleared: ['Dates: set new ones, reminders follow them'],
  notCopied: ['People, groups, answers, docs people wrote, certificates'],
});

// the settings that hold a fixed date (anchors with an instant): never copied
const isDateValue = (key, value) => specOf(key).allowed.kind === 'anchor' && typeof value === 'string';

// The record of a new cohort. From scratch it gets the two default tracks and the defaults; a duplicate copies how
// the source runs (E1) and clears its dates. Status Planning, engine v2. Dates are optional here: open and close
// dates in the home zone become openAt (09:00) and closeAt (23:59), as LOGIC 5.3 says.
export function newCohort({ name, number, format, source = null, openDate = '', closeDate = '', homeZone = null, actorUid = null }) {
  const n = String(name || '').trim();
  if (!n) throw new RangeError('The cohort needs a name.');
  const fmt = format ?? (FORMATS.some(([f]) => f === source?.format) ? source.format : 'weekly');
  if (!FORMATS.some(([f]) => f === fmt)) throw new RangeError('unknown format');
  const doc = { name: n, status: 'Planning', system: 'v2', format: fmt };
  if (Number.isInteger(number)) doc.number = number;
  if (source) {
    doc.duplicatedFrom = source.id;
    for (const k of ['sessionCount', 'sessionLengthMin']) if (source[k] !== undefined) doc[k] = source[k];
    doc.tracks = clone(source.tracks || defaultTracks());
    const s = clone(source.settings) || {};
    if (s.windows) for (const [k, v] of Object.entries(s.windows)) if (!Object.hasOwn(SPECS, k) || isDateValue(k, v)) delete s.windows[k];
    for (const t of doc.tracks) if (t.overrides) for (const [k, v] of Object.entries(t.overrides)) if (Object.hasOwn(SPECS, k) && isDateValue(k, v)) delete t.overrides[k];
    doc.settings = s;
    pruneSettings(doc);
    if (source.form) doc.form = clone(source.form);
  } else {
    doc.sessionCount = DEFAULTS.sessionCount;
    doc.sessionLengthMin = DEFAULTS.sessionLengthMin;
    doc.tracks = defaultTracks();
  }
  const withDates = setDates(doc, { openDate, closeDate, homeZone });
  if (actorUid) withDates.createdBy = actorUid;
  return withDates;
}

// Set the open and close dates (YYYY-MM-DD in the home zone). An empty date clears it.
export function setDates(cohort, { openDate, closeDate, homeZone }) {
  let next = clone(cohort);
  const DATE = /^\d{4}-\d\d-\d\d$/;
  for (const [key, date, at] of [
    ['cohort.openAt', openDate, '09:00'],
    ['cohort.closeAt', closeDate, '23:59'],
  ]) {
    if (date === undefined) continue;
    if (!date) {
      next = setValue(next, null, key, undefined);
      continue;
    }
    if (!DATE.test(date)) throw new RangeError('A date is written YYYY-MM-DD.');
    if (!homeZone) throw new RangeError('Set the home zone first.');
    next = setValue(next, null, key, new Date(atLocalTime(date, at, homeZone)).toISOString());
  }
  const o = valueOf(next, null, 'cohort.openAt');
  const c = valueOf(next, null, 'cohort.closeAt');
  if (o && c && toInstant(c) <= toInstant(o)) throw new RangeError('Applications must close after they open.');
  return next;
}

// The date (YYYY-MM-DD) of a fixed anchor in the home zone, for a date field; '' when not set
export function dateOf(cohort, key, homeZone) {
  const v = valueOf(cohort, null, key);
  return typeof v === 'string' && homeZone ? localDate(v, homeZone) : '';
}

const ANCHOR_LABEL = Object.freeze({
  'cohort.openAt': 'Applications open',
  'cohort.closeAt': 'Applications close',
  'cohort.decisionAt': 'Decisions go out',
  'cohort.confirmDeadlineAt': 'Confirm deadline',
  'facilitator.confirmDeadlineAt': 'Facilitators\' free hours due',
  'waitlist.firstOfferAt': 'First waitlist offers',
  'cohort.publishAt': 'Groups published',
  'cohort.firstWeekStart': 'Week 1 starts',
  'waitlist.lastOfferAt': 'Last waitlist offer',
});

// Every anchor of LOGIC 5.3 resolved to an instant (or null while its base is not set), in time order
export function timeline(cohort, homeZone) {
  const memo = new Map();
  const resolve = (key, depth = 0) => {
    if (memo.has(key)) return memo.get(key);
    if (depth > 10) return null;
    const v = valueOf(cohort, null, key);
    let at = null;
    if (typeof v === 'string') at = toInstant(v);
    else if (v && typeof v === 'object' && homeZone) {
      const base = resolve(v.from, depth + 1);
      if (base != null) {
        at = addDaysInZone(base, v.days, homeZone);
        if (v.weekday) {
          const want = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].indexOf(v.weekday);
          const have = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].indexOf(zonedParts(at, homeZone).weekday);
          at = addDaysInZone(at, (want - have + 7) % 7, homeZone);
        }
        if (v.at) at = atLocalTime(localDate(at, homeZone), v.at, homeZone);
      }
    }
    memo.set(key, at);
    return at;
  };
  return Object.keys(ANCHOR_LABEL)
    .map((key) => ({ key, label: ANCHOR_LABEL[key], at: resolve(key), fixed: typeof valueOf(cohort, null, key) === 'string' }))
    .sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
}

export const shownAt = (at, homeZone) => (at == null || !homeZone ? 'Not set yet' : formatDateTime(at, homeZone));

// ---------- saving ----------

const CONFIG_FIELDS = ['name', 'format', 'tracks', 'sessionCount', 'sessionLengthMin', 'settings'];

// The fields to write, from the saved record and the edited one (only what changed). Settings and tracks are written
// whole, so a removed key really goes.
export function patchFor(before, after) {
  const patch = {};
  for (const f of CONFIG_FIELDS) if (JSON.stringify(before?.[f]) !== JSON.stringify(after?.[f])) patch[f] = after?.[f] === undefined ? null : clone(after[f]);
  return patch;
}

// Each changed setting as { trackId, key, before, after }: for the save bar, the audit reason and G-R1
export function changes(before, after) {
  const out = [];
  const keys = Object.keys(SPECS).filter((k) => SPECS[k].scope !== 'org');
  for (const tid of [null, ...new Set([...trackIds(before || {}), ...trackIds(after || {})])]) {
    for (const k of keys) {
      const level = (c) => {
        const r = effective(c || {}, tid, k);
        return tid == null ? (r.source === 'cohort' ? r.value : undefined) : r.source === 'track' ? r.value : undefined;
      };
      const a = level(before);
      const b = level(after);
      if (JSON.stringify(a) !== JSON.stringify(b)) out.push({ trackId: tid, key: k, before: a, after: b });
    }
  }
  for (const f of ['name', 'format']) if ((before?.[f] ?? null) !== (after?.[f] ?? null)) out.push({ trackId: null, key: f, before: before?.[f], after: after?.[f] });
  const tb = new Map((before?.tracks || []).map((t) => [t.id, t]));
  const ta = new Map((after?.tracks || []).map((t) => [t.id, t]));
  for (const [id, t] of ta) {
    const o = tb.get(id);
    if (!o) out.push({ trackId: id, key: 'track', before: null, after: t.name });
    else for (const f of ['name', 'description', 'active']) if ((o[f] ?? null) !== (t[f] ?? null)) out.push({ trackId: id, key: `track.${f}`, before: o[f], after: t[f] });
  }
  for (const [id, t] of tb) if (!ta.has(id)) out.push({ trackId: id, key: 'track', before: t.name, after: null });
  if (JSON.stringify((before?.tracks || []).map((t) => t.id)) !== JSON.stringify((after?.tracks || []).map((t) => t.id)) && [...ta.keys()].every((id) => tb.has(id)) && ta.size === tb.size) {
    out.push({ trackId: null, key: 'track.order', before: [...tb.keys()], after: [...ta.keys()] });
  }
  return out;
}

// True when a save of these changes needs the G-R1 preview (the cohort runs and a guarded rule changes)
export const needsRunningGuard = (cohort, list) => RUNNING.includes(cohort?.status) && list.some((c) => GUARDED_KEYS.includes(c.key));

// ---------- who may do what (LOGIC 4.3) ----------
// actor = { uid, admin: true | false, powers: [powers in this cohort], allPowers: [powers granted for all cohorts] }
export function abilities(actor, cohort) {
  const admin = actor?.admin === true;
  const has = (p) => admin || (actor?.powers || []).includes(p);
  const closed = CLOSED.includes(cohort?.status);
  return Object.freeze({
    create: admin || (actor?.allPowers || []).includes('settings'),
    settings: !closed && has('settings'),
    automations: !closed && has('automations'),
    // a track can be added or have its numbers changed with settings (LOGIC 4.1 "creating a track")
    tracks: !closed && has('settings'),
    format: !closed && has('settings') && !FORMAT_FIXED.includes(cohort?.status),
    // the record's rules let admins write cohorts directly; operators go through the server callable
    direct: admin,
  });
}

// "3 changes" for a save bar
export const changeCount = (n) => plural(n, 'change');

// A short line for the audit reason: what changed, in plain words
export function describe(list, cohort) {
  const trackName = (id) => (cohort?.tracks || []).find((t) => t.id === id)?.name || id;
  return list
    .slice(0, 20)
    .map((c) => `${c.trackId ? `${trackName(c.trackId)}: ` : ''}${labelOf(c.key)}`)
    .join('; ');
}

const LABELS = (() => {
  const m = { name: 'Cohort name', format: 'Format', track: 'Track added or removed', 'track.name': 'Track name', 'track.description': 'Track description', 'track.active': 'Track on or off', 'track.order': 'Track order' };
  for (const g of [...RULES, ...WINDOWS]) for (const f of g.fields) m[f.key] = f.label;
  for (const f of GROUP_FIELDS) m[f.key] = f.label;
  for (const g of AUTOMATIONS) for (const r of g.rows) m[r.key] = r.name;
  m['cohort.openAt'] = 'Applications open';
  m['cohort.closeAt'] = 'Applications close';
  return m;
})();
export const labelOf = (key) => LABELS[key] || key;

// How a value reads on screen: "2 hours", "Ask me first", "Off", "On"
export function show(key, value) {
  if (value === undefined || value === null) return 'Not set';
  if (isMode(key)) return MODE_LABEL[value] || String(value);
  if (value === 'off') return 'Off';
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (key === 'sessionLengthMin') return lengthText(value);
  if (key === 'digest.cadence') return { weekly: 'Weekly', eachSession: 'After each session', end: 'At the end only', off: 'Off' }[value] || value;
  if (key === 'digest.day') return { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' }[value] || value;
  if (key === 'feedback.windowHours') return plural(value, 'hour');
  return String(value);
}
