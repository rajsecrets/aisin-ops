// The cohort system v2 (release 2.11, stage 1): the stored documents, made from cohort-limits.js.
//
//   cohortConfig    the v2 fields on cohorts/{id} (all optional; a cohort without 'system' is v1), as cohortConfigOk
//   cohortSystem()  the engine a cohort document runs on ('v1' when the field is absent)
//   memberDoc       members/{cohortId}_{uid}; memberId() builds the id; memberSelfUpdate is what the member writes
//   groupDoc        groups/{id}
//   sessionDoc      sessions/{id}; checkInDoc is the part a facilitator (or the team) writes
//   requestDoc      requests/{id}, its status checked against its kind
//   eventDoc        events/{id}, the append-only audit entry (server only)
//   operatorDoc     staff/{uid} with role 'operator' and its powers (server only)
//
// G10 (stage 2 asks from the build agents), all server only:
//   waitlistListDoc, waitlistEntryDoc   waitlists/{cohortId}_{trackId} and its entries/{applicationId} (T15 and T11)
//   windowDoc       windows/{sessionId}, the feedback window (T24, T23)
//   markDoc         marks/{cohortId}_{uid}_{k}; correctionDoc corrections/{id} (T24)
//   checkinLogDoc   checkins/{sessionId}, every check-in of one instance (T25)
//   digestDoc       digests/{groupId}_{weekKey} (T28)
//   approvalDoc     approvals/{kind}_{subject}, a Needs you item (T04, T08, T15, T24)
//   pushDeviceDoc   pushDevices/{deviceId} (T29)
//
// The rules check sizes, enums and who may write; these schemas also check what the rules cannot afford (every list
// item, every map value). The server runs them before every write. Message codes come from messages.js.

import { z } from 'zod';
import {
  APPROVAL,
  CHECKIN,
  COHORT_V2,
  CORRECTION,
  DIGEST,
  EVENT,
  G10_PATTERNS as G,
  GROUP,
  MARK,
  MEMBER,
  OPERATOR,
  V2_PATTERNS as P,
  PUSH_DEVICE,
  REQUEST,
  SESSION,
  WAITLIST,
  WINDOW,
} from './cohort-limits.js';
import { CODES as C } from './messages.js';
import { isPlainMap, oneOf, optStr, re, reqStr, stamp, strict, typeError } from './primitives.js';

const int = (min, max) => z.number({ error: typeError }).int(C.TYPE).min(min, C.TOO_SHORT).max(max, C.TOO_LONG);
const pattern = (p, max = 200) => z.string({ error: typeError }).max(max, C.TOO_LONG).regex(re(p), C.PATTERN);
const id = () => pattern(P.ID, 100);
const uid = () => pattern(P.UID, 128);
const email = () =>
  z
    .string({ error: typeError })
    .max(COHORT_V2.email.max, C.TOO_LONG)
    .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, C.PATTERN);
const isoZ = () =>
  z
    .string({ error: typeError })
    .max(40, C.TOO_LONG)
    .refine((v) => /Z$/.test(v) && Number.isFinite(Date.parse(v)), C.PATTERN);
const bool = () => z.boolean({ error: typeError });
const openMap = () => z.custom((v) => v === null || isPlainMap(v), { error: C.TYPE });
const uniqueList = (item, max) =>
  z
    .array(item, { error: typeError })
    .max(max, C.TOO_MANY)
    .refine((a) => new Set(a).size === a.length, C.PATTERN);
const anyMap = (maxKeys) => z.custom(isPlainMap, { error: C.TYPE }).refine((m) => Object.keys(m).length <= maxKeys, C.TOO_MANY);
// a real IANA zone: the pattern, then Intl must know it
const tz = () =>
  pattern(P.TZ, MEMBER.tz.max).refine((v) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: v });
      return true;
    } catch {
      return false;
    }
  }, C.PATTERN);

// ---------- cohorts/{id} ----------

