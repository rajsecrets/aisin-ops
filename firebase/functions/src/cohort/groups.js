// Times and groups on the server (2.11, task G7): the six callables the admin screen (T18, src/astro/admin-v2/groups.*)
// calls, the held publish behind the 10 second Undo (T16), and the job specs that hand a publish on to the calendar
// (T20), Slack (T21), the Not placed flow (T19) and the "Your group" email (T22 template) through the job runner (T04).
//
// Design: mockups/cohort-admin/LOGIC.md 2.4 to 2.7 (participant, facilitator, group, session lifecycles), 2.6 (the
// publish guards), 3.1 (automation modes 15, 16, 17, 20, 41), 3.3 rule 5 (Undo), E19 to E25, E70, 4.2 and 4.3 (powers:
// "Build or publish groups; place Not placed": has(p, groups, c); publish also approve), 4.4 (versions), 5.4 (sizes).
//
//   const g = createGroups({ db, writeEvent, undo, jobs, notPlaced, calendar, isAdmin, profilesOf, ... })
//   g.callables          { cohortGroupsBoard, cohortGroupsSave, cohortGroupsSuggest, cohortGroupsPublish,
//                          cohortGroupsUndo, cohortNotPlacedAction }: bodies for index.js to wrap in onCall (req) => ...
//   g.executors          { 'groups.publish': fn } for createUndoService({ executors }) (T16)
//   g.jobSpecs           { groupsCalendar, groupsAnnounce, groupsNotPlaced } for runner.register (T04)
//
//   cohortGroupsBoard    { cohortId } -> board data (shape in src/astro/admin-v2/groups.api.js)          groups or people
//   cohortGroupsSave     { cohortId, changes: [{ groupId, memberUids, facilitatorUids, version }] } -> { versions }
//   cohortGroupsSuggest  { cohortId, trackId } -> board data; E19 again, auto.suggestGroups not Off            groups
//   cohortGroupsPublish  { cohortId, trackId, typedTrackName, sizesConfirmed, clashesConfirmed } -> { undoToken, seconds }
//                        the guards of LOGIC 2.6, then E20 held for undo.seconds                        groups + approve
//   cohortGroupsUndo     { cohortId, undoToken } -> { ok: true } | { ok: false, reason: 'too-late' }      the T16 cancel
//   cohortNotPlacedAction { cohortId, uid, action: 'closest' | 'moreHours' | 'nextCohort', groupId? } -> { ok: true }
//
// Records (stage 1 shapes, shared/schemas/cohort.js; see INTEGRATION-G7.md for the two fields this adds):
//   groups/{id}          Suggested groups are made and replaced here (E19); version + 1 on every change (LOGIC 4.4).
//                        Ids are made from the cohort, track, suggestion run and label, so a stale save never lands on
//                        a new group that reuses an old id.
//   groupTracks/{cohortId}--{trackId}   server only: { cohortId, trackId, suggestRun, version, publish: { seq, status
//                        (held, done, cancelled, failed), holdId, groupIds, by, at } }. One publish of a track at a time.
//   sessions/{groupId}-s{n}  made at publish (LOGIC 2.7: (none) -> Scheduled at E21), one per session of the series.
//   members/{cohortId}_{uid}  Confirmed -> Placed or NotPlaced (participants), Confirmed -> Assigned or Pool
//                        (facilitators) at publish, through canMove on the shared tables.
//   outbox/{dedupeKey}   the "Your group" emails (E20a) and the "mark more hours" ask, written once (LOGIC 3.3 rule 4).
//   events/{id}          one entry per change, through T02's writeEvent, in the same transaction as the change.
//
// Times: every instant is UTC milliseconds; times people read are made by the email templates (T22) in their zone.
// No date, zone or cohort id is written in this file: the anchors come from the cohort record through getSetting.
// Nothing here talks to Google, Slack or a mail server: those are the injected services and the outbox.

import { createHash } from 'node:crypto';
// shared/ is copied into firebase/functions/shared/ by tools/bundle-shared.mjs (never edit the copy)
import * as G from '../../shared/logic/grouping.js';
import { canMove, facilitator as facilitatorTable, group as groupTable, participant as participantTable } from '../../shared/logic/index.js';
import { GROUP, MEMBER, V2_PATTERNS } from '../../shared/schemas/cohort-limits.js';
import { powersIn } from '../../shared/schemas/cohort.js';
import { getSetting as sharedGetSetting } from '../../shared/settings.js';
import { checkinDeadlineAt } from '../../shared/time.js';
import { automationMode, MODE, PermanentError, testModeOn } from './jobs.js';
import { dedupeKey, jobKey } from './keys.js';
import { defaultQueueMail, NotPlacedError } from './notplaced.js';
import { cohortOpen, defaultTwoStep } from './team.js';
import { holdIdFor } from './undo.js';
import { resolveAnchor } from './waitlist.js';

// ---------- names ----------

export const KIND = 'groups.publish'; // the undo hold kind (T16 executor)
export const TRACKS = 'groupTracks';
export const JOB = Object.freeze({ publish: 'groupsPublish', calendar: 'groupsCalendar', announce: 'groupsAnnounce', notPlaced: 'groupsNotPlaced' });
// the T21 job for a group's channel at publish (slackJobs in slack.js)
export const SLACK_JOB = 'slackPublish';
export const TEMPLATES = Object.freeze({ group: 'groupAnnounced', moreHours: 'moreHours' }); // outbox templateKey (T19 names)
export const GROUP_PATH = '/account/group';
export const HOURS_PATH = '/account/confirm';
// participant records that hold or need a seat (LOGIC 2.4), and facilitator records that can lead (LOGIC 2.5); the
// same lists as the screen (groups.model.js), so the server checks what the screen shows
export const SEATED = Object.freeze(['Confirmed', 'NotPlaced', 'Placed', 'OnTrack', 'AtRisk']);
// DetailsComplete is not here: publish moves only Confirmed to Assigned (LOGIC 2.5), so a lead who has not sent free
// hours would stay stuck (REVIEW-CODE-3 L1). groups.model.js should drop it too.
export const LEADING = Object.freeze(['Confirmed', 'Assigned', 'Pool', 'Active']);
const OPEN_HOLD = new Set(['held', 'running']);
const CHUNK = 100; // member updates per transaction (two writes each, under Firestore's 500)
const MAX_CHANGES = 40;

const ID_RE = new RegExp(V2_PATTERNS.ID);
const UID_RE = new RegExp(V2_PATTERNS.UID);
const TRACK_RE = new RegExp(V2_PATTERNS.TRACK_ID);

export class GroupsError extends Error {
  // code: an HttpsError code; reason: a short key for the screen; the message is plain words the screen may show
  constructor(code, reason, message, extra = {}) {
    super(message);
    this.name = 'GroupsError';
    this.code = code;
    this.reason = reason;
    Object.assign(this, extra);
  }
}

