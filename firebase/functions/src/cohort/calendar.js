// Google Calendar and Meet for cohort groups (LOGIC E21, E31, E32, E33, E35, E36, E39, E41, E45, E48, E72; SPEC 7;
// DECISIONS-v3 co-host rule of 3 Nov). Our database is the source of truth for every session time; the AISIN calendar
// is a mirror we write to (LOGIC 1 rule 1).
//
// What it does
//   publishSeries       one repeating event per group on the AISIN calendar: weekly, COUNT = sessions, start in UTC
//                       with the group's zone (TZID), a Meet link (conferenceData), members and facilitators as guests,
//                       guest list hidden, guests can not modify or invite, Google's own reminders off (we send ours).
//                       Then each facilitator is made a Meet co-host (spaces.members, role COHOST); if Google refuses
//                       (an outside account), the space is set to accessType TRUSTED so invited guests join without
//                       knocking, the facilitator stays a guest with a "Facilitator" note, and the group's
//                       calendar.cohost becomes "fallback" (the Today page shows "Co-host: not possible, fallback on").
//   moveInstance        one instance gets a new start and end (E31, E36 restore). Idempotent by instance + version:
//                       a version at or below the one already written is a no-op, so a retry or a stale job never
//                       moves a session back.
//   cancelInstance      a skipped week (E32); extendSeries grows the series by one week and maps the new instance.
//   addSession          one extra event with the same guests and the same Meet link (E33, E35 new date).
//   addInstanceGuest    one person on one instance (E39 visitor, E45 substitute; a substitute is also made co-host).
//   removeInstanceGuest one person off one instance (E39 own instance that week, substitute cover ends).
//   addSeriesGuest      a person on every instance from a moment on (E24 pick, E41 switch in, undo of a removal).
//   removeSeriesGuest   a person off every instance from a moment on (E41 switch out, E43, E48, E74, Withdrew).
//   addCohost, removeCohost   the Meet co-host attempt with fallback, alone.
//   findTeamEdits       pure: instances whose time on Google differs from ours, for calendar sync (E36).
//
// Interfaces (the real ones below talk to Google over fetch with no npm dependency; tests use fakes):
//   calendar client  insertEvent({ calendarId, event, sendUpdates })            -> event
//                    getEvent({ calendarId, eventId })                          -> event
//                    patchEvent({ calendarId, eventId, patch, sendUpdates })    -> event
//                    listInstances({ calendarId, eventId, pageToken })          -> { items, nextPageToken }
//   meet client      getSpace({ name })                                         -> { name, meetingUri, config }
//                    patchSpace({ name, config, updateMask })                   -> space
//                    createMember({ space, email, role })                       -> { name, email, role }
//                    deleteMember({ name })                                     -> {}
//   Errors carry { status, reason, retryAfterMs }. Quota (429, 403 rateLimitExceeded and friends) and 5xx are retried
//   here with exponential backoff and jitter, honouring Retry-After. A 401 or invalid_grant is "googleSignIn", never
//   retried. After the last attempt the error goes up with .retryable set, so the job runner (jobs.js) retries with
//   its own job key and, after 24 hours, raises E72 (classifyFailure tells it which Approval: calendarFailed or
//   googleSignIn).
//
// State: cohortCalendar/{groupId}, server only (Admin SDK; firestore.rules default deny keeps everyone else out):
//   { cohortId, calendarId, eventId, timeZone, durationMin, meetLink, conferenceId, space, accessType,
//     cohost: 'added'|'fallback'|'pending', cohosts: { <uid>: { status, member, regular, sessions[] } },
//     instances: { <sessionId>: { id, eventId, version, startAt, cancelled } }, count, updatedAt }
// Guest emails are never written to the state or the event log: only uids.
//
// Test mode (ctx.testMode): only addresses in ctx.teamEmails become guests or co-hosts; everyone else is left out
// and listed in the result as skipped, so Google emails the team only. Dry run (ctx.dryRun): nothing is sent to
// Google and nothing is written; the result lists the calls that would be made.

import { createHash } from 'node:crypto';

const MIN = 60 * 1000;
const WEEK = 7 * 24 * 60 * MIN;
const STATE = 'cohortCalendar';
const EVENT_TYPE = { write: 'calendar.write', cohost: 'calendar.cohost', fail: 'calendar.fail' };

// ---------- errors and backoff ----------

const QUOTA_REASONS = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'quotaExceeded', 'dailyLimitExceeded', 'RESOURCE_EXHAUSTED']);

export class GoogleError extends Error {
  constructor(message, { status = 0, reason = '', retryAfterMs = 0 } = {}) {
    super(message);
    this.name = 'GoogleError';
    this.status = status;
    this.reason = reason;
    this.retryAfterMs = retryAfterMs;
  }
}

export const isSignInError = (e) => !!e && (e.status === 401 || e.reason === 'invalid_grant' || e.reason === 'authError');
export const isQuotaError = (e) => !!e && (e.status === 429 || (e.status === 403 && QUOTA_REASONS.has(e.reason)) || e.reason === 'RESOURCE_EXHAUSTED');
export const isRetryable = (e) => !!e && !isSignInError(e) && (isQuotaError(e) || e.status >= 500 || e.status === 0 || e.code === 'ETIMEDOUT');

