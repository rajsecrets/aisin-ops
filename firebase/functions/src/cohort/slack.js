// The Slack bot of the cohort system v2 (2.11, task T21; LOGIC E12, E41, E48, E66, E70, cases 57, 66, 71;
// DECISIONS-v3 B6: one private channel per group plus one for logistics, member emails hidden in the workspace).
//
// What it does
//   ensureGroupChannel   one private channel per group, made once (the name comes from the cohort, track and group
//                        names). Its id goes on groups/{id}.calendar.slackChannel.
//   ensureLogistics      one private logistics channel per cohort.
//   addToGroup           a person into their group channel, by the email of their account (users.lookupByEmail).
//                        Someone not yet in the workspace is "pending": their page keeps "Join Slack" (case 66) and
//                        retryPending adds them once they have joined through the invite link.
//   addToLogistics       a person into the cohort's logistics channel (E12 confirm, a facilitator who accepts).
//   removeFromGroup      a person out of a group channel (E70: switch, removal, move to the next cohort, end).
//   moveMember           removeFromGroup on the old group, addToGroup on the new (E41).
//   removeEverywhere     every group channel and the logistics channel (Withdrew, account deleted, case 71).
//   publishGroups        at publish (E20): each group's channel, everyone of it in, and the logistics channel.
//   retryPending         the pending people of a group (and of logistics) tried again.
//   inviteAlumni         the alumni channel when a certificate is issued (E66, auto.alumniChannel).
//   slackJobs(service)   the job specs for the job runner (jobs.js runner.register), one per action above.
//
// When the bot can not act (a missing scope, a plan limit, a revoked token, a channel someone else holds), nothing is
// thrown: a slackTask Approval goes to Needs you for the team with `people`, one per subject while Waiting (I30), and
// the result says showJoinLink so the person's page falls back to the plain invite link (review admin H5).
// Quota (HTTP 429, error ratelimited, honouring Retry-After) and Slack's server errors are retried here a few times
// with backoff; after that the error goes up with .retryable and .retryAfterMs, so the job runner retries it with its
// own job key (jobs.js isRetryable and retryAfterMs read both).
//
// Modes: run through the job runner (slackJobs), which reads auto.slack or auto.alumniChannel at fire time, skips on
// Off and holds an Ask me first item until it is approved. A direct call without ctx.mode reads the mode itself:
// Off does nothing, Ask me first without ctx.approval does nothing and says so (schedule it through the runner).
// Test mode (ctx.testMode, from jobs.js testModeOn; on unless the cohort turned it off): channels get a "test-"
// name and their own state, only addresses in teamEmails(cohort) are invited, and nothing is written on the group
// or member records. Dry run (ctx.dryRun): no Slack call and no write; the result lists the calls that would be made.
//
// Privacy: emails are looked up when needed (deps.emailOf(uid), or person.email from the caller) and never written to
// the state, the approvals or the event log; only uids and Slack user ids are kept.
//
// State: cohortSlack/{id}, server only (Admin SDK; the rules' default deny keeps every browser out):
//   g-{groupId} | c-{cohortId} | alumni  (with "t-" in front in test mode)
//   { kind: 'group'|'logistics'|'alumni', cohortId, groupId?, channel, name, test,
//     members: { <uid>: { status: 'in'|'pending'|'removed'|'skipped', slackUser?, at } }, updatedAt }
// Every change of state writes one event (T02 writeEvent) in the same transaction: slack.channel, slack.invite,
// slack.pending, slack.remove, slack.alumni, slack.task.
//
// Interface (the real one, httpSlackClient, talks to the Slack Web API over fetch with no npm dependency; tests fake it):
//   createChannel({ name, isPrivate })          -> { id, name }          conversations.create
//   findChannel({ name })                       -> { id, name } | null   conversations.list (private, every page)
//   lookupByEmail({ email })                    -> { id }                users.lookupByEmail
//   invite({ channel, user })                   -> {}                    conversations.invite
//   kick({ channel, user })                     -> {}                    conversations.kick
// Errors are SlackError { error (Slack's code), status, retryAfterMs }.

import { createHash } from 'node:crypto';

export const SLACK = Object.freeze({
  state: 'cohortSlack',
  approvals: 'approvals',
  approvalKind: 'slackTask',
  power: 'people',
  keys: Object.freeze({ group: 'auto.slack', alumni: 'auto.alumniChannel' }),
  step: 'slack', // members/{id}.onboarding.slack: set once the person is in, so the page stops showing Join Slack
  alumniName: 'aisin-alumni',
  nameMax: 80,
  types: Object.freeze({
    channel: 'slack.channel',
    invite: 'slack.invite',
    pending: 'slack.pending',
    remove: 'slack.remove',
    alumni: 'slack.alumni',
    task: 'slack.task',
  }),
});

