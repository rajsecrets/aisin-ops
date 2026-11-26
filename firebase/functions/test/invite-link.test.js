// node --test test/invite-link.test.js   Copy invite link (src/invite-link.js), offline: an in-memory Firestore with
// transactions, a fake Auth. No emulator, no network. With FIRESTORE_EMULATOR_HOST set (a demo- project), the same
// tests run against the Firestore emulator through the Admin SDK instead.
import test from 'node:test';
import assert from 'node:assert/strict';
import { adminOf } from '../src/admin-of.js';
import { makeInviteLinks, hashToken, maskEmail, linkState, LINKS, RATE, LIMITS, LINK_DAYS, INVITE_DAYS, wrongEmailMessage, toHttps } from '../src/invite-link.js';

const NOW = Date.UTC(2026, 10, 25, 6, 0); // Wed 25 Nov 2026
const DAY = 86400000;
const clone = (v) => (v instanceof Date ? new Date(v) : structuredClone(v));
const EMU = (process.env.FIRESTORE_EMULATOR_HOST && String(process.env.GCLOUD_PROJECT || '').startsWith('demo-')) || false;
test('where these tests run', () => { console.log(EMU ? '# on the Firestore emulator' : '# in memory'); });

// ---------- an in-memory Firestore (the parts the module uses) ----------
function memDb() {
  const store = new Map();
  const versions = new Map();
  let auto = 0;
  const snap = (path) => {
    const has = store.has(path), d = has ? clone(store.get(path)) : undefined;
    return { exists: has, id: path.split('/').pop(), ref: ref(path), data: () => d, get: (f) => d?.[f] };
  };
  const ref = (path) => ({ path, get: async () => snap(path) });
  const list = (coll, filters = [], lim = Infinity) => ({
    where: (f, op, v) => list(coll, [...filters, [f, op, v]], lim),
    limit: (n) => list(coll, filters, n),
    doc: (id) => ref(`${coll}/${id || `auto${++auto}`}`),
    get: async () => {
      const docs = [...store.keys()]
        .filter((k) => k.startsWith(`${coll}/`) && k.split('/').length === 2)
        .filter((k) => filters.every(([f, , v]) => store.get(k)[f] === v))
        .sort().slice(0, lim).map(snap);
      return { docs, size: docs.length };
    },
  });
  return {
    store,
    doc: ref,
    collection: (c) => list(c),
    // Firestore's optimistic transactions: each read remembers the doc's version; when a doc read has changed by the
    // commit, nothing is written and the function runs again (as the Admin SDK retries a contended transaction)
    async runTransaction(fn) {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const writes = [];
        const seen = new Map();
        const tx = {
          get: async (r) => { if (writes.length) throw new Error('read after write in a transaction'); seen.set(r.path, versions.get(r.path) || 0); return snap(r.path); },
          set: (r, d) => writes.push(['set', r.path, d]),
          update: (r, d) => writes.push(['upd', r.path, d]),
          delete: (r) => writes.push(['del', r.path]),
        };
        const out = await fn(tx);
        if ([...seen].some(([p, v]) => (versions.get(p) || 0) !== v)) continue;
        for (const [op, p, d] of writes) {
          if (op === 'set') store.set(p, clone(d));
          else if (op === 'upd') { if (!store.has(p)) throw new Error('update of a missing doc'); store.set(p, { ...store.get(p), ...clone(d) }); }
          else store.delete(p);
          versions.set(p, (versions.get(p) || 0) + 1);
        }
        return out;
      }
      throw new Error('transaction contended too often');
    },
    async put(path, d) { store.set(path, clone(d)); },
    async del(path) { store.delete(path); },
    async read(path) { return store.has(path) ? clone(store.get(path)) : undefined; },
    async all(coll) { return [...store.keys()].filter((k) => k.startsWith(`${coll}/`)).map((k) => ({ id: k.split('/')[1], ...clone(store.get(k)) })); },
  };
}