// For the job runner: what to raise when the retries of a calendar job run out (LOGIC E72).
export function classifyFailure(e) {
  if (isSignInError(e)) return 'googleSignIn';
  if (isRetryable(e)) return 'retry';
  return 'calendarFailed';
}

// Calls fn until it works, with exponential backoff and full jitter on quota and server errors.
export async function withBackoff(fn, { attempts = 6, baseMs = 500, maxMs = 32000, sleep = defaultSleep, random = Math.random } = {}) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (!isRetryable(e) || i === attempts - 1) break;
      const cap = Math.min(maxMs, baseMs * 2 ** i);
      await sleep(Math.max(e.retryAfterMs || 0, Math.floor(random() * cap)));
    }
  }
  if (last && typeof last === 'object') last.retryable = isRetryable(last);
  throw last;
}

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- ids ----------

// Calendar event ids: 5 to 1024 characters of base32hex (0-9, a-v). A sha256 in hex fits, so the same group always
// gets the same id and a repeated insert is a 409 we read back, never a second series.
export const eventIdFor = (cohortId, groupId, extra = '') => createHash('sha256').update(`aisin|${cohortId}|${groupId}|${extra}`).digest('hex');

// The conferenceData request id: one per event, so a retried insert never asks for a second Meet link.
export const conferenceRequestId = (eventId) => `meet-${eventId.slice(0, 40)}`;

// Google's id for one instance of a recurring event: <eventId>_<original start in UTC, basic format>.
export function instanceIdFor(eventId, originalStartAt) {
  const iso = new Date(toMs(originalStartAt)).toISOString();
  return `${eventId}_${iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '')}`;
}

function toMs(x) {
  if (typeof x === 'number' && Number.isFinite(x)) return x;
  if (x instanceof Date) return x.getTime();
  if (x && typeof x.toMillis === 'function') return x.toMillis();
  if (typeof x === 'string' && /(Z|[+-]\d\d:?\d\d)$/.test(x)) return Date.parse(x);
  throw new TypeError(`not an instant: ${String(x)}`);
}
const iso = (ms) => new Date(ms).toISOString();

function checkZone(zone) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return typeof zone === 'string' && zone.length > 0;
  } catch {
    return false;
  }
}

// ---------- pure event shapes ----------

const normEmail = (e) => String(e || '').trim().toLowerCase();
const when = (ms, timeZone) => ({ dateTime: iso(ms), timeZone });

function attendee(guest, role) {
  const a = { email: normEmail(guest.email) };
  // the "Facilitator" note of the fallback; the guest list is hidden, so only the facilitator and the team see it
  if (role === 'facilitator') a.displayName = guest.name ? `${guest.name} (Facilitator)` : 'Facilitator';
  return a;
}

// Test mode: only team addresses. Returns { keep, skipped } (skipped as uids, never emails).
export function filterGuests(guests, ctx = {}) {
  if (ctx.testMode === false) return { keep: guests, skipped: [] };
  const team = new Set((ctx.teamEmails || []).map(normEmail));
  const keep = [], skipped = [];
  for (const g of guests) (team.has(normEmail(g.email)) ? keep : skipped).push(g);
  return { keep, skipped: skipped.map((g) => g.uid) };
}

// The recurring event for one group. sessions: our instances in order (startAt UTC); timeZone: the group's zone.
export function seriesEvent({ eventId, summary, description = '', timeZone, firstStartAt, durationMin, count, members = [], facilitators = [] }) {
  if (!checkZone(timeZone)) throw new TypeError(`not a time zone: ${timeZone}`);
  if (!Number.isInteger(count) || count < 1) throw new TypeError('count must be a whole number of sessions');
  const start = toMs(firstStartAt);
  return {
    id: eventId,
    summary,
    description,
    start: when(start, timeZone),
    end: when(start + durationMin * MIN, timeZone),
    recurrence: [`RRULE:FREQ=WEEKLY;COUNT=${count}`],
    attendees: [...facilitators.map((g) => attendee(g, 'facilitator')), ...members.map((g) => attendee(g, 'member'))],
    guestsCanSeeOtherGuests: false,
    guestsCanInviteOthers: false,
    guestsCanModify: false,
    reminders: { useDefault: false, overrides: [] },
    visibility: 'private',
    conferenceData: { createRequest: { requestId: conferenceRequestId(eventId), conferenceSolutionKey: { type: 'hangoutsMeet' } } },
  };
}

const meetLinkOf = (ev) => ev?.hangoutLink || ev?.conferenceData?.entryPoints?.find((p) => p.entryPointType === 'video')?.uri || '';
const conferenceIdOf = (ev) => ev?.conferenceData?.conferenceId || '';
const startOf = (ev) => (ev?.start?.dateTime ? Date.parse(ev.start.dateTime) : NaN);
const originalStartOf = (ev) => (ev?.originalStartTime?.dateTime ? Date.parse(ev.originalStartTime.dateTime) : startOf(ev));

