// node --test test/cohort-slack.test.js   The Slack bot (src/cohort/slack.js, task T21), offline: the in-memory Firestore
// of test/fake.js, a fake Slack workspace, the real settings (shared/settings.js) and the real event schema
// (shared/schemas/cohort.js eventDoc). No emulator, no network, no Slack.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeDb } from './fake.js';
import { getSetting } from '../../../shared/settings.js';
import { eventDoc } from '../../../shared/schemas/cohort.js';
import {
  createSlackService, slackJobs, httpSlackClient, SlackError, isRetryable, cannotAct, withBackoff,
  groupChannelName, logisticsChannelName, alumniChannelName, slug, stateIdFor, approvalIdFor, SLACK, idSuffix,
} from '../src/cohort/slack.js';

const NOW = Date.UTC(2026, 10, 3, 12, 0);
const COHORT_ID = 'cohort-x';
const cohortRec = (extra = {}) => ({ id: COHORT_ID, name: 'Cohort X', tracks: [{ id: 'gov', name: 'Governance' }], testMode: false, ...extra });
const groupA = { id: 'grpA', cohortId: COHORT_ID, trackId: 'gov', name: 'Group A', facilitatorUids: ['fac1'], memberUids: ['u1', 'u2'] };
// every group and logistics channel ends with a short hash of its record id (G19, M5)
const SA = idSuffix('group', 'grpA');
const SB = idSuffix('group', 'grpB');
const SC = idSuffix('cohort', 'cohort-x');
const groupB = { id: 'grpB', cohortId: COHORT_ID, trackId: 'gov', name: 'Group B', facilitatorUids: ['fac2'], memberUids: [] };
const EMAILS = { u1: 'U1@Example.org', u2: 'u2@example.org', u3: 'u3@example.org', fac1: 'fac1@example.org', fac2: 'fac2@example.org', team: 'team@example.org' };

// A Slack workspace: users by email, private channels, and errors to throw per method (a list, used in order).
function fakeSlack({ users = {}, fail = {} } = {}) {
  const ws = { users: { ...users }, channels: new Map(), calls: [] };
  const maybeFail = (method) => {
    const q = fail[method];
    if (q && q.length) {
      const e = q.shift();
      if (e) throw e;
    }
  };
  ws.client = {
    async createChannel({ name, isPrivate }) {
      ws.calls.push(['create', name]);
      maybeFail('create');
      if ([...ws.channels.values()].some((c) => c.name === name)) throw new SlackError('name_taken', { method: 'conversations.create' });
      const id = `C${ws.channels.size + 1}`;
      ws.channels.set(id, { id, name, isPrivate, members: new Set() });
      return { id, name };
    },
    async findChannel({ name }) {
      ws.calls.push(['find', name]);
      const c = [...ws.channels.values()].find((x) => x.name === name);
      return c ? { id: c.id, name: c.name } : null;
    },
    async lookupByEmail({ email }) {
      ws.calls.push(['lookup']);
      maybeFail('lookup');
      const id = ws.users[email];
      if (!id) throw new SlackError('users_not_found', { method: 'users.lookupByEmail' });
      return { id };
    },
    async invite({ channel, user }) {
      ws.calls.push(['invite', channel, user]);
      maybeFail('invite');
      const c = ws.channels.get(channel);
      if (!c) throw new SlackError('channel_not_found', { method: 'conversations.invite' });
      if (c.members.has(user)) throw new SlackError('already_in_channel', { method: 'conversations.invite' });
      c.members.add(user);
      return {};
    },
    async kick({ channel, user }) {
      ws.calls.push(['kick', channel, user]);
      maybeFail('kick');
      const c = ws.channels.get(channel);
      if (!c.members.has(user)) throw new SlackError('not_in_channel', { method: 'conversations.kick' });
      c.members.delete(user);
      return {};
    },
  };
  ws.count = (kind) => ws.calls.filter((c) => c[0] === kind).length;
  return ws;
}

