// The weekly session email, the session reminder and the at risk (missed) email schedulers of the cohort system v2
// (release 2.11, task FX6). The simulation of a whole cohort found that templates existed but nothing sent them.
// LOGIC.md 3.1 rows 22, 23 and 36, 3.3 (zone, night rule, once only, test mode), 5.3 (session.weeklyEmail,
// session.reminderMinutes), 5.8 (a moved session), 2.4 (AtRisk has no email of its own: the missed email carries the
// "one more missed session" line), E37, E38, E46.
//
//   register(runner, deps)           registers the three job specs on the T04 runner (jobs.js)
//   jobSpecs(deps)                   { weeklyEmail, sessionReminder, atRiskEmail }: { run, plan, version, automation, ... }
//   scheduleSession(deps, id)        sets the timers of one session (call it when a session is created or moved)
//   onSessionWrite(deps, ev)         trigger body: sets them again when startsAt, version, status or group changed
//   sweepSessions(deps, o)           every Scheduled session starting soon (no timer is lost if a trigger was missed)
//   sweepAtRisk(deps, o)             missed marks whose email never went (the catch up for E46)
//   recipientsOf(...)                pure: who gets the mail for one session (members, visitors, facilitators)
//
// deps = { db, runner, mail, now?, getSetting?, org? }
//   db       Firestore-like: doc(path).get(), collection(name).where(f, '==', v).get(), runTransaction
//   runner   the T04 job runner: runner.schedule({ job, objectRef, version, cohortId, trackId, runAt, data })
//   mail     { send({ template, cohortId, uid, zone, trackId, data, testMode, dedupeKey, automation, urgent }) }, the one
//            mail path (wire.js mail). Facts go in as instants, minutes and zones; the T22 builder writes the words
//            in the person's own zone. This module never formats a time.
//   org      { homeZone } (settings/org), the fallback zone of a person with none
//
// What happens (all through jobs.js, so the automation mode, test mode and dry run are the runner's):
//   weeklyEmail     auto.weeklyEmail. 18:00 their zone, 2 days before the session's date in their zone (intensive: the
//                   evening before). One job per session, version and zone (and recipient set), so a person in Dubai and
//                   a person in London each get it at their own 18:00. Members not away, booked visitors and the
//                   facilitators. Sent once per person and session: a moved session does not send it again (5.8 item 3,
//                   the "time changed" mail is another module's).
//   sessionReminder auto.sessionReminder. startsAt minus session.reminderMinutes, Join only, urgent (no night rule).
//                   The dedupe key carries the session version, so a moved session reminds for its new time.
//   atRiskEmail     auto.missedEmail. A Missed mark whose missedEmailAt is still empty after a grace period: the
//                   missed email, with the at risk line when the count has reached maxMissed. Never while a removal
//                   waits or was put off (R7), never when an approval for that mark exists.
//
// Never sent to someone removed or who left: every job reads the member record when it fires and sends only to an
// allowed status. A cancelled, held or already started session sends nothing; an unpublished group sends nothing.
// Idempotent: job keys {objectId}:{job}:{version} (keys.js) and one dedupeKey per message. Every run writes one event
// (events.js, key = the job key) with the cohort id. Nothing here talks to a real service.

import { isZone, nightRule, sessionReminderAt, weeklyEmailAt } from '../../shared/time.js';
import { getSetting as defaultGetSetting } from '../../shared/settings.js';
import { createHash } from 'node:crypto';
import { automationMode, MODE, PermanentError, toMs } from './jobs.js';
import { dedupeKey } from './keys.js';

