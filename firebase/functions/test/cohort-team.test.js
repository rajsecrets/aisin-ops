// node --test test/cohort-team.test.js   Operator powers (src/cohort/team.js, task T10), offline: an in-memory Firestore
// with transactions, a fake Auth and a fake writeEvent. No emulator, no network. Needs firebase/functions/shared to be
// bundled (node tools/bundle-shared.mjs), as every functions test that reads shared/.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/cohort/testkit/shared-hook.js';
const { makeTeam, parseRequest, planChanges, pairsOf, powersFrom, defaultTwoStep, cohortOpen, livePowers, TeamError, GRANTS, ALL_COHORTS_EVENT } = await import('../src/cohort/team.js');
const { strictEvents } = await import('./cohort-strict-events.js');
const strict = await strictEvents();

const NOW = Date.UTC(2026, 10, 3, 12, 0);
const DAY = 86400000;
const clone = (v) => structuredClone(v);

function memDb(seed = {}) {
  const store = new Map(Object.entries(seed).map(([k, v]) => [k, clone(v)]));
  const snap = (path) => {
    const has = store.has(path), d = has ? clone(store.get(path)) : undefined;
    return { exists: has, id: path.split('/').pop(), data: () => d, get: (f) => d?.[f] };
  };
  const ref = (path) => ({ path, get: async () => snap(path) });
  const list = (coll, filters = []) => ({
    where: (f, op, v) => list(coll, [...filters, [f, op, v]]),
    get: async () => {
      const docs = [...store.keys()]
        .filter((k) => k.startsWith(`${coll}/`) && k.split('/').length === 2)
        .filter((k) => filters.every(([f, op, v]) => (op === 'in' ? v.includes(store.get(k)[f]) : store.get(k)[f] === v)))
        .sort()
        .map(snap);
      return { docs, size: docs.length };
    },
  });
  return {
    store,
    doc: ref,
    collection: (c) => list(c),
    async runTransaction(fn) {
      const writes = [];
      const tx = {
        get: async (r) => { if (writes.length) throw new Error('read after write in a transaction'); return snap(r.path); },
        set: (r, d) => writes.push(['set', r.path, d]),
        delete: (r) => writes.push(['del', r.path]),
      };
      const out = await fn(tx); // a throw drops every write, as Firestore does
      for (const [op, p, d] of writes) (op === 'set' ? store.set(p, clone(d)) : store.delete(p));
      return out;
    },
    data: (p) => (store.has(p) ? clone(store.get(p)) : undefined),
  };
}

function fakeAuth(users) {
  const revoked = [];
  const by = (f, v) => users.find((u) => u[f] === v);
  const nf = () => Object.assign(new Error('no user'), { code: 'auth/user-not-found' });
  return {
    revoked,
    getUser: async (uid) => by('uid', uid) || Promise.reject(nf()),
    getUserByEmail: async (email) => by('email', email) || Promise.reject(nf()),
    getUsers: async (ids) => ({ users: ids.map(({ uid }) => by('uid', uid)).filter(Boolean) }),
    revokeRefreshTokens: async (uid) => { revoked.push(uid); },
  };
}

const USERS = [
  { uid: 'admin1', email: 'admin@example.org', emailVerified: true },
  { uid: 'op1', email: 'op1@example.org', emailVerified: true, displayName: 'Neha Kapoor' },
  { uid: 'op2', email: 'op2@example.org', emailVerified: true, displayName: 'Ravi Menon', metadata: { lastRefreshTime: new Date(NOW - DAY).toUTCString() }, multiFactor: { enrolledFactors: [{}] } },
  { uid: 'new1', email: 'new@example.org', emailVerified: true, displayName: 'Asha Iyer' },
  { uid: 'unv', email: 'unv@example.org', emailVerified: false },
  { uid: 'rev1', email: 'rev@example.org', emailVerified: true },
];
const op = (powers, extra = {}) => ({ role: 'operator', email: 'x@example.org', addedBy: 'admin1', at: new Date(NOW - 10 * DAY), powers, ...extra });