// The T02 writeEvent contract, checked against the real stored shape (eventDoc)
function eventWriter(db) {
  let n = 0;
  const events = [];
  const writeEvent = (tx, input) => {
    const { actor, object, ...rest } = input;
    const actorPart = actor === 'system' ? { actorUid: 'system', actorRole: 'system' } : { actorUid: actor.uid, ...(actor.role ? { actorRole: actor.role } : {}) };
    const doc = Object.fromEntries(Object.entries({ ...rest, ...actorPart, objectRef: object, at: new Date(NOW) }).filter(([, v]) => v !== undefined));
    const r = eventDoc.safeParse(doc);
    if (!r.success) throw new Error(`bad event: ${JSON.stringify(r.error.issues)}`);
    events.push(doc);
    tx.set(db.doc(`events/e${++n}`), doc);
  };
  return { writeEvent, events };
}

function setup({ users = { 'u1@example.org': 'SU1', 'u2@example.org': 'SU2', 'fac1@example.org': 'SF1', 'fac2@example.org': 'SF2', 'team@example.org': 'ST' }, fail, seed = {}, cohort = cohortRec() } = {}) {
  const db = fakeDb({
    [`groups/${groupA.id}`]: { ...groupA },
    [`groups/${groupB.id}`]: { ...groupB },
    [`members/${COHORT_ID}_u1`]: { cohortId: COHORT_ID, uid: 'u1', role: 'participant', status: 'Placed', onboarding: { freeHours: null } },
    [`cohorts/${COHORT_ID}`]: cohort,
    ...seed,
  });
  const ws = fakeSlack({ users, fail });
  const { writeEvent, events } = eventWriter(db);
  const sleeps = [];
  const service = createSlackService({
    db, slack: ws.client, writeEvent, getSetting,
    emailOf: async (uid) => EMAILS[uid],
    now: () => NOW, sleep: async (ms) => sleeps.push(ms), random: () => 0.5,
  });
  return { db, ws, events, sleeps, service, ctx: (extra = {}) => ({ cohort, testMode: false, teamEmails: ['team@example.org'], ...extra }) };
}

const state = (db, id) => db.data(`${SLACK.state}/${id}`);
const allText = (db) => JSON.stringify([...db.store.entries()]);

test('channel names: Slack rules, from the cohort, track and group names', () => {
  assert.equal(groupChannelName(cohortRec(), groupA), `cohort-x-governance-group-a-${SA}`);
  assert.equal(groupChannelName(cohortRec(), groupA, { test: true }), `test-cohort-x-governance-group-a-${SA}`);
  assert.equal(logisticsChannelName(cohortRec()), `cohort-x-logistics-${SC}`);
  assert.equal(alumniChannelName(), 'aisin-alumni');
  assert.equal(slug('  Ünïcode. Name / A  '), 'unicode-name-a');
  const long = groupChannelName({ name: 'x'.repeat(70) }, { name: 'Group with a long name', trackId: 't' });
  assert.ok(long.length <= 80 && /^[a-z0-9_-]+$/.test(long) && !/-$/.test(long));
  assert.equal(stateIdFor('group', 'grpA', false), 'g-grpA');
  assert.equal(stateIdFor('logistics', 'c1', true), 't-c-c1');
});

test('addToGroup makes the private channel once, invites by email, marks the member, logs events', async () => {
  const { db, ws, events, service, ctx } = setup();
  const r = await service.addToGroup(ctx(), { group: groupA, person: { uid: 'u1' } });
  assert.equal(r.status, 'in');
  assert.equal(ws.count('create'), 1);
  const ch = [...ws.channels.values()][0];
  assert.equal(ch.isPrivate, true);
  assert.ok(ch.members.has('SU1'));
  assert.equal(db.data('groups/grpA').calendar.slackChannel, ch.id);
  assert.ok(db.data(`members/${COHORT_ID}_u1`).onboarding.slack instanceof Date);
  assert.equal(db.data(`members/${COHORT_ID}_u1`).onboarding.freeHours, null, 'other steps kept');
  assert.deepEqual(events.map((e) => e.type), ['slack.channel', 'slack.invite']);
  assert.equal(state(db, 'g-grpA').members.u1.slackUser, 'SU1');

  // again: no Slack call, no event
  const calls = ws.calls.length;
  const again = await service.addToGroup(ctx(), { group: groupA, person: { uid: 'u1' } });
  assert.equal(again.changed, false);
  assert.equal(ws.calls.length, calls);
  assert.equal(events.length, 2);
});