const SYSTEM = 'system';
const UID = /^[A-Za-z0-9_-]{1,128}$/;
const ID = /^[A-Za-z0-9_-]{1,100}$/;
// members/{cohortId}_{uid}: the same id as shared/schemas/cohort.js memberId (not bundled into functions/shared yet)
const memberId = (cohortId, uid) => `${cohortId}_${uid}`;

// ---------- errors and backoff ----------

export class SlackError extends Error {
  constructor(error, { method = '', status = 200, retryAfterMs = 0, needed = '' } = {}) {
    super(`slack ${method || 'call'}: ${error}`);
    this.name = 'SlackError';
    this.error = String(error || 'unknown_error');
    this.method = method;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    if (needed) this.needed = needed; // the scope Slack says is missing
  }
}

const RETRY = new Set(['ratelimited', 'rate_limited', 'internal_error', 'fatal_error', 'service_unavailable', 'request_timeout', 'network_error']);
// The bot can not do this at all until a person changes something in Slack (scopes, plan, token, channel).
const CANNOT = new Set([
  'not_authed',
  'invalid_auth',
  'account_inactive',
  'token_revoked',
  'token_expired',
  'no_permission',
  'missing_scope',
  'not_allowed_token_type',
  'restricted_action',
  'paid_only',
  'paid_teams_only',
  'team_access_not_granted',
  'ekm_access_denied',
  'org_login_required',
  'access_denied',
  'is_archived',
  'channel_not_found',
  'not_in_channel',
  'method_deprecated',
  'user_is_restricted',
  'user_is_ultra_restricted',
  'invalid_name',
  'invalid_name_specials',
  'invalid_name_maxlength',
  'invalid_name_required',
  'invalid_name_punctuation',
  'name_taken',
]);