// Calendar sync (E36): compare our instances with Google's. ours: [{ sessionId, startAt, cancelled }];
// google: instance items (showDeleted). The Calendar API does not say who changed an event; editors (Google event
// id -> email) comes from the Workspace calendar audit log (Reports API) when the caller has it (review operator G15).
// Returns [{ sessionId, kind: 'moved'|'deleted'|'restored', startAt, editor }].
export function findTeamEdits(ours, googleItems, state, editors = {}) {
  const byId = new Map(googleItems.map((g) => [g.id, g]));
  const out = [];
  for (const o of ours) {
    const ref = state?.instances?.[o.sessionId];
    if (!ref) continue;
    const g = byId.get(ref.id);
    const editor = editors[ref.id] || '';
    if (!g || g.status === 'cancelled') {
      if (!o.cancelled) out.push({ sessionId: o.sessionId, kind: 'deleted', startAt: null, editor });
      continue;
    }
    if (o.cancelled) {
      out.push({ sessionId: o.sessionId, kind: 'restored', startAt: startOf(g), editor });
      continue;
    }
    const s = startOf(g);
    if (Number.isFinite(s) && s !== toMs(o.startAt)) out.push({ sessionId: o.sessionId, kind: 'moved', startAt: s, editor });
  }
  return out;
}

// ---------- dry run ----------

// A stand-in client that records each call and answers with what Google would most likely return.
function recordingClients(plan, state) {
  const fakeEvent = (eventId, extra = {}) => ({ id: eventId, status: 'confirmed', attendees: [], hangoutLink: state?.meetLink || 'https://meet.google.com/dry-run', ...extra });
  return {
    calendar: {
      insertEvent: async (a) => (plan.push({ call: 'calendar.insertEvent', eventId: a.event.id, guests: a.event.attendees.length }), { ...a.event, hangoutLink: 'https://meet.google.com/dry-run', conferenceData: { conferenceId: 'dry-run' } }),
      getEvent: async (a) => (plan.push({ call: 'calendar.getEvent', eventId: a.eventId }), fakeEvent(a.eventId)),
      patchEvent: async (a) => (plan.push({ call: 'calendar.patchEvent', eventId: a.eventId, fields: Object.keys(a.patch).sort() }), fakeEvent(a.eventId, a.patch)),
      listInstances: async (a) => (plan.push({ call: 'calendar.listInstances', eventId: a.eventId }), { items: [] }),
    },
    meet: {
      getSpace: async (a) => (plan.push({ call: 'meet.getSpace' }), { name: state?.space || a.name, config: {} }),
      patchSpace: async (a) => (plan.push({ call: 'meet.patchSpace', config: a.config }), { name: a.name, config: a.config }),
      createMember: async (a) => (plan.push({ call: 'meet.createMember', role: a.role }), { name: `${a.space}/members/dry-run`, role: a.role }),
      deleteMember: async () => (plan.push({ call: 'meet.deleteMember' }), {}),
    },
  };
}

// ---------- the service ----------

