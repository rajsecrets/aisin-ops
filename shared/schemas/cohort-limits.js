// The cohort system v2 (release 2.11, stage 1 foundations): every number, list and pattern its stored documents and the
// rules share. Pure data, no Zod, no imports, like limits.js beside it. It is a file of its own so limits.js and its
// drift test (test/rules-limits.test.mjs) stay as they are; firebase/test/cohort-limits.test.mjs checks this file
// against firebase/firestore.rules both ways (a value on one side and not the other fails).
//
// Design source: mockups/cohort-admin/LOGIC.md sections 1, 2, 4 and 7, and DECISIONS-v3.md (which wins).
// Collections: cohorts/{id} (new config fields), members/{cohortId}_{uid}, groups/{id}, sessions/{id}, requests/{id},
// events/{id}, and staff/{uid} with role 'operator' and its powers.
//
// No date and no time zone is written here (LOGIC 0.2 rule 2, I40): only sizes, enums and patterns.

// ---------- patterns ----------
export const V2_PATTERNS = {
  // a document id we make: letters, digits, '_' and '-' (cohort-2, grp_A, a Firestore auto id)
  ID: '^[A-Za-z0-9_-]{1,100}$',
  UID: '^[A-Za-z0-9_-]{1,128}$',
  // a track id: lower case words and hyphens (technical, governance)
  TRACK_ID: '^[a-z][a-z0-9-]{0,39}$',
  // a setting key, as LOGIC 3.1 and 5.3 write them: area.name (auto.applyOpen, feedback.windowHours)
  SETTING_KEY: '^[a-z][A-Za-z]*[.][A-Za-z]+$',
  // an onboarding step key (freeHours, slack, calendar ...)
  STEP_KEY: '^[a-z][A-Za-z]{0,39}$',
  // a free half hour, as shared/time.js slotId() writes it: local weekday and clock time (mon-19:00, sun-23:30)
  SLOT: '^(mon|tue|wed|thu|fri|sat|sun)-([01][0-9]|2[0-3]):(00|30)$',
  // an IANA zone name (Asia/Kolkata, Europe/London, America/Argentina/Buenos_Aires, UTC); checked for real by Intl
  TZ: '^[A-Za-z_]+(/[A-Za-z0-9_+-]+){0,2}$',
  // a local start time on the half hour, 24 hour clock (18:30)
  LOCAL_TIME: '^([01][0-9]|2[0-3]):(00|30)$',
  // the object an event is about: collection/id (sessions/abc, members/cohort-2_uid)
  OBJECT_REF: '^[a-zA-Z]+/[A-Za-z0-9_-]{1,200}$',
  // an event type: lower camel words joined by dots (member.statusChanged, session.checkIn)
  EVENT_TYPE: '^[a-z][A-Za-z]*([.][a-z][A-Za-z]*){0,3}$',
  // a tick on the member's Today (member Today A, 25 Nov 2026): c{class}r{reading} or c{class}row (her row in the
  // class doc), class and reading 1 to 20 (SESSION.number.max, the dashboard's readings cap)
  READING_TICK: '^c([1-9]|1[0-9]|20)(r([1-9]|1[0-9]|20)|row)$',
};