export const trackDoc = strict({
  id: pattern(P.TRACK_ID, 40),
  name: reqStr(COHORT_V2.track.name.max),
  description: optStr(COHORT_V2.track.description.max),
  active: z.boolean({ error: typeError }).optional(),
  // track overrides of cohort settings and sizes (sessionCount, groupMax ...), by key; values checked where used
  overrides: anyMap(COHORT_V2.track.maxOverrides).optional(),
  // seats in this track; absent means "no limit set" (firestore.rules v2TrackOk)
  seats: z
    .number({ error: typeError })
    .int(C.TYPE)
    .min(COHORT_V2.track.seats.min, C.TOO_SHORT)
    .max(COHORT_V2.track.seats.max, C.TOO_LONG)
    .optional(),
});

const settingKey = z.string({ error: typeError }).regex(re(P.SETTING_KEY), C.PATTERN);
const scalar = z.union([z.number(), z.string().max(200, C.TOO_LONG), z.boolean(), z.null()], { error: C.TYPE });
// a windows value: a scalar, a day and time or an anchor gap ({ day?, days?, at?, from? }, shared/settings.js dayAt and
// anchor), or a short list (onboard.nudgeDays); getSetting still checks each key's own allowed values
const settingObject = strict({
  day: z.string({ error: typeError }).max(3, C.TOO_LONG).optional(),
  days: z.number({ error: typeError }).optional(),
  at: z.string({ error: typeError }).max(5, C.TOO_LONG).optional(),
  from: z.string({ error: typeError }).max(80, C.TOO_LONG).optional(),
});
const settingList = z
  .array(z.union([z.number(), z.string().max(80, C.TOO_LONG)], { error: C.TYPE }), { error: typeError })
  .max(COHORT_V2.maxSettingList, C.TOO_MANY);
const settingValue = z.union([scalar, settingObject, settingList], { error: C.TYPE });
const mode = oneOf(COHORT_V2.modes);

export const settingsDoc = strict({
  windows: z
    .record(settingKey, settingValue, { error: typeError })
    .refine((m) => Object.keys(m).length <= COHORT_V2.maxSettings, C.TOO_MANY)
    .optional(),
  automations: z
    .record(settingKey, mode, { error: typeError })
    .refine((m) => Object.keys(m).length <= COHORT_V2.maxSettings, C.TOO_MANY)
    .refine((m) => COHORT_V2.lockedAutomations.every((k) => m[k] === undefined), C.FIXED)
    .optional(),
});

// the v2 fields only; a cohort document holds other fields too (name, status, form ...), so this is not strict
export const cohortConfig = z
  .object({
    system: oneOf(COHORT_V2.systems).optional(),
    tracks: z
      .array(trackDoc, { error: typeError })
      .max(COHORT_V2.maxTracks, C.TOO_MANY)
      .refine((t) => new Set(t.map((x) => x.id)).size === t.length, C.PATTERN)
      .optional(),
    sessionLengthMin: int(COHORT_V2.sessionLengthMin.min, COHORT_V2.sessionLengthMin.max)
      .refine((n) => n % COHORT_V2.sessionLengthMin.step === 0, C.PATTERN)
      .optional(),
    sessionCount: int(COHORT_V2.sessionCount.min, COHORT_V2.sessionCount.max).optional(),
    settings: settingsDoc.optional(),
    // T04: absent = on (everything starts in test mode); { all?, 'auto.x'?: boolean } per automation
    testMode: z
      .union(
        [
          z.boolean(),
          z
            .record(z.union([z.literal('all'), pattern(G.AUTO_KEY, 80)]), z.boolean({ error: typeError }))
            .refine((m) => Object.keys(m).length <= COHORT_V2.maxDryRun, C.TOO_MANY),
        ],
        { error: C.TYPE },
      )
      .optional(),
    testRecipients: uniqueList(email(), COHORT_V2.maxTestRecipients).optional(),
    dryRun: z
      .record(pattern(G.AUTO_KEY, 80), z.boolean({ error: typeError }), { error: typeError })
      .refine((m) => Object.keys(m).length <= COHORT_V2.maxDryRun, C.TOO_MANY)
      .optional(),
    // T09 record fields (LOGIC 1.1 object 6)
    format: oneOf(COHORT_V2.formats).optional(),
    number: int(COHORT_V2.number.min, COHORT_V2.number.max).optional(),
    duplicatedFrom: id().optional(),
    createdBy: uid().optional(),
    // T15: the cohort zone wins over the org home zone; T08: the resolved first week (a time, ISO with Z, or epoch ms)
    homeZone: tz().optional(),
    firstWeekStart: z
      .union([stamp(), isoZ(), z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)], { error: C.TYPE })
      .nullable()
      .optional(),
    // the cohort level of the track numbers (groupMax, maxMissed ...); a track override still wins
    trackDefaults: z
      .partialRecord(
        oneOf(COHORT_V2.trackDefaultKeys),
        z.union([z.number().int(C.TYPE).min(0, C.TOO_SHORT).max(30, C.TOO_LONG), z.boolean()], { error: C.TYPE }),
        { error: typeError },
      )
      .optional(),
  })
  .passthrough();