export const isRetryable = (e) => !!e && (e.status === 429 || e.status >= 500 || RETRY.has(e.error) || e.code === 'ETIMEDOUT' || e.code === 'ECONNRESET');
export const cannotAct = (e) => !!e && !isRetryable(e) && CANNOT.has(e.error);

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function withBackoff(fn, { attempts = 4, baseMs = 500, maxMs = 30000, sleep = defaultSleep, random = Math.random } = {}) {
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

// ---------- names and people ----------

// Slack channel names: lower case letters, digits, '-' and '_', at most 80 characters, no spaces or dots.
export function slug(s) {
  return String(s ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '');
}

// suffix: a short hash of the record's id, kept whole when the name is cut, so two groups (or two cohorts) whose names
// slug or cut to the same text never share a channel (G19, M5)
function fit(parts, test, suffix = '') {
  const prefix = test ? 'test-' : '';
  const name = slug(parts.filter(Boolean).map(slug).filter(Boolean).join('-'));
  const end = suffix ? `-${suffix}` : '';
  return `${`${prefix}${name}`.slice(0, SLACK.nameMax - end.length).replace(/[-_]+$/, '')}${end}`;
}
export const idSuffix = (kind, id) => createHash('sha256').update(`${kind}:${id}`, 'utf8').digest('hex').slice(0, 6);

const cohortPart = (cohort) => cohort?.slug || cohort?.name || cohort?.id;

// e.g. "cohort-3-governance-group-a-1f3c9a"; the track part is the track's name when the cohort lists it, the end is
// idSuffix of the group id
export function groupChannelName(cohort, group, { test = false } = {}) {
  const track = (cohort?.tracks || []).find((t) => t && t.id === group?.trackId);
  return fit([cohortPart(cohort), track?.name || group?.trackId, group?.name || group?.id], test, idSuffix('group', group?.id ?? group?.name));
}
export const logisticsChannelName = (cohort, { test = false } = {}) => fit([cohortPart(cohort), 'logistics'], test, idSuffix('cohort', cohort?.id ?? cohortPart(cohort)));
export const alumniChannelName = (name = SLACK.alumniName, { test = false } = {}) => fit([name], test);

export const normEmail = (e) => String(e ?? '').trim().toLowerCase();

export const stateIdFor = (kind, id, test) => `${test ? 't-' : ''}${kind === 'group' ? `g-${id}` : kind === 'logistics' ? `c-${id}` : 'alumni'}`;

const short = (s, n = 300) => String(s ?? '').replace(/\s+/g, ' ').slice(0, n);
const hash = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
const safeId = (s) => String(s).replace(/[^A-Za-z0-9_-]/g, '_');
// the same id scheme as jobs.js approvalId: {kind}_{subject}
export const approvalIdFor = (objectRef) => `${SLACK.approvalKind}_${safeId(objectRef)}`.slice(0, 200);

// ---------- the service ----------

// deps: { db (Admin Firestore), slack (the client above), writeEvent (events.js writeEvent(tx, input, { db }) bound,
//         or the job runner's ctx.writeEvent), getSetting (shared/settings.js), emailOf(uid) -> email (Auth or
//         users/{uid}), teamEmails(cohort) -> [emails] (default cohort.testRecipients, as jobs.js; ctx.teamEmails wins, it comes from cohortPrivate),
//         alumniName, now, sleep, random, backoff (withBackoff options) }
export function createSlackService(deps) {
  const { db, slack, getSetting } = deps || {};
  if (!db || typeof deps.writeEvent !== 'function') throw new TypeError('createSlackService needs db and writeEvent');
  const now = deps.now || (() => Date.now());
  const teamEmails = deps.teamEmails || ((cohort) => cohort?.testRecipients ?? []);
  const backoffOpts = { sleep: deps.sleep, random: deps.random, ...(deps.backoff || {}) };
  const call = (fn) => withBackoff(fn, backoffOpts);
  const stamp = () => new Date(now());

  const stateRef = (id) => db.doc(`${SLACK.state}/${id}`);

  // ---- context ----
  function context(ctx = {}) {
    const cohort = ctx.cohort;
    const cohortId = ctx.cohortId || cohort?.id;
    if (!cohort || typeof cohortId !== 'string' || !ID.test(cohortId)) throw new TypeError('slack: ctx needs the cohort record and its id');
    return {
      ...ctx,
      cohort,
      cohortId,
      test: ctx.testMode !== false,
      dryRun: ctx.dryRun === true,
      actor: ctx.actor || SYSTEM,
      plan: ctx.plan || [],
      write: ctx.writeEvent || deps.writeEvent,
    };
  }

  // A direct call (no ctx.mode from the runner) reads the mode itself. Returns a result to stop with, or null to go on.
  function gate(c, key, trackId) {
    if (c.mode === undefined) {
      if (typeof getSetting !== 'function') throw new TypeError('slack: a direct call needs deps.getSetting or ctx.mode');
      c.mode = getSetting(c.cohort, trackId ?? null, key);
    }
    if (c.mode === 'Off') return { status: 'off', showJoinLink: true };
    if (c.mode === 'AskFirst' && !c.approval && c.approved !== true) return { status: 'askFirst', showJoinLink: true };
    return null;
  }

  // The client, or one that only records what it would do (dry run).
  function client(c) {
    if (!c.dryRun) return slack;
    const rec = (method, out) => async (args) => {
      const { email, ...safe } = args || {};
      c.plan.push({ method, ...safe, ...(email !== undefined ? { email: 'hidden' } : {}) });
      return out(args);
    };
    return {
      createChannel: rec('conversations.create', (a) => ({ id: `DRY_${a.name}`, name: a.name })),
      findChannel: rec('conversations.list', () => null),
      lookupByEmail: rec('users.lookupByEmail', () => ({ id: 'DRY_USER' })),
      invite: rec('conversations.invite', () => ({})),
      kick: rec('conversations.kick', () => ({})),
    };
  }

  async function readState(id) {
    const s = await stateRef(id).get();
    return s.exists ? s.data() : null;
  }

  // One transaction: the state change, the record changes and the event. fn(before) returns
  // { patch, event, extra?: [[ref, data]], memberRef? } or null for no change. Skipped in a dry run.
  async function commit(c, id, fn) {
    if (c.dryRun) return { changed: true };
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(stateRef(id));
      const before = snap.exists ? snap.data() : null;
      let memberSnap = null;
      const probe = fn(before, null);
      if (probe?.memberRef) memberSnap = await tx.get(probe.memberRef);
      const out = probe?.memberRef ? fn(before, memberSnap) : probe;
      if (!out) return { changed: false };
      tx.set(stateRef(id), { ...out.patch, updatedAt: stamp() }, { merge: true });
      for (const [ref, data] of out.extra || []) tx.set(ref, data, { merge: true });
      await c.write(tx, { cohortId: c.cohortId, actor: c.actor, reason: c.reason ? short(c.reason, 1000) : undefined, ...out.event });
      return { changed: true };
    });
  }

  // ---- Needs you ----
  // One slackTask per subject while it Waits (I30). The payload holds uids and Slack's error code, never an email.
  async function raise(c, { subject, action, error, needed, uid, groupId }) {
    const id = approvalIdFor(subject);
    if (c.dryRun) {
      c.plan.push({ method: 'needsYou', approvalId: id, action, error });
      return id;
    }
    const ref = db.collection(SLACK.approvals).doc(id);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const d = snap.exists ? snap.data() : null;
      if (d && d.state === 'Waiting') return;
      const preview = needed
        ? `The Slack bot needs the ${needed} permission to ${action}. Add it in the Slack app settings, then retry.`
        : `The Slack bot could not ${action} (Slack said ${error}). Do it by hand in Slack, or fix the connection and retry.`;
      tx.set(ref, {
        kind: SLACK.approvalKind,
        cohortId: c.cohortId,
        subject,
        data: { action, error: short(error, 80), ...(needed ? { needed: short(needed, 120) } : {}), ...(uid ? { uid } : {}), ...(groupId ? { groupId } : {}) },
        prepared: { preview },
        powerNeeded: SLACK.power,
        state: 'Waiting',
        askAgainAt: null,
        createdAt: stamp(),
        updatedAt: stamp(),
      });
      await c.write(tx, {
        cohortId: c.cohortId,
        type: SLACK.types.task,
        actor: c.actor,
        object: `${SLACK.approvals}/${id}`,
        before: d ? { state: d.state } : null,
        after: { state: 'Waiting', action, error: short(error, 80) },
      });
    });
    return id;
  }

  // Runs fn; a refusal the bot can not get past becomes a Needs you item and the link-only fallback.
  async function guarded(c, info, fn) {
    try {
      return await fn();
    } catch (e) {
      if (!cannotAct(e)) throw e;
      const approvalId = await raise(c, { ...info, error: e.error, needed: e.needed });
      return { status: 'cannotAct', error: e.error, approvalId, showJoinLink: true };
    }
  }

  // ---- channels ----
  async function ensureChannel(c, { kind, id, name, objectRef, groupId }) {
    const sid = stateIdFor(kind, id, c.test);
    const state = await readState(sid);
    if (state?.channel) return { channel: state.channel, name: state.name, stateId: sid, created: false };
    const api = client(c);
    let ch;
    try {
      ch = await call(() => api.createChannel({ name, isPrivate: true }));
    } catch (e) {
      if (e?.error !== 'name_taken') throw e;
      // made by us before the state was written (a crash between the two): the bot is a member, so list finds it.
      // Never adopt a channel another record already holds: that would invite these people into someone else's
      // private channel (G19, M5).
      ch = await call(() => api.findChannel({ name }));
      if (!ch) throw e;
      const held = await db.collection(SLACK.state).where('channel', '==', ch.id).get();
      if (held.docs.some((d) => d.id !== sid)) throw e;
    }
    const extra = [];
    if (kind === 'group' && !c.test) extra.push([db.doc(`groups/${groupId}`), { calendar: { slackChannel: ch.id }, updatedAt: stamp() }]);
    await commit(c, sid, (before) =>
      before?.channel
        ? null
        : {
            patch: { kind, cohortId: c.cohortId, ...(groupId ? { groupId } : {}), channel: ch.id, name: ch.name || name, test: c.test },
            extra,
            event: { type: SLACK.types.channel, object: objectRef, before: null, after: { slackChannel: ch.id, kind, test: c.test } },
          },
    );
    return { channel: ch.id, name: ch.name || name, stateId: sid, created: true };
  }

  async function groupChannel(c, group) {
    if (!group || !ID.test(group.id || '')) throw new TypeError('slack: group needs its id');
    return ensureChannel(c, { kind: 'group', id: group.id, groupId: group.id, name: groupChannelName(c.cohort, group, { test: c.test }), objectRef: `groups/${group.id}` });
  }
  const logisticsChannel = (c) => ensureChannel(c, { kind: 'logistics', id: c.cohortId, name: logisticsChannelName(c.cohort, { test: c.test }), objectRef: `cohorts/${c.cohortId}` });
  const alumniChannel = (c) => ensureChannel(c, { kind: 'alumni', id: 'alumni', name: alumniChannelName(deps.alumniName, { test: c.test }), objectRef: `cohorts/${c.cohortId}` });

  // ---- people ----
  async function emailFor(person) {
    if (person.email) return normEmail(person.email);
    if (typeof deps.emailOf !== 'function') throw new TypeError('slack: no email for the person and no deps.emailOf');
    return normEmail(await deps.emailOf(person.uid));
  }

  function checkPerson(person) {
    if (!person || typeof person.uid !== 'string' || !UID.test(person.uid)) throw new TypeError('slack: person needs a uid');
  }

  // One person into one channel. eventType: slack.invite (or slack.alumni).
  async function join(c, ch, person, { eventType = SLACK.types.invite } = {}) {
    checkPerson(person);
    const { uid } = person;
    const state = (await readState(ch.stateId)) || {};
    const was = state.members?.[uid];
    if (was?.status === 'in') return { uid, status: 'in', changed: false };
    const email = await emailFor(person);
    if (c.test) {
      const team = new Set((c.teamEmails ?? teamEmails(c.cohort) ?? []).map(normEmail));
      if (!team.has(email)) return { uid, status: 'skipped', reason: 'testMode' };
    }
    const api = client(c);
    let user = was?.slackUser;
    if (!user) {
      try {
        user = (await call(() => api.lookupByEmail({ email })))?.id;
      } catch (e) {
        if (e?.error !== 'users_not_found') throw e;
        user = null;
      }
    }
    const objectRef = `members/${memberId(c.cohortId, uid)}`;
    if (!user) {
      // case 66: not in the workspace yet; the page keeps Join Slack, retryPending tries again
      await commit(c, ch.stateId, (before) =>
        before?.members?.[uid]?.status === 'pending'
          ? null
          : {
              patch: { members: { [uid]: { status: 'pending', at: stamp() } } },
              event: { type: SLACK.types.pending, object: objectRef, before: { slack: before?.members?.[uid]?.status ?? null }, after: { slack: 'pending', channel: ch.channel } },
            },
      );
      return { uid, status: 'pending', showJoinLink: true };
    }
    try {
      await call(() => api.invite({ channel: ch.channel, user }));
    } catch (e) {
      if (e?.error !== 'already_in_channel') throw e;
    }
    const memberRef = c.test ? null : db.doc(`members/${memberId(c.cohortId, uid)}`);
    await commit(c, ch.stateId, (before, memberSnap) => {
      if (before?.members?.[uid]?.status === 'in') return null;
      const extra = [];
      if (memberSnap?.exists && !memberSnap.data()?.onboarding?.[SLACK.step]) extra.push([memberRef, { onboarding: { [SLACK.step]: stamp() }, updatedAt: stamp() }]);
      return {
        memberRef,
        patch: { members: { [uid]: { status: 'in', slackUser: user, at: stamp() } } },
        extra,
        event: { type: eventType, object: objectRef, before: { slack: before?.members?.[uid]?.status ?? null }, after: { slack: 'in', channel: ch.channel } },
      };
    });
    return { uid, status: 'in', changed: true };
  }

  // One person out of one channel, by the Slack id kept when they were added: no email needed.
  async function leave(c, kind, id, uid) {
    if (typeof uid !== 'string' || !UID.test(uid)) throw new TypeError('slack: person needs a uid');
    const sid = stateIdFor(kind, id, c.test);
    const state = await readState(sid);
    const was = state?.members?.[uid];
    if (!state?.channel || !was || was.status === 'removed' || was.status === 'skipped') return { uid, status: 'notThere', changed: false };
    if (was.status === 'in' && was.slackUser) {
      try {
        await call(() => client(c).kick({ channel: state.channel, user: was.slackUser }));
      } catch (e) {
        // already gone from the channel, or from the workspace: the end we wanted
        if (!['not_in_channel', 'user_not_found', 'cant_kick_self'].includes(e?.error)) throw e;
      }
    }
    await commit(c, sid, (before) =>
      !before?.members?.[uid] || before.members[uid].status === 'removed'
        ? null
        : {
            patch: { members: { [uid]: { status: 'removed', at: stamp() } } },
            event: { type: SLACK.types.remove, object: `members/${memberId(c.cohortId, uid)}`, before: { slack: before.members[uid].status }, after: { slack: 'removed', channel: state.channel } },
          },
    );
    return { uid, status: 'removed', changed: true };
  }

  const done = (c, r) => (c.dryRun ? { ...r, plan: c.plan } : r);

  // ---- the actions ----

  async function ensureGroupChannel(ctx, { group }) {
    const c = context(ctx);
    const stop = gate(c, SLACK.keys.group, group?.trackId);
    if (stop) return stop;
    return done(c, await guarded(c, { subject: `groups/${group.id}`, action: 'make the group channel', groupId: group.id }, async () => ({ status: 'ok', ...(await groupChannel(c, group)) })));
  }

  async function ensureLogistics(ctx) {
    const c = context(ctx);
    const stop = gate(c, SLACK.keys.group, null);
    if (stop) return stop;
    return done(c, await guarded(c, { subject: `cohorts/${c.cohortId}`, action: 'make the logistics channel' }, async () => ({ status: 'ok', ...(await logisticsChannel(c)) })));
  }

  async function addToGroup(ctx, { group, person }) {
    const c = context(ctx);
    const stop = gate(c, SLACK.keys.group, group?.trackId);
    if (stop) return stop;
    checkPerson(person);
    const r = await guarded(c, { subject: `members/${memberId(c.cohortId, person.uid)}`, action: 'add a person to their group channel', uid: person.uid, groupId: group.id }, async () =>
      join(c, await groupChannel(c, group), person),
    );
    return done(c, r);
  }

  async function addToLogistics(ctx, { person, trackId = null }) {
    const c = context(ctx);
    const stop = gate(c, SLACK.keys.group, trackId);
    if (stop) return stop;
    checkPerson(person);
    const r = await guarded(c, { subject: `members/${memberId(c.cohortId, person.uid)}`, action: 'add a person to the logistics channel', uid: person.uid }, async () =>
      join(c, await logisticsChannel(c), person),
    );
    return done(c, r);
  }

  async function removeFromGroup(ctx, { group, person }) {
    const c = context(ctx);
    const stop = gate(c, SLACK.keys.group, group?.trackId);
    if (stop) return stop;
    checkPerson(person);
    const r = await guarded(c, { subject: `members/${memberId(c.cohortId, person.uid)}`, action: 'remove a person from a group channel', uid: person.uid, groupId: group.id }, async () =>
      leave(c, 'group', group.id, person.uid),
    );
    return done(c, r);
  }

  // E41: out of the old group's channel, into the new one's
  async function moveMember(ctx, { from, to, person }) {
    const c = context(ctx);
    const stop = gate(c, SLACK.keys.group, to?.trackId);
    if (stop) return stop;
    checkPerson(person);
    const info = { subject: `members/${memberId(c.cohortId, person.uid)}`, action: 'move a person between group channels', uid: person.uid, groupId: to.id };
    const out = await guarded(c, info, async () => {
      const left = await leave(c, 'group', from.id, person.uid);
      const joined = await join(c, await groupChannel(c, to), person);
      return { status: joined.status, left: left.status, joined: joined.status, ...(joined.showJoinLink ? { showJoinLink: true } : {}) };
    });
    return done(c, out);
  }

  // Withdrew, removed from the cohort, or the account deleted (case 71): every group channel and logistics.
  async function removeEverywhere(ctx, { groupIds = [], person }) {
    const c = context(ctx);
    const stop = gate(c, SLACK.keys.group, null);
    if (stop) return stop;
    checkPerson(person);
    const info = { subject: `members/${memberId(c.cohortId, person.uid)}`, action: 'remove a person from the cohort channels', uid: person.uid };
    const out = await guarded(c, info, async () => {
      const results = [];
      for (const g of groupIds) results.push({ groupId: g, ...(await leave(c, 'group', g, person.uid)) });
      results.push({ logistics: true, ...(await leave(c, 'logistics', c.cohortId, person.uid)) });
      return { status: 'removed', results };
    });
    return done(c, out);
  }

  // E20 publish: each group's channel, its facilitators and members in, and everyone in logistics.
  // people: { <uid>: { email? } } (optional; deps.emailOf fills the rest)
  async function publishGroups(ctx, { groups, people = {} }) {
    const c = context(ctx);
    const out = [];
    const everyone = new Set();
    for (const group of groups) {
      const gc = { ...c, mode: ctx.mode };
      const stop = gate(gc, SLACK.keys.group, group.trackId);
      if (stop) {
        out.push({ groupId: group.id, ...stop });
        continue;
      }
      const r = await guarded(c, { subject: `groups/${group.id}`, action: 'set up the group channel', groupId: group.id }, async () => {
        const ch = await groupChannel(c, group);
        const members = [];
        for (const uid of [...(group.facilitatorUids || []), ...(group.memberUids || [])]) {
          everyone.add(uid);
          members.push(await join(c, ch, { uid, ...(people[uid] || {}) }));
        }
        return { status: 'ok', channel: ch.channel, members };
      });
      out.push({ groupId: group.id, ...r });
    }
    let logistics = null;
    if (everyone.size) {
      logistics = await guarded(c, { subject: `cohorts/${c.cohortId}`, action: 'set up the logistics channel' }, async () => {
        const ch = await logisticsChannel(c);
        const members = [];
        for (const uid of everyone) members.push(await join(c, ch, { uid, ...(people[uid] || {}) }));
        return { status: 'ok', channel: ch.channel, members };
      });
    }
    return done(c, { status: 'ok', groups: out, logistics });
  }

  // The people still pending in a group (and in logistics) tried again: after they joined the workspace.
  async function retryPending(ctx, { group = null, people = {} } = {}) {
    const c = context(ctx);
    const stop = gate(c, SLACK.keys.group, group?.trackId);
    if (stop) return stop;
    const results = [];
    const targets = [];
    if (group) targets.push(['group', group.id, () => groupChannel(c, group)]);
    targets.push(['logistics', c.cohortId, () => logisticsChannel(c)]);
    for (const [kind, id, open] of targets) {
      const state = await readState(stateIdFor(kind, id, c.test));
      const pending = Object.entries(state?.members || {}).filter(([, m]) => m.status === 'pending').map(([uid]) => uid);
      if (!pending.length) continue;
      const r = await guarded(c, { subject: kind === 'group' ? `groups/${id}` : `cohorts/${id}`, action: 'add people who joined Slack', ...(kind === 'group' ? { groupId: id } : {}) }, async () => {
        const ch = await open();
        const members = [];
        for (const uid of pending) members.push(await join(c, ch, { uid, ...(people[uid] || {}) }));
        return { status: 'ok', members };
      });
      results.push({ kind, id, ...r });
    }
    return done(c, { status: 'ok', results });
  }

  // E66: a certificate was issued; the alumni channel, or the link when the bot can not.
  async function inviteAlumni(ctx, { person, trackId = null }) {
    const c = context(ctx);
    const stop = gate(c, SLACK.keys.alumni, trackId);
    if (stop) return stop;
    checkPerson(person);
    const r = await guarded(c, { subject: `members/${memberId(c.cohortId, person.uid)}`, action: 'add a person to the alumni channel', uid: person.uid }, async () =>
      join(c, await alumniChannel(c), person, { eventType: SLACK.types.alumni }),
    );
    return done(c, r);
  }

  // For the person's page and the People list: is the plain Join Slack link still needed?
  async function personStatus(ctx, { uid, groupId = null }) {
    const c = context(ctx);
    const where = [['logistics', c.cohortId]];
    if (groupId) where.push(['group', groupId]);
    const out = {};
    for (const [kind, id] of where) out[kind] = (await readState(stateIdFor(kind, id, c.test)))?.members?.[uid]?.status ?? null;
    out.showJoinLink = !Object.values(out).includes('in');
    return out;
  }

  return { ensureGroupChannel, ensureLogistics, addToGroup, addToLogistics, removeFromGroup, moveMember, removeEverywhere, publishGroups, retryPending, inviteAlumni, personStatus };
}