// ---------- cohorts/{cohortId}: the config the v2 engine adds ----------
// Every field is optional, so today's cohort-2 document (name, status, opensAt, closesAt, startDate, form, updatedAt)
// stays valid; a cohort with no 'system' runs on v1.
export const COHORT_V2 = {
  keys: [
    'system',
    'tracks',
    'sessionLengthMin',
    'sessionCount',
    'settings',
    // G10 (server and Zod only; the rules check none of them yet): T04 test mode and dry run, T09 record fields,
    // T08 and T15 anchors, the cohort level of the track numbers
    'testMode',
    'testRecipients',
    'dryRun',
    'format',
    'number',
    'duplicatedFrom',
    'createdBy',
    'homeZone',
    'firstWeekStart',
    'trackDefaults',
  ],
  systems: ['v1', 'v2'],
  defaultSystem: 'v1',
  maxTracks: 4, // the rules check each track: 4 full ones fit the 1,000 expression budget, 6 do not (measured)
  track: {
    keys: ['id', 'name', 'description', 'active', 'overrides', 'seats'],
    required: ['id', 'name'],
    name: { min: 1, max: 80 },
    description: { max: 500 },
    maxOverrides: 30,
    // seats in this track (Decisions, owner 24 Nov 2026); absent means no limit set
    seats: { min: 1, max: 500 },
  },
  sessionLengthMin: { min: 30, max: 480, step: 30 },
  sessionCount: { min: 1, max: 20 },
  // settings: { windows: { 'feedback.windowHours': 6, ... }, automations: { 'auto.applyOpen': 'Automatic', ... } }
  settingsKeys: ['windows', 'automations'],
  maxSettings: 100, // per map
  modes: ['Automatic', 'AskFirst', 'Off'],
  // LOGIC 3.1 and clash X8: these five can never be anything but Automatic, so they are never stored in automations
  // (absent = the default, Automatic); the rules refuse a write that names one
  lockedAutomations: [
    'auto.calendarSync',
    'auto.liveNow',
    'auto.feedbackOpen',
    'auto.attendanceMark',
    'auto.eligibility',
  ],
  // a settings.windows value may also be a day and time ({ day?, days?, at }) or a short list of whole numbers
  // (onboard.nudgeDays), so T09 can store session.weeklyEmail, team.mondayEmail, growth.weeklyEmail per cohort
  maxSettingList: 10,
  // T04: testMode is true, false or { all?, 'auto.x'?: boolean } (absent = on); test emails go to testRecipients only
  maxTestRecipients: 20,
  email: { max: 254 },
  maxDryRun: 100,
  // LOGIC 1.1 object 6
  formats: ['weekly', 'flexible', 'intensive'],
  number: { min: 1, max: 999 },
  // the cohort level of the track numbers (T09 gap: settings.js has none today); a track override still wins
  trackDefaultKeys: [
    'groupMin',
    'groupTarget',
    'groupMax',
    'visitorCap',
    'facilitatorsPerGroup',
    'maxMissed',
    'reflectionRequired',
    'projectRequired',
  ],
};

// ---------- members/{cohortId}_{uid} ----------
export const MEMBER = {
  keys: [
    'cohortId',
    'uid',
    'role',
    'trackId',
    'status',
    'groupId',
    'groupJoinedAt',
    'notHeldForThem',
    'maxGroups',
    'unavailableDates',
    'onboarding',
    'tz',
    'availability',
    'readingsDone',
    'createdAt',
    'updatedAt',
  ],
  required: ['cohortId', 'uid', 'role', 'status', 'createdAt', 'updatedAt'],
  roles: ['participant', 'facilitator'],
  // LOGIC 2.4 (participant record)
  participantStatuses: [
    'Confirmed',
    'NotPlaced',
    'Placed',
    'OnTrack',
    'AtRisk',
    'OutOfReach',
    'RemovalPending',
    'Removed',
    'MovedToNext',
    'Withdrew',
    'Eligible',
    'Certified',
    'ReflectionLapsed',
    'NotCompleted',
  ],
  // LOGIC 2.5 (facilitator record)
  facilitatorStatuses: [
    'Invited',
    'Accepted',
    'DetailsComplete',
    'Confirmed',
    'Assigned',
    'Pool',
    'Active',
    'Finished',
    'SurveySent',
    'Certified',
    'Ended',
    'Withdrew',
    'Past',
  ],
  maxOnboardingSteps: 20,
  // T26: groupJoinedAt is when the open membership started (a switch moves it); notHeldForThem lists the session
  // numbers that count as Not held for them (R2), each once
  maxNotHeldForThem: 20,
  // G7 (grouping): a facilitator leads at most maxGroups groups and names the dates they can not make (YYYY-MM-DD,
  // in their own zone)
  maxGroups: { min: 1, max: 6 },
  maxUnavailableDates: 60,
  tz: { max: 64 },
  // availability: the weekly free half hours in the member's own zone (tz), as slot ids (V2_PATTERNS.SLOT,
  // shared/time.js slotId): 7 days x 48 half hours at most
  maxSlots: 336,
  // readingsDone: the readings and the class doc row she ticked on Today, tick id (V2_PATTERNS.READING_TICK) -> true;
  // an untick deletes the id. Her own help, not proof she read: nobody else's page shows it
  readingsDone: { max: 100 },
  // the only fields the member writes themselves (their free hours and zone, LOGIC 4.3 "Edit own free hours", and
  // their Today ticks)
  selfWritable: ['availability', 'tz', 'readingsDone', 'updatedAt'],
  // a record in one of these states is closed: its member no longer edits it
  closedStatuses: ['Removed', 'Withdrew', 'MovedToNext', 'Ended', 'Past'],
};

