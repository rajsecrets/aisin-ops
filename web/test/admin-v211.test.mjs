// 2.1.1 admin changes. npm test
//   - firebase-team.js (still the team module the new admin's data calls use): invite() keeps the name; claimInvite()
//     uses it when the account has no display name (stand-ins for the SDK)
//   - Select / Selected labels (the stored status stays 'shortlisted') and the two-people assign limit, checked on the
//     new admin's Applications screen since the old admin pages left the site in 2.11 (their browser checks of the old
//     inbox, its tabs and menus are kept with the old pages on branch archive/old-admin)
import { test, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as A from '../src/astro/admin-v2/applications.view.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CLIENT = readFileSync(join(ROOT, 'src', 'astro', 'admin-v2', 'applications.client.js'), 'utf8');

describe('2.1.1 labels on the new Applications screen: Select is a label only', () => {
  test('Selected and Select are the words; the stored value stays shortlisted', () => {
    assert.equal(A.ST.shortlisted, 'Selected'); assert.equal(A.VERB.shortlisted, 'Select');
    assert.deepEqual(A.ORDER.slice(0, 3), ['received', 'review', 'shortlisted']);
    const D = JSON.parse(readFileSync(join(ROOT, 'src', 'astro', 'admin', 'admin.mock.json'), 'utf8'));
    const apps = A.hydrateMock(D);
    const html = A.renderList({ apps, S: { seg: 'all', q: '', cohort: 'all', track: '', status: '', sort: 'new' }, me: { uid: 'kr', role: 'admin' }, cohorts: D.cohorts, now: new Date('2026-10-20T11:30:00+05:30'), admin: true });
    assert.doesNotMatch(html, /Shortlist/);
  });
  test('assign: at most two people on an application', () => {
    assert.match(CLIENT, /\.map\(\(i\) => i\.dataset\.uid\)\.slice\(0, 2\)/);
  });
});

describe('firebase-team.js: an invite keeps the name the admin typed', () => {
  const dirs = [];
  after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
  async function load() {
    const d = mkdtempSync(join(tmpdir(), 'aisi-team-')); dirs.push(d); mkdirSync(join(d, 'sdk'));
    writeFileSync(join(d, 'sdk', 'firebase-auth.js'), 'export const getIdTokenResult = async (u) => ({ claims: { email_verified: u.verified } });');
    writeFileSync(join(d, 'sdk', 'firebase-firestore.js'), `
export const doc = (db, c, id) => ({ c, id });
export const collection = (db, c) => ({ c });
export const getDoc = async (r) => { const d = (globalThis.__docs[r.c] || {})[r.id]; return { exists: () => !!d, data: () => d }; };
export const getDocs = async () => ({ docs: [] });
export const serverTimestamp = () => 'now';
export const writeBatch = () => ({ set: (r, d) => globalThis.__writes.push(['set', r, d]), update: (r, d) => globalThis.__writes.push(['update', r, d]), delete: (r) => globalThis.__writes.push(['delete', r]), commit: async () => {} });`);
    writeFileSync(join(d, 'firebase-auth.js'), `export const SDK = ${JSON.stringify(pathToFileURL(join(d, 'sdk')).href)};
export const db = {};
export const auth = { get currentUser() { return globalThis.__user; } };`);
    writeFileSync(join(d, 'firebase-team.js'), readFileSync(join(ROOT, '..', 'firebase', 'firebase-team.js'), 'utf8'));
    return import(pathToFileURL(join(d, 'firebase-team.js')).href);
  }
  test('invite(email, { name }) writes the trimmed name; no name, no field (as before)', async () => {
    const T = await load();
    globalThis.__user = { uid: 'boss', email: 'boss@example.org', verified: true, reload: async () => {} }; globalThis.__docs = {};
    globalThis.__writes = []; await T.invite('Meera@Example.org', { role: 'reviewer', name: '  Meera Iyer  ' });
    const w = globalThis.__writes.find(([, r]) => r.c === 'invites');
    assert.deepEqual([w[1].id, w[2].name, w[2].role, w[2].canShortlist], ['meera@example.org', 'Meera Iyer', 'reviewer', false]);
    globalThis.__writes = []; await T.invite('ravi@example.org', { role: 'admin', canShortlist: true });
    assert.ok(!('name' in globalThis.__writes.find(([, r]) => r.c === 'invites')[2]));
    globalThis.__writes = []; await T.invite('long@example.org', { name: 'x'.repeat(140) });
    assert.equal(globalThis.__writes.find(([, r]) => r.c === 'invites')[2].name.length, 100, 'the rules cap: 100 characters');
  });
  test('claimInvite(): the account name first, else the name on the invite', async () => {
    const T = await load();
    globalThis.__docs = { invites: { 'meera@example.org': { role: 'reviewer', canShortlist: false, name: 'Meera Iyer', invitedBy: 'boss', at: 'x' } }, staff: {} };
    globalThis.__user = { uid: 'm', email: 'meera@example.org', verified: true, displayName: '', reload: async () => {} };
    globalThis.__writes = []; assert.equal(await T.claimInvite(), 'reviewer');
    assert.equal(globalThis.__writes.find(([, r]) => r.c === 'staff')[2].name, 'Meera Iyer');
    globalThis.__user.displayName = 'Meera I.';
    globalThis.__writes = []; await T.claimInvite();
    assert.equal(globalThis.__writes.find(([, r]) => r.c === 'staff')[2].name, 'Meera I.');
  });
});
