// firebase/scripts/set-owner.mjs (Phase 7, item 1) on the emulator: dry run by default, the project always named, a
// verified account only, the exact staff document, idempotent, the last owner kept. Needs the Firestore AND Auth
// emulators (npm run test:rules starts both). The refusals that must happen before any connection run without them.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeyPairSync } from 'node:crypto';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, collection, getDocs } from 'firebase/firestore';

const here = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(here, '..', 'scripts', 'set-owner.mjs');
const FS = process.env.FIRESTORE_EMULATOR_HOST, AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-aisin';
const CLEAN = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(FIRESTORE_EMULATOR_HOST|FIREBASE_AUTH_EMULATOR_HOST|GCLOUD_PROJECT|GOOGLE_CLOUD_PROJECT|AISI_SERVICE_ACCOUNT|GOOGLE_APPLICATION_CREDENTIALS|FIREBASE_CONFIG)$/.test(k)));

function run(args, env = {}) {
  try {
    return { code: 0, out: execFileSync(process.execPath, [SCRIPT, ...args], { cwd: join(here, '..', 'scripts'), encoding: 'utf8', stdio: 'pipe', env: { ...CLEAN, ...env } }) };
  } catch (e) { return { code: e.status, out: String(e.stdout) + String(e.stderr) }; }
}
const emu = { FIRESTORE_EMULATOR_HOST: FS, FIREBASE_AUTH_EMULATOR_HOST: AUTH };

