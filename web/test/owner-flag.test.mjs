// The owner from staff in the browser (Phase 7, item 1): firebase/firebase-team.js behind OWNER_FROM_STAFF = false.
// The module is run in Node against stand-ins for firebase-auth.js and the SDK: as committed (flag off) it behaves as
// today; a copy with the flag on reads the owner from staff/{uid}. npm test
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SOURCE = readFileSync(join(ROOT, '..', 'firebase', 'firebase-team.js'), 'utf8');
const OLD_OWNER = 'adityaraj.ceo@gmail.com';
const SECOND_OWNER = 'mail@aisafetyindia.org';
const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

// globalThis.__staff: { uid: data }; globalThis.__user: the signed-in user; globalThis.__writes: batch writes.
const SDK_AUTH = 'export const getIdTokenResult = async (u) => ({ claims: { email_verified: u.verified, ...(u.claims || {}) } });';
const SDK_FS = `
export const doc = (db, c, id) => ({ c, id });
export const collection = (db, c) => ({ c });
export const getDoc = async (r) => { const d = r.c === 'staff' ? globalThis.__staff[r.id] : undefined; return { exists: () => !!d, data: () => d }; };
export const getDocs = async (r) => ({ docs: r.c === 'staff' ? Object.entries(globalThis.__staff).map(([id, d]) => ({ id, data: () => d })) : [] });
export const serverTimestamp = () => 'now';
export const writeBatch = () => ({ set: (r, d) => globalThis.__writes.push(['set', r, d]), update: (r, d) => globalThis.__writes.push(['update', r, d]), delete: (r) => globalThis.__writes.push(['delete', r]), commit: async () => {} });`;

async function load(flag) {
  const d = mkdtempSync(join(tmpdir(), 'aisi-team-')); dirs.push(d);
  mkdirSync(join(d, 'sdk'));
  writeFileSync(join(d, 'sdk', 'firebase-auth.js'), SDK_AUTH);
  writeFileSync(join(d, 'sdk', 'firebase-firestore.js'), SDK_FS);
  writeFileSync(join(d, 'firebase-auth.js'), `export const SDK = ${JSON.stringify(pathToFileURL(join(d, 'sdk')).href)};
export const db = {};
export const auth = { get currentUser() { return globalThis.__user; } };`);
  const line = 'export const OWNER_FROM_STAFF = false;';
  assert.ok(SOURCE.includes(line), 'the flag line moved; update this test');
  writeFileSync(join(d, 'firebase-team.js'), flag ? SOURCE.replace(line, 'export const OWNER_FROM_STAFF = true;') : SOURCE);
  return import(pathToFileURL(join(d, 'firebase-team.js')).href);
}
const signIn = (uid, email, verified = true, claims) => { globalThis.__user = { uid, email, verified, claims, displayName: '', emailVerified: verified }; };
const ownerDoc = (email) => ({ role: 'owner', canShortlist: true, email, addedBy: 'script:set-owner', at: 'x' });

describe('firebase-team.js as committed: OWNER_FROM_STAFF is false', () => {
  test('the hardcoded owner email is the owner; a staff owner document alone is not', async () => {
    const T = await load(false);
    assert.equal(T.OWNER_FROM_STAFF, false);
    globalThis.__staff = {}; signIn('o', OLD_OWNER);
    assert.deepEqual(await T.myRole(), { role: 'admin', canShortlist: true, source: 'owner', verified: true });
    globalThis.__staff = { s: ownerDoc('boss@example.org') }; signIn('s', 'boss@example.org');
    assert.equal((await T.myRole()).role, null, 'today a role of owner means nothing in the browser');
    signIn('o', OLD_OWNER, false);
    assert.equal((await T.myRole()).role, null, 'unverified');
  });
  test('the second owner mail@aisafetyindia.org is the owner too; unverified, look-alikes and a non-owner are not', async () => {
    const T = await load(false);
    globalThis.__staff = {};
    signIn('o2', SECOND_OWNER);
    assert.deepEqual(await T.myRole(), { role: 'admin', canShortlist: true, source: 'owner', verified: true });
    signIn('o2', 'MAIL@AISAFETYINDIA.ORG');
    assert.equal((await T.myRole()).role, 'admin', 'capitals: lowered on purpose, as the rules do');
    signIn('o2', SECOND_OWNER, false);
    assert.equal((await T.myRole()).role, null, 'unverified');
    for (const e of ['mail@aisafetyindia.org.evil.com', 'mail+x@aisafetyindia.org', 'mail@aisafetyindia.co', 'victor@example.com']) {
      signIn('x', e); assert.equal((await T.myRole()).role, null, e);
    }
  });
  test('OWNERS in the browser is the same list as owners() in firestore.rules', () => {
    const rules = readFileSync(join(ROOT, '..', 'firebase', 'firestore.rules'), 'utf8');
    const r = rules.match(/function owners\(\)\s*\{\s*return (\[[^\]]*\]);/)[1];
    const b = SOURCE.match(/^const OWNERS = (\[[^\]]*\]);/m)[1];
    assert.deepEqual(JSON.parse(b.replace(/'/g, '"')), JSON.parse(r.replace(/'/g, '"')));
    assert.deepEqual(JSON.parse(b.replace(/'/g, '"')), [OLD_OWNER, SECOND_OWNER]);
  });
  test('admins and reviewers by staff document, as today', async () => {
    const T = await load(false);
    globalThis.__staff = { a: { role: 'admin', email: 'a@example.org' }, r: { role: 'reviewer', canShortlist: true, email: 'r@example.org' } };
    signIn('a', 'a@example.org'); assert.deepEqual(await T.myRole(), { role: 'admin', canShortlist: true, source: 'staff', verified: true });
    signIn('r', 'r@example.org'); assert.deepEqual(await T.myRole(), { role: 'reviewer', canShortlist: true, source: 'staff', verified: true });
  });
});

describe('firebase-team.js with OWNER_FROM_STAFF on (the switch)', () => {
  test('the owner is the staff owner document for the signed-in verified email; the old email alone is not', async () => {
    const T = await load(true);
    globalThis.__staff = { s: ownerDoc('boss@example.org') };
    signIn('s', 'Boss@Example.org');
    assert.deepEqual(await T.myRole(), { role: 'admin', canShortlist: true, source: 'owner', verified: true });
    signIn('s', 'other@example.org'); assert.equal((await T.myRole()).role, null, 'tied to its address');
    signIn('s', 'boss@example.org', false); assert.equal((await T.myRole()).role, null, 'unverified');
    signIn('o', OLD_OWNER); assert.equal((await T.myRole()).role, null, 'no hardcoded owner any more');
  });
  test('an owner document cannot be changed or removed from the browser, and counts as an admin', async () => {
    const T = await load(true);
    globalThis.__staff = { s: ownerDoc('boss@example.org'), a: { role: 'admin', email: 'a@example.org' }, b: { role: 'admin', email: 'b@example.org' } };
    globalThis.__writes = [];
    signIn('a', 'a@example.org');
    await assert.rejects(T.setRole('s', 'reviewer'), { code: 'team/owner' });
    await assert.rejects(T.removeMember('s'), { code: 'team/owner' });
    await assert.rejects(T.setCanShortlist('s', false), { code: 'team/owner' });
    assert.equal(globalThis.__writes.length, 0);
    // two admins plus the owner: demoting one admin is allowed (the owner counts), and it is written
    await T.setRole('b', 'reviewer');
    assert.equal(globalThis.__writes.filter(([k]) => k === 'update').length, 1);
  });
});