export const cohortSystem = (cohort) => (cohort && COHORT_V2.systems.includes(cohort.system) ? cohort.system : COHORT_V2.defaultSystem);

// ---------- members/{cohortId}_{uid} ----------

export const memberId = (cohortId, u) => `${cohortId}_${u}`;
const slot = pattern(P.SLOT, 9);
export const availabilityDoc = uniqueList(slot, MEMBER.maxSlots);
export const readingsDoneDoc = z
  .record(z.string().regex(re(P.READING_TICK), C.PATTERN), z.literal(true, { error: typeError }), { error: typeError })
  .refine((m) => Object.keys(m).length <= MEMBER.readingsDone.max, C.TOO_MANY);

export const memberDoc = strict({
  cohortId: id(),
  uid: uid(),
  role: oneOf(MEMBER.roles),
  trackId: pattern(P.TRACK_ID, 40).optional(),
  status: z.string({ error: typeError }),
  groupId: id().nullable().optional(),
  // T26: when the open membership started (a switch moves it) and the session numbers Not held for them (R2)
  groupJoinedAt: stamp().nullable().optional(),
  notHeldForThem: uniqueList(int(SESSION.number.min, SESSION.number.max), MEMBER.maxNotHeldForThem).optional(),
  // G7: facilitator limits read by shared/logic/grouping.js
  maxGroups: int(MEMBER.maxGroups.min, MEMBER.maxGroups.max).optional(),
  unavailableDates: uniqueList(pattern('^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$', 10), MEMBER.maxUnavailableDates).optional(),
  // step key -> when it was done (null while not done)
  onboarding: z
    .record(z.string().regex(re(P.STEP_KEY), C.PATTERN), stamp().nullable(), { error: typeError })
    .refine((m) => Object.keys(m).length <= MEMBER.maxOnboardingSteps, C.TOO_MANY)
    .optional(),
  tz: tz().optional(),
  availability: availabilityDoc.optional(),
  // Today's ticks (member Today A): tick id -> true, written by the member only
  readingsDone: readingsDoneDoc.optional(),
  createdAt: stamp(),
  updatedAt: stamp(),
}).superRefine((d, ctx) => {
  const ok = d.role === 'facilitator' ? MEMBER.facilitatorStatuses : MEMBER.participantStatuses;
  if (!ok.includes(d.status)) ctx.addIssue({ code: 'custom', message: C.ENUM, path: ['status'] });
});

// what the member writes on their own record (rules: changed().hasOnly(MEMBER.selfWritable))
export const memberSelfUpdate = strict({ availability: availabilityDoc.optional(), tz: tz().optional(), readingsDone: readingsDoneDoc.optional(), updatedAt: stamp() });

// ---------- groups/{id} ----------