// ---------- groups/{groupId} ----------
export const GROUP = {
  keys: [
    'cohortId',
    'trackId',
    'name',
    'status',
    'facilitatorUids',
    'memberUids',
    'capacity',
    'visitorCap',
    'schedule',
    'calendar',
    'version',
    'createdAt',
    'updatedAt',
  ],
  required: ['cohortId', 'trackId', 'name', 'status', 'facilitatorUids', 'memberUids', 'capacity', 'createdAt', 'updatedAt'],
  name: { min: 1, max: 60 },
  statuses: ['Suggested', 'Published', 'Running', 'Finished', 'Merged', 'AccessEnded'], // LOGIC 2.6
  maxFacilitators: 2, // LOGIC 1.1: 1 to 2 facilitators
  capacity: { min: 1, max: 12 },
  maxMembers: 13, // capacity + 1 by a team decision with a warning (I41)
  visitorCap: { min: 0, max: 2 }, // R1
  schedule: { keys: ['weekday', 'startLocal', 'tz', 'durationMin'], weekday: { min: 0, max: 6 } },
  calendar: { keys: ['calendarId', 'eventId', 'meetLink', 'slackChannel', 'cohost'], max: 300 },
  cohost: ['added', 'fallback', 'pending'], // DECISIONS-v3, Google check: "Co-host: added" or "not possible, fallback on"
};

// ---------- sessions/{sessionId}: one scheduled instance of session k of a group ----------
export const SESSION = {
  keys: [
    'cohortId',
    'groupId',
    'trackId',
    'number',
    'startsAt',
    'durationMin',
    'status',
    'version',
    'checkIn',
    'checkInDeadlineAt',
    'substituteUids',
    'visitorUids',
    'movedFrom',
    'newDateDueAt',
    'createdAt',
    'updatedAt',
  ],
  required: [
    'cohortId',
    'groupId',
    'number',
    'startsAt',
    'durationMin',
    'status',
    'version',
    'checkInDeadlineAt',
    'createdAt',
    'updatedAt',
  ],
  number: { min: 1, max: 20 },
  statuses: ['Scheduled', 'Live', 'Ended', 'Held', 'PresumedHeld', 'NotHeld', 'Unconfirmed', 'Cancelled'], // LOGIC 2.7 instance
  // a check-in is written from 15 minutes before the end (LOGIC 2.7, proposed) while the session is in one of these
  checkInStatuses: ['Live', 'Ended', 'Unconfirmed', 'Held', 'PresumedHeld', 'NotHeld'],
  checkInEarlyMin: 15,
  checkIn: { keys: ['result', 'note', 'by', 'at', 'happenedAt'], required: ['result', 'by', 'at'], note: { max: 500 } },
  checkInResults: ['Held', 'Moved', 'NotHeld'],
  // the check-in fields a facilitator (or the team) writes; everything else is the server's
  checkInWritable: ['checkIn', 'updatedAt'],
  maxSubstitutes: 2,
  maxVisitors: 2,
};