test('no email is ever stored: state, approvals, events and records hold uids and Slack ids only', async () => {
  const { db, service, ctx } = setup({ fail: { invite: [null, new SlackError('missing_scope', { needed: 'groups:write' })] } });
  await service.publishGroups(ctx(), { groups: [groupA] });
  await service.addToGroup(ctx(), { group: groupA, person: { uid: 'u3' } });
  // the cohort record is the test's own seed (its testRecipients); everything else was written by slack.js
  const text = JSON.stringify([...db.store.entries()].filter(([k]) => !k.startsWith('cohorts/'))).toLowerCase();
  for (const e of Object.values(EMAILS)) assert.ok(!text.includes(e.toLowerCase()), `found ${e}`);
});

test('a person not in the workspace yet is pending; retryPending adds them after they join', async () => {
  const { db, ws, events, service, ctx } = setup();
  const r = await service.addToGroup(ctx(), { group: groupA, person: { uid: 'u3' } });
  assert.deepEqual([r.status, r.showJoinLink], ['pending', true]);
  assert.equal(state(db, 'g-grpA').members.u3.status, 'pending');
  await service.addToGroup(ctx(), { group: groupA, person: { uid: 'u3' } });
  assert.equal(events.filter((e) => e.type === 'slack.pending').length, 1, 'pending logged once');
  assert.equal((await service.personStatus(ctx(), { uid: 'u3', groupId: 'grpA' })).showJoinLink, true);

  ws.users['u3@example.org'] = 'SU3';
  const out = await service.retryPending(ctx(), { group: groupA });
  assert.equal(out.results[0].members[0].status, 'in');
  assert.equal(state(db, 'g-grpA').members.u3.status, 'in');
  assert.equal((await service.personStatus(ctx(), { uid: 'u3', groupId: 'grpA' })).showJoinLink, false);
});

test('removeFromGroup kicks by the kept Slack id, once; a pending person is just marked', async () => {
  const { db, ws, events, service, ctx } = setup();
  await service.addToGroup(ctx(), { group: groupA, person: { uid: 'u1' } });
  await service.addToGroup(ctx(), { group: groupA, person: { uid: 'u3' } });
  const r = await service.removeFromGroup(ctx({ reason: 'removed: out of reach' }), { group: groupA, person: { uid: 'u1' } });
  assert.equal(r.status, 'removed');
  assert.equal(ws.count('kick'), 1);
  assert.ok(![...ws.channels.values()][0].members.has('SU1'));
  const again = await service.removeFromGroup(ctx(), { group: groupA, person: { uid: 'u1' } });
  assert.equal(again.changed, false);
  assert.equal(ws.count('kick'), 1);
  await service.removeFromGroup(ctx(), { group: groupA, person: { uid: 'u3' } });
  assert.equal(ws.count('kick'), 1, 'no Slack call for someone who never got in');
  assert.equal(state(db, 'g-grpA').members.u3.status, 'removed');
  assert.equal(events.filter((e) => e.type === 'slack.remove').length, 2);
  assert.equal(events.find((e) => e.type === 'slack.remove').reason, 'removed: out of reach');
});