// the Admin SDK on the emulator, with the same put/read/all helpers (each test gets its own project prefix)
async function emuDb() {
  const { initializeApp, getApps } = await import('firebase-admin/app');
  const { getFirestore } = await import('firebase-admin/firestore');
  if (!getApps().length) initializeApp({ projectId: process.env.GCLOUD_PROJECT });
  const db = getFirestore();
  const norm = (d) => Object.fromEntries(Object.entries(d || {}).map(([k, v]) => [k, typeof v?.toDate === 'function' ? v.toDate() : v]));
  await Promise.all(['inviteLinks', 'inviteLinkRate', 'invites', 'staff', 'auditLog', 'settings'].map(async (c) => {
    const s = await db.collection(c).get();
    await Promise.all(s.docs.map((d) => d.ref.delete()));
  }));
  return Object.assign(db, {
    put: (path, d) => db.doc(path).set(d),
    del: (path) => db.doc(path).delete(),
    read: async (path) => { const s = await db.doc(path).get(); return s.exists ? norm(s.data()) : undefined; },
    all: async (coll) => (await db.collection(coll).get()).docs.map((d) => ({ id: d.id, ...norm(d.data()) })),
  });
}

function fakeAuth(users) {
  return {
    getUser: async (uid) => {
      const u = users.find((x) => x.uid === uid);
      if (!u) throw Object.assign(new Error('no user'), { code: 'auth/user-not-found' });
      return u;
    },
  };
}

// counter based random bytes: every token differs and is reproducible
function fakeRandom() {
  let n = 0;
  return (size) => { n += 1; const b = Buffer.alloc(size); b.writeUInt32BE(n, 0); b.fill(7, 4); return b; };
}

const ADMIN = { uid: 'kavya', token: { email: 'kavya@example.org', email_verified: true, name: 'Kavya Rao' } };
const PRIYA = { uid: 'priya', token: { email: 'Priya@Example.org', email_verified: true, name: 'Priya Nair' } };
const OTHER = { uid: 'mallory', token: { email: 'mallory@example.org', email_verified: true } };

async function setup({ admins = ['kavya'], inviteAgeDays = 2, now = NOW, ownerFromStaff = false, isOwnerEmail } = {}) {
  const db = EMU ? await emuDb() : memDb();
  const clock = { t: now };
  await db.put('staff/kavya', { role: 'admin', canShortlist: true, email: 'kavya@example.org', name: 'Kavya Rao', addedBy: 'root', at: new Date(now - 100 * DAY) });
  await db.put('staff/rohit', { role: 'admin', canShortlist: true, email: 'rohit@example.org', name: 'Rohit Verma', addedBy: 'kavya', at: new Date(now - 60 * DAY) });
  await db.put('invites/priya@example.org', { role: 'reviewer', canShortlist: true, name: 'Priya Nair', invitedBy: 'kavya', at: new Date(now - inviteAgeDays * DAY) });
  await db.put('settings/org', { name: 'AI Safety India', homeZone: 'Asia/Kolkata' });
  const users = [
    { uid: 'kavya', email: 'kavya@example.org', emailVerified: true, displayName: 'Kavya Rao' },
    { uid: 'rohit', email: 'rohit@example.org', emailVerified: true, displayName: 'Rohit Verma' },
    { uid: 'priya', email: 'priya@example.org', emailVerified: true },
    { uid: 'mallory', email: 'mallory@example.org', emailVerified: true },
  ];
  const links = makeInviteLinks({
    db, auth: fakeAuth(users),
    isAdminCaller: async (a) => admins.includes(a?.uid) && a?.token?.email_verified === true,
    recentSignIn: (a) => a?.recent !== false,
    appOrigin: 'https://app.example.org',
    ownerFromStaff,
    ...(isOwnerEmail ? { isOwnerEmail } : {}),
    now: () => clock.t,
    randomBytes: fakeRandom(),
    logger: { warn() {}, error() {} },
  });
  return { db, links, clock, users };
}