// ---------- requests/{requestId} ----------
export const REQUEST = {
  keys: [
    'cohortId',
    'kind',
    'status',
    'requesterUid',
    'memberId',
    'payload',
    'version',
    'decidedBy',
    'decidedAt',
    'reason',
    'createdAt',
    'updatedAt',
  ],
  required: ['cohortId', 'kind', 'status', 'requesterUid', 'payload', 'version', 'createdAt', 'updatedAt'],
  kinds: ['switchWeek', 'switchGroup', 'switchTrack', 'defer', 'substitute', 'notPlaced', 'move', 'attendanceClaim'],
  // LOGIC 2.9 by kind (switchWeek = oneWeekSwitch, switchGroup = permanentSwitch, switchTrack = trackChange,
  // defer = nextCohort). notPlaced (the R11 pick) is not in 2.9: it uses the switch states (proposed)
  statuses: {
    switchWeek: ['Booked', 'Done', 'Lapsed', 'Cancelled'],
    switchGroup: ['Submitted', 'WaitingForTeam', 'Approved', 'Effective', 'Declined', 'Withdrawn'],
    switchTrack: ['Submitted', 'WaitingForTeam', 'Approved', 'Effective', 'Declined', 'Withdrawn'],
    defer: ['Submitted', 'WaitingForTeam', 'Approved', 'Effective', 'Declined', 'Withdrawn'],
    substitute: ['Open', 'PartlyCovered', 'Covered', 'Flagged', 'Cancelled', 'Expired'],
    notPlaced: ['Submitted', 'WaitingForTeam', 'Approved', 'Effective', 'Declined', 'Withdrawn'],
    move: ['WaitingForTeam', 'Approved', 'Declined', 'Withdrawn'], // T26, shared/logic request.js move
    attendanceClaim: ['Submitted', 'Confirmed', 'Declined', 'Escalated'], // T24, "I was on the call"
  },
  // the power a team member needs to read (and, through the server, decide) a request of each kind (LOGIC 4.1, 4.3)
  power: {
    switchWeek: 'groups',
    switchGroup: 'groups',
    switchTrack: 'groups',
    defer: 'groups',
    substitute: 'sessions',
    notPlaced: 'groups',
    move: 'sessions',
    attendanceClaim: 'attendance',
  },
  maxPayloadKeys: 30,
  reason: { max: 1000 },
};

// ---------- events/{eventId}: the audit log of the cohort system (append only, server only) ----------
export const EVENT = {
  keys: ['cohortId', 'type', 'actorUid', 'actorRole', 'power', 'objectRef', 'before', 'after', 'at', 'reason'],
  required: ['cohortId', 'type', 'actorUid', 'objectRef', 'at'],
  type: { max: 80 },
  system: 'system', // actorUid of a scheduled job or trigger
  actorRoles: ['admin', 'operator', 'facilitator', 'participant', 'system'],
  reason: { max: 1000 },
  objectRef: { max: 220 },
};

// ---------- staff/{uid}: the operator grant ----------
// staff/{uid} {role: 'operator', email, name?, addedBy, at, powers: { <cohortId or '*'>: [power, ...] }}. Written only by
// the server (a callable checks LOGIC 4.3 "Grant or remove an operator power"); no browser writes role 'operator'.
export const OPERATOR = {
  role: 'operator',
  allCohorts: '*',
  maxScopes: 50,
  // LOGIC 4.1, the 19 powers, plus peopleView (owner answer 1, 3 Nov 2026): opening People and one person's timeline.
  powers: [
    'review',
    'decide',
    'people',
    'groups',
    'sessions',
    'attendance',
    'emails',
    'automations',
    'approve',
    'certificates',
    'testimonials',
    'docs',
    'settings',
    'export',
    'feedback',
    'reports',
    'growth',
    'inviteOperators',
    'auditRead',
    'peopleView',
    // 2.11 (the old admin brought into /admin-v2/): areas the old admin kept to admins, so each is its own power, off by default
    'forms',
    'inbox',
    'analytics',
    'orgs',
  ],
  // off for every operator and every preset until an admin switches it on, per operator per cohort, in Team
  offByDefault: ['peopleView', 'forms', 'inbox', 'analytics', 'orgs'],
  // the powers that open a read in the rules, by collection (anything else is the server's)
  read: {
    members: ['people', 'groups'],
    groups: ['groups', 'sessions', 'people'],
    sessions: ['sessions', 'attendance', 'groups'],
    events: ['auditRead'],
  },
  writeCheckIn: 'sessions',
};