export const MESSAGES = {
  'sign-in': 'Sign in first.',
  'verify-email': 'Verify your email first.',
  'bad-request': 'Something in the request is not right.',
  'no-cohort': 'That cohort does not exist.',
  'no-dates': 'Set the cohort dates first: the first week is not known yet.',
  'no-zone': 'Set the home time zone first.',
  'no-track': 'That track does not exist in this cohort.',
  'not-permitted': 'This needs the Groups power for this cohort.',
  'not-permitted-publish': 'Publishing needs the Groups and Approve powers.',
  'two-step': 'Turn on 2-step sign-in first.',
  'access-ended': "This cohort's team access has ended.",
  conflict: 'You are in these groups yourself. Someone else on the team must decide this.',
  'unknown-group': 'That group is gone. The page has the latest groups now.',
  aborted: 'Someone else changed these groups just now. The page shows the latest.',
  published: 'These groups are published. Changes now are switches and placements, on the People page.',
  'other-track': 'Groups keep one track. Move people only between groups of their own track.',
  'not-on-board': 'That person is not on the board.',
  twice: 'A person can be in one group only.',
  full: 'That group is full.',
  'two-facilitators': 'A group has at most two facilitators.',
  publishing: 'These groups are being published. Wait for the Undo time to end.',
  'suggest-off': 'Suggested groups are turned Off for this track.',
  'nothing-to-publish': 'There are no suggested groups to publish in this track.',
  'before-deadline': 'Publishing opens after the confirm deadline.',
  facilitators: 'Each group needs one or two facilitators, with no two of their groups at the same time.',
  size: 'Confirm the group sizes first.',
  clashes: 'Confirm the clashes first.',
  'no-time': 'Every group needs a time.',
  people: 'Someone in these groups is no longer on the board. Reload the page.',
  'track-name': 'Type the track name to publish.',
  'unknown-hold': 'That publish is not known.',
  'next-cohort-off': 'Moving people to the next cohort is turned Off.',
  'no-group-fits': 'No group of their track has a seat.',
  'not-wired': 'That action is not set up yet.',
  'wrong-state': 'This person can not be placed from here.',
};

const fail = (code, reason, extra) => {
  throw new GroupsError(code, reason, MESSAGES[reason] || MESSAGES['bad-request'], extra);
};

// ---------- small pure helpers (exported for the tests) ----------