const tokenOf = (url) => new URL(url).hash.replace(/^#t=/, '');
const code = async (p) => { try { await p; } catch (e) { return e.reason || e.code || e.message; } return 'ok'; };

test('pure helpers: the mask, the hash, the wrong email words', () => {
  assert.equal(maskEmail('Priya@Example.org'), 'p***@example.org');
  assert.equal(maskEmail('x'), '***');
  assert.equal(hashToken('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(wrongEmailMessage('p***@example.org'), 'This invite is for p***@example.org. Sign in with that email, or ask for a new invite.');
  assert.equal(linkState(null, null, NOW), 'gone');
});

test('create: the link is on the app origin, the token in the fragment, and only its SHA-256 hash is stored', async () => {
  const { db, links } = await setup();
  const r = await links.create({ auth: ADMIN, data: { email: ' Priya@Example.org ' } });
  assert.match(r.url, /^https:\/\/app\.example\.org\/join#t=[A-Za-z0-9_-]{43}$/);
  assert.equal(r.maskedEmail, 'p***@example.org');
  const token = tokenOf(r.url);
  assert.equal(Buffer.from(token, 'base64url').length, 32, '32 random bytes');
  const rec = await db.read(`${LINKS}/priya@example.org`);
  assert.equal(rec.hash, hashToken(token));
  assert.equal(rec.role, 'reviewer');
  assert.equal(rec.used, false);
  const everything = JSON.stringify([await db.all(LINKS), await db.all('auditLog'), await db.all(RATE)]);
  assert.ok(!everything.includes(token), 'the token itself is stored nowhere');
  assert.ok((await db.all('auditLog')).every((x) => !x.note.includes('priya@')), 'the audit note masks the email');
  // 7 days, as an ISO string the page shows as a date
  assert.equal(Date.parse(r.expiresAt), NOW + LINK_DAYS * DAY);
});

test('create: the link never outlives the invite (14 days from the invite)', async () => {
  const { links } = await setup({ inviteAgeDays: 10 });
  const r = await links.create({ auth: ADMIN, data: { email: 'priya@example.org' } });
  assert.equal(Date.parse(r.expiresAt), NOW - 10 * DAY + INVITE_DAYS * DAY);
  const old = await setup({ inviteAgeDays: 15 });
  assert.equal(await code(old.links.create({ auth: ADMIN, data: { email: 'priya@example.org' } })), 'inviteOld');
});

test('create: power check (admin only, verified, recent sign-in), and a real invite only', async () => {
  const { links } = await setup();
  assert.equal(await code(links.create({ auth: null, data: { email: 'priya@example.org' } })), 'signIn');
  assert.equal(await code(links.create({ auth: OTHER, data: { email: 'priya@example.org' } })), 'notAdmin', 'not an admin (an operator with Invite operators included)');
  assert.equal(await code(links.create({ auth: { ...ADMIN, token: { ...ADMIN.token, email_verified: false } }, data: { email: 'priya@example.org' } })), 'unverified');
  assert.equal(await code(links.create({ auth: { ...ADMIN, recent: false }, data: { email: 'priya@example.org' } })), 'recent');
  assert.equal(await code(links.create({ auth: ADMIN, data: { email: 'nobody@example.org' } })), 'noInvite');
  assert.equal(await code(links.create({ auth: ADMIN, data: { email: 'not an email' } })), 'badRequest');
});

test('peek: who invited, the organisation, the masked email; nothing for a wrong token', async () => {
  const { links } = await setup();
  const r = await links.create({ auth: ADMIN, data: { email: 'priya@example.org' } });
  const p = await links.peek({ auth: null, data: { token: tokenOf(r.url) }, rawRequest: { ip: '10.0.0.1' } });
  assert.deepEqual({ ...p, expiresAt: undefined }, { state: 'ok', maskedEmail: 'p***@example.org', role: 'reviewer', inviter: 'Kavya Rao', org: 'AI Safety India', expiresAt: undefined });
  const bad = await links.peek({ auth: null, data: { token: 'A'.repeat(43) }, rawRequest: { ip: '10.0.0.1' } });
  assert.deepEqual(bad, { state: 'gone' });
  assert.deepEqual(await links.peek({ auth: null, data: { token: '../x' }, rawRequest: { ip: '10.0.0.1' } }), { state: 'gone' });
});

test('accept: the right verified email gets exactly the invite, the invite goes, the link is used, an audit entry', async () => {
  const { db, links } = await setup();
  const r = await links.create({ auth: ADMIN, data: { email: 'priya@example.org' } });
  const out = await links.accept({ auth: PRIYA, data: { token: tokenOf(r.url) } });
  assert.deepEqual(out, { role: 'reviewer' });
  const s = await db.read('staff/priya');
  assert.equal(s.role, 'reviewer');
  assert.equal(s.canShortlist, true);
  assert.equal(s.email, 'priya@example.org');
  assert.equal(s.addedBy, 'kavya');
  assert.equal(s.name, 'Priya Nair');
  assert.deepEqual(Object.keys(s).sort(), ['addedBy', 'at', 'canShortlist', 'email', 'name', 'role'], 'the same fields claimOk in the rules allows');
  assert.equal(await db.read('invites/priya@example.org'), undefined);
  const rec = await db.read(`${LINKS}/priya@example.org`);
  assert.equal(rec.used, true);
  assert.equal(rec.usedBy, 'priya');
  const log = await db.all('auditLog');
  assert.ok(log.some((x) => x.action === 'team' && x.actor === 'priya' && /joined as reviewer through an invite link/.test(x.note)));
});

test('single use: the same link a second time is refused, and peek says used', async () => {
  const { links } = await setup();
  const r = await links.create({ auth: ADMIN, data: { email: 'priya@example.org' } });
  const token = tokenOf(r.url);
  await links.accept({ auth: PRIYA, data: { token } });
  assert.equal(await code(links.accept({ auth: { ...PRIYA, uid: 'priya2' }, data: { token } })), 'used');
  assert.equal((await links.peek({ auth: null, data: { token }, rawRequest: { ip: '1.1.1.1' } })).state, 'used');
});

test('wrong email: refused with the plain words, nothing granted, the link still works for the right person', async () => {
  const { db, links } = await setup();
  const r = await links.create({ auth: ADMIN, data: { email: 'priya@example.org' } });
  const token = tokenOf(r.url);
  let err;
  try { await links.accept({ auth: OTHER, data: { token } }); } catch (e) { err = e; }
  assert.equal(err.reason, 'wrongEmail');
  assert.equal(err.message, 'This invite is for p***@example.org. Sign in with that email, or ask for a new invite.');
  assert.equal(await db.read('staff/mallory'), undefined);
  assert.ok(await db.read('invites/priya@example.org'));
  // an unverified account with the right email is refused too
  assert.equal(await code(links.accept({ auth: { uid: 'priya', token: { email: 'priya@example.org', email_verified: false } }, data: { token } })), 'unverified');
  assert.equal(await db.read('staff/priya'), undefined);
  assert.deepEqual(await links.accept({ auth: PRIYA, data: { token } }), { role: 'reviewer' });
});

test('expiry: after 7 days the link is refused, and peek says expired', async () => {
  const { db, links, clock } = await setup({ inviteAgeDays: 0 });
  const r = await links.create({ auth: ADMIN, data: { email: 'priya@example.org' } });
  clock.t = NOW + LINK_DAYS * DAY + 1;
  assert.equal(await code(links.accept({ auth: PRIYA, data: { token: tokenOf(r.url) } })), 'expired');
  assert.equal((await links.peek({ auth: null, data: { token: tokenOf(r.url) }, rawRequest: { ip: '1' } })).state, 'expired');
  assert.equal(await db.read('staff/priya'), undefined);
});

test('cancelled: Cancel invite (the invite deleted) refuses the link at once, and the trigger marks it revoked', async () => {
  const { db, links } = await setup();
  const r = await links.create({ auth: ADMIN, data: { email: 'priya@example.org' } });
  const before = await db.read('invites/priya@example.org');
  await db.del('invites/priya@example.org');
  assert.equal(await code(links.accept({ auth: PRIYA, data: { token: tokenOf(r.url) } })), 'cancelled', 'refused before the trigger runs');
  assert.deepEqual(await links.onInviteWrite(before, null, 'priya@example.org'), { revoked: true });
  assert.ok((await db.read(`${LINKS}/priya@example.org`)).revokedAt);
  // invited again: the old link stays dead (a new invite has a new at)
  await db.put('invites/priya@example.org', { ...before, at: new Date(NOW) });
  assert.equal(await code(links.accept({ auth: PRIYA, data: { token: tokenOf(r.url) } })), 'cancelled');
  assert.equal(await db.read('staff/priya'), undefined);
});

test('sent again without the trigger: a new invite (new at) never revives an old link', async () => {
  const { db, links } = await setup();
  const r = await links.create({ auth: ADMIN, data: { email: 'priya@example.org' } });
  const inv = await db.read('invites/priya@example.org');
  await db.put('invites/priya@example.org', { ...inv, role: 'admin', at: new Date(NOW) });
  assert.equal(await code(links.accept({ auth: PRIYA, data: { token: tokenOf(r.url) } })), 'cancelled');
  assert.equal(await db.read('staff/priya'), undefined);
});

test('a new link revokes the old one: one active token per invite', async () => {
  const { db, links } = await setup();
  const a = tokenOf((await links.create({ auth: ADMIN, data: { email: 'priya@example.org' } })).url);
  const b = tokenOf((await links.create({ auth: ADMIN, data: { email: 'priya@example.org' } })).url);
  assert.notEqual(a, b);
  assert.equal((await db.all(LINKS)).length, 1);
  assert.equal(await code(links.accept({ auth: PRIYA, data: { token: a } })), 'gone');
  assert.deepEqual(await links.accept({ auth: PRIYA, data: { token: b } }), { role: 'reviewer' });
});

test('the inviter is no longer an admin: the link grants nothing', async () => {
  const { db, links } = await setup();
  const r = await links.create({ auth: ADMIN, data: { email: 'priya@example.org' } });
  await db.put('staff/kavya', { role: 'reviewer', canShortlist: false, email: 'kavya@example.org', addedBy: 'root', at: new Date(NOW) });
  assert.equal(await code(links.accept({ auth: PRIYA, data: { token: tokenOf(r.url) } })), 'cancelled');
  assert.equal(await db.read('staff/priya'), undefined);
});

test('already on the team: refused, the staff document is not changed', async () => {
  const { db, links } = await setup();
  const r = await links.create({ auth: ADMIN, data: { email: 'priya@example.org' } });
  await db.put('staff/priya', { role: 'reviewer', canShortlist: false, email: 'priya@example.org', addedBy: 'rohit', at: new Date(NOW - DAY) });
  assert.equal(await code(links.accept({ auth: PRIYA, data: { token: tokenOf(r.url) } })), 'already');
  assert.equal((await db.read('staff/priya')).canShortlist, false);
});

test('rate limits: creating and accepting are counted per user per hour, good or bad tries alike', async () => {
  const { links, clock } = await setup();
  for (let i = 0; i < LIMITS.create; i += 1) await links.create({ auth: ADMIN, data: { email: 'priya@example.org' } });
  assert.equal(await code(links.create({ auth: ADMIN, data: { email: 'priya@example.org' } })), 'many');
  for (let i = 0; i < LIMITS.accept; i += 1) assert.equal(await code(links.accept({ auth: OTHER, data: { token: 'B'.repeat(43) } })), 'gone');
  assert.equal(await code(links.accept({ auth: OTHER, data: { token: 'B'.repeat(43) } })), 'many');
  for (let i = 0; i < LIMITS.peek; i += 1) await links.peek({ auth: null, data: { token: 'C'.repeat(43) }, rawRequest: { ip: '9.9.9.9' } });
  assert.equal(await code(links.peek({ auth: null, data: { token: 'C'.repeat(43) }, rawRequest: { ip: '9.9.9.9' } })), 'many');
  assert.equal(await code(links.peek({ auth: null, data: { token: 'C'.repeat(43) }, rawRequest: { ip: '9.9.9.8' } })), 'ok', 'another IP has its own count');
  clock.t += 3600000;
  assert.equal(await code(links.accept({ auth: OTHER, data: { token: 'B'.repeat(43) } })), 'gone', 'an hour later the count starts again');
});

test('R5-1: the peek limit keys on the address Google saw (the last X-Forwarded-For entry), not the spoofable first one', async () => {
  const { db, links } = await setup();
  const req = (i) => ({ auth: null, data: { token: 'C'.repeat(43) }, rawRequest: { ip: `9.9.9.${i}`, headers: { 'x-forwarded-for': `9.9.9.${i}, 203.0.113.9` } } });
  for (let i = 0; i < LIMITS.peek; i += 1) assert.equal(await code(links.peek(req(i))), 'ok', `peek ${i + 1}`);
  assert.equal(await code(links.peek(req(LIMITS.peek))), 'many', 'a new first entry each call does not reset the count');
  assert.equal((await db.all(RATE)).filter((d) => d.id.startsWith('peek_')).length, 1, 'one rate doc, not one per made up address');
  // an IPv6 caller is counted by its /64: a new address in the same /64 shares the count
  const v6 = (h) => ({ auth: null, data: { token: 'C'.repeat(43) }, rawRequest: { headers: { 'x-forwarded-for': `2001:db8:1:2::${h}` } } });
  for (let i = 0; i < LIMITS.peek; i += 1) await links.peek(v6((i + 1).toString(16)));
  assert.equal(await code(links.peek(v6('ffff'))), 'many');
  const other = { auth: null, data: { token: 'C'.repeat(43) }, rawRequest: { headers: { 'x-forwarded-for': '2001:db8:1:3::1' } } };
  assert.equal(await code(links.peek(other)), 'ok', 'another /64 has its own count');
});

test('R5-2: a signed in peek counts by address too: two accounts from one address share its limit, and each user has its own', async () => {
  const { links } = await setup();
  const from = (uid, ip) => ({ auth: { uid, token: { email: `${uid}@example.org`, email_verified: true } }, data: { token: 'D'.repeat(43) }, rawRequest: { headers: { 'x-forwarded-for': ip } } });
  for (let i = 0; i < LIMITS.peek; i += 1) await links.peek(from(i % 2 ? 'fresh1' : 'fresh2', '198.51.100.7'));
  assert.equal(await code(links.peek(from('fresh3', '198.51.100.7'))), 'many', 'a new account on the same address is refused');
  // the user count holds as well: one user moving between addresses is still limited
  for (let i = 0; i < LIMITS.peek; i += 1) await links.peek(from('roamer', `198.51.100.${10 + i}`));
  assert.equal(await code(links.peek(from('roamer', '198.51.100.99'))), 'many');
});

test('R5-7: one admin rule (adminOf) for the callers and for the invite link maker and inviter', async () => {
  const owner = (e) => e === 'boss@example.org';
  const staff = (d) => async () => d;
  assert.equal(await adminOf({ verified: true, email: 'Boss@Example.org', staff: staff(null) }, { fromStaff: false, isOwnerEmail: owner }), true);
  assert.equal(await adminOf({ verified: true, email: 'boss@example.org', staff: staff(null) }, { fromStaff: true, isOwnerEmail: owner }), false, 'with OWNER_FROM_STAFF the email alone is not enough');
  assert.equal(await adminOf({ verified: true, email: 'boss@example.org', staff: staff({ role: 'owner', email: 'boss@example.org' }) }, { fromStaff: true, isOwnerEmail: owner }), true);
  assert.equal(await adminOf({ verified: true, email: 'boss@example.org', staff: staff({ role: 'owner', email: 'other@example.org' }) }, { fromStaff: true }), false);
  assert.equal(await adminOf({ verified: true, email: 'x@example.org', staff: staff({ role: 'owner', email: 'x@example.org' }) }, { fromStaff: false }), false, 'a staff owner counts only with OWNER_FROM_STAFF');
  assert.equal(await adminOf({ verified: false, admin: true }), false, 'never without a verified email');
  assert.equal(await adminOf({ verified: true, admin: true }), true);
  assert.equal(await adminOf({ verified: true, staff: staff({ role: 'reviewer' }) }), false);

  // with OWNER_FROM_STAFF: an inviter who is only an owner email is refused
  {
    const { db, links } = await setup({ ownerFromStaff: true, isOwnerEmail: (e) => e === 'kavya@example.org' });
    const r = await links.create({ auth: ADMIN, data: { email: 'priya@example.org' } });
    await db.del('staff/kavya');
    assert.equal(await code(links.accept({ auth: PRIYA, data: { token: tokenOf(r.url) } })), 'cancelled');
    assert.equal(await db.read('staff/priya'), undefined);
  }
  // with OWNER_FROM_STAFF: an inviter whose staff role is owner (same email) works
  {
    const { db, links } = await setup({ ownerFromStaff: true });
    const r = await links.create({ auth: ADMIN, data: { email: 'priya@example.org' } });
    await db.put('staff/kavya', { role: 'owner', canShortlist: true, email: 'kavya@example.org', addedBy: 'root', at: new Date(NOW - DAY) });
    assert.deepEqual(await links.accept({ auth: PRIYA, data: { token: tokenOf(r.url) } }), { role: 'reviewer' });
  }
  // without it: an owner email with no staff document still counts, as in firestore.rules owners()
  {
    const { db, links } = await setup({ isOwnerEmail: (e) => e === 'kavya@example.org' });
    const r = await links.create({ auth: ADMIN, data: { email: 'priya@example.org' } });
    await db.del('staff/kavya');
    assert.deepEqual(await links.accept({ auth: PRIYA, data: { token: tokenOf(r.url) } }), { role: 'reviewer' });
  }
});

// ---------- R5-9: the cases round 5 found missing ----------
test('R5-9: two accepts at once: one grant, the other is told the link is used', async () => {
  const { db, links } = await setup();
  const token = tokenOf((await links.create({ auth: ADMIN, data: { email: 'priya@example.org' } })).url);
  const out = await Promise.all([code(links.accept({ auth: PRIYA, data: { token } })), code(links.accept({ auth: PRIYA, data: { token } }))]);
  assert.deepEqual(out.sort(), ['ok', 'used']);
  assert.equal((await db.all('staff')).filter((d) => d.id === 'priya').length, 1);
  assert.equal((await db.all('auditLog')).filter((x) => /joined as/.test(x.note)).length, 1, 'one grant, one audit entry');
});

test('R5-9: the maker of the link (createdBy) is no longer an admin: the link grants nothing', async () => {
  const { db, links } = await setup({ admins: ['kavya', 'rohit'] });
  const rohit = { uid: 'rohit', token: { email: 'rohit@example.org', email_verified: true } };
  const token = tokenOf((await links.create({ auth: rohit, data: { email: 'priya@example.org' } })).url);
  assert.equal((await db.read(`${LINKS}/priya@example.org`)).createdBy, 'rohit');
  await db.put('staff/rohit', { role: 'reviewer', canShortlist: false, email: 'rohit@example.org', addedBy: 'kavya', at: new Date(NOW) });
  assert.equal(await code(links.accept({ auth: PRIYA, data: { token } })), 'cancelled', 'the inviter kavya is still an admin, the maker is not');
  assert.equal(await db.read('staff/priya'), undefined);
  assert.ok(await db.read('invites/priya@example.org'), 'the invite stays');
});

test('R5-9: accept with email_verified false is refused and grants nothing', async () => {
  const { db, links } = await setup();
  const token = tokenOf((await links.create({ auth: ADMIN, data: { email: 'priya@example.org' } })).url);
  for (const v of [false, undefined, 'true'])
    assert.equal(await code(links.accept({ auth: { uid: 'priya', token: { email: 'priya@example.org', email_verified: v } }, data: { token } })), 'unverified', String(v));
  assert.equal(await db.read('staff/priya'), undefined);
  assert.equal((await db.read(`${LINKS}/priya@example.org`)).used, false);
});

test('R5-9: the role of the invite changed after the link was made (same at): refused by linkState', async () => {
  const { db, links } = await setup();
  const token = tokenOf((await links.create({ auth: ADMIN, data: { email: 'priya@example.org' } })).url);
  const inv = await db.read('invites/priya@example.org');
  await db.put('invites/priya@example.org', { ...inv, role: 'admin' });
  assert.equal(await code(links.accept({ auth: PRIYA, data: { token } })), 'cancelled');
  assert.equal((await links.peek({ auth: null, data: { token }, rawRequest: { ip: '192.0.2.1' } })).state, 'cancelled');
  assert.equal(await db.read('staff/priya'), undefined);
});

test('R5-9: the peek limit is 30 an hour per address, signed out, and its key is the address Google saw', async () => {
  const { db, links, clock } = await setup();
  const at = (xff) => ({ auth: null, data: { token: 'E'.repeat(43) }, rawRequest: { ip: '6.6.6.6', headers: { 'x-forwarded-for': xff } } });
  for (let i = 0; i < LIMITS.peek; i += 1) assert.equal(await code(links.peek(at('192.0.2.50'))), 'ok');
  assert.equal(await code(links.peek(at('192.0.2.50'))), 'many');
  assert.equal(await code(links.peek(at('6.6.6.6, 192.0.2.50'))), 'many', 'a written first entry does not help');
  assert.equal(await code(links.peek(at('192.0.2.50, 192.0.2.51'))), 'ok', 'the last entry is the key');
  const ids = (await db.all(RATE)).map((d) => d.id);
  assert.ok(ids.every((id) => !id.includes('192.0.2')), 'the address is stored only as a hash');
  clock.t += 3600000;
  assert.equal(await code(links.peek(at('192.0.2.50'))), 'ok', 'an hour later the count starts again');
});

test('errors become HttpsError with the plain words and a reason; anything else says nothing inside', () => {
  class HttpsError extends Error { constructor(c, m, d) { super(m); this.code = c; this.details = d; } }
  const e = toHttps(Object.assign(new Error('x'), { name: 'InviteLinkError', code: 'not-found', reason: 'gone', message: 'This link does not work.' }), HttpsError);
  assert.equal(e.code, 'not-found');
  assert.deepEqual(e.details, { reason: 'gone' });
  const inner = toHttps(new Error('stack details'), HttpsError);
  assert.equal(inner.code, 'internal');
  assert.doesNotMatch(inner.message, /stack/);
});