// ---------- G10: server only records the build agents asked for (no browser writes; reads in INTEGRATION-G10.md) ----------

// waitlists/{cohortId}_{trackId} (the list) and waitlists/{cohortId}_{trackId}/entries/{applicationId} (LOGIC 1.1 #17).
// T15's shape; T11's import writes the same entries (entry id = application id, personId = the uid)
export const WAITLIST = {
  listKeys: ['cohortId', 'trackId', 'releasedAt', 'pausedAt', 'closedAt', 'sanityOverride', 'createdAt', 'updatedAt'],
  listRequired: ['cohortId', 'trackId'],
  keys: [
    'applicationId',
    'personId',
    'cohortId',
    'trackId',
    'rank',
    'state',
    'offeredCount',
    'lastOfferId',
    'closedAt',
    'createdAt',
    'updatedAt',
  ],
  required: ['applicationId', 'personId', 'cohortId', 'trackId', 'rank', 'state', 'offeredCount', 'createdAt', 'updatedAt'],
  states: ['Waiting', 'Offered', 'Joined', 'Passed', 'Closed', 'Removed', 'RolledOver'], // shared/logic waitlist.js
  rank: { min: 1, max: 10000 },
  maxOffers: 20,
};

// windows/{sessionId}: the feedback window of one instance (LOGIC 2.8; T24 writes it, T23 reads it)
export const WINDOW = {
  keys: [
    'cohortId',
    'sessionId',
    'groupId',
    'trackId',
    'number',
    'state',
    'opensAt',
    'closesAt',
    'originalClosesAt',
    'extendedUntil',
    'reopened',
    'teamConfirmed',
    'voidedAfterFinal',
    'closeSeq',
    'openedAt',
    'closedAt',
    'finalAt',
    'version',
    'createdAt',
    'updatedAt',
  ],
  // a window Cancelled before it was ever made is only { state, version, updatedAt } (attendance.js merge write)
  required: ['state', 'version', 'updatedAt'],
  states: ['Pending', 'Open', 'Closed', 'Final', 'Void', 'Cancelled'], // shared/logic feedback-window.js
  maxCloseSeq: 50,
};

// marks/{cohortId}_{uid}_{k}: one per participant record per session number (LOGIC 1.1 #25, I17; T24)
export const MARK = {
  keys: [
    'cohortId',
    'uid',
    'memberId',
    'number',
    'value',
    'final',
    'sessionId',
    'creditedSessionId',
    'source',
    'missJudgedAt',
    'markFinalAt',
    'missedEmailAt',
    'finalAt',
    'version',
    'createdAt',
    'updatedAt',
  ],
  required: ['cohortId', 'uid', 'memberId', 'number', 'value', 'final', 'version', 'createdAt', 'updatedAt'],
  values: ['Attended', 'AttendedElsewhere', 'Missed', 'NotHeldForThem', 'OpenNow', 'NotYet', 'PendingCheckin'],
  correctTo: ['Attended', 'Missed', 'NotHeldForThem'], // attendance.js CORRECT_TO
  // source: 'rule', 'rule:<why>', 'answer:<answerId>', 'correction:<id>', 'claim:<id>'
  source: { max: 300 },
};

// corrections/{id} (LOGIC 1.1 #26; T24)
export const CORRECTION = {
  keys: ['cohortId', 'markId', 'memberId', 'number', 'from', 'to', 'reason', 'by', 'byRole', 'claimId', 'at', 'notified'],
  required: ['cohortId', 'markId', 'memberId', 'number', 'from', 'to', 'reason', 'by', 'at'],
  reason: { min: 10, max: 1000 },
};