export const groupDoc = strict({
  cohortId: id(),
  trackId: pattern(P.TRACK_ID, 40),
  name: reqStr(GROUP.name.max),
  status: oneOf(GROUP.statuses),
  facilitatorUids: uniqueList(uid(), GROUP.maxFacilitators),
  memberUids: uniqueList(uid(), GROUP.maxMembers),
  capacity: int(GROUP.capacity.min, GROUP.capacity.max),
  visitorCap: int(GROUP.visitorCap.min, GROUP.visitorCap.max).optional(),
  // the series rule, in the zone the time was set in (LOGIC 1.1 group zone; default the home zone, a setting)
  schedule: strict({
    weekday: int(GROUP.schedule.weekday.min, GROUP.schedule.weekday.max),
    startLocal: pattern(P.LOCAL_TIME, 5),
    tz: tz(),
    durationMin: int(COHORT_V2.sessionLengthMin.min, COHORT_V2.sessionLengthMin.max),
  }).optional(),
  calendar: strict({
    calendarId: optStr(GROUP.calendar.max),
    eventId: optStr(GROUP.calendar.max),
    meetLink: optStr(GROUP.calendar.max),
    slackChannel: optStr(GROUP.calendar.max),
    cohost: oneOf(GROUP.cohost).optional(),
  }).optional(),
  version: int(0, Number.MAX_SAFE_INTEGER).optional(), // LOGIC 4.4, I42: + 1 on every change (G7 groups.js)
  createdAt: stamp(),
  updatedAt: stamp(),
}).refine((g) => g.memberUids.length <= g.capacity + 1, { message: C.TOO_MANY, path: ['memberUids'] });

// ---------- sessions/{id} ----------

export const checkInDoc = strict({
  result: oneOf(SESSION.checkInResults),
  note: optStr(SESSION.checkIn.note.max),
  by: uid(),
  at: stamp(),
  happenedAt: stamp().optional(), // only with Moved: when it really happened
}).refine((c) => c.happenedAt === undefined || c.result === 'Moved', { message: C.PATTERN, path: ['happenedAt'] });

export const sessionDoc = strict({
  cohortId: id(),
  groupId: id(),
  trackId: pattern(P.TRACK_ID, 40).optional(),
  number: int(SESSION.number.min, SESSION.number.max),
  startsAt: stamp(), // UTC instant
  durationMin: int(COHORT_V2.sessionLengthMin.min, COHORT_V2.sessionLengthMin.max),
  status: oneOf(SESSION.statuses),
  version: int(1, Number.MAX_SAFE_INTEGER),
  checkIn: checkInDoc.optional(),
  checkInDeadlineAt: stamp(), // window close + checkin.deadlineHours, written by the server from the settings
  substituteUids: uniqueList(uid(), SESSION.maxSubstitutes).optional(),
  visitorUids: uniqueList(uid(), SESSION.maxVisitors).optional(),
  movedFrom: stamp().optional(),
  newDateDueAt: stamp().nullable().optional(), // LOGIC object 22: after Not held, when a new date is due (T25)
  createdAt: stamp(),
  updatedAt: stamp(),
});

// ---------- requests/{id} ----------

export const requestDoc = strict({
  cohortId: id(),
  kind: oneOf(REQUEST.kinds),
  status: z.string({ error: typeError }),
  requesterUid: uid(),
  memberId: pattern(P.ID, 230).optional(),
  payload: anyMap(REQUEST.maxPayloadKeys),
  version: int(1, Number.MAX_SAFE_INTEGER),
  decidedBy: uid().optional(),
  decidedAt: stamp().optional(),
  reason: optStr(REQUEST.reason.max),
  createdAt: stamp(),
  updatedAt: stamp(),
}).superRefine((d, ctx) => {
  if (REQUEST.statuses[d.kind] && !REQUEST.statuses[d.kind].includes(d.status)) {
    ctx.addIssue({ code: 'custom', message: C.ENUM, path: ['status'] });
  }
});

// ---------- events/{id} ----------

