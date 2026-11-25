// npm test   v2.10 Y7 and Y9 (red team B6 and B8), offline: the unsubscribe page against a small in-memory store, and the
// reminder run's rule for who may get a reminder (a profile, and no opt-out in either place). The full run against
// Firestore and Auth is in reminders.emulator.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleUnsubscribe } from '../src/unsubscribe.js';
import { unsubscribeLink, signUid, dayOf } from '../src/token.js';
import { optedOut, reminderPerson, PROFILE_FIELDS } from '../src/reminders.js';
import { decide } from '../src/plan.js';

const SECRET = 's'.repeat(48);
const NOW = new Date('2026-11-02T06:00:00Z');
const DAY = 864e5;

// Just what unsubscribe.js uses: doc().set() and doc().update() (NOT_FOUND, code 5, on a missing document).
function store(seed = {}) {
  const docs = new Map(Object.entries(seed));
  return {
    docs,
    doc: (path) => ({
      set: async (d) => { docs.set(path, { ...d }); },
      update: async (d) => {
        if (!docs.has(path)) { const e = new Error('not found'); e.code = 5; throw e; }
        docs.set(path, { ...docs.get(path), ...d });
      },
    }),
  };
}
function call(req, { db, now = NOW } = {}) {
  return new Promise((resolve, reject) => {
    const res = { code: 200, headers: {}, set(k, v) { if (typeof k === 'object') Object.assign(this.headers, k); else this.headers[k] = v; return this; },
      status(c) { this.code = c; return this; }, send(b) { resolve({ status: this.code, body: String(b) }); return this; } };
    Promise.resolve(handleUnsubscribe({ method: 'POST', query: {}, body: {}, ...req }, res, SECRET, { db, now })).catch(reject);
  });
}
const linkFor = (uid, at = NOW) => Object.fromEntries(new URL(unsubscribeLink('https://h.test/unsubscribe', uid, SECRET, at)).searchParams);

// ---------- B6: the opt-out outlives the profile ----------

test('B6: an unsubscribe writes optouts/{uid} and never creates a profile', async () => {
  const db = store();
  const r = await call({ body: linkFor('erin') }, { db });
  assert.equal(r.status, 200);
  assert.equal(db.docs.get('optouts/erin').optOut, true);
  assert.equal(db.docs.get('optouts/erin').via, 'link');
  assert.equal(db.docs.has('users/erin'), false, 'no profile made');
});

test('B6: with a profile, the profile switch is set too (the account page shows it)', async () => {
  const db = store({ 'users/ana': { name: 'Ana' } });
  await call({ body: linkFor('ana') }, { db });
  assert.equal(db.docs.get('users/ana').emailOptOut, true);
  assert.equal(db.docs.get('users/ana').name, 'Ana');
  assert.equal(db.docs.get('optouts/ana').optOut, true);
});

test('B6: a GET only asks and writes nothing (mail scanners)', async () => {
  const db = store();
  const r = await call({ method: 'GET', query: linkFor('erin') }, { db });
  assert.equal(r.status, 200);
  assert.equal(db.docs.size, 0);
});

test('B6: no profile, no reminder; an opt-out record holds after the profile is deleted and made again', () => {
  const u = { uid: 'erin', email: 'erin@example.com', emailVerified: true, disabled: false, isStaff: false, signedUpAt: new Date(NOW.getTime() - 30 * DAY) };
  const optout = { optOut: true, at: new Date(NOW.getTime() - 10 * DAY), via: 'link' };
  assert.equal(reminderPerson(u, undefined, null, 'c2'), null, 'signed up, never made a profile');
  assert.equal(reminderPerson(u, undefined, optout, 'c2'), null, 'erased');
  // made again later, the switch never touched: the link's opt-out still holds
  const remade = reminderPerson(u, { name: 'Erin' }, optout, 'c2');
  assert.equal(remade.emailOptOut, true);
  const settings = { window: { tz: 'Asia/Kolkata' }, minGapDays: 0, notApplied: { enabled: true, afterDays: 1, beforeCloseDays: 0 }, closingSoon: { enabled: false, daysBefore: [] }, remindStarted: true };
  const cohort = { id: 'c2', opensAt: new Date(NOW.getTime() - 20 * DAY), closesAt: new Date(NOW.getTime() + 20 * DAY) };
  assert.equal(decide(remade, { now: NOW, settings, cohort }).reason, 'opted-out');
});