// checkins/{sessionId}: every check-in of one instance, the conflict flag, the apply marker (LOGIC 1.1 #22; T25)
export const CHECKIN = {
  keys: [
    'cohortId',
    'groupId',
    'history',
    'current',
    'conflict',
    'decidedByTeam',
    'notHeldSince',
    'newDateDueAt',
    'movedTo',
    'sent',
    'createdAt',
    'updatedAt',
  ],
  required: ['cohortId', 'groupId', 'history', 'updatedAt'],
  roles: ['facilitator', 'team'],
  maxHistory: 50,
  maxSent: 50,
};

// digests/{groupId}_{weekKey}: the nameless weekly digest of one group (E53; T28 buildDigest)
export const DIGEST = {
  keys: [
    'cohortId',
    'groupId',
    'weekKey',
    'sessionIds',
    'sessionNumbers',
    'state',
    'answerCount',
    'scores',
    'quotes',
    'themes',
    'sentAt',
    'createdAt',
    'updatedAt',
  ],
  required: ['cohortId', 'groupId', 'sessionIds', 'state', 'answerCount', 'updatedAt'],
  states: ['Waiting', 'RolledOver', 'Ready', 'Sent', 'Skipped'],
  maxSessions: 20,
  maxQuotes: 100,
  quote: { max: 600 },
  maxThemes: 20,
  theme: { max: 200 },
  maxScores: 10,
};

// approvals/{kind}_{subject}: a Needs you item (LOGIC 1.1 #30; T04, T08, T15, T24, T26). 0 or 1 Waiting per subject
// and kind (I30). Kinds are checked by pattern: LOGIC's list plus proposed ones (waitlistOffer, missedEmail) and a
// job's own name (T04 askFirst falls back to it)
export const APPROVAL = {
  keys: [
    'cohortId',
    'trackId',
    'kind',
    'subject',
    'subjectRef',
    'job',
    'key',
    'data',
    'prepared',
    'payload',
    'preview',
    'contactUid',
    'href',
    'state',
    'outcome',
    'askAgainAt',
    'powerNeeded',
    'version',
    'lockedBy',
    'lockedAt',
    'decidedBy',
    'decidedAt',
    'createdAt',
    'updatedAt',
  ],
  required: ['cohortId', 'kind', 'state', 'updatedAt'],
  states: ['Waiting', 'Done', 'Declined', 'NotNow', 'Expired'],
  kind: { max: 60 },
  preview: { keys: ['title', 'text', 'action'], title: { max: 200 }, text: { max: 2000 }, action: { max: 60 } },
  href: { max: 500 },
  maxMapKeys: 50,
};

// pushDevices/{deviceId}: one browser or phone that takes push (T29 registerPushDevice); deviceId = hex hash of token
export const PUSH_DEVICE = {
  keys: ['uid', 'token', 'platform', 'standalone', 'appVersion', 'failures', 'lastSeenAt', 'disabledAt', 'createdAt', 'updatedAt'],
  required: ['uid', 'token', 'platform', 'createdAt', 'updatedAt'],
  platforms: ['android', 'ios', 'desktop'], // src/static/app/push.js platformOf
  token: { max: 4096 },
  appVersion: { max: 40 },
  maxFailures: 10, // the sender drops a token after this many hard failures
  maxPerPerson: 10,
};

export const G10_PATTERNS = {
  // an approval kind: lower camel (removal, attendanceClaim) or a job name with dots (waitlist.expire)
  KIND: '^[a-z][A-Za-z]*([.][a-z][A-Za-z]*){0,3}$',
  // a digest week key (2026-W45)
  WEEK_KEY: '^[0-9]{4}-W(0[1-9]|[1-4][0-9]|5[0-3])$',
  // a push device id: hex of a hash of the token
  DEVICE_ID: '^[a-f0-9]{16,64}$',
  // an automation key as dryRun and testMode name it (auto.missedEmail)
  AUTO_KEY: '^auto[.][A-Za-z]+$',
};