export const JOBS = Object.freeze({ weekly: 'weeklyEmail', reminder: 'sessionReminder', atRisk: 'atRiskEmail' });
export const AUTOMATION = Object.freeze({ weekly: 'auto.weeklyEmail', reminder: 'auto.sessionReminder', missed: 'auto.missedEmail' });
export const APPROVAL = Object.freeze({ weekly: { kind: 'weeklyEmail', power: 'emails' }, missed: { kind: 'missedEmail', power: 'attendance' } });
// T22 names (templates.mjs templateName turns these into cohort-weekly, cohort-facilitator-weekly, ...)
export const TEMPLATES = Object.freeze({ weekly: 'weekly', facilitator: 'facilitatorWeekly', reminder: 'sessionReminder', missed: 'missed' });
export const EVENT_TYPES = Object.freeze({ weekly: 'email.weekly', reminder: 'email.reminder', atRisk: 'email.atRisk' });

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const WEEKLY = Object.freeze({
  horizonDays: 8, // the sweep sets timers for sessions starting within this many days
  graceMinutes: 15, // an at risk catch up waits this long after the miss was judged (attendance.js mails in the same transaction)
  atRiskDays: 14, // and never looks further back than this
  maxMakeups: 6,
});

// participant statuses (LOGIC 2.4) that still get the group's mail; Removed, Withdrew, MovedToNext, NotCompleted,
// ReflectionLapsed, NotPlaced, Confirmed and the rest never do
export const PARTICIPANT_STATUSES = Object.freeze(['Placed', 'OnTrack', 'AtRisk', 'OutOfReach', 'RemovalPending', 'Eligible']);
export const FACILITATOR_STATUSES = Object.freeze(['Assigned', 'Active']);
const GROUP_STATUSES = ['Published', 'Running'];
const AWAY = ['Booked', 'Visited', 'Attended'];
const SAFE_ID = /^[A-Za-z0-9_-]{1,200}$/;
const COURSE_PATH = '/account/course';
const checkinPath = (sessionId) => `/account/checkin?session=${encodeURIComponent(sessionId)}`;

// ---------- small helpers ----------

async function read(deps, path) {
  const s = await deps.db.doc(path).get();
  return s.exists ? { id: s.id, ...s.data() } : null;
}
const nowOf = (deps) => (typeof deps.now === 'function' ? deps.now() : Date.now());
const settingOf = (deps) => deps.getSetting || defaultGetSetting;
const homeZoneOf = (deps, cohort) => [cohort?.homeZone, deps.org?.homeZone].find((z) => isZone(z)) ?? null;
const zoneOfPerson = (deps, cohort, member, user) => [member?.tz, user?.tz, homeZoneOf(deps, cohort)].find((z) => isZone(z)) ?? null;
const slug = (zone) => String(zone).replace(/[^A-Za-z0-9]/g, '_');
const shortHash = (parts) => createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 8);
const versionOf = (x) => (Number.isSafeInteger(x?.version) && x.version >= 0 ? x.version : 1);
const trackOf = (session, group, member) => session?.trackId ?? group?.trackId ?? member?.trackId ?? null;

// A session that can still send its mail: Scheduled, in the future, of a published group
export function liveSession(session, group, now) {
  if (!session || !group) return false;
  const start = toMs(session.startsAt);
  return session.status === 'Scheduled' && start != null && start > now && GROUP_STATUSES.includes(group.status);
}

async function queryAll(deps, name, field, value) {
  const s = await deps.db.collection(name).where(field, '==', value).get();
  return s.docs.map((d) => ({ id: d.id, ...d.data() }));
}

// ---------- who gets it (pure) ----------

