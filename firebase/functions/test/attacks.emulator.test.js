// Red team: attacks on the callable functions, the unsubscribe page and ingestHits, against the Firestore and Auth
// emulators. Every test is an attack that must be REFUSED, with nothing read or written. Report:
// docs/security/RED_TEAM_REPORT.md (ids C01..., U01..., I01...). Emulator only, never the real project. From firebase/:
//   npx firebase-tools emulators:exec --only firestore,auth --project demo-aisin "npm --prefix functions test"
// Skipped when the emulators are not running, so plain `npm test` stays offline.
import { test, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { signUid } from '../src/token.js';   // pure: needed while the tests are listed

const FS = process.env.FIRESTORE_EMULATOR_HOST;
const AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-aisin';
const SECRET = 's'.repeat(48);
const KEY = 'k'.repeat(43);
const OWNER = 'adityaraj.ceo@gmail.com';

// The attackers, as the callable request's auth would carry them (uid + ID token claims).
const tok = (uid, email, verified, extra = {}) => ({ uid, token: { email, email_verified: verified, firebase: { sign_in_provider: 'google.com' }, auth_time: Math.floor(Date.now() / 1000), ...extra } });
const WHO = {
  'no auth': null,
  'unverified email': tok('mallory', 'mallory@example.com', false),
  'verified email': tok('victor', 'victor@example.com', true),
  applicant: tok('alice', 'alice@example.com', true),
  'reviewer (staff document)': tok('rev', 'rev@example.com', true),
  'reviewer (claim)': tok('revc', 'revc@example.com', true, { reviewer: true }),
  'owner email, unverified (password sign-up)': tok('fakeown', OWNER, false),
  'owner look-alike, verified': tok('look', 'adityarajceo@gmail.com', true),
  'owner email with +tag, verified': tok('look2', 'adityaraj.ceo+x@gmail.com', true),
  'admin claim, unverified': tok('admu', 'admu@example.com', false, { admin: true }),
  'admin claim as the string "true"': tok('adms', 'adms@example.com', true, { admin: 'true' }),
  'users.role admin (legacy field, ignored)': tok('legacy', 'legacy@example.com', true),
};
const ADMIN_STAFF = tok('boss', 'boss@example.com', true);
const ADMIN_CLAIM = tok('bossc', 'bossc@example.com', true, { admin: true });

describe('red team: callables, unsubscribe and ingestHits (emulator)', { skip: !(FS && AUTH) && 'Firestore and Auth emulators not running' }, () => {
  let db, fns, auth, handleUnsubscribe, A, FieldValue, Timestamp;

  before(async () => {
    if (!PROJECT.startsWith('demo-')) throw new Error('Function tests run against a demo- project only.');
    process.env.GCLOUD_PROJECT = PROJECT;
    process.env.FIREBASE_CONFIG ||= JSON.stringify({ projectId: PROJECT });
    process.env.UNSUBSCRIBE_SECRET = SECRET;
    process.env.MAIL_KEY = KEY;
    Object.assign(process.env, { SITE_URL: 'https://aisafetyindia.org', MAIL_COLLECTION: 'mail', REMINDER_TEMPLATE: 'reminder',
      UNSUBSCRIBE_URL: 'https://asia-south1-aisafetyindia-nov2026.cloudfunctions.net/unsubscribe', REMINDER_DAILY_CAP: '200' });
    fns = await import('../index.js');
    ({ handleUnsubscribe } = await import('../src/unsubscribe.js'));
    A = await import('../src/analytics.js');
    const F = await import('firebase-admin/firestore');
    ({ FieldValue, Timestamp } = F);
    db = F.getFirestore();
    auth = (await import('firebase-admin/auth')).getAuth();
  });

  beforeEach(async () => {
    A.resetRate();
    const a = await fetch(`http://${FS}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
    const b = await fetch(`http://${AUTH}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
    assert.ok(a.ok && b.ok, 'clear emulators');
    await db.doc('staff/rev').set({ role: 'reviewer', canShortlist: true, email: 'rev@example.com', addedBy: 'own', at: Timestamp.now() });
    await db.doc('staff/boss').set({ role: 'admin', canShortlist: true, email: 'boss@example.com', addedBy: 'own', at: Timestamp.now() });
    await db.doc('users/legacy').set({ name: 'Legacy', role: 'admin' });
    await db.doc('settings/reminders').set({ testMode: false, notApplied: { enabled: true, afterDays: 0, beforeCloseDays: 3 },
      closingSoon: { enabled: true, daysBefore: [7, 1] }, window: { startHour: 0, endHour: 24, tz: 'Asia/Kolkata' }, minGapDays: 3 });
    await db.doc('cohorts/cohort-2').set({ status: 'open', name: 'Cohort 2', opensAt: Timestamp.fromMillis(Date.now() - 864e5), closesAt: Timestamp.fromMillis(Date.now() + 20 * 864e5) });
    await db.doc('private/mail').set({ user: 'team@example.org', host: 'smtp.hostinger.com', port: 465, secure: true, password: { v: 1, alg: 'aes-256-gcm', iv: 'x', tag: 'y', ct: 'z' } });
    // real accounts behind the tokens, so a function that looks the caller up finds them
    for (const [, w] of Object.entries(WHO)) if (w) await auth.createUser({ uid: w.uid, email: w.token.email.trim(), emailVerified: w.token.email_verified === true }).catch(() => {});
    await auth.createUser({ uid: 'target', email: 'target@example.org', emailVerified: true });
    for (const w of [ADMIN_STAFF, ADMIN_CLAIM]) await auth.createUser({ uid: w.uid, email: w.token.email, emailVerified: true });
  });

  const count = async (c) => (await db.collection(c).get()).size;
  const sideEffects = async () => ({ mail: await count('mail'), reminderLog: await count('reminderLog'), reminderRuns: await count('reminderRuns'),
    host: (await db.doc('private/mail').get()).get('host'), status: (await db.doc('settings/mailStatus').get()).exists });
  const CLEAN = { mail: 0, reminderLog: 0, reminderRuns: 0, host: 'smtp.hostinger.com', status: false };
  const refused = (e) => ['unauthenticated', 'permission-denied'].includes(e.code);
  const call = (name, who, data) => fns[name].run({ auth: who || undefined, data, rawRequest: {} });

  // ---------- callables ----------
  const ADMIN_ONLY = { sendTestReminder: { kind: 'closingSoon' }, runRemindersNow: {} };
  const OWNER_ONLY = { saveMailSettings: { user: 'team@example.org', host: 'smtp.attacker.example', port: 587 }, sendTestMail: {} };

  for (const [name, data] of Object.entries(ADMIN_ONLY)) {
    for (const [label, who] of Object.entries(WHO)) {
      test(`C01 ${name} as ${label}: refused, nothing queued`, async () => {
        await assert.rejects(call(name, who, data), refused);
        assert.deepEqual(await sideEffects(), CLEAN);
      });
    }
  }
  for (const [name, data] of Object.entries(OWNER_ONLY)) {
    for (const [label, who] of Object.entries({ ...WHO, 'admin (staff document)': ADMIN_STAFF, 'admin (claim)': ADMIN_CLAIM })) {
      test(`C02 ${name} as ${label}: refused, the stored mailbox untouched`, async () => {
        await assert.rejects(call(name, who, data), refused);
        assert.deepEqual(await sideEffects(), CLEAN);
      });
    }
  }
  test('C03 a refused mail-settings attempt by an admin is in the audit log (detection)', async () => {
    await assert.rejects(call('saveMailSettings', ADMIN_STAFF, OWNER_ONLY.saveMailSettings), refused);
    const log = (await db.collection('auditLog').get()).docs.map((d) => d.data());
    assert.equal(log.length, 1);
    assert.equal(log[0].actor, 'boss');
    assert.equal(log[0].action, 'settings');
    assert.match(log[0].note, /refused.*smtp\.attacker\.example:587/);
    assert.ok(!JSON.stringify(log).includes('password'));
  });
  test('C04 sendTestReminder: an admin cannot aim it at someone else\'s address', async () => {
    const r = await call('sendTestReminder', ADMIN_CLAIM, { kind: 'closingSoon', to: 'target@example.org', uid: 'target', email: 'target@example.org' });
    const mail = (await db.collection('mail').get()).docs.map((d) => d.data());
    assert.equal(mail.length, 1);
    assert.equal(mail[0].to, 'bossc@example.com', 'only ever the caller\'s own verified address');
    assert.equal(r.to, 'bossc@example.com');
    const log = (await db.collection('auditLog').get()).docs.map((d) => d.data());
    assert.ok(log.some((e) => e.actor === 'bossc' && /test reminder queued/.test(e.note)), 'logged');
  });
  test('C05 runRemindersNow by an admin is logged with who ran it', async () => {
    await call('runRemindersNow', ADMIN_STAFF, {});
    const log = (await db.collection('auditLog').get()).docs.map((d) => d.data());
    assert.ok(log.some((e) => e.actor === 'boss' && /reminders run by hand/.test(e.note)));
  });

  // ---------- unsubscribe ----------
  function page(req) {
    return new Promise((resolve, reject) => {
      const res = { code: 200, headers: {}, set(k, v) { if (typeof k === 'object') Object.assign(this.headers, k); else this.headers[k] = v; return this; },
        status(c) { this.code = c; return this; }, send(b) { resolve({ status: this.code, body: String(b), headers: this.headers }); return this; } };
      Promise.resolve(handleUnsubscribe({ method: 'POST', query: {}, body: {}, ...req }, res, SECRET)).catch(reject);
    });
  }
  const good = signUid('target', SECRET);
  const flip = (t) => t.slice(0, -1) + (t.at(-1) === 'A' ? 'B' : 'A');
  const BAD = {
    'a tampered token (last character changed)': { u: 'target', t: flip(good) },
    'a token for another uid': { u: 'target', t: signUid('someone-else', SECRET) },
    'a token signed with an old, rotated secret (expired)': { u: 'target', t: signUid('target', 'o'.repeat(48)) },
    'a token one character short': { u: 'target', t: good.slice(0, -1) },
    'a token with padding': { u: 'target', t: good + '=' },
    'no token': { u: 'target' },
    'a path in the uid': { u: '../private/mail', t: signUid('../private/mail', SECRET) },
    'a uid with a slash': { u: 'users/target', t: signUid('users/target', SECRET) },
    'a token as a list': { u: 'target', t: [good] },
    'the token in upper case': { u: 'target', t: good.toUpperCase() },
  };
  for (const [what, body] of Object.entries(BAD)) {
    test(`U01 unsubscribe POST with ${what}: refused, nothing written`, async () => {
      const r = await page({ body });
      assert.equal(r.status, 400);
      assert.equal((await db.doc('users/target').get()).exists, false);
      assert.equal((await db.doc('private/mail').get()).get('host'), 'smtp.hostinger.com');
    });
  }
  test('U02 unsubscribe with PUT or DELETE: 405', async () => {
    for (const method of ['PUT', 'DELETE', 'PATCH']) assert.equal((await page({ method, body: { u: 'target', t: good } })).status, 405);
    assert.equal((await db.doc('users/target').get()).exists, false);
  });
  test('U03 unsubscribe GET with a valid link only asks; it changes nothing (mail scanners)', async () => {
    const r = await page({ method: 'GET', query: { u: 'target', t: good } });
    assert.equal(r.status, 200);
    assert.equal((await db.doc('users/target').get()).exists, false);
  });
  test('U04 markup in the uid is never echoed, the page cannot be framed', async () => {
    const r = await page({ method: 'GET', query: { u: '<script>alert(1)</script>', t: good } });
    assert.equal(r.status, 400);
    assert.ok(!r.body.includes('<script>alert'));
    assert.equal(r.headers['X-Frame-Options'], 'DENY');
    assert.match(r.headers['Content-Security-Policy'], /frame-ancestors 'none'/);
  });
  test('U05 a valid POST writes only the opt-out record for that one uid (control)', async () => {
    const r = await page({ body: { u: 'target', t: good, role: 'admin', emailOptOut: false } });
    assert.equal(r.status, 200);
    // v2.10 (Y7, red team B6): the opt-out lives in optouts/{uid}, which the person cannot delete; a link never
    // creates a profile, and extra body fields (role, emailOptOut) are ignored
    assert.equal((await db.doc('users/target').get()).exists, false);
    const o = (await db.doc('optouts/target').get()).data();
    assert.ok(o, 'optouts/target written');
    assert.equal(o.optOut, true);
    assert.ok(Object.keys(o).every((k) => ['optOut', 'at', 'via'].includes(k)), Object.keys(o).join(','));
  });

  // ---------- ingestHits ----------
  const NOW = new Date('2026-10-20T06:00:00Z');
  function ingest({ method = 'POST', body, type = 'application/json', ip = '203.0.113.9', raw, maxDay } = {}) {
    const headers = { 'content-type': type };
    const req = { method, body, ip, rawBody: raw || Buffer.from(JSON.stringify(body ?? null)), get: (h) => headers[h.toLowerCase()] };
    return new Promise((resolve, reject) => {
      const res = { code: 200, headers: {}, set(k, v) { this.headers[k] = v; return this; }, status(c) { this.code = c; return this; },
        json(j) { resolve({ status: this.code, body: j }); return this; } };
      Promise.resolve(A.handleIngest(req, res, { db, FieldValue, now: NOW, ...(maxDay ? { maxDay } : {}) })).catch(reject);
    });
  }
  const day = async () => (await db.doc('analyticsDaily/2026-10-20').get()).data();
  const hit = (o = {}) => ({ path: '/apply', ref: 'linkedin.com', count: 1, ...o });
  const CAPS = {
    [`more than MAX_HITS (${1000}) entries`]: [{ body: { hits: Array.from({ length: 1001 }, () => hit()) } }, 413],
    'more than MAX_TOTAL counted hits': [{ body: { hits: Array.from({ length: 5 }, () => hit({ count: 5000 })) } }, 413],
    'a body over 64 KB': [{ body: { hits: [hit()] }, raw: Buffer.alloc(64 * 1024 + 1) }, 413],
    'GET': [{ method: 'GET' }, 405],
    'form encoding instead of JSON': [{ type: 'application/x-www-form-urlencoded', body: { hits: [hit()] } }, 415],
    'a batch dated three days ago': [{ body: { ts: NOW.getTime() - 3 * 864e5, hits: [hit()] } }, 400],
    'a batch dated tomorrow plus a day': [{ body: { ts: NOW.getTime() + 49 * 3600e3, hits: [hit()] } }, 400],
    'test as a string': [{ body: { test: 'yes', hits: [hit()] } }, 400],
    'hits as a map': [{ body: { hits: { a: hit() } } }, 400],
  };
  for (const [what, [req, status]] of Object.entries(CAPS)) {
    test(`I01 ingestHits with ${what}: ${status}, nothing counted`, async () => {
      assert.equal((await ingest(req)).status, status);
      assert.equal(await day(), undefined);
    });
  }
  test('I02 one caller sending batch 121 in an hour: 429', async () => {
    let last;
    for (let i = 0; i <= A.MAX_BATCHES_PER_HOUR; i++) last = await ingest({ body: { hits: [] }, ip: '198.51.100.7' });
    assert.equal(last.status, 429);
  });
  test('I03 past the daily ceiling: 429 and the day is not changed', async () => {
    assert.equal((await ingest({ body: { hits: [hit({ count: 9 })] }, maxDay: 10 })).status, 200);
    assert.equal((await ingest({ body: { hits: [hit({ count: 2 })] }, maxDay: 10 })).status, 429);
    assert.equal((await day()).views, 9);
  });
  test('I04 counts that are not whole numbers from 1 to 5000 are dropped', async () => {
    const r = await ingest({ body: { hits: [hit({ count: 0 }), hit({ count: -5 }), hit({ count: 1.5 }), hit({ count: '9' }), hit({ count: 5001 }), hit({ count: 1e9 })] } });
    assert.equal(r.status, 200);
    assert.equal(r.body.counted, 0);
    assert.equal(await day(), undefined);
  });
  test('I05 markup, paths and prototype keys never become keys in the day document', async () => {
    await ingest({ body: { hits: [hit({ path: '/<script>' }), hit({ path: '/../../etc/passwd' }), hit({ path: '/__proto__' }), hit({ ref: '<b>evil</b>.com' }),
      hit({ ref: 'javascript:alert(1)' }), hit({ path: '/events', luma: '<img src=x onerror=alert(1)>' }), hit({ utmSource: '<script>' }), hit({ path: '/constructor' })] } });
    const d = await day();
    const keys = Object.values(d).filter((v) => v && typeof v === 'object' && !(v instanceof Timestamp)).flatMap((m) => Object.keys(m));
    assert.ok(keys.every((k) => !/[<>]/.test(k) && !k.includes('..')), keys.join(' | '));
    assert.equal(d.byLuma, undefined);
  });
});