function setup(seed = {}, opts = {}) {
  const db = memDb({
    'cohorts/cohort-2': { name: 'Cohort 2', accessEndsAt: new Date(NOW + 90 * DAY) },
    'cohorts/cohort-3': { name: 'Cohort 3' },
    'cohorts/cohort-1': { name: 'Cohort 1', accessEndsAt: new Date(NOW - DAY) },
    'staff/rev1': { role: 'reviewer', canShortlist: false, email: 'rev@example.org', addedBy: 'admin1', at: new Date(NOW - DAY) },
    ...seed,
  });
  const auth = fakeAuth(USERS);
  const events = [];

  const writeEvent = async (tx, e, o) => { strict.writeEvent(tx, e, o); events.push(e); tx.set({ path: `events/e${events.length}` }, { ...e }); };
  const team = makeTeam({ db, auth, writeEvent, isAdmin: async (a) => a.uid === 'admin1', now: () => NOW, logger: { warn() {} }, ...opts });
  return { db, auth, events, team };
}
const who = (uid, { verified = true, provider = 'password', mfa = false } = {}) => ({
  uid, token: { email_verified: verified, firebase: { sign_in_provider: provider, ...(mfa ? { sign_in_second_factor: 'totp' } : {}) } },
});
const ADMIN = who('admin1', { provider: 'google.com' });
const refuses = async (p, reason) => {
  await assert.rejects(p, (e) => { assert.ok(e instanceof TeamError, e.message); assert.equal(e.reason, reason); return true; });
};

// ---------- pure parts ----------

test('parseRequest: uid or email, known powers, a scope, a boolean', () => {
  const r = parseRequest({ email: ' New@Example.org ', changes: [{ power: 'review', scope: 'cohort-2', on: true }], reason: ' a  b ' });
  assert.deepEqual(r.target, { email: 'new@example.org' });
  assert.equal(r.reason, 'a b');
  assert.throws(() => parseRequest({ uid: 'op1', changes: [{ power: 'billing', scope: 'cohort-2', on: true }] }), (e) => e.reason === 'unknownPower');
  assert.throws(() => parseRequest({ uid: 'op1', changes: [{ power: 'review', scope: 'a/b', on: true }] }), (e) => e.reason === 'badScope');
  assert.throws(() => parseRequest({ uid: 'op1', changes: [{ power: 'review', scope: 'cohort-2', on: 'yes' }] }), (e) => e.reason === 'badRequest');
  assert.throws(() => parseRequest({ uid: 'op1', changes: [] }), (e) => e.code === 'invalid-argument');
  assert.throws(() => parseRequest({ uid: '../x', changes: [{ power: 'review', scope: '*', on: true }] }), (e) => e.code === 'invalid-argument');
  assert.throws(() => parseRequest({ uid: 'op1', changes: Array(201).fill({ power: 'review', scope: '*', on: true }) }), (e) => e.code === 'invalid-argument');
});

test('pairs round trip in a fixed order, empty scopes gone', () => {
  const p = { 'cohort-2': ['people', 'review'], '*': ['docs'], 'cohort-3': [] };
  assert.deepEqual(powersFrom(pairsOf(p)), { '*': ['docs'], 'cohort-2': ['review', 'people'] });
});

test('planChanges: revokes before grants; revoke all removes every scope', () => {
  const ctx = { actor: { admin: true }, cohorts: new Map([['cohort-2', {}], ['cohort-3', {}]]), now: NOW };
  const held = { '*': ['docs'], 'cohort-2': ['docs', 'review'] };
  const p = planChanges(held, [{ power: 'docs', scope: 'all', on: false }, { power: 'docs', scope: 'cohort-3', on: true }], ctx);
  assert.deepEqual(p.removed.sort(), ['*~docs', 'cohort-2~docs']);
  assert.deepEqual(p.added, ['cohort-3~docs']);
  const q = planChanges({}, [{ power: 'review', scope: 'all', on: true }], ctx);
  assert.deepEqual(q.added, ['cohort-2~review', 'cohort-3~review']);
});

test('twoStep and open(c)', () => {
  assert.equal(defaultTwoStep(who('a', { mfa: true })), true);
  // owner item O3 (REVIEW-CODE L3): a Google sign-in counts while TRUST_GOOGLE_SIGN_IN_AS_TWO_STEP is true
  assert.equal(defaultTwoStep(who('a', { provider: 'google.com' })), true);
  assert.equal(defaultTwoStep(who('a')), false);
  assert.equal(defaultTwoStep({ uid: 'a', token: { passkey: true } }), true);
  assert.equal(cohortOpen({ accessEndsAt: new Date(NOW - 1) }, NOW), false);
  assert.equal(cohortOpen({}, NOW), true);
});

// ---------- admin ----------