// members: { [uid]: member record }; visits: the visits/{ownSessionId}_{uid} records of this session as their own
// session (away) and as the host (hostVisits). Returns [{ uid, role, member }] with role participant, visitor or
// facilitator, each once, only allowed statuses.
export function recipientsOf({ session, group, members = {}, awayVisits = [], hostVisits = [] }) {
  const out = [];
  const seen = new Set();
  const add = (uid, role) => {
    const member = members[uid];
    if (!member || seen.has(uid)) return;
    const ok = role === 'facilitator' ? member.role === 'facilitator' && FACILITATOR_STATUSES.includes(member.status) : member.role === 'participant' && PARTICIPANT_STATUSES.includes(member.status);
    if (!ok) return;
    seen.add(uid);
    out.push({ uid, role, member });
  };
  const away = new Set(awayVisits.filter((v) => AWAY.includes(v.state)).map((v) => v.uid));
  for (const uid of group?.facilitatorUids || []) add(uid, 'facilitator');
  for (const uid of session?.substituteUids || []) add(uid, 'facilitator');
  for (const uid of group?.memberUids || []) {
    const m = members[uid];
    if (away.has(uid)) continue; // visiting another group this week
    if (Array.isArray(m?.notHeldForThem) && m.notHeldForThem.includes(session?.number)) continue; // excused by a move
    add(uid, 'participant');
  }
  const booked = new Set(hostVisits.filter((v) => v.state === 'Booked').map((v) => v.uid));
  for (const uid of session?.visitorUids || []) if (booked.has(uid)) add(uid, 'visitor');
  return out;
}

// Reads everything one session's mail needs. Returns { session, group, cohort, trackId, people } or { skipped }.
async function gather(deps, sessionId, { needFuture = true } = {}) {
  if (typeof sessionId !== 'string' || !SAFE_ID.test(sessionId)) return { skipped: 'bad-session' };
  const session = await read(deps, `sessions/${sessionId}`);
  if (!session) return { skipped: 'gone' };
  const [group, cohort] = await Promise.all([read(deps, `groups/${session.groupId}`), read(deps, `cohorts/${session.cohortId}`)]);
  if (!group || !cohort) return { skipped: 'gone' };
  if (group.cohortId !== session.cohortId) return { skipped: 'mismatch' };
  const now = nowOf(deps);
  if (needFuture && !liveSession(session, group, now)) return { skipped: session.status !== 'Scheduled' ? `status-${session.status}` : !GROUP_STATUSES.includes(group.status) ? 'group-not-published' : 'started' };
  const uids = [...new Set([...(group.facilitatorUids || []), ...(session.substituteUids || []), ...(group.memberUids || []), ...(session.visitorUids || [])])];
  const members = {};
  for (const uid of uids) {
    const m = await read(deps, `members/${session.cohortId}_${uid}`);
    if (m) members[uid] = m;
  }
  const [awayVisits, hostVisits] = await Promise.all([queryAll(deps, 'visits', 'ownSessionId', sessionId), queryAll(deps, 'visits', 'hostSessionId', sessionId)]);
  const people = recipientsOf({ session, group, members, awayVisits, hostVisits });
  const users = {};
  for (const p of people) users[p.uid] = await read(deps, `users/${p.uid}`);
  for (const p of people) {
    p.zone = zoneOfPerson(deps, cohort, p.member, users[p.uid]);
    p.name = users[p.uid]?.name || '';
  }
  return { session, group, cohort, trackId: trackOf(session, group, null), people, users };
}

// ---------- facts (instants, minutes, zones, paths: never finished text) ----------

function leadNames(g) {
  const names = [...new Set([...(g.group.facilitatorUids || []), ...(g.session.substituteUids || [])])].map((uid) => String(g.names?.[uid] || '').trim()).filter(Boolean);
  return names;
}

function sessionFacts(deps, g) {
  const { session, group, cohort, trackId } = g;
  const S = settingOf(deps);
  const minutes = Number.isInteger(session.durationMin) ? session.durationMin : group.schedule?.durationMin;
  if (!Number.isInteger(minutes)) throw new PermanentError(`session ${session.id}: no length in minutes`);
  const track = Array.isArray(cohort.tracks) ? cohort.tracks.find((t) => t?.id === trackId) : null;
  return {
    cohortName: cohort.name || '',
    trackName: track?.name || '',
    number: session.number,
    startAt: toMs(session.startsAt),
    sessionMinutes: minutes,
    ...(isZone(group.schedule?.tz) ? { groupZone: group.schedule.tz } : {}),
    groupName: group.name || '',
    windowHours: S(cohort, trackId, 'feedback.windowHours'),
    intensive: cohort.format === 'intensive',
    joinUrl: session.joinUrl || group.calendar?.meetLink || group.joinUrl || COURSE_PATH,
    docPath: session.docHref || session.docUrl || COURSE_PATH,
    readingsPath: session.readingsHref || COURSE_PATH,
  };
}