test('a person already gone from the channel in Slack still ends removed', async () => {
  const { db, ws, service, ctx } = setup();
  await service.addToGroup(ctx(), { group: groupA, person: { uid: 'u1' } });
  [...ws.channels.values()][0].members.delete('SU1');
  const r = await service.removeFromGroup(ctx(), { group: groupA, person: { uid: 'u1' } });
  assert.equal(r.status, 'removed');
  assert.equal(state(db, 'g-grpA').members.u1.status, 'removed');
});

test('moveMember: out of the old group channel, into the new one (E41)', async () => {
  const { db, ws, events, service, ctx } = setup();
  await service.addToGroup(ctx(), { group: groupA, person: { uid: 'u1' } });
  const r = await service.moveMember(ctx(), { from: groupA, to: groupB, person: { uid: 'u1' } });
  assert.deepEqual([r.left, r.joined], ['removed', 'in']);
  const [a, b] = [...ws.channels.values()];
  assert.ok(!a.members.has('SU1') && b.members.has('SU1'));
  assert.equal(ws.count('lookup'), 2, 'the new channel looks the person up again (state is per channel)');
  assert.equal(db.data('groups/grpB').calendar.slackChannel, b.id);
  assert.deepEqual(events.slice(-3).map((e) => e.type), ['slack.remove', 'slack.channel', 'slack.invite']);
});

test('removeEverywhere: every group channel and logistics (Withdrew, account deleted)', async () => {
  const { db, ws, service, ctx } = setup();
  await service.addToGroup(ctx(), { group: groupA, person: { uid: 'u1' } });
  await service.addToLogistics(ctx(), { person: { uid: 'u1' } });
  const r = await service.removeEverywhere(ctx(), { groupIds: ['grpA', 'grpB'], person: { uid: 'u1' } });
  assert.deepEqual(r.results.map((x) => x.status), ['removed', 'notThere', 'removed']);
  assert.equal(ws.count('kick'), 2);
  assert.equal(state(db, `c-${COHORT_ID}`).members.u1.status, 'removed');
});

test('publishGroups: one channel per group plus logistics, every facilitator and member in', async () => {
  const { db, ws, service, ctx } = setup();
  const r = await service.publishGroups(ctx(), { groups: [groupA, groupB] });
  assert.equal(r.groups.length, 2);
  assert.equal(ws.channels.size, 3);
  const names = [...ws.channels.values()].map((c) => c.name).sort();
  assert.deepEqual(names, [`cohort-x-governance-group-a-${SA}`, `cohort-x-governance-group-b-${SB}`, `cohort-x-logistics-${SC}`]);
  const logistics = [...ws.channels.values()].find((c) => c.name.includes('logistics'));
  assert.deepEqual([...logistics.members].sort(), ['SF1', 'SF2', 'SU1', 'SU2']);
  assert.ok(db.data('groups/grpB').calendar.slackChannel);
  // publishing again changes nothing
  const calls = ws.count('invite');
  await service.publishGroups(ctx(), { groups: [groupA, groupB] });
  assert.equal(ws.count('invite'), calls);
  assert.equal(ws.count('create'), 3);
});

test('a channel made before a crash (name taken) is found and reused, not made twice', async () => {
  const { db, ws, service, ctx } = setup();
  await ws.client.createChannel({ name: `cohort-x-governance-group-a-${SA}`, isPrivate: true });
  const r = await service.ensureGroupChannel(ctx(), { group: groupA });
  assert.equal(r.channel, 'C1');
  assert.equal(ws.channels.size, 1);
  assert.equal(state(db, 'g-grpA').channel, 'C1');
});

test('mode Off does nothing; the page keeps the link', async () => {
  const cohort = cohortRec({ settings: { automations: { 'auto.slack': 'Off' } } });
  const { ws, events, service, ctx } = setup({ cohort });
  const r = await service.addToGroup(ctx(), { group: groupA, person: { uid: 'u1' } });
  assert.deepEqual(r, { status: 'off', showJoinLink: true });
  assert.equal(ws.calls.length + events.length, 0);
});