export const eventDoc = strict({
  cohortId: id(),
  type: pattern(P.EVENT_TYPE, EVENT.type.max),
  actorUid: z.union([z.literal(EVENT.system), uid()], { error: C.PATTERN }),
  actorRole: oneOf(EVENT.actorRoles).optional(),
  power: oneOf(OPERATOR.powers).optional(),
  objectRef: pattern(P.OBJECT_REF, EVENT.objectRef.max),
  before: z.custom((v) => v === null || isPlainMap(v), { error: C.TYPE }).optional(),
  after: z.custom((v) => v === null || isPlainMap(v), { error: C.TYPE }).optional(),
  at: stamp(),
  reason: optStr(EVENT.reason.max),
});

// ---------- staff/{uid}: the operator grant ----------

const scope = z.union([z.literal(OPERATOR.allCohorts), id()], { error: C.PATTERN });
export const powersDoc = z
  .record(scope, uniqueList(oneOf(OPERATOR.powers), OPERATOR.powers.length), { error: typeError })
  .refine((m) => Object.keys(m).length <= OPERATOR.maxScopes, C.TOO_MANY);

export const operatorDoc = strict({
  role: z.literal(OPERATOR.role, { error: C.FIXED }),
  canShortlist: z.literal(false, { error: C.FIXED }).optional(),
  email: z.string({ error: typeError }).max(254, C.TOO_LONG),
  name: optStr(100),
  addedBy: uid(),
  at: stamp(),
  powers: powersDoc,
  updatedBy: uid().optional(),
  updatedAt: stamp().optional(),
});

// the powers an operator document gives in one cohort (its own scope plus '*'), as the rules' opPowers()
export const powersIn = (staff, cohortId) =>
  staff?.role === OPERATOR.role ? [...new Set([...(staff.powers?.[cohortId] || []), ...(staff.powers?.[OPERATOR.allCohorts] || [])])] : [];

// ---------- G10: server only records ----------

const trackId = () => pattern(P.TRACK_ID, 40);
const number = () => int(SESSION.number.min, SESSION.number.max);
const version = () => int(0, Number.MAX_SAFE_INTEGER);

// waitlists/{cohortId}_{trackId}: the list (T15). waitlistListId and waitlistEntryPath build the ids (T11 and T15)
export const waitlistListId = (cohortId, track) => `${cohortId}_${track}`;
export const waitlistEntryPath = (cohortId, track, applicationId) =>
  `waitlists/${waitlistListId(cohortId, track)}/entries/${applicationId}`;
export const waitlistListDoc = strict({
  cohortId: id(),
  trackId: trackId(),
  releasedAt: stamp().nullable().optional(),
  pausedAt: stamp().nullable().optional(),
  closedAt: stamp().nullable().optional(),
  sanityOverride: z
    .union([bool(), anyMap(10)], { error: C.TYPE })
    .nullable()
    .optional(),
  createdAt: stamp().optional(),
  updatedAt: stamp().optional(),
});
// one entry per waitlisted application; personId is the person's uid (T11 writes its uid there)
export const waitlistEntryDoc = strict({
  applicationId: id(),
  personId: uid(),
  cohortId: id(),
  trackId: trackId(),
  rank: int(WAITLIST.rank.min, WAITLIST.rank.max),
  state: oneOf(WAITLIST.states),
  offeredCount: int(0, WAITLIST.maxOffers),
  lastOfferId: pattern(P.ID, 230).nullable().optional(),
  closedAt: stamp().nullable().optional(),
  createdAt: stamp(),
  updatedAt: stamp(),
});

// windows/{sessionId} (LOGIC 2.8). A window cancelled before it was made holds only state, version and updatedAt.
export const windowDoc = strict({
  cohortId: id().optional(),
  sessionId: id().optional(),
  groupId: id().optional(),
  trackId: trackId().nullable().optional(),
  number: number().optional(),
  state: oneOf(WINDOW.states),
  opensAt: stamp().optional(),
  closesAt: stamp().optional(),
  originalClosesAt: stamp().optional(),
  extendedUntil: stamp().nullable().optional(),
  reopened: bool().optional(),
  teamConfirmed: bool().optional(),
  voidedAfterFinal: bool().optional(),
  closeSeq: int(0, WINDOW.maxCloseSeq).optional(),
  openedAt: stamp().optional(),
  closedAt: stamp().optional(),
  finalAt: stamp().optional(),
  version: int(1, Number.MAX_SAFE_INTEGER),
  createdAt: stamp().optional(),
  updatedAt: stamp(),
}).refine((w) => w.state === 'Cancelled' || !!(w.cohortId && w.sessionId && w.opensAt && w.closesAt), {
  message: C.REQUIRED,
  path: ['opensAt'],
});