async function withNames(deps, g) {
  const names = {};
  for (const uid of new Set([...(g.group.facilitatorUids || []), ...(g.session.substituteUids || [])])) names[uid] = (g.users[uid] ?? (await read(deps, `users/${uid}`)))?.name || '';
  g.names = names;
  return g;
}

// ---------- when (pure) ----------

// The instant the weekly email goes to someone in `zone`: setting session.weeklyEmail { days, at } (null when off),
// intensive format the evening before, then the night rule. Nothing earlier than now (a late published group sends at once).
export function weeklyDueAt({ startAt, zone, cohort, trackId, getSetting = defaultGetSetting, now = 0 }) {
  const v = getSetting(cohort, trackId, 'session.weeklyEmail');
  if (v === 'off' || v == null) return null;
  const days = cohort?.format === 'intensive' ? 1 : v.days ?? 2;
  const raw = weeklyEmailAt({ startAt, zone, days, at: v.at ?? '18:00' });
  const quiet = {
    quietStart: getSetting(cohort, trackId, 'email.quietStart'),
    quietEnd: getSetting(cohort, trackId, 'email.quietEnd'),
    sendAtTime: getSetting(cohort, trackId, 'email.quietSendAt'),
  };
  const t = nightRule({ sendAt: Math.max(raw, now), zone, ...quiet });
  return t >= startAt ? Math.max(raw, now) : t;
}

export function reminderDueAt({ startAt, cohort, trackId, getSetting = defaultGetSetting }) {
  const minutes = getSetting(cohort, trackId, 'session.reminderMinutes');
  if (minutes === 'off' || !Number.isInteger(minutes)) return null;
  return { at: sessionReminderAt(startAt, minutes), minutes };
}

// ---------- the timers ----------

// Sets the timers of one session. Safe to call again and again: the job keys are the same until the session moves
// (version + 1), then new keys are made and the old timers find a stale version and do nothing (I42).
export async function scheduleSession(deps, sessionId) {
  const g = await gather(deps, sessionId);
  if (g.skipped) return { scheduled: 0, skipped: g.skipped };
  const { session, cohort, trackId } = g;
  const S = settingOf(deps);
  const now = nowOf(deps);
  const startAt = toMs(session.startsAt);
  const version = versionOf(session);
  const out = { scheduled: 0, weekly: [], reminder: null };

  if (automationMode(cohort, trackId, AUTOMATION.weekly, S) !== MODE.OFF) {
    const byZone = new Map();
    for (const p of g.people) {
      if (!p.zone) continue;
      byZone.set(p.zone, [...(byZone.get(p.zone) || []), p.uid]);
    }
    for (const [zone, uids] of byZone) {
      const runAt = weeklyDueAt({ startAt, zone, cohort, trackId, getSetting: S, now });
      if (runAt == null) continue;
      // the recipient set is part of the object, so someone added later makes a new job; people already mailed are
      // held back by the dedupe key
      const objectRef = `weeklyRuns/${sessionId}_${slug(zone)}_${shortHash(uids.sort())}`.slice(0, 200);
      await deps.runner.schedule({ job: JOBS.weekly, objectRef, version, cohortId: session.cohortId, trackId, runAt, data: { sessionId, zone } });
      out.weekly.push({ zone, runAt, people: uids.length });
      out.scheduled += 1;
    }
  }
  if (automationMode(cohort, trackId, AUTOMATION.reminder, S) !== MODE.OFF) {
    const r = reminderDueAt({ startAt, cohort, trackId, getSetting: S });
    if (r && r.at > now - 5 * MINUTE) {
      await deps.runner.schedule({ job: JOBS.reminder, objectRef: `sessions/${sessionId}`, version, cohortId: session.cohortId, trackId, runAt: Math.max(r.at, now), data: { sessionId, minutes: r.minutes } });
      out.reminder = { runAt: Math.max(r.at, now), minutes: r.minutes };
      out.scheduled += 1;
    }
  }
  return out;
}