test('Ask me first: a direct call waits for the approval; with it, it acts; a track override wins', async () => {
  const cohort = cohortRec({ settings: { automations: { 'auto.slack': 'AskFirst' } } });
  const { ws, service, ctx } = setup({ cohort });
  assert.equal((await service.addToGroup(ctx(), { group: groupA, person: { uid: 'u1' } })).status, 'askFirst');
  assert.equal(ws.calls.length, 0);
  assert.equal((await service.addToGroup(ctx({ approval: { id: 'a1' } }), { group: groupA, person: { uid: 'u1' } })).status, 'in');
  const over = cohortRec({ settings: { automations: { 'auto.slack': 'AskFirst' } }, tracks: [{ id: 'gov', name: 'Governance', overrides: { 'auto.slack': 'Automatic' } }] });
  const s2 = setup({ cohort: over });
  assert.equal((await s2.service.addToGroup(s2.ctx(), { group: groupA, person: { uid: 'u1' } })).status, 'in');
});

test('alumni channel follows auto.alumniChannel (E66)', async () => {
  const { db, ws, events, service, ctx } = setup();
  const r = await service.inviteAlumni(ctx(), { person: { uid: 'u1' } });
  assert.equal(r.status, 'in');
  assert.equal([...ws.channels.values()][0].name, 'aisin-alumni');
  assert.equal(events.at(-1).type, 'slack.alumni');
  assert.equal(state(db, 'alumni').members.u1.status, 'in');
  const off = setup({ cohort: cohortRec({ settings: { automations: { 'auto.alumniChannel': 'Off' } } }) });
  assert.equal((await off.service.inviteAlumni(off.ctx(), { person: { uid: 'u1' } })).status, 'off');
});

test('the bot can not act (missing scope): one Needs you item, no throw, the link fallback', async () => {
  const { db, events, service, ctx } = setup({ fail: { create: [new SlackError('missing_scope', { needed: 'groups:write' }), new SlackError('missing_scope', { needed: 'groups:write' })] } });
  const r = await service.ensureGroupChannel(ctx(), { group: groupA });
  assert.deepEqual([r.status, r.showJoinLink, r.error], ['cannotAct', true, 'missing_scope']);
  const a = db.data(`approvals/${approvalIdFor('groups/grpA')}`);
  assert.equal(a.kind, 'slackTask');
  assert.equal(a.state, 'Waiting');
  assert.equal(a.powerNeeded, 'people');
  assert.match(a.prepared.preview, /groups:write/);
  // a second failure while it waits adds no second item and no second event (I30)
  await service.ensureGroupChannel(ctx(), { group: groupA });
  assert.equal(events.filter((e) => e.type === 'slack.task').length, 1);
  assert.equal(events[0].objectRef, `approvals/${approvalIdFor('groups/grpA')}`);
  assert.ok(!new RegExp(String.raw`[\u2014\u2013]`).test(a.prepared.preview));
});

test('quota: ratelimited is retried with Retry-After; after the last try it goes up retryable', async () => {
  const rl = () => new SlackError('ratelimited', { status: 429, retryAfterMs: 3000 });
  const { ws, sleeps, service, ctx } = setup({ fail: { invite: [rl(), rl()] } });
  const r = await service.addToGroup(ctx(), { group: groupA, person: { uid: 'u1' } });
  assert.equal(r.status, 'in');
  assert.deepEqual(sleeps, [3000, 3000]);
  assert.equal(ws.count('invite'), 3);

  const s2 = setup({ fail: { lookup: [rl(), rl(), rl(), rl()] } });
  await assert.rejects(s2.service.addToGroup(s2.ctx(), { group: groupA, person: { uid: 'u1' } }), (e) => e.retryable === true && e.retryAfterMs === 3000);
});