// deps: { db (Admin Firestore), calendar, meet (clients above), writeEvent (events.js writeEvent(tx, entry, { db })),
//         calendarId (the AISIN calendar), now, sleep, random, backoff (withBackoff options) }
export function createCalendarService(deps) {
  const { db, writeEvent, calendarId: defaultCalendarId } = deps;
  const now = deps.now || (() => Date.now());
  const backoffOpts = { sleep: deps.sleep, random: deps.random, ...(deps.backoff || {}) };
  if (!db || typeof writeEvent !== 'function') throw new TypeError('createCalendarService needs db and writeEvent');

  const stateRef = (groupId) => db.doc(`${STATE}/${groupId}`);
  const readState = async (groupId) => {
    const s = await stateRef(groupId).get();
    return s.exists ? s.data() : null;
  };
  const needState = async (groupId) => {
    const s = await readState(groupId);
    if (!s || !s.eventId) throw new GoogleError(`no calendar series for group ${groupId}`, { status: 404, reason: 'noSeries' });
    return s;
  };

  // Each run picks the real clients, or the recording ones in a dry run.
  const clients = (ctx, plan, state) => (ctx?.dryRun ? recordingClients(plan, state) : { calendar: deps.calendar, meet: deps.meet });
  const call = (fn) => withBackoff(fn, backoffOpts);
  const sendUpdates = () => 'all';

  // The audit entry in events.js's shape (G19, H3): object 'groups/<id>' or 'sessions/<id>' (one collection, one id),
  // actor 'system' unless the job carries a person, and the cohort the change belongs to. The extra object fields
  // (the group of a session) go into after.
  function eventOf(ctx, entry, state) {
    const { object, ...rest } = entry;
    const { kind, id, cohortId: objCohort, ...more } = object || {};
    const collection = kind === 'session' ? 'sessions' : 'groups';
    const cohortId = objCohort ?? ctx?.cohortId ?? state?.cohortId;
    const actor = ctx?.actor && (ctx.actor === 'system' || typeof ctx.actor.uid === 'string' || ctx.actor.system === true) ? ctx.actor : 'system';
    return {
      ...rest,
      cohortId,
      actor,
      object: `${collection}/${id}`,
      after: rest.after == null ? rest.after : { ...more, ...rest.after },
      ...(ctx?.reason ? { reason: String(ctx.reason) } : {}),
    };
  }

  // One transaction: merge into the state and write the audit entry (T02 helper). Skipped in a dry run.
  // patch(before) may return null: nothing to write (a newer change is already there). Returns whether it wrote.
  async function commit(ctx, groupId, patch, entry) {
    if (ctx?.dryRun) return false;
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(stateRef(groupId));
      const before = snap.exists ? snap.data() : null;
      const next = typeof patch === 'function' ? patch(before) : patch;
      if (next == null) return false;
      // whole document, not a merge, so a co-host taken out of the map is really gone
      const state = { ...(before || {}), ...next, updatedAt: now() };
      tx.set(stateRef(groupId), state);
      await writeEvent(tx, eventOf(ctx, entry, state), { db });
      return true;
    });
  }

  // Google's instances of a series, every page, deleted ones too.
  async function allInstances(cal, calendarId, eventId) {
    const items = [];
    let pageToken;
    do {
      const page = await call(() => cal.listInstances({ calendarId, eventId, pageToken }));
      items.push(...(page.items || []));
      pageToken = page.nextPageToken;
    } while (pageToken);
    return items.sort((a, b) => originalStartOf(a) - originalStartOf(b));
  }

  async function instanceEvent(cal, state, ref) {
    return call(() => cal.getEvent({ calendarId: state.calendarId, eventId: ref.id }));
  }

  // ---- Meet co-host with fallback ----

  async function trySetCohost(m, state, guest) {
    const space = state.space;
    if (!space) return { status: 'fallback', member: '' };
    try {
      const member = await call(() => m.createMember({ space, email: normEmail(guest.email), role: 'COHOST' }));
      return { status: 'added', member: member?.name || '' };
    } catch (e) {
      if (isSignInError(e) || isRetryable(e)) throw e;
      // Google refused (an outside account, or the preview API not open to us): TRUSTED access, guest stays
      return { status: 'fallback', member: '', refused: e.reason || String(e.status || '') };
    }
  }

  async function ensureTrusted(m, state) {
    if (!state.space || state.accessType === 'TRUSTED') return state.accessType || '';
    await call(() => m.patchSpace({ name: state.space, config: { accessType: 'TRUSTED' }, updateMask: 'config.accessType' }));
    return 'TRUSTED';
  }

  const groupCohost = (cohosts) => {
    const regular = Object.values(cohosts || {}).filter((c) => c.regular);
    if (!regular.length) return 'pending';
    return regular.every((c) => c.status === 'added') ? 'added' : 'fallback';
  };

  // ---------- publishSeries (E21) ----------

  // group: { id, cohortId, name, schedule: { tz, durationMin } }; sessions: [{ sessionId, startAt }] in session order;
  // members, facilitators: [{ uid, email, name }]. Returns the fields for group.calendar plus the instance map.
  async function publishSeries({ group, sessions, members = [], facilitators = [], summary, description = '', calendarId = defaultCalendarId, ctx = {} }) {
    if (!sessions?.length) throw new TypeError('publishSeries needs the group sessions');
    const timeZone = group.schedule?.tz;
    const durationMin = group.schedule?.durationMin;
    const ordered = [...sessions].sort((a, b) => toMs(a.startAt) - toMs(b.startAt));
    const plan = [];
    const prior = await readState(group.id);
    const { calendar: cal, meet: m } = clients(ctx, plan, prior);
    const eventId = prior?.eventId || eventIdFor(group.cohortId, group.id);
    const fm = filterGuests(facilitators, ctx);
    const mm = filterGuests(members, ctx);
    const body = seriesEvent({ eventId, summary: summary || group.name, description, timeZone, firstStartAt: ordered[0].startAt, durationMin, count: ordered.length, members: mm.keep, facilitators: fm.keep });

    let ev;
    try {
      ev = await call(() => cal.insertEvent({ calendarId, event: body, sendUpdates: sendUpdates(ctx) }));
    } catch (e) {
      if (e?.status !== 409) throw e;
      ev = await call(() => cal.getEvent({ calendarId, eventId })); // already written by an earlier try
    }

    // map our sessions to Google's instances, in order
    const items = ctx.dryRun ? [] : await allInstances(cal, calendarId, eventId);
    const instances = {};
    ordered.forEach((s, i) => {
      const g = items[i];
      instances[s.sessionId] = { id: g?.id || instanceIdFor(eventId, s.startAt), eventId, version: prior?.instances?.[s.sessionId]?.version || 1, startAt: toMs(s.startAt), cancelled: false };
    });

    // Meet space and co-hosts
    let space = prior?.space || '';
    const conferenceId = conferenceIdOf(ev);
    if (!space && conferenceId && m) {
      const sp = await call(() => m.getSpace({ name: `spaces/${conferenceId}` }));
      space = sp?.name || '';
    }
    const st = { space, accessType: prior?.accessType || '' };
    const cohosts = { ...(prior?.cohosts || {}) };
    for (const f of fm.keep) {
      if (cohosts[f.uid]?.status === 'added') continue;
      const r = m ? await trySetCohost(m, st, f) : { status: 'fallback', member: '' };
      cohosts[f.uid] = { status: r.status, member: r.member, regular: true, sessions: [] };
    }
    if (Object.values(cohosts).some((c) => c.status === 'fallback') && m) st.accessType = await ensureTrusted(m, st);

    const out = {
      calendarId,
      eventId,
      meetLink: meetLinkOf(ev),
      cohost: groupCohost(cohosts),
      instances,
      skipped: [...fm.skipped, ...mm.skipped],
      plan: ctx.dryRun ? plan : undefined,
    };
    await commit(ctx, group.id, {
      cohortId: group.cohortId, calendarId, eventId, timeZone, durationMin, meetLink: out.meetLink, conferenceId, space, accessType: st.accessType,
      cohost: out.cohost, cohosts, instances, count: ordered.length,
    }, {
      type: EVENT_TYPE.write,
      object: { kind: 'group', id: group.id, cohortId: group.cohortId },
      before: prior ? { eventId: prior.eventId, count: prior.count } : null,
      after: { op: 'publishSeries', eventId, count: ordered.length, guests: [...fm.keep, ...mm.keep].map((g) => g.uid), cohost: out.cohost },
    });
    return out;
  }

  // ---------- one instance ----------

  // E31 and the E36 restore. Refuses once the instance has started on Google (a started session never moves).
  async function moveInstance({ groupId, sessionId, version, startAt, durationMin, ctx = {} }) {
    const state = await needState(groupId);
    const ref = state.instances?.[sessionId];
    if (!ref) throw new GoogleError(`no calendar instance for session ${sessionId}`, { status: 404, reason: 'noInstance' });
    if (!Number.isInteger(version)) throw new TypeError('moveInstance needs the instance version');
    if (version <= (ref.version || 0)) return { changed: false, reason: 'stale', version: ref.version };
    if (now() >= ref.startAt) return { changed: false, reason: 'started', version: ref.version };
    const plan = [];
    const { calendar: cal } = clients(ctx, plan, state);
    const start = toMs(startAt);
    const len = durationMin || state.durationMin;
    const patchAt = (at) => call(() => cal.patchEvent({ calendarId: state.calendarId, eventId: ref.id, patch: { start: when(at, state.timeZone), end: when(at + len * MIN, state.timeZone) }, sendUpdates: 'all' }));
    await patchAt(start);
    // the version is checked again inside the commit: two moves at once never leave the older one stored (G19, M2)
    let newer = null;
    const wrote = await commit(ctx, groupId, (s) => {
      const cur = s?.instances?.[sessionId];
      if (cur && (cur.version || 0) >= version) {
        newer = cur;
        return null;
      }
      return { instances: { ...s.instances, [sessionId]: { ...cur, version, startAt: start } } };
    }, {
      type: EVENT_TYPE.write,
      object: { kind: 'session', id: sessionId, groupId },
      before: { startAt: ref.startAt, version: ref.version },
      after: { op: 'move', startAt: start, version },
    });
    if (!wrote && newer && !ctx.dryRun) {
      // a newer move was stored while this PATCH went out: put Google back on the newer time, which wins
      if (Number.isFinite(newer.startAt) && newer.startAt !== start) await patchAt(newer.startAt);
      return { changed: false, reason: 'stale', version: newer.version };
    }
    return { changed: true, version, plan: ctx.dryRun ? plan : undefined };
  }

  // E32: the instance is cancelled on Google; extendSeries adds the week at the end.
  async function cancelInstance({ groupId, sessionId, ctx = {} }) {
    const state = await needState(groupId);
    const ref = state.instances?.[sessionId];
    if (!ref) throw new GoogleError(`no calendar instance for session ${sessionId}`, { status: 404, reason: 'noInstance' });
    if (ref.cancelled) return { changed: false };
    const plan = [];
    const { calendar: cal } = clients(ctx, plan, state);
    await call(() => cal.patchEvent({ calendarId: state.calendarId, eventId: ref.id, patch: { status: 'cancelled' }, sendUpdates: 'all' }));
    await commit(ctx, groupId, (s) => ({ instances: { ...s.instances, [sessionId]: { ...s.instances[sessionId], cancelled: true } } }), {
      type: EVENT_TYPE.write, object: { kind: 'session', id: sessionId, groupId }, before: { cancelled: false }, after: { op: 'cancel', cancelled: true },
    });
    return { changed: true, plan: ctx.dryRun ? plan : undefined };
  }

  // E32 second half: COUNT + 1 on the master, and the new last instance belongs to sessionId.
  async function extendSeries({ groupId, sessionId, ctx = {} }) {
    const state = await needState(groupId);
    if (state.instances?.[sessionId]) return { changed: false, instance: state.instances[sessionId] };
    const plan = [];
    const { calendar: cal } = clients(ctx, plan, state);
    const count = (state.count || 0) + 1;
    await call(() => cal.patchEvent({ calendarId: state.calendarId, eventId: state.eventId, patch: { recurrence: [`RRULE:FREQ=WEEKLY;COUNT=${count}`] }, sendUpdates: 'all' }));
    const items = ctx.dryRun ? [] : await allInstances(cal, state.calendarId, state.eventId);
    const last = items[items.length - 1];
    const lastOurs = Math.max(...Object.values(state.instances).filter((i) => i.eventId === state.eventId).map((i) => i.startAt));
    const startAt = last ? originalStartOf(last) : lastOurs + WEEK;
    const instance = { id: last?.id || instanceIdFor(state.eventId, startAt), eventId: state.eventId, version: 1, startAt, cancelled: false };
    await commit(ctx, groupId, (s) => ({ count, instances: { ...s.instances, [sessionId]: instance } }), {
      type: EVENT_TYPE.write, object: { kind: 'group', id: groupId }, before: { count: state.count }, after: { op: 'extend', count, sessionId },
    });
    return { changed: true, instance, plan: ctx.dryRun ? plan : undefined };
  }

  // E33 and E35: one more event, same guests as the next live instance of the series, the same Meet link.
  async function addSession({ groupId, sessionId, startAt, durationMin, summary, description, ctx = {} }) {
    const state = await needState(groupId);
    if (state.instances?.[sessionId]) return { changed: false, instance: state.instances[sessionId] };
    const plan = [];
    const { calendar: cal } = clients(ctx, plan, state);
    const master = await call(() => cal.getEvent({ calendarId: state.calendarId, eventId: state.eventId }));
    const eventId = eventIdFor(state.cohortId, groupId, sessionId);
    const start = toMs(startAt);
    const len = durationMin || state.durationMin;
    const event = {
      id: eventId,
      summary: summary || master.summary,
      description: description ?? master.description ?? '',
      start: when(start, state.timeZone),
      end: when(start + len * MIN, state.timeZone),
      attendees: (master.attendees || []).filter((a) => !a.organizer && !a.self),
      guestsCanSeeOtherGuests: false,
      guestsCanInviteOthers: false,
      guestsCanModify: false,
      reminders: { useDefault: false, overrides: [] },
      visibility: 'private',
    };
    if (master.conferenceData) event.conferenceData = { conferenceId: master.conferenceData.conferenceId, conferenceSolution: master.conferenceData.conferenceSolution, entryPoints: master.conferenceData.entryPoints };
    try {
      await call(() => cal.insertEvent({ calendarId: state.calendarId, event, sendUpdates: 'all' }));
    } catch (e) {
      if (e?.status !== 409) throw e;
    }
    const instance = { id: eventId, eventId, version: 1, startAt: start, cancelled: false };
    await commit(ctx, groupId, (s) => ({ instances: { ...s.instances, [sessionId]: instance } }), {
      type: EVENT_TYPE.write, object: { kind: 'session', id: sessionId, groupId }, before: null, after: { op: 'add', startAt: start },
    });
    return { changed: true, instance, plan: ctx.dryRun ? plan : undefined };
  }

  // ---------- guests ----------

  // Adds or removes one email on one Google event (an instance or a standalone). Returns true when it changed.
  async function editAttendees(cal, state, eventId, { add, removeEmail }) {
    const ev = await call(() => cal.getEvent({ calendarId: state.calendarId, eventId }));
    if (ev.status === 'cancelled') return false;
    const list = ev.attendees || [];
    let next = list;
    if (add) {
      if (list.some((a) => normEmail(a.email) === add.email)) return false;
      next = [...list, add];
    } else {
      next = list.filter((a) => normEmail(a.email) !== removeEmail);
      if (next.length === list.length) return false;
    }
    await call(() => cal.patchEvent({ calendarId: state.calendarId, eventId, patch: { attendees: next }, sendUpdates: 'all' }));
    return true;
  }

  // role: 'member' | 'visitor' | 'facilitator' (a substitute: also made co-host).
  async function addInstanceGuest({ groupId, sessionId, guest, role = 'member', ctx = {} }) {
    const state = await needState(groupId);
    const ref = state.instances?.[sessionId];
    if (!ref) throw new GoogleError(`no calendar instance for session ${sessionId}`, { status: 404, reason: 'noInstance' });
    const { keep, skipped } = filterGuests([guest], ctx);
    if (!keep.length) return { changed: false, skipped };
    const plan = [];
    const { calendar: cal, meet: m } = clients(ctx, plan, state);
    const changed = await editAttendees(cal, state, ref.id, { add: attendee(guest, role === 'facilitator' ? 'facilitator' : 'member') });
    let cohost;
    if (role === 'facilitator') cohost = await addCohostInner(m, state, guest, { regular: false, sessionId }, ctx);
    await commit(ctx, groupId, cohost ? { cohosts: cohost.cohosts, accessType: cohost.accessType, cohost: cohost.group } : {}, {
      type: EVENT_TYPE.write, object: { kind: 'session', id: sessionId, groupId }, before: null, after: { op: 'addGuest', uid: guest.uid, role, changed, cohost: cohost?.status },
    });
    return { changed, cohost: cohost?.status, skipped, plan: ctx.dryRun ? plan : undefined };
  }

  async function removeInstanceGuest({ groupId, sessionId, guest, ctx = {} }) {
    const state = await needState(groupId);
    const ref = state.instances?.[sessionId];
    if (!ref) throw new GoogleError(`no calendar instance for session ${sessionId}`, { status: 404, reason: 'noInstance' });
    const plan = [];
    const { calendar: cal, meet: m } = clients(ctx, plan, state);
    const changed = await editAttendees(cal, state, ref.id, { removeEmail: normEmail(guest.email) });
    let cohost;
    const c = state.cohosts?.[guest.uid];
    if (c && !c.regular) cohost = await removeCohostInner(m, state, guest, { sessionId });
    await commit(ctx, groupId, cohost ? { cohosts: cohost.cohosts } : {}, {
      type: EVENT_TYPE.write, object: { kind: 'session', id: sessionId, groupId }, before: null, after: { op: 'removeGuest', uid: guest.uid, changed },
    });
    return { changed, plan: ctx.dryRun ? plan : undefined };
  }

  // Every instance of the group (series and standalone) that starts at or after fromAt, not cancelled.
  const remaining = (state, fromAt) => Object.entries(state.instances || {}).filter(([, i]) => !i.cancelled && i.startAt >= toMs(fromAt)).sort((a, b) => a[1].startAt - b[1].startAt);

  // From a moment on (E24, E41, undo of a removal). When nothing of the series has started yet, one change on the
  // master (one invite); otherwise one change per remaining instance, so past sessions stay on people's calendars.
  async function addSeriesGuest({ groupId, guest, role = 'member', fromAt, ctx = {} }) {
    return seriesGuest({ groupId, guest, role, fromAt, ctx, adding: true });
  }
  async function removeSeriesGuest({ groupId, guest, fromAt, ctx = {} }) {
    return seriesGuest({ groupId, guest, fromAt, ctx, adding: false });
  }

  async function seriesGuest({ groupId, guest, role, fromAt, ctx, adding }) {
    const state = await needState(groupId);
    const from = fromAt == null ? now() : toMs(fromAt);
    if (adding) {
      const { keep, skipped } = filterGuests([guest], ctx);
      if (!keep.length) return { changed: 0, skipped };
    }
    const plan = [];
    const { calendar: cal, meet: m } = clients(ctx, plan, state);
    const op = adding ? { add: attendee(guest, role === 'facilitator' ? 'facilitator' : 'member') } : { removeEmail: normEmail(guest.email) };
    const all = Object.values(state.instances || {});
    const seriesStarted = all.some((i) => i.eventId === state.eventId && i.startAt < from);
    let changed = 0;
    const targets = remaining(state, from);
    if (!seriesStarted) {
      if (await editAttendees(cal, state, state.eventId, op)) changed++;
      // instances changed one by one earlier are exceptions and keep their own list: fix those too
      for (const [, i] of targets) if (i.eventId === state.eventId && (await editAttendees(cal, state, i.id, op))) changed++;
    }
    for (const [, i] of targets) {
      if (!seriesStarted && i.eventId === state.eventId) continue;
      if (await editAttendees(cal, state, i.id, op)) changed++;
    }
    let cohost;
    if (role === 'facilitator' && adding) cohost = await addCohostInner(m, state, guest, { regular: true }, ctx);
    if (!adding && state.cohosts?.[guest.uid]) cohost = await removeCohostInner(m, state, guest, { all: true });
    await commit(ctx, groupId, cohost ? { cohosts: cohost.cohosts, accessType: cohost.accessType ?? state.accessType, cohost: groupCohost(cohost.cohosts) } : {}, {
      type: EVENT_TYPE.write, object: { kind: 'group', id: groupId }, before: null,
      after: { op: adding ? 'addSeriesGuest' : 'removeSeriesGuest', uid: guest.uid, fromAt: from, instances: changed },
    });
    return { changed, plan: ctx.dryRun ? plan : undefined };
  }

  // ---------- co-host ----------

  async function addCohostInner(m, state, guest, { regular, sessionId }, ctx) {
    const { keep } = filterGuests([guest], ctx);
    const cohosts = { ...(state.cohosts || {}) };
    const cur = cohosts[guest.uid];
    if (!keep.length) return { status: cur?.status || 'pending', cohosts, accessType: state.accessType, group: groupCohost(cohosts) };
    let entry = cur;
    if (!cur || cur.status !== 'added') {
      const r = m ? await trySetCohost(m, state, guest) : { status: 'fallback', member: '' };
      entry = { status: r.status, member: r.member, regular: !!(regular || cur?.regular), sessions: cur?.sessions || [] };
    } else entry = { ...cur, regular: !!(regular || cur.regular) };
    if (sessionId && !entry.regular) entry.sessions = [...new Set([...(entry.sessions || []), sessionId])];
    cohosts[guest.uid] = entry;
    let accessType = state.accessType || '';
    if (entry.status === 'fallback' && m) accessType = await ensureTrusted(m, state);
    state.accessType = accessType;
    return { status: entry.status, cohosts, accessType, group: groupCohost(cohosts) };
  }

  // A substitute keeps co-host while another covered session is still to come; a regular facilitator only loses it
  // when removed from the group (all).
  async function removeCohostInner(m, state, guest, { sessionId, all }) {
    const cohosts = { ...(state.cohosts || {}) };
    const cur = cohosts[guest.uid];
    if (!cur) return { cohosts };
    const left = all ? [] : (cur.sessions || []).filter((s) => s !== sessionId);
    if (left.length || (cur.regular && !all)) {
      cohosts[guest.uid] = { ...cur, sessions: left };
      return { cohosts };
    }
    if (cur.status === 'added' && cur.member && m) {
      try {
        await call(() => m.deleteMember({ name: cur.member }));
      } catch (e) {
        if (e?.status !== 404) throw e;
      }
    }
    delete cohosts[guest.uid];
    return { cohosts };
  }

  async function addCohost({ groupId, guest, regular = true, sessionId, ctx = {} }) {
    const state = await needState(groupId);
    const plan = [];
    const { meet: m } = clients(ctx, plan, state);
    const r = await addCohostInner(m, state, guest, { regular, sessionId }, ctx);
    await commit(ctx, groupId, { cohosts: r.cohosts, accessType: r.accessType, cohost: r.group }, {
      type: EVENT_TYPE.cohost, object: { kind: 'group', id: groupId }, before: { status: state.cohosts?.[guest.uid]?.status || null }, after: { uid: guest.uid, status: r.status },
    });
    return { status: r.status, cohost: r.group, plan: ctx.dryRun ? plan : undefined };
  }

  async function removeCohost({ groupId, guest, sessionId, ctx = {} }) {
    const state = await needState(groupId);
    const plan = [];
    const { meet: m } = clients(ctx, plan, state);
    const r = await removeCohostInner(m, state, guest, { sessionId, all: !sessionId });
    await commit(ctx, groupId, { cohosts: r.cohosts, cohost: groupCohost(r.cohosts) }, {
      type: EVENT_TYPE.cohost, object: { kind: 'group', id: groupId }, before: { status: state.cohosts?.[guest.uid]?.status || null }, after: { uid: guest.uid, status: r.cohosts[guest.uid]?.status || null },
    });
    return { removed: !r.cohosts[guest.uid], plan: ctx.dryRun ? plan : undefined };
  }

  // E36 read side: Google's view of the group, compared with ours. The caller (calendar sync job) decides.
  async function teamEdits({ groupId, ours, editors }) {
    const state = await needState(groupId);
    const cal = deps.calendar;
    const items = await allInstances(cal, state.calendarId, state.eventId);
    const standalone = [];
    for (const i of Object.values(state.instances || {})) {
      if (i.eventId !== state.eventId) {
        try {
          standalone.push(await instanceEvent(cal, state, i));
        } catch (e) {
          if (e?.status !== 404 && e?.status !== 410) throw e;
        }
      }
    }
    return findTeamEdits(ours, [...items, ...standalone], state, editors);
  }

  return {
    publishSeries, moveInstance, cancelInstance, extendSeries, addSession,
    addInstanceGuest, removeInstanceGuest, addSeriesGuest, removeSeriesGuest,
    addCohost, removeCohost, teamEdits, readState,
  };
}