// Firestore trigger body for sessions/{id}: { before, after, sessionId } (plain data or null). A new session, a move
// (startsAt or version), a status change or another group sets the timers again.
export async function onSessionWrite(deps, { before = null, after = null, sessionId } = {}) {
  if (!after) return { skipped: 'deleted' };
  const id = sessionId ?? after.id;
  const same = before && toMs(before.startsAt) === toMs(after.startsAt) && before.version === after.version && before.status === after.status && before.groupId === after.groupId;
  if (same) return { skipped: 'unchanged' };
  return scheduleSession(deps, id);
}

// The sweep: every Scheduled session starting within the horizon gets its timers (idempotent). Run it from the existing
// periodic sweeps (wire.js sweeps()), about every hour: it also picks up a person added to a group, a visitor booked,
// or an automation turned on after the first pass.
export async function sweepSessions(deps, { horizonDays = WEEKLY.horizonDays } = {}) {
  const now = nowOf(deps);
  const rows = await queryAll(deps, 'sessions', 'status', 'Scheduled');
  const due = rows.filter((s) => {
    const t = toMs(s.startsAt);
    return t != null && t > now && t <= now + horizonDays * DAY;
  });
  let scheduled = 0;
  const errors = [];
  for (const s of due) {
    try {
      scheduled += (await scheduleSession(deps, s.id)).scheduled || 0;
    } catch (e) {
      errors.push({ sessionId: s.id, error: String(e?.message || e).slice(0, 200) });
    }
  }
  return { sessions: due.length, scheduled, errors };
}

// ---------- the handlers ----------

async function writeRunEvent(ctx, input) {
  try {
    await ctx.db.runTransaction(async (tx) => {
      ctx.writeEvent(tx, { ...input, key: `${ctx.key}:event` });
    });
  } catch (e) {
    // a retried run: the event of the first run is already there (one change, one entry)
    if (e?.code === 6 || /already exists/i.test(String(e?.message))) return;
    throw e;
  }
}

const sent = (r) => !!r && !r.skipped && !r.duplicate;

async function send(deps, ctx, m) {
  return deps.mail.send({ ...m, cohortId: ctx.cohortId, testMode: ctx.testMode, automation: m.automation });
}

// ----- weekly -----

async function weeklyPlan(deps, ctx) {
  const g = await gather(deps, ctx.data?.sessionId);
  if (g.skipped) return { skipped: g.skipped };
  const people = g.people.filter((p) => p.zone && p.zone === ctx.data.zone);
  const first = g.people.find((p) => !p.zone);
  if (first && !people.length && !g.people.some((p) => p.zone)) throw new PermanentError(`weekly email ${g.session.id}: no time zone for ${first.uid} and none for the org`);
  return { g, people };
}