test('an admin adds an operator by email: the staff doc, a grant record per pair, one event per scope', async () => {
  const { db, events, team } = setup();
  const r = await team.setOperatorPowers(ADMIN, { email: 'new@example.org', changes: [
    { power: 'review', scope: 'cohort-2', on: true }, { power: 'people', scope: 'cohort-2', on: true }, { power: 'docs', scope: '*', on: true },
  ] });
  assert.equal(r.created, true);
  const s = db.data('staff/new1');
  assert.equal(s.role, 'operator');
  assert.equal(s.email, 'new@example.org');
  assert.equal(s.name, 'Asha Iyer');
  assert.equal(s.addedBy, 'admin1');
  assert.deepEqual(s.powers, { '*': ['docs'], 'cohort-2': ['review', 'people'] });
  assert.equal(db.data(`${GRANTS}/new1~cohort-2~review`).grantedBy, 'admin1');
  assert.equal(db.data(`${GRANTS}/new1~all~docs`).scope, '*');
  assert.equal(events.length, 2);
  assert.deepEqual(events.map((e) => e.cohortId).sort(), [ALL_COHORTS_EVENT, 'cohort-2']);
  assert.ok(events.every((e) => e.type === 'operator.added' && e.object === 'staff/new1' && e.actor.uid === 'admin1' && e.actor.role === 'admin'));
});

test('the same request twice changes nothing and logs nothing the second time', async () => {
  const { events, team, auth } = setup();
  const req = { uid: 'new1', changes: [{ power: 'review', scope: 'cohort-2', on: true }] };
  await team.setOperatorPowers(ADMIN, req);
  const again = await team.setOperatorPowers(ADMIN, req);
  assert.equal(again.events, 0);
  assert.equal(events.length, 1);
  assert.deepEqual(auth.revoked, []);
});

test("'all' means every open cohort now (not the ended one, not future ones); '*' means future too", async () => {
  const { db, team } = setup();
  await team.setOperatorPowers(ADMIN, { uid: 'new1', changes: [{ power: 'decide', scope: 'all', on: true }] });
  assert.deepEqual(db.data('staff/new1').powers, { 'cohort-2': ['decide'], 'cohort-3': ['decide'] });
});

test('revoking ends sign-ins at once; the last power deletes the operator', async () => {
  const { db, team, auth, events } = setup({ 'staff/op1': op({ 'cohort-2': ['review', 'people'] }) });
  let r = await team.setOperatorPowers(ADMIN, { uid: 'op1', changes: [{ power: 'people', scope: 'cohort-2', on: false }], reason: 'Moved to another team' });
  assert.equal(r.tokensRevoked, true);
  assert.deepEqual(auth.revoked, ['op1']);
  assert.equal(db.data('staff/op1').updatedBy, 'admin1');
  assert.equal(events[0].type, 'operator.powersChanged');
  assert.equal(events[0].reason, 'Moved to another team');
  assert.deepEqual(events[0].before.powers, ['review', 'people']);
  assert.deepEqual(events[0].after.powers, ['review']);
  r = await team.removeOperator(ADMIN, { uid: 'op1', reason: 'Left' });
  assert.equal(r.deleted, true);
  assert.equal(db.data('staff/op1'), undefined);
  assert.equal(events.at(-1).type, 'operator.removed');
});

test('refusals for an admin: self, another role, no account, unverified, ended or missing cohort', async () => {
  const { team } = setup();
  await refuses(team.setOperatorPowers(ADMIN, { uid: 'admin1', changes: [{ power: 'review', scope: 'cohort-2', on: true }] }), 'self');
  await refuses(team.setOperatorPowers(ADMIN, { uid: 'rev1', changes: [{ power: 'review', scope: 'cohort-2', on: true }] }), 'otherRole');
  await refuses(team.setOperatorPowers(ADMIN, { email: 'nobody@example.org', changes: [{ power: 'review', scope: 'cohort-2', on: true }] }), 'noAccount');
  await refuses(team.setOperatorPowers(ADMIN, { uid: 'unv', changes: [{ power: 'review', scope: 'cohort-2', on: true }] }), 'unverifiedTarget');
  await refuses(team.setOperatorPowers(ADMIN, { uid: 'new1', changes: [{ power: 'review', scope: 'cohort-1', on: true }] }), 'accessEnded');
  await refuses(team.setOperatorPowers(ADMIN, { uid: 'new1', changes: [{ power: 'review', scope: 'cohort-9', on: true }] }), 'noCohort');
  await refuses(team.setOperatorPowers({ uid: 'admin1', token: { email_verified: false } }, { uid: 'new1', changes: [{ power: 'review', scope: 'cohort-2', on: true }] }), 'unverified');
  await refuses(team.setOperatorPowers(null, { uid: 'new1', changes: [{ power: 'review', scope: 'cohort-2', on: true }] }), 'signIn');
});