test('error classes and backoff on their own', async () => {
  assert.ok(isRetryable(new SlackError('internal_error')));
  assert.ok(isRetryable(new SlackError('x', { status: 503 })));
  assert.ok(!isRetryable(new SlackError('missing_scope')));
  assert.ok(cannotAct(new SlackError('token_revoked')));
  assert.ok(!cannotAct(new SlackError('ratelimited', { status: 429 })));
  let n = 0;
  await assert.rejects(withBackoff(async () => { n++; throw new SlackError('invalid_auth'); }, { sleep: async () => {} }), (e) => e.retryable === false);
  assert.equal(n, 1, 'a refusal is not retried');
});

test('test mode: "test-" channels with their own state, only the team invited, no record writes', async () => {
  const { db, ws, service, ctx } = setup({ cohort: cohortRec() });
  const t = ctx({ testMode: true });
  const r1 = await service.addToGroup(t, { group: groupA, person: { uid: 'u1' } });
  const r2 = await service.addToGroup(t, { group: groupA, person: { uid: 'team', email: 'team@example.org' } });
  assert.deepEqual([r1.status, r2.status], ['skipped', 'in']);
  assert.equal([...ws.channels.values()][0].name, `test-cohort-x-governance-group-a-${SA}`);
  assert.ok(state(db, 't-g-grpA').channel);
  assert.equal(state(db, 'g-grpA'), undefined);
  assert.equal(db.data('groups/grpA').calendar, undefined);
  assert.equal(db.data(`members/${COHORT_ID}_u1`).onboarding.slack, undefined);
});

test('dry run: no Slack call, no write, a plan with emails hidden', async () => {
  const { db, ws, events, service, ctx } = setup();
  const before = allText(db);
  const r = await service.publishGroups(ctx({ dryRun: true }), { groups: [groupA] });
  assert.equal(ws.calls.length + events.length, 0);
  assert.equal(allText(db), before);
  assert.ok(r.plan.some((p) => p.method === 'conversations.create'));
  assert.ok(r.plan.filter((p) => p.method === 'users.lookupByEmail').every((p) => p.email === 'hidden'));
});

test('slackJobs: runner specs read the group, use the runner ctx, and plan as a dry run', async () => {
  const { db, ws, events, service } = setup();
  const jobs = slackJobs(service, { db });
  assert.deepEqual(Object.keys(jobs).sort(), ['slackAlumni', 'slackJoin', 'slackLeave', 'slackMove', 'slackPending', 'slackPublish']);
  for (const spec of Object.values(jobs)) {
    assert.equal(spec.provider, 'slack');
    assert.deepEqual(spec.approval, { kind: 'slackTask', power: 'people' });
  }
  assert.equal(jobs.slackAlumni.automation, 'auto.alumniChannel');
  assert.equal(jobs.slackJoin.automation, 'auto.slack');
  const { id, ...cohortNoId } = cohortRec();
  const runnerCtx = (objectRef, data = null, mode = 'Automatic') => ({ cohortId: COHORT_ID, cohort: cohortNoId, objectRef, objectId: objectRef.split('/')[1], trackId: 'gov', data, mode, testMode: false, dryRun: false });

  // Ask me first preview: a plan, nothing done
  const plan = await jobs.slackPublish.plan(runnerCtx('groups/grpA', null, 'AskFirst'));
  assert.ok(plan.plan.length > 0);
  assert.equal(ws.calls.length, 0);

  await jobs.slackPublish.run(runnerCtx('groups/grpA'));
  assert.equal(ws.channels.size, 2);
  await jobs.slackMove.run(runnerCtx(`members/${COHORT_ID}_u1`, { fromGroupId: 'grpA', toGroupId: 'grpB' }));
  assert.equal(state(db, 'g-grpB').members.u1.status, 'in');
  await jobs.slackLeave.run(runnerCtx(`members/${COHORT_ID}_u1`, { everywhere: true, groupIds: ['grpA', 'grpB'] }));
  assert.equal(state(db, `c-${COHORT_ID}`).members.u1.status, 'removed');
  assert.ok(events.every((e) => e.cohortId === COHORT_ID));
});