// ---------- job specs for the runner (jobs.js runner.register(name, spec)) ----------
// Each job reads what it needs from Firestore at fire time; the job data carries ids only, never an email.
//   slackPublish      objectRef groups/{id}                       the channel and everyone of the group
//   slackJoin         objectRef members/{cohortId}_{uid}          data { groupId? }: logistics, and the group if given
//   slackLeave        objectRef members/{cohortId}_{uid}          data { groupId } or { everywhere: true, groupIds }
//   slackMove         objectRef members/{cohortId}_{uid}          data { fromGroupId, toGroupId }
//   slackPending      objectRef groups/{id}                       retryPending (a sweep, or Slack's team_join event)
//   slackAlumni       objectRef members/{cohortId}_{uid}          E66
export function slackJobs(service, { db }) {
  const readGroup = async (id) => {
    const s = await db.doc(`groups/${id}`).get();
    if (!s.exists) throw Object.assign(new Error(`group ${id} not found`), { retryable: false });
    return { id, ...s.data() };
  };
  const uidOf = (ctx) => String(ctx.objectId || '').slice(ctx.cohortId.length + 1);
  const base = { provider: 'slack', automation: SLACK.keys.group, approval: { kind: SLACK.approvalKind, power: SLACK.power } };
  const withCohort = (ctx) => ({ ...ctx, cohort: { id: ctx.cohortId, ...ctx.cohort } });
  // the preview an Ask me first item shows: what would happen once approved
  const plan = (run) => async (ctx) => run({ ...ctx, dryRun: true, approved: true });
  const make = (run, extra = {}) => ({ ...base, ...extra, run: (ctx) => run(withCohort(ctx)), plan: plan((ctx) => run(withCohort(ctx))) });
  return {
    slackPublish: make(async (ctx) => service.publishGroups(ctx, { groups: [await readGroup(ctx.objectId)] })),
    slackJoin: make(async (ctx) => {
      const person = { uid: uidOf(ctx) };
      const logistics = await service.addToLogistics(ctx, { person, trackId: ctx.trackId });
      if (!ctx.data?.groupId) return { logistics };
      return { logistics, group: await service.addToGroup(ctx, { group: await readGroup(ctx.data.groupId), person }) };
    }),
    slackLeave: make(async (ctx) => {
      const person = { uid: uidOf(ctx) };
      if (ctx.data?.everywhere) return service.removeEverywhere(ctx, { groupIds: ctx.data.groupIds || [], person });
      return service.removeFromGroup(ctx, { group: await readGroup(ctx.data.groupId), person });
    }),
    slackMove: make(async (ctx) => service.moveMember(ctx, { from: await readGroup(ctx.data.fromGroupId), to: await readGroup(ctx.data.toGroupId), person: { uid: uidOf(ctx) } })),
    slackPending: make(async (ctx) => service.retryPending(ctx, { group: await readGroup(ctx.objectId) })),
    slackAlumni: make(async (ctx) => service.inviteAlumni(ctx, { person: { uid: uidOf(ctx) }, trackId: ctx.trackId }), { automation: SLACK.keys.alumni }),
  };
}