// ---------- operators: never more than they have ----------

const INVITER = op({ 'cohort-2': ['inviteOperators', 'review', 'people'] }, { email: 'op2@example.org' });

test('an operator with inviteOperators grants powers they hold, in cohorts they cover; logged as inviteOperators', async () => {
  const { db, team, events } = setup({ 'staff/op2': INVITER });
  await team.setOperatorPowers(who('op2', { mfa: true }), { uid: 'new1', changes: [{ power: 'review', scope: 'cohort-2', on: true }] });
  assert.deepEqual(db.data('staff/new1').powers, { 'cohort-2': ['review'] });
  assert.equal(db.data(`${GRANTS}/new1~cohort-2~review`).grantedByRole, 'operator');
  assert.deepEqual(events[0].actor, { uid: 'op2', role: 'operator', power: 'inviteOperators' });
});

test('an operator can not grant a power they lack, another cohort, future cohorts, or themselves', async () => {
  const { db, team } = setup({ 'staff/op2': INVITER });
  const me = who('op2', { mfa: true });
  await refuses(team.setOperatorPowers(me, { uid: 'new1', changes: [{ power: 'settings', scope: 'cohort-2', on: true }] }), 'notHeld');
  await refuses(team.setOperatorPowers(me, { uid: 'new1', changes: [{ power: 'review', scope: 'cohort-3', on: true }] }), 'notHeld');
  await refuses(team.setOperatorPowers(me, { uid: 'new1', changes: [{ power: 'review', scope: '*', on: true }] }), 'notHeld');
  await refuses(team.setOperatorPowers(me, { uid: 'op2', changes: [{ power: 'decide', scope: 'cohort-2', on: true }] }), 'self');
  // all or nothing: one bad pair, nothing written
  await refuses(team.setOperatorPowers(me, { uid: 'new1', changes: [{ power: 'review', scope: 'cohort-2', on: true }, { power: 'export', scope: 'cohort-2', on: true }] }), 'notHeld');
  assert.equal(db.data('staff/new1'), undefined);
  // 'all' from an operator is only the cohorts they cover with both powers
  await team.setOperatorPowers(me, { uid: 'new1', changes: [{ power: 'people', scope: 'all', on: true }] });
  assert.deepEqual(db.data('staff/new1').powers, { 'cohort-2': ['people'] });
});

test('an operator needs 2-step, and inviteOperators; an ended cohort gives no powers', async () => {
  const { team } = setup({
    'staff/op2': INVITER,
    'staff/op1': op({ 'cohort-2': ['review', 'people'] }),
  });
  await refuses(team.setOperatorPowers(who('op2'), { uid: 'new1', changes: [{ power: 'review', scope: 'cohort-2', on: true }] }), 'twoStep');
  await refuses(team.setOperatorPowers(who('op1', { mfa: true }), { uid: 'new1', changes: [{ power: 'review', scope: 'cohort-2', on: true }] }), 'notTeam');
  const ended = setup({ 'staff/op2': op({ 'cohort-1': ['inviteOperators', 'review'] }) });
  await refuses(ended.team.setOperatorPowers(who('op2', { mfa: true }), { uid: 'new1', changes: [{ power: 'review', scope: 'cohort-1', on: true }] }), 'notTeam');
});

test("an operator removes only grants they made; Remove access keeps the admin's grants", async () => {
  const { db, team, auth } = setup({ 'staff/op2': INVITER });
  const me = who('op2', { mfa: true });
  await team.setOperatorPowers(ADMIN, { uid: 'new1', changes: [{ power: 'people', scope: 'cohort-2', on: true }] });
  await team.setOperatorPowers(me, { uid: 'new1', changes: [{ power: 'review', scope: 'cohort-2', on: true }] });
  await refuses(team.setOperatorPowers(me, { uid: 'new1', changes: [{ power: 'people', scope: 'cohort-2', on: false }] }), 'notYours');
  const r = await team.removeOperator(me, { uid: 'new1' });
  assert.deepEqual(r.removed, [{ scope: 'cohort-2', power: 'review' }]);
  assert.deepEqual(db.data('staff/new1').powers, { 'cohort-2': ['people'] });
  assert.equal(db.data(`${GRANTS}/new1~cohort-2~review`), undefined);
  assert.deepEqual(auth.revoked, ['new1']);
});