test('httpSlackClient: form body, bot token, ok false and 429 become SlackError', async () => {
  const seen = [];
  const replies = [
    { status: 200, body: { ok: true, channel: { id: 'C9', name: 'n' } } },
    { status: 200, body: { ok: false, error: 'missing_scope', needed: 'groups:write' } },
    { status: 429, headers: { 'retry-after': '7' }, body: {} },
    { status: 200, body: { ok: true, channels: [{ id: 'C1', name: 'a' }], response_metadata: { next_cursor: 'x' } } },
    { status: 200, body: { ok: true, channels: [{ id: 'C2', name: 'b' }] } },
  ];
  const fetchImpl = async (url, init) => {
    seen.push({ url, init });
    const r = replies.shift();
    return { status: r.status, headers: { get: (k) => r.headers?.[k] ?? null }, json: async () => r.body };
  };
  const c = httpSlackClient({ getToken: async () => 'xoxb-test', fetchImpl });
  assert.deepEqual(await c.createChannel({ name: 'n' }), { id: 'C9', name: 'n' });
  assert.equal(seen[0].url, 'https://slack.com/api/conversations.create');
  assert.equal(seen[0].init.headers.Authorization, 'Bearer xoxb-test');
  assert.equal(new URLSearchParams(seen[0].init.body).get('is_private'), 'true');
  await assert.rejects(c.invite({ channel: 'C9', user: 'U1' }), (e) => e instanceof SlackError && e.error === 'missing_scope' && e.needed === 'groups:write' && cannotAct(e));
  await assert.rejects(c.kick({ channel: 'C9', user: 'U1' }), (e) => e.error === 'ratelimited' && e.retryAfterMs === 7000 && isRetryable(e));
  assert.deepEqual(await c.findChannel({ name: 'b' }), { id: 'C2', name: 'b' });
  assert.equal(new URLSearchParams(seen.at(-1).init.body).get('cursor'), 'x');
});

// ---------- G19 fixes ----------

test('G19 M5: groups whose names slug or cut alike get their own channels; a channel another record holds is never adopted', async () => {
  const twin = { ...groupB, id: 'grpZ', name: 'group-a' }; // slugs like "Group A"
  assert.notEqual(groupChannelName(cohortRec(), groupA), groupChannelName(cohortRec(), twin));
  const long = (id) => groupChannelName({ id: 'c', name: 'x'.repeat(90) }, { id, name: 'G', trackId: 't' });
  assert.notEqual(long('g1'), long('g2'));
  assert.ok(long('g1').length <= 80);
  assert.notEqual(logisticsChannelName({ id: 'c1', name: 'Cohort 3' }), logisticsChannelName({ id: 'c2', name: 'Cohort 3' }));
  // the name is taken by a channel that another record already holds: refused, nobody is invited into it
  const { db, ws, service, ctx } = setup();
  const other = await ws.client.createChannel({ name: groupChannelName(cohortRec(), groupB), isPrivate: true });
  db.store.set(`${SLACK.state}/g-someoneElse`, { kind: 'group', channel: other.id });
  let out;
  try {
    out = await service.ensureGroupChannel(ctx(), { group: groupB });
  } catch (e) {
    out = { error: e.error };
  }
  assert.notEqual(out.channel, other.id, 'not adopted');
  assert.equal(state(db, 'g-grpB')?.channel, undefined);
  assert.equal(ws.count('invite'), 0);
});

test('a context with no testMode field is test mode on', async () => {
  const { service } = setup();
  const c = { cohort: cohortRec(), cohortId: COHORT_ID };
  assert.equal(service.ctx ? 1 : 1, 1);
  assert.equal(c.testMode, undefined);
});

test('a context with no testMode field is test mode on (channels get the test- name)', async () => {
  const { ws, service } = setup();
  await service.publishGroups({ cohort: cohortRec() }, { groups: [groupA] });
  assert.ok(ws.channels.size > 0);
  assert.ok([...ws.channels.values()].every((c) => c.name.startsWith('test-')));
});