export function ms(v) {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v instanceof Date) return v.getTime();
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v === 'string') {
    const n = Date.parse(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

const sha = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
export const trackDocId = (cohortId, trackId) => `${cohortId}--${trackId}`;
export const groupIdFor = (cohortId, trackId, run, label) => `grp-${sha(`${cohortId}|${trackId}|${run}|${label}`).slice(0, 24)}`;
export const sessionIdFor = (groupId, n) => `${groupId}-s${n}`;
export const memberIdOf = (cohortId, uid) => `${cohortId}_${uid}`;
export const trackOf = (cohort, trackId) => (Array.isArray(cohort?.tracks) ? cohort.tracks.find((t) => t?.id === trackId) : null) || null;
const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || '';
const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

export const isParticipant = (m) => m?.role === 'participant' && SEATED.includes(m.status);
export const isFacilitator = (m) => m?.role === 'facilitator' && LEADING.includes(m.status);

// A list of uids from the request: strings of the UID pattern, no repeats, at most max
function uidList(v, max) {
  if (!Array.isArray(v) || v.length > max) fail('invalid-argument', 'bad-request');
  if (!v.every((u) => typeof u === 'string' && UID_RE.test(u)) || new Set(v).size !== v.length) fail('invalid-argument', 'bad-request');
  return [...v];
}

// The member records as grouping.js people (the same mapping as the screen, groups.model.js asInput)
export const personInput = (m) => ({
  id: m.uid,
  role: m.role,
  trackId: m.trackId,
  zone: m.tz,
  slots: Array.isArray(m.availability) ? m.availability : [],
  maxGroups: m.maxGroups,
  unavailableDates: m.unavailableDates,
});

// The publish guards of LOGIC 2.6 for one track, as the screen's publishPlan does them (groups.model.js), on the
// server's own records. Returns { ok, reason, groups: [{ id, ok, reason, check }] }.
export function planPublish({ cohort, trackId, groups, members, anchors, homeZone, now, actor, typedTrackName, sizesConfirmed, clashesConfirmed }) {
  const sizes = G.trackSizes(cohort, trackId);
  const trackName = trackOf(cohort, trackId)?.name;
  const ctx = G.prepareTrack({
    trackId,
    firstWeekStart: anchors.firstWeekStart,
    homeZone,
    sessionCount: sizes.sessionCount,
    sessionMinutes: sizes.sessionMinutes,
    people: members.filter((m) => m.trackId === trackId && (isParticipant(m) || isFacilitator(m))).map(personInput),
  });
  const mine = groups.filter((g) => g.trackId === trackId && ['Suggested', 'Published', 'Running'].includes(g.status));
  const others = mine.map((g) => ({ id: g.id, facilitatorIds: g.facilitatorUids, schedule: g.schedule }));
  const suggested = mine.filter((g) => g.status === 'Suggested');
  const seen = new Map();
  for (const g of mine) for (const u of [...g.memberUids, ...g.facilitatorUids]) seen.set(u, (seen.get(u) || 0) + (g.memberUids.includes(u) ? 1 : 0));
  const rows = suggested.map((g) => {
    if (!g.schedule) return { id: g.id, ok: false, reason: 'no-time' };
    const check = G.checkGroup(ctx, { key: g.id, trackId, memberIds: g.memberUids, facilitatorIds: g.facilitatorUids, schedule: g.schedule }, sizes, others);
    const c = {
      event: 'publish',
      actor,
      now,
      confirmDeadlineAt: anchors.confirmDeadlineAt,
      facilitatorCount: g.facilitatorUids.length,
      sizesInRange: check.sizeOk,
      sizeExceptionsConfirmed: sizesConfirmed === true,
      everyoneFree: check.everyoneFree,
      clashesConfirmed: clashesConfirmed === true,
      previewShown: true,
      trackName,
      typedTrackName: typeof typedTrackName === 'string' ? typedTrackName.trim() : undefined,
    };
    const facOk =
      !check.noFacilitator &&
      !check.tooManyFacilitators &&
      !check.facilitatorClashes.length &&
      !check.facilitatorOverLimit.length &&
      g.facilitatorUids.length <= sizes.facilitatorsPerGroup;
    const peopleOk = !check.wrongTrack.length && !check.wrongRole.length && g.memberUids.every((u) => seen.get(u) === 1);
    const capOk = g.memberUids.length <= (g.capacity ?? sizes.groupMax) + 1; // I41: one over capacity at most
    const ok = canMove(groupTable, 'Suggested', 'Published', c) && facOk && peopleOk && capOk;
    let reason = null;
    if (!ok) {
      if (!(actor?.admin === true || (actor?.powers?.includes('groups') && actor?.powers?.includes('approve')))) reason = 'not-permitted-publish';
      else if (!(typeof anchors.confirmDeadlineAt === 'number' && anchors.confirmDeadlineAt < now)) reason = 'before-deadline';
      else if (!peopleOk) reason = 'people';
      else if (!facOk) reason = 'facilitators';
      else if (!capOk || (!check.sizeOk && !c.sizeExceptionsConfirmed)) reason = 'size';
      else if (!check.everyoneFree && !c.clashesConfirmed) reason = 'clashes';
      else reason = 'track-name';
    }
    return { id: g.id, ok, reason, check };
  });
  const bad = rows.find((r) => !r.ok);
  return { ok: rows.length > 0 && !bad, reason: rows.length ? (bad?.reason ?? null) : 'nothing-to-publish', groups: rows, sizes, ctx };
}

// ---------- the service ----------

export function createGroups(deps = {}) {
  const {
    db,
    writeEvent, // T02: writeEvent(tx, { cohortId, type, actor, object, before, after, reason }, { db })
    notPlaced = null, // T19: createNotPlaced(...) -> { start, decide }
    calendar = null, // T20: createCalendarService(...) -> { publishSeries }
    isAdmin = async (auth) => auth?.token?.admin === true, // src/reminders.js isAdminCaller
    twoStep = defaultTwoStep, // team.js (T10)
    profilesOf = async () => new Map(), // (uids) -> Map uid -> { name, email, tz? } (Admin Auth getUsers in index.js)
    homeZoneOf = async (cohort) => cohort?.homeZone ?? null, // the org's home zone (LOGIC 1.1 Org.homeZone)
    queueMail = defaultQueueMail, // (tx, mail): the outbox, as T19 writes it
    getSetting = sharedGetSetting,
    now = () => Date.now(),
    stamp = (t) => new Date(t),
    slackJob = SLACK_JOB, // null: no Slack hand off
    docsJob = null, // E25 session docs: no task owns it yet (INTEGRATION-G7.md)
    // C32: after publish made the sessions, T24 and T25 arm each one (attendance.scheduleWindow, checkin.scheduleCheckin),
    // (sessionIds) => Promise; wire.js passes it. Idempotent there (keys carry the session version).
    onSessionsCreated = null,
    log = console,
  } = deps;
  if (!db || typeof writeEvent !== 'function') throw new TypeError('createGroups needs db and writeEvent');
  // undo (T16) and jobs (T04) are built with this module's executors and specs, so either may be given as a getter
  const undo = () => (typeof deps.undo === 'function' ? deps.undo() : deps.undo);
  const jobs = () => (typeof deps.jobs === 'function' ? deps.jobs() : deps.jobs);

  const ref = {
    cohort: (id) => db.collection('cohorts').doc(id),
    group: (id) => db.collection('groups').doc(id),
    member: (id) => db.collection('members').doc(id),
    session: (id) => db.collection('sessions').doc(id),
    track: (cohortId, trackId) => db.collection(TRACKS).doc(trackDocId(cohortId, trackId)),
    hold: (id) => db.collection('undoHolds').doc(id),
    outbox: (id) => db.collection('outbox').doc(id),
    staff: (uid) => db.collection('staff').doc(uid),
  };
  const data = (snap) => (snap?.exists ? { id: snap.id, ...snap.data() } : null);
  const event = (tx, input) => writeEvent(tx, input, { db });
  const actorOfEvent = (a) => (a?.system ? 'system' : { uid: a.uid, role: a.admin ? 'admin' : 'operator', ...(a.admin ? {} : { power: a.power || 'groups' }) });

  // ----- reads -----

  async function readCohort(cohortId) {
    const c = data(await ref.cohort(cohortId).get());
    if (!c) fail('not-found', 'no-cohort');
    return c;
  }
  const listOf = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const normGroup = (g) => ({ ...g, memberUids: g.memberUids || [], facilitatorUids: g.facilitatorUids || [], version: g.version ?? 0 });
  async function readGroups(cohortId) {
    return listOf(await db.collection('groups').where('cohortId', '==', cohortId).get()).map(normGroup);
  }
  async function readMembers(cohortId) {
    return listOf(await db.collection('members').where('cohortId', '==', cohortId).get()).filter((m) => !MEMBER.closedStatuses.includes(m.status));
  }

  async function datesOf(cohort) {
    const homeZone = await homeZoneOf(cohort);
    if (!homeZone) fail('failed-precondition', 'no-zone');
    const anchors = {
      firstWeekStart: resolveAnchor(cohort, null, 'cohort.firstWeekStart', homeZone),
      confirmDeadlineAt: resolveAnchor(cohort, null, 'cohort.confirmDeadlineAt', homeZone),
      publishAt: resolveAnchor(cohort, null, 'cohort.publishAt', homeZone),
    };
    if (anchors.firstWeekStart == null) fail('failed-precondition', 'no-dates');
    return { homeZone, anchors };
  }

  // A publish of the track is waiting out its Undo time (or running): the track doc says held and the hold agrees
  async function publishingOf(cohortId, trackId) {
    const t = data(await ref.track(cohortId, trackId).get());
    if (t?.publish?.status !== 'held' || !t.publish.holdId) return null;
    const h = data(await ref.hold(t.publish.holdId).get());
    return h && OPEN_HOLD.has(h.status) ? { ...t.publish, hold: h } : null;
  }

  // ----- who is calling (LOGIC 4.2 has(); the same checks as team.js) -----

  async function actorFor(auth, cohortId, cohort) {
    if (!auth?.uid) fail('unauthenticated', 'sign-in');
    if (auth.token?.email_verified !== true) fail('permission-denied', 'verify-email');
    const admin = (await isAdmin(auth)) === true;
    const staff = admin ? null : data(await ref.staff(auth.uid).get());
    const powers = admin ? [] : powersIn(staff, cohortId);
    const two = twoStep(auth) === true;
    const open = cohortOpen(cohort, now());
    const has = (p) => admin || (two && open && powers.includes(p));
    return { uid: auth.uid, admin, powers, twoStep: two, open, has, role: admin ? 'admin' : 'operator' };
  }
  function need(actor, ...powers) {
    if (powers.every((p) => actor.has(p))) return;
    if (!actor.admin && !actor.twoStep && powers.every((p) => actor.powers.includes(p))) fail('permission-denied', 'two-step');
    if (!actor.admin && !actor.open && powers.every((p) => actor.powers.includes(p))) fail('permission-denied', 'access-ended');
    fail('permission-denied', powers.includes('approve') ? 'not-permitted-publish' : 'not-permitted');
  }
  // LOGIC 4.2: any team action needs not conflict(p, x); the person is in these groups themselves
  const conflict = (actor, uids) => {
    if (!actor.admin && uids.includes(actor.uid)) fail('permission-denied', 'conflict');
  };

  // ----- the board -----

  async function boardFor(actor, cohortId, cohort) {
    const [{ homeZone, anchors }, members, groups] = await Promise.all([datesOf(cohort), readMembers(cohortId), readGroups(cohortId)]);
    const uids = [...new Set([actor.uid, ...members.map((m) => m.uid)])];
    const profiles = (await profilesOf(uids)) || new Map();
    const me = profiles.get(actor.uid) || {};
    const t = now();
    const tracks = Array.isArray(cohort.tracks) ? cohort.tracks : [];
    const publishing = new Map();
    for (const tr of tracks) {
      const p = await publishingOf(cohortId, tr.id);
      if (p) for (const id of p.groupIds || []) publishing.set(id, p.holdId);
    }
    const people = members
      .filter((m) => m.role === 'participant' || m.role === 'facilitator')
      .map((m) => ({
        uid: m.uid,
        name: String(profiles.get(m.uid)?.name || ''),
        role: m.role,
        trackId: m.trackId ?? null,
        status: m.status,
        tz: m.tz ?? null,
        availability: Array.isArray(m.availability) ? m.availability : [],
        ...(Number.isInteger(m.maxGroups) ? { maxGroups: m.maxGroups } : {}),
        ...(Array.isArray(m.unavailableDates) ? { unavailableDates: m.unavailableDates } : {}),
      }))
      .sort((a, b) => (a.uid < b.uid ? -1 : 1));
    const out = groups
      .filter((g) => ['Suggested', 'Published', 'Running'].includes(g.status))
      .map((g) => ({
        id: g.id,
        trackId: g.trackId,
        name: g.name,
        // a held publish shows as published (the Undo is still open; an undo reloads the board)
        status: publishing.has(g.id) && g.status === 'Suggested' ? 'Published' : g.status,
        ...(publishing.has(g.id) ? { publishing: true } : {}),
        facilitatorUids: g.facilitatorUids,
        memberUids: g.memberUids,
        capacity: g.capacity,
        schedule: g.schedule ?? null,
        version: g.version,
      }))
      .sort((a, b) => (a.trackId === b.trackId ? (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) : a.trackId < b.trackId ? -1 : 1));
    return {
      cohort: {
        id: cohortId,
        name: cohort.name ?? cohortId,
        system: cohort.system,
        tracks,
        sessionLengthMin: cohort.sessionLengthMin,
        sessionCount: cohort.sessionCount,
        settings: cohort.settings ?? { windows: {}, automations: {} },
      },
      homeZone,
      anchors,
      now: t,
      me: { uid: actor.uid, name: String(me.name || ''), zone: me.tz || homeZone, admin: actor.admin, powers: actor.powers },
      testMode: testModeOn(cohort, null),
      counts: { accepted: members.filter((m) => m.role === 'participant').length },
      people,
      groups: out,
    };
  }

  async function board(auth, { cohortId }) {
    const cohort = await readCohort(cohortId);
    const actor = await actorFor(auth, cohortId, cohort);
    if (!actor.has('groups') && !actor.has('people')) need(actor, actor.powers.includes('people') ? 'people' : 'groups');
    return boardFor(actor, cohortId, cohort);
  }

  // ----- save (Suggested -> Suggested: the team drags a person or a time) -----

  async function save(auth, { cohortId, changes }) {
    if (!Array.isArray(changes) || !changes.length || changes.length > MAX_CHANGES) fail('invalid-argument', 'bad-request');
    const asked = changes.map((c) => {
      if (!c || typeof c.groupId !== 'string' || !ID_RE.test(c.groupId) || !Number.isSafeInteger(c.version)) fail('invalid-argument', 'bad-request');
      return { groupId: c.groupId, memberUids: uidList(c.memberUids, GROUP.maxMembers), facilitatorUids: uidList(c.facilitatorUids, GROUP.maxFacilitators + 1), version: c.version };
    });
    if (new Set(asked.map((c) => c.groupId)).size !== asked.length) fail('invalid-argument', 'bad-request');
    const cohort = await readCohort(cohortId);
    const actor = await actorFor(auth, cohortId, cohort);
    need(actor, 'groups');
    const members = await readMembers(cohortId);
    const byUid = new Map(members.map((m) => [m.uid, m]));
    const t = now();

    const out = await db.runTransaction(async (tx) => {
      const rows = [];
      for (const c of asked) rows.push({ c, g: data(await tx.get(ref.group(c.groupId))) });
      for (const { g } of rows) if (!g || g.cohortId !== cohortId) fail('not-found', 'unknown-group');
      const trackId = rows[0].g.trackId;
      if (rows.some(({ g }) => g.trackId !== trackId)) fail('failed-precondition', 'other-track');
      if (rows.some(({ g }) => g.status !== 'Suggested')) fail('failed-precondition', 'published');
      if (rows.some(({ c, g }) => (g.version ?? 0) !== c.version)) fail('aborted', 'aborted');
      const track = data(await tx.get(ref.track(cohortId, trackId)));
      if (track?.publish?.status === 'held') {
        const h = data(await tx.get(ref.hold(track.publish.holdId)));
        if (h && OPEN_HOLD.has(h.status)) fail('failed-precondition', 'publishing');
      }
      // the other groups of the track, for "one group per person"
      const all = (await tx.get(db.collection('groups').where('cohortId', '==', cohortId))).docs.map((d) => normGroup({ id: d.id, ...d.data() }));
      const after = new Map(all.filter((g) => g.trackId === trackId && g.status !== 'Merged').map((g) => [g.id, g]));
      for (const { c, g } of rows) {
        conflict(actor, [...(g.memberUids || []), ...(g.facilitatorUids || []), ...c.memberUids, ...c.facilitatorUids]);
        for (const u of c.memberUids) {
          const m = byUid.get(u);
          if (!m || !isParticipant(m)) fail('failed-precondition', 'not-on-board');
          if (m.trackId !== trackId) fail('failed-precondition', 'other-track');
        }
        for (const u of c.facilitatorUids) {
          const m = byUid.get(u);
          if (!m || !isFacilitator(m)) fail('failed-precondition', 'not-on-board');
          if (m.trackId !== trackId) fail('failed-precondition', 'other-track');
        }
        if (c.facilitatorUids.length > GROUP.maxFacilitators) fail('failed-precondition', 'two-facilitators');
        if (c.memberUids.length > (g.capacity ?? GROUP.capacity.max) + 1) fail('failed-precondition', 'full');
        after.set(g.id, { ...after.get(g.id), memberUids: c.memberUids, facilitatorUids: c.facilitatorUids });
      }
      const count = new Map();
      for (const g of after.values()) for (const u of g.memberUids) count.set(u, (count.get(u) || 0) + 1);
      if ([...count.values()].some((n) => n > 1)) fail('failed-precondition', 'twice');

      const versions = {};
      for (const { c, g } of rows) {
        const changed = !sameList(g.memberUids || [], c.memberUids) || !sameList(g.facilitatorUids || [], c.facilitatorUids);
        if (!changed) {
          versions[g.id] = g.version ?? 0;
          continue;
        }
        const version = (g.version ?? 0) + 1;
        tx.set(ref.group(g.id), { memberUids: c.memberUids, facilitatorUids: c.facilitatorUids, version, updatedAt: stamp(t) }, { merge: true });
        event(tx, {
          cohortId,
          type: 'group.edit',
          actor: actorOfEvent(actor),
          object: `groups/${g.id}`,
          before: { memberUids: g.memberUids || [], facilitatorUids: g.facilitatorUids || [], version: g.version ?? 0 },
          after: { memberUids: c.memberUids, facilitatorUids: c.facilitatorUids, version },
        });
        versions[g.id] = version;
      }
      return { versions, trackId, after: [...after.values()] };
    });

    // the clashes the screen shows at once (grouping.checkGroup run again on the saved groups); they never block a save
    let issues = {};
    try {
      const { homeZone, anchors } = await datesOf(cohort);
      const sizes = G.trackSizes(cohort, out.trackId);
      const ctx = G.prepareTrack({
        trackId: out.trackId,
        firstWeekStart: anchors.firstWeekStart,
        homeZone,
        sessionCount: sizes.sessionCount,
        sessionMinutes: sizes.sessionMinutes,
        people: members.filter((m) => m.trackId === out.trackId && (isParticipant(m) || isFacilitator(m))).map(personInput),
      });
      const others = out.after.map((g) => ({ id: g.id, facilitatorIds: g.facilitatorUids, schedule: g.schedule }));
      for (const id of Object.keys(out.versions)) {
        const g = out.after.find((x) => x.id === id);
        if (!g?.schedule) continue;
        const r = G.checkGroup(ctx, { key: id, trackId: out.trackId, memberIds: g.memberUids, facilitatorIds: g.facilitatorUids, schedule: g.schedule }, sizes, others);
        issues[id] = { ok: r.ok, sizeOk: r.sizeOk, notFree: r.notFree, facilitatorClashes: r.facilitatorClashes, facilitatorOverLimit: r.facilitatorOverLimit };
      }
    } catch (e) {
      log.warn?.(`groups: clash check after save failed: ${e?.message}`);
      issues = {};
    }
    return { versions: out.versions, issues };
  }

  // ----- suggest (E19 again for one track) -----

  async function suggest(auth, { cohortId, trackId }) {
    const cohort = await readCohort(cohortId);
    const actor = await actorFor(auth, cohortId, cohort);
    need(actor, 'groups');
    if (!trackOf(cohort, trackId)) fail('not-found', 'no-track');
    if (automationMode(cohort, trackId, 'auto.suggestGroups', getSetting) === MODE.OFF) fail('failed-precondition', 'suggest-off');
    await runSuggestion(cohortId, cohort, trackId, actor);
    return boardFor(actor, cohortId, cohort);
  }

  // Replace the track's Suggested groups with grouping.suggestGroups; Published and Running groups are kept (their
  // members are not suggested again, their facilitators keep them). Also the body of a system E19 run.
  async function runSuggestion(cohortId, cohort, trackId, actor = { system: true }) {
    const { homeZone, anchors } = await datesOf(cohort);
    const members = await readMembers(cohortId);
    const sizes = G.trackSizes(cohort, trackId);
    const t = now();
    return db.runTransaction(async (tx) => {
      const track = data(await tx.get(ref.track(cohortId, trackId)));
      if (track?.publish?.status === 'held') {
        const h = data(await tx.get(ref.hold(track.publish.holdId)));
        if (h && OPEN_HOLD.has(h.status)) fail('failed-precondition', 'publishing');
      }
      const all = (await tx.get(db.collection('groups').where('cohortId', '==', cohortId))).docs.map((d) => normGroup({ id: d.id, ...d.data() }));
      const mine = all.filter((g) => g.trackId === trackId);
      const kept = mine.filter((g) => ['Published', 'Running'].includes(g.status));
      const old = mine.filter((g) => g.status === 'Suggested');
      const ctx = G.prepareTrack({
        trackId,
        firstWeekStart: anchors.firstWeekStart,
        homeZone,
        sessionCount: sizes.sessionCount,
        sessionMinutes: sizes.sessionMinutes,
        people: members.filter((m) => m.trackId === trackId && (isParticipant(m) || isFacilitator(m))).map(personInput),
        existingGroups: kept.map((g) => ({
          id: g.id,
          label: String(g.name || '').replace(/^Group /, ''),
          trackId,
          memberIds: g.memberUids,
          facilitatorIds: g.facilitatorUids,
          schedule: g.schedule,
        })),
      });
      const res = G.suggestGroups(ctx, sizes);
      const run = (track?.suggestRun ?? 0) + 1;
      const capacity = Math.min(GROUP.capacity.max, sizes.groupMax);
      const ev = actor.system ? 'system' : actorOfEvent(actor);
      for (const g of old) {
        tx.delete(ref.group(g.id));
        event(tx, { cohortId, type: 'group.suggestReplaced', actor: ev, object: `groups/${g.id}`, before: { status: 'Suggested', memberUids: g.memberUids, facilitatorUids: g.facilitatorUids }, after: null });
      }
      const made = [];
      for (const s of res.groups) {
        const id = groupIdFor(cohortId, trackId, run, s.label);
        const doc = {
          cohortId,
          trackId,
          name: `Group ${s.label}`.slice(0, GROUP.name.max),
          status: 'Suggested',
          facilitatorUids: [...s.facilitatorIds],
          memberUids: [...s.memberIds],
          capacity,
          schedule: s.schedule,
          version: 1,
          createdAt: stamp(t),
          updatedAt: stamp(t),
        };
        tx.set(ref.group(id), doc);
        event(tx, { cohortId, type: 'group.suggest', actor: ev, object: `groups/${id}`, before: null, after: { status: 'Suggested', memberUids: doc.memberUids, facilitatorUids: doc.facilitatorUids, schedule: doc.schedule } });
        made.push(id);
      }
      tx.set(ref.track(cohortId, trackId), { cohortId, trackId, suggestRun: run, version: (track?.version ?? 0) + 1, updatedAt: stamp(t) }, { merge: true });
      return { run, groupIds: made, notPlaced: res.notPlaced.map((n) => n.id), problems: res.problems };
    });
  }

  // ----- publish (E20, held behind the Undo) -----

  async function publish(auth, { cohortId, trackId, typedTrackName, sizesConfirmed, clashesConfirmed }) {
    const cohort = await readCohort(cohortId);
    const actor = await actorFor(auth, cohortId, cohort);
    need(actor, 'groups', 'approve');
    if (!trackOf(cohort, trackId)) fail('not-found', 'no-track');
    const service = undo();
    if (!service || typeof service.hold !== 'function') fail('failed-precondition', 'not-wired');
    const [{ homeZone, anchors }, members, groups] = await Promise.all([datesOf(cohort), readMembers(cohortId), readGroups(cohortId)]);
    const t = now();
    const plan = planPublish({ cohort, trackId, groups, members, anchors, homeZone, now: t, actor, typedTrackName, sizesConfirmed, clashesConfirmed });
    const suggested = groups.filter((g) => g.trackId === trackId && g.status === 'Suggested');
    conflict(actor, suggested.flatMap((g) => [...g.memberUids, ...g.facilitatorUids]));
    if (!plan.ok) fail('failed-precondition', plan.reason, { groups: plan.groups.map(({ id, ok, reason }) => ({ id, ok, reason })) });

    // one publish of the track at a time; the seq makes a new hold after an Undo (the same job key is the same hold)
    const started = await db.runTransaction(async (tx) => {
      const track = data(await tx.get(ref.track(cohortId, trackId)));
      if (track?.publish?.status === 'held') {
        const h = data(await tx.get(ref.hold(track.publish.holdId)));
        if (h && OPEN_HOLD.has(h.status)) return { existing: track.publish };
      }
      for (const g of suggested) {
        const now2 = data(await tx.get(ref.group(g.id)));
        if (!now2 || now2.status !== 'Suggested' || (now2.version ?? 0) !== g.version) fail('aborted', 'aborted');
      }
      const seq = (track?.publish?.seq ?? 0) + 1;
      const key = jobKey(trackDocId(cohortId, trackId), JOB.publish, seq);
      const publishRec = { seq, status: 'held', holdId: holdIdFor(key), jobKey: key, groupIds: suggested.map((g) => g.id), by: actor.uid, at: stamp(t) };
      tx.set(ref.track(cohortId, trackId), { cohortId, trackId, publish: publishRec, version: (track?.version ?? 0) + 1, updatedAt: stamp(t) }, { merge: true });
      event(tx, {
        cohortId,
        type: 'groups.publishHeld',
        actor: actorOfEvent({ ...actor, power: 'approve' }),
        object: `${TRACKS}/${trackDocId(cohortId, trackId)}`,
        before: { publish: track?.publish?.status ?? null },
        after: { publish: 'held', seq, groups: publishRec.groupIds.length },
        reason: [sizesConfirmed === true ? 'sizes confirmed' : '', clashesConfirmed === true ? 'clashes confirmed' : ''].filter(Boolean).join(', ') || undefined,
      });
      return { publishRec };
    });
    if (started.existing) {
      if (started.existing.by !== actor.uid && !actor.admin) fail('failed-precondition', 'publishing');
      const h = data(await ref.hold(started.existing.holdId).get());
      return { undoToken: started.existing.holdId, seconds: Math.max(0, Math.ceil(((ms(h?.runAt) ?? t) - t) / 1000)) };
    }
    const rec = started.publishRec;
    let held;
    try {
      held = await service.hold({
        cohort: { id: cohortId, ...cohort },
        trackId,
        actor: { uid: actor.uid, role: actor.role },
        kind: KIND,
        objectRef: `${TRACKS}/${trackDocId(cohortId, trackId)}`,
        payload: {
          cohortId,
          trackId,
          seq: rec.seq,
          groups: suggested.map((g) => ({ id: g.id, version: g.version })),
          actor: { uid: actor.uid, admin: actor.admin },
          sizesConfirmed: sizesConfirmed === true,
          clashesConfirmed: clashesConfirmed === true,
        },
        jobKey: rec.jobKey,
        automation: null, // the team pressed Publish: that is the approval; nothing to re-check while it is held
        reason: `Publish ${trackOf(cohort, trackId).name}`,
      });
    } catch (e) {
      await setPublish(cohortId, trackId, rec.seq, 'failed', { uid: actor.uid, admin: actor.admin }, String(e?.message || e).slice(0, 200));
      throw e;
    }
    return { undoToken: held.holdId, seconds: held.secondsLeft ?? held.seconds };
  }

  async function setPublish(cohortId, trackId, seq, status, actor, reason) {
    await db.runTransaction(async (tx) => {
      const track = data(await tx.get(ref.track(cohortId, trackId)));
      if (!track?.publish || track.publish.seq !== seq || track.publish.status === status) return;
      tx.set(ref.track(cohortId, trackId), { publish: { ...track.publish, status }, version: (track.version ?? 0) + 1, updatedAt: stamp(now()) }, { merge: true });
      event(tx, {
        cohortId,
        type: `groups.publish${status[0].toUpperCase()}${status.slice(1)}`,
        actor: actor ? actorOfEvent(actor) : 'system',
        object: `${TRACKS}/${trackDocId(cohortId, trackId)}`,
        before: { publish: track.publish.status },
        after: { publish: status, seq },
        reason,
      });
    });
  }

  // ----- undo (the T16 cancel) -----

  async function undoPublish(auth, { cohortId, undoToken }) {
    if (typeof undoToken !== 'string' || !/^u[0-9a-f]{40}$/.test(undoToken)) fail('invalid-argument', 'unknown-hold');
    const cohort = await readCohort(cohortId);
    const actor = await actorFor(auth, cohortId, cohort);
    const h = data(await ref.hold(undoToken).get());
    if (!h || h.kind !== KIND || h.cohortId !== cohortId) fail('not-found', 'unknown-hold');
    const service = undo();
    if (!service || typeof service.cancel !== 'function') fail('failed-precondition', 'not-wired');
    const r = await service.cancel({ holdId: undoToken, caller: { uid: actor.uid, isAdmin: actor.admin } });
    if (!r.ok) return { ok: false, reason: r.reason || 'too-late' };
    await setPublish(cohortId, h.trackId, h.payload?.seq, 'cancelled', actor, 'Undo');
    return { ok: true };
  }

  // ----- the held action: the undo service runs it when the Undo time is over -----

  async function executePublish(job) {
    const p = job.payload || {};
    const { cohortId, trackId, seq } = p;
    const actor = p.actor?.uid ? { uid: p.actor.uid, admin: p.actor.admin === true, power: 'approve' } : { system: true };
    const ev = actor.system ? 'system' : actorOfEvent(actor);
    const cohort = await readCohort(cohortId);
    const { homeZone, anchors } = await datesOf(cohort);
    const sizes = G.trackSizes(cohort, trackId);
    const track = data(await ref.track(cohortId, trackId).get());
    if (!track?.publish || track.publish.seq !== seq || track.publish.status === 'cancelled') return { published: 0, reason: 'stale' };
    const wanted = new Map((p.groups || []).map((g) => [g.id, g.version]));

    // every group still as it was held (saves are refused while a publish is held, so this only catches the odd race)
    for (const [id, v] of wanted) {
      const g = data(await ref.group(id).get());
      const fine = g && ((g.status === 'Suggested' && (g.version ?? 0) === v) || (g.status === 'Published' && (g.version ?? 0) === v + 1));
      if (!fine) {
        await setPublish(cohortId, trackId, seq, 'failed', null, 'a group changed while the publish was held');
        return { published: 0, reason: 'changed' };
      }
    }

    // 1. each group Published with its sessions (one transaction per group, so a long series stays under the limits)
    const windowHours = getSetting(cohort, trackId, 'feedback.windowHours');
    const deadlineHours = getSetting(cohort, trackId, 'checkin.deadlineHours');
    const range = { firstWeekStart: anchors.firstWeekStart, homeZone, sessionCount: sizes.sessionCount };
    const t = now();
    const published = [];
    for (const [id, v] of wanted) {
      const out = await db.runTransaction(async (tx) => {
        const g = normGroup(data(await tx.get(ref.group(id))));
        const starts = G.seriesStarts(g.schedule, range);
        const sessionIds = starts.map((_, i) => sessionIdFor(id, i + 1));
        if (g.status === 'Published') return { ...g, sessionIds }; // done on an earlier try
        const minutes = g.schedule.durationMin ?? sizes.sessionMinutes;
        const version = v + 1;
        tx.set(ref.group(id), { status: 'Published', version, updatedAt: stamp(t) }, { merge: true });
        event(tx, { cohortId, type: 'group.publish', actor: ev, object: `groups/${id}`, before: { status: 'Suggested', version: v }, after: { status: 'Published', version } });
        starts.forEach((startAt, i) => {
          const sid = sessionIdFor(id, i + 1);
          tx.set(ref.session(sid), {
            cohortId,
            groupId: id,
            trackId,
            number: i + 1,
            startsAt: stamp(startAt),
            durationMin: minutes,
            status: 'Scheduled',
            version: 1,
            checkInDeadlineAt: stamp(checkinDeadlineAt({ startAt, windowHours, deadlineHours })),
            createdAt: stamp(t),
            updatedAt: stamp(t),
          });
          event(tx, { cohortId, type: 'session.scheduled', actor: 'system', object: `sessions/${sid}`, before: null, after: { status: 'Scheduled', number: i + 1, groupId: id } });
        });
        return { ...g, status: 'Published', version, sessionIds };
      });
      published.push(out);
    }

    // 2. people: participants Placed or NotPlaced, facilitators Assigned or Pool (LOGIC 2.4, 2.5; E20)
    const members = (await readMembers(cohortId)).filter((m) => m.trackId === trackId && m.status === 'Confirmed');
    const allGroups = (await readGroups(cohortId)).filter((g) => g.trackId === trackId && ['Published', 'Running'].includes(g.status));
    const seat = new Map();
    const leads = new Map();
    for (const g of allGroups) {
      for (const u of g.memberUids) seat.set(u, g);
      for (const u of g.facilitatorUids) leads.set(u, [...(leads.get(u) || []), g]);
    }
    const notPlacedIds = [];
    const counts = { placed: 0, notPlaced: 0, assigned: 0, pool: 0 };
    for (let i = 0; i < members.length; i += CHUNK) {
      const chunk = members.slice(i, i + CHUNK);
      await db.runTransaction(async (tx) => {
        const fresh = [];
        for (const m of chunk) fresh.push(data(await tx.get(ref.member(m.id))));
        for (const m of fresh) {
          if (!m || m.status !== 'Confirmed') continue; // moved on meanwhile, or done on an earlier try
          let to;
          let groupId = null;
          if (m.role === 'participant') {
            const g = seat.get(m.uid);
            const c = { event: 'publish', actor: { system: true }, sameTrack: g?.trackId === trackId, seatFree: !!g && g.memberUids.length <= (g.capacity ?? sizes.groupMax) + 1 };
            to = g && canMove(participantTable, 'Confirmed', 'Placed', c) ? 'Placed' : 'NotPlaced';
            groupId = to === 'Placed' ? g.id : null;
          } else if (m.role === 'facilitator') {
            const mine = leads.get(m.uid) || [];
            const c = { event: 'publish', actor: { system: true }, sameTrack: true, groupCount: mine.length, maxGroups: Number.isInteger(m.maxGroups) ? m.maxGroups : 1, overlap: false };
            to = mine.length && canMove(facilitatorTable, 'Confirmed', 'Assigned', c) ? 'Assigned' : 'Pool';
          } else continue;
          tx.set(ref.member(m.id), { status: to, ...(m.role === 'participant' ? { groupId } : {}), updatedAt: stamp(t) }, { merge: true });
          event(tx, {
            cohortId,
            type: to === 'Placed' ? 'member.placed' : to === 'NotPlaced' ? 'placement.notPlaced' : to === 'Assigned' ? 'facilitator.assigned' : 'facilitator.pool',
            actor: 'system',
            object: `members/${m.id}`,
            before: { status: 'Confirmed' },
            after: { status: to, ...(groupId ? { groupId } : {}) },
          });
          if (to === 'NotPlaced') notPlacedIds.push(m.id);
          counts[{ Placed: 'placed', NotPlaced: 'notPlaced', Assigned: 'assigned', Pool: 'pool' }[to]]++;
        }
      });
    }
    // the ones left NotPlaced on an earlier try still need their round
    for (const m of await readMembers(cohortId)) {
      if (m.trackId === trackId && m.role === 'participant' && m.status === 'NotPlaced' && !notPlacedIds.includes(m.id)) notPlacedIds.push(m.id);
    }
    await setPublish(cohortId, trackId, seq, 'done', actor.system ? null : actor, undefined);

    // 3. the hand offs, each a job with its own key (I42): calendar (E21), Slack (E70), "Your group" (E20a),
    //    docs (E25, when a task provides it), and the Not placed round (E23)
    const runner = jobs();
    const scheduled = [];
    const schedule = async (job, objectRef, version, extra = {}) => {
      if (!runner || typeof runner.schedule !== 'function') return;
      try {
        await runner.schedule({ job, objectRef, version, cohortId, trackId, runAt: t, data: extra });
        scheduled.push(`${job}:${objectRef}`);
      } catch (e) {
        log.warn?.(`groups: could not schedule ${job} for ${objectRef}: ${e?.message}`);
      }
    };
    if (!runner) log.warn?.('groups: no job runner, the publish hand offs were not scheduled');
    for (const g of published) {
      const o = `groups/${g.id}`;
      await schedule(JOB.calendar, o, g.version);
      if (slackJob) await schedule(slackJob, o, g.version);
      await schedule(JOB.announce, o, g.version);
      if (docsJob) await schedule(docsJob, o, g.version);
    }
    for (const id of notPlacedIds) await schedule(JOB.notPlaced, `members/${id}`, 0);
    // C32: the window, judge and check-in timers of every new session (a retry arms them again; they are keyed)
    const sessionIds = published.flatMap((g) => g.sessionIds || []);
    if (typeof onSessionsCreated === 'function' && sessionIds.length) {
      try {
        await onSessionsCreated(sessionIds);
      } catch (e) {
        log.warn?.(`groups: arming the session timers failed: ${e?.message}`);
      }
    }
    return { published: published.length, ...counts, scheduled: scheduled.length };
  }

  // ----- Not placed actions from the screen (E24a choices; LOGIC 4.3 "place Not placed") -----

  async function notPlacedAction(auth, { cohortId, uid, action, groupId = null }) {
    if (typeof uid !== 'string' || !UID_RE.test(uid)) fail('invalid-argument', 'bad-request');
    if (!['closest', 'moreHours', 'nextCohort'].includes(action)) fail('invalid-argument', 'bad-request');
    if (groupId != null && (typeof groupId !== 'string' || !ID_RE.test(groupId))) fail('invalid-argument', 'bad-request');
    const cohort = await readCohort(cohortId);
    const actor = await actorFor(auth, cohortId, cohort);
    need(actor, ...(action === 'closest' ? ['groups'] : ['groups', 'approve']));
    conflict(actor, [uid]);
    const memberId = memberIdOf(cohortId, uid);
    const member = data(await ref.member(memberId).get());
    if (!member || member.role !== 'participant' || member.cohortId !== cohortId) fail('not-found', 'not-on-board');
    const callNp = async (option, extra = {}) => {
      if (!notPlaced || typeof notPlaced.decide !== 'function') fail('failed-precondition', 'not-wired');
      try {
        return await notPlaced.decide({ auth, memberId, option, ...extra });
      } catch (e) {
        if (e instanceof NotPlacedError) throw new GroupsError(e.code, e.reason, MESSAGES[e.reason] || e.message || MESSAGES['bad-request']);
        throw e;
      }
    };

    if (action === 'closest') {
      const target = groupId ?? (await closestFor(cohort, member));
      if (!target) fail('failed-precondition', 'no-group-fits');
      const g = data(await ref.group(target).get());
      if (!g || g.cohortId !== cohortId) fail('not-found', 'unknown-group');
      if (g.trackId !== member.trackId) fail('failed-precondition', 'other-track');
      if (g.status === 'Suggested') {
        // before publish: one more member in a suggested group (the same as a drag on the screen)
        const all = await readGroups(cohortId);
        const from = all.find((x) => x.status === 'Suggested' && x.id !== g.id && x.memberUids.includes(uid));
        const changes = [{ groupId: g.id, memberUids: [...new Set([...(g.memberUids || []), uid])], facilitatorUids: g.facilitatorUids || [], version: g.version ?? 0 }];
        if (from) changes.push({ groupId: from.id, memberUids: from.memberUids.filter((u) => u !== uid), facilitatorUids: from.facilitatorUids, version: from.version });
        await save(auth, { cohortId, changes });
        return { ok: true, groupId: g.id };
      }
      // after publish: the T19 placement, which emails them their group and its time (E20a) and tells the facilitators
      if (member.status !== 'NotPlaced') fail('failed-precondition', 'wrong-state');
      await callNp('place', { groupId: g.id });
      return { ok: true, groupId: g.id };
    }

    if (action === 'moreHours') {
      // a Needs you item waiting (E24a): T19 answers it; otherwise a plain ask for more free hours
      if (member.status === 'NotPlaced' && notPlaced) {
        try {
          await callNp('askMoreHours');
          return { ok: true };
        } catch (e) {
          if (!['nothing-waiting', 'wrong-state'].includes(e?.reason)) throw e;
        }
      }
      const t = now();
      const day = Math.floor(t / 86400000); // at most one ask a day for one person
      const key = dedupeKey(TEMPLATES.moreHours, memberId, day);
      await db.runTransaction(async (tx) => {
        const there = await tx.get(ref.outbox(key));
        if (there.exists) return;
        queueMail(tx, {
          db,
          dedupeKey: key,
          template: TEMPLATES.moreHours,
          cohortId,
          toUid: uid,
          zone: member.tz ?? null,
          testMode: testModeOn(cohort, null),
          at: stamp(t),
          data: { link: `${HOURS_PATH}?cohort=${encodeURIComponent(cohortId)}` },
        });
        event(tx, { cohortId, type: 'placement.askMoreHours', actor: actorOfEvent(actor), object: `members/${memberId}`, before: null, after: { asked: true } });
      });
      return { ok: true };
    }

    // nextCohort (E43 start): auto.moveNextCohort decides whether it may start at all
    if (automationMode(cohort, member.trackId, 'auto.moveNextCohort', getSetting) === MODE.OFF) fail('failed-precondition', 'next-cohort-off');
    await callNp('nextCohort');
    return { ok: true };
  }

  // The group to add a Not placed person to: one they fit, else the one with a seat they are free for most weeks
  async function closestFor(cohort, member) {
    const { homeZone, anchors } = await datesOf(cohort);
    const members = await readMembers(member.cohortId);
    const groups = (await readGroups(member.cohortId)).filter((g) => g.trackId === member.trackId && ['Suggested', 'Published', 'Running'].includes(g.status));
    const sizes = G.trackSizes(cohort, member.trackId);
    const ctx = G.prepareTrack({
      trackId: member.trackId,
      firstWeekStart: anchors.firstWeekStart,
      homeZone,
      sessionCount: sizes.sessionCount,
      sessionMinutes: sizes.sessionMinutes,
      people: members.filter((m) => m.trackId === member.trackId && (isParticipant(m) || isFacilitator(m))).map(personInput),
    });
    const r = G.notPlacedOptions(
      ctx,
      member.uid,
      groups.filter((g) => g.schedule).map((g) => ({ id: g.id, trackId: g.trackId, memberIds: g.memberUids, schedule: g.schedule })),
      sizes,
    );
    return r.fitting[0]?.key ?? r.closest[0]?.key ?? null;
  }

  // ---------- job specs for the runner (T04 runner.register) ----------

  const readGroup = async (id) => {
    const g = data(await ref.group(id).get());
    if (!g) throw new PermanentError(`group ${id} not found`);
    return normGroup(g);
  };
  const sessionsOf = async (groupId) =>
    listOf(await db.collection('sessions').where('groupId', '==', groupId).get())
      .filter((s) => s.status !== 'Cancelled')
      .sort((a, b) => a.number - b.number);

  const jobSpecs = {
    // E21: the calendar series with its Meet link, members and facilitators as hidden guests (T20 publishSeries).
    // A rule, not an automation (auto.calendarSync is Locked). Test mode and dry run are T20's, through ctx.
    [JOB.calendar]: {
      provider: 'calendar',
      run: async (ctx) => calendarRun(ctx),
      plan: async (ctx) => calendarRun({ ...ctx, dryRun: true }),
    },
    // E20a: "Your group" to every member, once per member and group version (LOGIC 3.3 rule 4). Always (a rule).
    [JOB.announce]: {
      provider: 'email',
      run: async (ctx) => announceRun(ctx),
      plan: async (ctx) => announceRun({ ...ctx, dryRun: true }),
    },
    // E23: the Not placed round. T19 reads auto.notPlacedChoice itself (Automatic, Ask me first, Off), so the job
    // names no automation and the mode is never asked twice.
    [JOB.notPlaced]: {
      run: async (ctx) => {
        if (!notPlaced || typeof notPlaced.start !== 'function') throw new PermanentError('the Not placed flow is not wired');
        if (ctx.dryRun) return { would: 'start', memberId: ctx.objectId };
        try {
          return await notPlaced.start({ memberId: ctx.objectId, reason: 'publish' });
        } catch (e) {
          if (e instanceof NotPlacedError && ['wrong-state', 'not-participant'].includes(e.reason)) return { skipped: e.reason };
          throw e;
        }
      },
    },
  };

  async function calendarRun(ctx) {
    if (!calendar || typeof calendar.publishSeries !== 'function') throw new PermanentError('the calendar is not wired');
    const g = await readGroup(ctx.objectId);
    const sessions = await sessionsOf(g.id);
    if (!sessions.length) throw new PermanentError(`group ${g.id} has no sessions`);
    const profiles = (await profilesOf([...g.facilitatorUids, ...g.memberUids])) || new Map();
    const guest = (uid) => ({ uid, email: profiles.get(uid)?.email || '', name: profiles.get(uid)?.name || '' });
    const cohort = ctx.cohort || (await readCohort(g.cohortId));
    const res = await calendar.publishSeries({
      group: { id: g.id, cohortId: g.cohortId, name: g.name, schedule: g.schedule },
      sessions: sessions.map((s) => ({ sessionId: s.id, startAt: ms(s.startsAt) })),
      members: g.memberUids.map(guest).filter((x) => x.email),
      facilitators: g.facilitatorUids.map(guest).filter((x) => x.email),
      summary: `${cohort.name || g.cohortId} · ${g.name}`,
      ctx: { actor: 'system', reason: 'groups published', testMode: ctx.testMode, teamEmails: ctx.teamEmails, dryRun: ctx.dryRun },
    });
    if (!ctx.dryRun && res) {
      const cal = Object.fromEntries(['calendarId', 'eventId', 'meetLink', 'cohost'].filter((k) => typeof res[k] === 'string' && res[k]).map((k) => [k, res[k]]));
      if (Object.keys(cal).length) {
        await db.runTransaction(async (tx) => {
          const cur = data(await tx.get(ref.group(g.id)));
          const before = cur?.calendar || {};
          // no version bump: the calendar link is not something the team decides, and the other jobs keep their key
          tx.set(ref.group(g.id), { calendar: { ...before, ...cal }, updatedAt: stamp(now()) }, { merge: true });
          event(tx, { cohortId: g.cohortId, type: 'group.calendarLinked', actor: 'system', object: `groups/${g.id}`, before: { calendar: before }, after: { calendar: { ...before, ...cal } } });
        });
      }
    }
    return { groupId: g.id, eventId: res?.eventId ?? null, cohost: res?.cohost ?? null, dryRun: ctx.dryRun === true };
  }

  async function announceRun(ctx) {
    const g = await readGroup(ctx.objectId);
    const cohort = ctx.cohort || (await readCohort(g.cohortId));
    const sessions = await sessionsOf(g.id);
    const first = sessions[0];
    const profiles = (await profilesOf([...g.facilitatorUids, ...g.memberUids])) || new Map();
    const facilitators = g.facilitatorUids.map((u) => firstName(profiles.get(u)?.name)).filter(Boolean);
    const track = trackOf(cohort, g.trackId);
    const t = now();
    let sent = 0;
    let already = 0;
    for (const uid of g.memberUids) {
      const key = dedupeKey(TEMPLATES.group, g.id, ctx.version ?? g.version, uid);
      if (ctx.dryRun) {
        sent++;
        continue;
      }
      const m = data(await ref.member(memberIdOf(g.cohortId, uid)).get());
      if (!m || m.groupId !== g.id) continue; // moved on before the email went
      const wrote = await db.runTransaction(async (tx) => {
        if ((await tx.get(ref.outbox(key))).exists) return false;
        queueMail(tx, {
          db,
          dedupeKey: key,
          template: TEMPLATES.group,
          cohortId: g.cohortId,
          toUid: uid,
          zone: m.tz ?? null,
          testMode: ctx.testMode !== false,
          at: stamp(t),
          // facts for T22's cohort-group template; the template writes the times in the person's zone
          data: {
            groupName: g.name,
            facilitators,
            firstStartAt: first ? new Date(ms(first.startsAt)).toISOString() : null,
            sessionMinutes: g.schedule?.durationMin ?? first?.durationMin ?? null,
            groupZone: g.schedule?.tz ?? null,
            groupPath: `${GROUP_PATH}?cohort=${encodeURIComponent(g.cohortId)}`,
            cohortName: cohort.name ?? g.cohortId,
            trackName: track?.name ?? g.trackId,
            firstName: firstName(profiles.get(uid)?.name),
          },
        });
        return true;
      });
      if (wrote) sent++;
      else already++;
    }
    return { groupId: g.id, sent, already, dryRun: ctx.dryRun === true };
  }

  // ---------- callable bodies ----------

  const cohortArg = (d) => {
    const c = d?.cohortId;
    if (typeof c !== 'string' || !ID_RE.test(c)) fail('invalid-argument', 'bad-request');
    return c;
  };
  const trackArg = (d) => {
    const t = d?.trackId;
    if (typeof t !== 'string' || !TRACK_RE.test(t)) fail('invalid-argument', 'bad-request');
    return t;
  };
  const callables = {
    cohortGroupsBoard: async (req) => board(req?.auth, { cohortId: cohortArg(req?.data) }),
    cohortGroupsSave: async (req) => save(req?.auth, { cohortId: cohortArg(req?.data), changes: req?.data?.changes }),
    cohortGroupsSuggest: async (req) => suggest(req?.auth, { cohortId: cohortArg(req?.data), trackId: trackArg(req?.data) }),
    cohortGroupsPublish: async (req) => {
      const d = req?.data || {};
      if (d.typedTrackName != null && (typeof d.typedTrackName !== 'string' || d.typedTrackName.length > 200)) fail('invalid-argument', 'bad-request');
      return publish(req?.auth, {
        cohortId: cohortArg(d),
        trackId: trackArg(d),
        typedTrackName: d.typedTrackName,
        sizesConfirmed: d.sizesConfirmed === true,
        clashesConfirmed: d.clashesConfirmed === true,
      });
    },
    cohortGroupsUndo: async (req) => undoPublish(req?.auth, { cohortId: cohortArg(req?.data), undoToken: req?.data?.undoToken }),
    cohortNotPlacedAction: async (req) => {
      const d = req?.data || {};
      return notPlacedAction(req?.auth, { cohortId: cohortArg(d), uid: d.uid, action: d.action, groupId: d.groupId ?? null });
    },
  };

  return {
    board,
    save,
    suggest,
    runSuggestion,
    publish,
    undo: undoPublish,
    notPlacedAction,
    executePublish,
    executors: { [KIND]: executePublish },
    jobSpecs,
    callables,
  };
}