// ---------- the real client: the Slack Web API over fetch ----------
// Bot token scopes: groups:write (create, invite, kick in private channels), groups:read (list them),
// users:read and users:read.email (lookupByEmail). The token comes from getToken(): the workspace an admin added in
// Settings, Connected services (connect.js, stored encrypted), or else the old SLACK_BOT_TOKEN secret (wire.js).

const API = 'https://slack.com/api';

export function httpSlackClient({ getToken, fetchImpl = fetch }) {
  if (typeof getToken !== 'function') throw new TypeError('httpSlackClient needs getToken');
  async function api(method, params = {}) {
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) body.set(k, String(v));
    // 2.13: the token of Settings > Connected services first, else the old SLACK_BOT_TOKEN (wire.js); none is not_authed
    const token = await getToken();
    if (!token) throw new SlackError('not_authed', { method, status: 0 });
    let res;
    try {
      res = await fetchImpl(`${API}/${method}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
        body: body.toString(),
      });
    } catch (e) {
      throw new SlackError('network_error', { method, status: 0 });
    }
    const retryAfterMs = Math.max(0, Number(res.headers?.get?.('retry-after')) || 0) * 1000;
    if (res.status === 429) throw new SlackError('ratelimited', { method, status: 429, retryAfterMs });
    if (res.status >= 500) throw new SlackError('service_unavailable', { method, status: res.status, retryAfterMs });
    let data;
    try {
      data = await res.json();
    } catch {
      throw new SlackError('invalid_response', { method, status: res.status });
    }
    if (!data || data.ok !== true) throw new SlackError(data?.error || 'unknown_error', { method, status: res.status, retryAfterMs, needed: data?.needed });
    return data;
  }
  return {
    createChannel: async ({ name, isPrivate = true }) => {
      const d = await api('conversations.create', { name, is_private: isPrivate });
      return { id: d.channel.id, name: d.channel.name };
    },
    findChannel: async ({ name }) => {
      let cursor;
      do {
        const d = await api('conversations.list', { types: 'private_channel', exclude_archived: true, limit: 200, cursor });
        const hit = (d.channels || []).find((ch) => ch.name === name);
        if (hit) return { id: hit.id, name: hit.name };
        cursor = d.response_metadata?.next_cursor || undefined;
      } while (cursor);
      return null;
    },
    lookupByEmail: async ({ email }) => ({ id: (await api('users.lookupByEmail', { email })).user.id }),
    invite: async ({ channel, user }) => api('conversations.invite', { channel, users: user }),
    kick: async ({ channel, user }) => api('conversations.kick', { channel, user }),
  };
}