describe('set-owner.mjs refuses before connecting anywhere', () => {
  let tmp;
  before(() => { tmp = mkdtempSync(join(tmpdir(), 'aisi-owner-')); });
  after(() => { if (tmp) rmSync(tmp, { recursive: true, force: true }); });
  const key = (project) => {
    const p = join(tmp, `${project}.json`);
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    writeFileSync(p, JSON.stringify({ type: 'service_account', project_id: project, client_email: `t@${project}.iam.gserviceaccount.com`, private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }));
    return p;
  };
  test('no --project, or a malformed one', () => {
    for (const args of [['list'], ['add', 'a@example.com'], ['add', 'a@example.com', '--project'], ['list', '--project', 'Bad Project']]) {
      const r = run(args); assert.equal(r.code, 1, args.join(' ')); assert.match(r.out, /name the project with --project/);
    }
  });
  test('only one emulator variable, or the emulator with a real project', () => {
    let r = run(['list', '--project', 'demo-x1'], { FIRESTORE_EMULATOR_HOST: '127.0.0.1:1' });
    assert.equal(r.code, 1); assert.match(r.out, /both FIRESTORE_EMULATOR_HOST and FIREBASE_AUTH_EMULATOR_HOST/);
    r = run(['list', '--project', 'aisafetyindia-nov2026'], { FIRESTORE_EMULATOR_HOST: '127.0.0.1:1', FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:1' });
    assert.equal(r.code, 1); assert.match(r.out, /not a demo- project/);
  });
  test('a demo project without the emulator; a key or GCLOUD_PROJECT for another project', () => {
    let r = run(['list', '--project', 'demo-aisin']);
    assert.equal(r.code, 1); assert.match(r.out, /only exists on the emulator/);
    r = run(['list', '--project', 'aisafetyindia-nov2026'], { AISI_SERVICE_ACCOUNT: key('aisafetyindia-restore-test') });
    assert.equal(r.code, 1); assert.match(r.out, /the key is for aisafetyindia-restore-test, not aisafetyindia-nov2026/);
    r = run(['list', '--project', 'aisafetyindia-nov2026'], { GCLOUD_PROJECT: 'other-project-1' });
    assert.equal(r.code, 1); assert.match(r.out, /GCLOUD_PROJECT is other-project-1/);
  });
  test('writing to a real project needs --apply --yes', () => {
    const r = run(['add', 'owner@example.org', '--project', 'aisafetyindia-nov2026', '--apply'], { AISI_SERVICE_ACCOUNT: key('aisafetyindia-nov2026') });
    assert.equal(r.code, 1); assert.match(r.out, /needs --apply --yes/);
  });
});

describe('set-owner.mjs on the emulator', { skip: !(FS && AUTH) && 'needs the Firestore and Auth emulators' }, () => {
  let env;
  const users = {};
  const makeUser = async (email, verified, name) => {
    const res = await fetch(`http://${AUTH}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
      body: JSON.stringify({ email, password: 'not-a-real-password-9', emailVerified: verified, ...(name ? { displayName: name } : {}) }),
    });
    const j = await res.json();
    assert.ok(res.ok, JSON.stringify(j));
    users[email] = j.localId;
  };
  const read = async (fn) => { let out; await env.withSecurityRulesDisabled(async (ctx) => { out = await fn(ctx.firestore()); }); return out; };
  const staff = (uid) => read(async (db) => (await getDoc(doc(db, 'staff', uid))).data());
  const audits = () => read(async (db) => (await getDocs(collection(db, 'auditLog'))).docs.map((d) => d.data()));

  before(async () => {
    const [host, port] = FS.split(':');
    env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { host, port: Number(port) } });
    await env.clearFirestore();
    await fetch(`http://${AUTH}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
    await makeUser('owner@example.org', true, 'Aditya Raj');
    await makeUser('second@example.org', true);
    await makeUser('unverified@example.org', false);
  });
  after(async () => { await env?.cleanup(); });

  test('add without --apply is a dry run: it shows the document and writes nothing', async () => {
    const r = run(['add', 'Owner@Example.org', '--project', PROJECT], emu);
    assert.equal(r.code, 0, JSON.stringify(r));
    assert.match(r.out, /Would write staff\//); assert.match(r.out, /"role": "owner"/); assert.match(r.out, /Dry run: nothing was written/);
    assert.equal(await staff(users['owner@example.org']), undefined);
    assert.equal((await audits()).length, 0);
  });
  test('an unknown or unverified account is refused', async () => {
    let r = run(['add', 'nobody@example.org', '--project', PROJECT, '--apply'], emu);
    assert.equal(r.code, 1); assert.match(r.out, /no account for nobody@example\.org/);
    r = run(['add', 'unverified@example.org', '--project', PROJECT, '--apply'], emu);
    assert.equal(r.code, 1); assert.match(r.out, /has not verified/);
    assert.equal(await staff(users['unverified@example.org']), undefined);
  });
  test('--apply writes exactly the owner document and one audit entry; a second run changes nothing', async () => {
    const r = run(['add', 'owner@example.org', '--project', PROJECT, '--apply'], emu);
    assert.equal(r.code, 0, r.out);
    const d = await staff(users['owner@example.org']);
    assert.deepEqual(Object.keys(d).sort(), ['addedBy', 'at', 'canShortlist', 'email', 'name', 'role']);
    assert.equal(d.role, 'owner'); assert.equal(d.canShortlist, true); assert.equal(d.email, 'owner@example.org');
    assert.equal(d.name, 'Aditya Raj'); assert.equal(d.addedBy, 'script:set-owner'); assert.ok(typeof d.at.toDate === 'function');
    let a = await audits();
    assert.equal(a.length, 1); assert.equal(a[0].actor, 'script:set-owner'); assert.equal(a[0].action, 'team'); assert.match(a[0].note, /^owner owner@example\.org/);
    const again = run(['add', 'owner@example.org', '--project', PROJECT, '--apply'], emu);
    assert.equal(again.code, 0); assert.match(again.out, /already an owner/);
    a = await audits();
    assert.equal(a.length, 1, 'idempotent: no second entry');
  });
  test('list shows the owners', () => {
    const r = run(['list', '--project', PROJECT], emu);
    assert.equal(r.code, 0); assert.match(r.out, /owner@example\.org/); assert.match(r.out, /1 owner\(s\)/);
  });
  test('the last owner is kept unless --force; with a second owner, remove works', async () => {
    let r = run(['remove', 'owner@example.org', '--project', PROJECT, '--apply'], emu);
    assert.equal(r.code, 1); assert.match(r.out, /last owner/);
    assert.ok(await staff(users['owner@example.org']));
    assert.equal(run(['add', 'second@example.org', '--project', PROJECT, '--apply'], emu).code, 0);
    r = run(['remove', 'second@example.org', '--project', PROJECT], emu);
    assert.equal(r.code, 0); assert.match(r.out, /Dry run/);
    assert.ok(await staff(users['second@example.org']), 'a dry run removes nothing');
    r = run(['remove', 'second@example.org', '--project', PROJECT, '--apply'], emu);
    assert.equal(r.code, 0, r.out);
    assert.equal(await staff(users['second@example.org']), undefined);
    assert.match(run(['list', '--project', PROJECT], emu).out, /1 owner\(s\)/);
  });
});