test('B6: whichever was set last wins between the account switch and the link', () => {
  const t = (d) => new Date(NOW.getTime() - d * DAY);
  const link = { optOut: true, at: t(5) };
  assert.equal(optedOut({}, link), true);
  assert.equal(optedOut({ emailOptOut: false, emailOptOutAt: t(2) }, link), false, 'turned back on in Account, Settings after the link');
  assert.equal(optedOut({ emailOptOut: false, emailOptOutAt: t(9) }, link), true, 'the link came after the switch');
  assert.equal(optedOut({ emailOptOut: false }, link), true, 'a switch with no time loses');
  assert.equal(optedOut({ emailOptOut: true, emailOptOutAt: t(1) }, { optOut: false, at: t(3) }), true);
  assert.equal(optedOut({}, null), false);
  // the reminder run must read the switch's time, or the account page could never win over a link
  assert.ok(PROFILE_FIELDS.includes('emailOptOutAt') && PROFILE_FIELDS.includes('emailOptOut'));
});

// ---------- B8: a link can always stop; only a fresh one can start again ----------

test('B8: a fresh link (under 180 days) can turn reminders back on, without making a profile', async () => {
  const db = store({ 'users/ana': { name: 'Ana', emailOptOut: true } });
  const stop = await call({ body: linkFor('ana') }, { db });
  assert.match(stop.body, /name="action" value="resume"/, 'the way back is offered');
  const r = await call({ body: { ...linkFor('ana'), action: 'resume' } }, { db, now: new Date(NOW.getTime() + 179 * DAY) });
  assert.equal(r.status, 200);
  assert.match(r.body, /Reminders are back on/);
  assert.equal(db.docs.get('optouts/ana').optOut, false);
  assert.equal(db.docs.get('optouts/ana').via, 'link-resume');
  assert.equal(db.docs.get('users/ana').emailOptOut, false);

  const none = store();
  await call({ body: { ...linkFor('erin'), action: 'resume' } }, { db: none });
  assert.equal(none.docs.has('users/erin'), false, 'resume never makes a profile either');
});

test('B8: a link older than 180 days still stops, but cannot turn reminders back on', async () => {
  const db = store({ 'users/ana': { name: 'Ana', emailOptOut: true }, 'optouts/ana': { optOut: true, via: 'link' } });
  const old = linkFor('ana', new Date(NOW.getTime() - 181 * DAY));
  const r = await call({ body: { ...old, action: 'resume' } }, { db });
  assert.equal(r.status, 403);
  assert.match(r.body, /too old/);
  assert.match(r.body, /account\/settings/);
  assert.equal(db.docs.get('users/ana').emailOptOut, true, 'unchanged');
  assert.equal(db.docs.get('optouts/ana').optOut, true, 'unchanged');

  const stop = await call({ body: old }, { db: store() });
  assert.equal(stop.status, 200, 'an old link still stops');
  assert.doesNotMatch(stop.body, /value="resume"/, 'and offers sign-in, not a resume button');
  assert.match(stop.body, /account\/settings/);
});

test('B8: a v1 link (sent before v2.10, no d) stops but never resumes', async () => {
  const v1 = { u: 'ana', t: signUid('ana', SECRET) };
  const db = store({ 'users/ana': { emailOptOut: true } });
  assert.equal((await call({ body: { ...v1, action: 'resume' } }, { db })).status, 403);
  assert.equal(db.docs.get('users/ana').emailOptOut, true);
  assert.equal((await call({ body: v1 }, { db })).status, 200);
  assert.equal(db.docs.get('optouts/ana').optOut, true);
});

test('B8: a changed day, a day as a list, or another uid: refused, nothing written', async () => {
  const good = linkFor('ana');
  const db = store();
  for (const body of [
    { ...good, d: String(dayOf(NOW) + 1) },
    { ...good, d: [good.d] },
    { ...good, u: 'bob' },
    { ...good, t: good.t.slice(0, -1) + (good.t.at(-1) === 'A' ? 'B' : 'A') },
  ]) assert.equal((await call({ body: { ...body, action: 'resume' } }, { db })).status, 400, JSON.stringify(body).slice(0, 60));
  assert.equal(db.docs.size, 0);
});