// marks/{cohortId}_{uid}_{k}; markIdOf builds the id as attendance.js markIdFor does
export const markIdOf = (cohortId, u, k) => `${cohortId}_${u}_${k}`;
export const markDoc = strict({
  cohortId: id(),
  uid: uid(),
  memberId: pattern(P.ID, 230),
  number: number(),
  value: oneOf(MARK.values),
  final: bool(),
  sessionId: id().nullable().optional(),
  creditedSessionId: id().nullable().optional(),
  source: z
    .string({ error: typeError })
    .max(MARK.source.max, C.TOO_LONG)
    .regex(/^(rule|answer|correction|claim)(:[A-Za-z0-9_:-]+)?$/, C.PATTERN)
    .optional(),
  missJudgedAt: stamp().nullable().optional(),
  markFinalAt: stamp().nullable().optional(),
  missedEmailAt: stamp().nullable().optional(),
  finalAt: stamp().nullable().optional(),
  version: version(),
  createdAt: stamp(),
  updatedAt: stamp(),
});

export const correctionDoc = strict({
  cohortId: id(),
  markId: pattern(P.ID, 300),
  memberId: pattern(P.ID, 230),
  number: number(),
  from: oneOf(MARK.values),
  to: oneOf(MARK.correctTo),
  reason: z.string({ error: typeError }).trim().min(CORRECTION.reason.min, C.TOO_SHORT).max(CORRECTION.reason.max, C.TOO_LONG),
  by: z.union([z.literal(EVENT.system), uid()], { error: C.PATTERN }),
  byRole: oneOf(EVENT.actorRoles).nullable().optional(),
  claimId: pattern(P.ID, 300).nullable().optional(),
  at: stamp(),
  notified: bool().optional(),
}).refine((c) => c.from !== c.to, { message: C.PATTERN, path: ['to'] });

// checkins/{sessionId}: the history of LOGIC object 22. An entry is a checked core (result, by, role) plus T25's own
// prev* fields (a small open map)
const checkinEntry = z
  .object({
    result: oneOf(SESSION.checkInResults),
    by: uid(),
    role: oneOf(CHECKIN.roles),
    note: optStr(SESSION.checkIn.note.max),
  })
  .passthrough()
  .refine((e) => Object.keys(e).length <= 20, C.TOO_MANY);
export const checkinLogDoc = strict({
  cohortId: id(),
  groupId: id(),
  history: z.array(checkinEntry, { error: typeError }).max(CHECKIN.maxHistory, C.TOO_MANY),
  current: checkInDoc.nullable().optional(),
  conflict: bool().optional(),
  decidedByTeam: bool().optional(),
  notHeldSince: stamp().nullable().optional(),
  newDateDueAt: stamp().nullable().optional(),
  movedTo: id().nullable().optional(),
  sent: anyMap(CHECKIN.maxSent).optional(),
  createdAt: stamp().optional(),
  updatedAt: stamp(),
});