// ---------- the list ----------

test('listOperators: an admin sees everyone; an operator sees only the scopes they cover, never themselves', async () => {
  const { team } = setup({
    'staff/op2': INVITER,
    'staff/op1': op({ 'cohort-2': ['review'], 'cohort-3': ['docs'] }, { email: 'op1@example.org', name: 'Neha Kapoor' }),
    [`${GRANTS}/op1~cohort-2~review`]: { uid: 'op1', scope: 'cohort-2', power: 'review', grantedBy: 'op2', grantedByRole: 'operator', grantedAt: new Date(NOW) },
  });
  const a = await team.listOperators(ADMIN, {});
  assert.equal(a.me.admin, true);
  assert.deepEqual(a.operators.map((o) => o.uid), ['op1', 'op2']);
  assert.deepEqual(a.cohorts.map((c) => [c.id, c.open]), [['cohort-1', false], ['cohort-2', true], ['cohort-3', true]]);
  const ravi = a.operators.find((o) => o.uid === 'op2');
  assert.equal(ravi.twoStep, 'secondFactor');
  assert.equal(ravi.lastActiveAt, Math.floor((NOW - DAY) / 1000) * 1000);
  const o = await team.listOperators(who('op2', { mfa: true }), {});
  assert.deepEqual(o.operators.map((x) => x.uid), ['op1']);
  assert.deepEqual(o.operators[0].powers, { 'cohort-2': ['review'] });
  assert.equal(o.operators[0].grants['cohort-2~review'].mine, true);
  await refuses(team.listOperators(who('new1', { mfa: true }), {}), 'notTeam');
});

test('G19 H6: livePowers gives an operator nothing without 2-step or after the cohort access ended', () => {
  const staff = { role: 'operator', powers: { c1: ['people'], '*': ['docs'] } };
  const mfa = who('op', { mfa: true });
  assert.deepEqual(livePowers({ staff, auth: mfa, cohort: {}, cohortId: 'c1', now: NOW }).sort(), ['docs', 'people']);
  assert.deepEqual(livePowers({ staff, auth: who('op', { provider: 'password' }), cohort: {}, cohortId: 'c1', now: NOW }), []);
  assert.deepEqual(livePowers({ staff, auth: mfa, cohort: { accessEndsAt: new Date(NOW - 1) }, cohortId: 'c1', now: NOW }), []);
  assert.deepEqual(livePowers({ staff, auth: mfa, cohort: { accessEndsAt: new Date(NOW - 1).toISOString() }, cohortId: 'c1', now: NOW }), [], 'an ISO end with its zone counts');
  assert.deepEqual(livePowers({ staff: { role: 'admin' }, auth: mfa, cohort: {}, cohortId: 'c1', now: NOW }), []);
});

test('owner answer 1: any number of operators, each with their own powers; peopleView is granted one by one, per cohort', async () => {
  const seed = {};
  for (let i = 1; i <= 7; i++) seed[`staff/opx${i}`] = op({ 'cohort-2': ['review', ...(i % 2 ? ['peopleView'] : [])] }, { email: `opx${i}@example.org`, name: `Operator ${i}` });
  const { db, team } = setup(seed);
  const a = await team.listOperators(ADMIN, {});
  assert.equal(a.operators.length, 7);
  assert.deepEqual(a.operators.filter((o) => o.powers['cohort-2'].includes('peopleView')).map((o) => o.uid), ['opx1', 'opx3', 'opx5', 'opx7']);
  // new operator: peopleView is off until the admin switches it on, for one cohort only
  await team.setOperatorPowers(ADMIN, { email: 'new@example.org', changes: [{ power: 'review', scope: 'cohort-2', on: true }] });
  assert.deepEqual(db.data('staff/new1').powers, { 'cohort-2': ['review'] });
  await team.setOperatorPowers(ADMIN, { uid: 'new1', changes: [{ power: 'peopleView', scope: 'cohort-2', on: true }] });
  assert.deepEqual(db.data('staff/new1').powers, { 'cohort-2': ['review', 'peopleView'] });
  assert.ok(!livePowers(db.data('staff/new1'), 'cohort-3', NOW, {}).includes('peopleView'));
  assert.equal(db.data('staff/opx2').powers['cohort-2'].includes('peopleView'), false, 'one operator\'s switch never moves another\'s');
});