// ---------- real clients (fetch, no npm dependency) ----------

// getAccessToken: async () => an OAuth access token for the AISIN Google account. wire.js reads the refresh token an
// admin stored with Connect Google Calendar in Settings, Connected services (connect.js, encrypted with MAIL_KEY) first,
// and the old GOOGLE_CAL_REFRESH and GOOGLE_CAL_CLIENT secrets only when nothing is connected.
// Scopes: calendar.events, meetings.space.created.
async function googleFetch(fetchImpl, getAccessToken, method, url, body) {
  let token;
  try {
    token = await getAccessToken();
  } catch (e) {
    throw new GoogleError(`Google sign-in: ${e?.message || e}`, { status: 401, reason: 'invalid_grant' });
  }
  const res = await fetchImpl(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = {};
  }
  if (!res.ok) {
    const err = json.error || {};
    const reason = err.errors?.[0]?.reason || err.status || (typeof json.error === 'string' ? json.error : '');
    const ra = Number(res.headers?.get?.('retry-after'));
    throw new GoogleError(`${method} ${url.split('?')[0]}: ${res.status} ${err.message || ''}`.trim(), { status: res.status, reason, retryAfterMs: Number.isFinite(ra) && ra > 0 ? ra * 1000 : 0 });
  }
  return json;
}