// digests/{groupId}_{weekKey}: no names and no uids (X20, F28)
export const digestDoc = strict({
  cohortId: id(),
  groupId: id(),
  weekKey: pattern(G.WEEK_KEY, 10).optional(),
  sessionIds: uniqueList(id(), DIGEST.maxSessions),
  sessionNumbers: uniqueList(number(), DIGEST.maxSessions).optional(),
  state: oneOf(DIGEST.states),
  answerCount: int(0, 10000),
  scores: z
    .record(z.string().regex(/^[a-z][A-Za-z]{0,39}$/, C.PATTERN), z.number({ error: typeError }).nullable(), { error: typeError })
    .refine((m) => Object.keys(m).length <= DIGEST.maxScores, C.TOO_MANY)
    .optional(),
  quotes: z
    .array(z.string({ error: typeError }).max(DIGEST.quote.max, C.TOO_LONG), { error: typeError })
    .max(DIGEST.maxQuotes, C.TOO_MANY)
    .optional(),
  themes: z
    .array(z.string({ error: typeError }).max(DIGEST.theme.max, C.TOO_LONG), { error: typeError })
    .max(DIGEST.maxThemes, C.TOO_MANY)
    .optional(),
  sentAt: stamp().nullable().optional(),
  createdAt: stamp().optional(),
  updatedAt: stamp(),
});

// approvals/{kind}_{subject}. subject is an object ref string (T04) or a small map of ids (T24); payload, data and
// prepared are the server's own summaries
export const approvalId = (kind, subject) => `${kind}_${subject}`;
export const approvalDoc = strict({
  cohortId: id(),
  trackId: trackId().nullable().optional(),
  kind: pattern(G.KIND, APPROVAL.kind.max),
  subject: z.union([z.string().max(EVENT.objectRef.max, C.TOO_LONG), anyMap(APPROVAL.maxMapKeys)], { error: C.TYPE }).optional(),
  subjectRef: pattern(P.OBJECT_REF, EVENT.objectRef.max).optional(),
  job: z.string({ error: typeError }).max(80, C.TOO_LONG).optional(),
  key: z.string({ error: typeError }).max(300, C.TOO_LONG).optional(),
  data: openMap().optional(),
  prepared: openMap().optional(),
  payload: openMap().optional(),
  preview: strict({
    title: reqStr(APPROVAL.preview.title.max),
    text: optStr(APPROVAL.preview.text.max),
    action: optStr(APPROVAL.preview.action.max),
  }).optional(),
  contactUid: uid().nullable().optional(),
  href: z
    .string({ error: typeError })
    .max(APPROVAL.href.max, C.TOO_LONG)
    .regex(/^\/(?!\/)\S*$/, C.PATTERN)
    .nullable()
    .optional(),
  state: oneOf(APPROVAL.states),
  outcome: z.string({ error: typeError }).max(60, C.TOO_LONG).optional(),
  askAgainAt: stamp().nullable().optional(),
  powerNeeded: oneOf(OPERATOR.powers).nullable().optional(),
  version: version().optional(),
  lockedBy: uid().nullable().optional(),
  lockedAt: stamp().nullable().optional(),
  decidedBy: uid().nullable().optional(),
  decidedAt: stamp().nullable().optional(),
  createdAt: stamp().optional(),
  updatedAt: stamp(),
}).refine((a) => a.state !== 'NotNow' || !!a.askAgainAt, { message: C.REQUIRED, path: ['askAgainAt'] });

// pushDevices/{deviceId}: deviceId is hex of a hash of the token (isDeviceId)
export const pushDeviceDoc = strict({
  uid: uid(),
  token: z
    .string({ error: typeError })
    .min(1, C.REQUIRED)
    .max(PUSH_DEVICE.token.max, C.TOO_LONG)
    .regex(/^[A-Za-z0-9_:.-]+$/, C.PATTERN),
  platform: oneOf(PUSH_DEVICE.platforms),
  standalone: bool().optional(),
  appVersion: z.string({ error: typeError }).max(PUSH_DEVICE.appVersion.max, C.TOO_LONG).nullable().optional(),
  failures: int(0, PUSH_DEVICE.maxFailures).optional(),
  lastSeenAt: stamp().optional(),
  disabledAt: stamp().nullable().optional(),
  createdAt: stamp(),
  updatedAt: stamp(),
});
const DEVICE_RE = new RegExp(G.DEVICE_ID);
export const isDeviceId = (v) => typeof v === 'string' && DEVICE_RE.test(v);