async function runWeekly(deps, ctx) {
  const plan = await weeklyPlan(deps, ctx);
  if (plan.skipped) return { skipped: plan.skipped };
  const g = await withNames(deps, plan.g);
  const base = sessionFacts(deps, g);
  const leads = leadNames(g);
  const members = g.people.filter((p) => p.role !== 'facilitator').length;
  const visitors = g.people.filter((p) => p.role === 'visitor').length;
  let sentCount = 0;
  let held = 0;
  for (const p of plan.people) {
    const facilitator = p.role === 'facilitator';
    const facts = facilitator
      ? { ...base, members: members - visitors, visitors, checkinPath: checkinPath(g.session.id) }
      : { ...base, facilitators: leads, ...(p.role === 'visitor' ? {} : { switchPath: '/account/requests' }) };
    const r = await send(deps, ctx, {
      template: facilitator ? TEMPLATES.facilitator : TEMPLATES.weekly,
      uid: p.uid,
      zone: p.zone,
      trackId: g.trackId,
      automation: AUTOMATION.weekly,
      data: facts,
      // once per person and session: version 0 on purpose, a moved session is not mailed again (LOGIC 5.8 item 3)
      dedupeKey: dedupeKey(facilitator ? TEMPLATES.facilitator : TEMPLATES.weekly, g.session.id, 0, p.uid),
    });
    if (sent(r)) sentCount += 1;
    else held += 1;
  }
  await writeRunEvent(ctx, { cohortId: ctx.cohortId, type: EVENT_TYPES.weekly, object: `sessions/${g.session.id}`, after: { zone: ctx.data.zone, sent: sentCount, held, testMode: ctx.testMode, number: g.session.number }, reason: ctx.reason ?? undefined });
  return { sent: sentCount, held, zone: ctx.data.zone };
}

// ----- reminder -----

async function reminderPlan(deps, ctx) {
  const g = await gather(deps, ctx.data?.sessionId);
  if (g.skipped) return { skipped: g.skipped };
  return { g, people: g.people.filter((p) => p.zone) };
}

async function runReminder(deps, ctx) {
  const plan = await reminderPlan(deps, ctx);
  if (plan.skipped) return { skipped: plan.skipped };
  const g = plan.g;
  const base = sessionFacts(deps, g);
  const minutes = Number.isInteger(ctx.data?.minutes) ? ctx.data.minutes : 60;
  let sentCount = 0;
  let held = 0;
  for (const p of plan.people) {
    const r = await send(deps, ctx, {
      template: TEMPLATES.reminder,
      uid: p.uid,
      zone: p.zone,
      trackId: g.trackId,
      automation: AUTOMATION.reminder,
      urgent: true, // LOGIC 3.3 rule 2: a reminder never waits for the morning
      data: { ...base, minutesBefore: minutes },
      dedupeKey: dedupeKey(TEMPLATES.reminder, g.session.id, versionOf(g.session), p.uid),
    });
    if (sent(r)) sentCount += 1;
    else held += 1;
  }
  await writeRunEvent(ctx, { cohortId: ctx.cohortId, type: EVENT_TYPES.reminder, object: `sessions/${g.session.id}`, after: { sent: sentCount, held, testMode: ctx.testMode, number: g.session.number }, reason: ctx.reason ?? undefined });
  return { sent: sentCount, held };
}

// ----- at risk (the missed email) -----

const finalMisses = (marks) => marks.filter((m) => m.value === 'Missed').length;

async function atRiskCase(deps, ctx) {
  const markId = String(ctx.objectRef).split('/')[1];
  const mark = await read(deps, `marks/${markId}`);
  if (!mark) return { skipped: 'gone' };
  if (mark.value !== 'Missed') return { skipped: 'not-missed' };
  if (mark.missedEmailAt) return { skipped: 'already-sent' };
  const member = await read(deps, `members/${mark.memberId ?? `${mark.cohortId}_${mark.uid}`}`);
  if (!member || member.role !== 'participant') return { skipped: 'no-member' };
  if (!['OnTrack', 'AtRisk', 'OutOfReach'].includes(member.status)) return { skipped: `status-${member.status}` }; // R7: RemovalPending, Removed, left
  const removal = await read(deps, `approvals/removal_${member.id}`);
  if (removal && (removal.state === 'Waiting' || removal.state === 'NotNow')) return { skipped: 'removal-open' };
  if (await read(deps, `approvals/missedEmail_${markId}`)) return { skipped: 'approval-exists' }; // attendance.js asked first
  const session = mark.sessionId ? await read(deps, `sessions/${mark.sessionId}`) : null;
  const group = session ? await read(deps, `groups/${session.groupId}`) : null;
  const cohort = await read(deps, `cohorts/${mark.cohortId}`);
  if (!session || !group || !cohort) return { skipped: 'gone' };
  const user = await read(deps, `users/${mark.uid}`);
  const zone = zoneOfPerson(deps, cohort, member, user);
  if (!zone) throw new PermanentError(`at risk email ${markId}: no time zone for ${mark.uid} and none for the org`);
  return { mark, member, session, group, cohort, zone, trackId: member.trackId ?? session.trackId ?? group.trackId ?? null };
}