const CAL = 'https://www.googleapis.com/calendar/v3';
const MEET = 'https://meet.googleapis.com';
const enc = encodeURIComponent;
const qs = (o) => Object.entries(o).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}=${enc(v)}`).join('&');

export function httpCalendarClient({ getAccessToken, fetchImpl = fetch }) {
  const f = (method, url, body) => googleFetch(fetchImpl, getAccessToken, method, url, body);
  return {
    insertEvent: ({ calendarId, event, sendUpdates = 'all' }) => f('POST', `${CAL}/calendars/${enc(calendarId)}/events?${qs({ conferenceDataVersion: 1, sendUpdates })}`, event),
    getEvent: ({ calendarId, eventId }) => f('GET', `${CAL}/calendars/${enc(calendarId)}/events/${enc(eventId)}`),
    patchEvent: ({ calendarId, eventId, patch, sendUpdates = 'all' }) => f('PATCH', `${CAL}/calendars/${enc(calendarId)}/events/${enc(eventId)}?${qs({ conferenceDataVersion: 1, sendUpdates })}`, patch),
    listInstances: ({ calendarId, eventId, pageToken }) => f('GET', `${CAL}/calendars/${enc(calendarId)}/events/${enc(eventId)}/instances?${qs({ showDeleted: true, maxResults: 250, pageToken })}`),
  };
}

// spaces.members (COHOST) is in the Meet REST API v2beta (Developer Preview, DECISIONS-v3); spaces.get and patch are v2.
export function httpMeetClient({ getAccessToken, fetchImpl = fetch }) {
  const f = (method, url, body) => googleFetch(fetchImpl, getAccessToken, method, url, body);
  return {
    getSpace: ({ name }) => f('GET', `${MEET}/v2/${name}`),
    patchSpace: ({ name, config, updateMask }) => f('PATCH', `${MEET}/v2/${name}?${qs({ updateMask })}`, { config }),
    createMember: ({ space, email, role }) => f('POST', `${MEET}/v2beta/${space}/members`, { email, role }),
    deleteMember: ({ name }) => f('DELETE', `${MEET}/v2beta/${name}`),
  };
}