async function makeupsFor(deps, c) {
  const { mark, session, group, cohort } = c;
  const finalAt = toMs(mark.markFinalAt);
  const now = nowOf(deps);
  if (!finalAt || finalAt <= now) return [];
  const siblings = (await queryAll(deps, 'sessions', 'cohortId', session.cohortId)).filter((s) => s.number === session.number && s.groupId !== session.groupId && s.status === 'Scheduled' && toMs(s.startsAt) > now && toMs(s.startsAt) < finalAt);
  const out = [];
  for (const s of siblings) {
    if (out.length >= WEEKLY.maxMakeups) break;
    const host = await read(deps, `groups/${s.groupId}`);
    if (!host || !GROUP_STATUSES.includes(host.status) || host.trackId !== (group.trackId ?? c.trackId)) continue;
    const minutes = Number.isInteger(s.durationMin) ? s.durationMin : host.schedule?.durationMin;
    if (!Number.isInteger(minutes)) continue;
    out.push({ name: host.name || '', startAt: toMs(s.startsAt), sessionMinutes: minutes, path: `${COURSE_PATH}?makeUp=${encodeURIComponent(s.id)}`, ...(isZone(host.schedule?.tz) ? { groupZone: host.schedule.tz } : {}) });
  }
  void cohort;
  return out;
}

async function runAtRisk(deps, ctx) {
  const c = await atRiskCase(deps, ctx);
  if (c.skipped) return { skipped: c.skipped };
  const { mark, session, group, cohort, member, zone, trackId } = c;
  const S = settingOf(deps);
  const all = await queryAll(deps, 'marks', 'memberId', member.id);
  const misses = finalMisses(all);
  const own = (await queryAll(deps, 'sessions', 'groupId', session.groupId)).filter((s) => s.status !== 'Cancelled');
  const sessionsForThem = Math.max(new Set(own.map((s) => s.number)).size, mark.number);
  const minutes = Number.isInteger(session.durationMin) ? session.durationMin : group.schedule?.durationMin;
  const finalAt = toMs(mark.markFinalAt);
  const facts = {
    cohortName: cohort.name || '',
    trackName: (Array.isArray(cohort.tracks) ? cohort.tracks.find((t) => t?.id === trackId)?.name : '') || '',
    number: mark.number,
    startAt: toMs(session.startsAt),
    ...(Number.isInteger(minutes) ? { sessionMinutes: minutes } : {}),
    misses,
    maxMissed: S(cohort, trackId, 'maxMissed'),
    sessionsForThem,
    provisional: !!finalAt && finalAt > nowOf(deps),
    ...(finalAt && finalAt > nowOf(deps) ? { markFinalAt: finalAt } : {}),
    makeups: await makeupsFor(deps, c),
    claimPath: COURSE_PATH,
  };
  const r = await send(deps, ctx, { template: TEMPLATES.missed, uid: mark.uid, zone, trackId, automation: AUTOMATION.missed, data: facts, dedupeKey: dedupeKey(TEMPLATES.missed, mark.id, versionOf(mark), mark.uid) });
  // keep attendance.js from mailing the same miss again: the same field it sets when it mails (missedEmailAt)
  await ctx.db.runTransaction(async (tx) => {
    const ref = ctx.db.doc(`marks/${mark.id}`);
    const cur = await tx.get(ref);
    if (cur.exists && !cur.data().missedEmailAt) tx.update(ref, { missedEmailAt: new Date(nowOf(deps)) });
  });
  await writeRunEvent(ctx, { cohortId: ctx.cohortId, type: EVENT_TYPES.atRisk, object: `marks/${mark.id}`, after: { sent: sent(r), misses, maxMissed: facts.maxMissed, atRisk: misses >= facts.maxMissed, testMode: ctx.testMode }, reason: 'the missed email had not gone' });
  return { sent: sent(r), misses, atRisk: misses >= facts.maxMissed };
}

// The sweep: Missed marks of the last atRiskDays whose email never went, after the grace period. Each gets one job
// (key = mark id + version), so running the sweep again does nothing new.
export async function sweepAtRisk(deps, { graceMinutes = WEEKLY.graceMinutes, days = WEEKLY.atRiskDays } = {}) {
  const now = nowOf(deps);
  const rows = (await queryAll(deps, 'marks', 'value', 'Missed')).filter((m) => {
    const judged = toMs(m.missJudgedAt);
    return !m.missedEmailAt && judged != null && judged <= now - graceMinutes * MINUTE && judged >= now - days * DAY;
  });
  let scheduled = 0;
  for (const m of rows) {
    if (!SAFE_ID.test(m.id)) continue;
    const member = await read(deps, `members/${m.memberId ?? `${m.cohortId}_${m.uid}`}`);
    if (!member || member.role !== 'participant') continue;
    await deps.runner.schedule({ job: JOBS.atRisk, objectRef: `marks/${m.id}`, version: versionOf(m), cohortId: m.cohortId, trackId: member.trackId ?? null, runAt: now, data: { markId: m.id } });
    scheduled += 1;
  }
  return { marks: rows.length, scheduled };
}

// ---------- the job specs ----------

export function jobSpecs(deps) {
  return {
    [JOBS.weekly]: {
      automation: AUTOMATION.weekly,
      provider: 'email',
      approval: APPROVAL.weekly,
      // the object is weeklyRuns/..., not a real document: the version is the session's
      version: async (ctx) => {
        const s = await read(deps, `sessions/${ctx.data?.sessionId}`);
        return s ? versionOf(s) : null;
      },
      plan: async (ctx) => {
        const p = await weeklyPlan(deps, ctx);
        return p.skipped ? { skipped: p.skipped } : { sessionId: p.g.session.id, zone: ctx.data.zone, to: p.people.map((x) => x.uid), testMode: ctx.testMode };
      },
      run: (ctx) => runWeekly(deps, ctx),
    },
    [JOBS.reminder]: {
      automation: AUTOMATION.reminder,
      provider: 'email',
      urgent: true,
      plan: async (ctx) => {
        const p = await reminderPlan(deps, ctx);
        return p.skipped ? { skipped: p.skipped } : { sessionId: p.g.session.id, to: p.people.map((x) => x.uid), testMode: ctx.testMode };
      },
      run: (ctx) => runReminder(deps, ctx),
    },
    [JOBS.atRisk]: {
      automation: AUTOMATION.missed,
      provider: 'email',
      approval: APPROVAL.missed,
      plan: async (ctx) => {
        const c = await atRiskCase(deps, ctx);
        return c.skipped ? { skipped: c.skipped } : { markId: c.mark.id, to: [c.mark.uid], testMode: ctx.testMode };
      },
      run: (ctx) => runAtRisk(deps, ctx),
    },
  };
}

export function register(runner, deps) {
  for (const [name, spec] of Object.entries(jobSpecs(deps))) runner.register(name, spec);
  return runner;
}
