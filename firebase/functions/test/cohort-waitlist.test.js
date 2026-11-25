// T15: the ranked waitlist and automatic offers in week 1 (src/cohort/waitlist.js), offline, on fakes.
//   node --test firebase/functions/test/cohort-waitlist.test.js
// The module imports ../../shared/ (the copy tools/bundle-shared.mjs writes into firebase/functions/shared/). So this
// test runs before that copy exists and always tests the source of truth, imports of firebase/functions/shared/ are
// sent to the repo's shared/ folder.

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const BUNDLE = pathToFileURL(`${ROOT}firebase/functions/shared/`).href;
const SOURCE = pathToFileURL(`${ROOT}shared/`).href;
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL && (specifier.startsWith('.') || specifier.startsWith('/'))) {
      const url = new URL(specifier, context.parentURL).href;
      if (url.startsWith(BUNDLE)) return next(SOURCE + url.slice(BUNDLE.length), context);
    }
    return next(specifier, context);
  },
});

const W = await import('../src/cohort/waitlist.js');
const { strictEvents } = await import('./cohort-strict-events.js');
// every event goes through events.js buildEvent and is called with { db } (G19, H7)
const strict = await strictEvents();
const { createWaitlist, seatPlan, pickNext, reorderPlan, sanityCheck, normMode, resolveAnchor, offerCard, offerAccess, buildView, OTHER_PERSON, key } = W;

// ---------- a small Firestore with transactions and equality queries ----------
const clone = (v) => structuredClone(v);
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);
const merge = (a, b) => {
  const out = isObj(a) ? clone(a) : {};
  for (const [k, v] of Object.entries(b)) out[k] = isObj(v) && isObj(out[k]) ? merge(out[k], v) : clone(v);
  return out;
};
function fakeDb(seed = {}) {
  const store = new Map(Object.entries(seed).map(([k, v]) => [k, clone(v)]));
  const snap = (path) => ({ exists: store.has(path), id: path.split('/').pop(), data: () => clone(store.get(path)) });
  const doc = (path) => ({ path, id: path.split('/').pop(), kind: 'doc', get: async () => snap(path) });
  const query = (coll, filters = []) => ({
    kind: 'query',
    where: (f, op, v) => query(coll, [...filters, [f, v]]),
    get: async () => run(coll, filters),
  });
  const run = (coll, filters) => {
    const depth = coll.split('/').length + 1;
    const docs = [...store.keys()]
      .filter((k) => k.startsWith(`${coll}/`) && k.split('/').length === depth)
      .filter((k) => filters.every(([f, v]) => store.get(k)[f] === v))
      .sort()
      .map(snap);
    return { docs, size: docs.length, empty: !docs.length };
  };
  const db = {
    store,
    doc,
    collection: (c) => ({ doc: (id) => doc(`${c}/${id}`), ...query(c) }),
    async runTransaction(fn) {
      const writes = [];
      const tx = {
        get: async (r) => {
          if (writes.length) throw new Error('read after write in a transaction');
          return r.kind === 'doc' ? snap(r.path) : r.get();
        },
        set: (r, d, o) => writes.push(['set', r.path, d, o]),
        update: (r, d) => writes.push(['update', r.path, d]),
        create: (r, d) => writes.push(['create', r.path, d]),
      };
      const out = await fn(tx);
      for (const [op, p, d, o] of writes) {
        if (op === 'create' && store.has(p)) throw new Error(`exists: ${p}`);
        if (op === 'update' && !store.has(p)) throw new Error(`missing: ${p}`);
        store.set(p, op === 'update' || o?.merge ? merge(store.get(p), d) : clone(d));
      }
      return out;
    },
    get: (p) => (store.has(p) ? clone(store.get(p)) : undefined),
  };
  return db;
}

// ---------- the scene: one cohort, two tracks, made-up people ----------
const HOUR = 3600e3;
const ZONE = 'Asia/Kolkata';
const T0 = Date.parse('2030-01-10T03:30:00Z'); // 09:00 IST, the first offer time below
const FIRST = new Date(T0).toISOString();
const LAST = new Date(T0 + 10 * 24 * HOUR).toISOString();
const C = 'c-test';
const cohortDoc = (over = {}) => ({
  name: 'Test cohort',
  homeZone: ZONE,
  tracks: [
    { id: 'tech', name: 'Technical AI Safety' },
    { id: 'gov', name: 'AI Governance' },
  ],
  settings: { windows: { 'waitlist.firstOfferAt': FIRST, 'waitlist.lastOfferAt': LAST }, automations: {} },
  ...over,
});
const entry = (id, rank, state = 'Waiting', more = {}) => [`waitlists/${C}_tech/entries/${id}`, { applicationId: id, personId: `u-${id}`, cohortId: C, trackId: 'tech', rank, state, offeredCount: 0, lastOfferId: null, ...more }];
const decision = (id, state, more = {}) => [`offers/${id}`, { personId: `p-${id}`, cohortId: C, trackId: 'tech', kind: 'decision', state, sentAt: new Date(T0 - 5 * 24 * HOUR), expiresAt: new Date(T0 - 10 * HOUR), ...more }];
const member = (uid, status = 'Confirmed') => [`members/${C}_${uid}`, { cohortId: C, uid, role: 'participant', trackId: 'tech', status }];

function scene({ seed = {}, cohort = cohortDoc(), now = T0, staff = {} } = {}) {
  const db = fakeDb({ [`cohorts/${C}`]: cohort, ...seed, ...Object.fromEntries(Object.entries(staff).map(([u, s]) => [`staff/${u}`, s])) });
  const clock = { t: now };
  const events = [];
  const jobs = [];
  const cancelled = [];
  const mails = [];
  const people = {
    'u-a': { name: 'Asha', email: 'asha@example.com', tz: 'Europe/London' },
    'u-b': { name: 'Bilal', email: 'bilal@example.com', tz: 'Asia/Karachi' },
    'u-c': { name: 'Chitra', email: 'chitra@example.com' },
  };
  const svc = createWaitlist({
    db,
    now: () => clock.t,
    writeEvent: (tx, e, o) => {
      assert.ok(tx && typeof tx.set === 'function', 'writeEvent gets the transaction');
      strict.writeEvent(tx, e, o);
      events.push(e);
    },
    jobs: { schedule: async (j) => jobs.push(j), cancel: async (k) => cancelled.push(k) },
    notify: async (m) => mails.push(m),
    people: { get: async (u) => people[u] || null },
    links: { offer: (id) => `https://test.example/account/confirm?offer=${id}`, nextCohort: () => 'https://test.example/courses' },
  });
  return { db, svc, clock, events, jobs, cancelled, mails };
}
const ADMIN = { uid: 'admin1', token: { admin: true, email_verified: true } };
// an operator signed in with a second factor (LOGIC 4.2 twoStep)
const OP1 = { uid: 'op1', token: { email_verified: true, firebase: { sign_in_second_factor: 'totp' } } };
const types = (events) => events.map((e) => e.type);

// ---------- pure parts ----------
describe('pure helpers', () => {
  it('reads the three modes in both spellings and fails closed', () => {
    assert.equal(normMode('Automatic'), 'automatic');
    assert.equal(normMode('AskFirst'), 'ask');
    assert.equal(normMode('ask'), 'ask');
    assert.equal(normMode('Off'), 'off');
    assert.equal(normMode('nonsense'), 'off');
    assert.equal(normMode(undefined), 'off');
  });

  it('counts seats: decision offers, active members, Sent offers, Expired held until the release', () => {
    const offers = [
      { kind: 'decision', state: 'Confirmed' },
      { kind: 'decision', state: 'Declined' },
      { kind: 'decision', state: 'Expired' },
      { kind: 'decision', state: 'Sent' },
      { kind: 'waitlist', state: 'Sent' },
    ];
    const members = [
      { role: 'participant', status: 'Confirmed' },
      { role: 'participant', status: 'Withdrew' },
      { role: 'facilitator', status: 'Active' },
    ];
    assert.deepEqual(seatPlan({ track: {}, offers, members, released: false }), { capacity: 4, taken: 4, free: 0 });
    assert.deepEqual(seatPlan({ track: {}, offers, members, released: true }), { capacity: 4, taken: 3, free: 1 });
    assert.equal(seatPlan({ track: { overrides: { seats: 10 } }, offers, members, released: true }).free, 7);
  });

  it('picks Waiting entries by rank, never one offered before unless the team approves', () => {
    const es = [
      { id: 'x', rank: 3, state: 'Waiting', personId: 'x' },
      { id: 'y', rank: 1, state: 'Waiting', personId: 'y', offeredCount: 1 },
      { id: 'z', rank: 2, state: 'Waiting', personId: 'z' },
      { id: 'w', rank: 0, state: 'Passed', personId: 'w' },
    ];
    assert.deepEqual(pickNext(es).map((e) => e.id), ['z', 'x']);
    assert.deepEqual(pickNext(es, { allowRepeat: true }).map((e) => e.id), ['y', 'z', 'x']);
    assert.deepEqual(pickNext(es, { exclude: new Set(['z']) }).map((e) => e.id), ['x']);
  });

  it('reorders only Waiting entries into their own rank slots', () => {
    const es = [
      { id: 'a', rank: 1, state: 'Waiting' },
      { id: 'b', rank: 2, state: 'Offered' },
      { id: 'c', rank: 3, state: 'Waiting' },
      { id: 'd', rank: 4, state: 'Waiting' },
    ];
    assert.deepEqual(reorderPlan(es, ['d', 'a', 'c']), [
      { id: 'd', from: 4, to: 1 },
      { id: 'a', from: 1, to: 3 },
      { id: 'c', from: 3, to: 4 },
    ]);
    assert.equal(reorderPlan(es, ['a', 'c']), null, 'every Waiting entry once');
    assert.equal(reorderPlan(es, ['a', 'b', 'c', 'd']), null, 'not an Offered one');
    assert.equal(reorderPlan(es, ['a', 'a', 'c']), null);
  });

  it('runs the G-W3 sanity check on confirmed and bounced shares', () => {
    const mk = (n, state, bounced = false) => Array.from({ length: n }, () => ({ kind: 'decision', state, bounced }));
    assert.equal(sanityCheck([...mk(7, 'Confirmed'), ...mk(3, 'Sent')], 70).ok, true);
    assert.equal(sanityCheck([...mk(6, 'Confirmed'), ...mk(4, 'Sent')], 70).ok, false);
    assert.equal(sanityCheck([...mk(8, 'Confirmed'), ...mk(2, 'Sent', true)], 70).ok, false, 'bounces over 10 percent');
    assert.equal(sanityCheck([], 70).ok, true);
  });

  it('resolves anchors from the settings, in the home zone', () => {
    const cohort = { settings: { windows: { 'cohort.closeAt': '2030-01-01T12:00:00Z' } } };
    // decisionAt = close + 4 days, confirm deadline + 4 days at 23:59 home, first offer the day after at 09:00 home
    const first = resolveAnchor(cohort, 'tech', 'waitlist.firstOfferAt', ZONE);
    assert.equal(new Date(first).toISOString(), '2030-01-10T03:30:00.000Z');
    const week1 = resolveAnchor(cohort, 'tech', 'cohort.firstWeekStart', ZONE);
    assert.equal(new Date(week1).getUTCDay(), 0, 'Monday 00:00 IST is Sunday 18:30 UTC');
    assert.equal(resolveAnchor({}, 'tech', 'waitlist.lastOfferAt', ZONE), null, 'nothing set: no offers');
  });

  it('shows the offer card in the person’s own zone and binds the link to its person', () => {
    const o = { id: 'o1', personId: 'u1', kind: 'waitlist', state: 'Sent', expiresAt: new Date('2030-01-12T03:30:00Z') };
    assert.match(offerCard(o, 'Europe/London').line, /3:30 am GMT/);
    assert.match(offerCard(o, ZONE).line, /9:00 am IST/);
    assert.match(offerCard({ ...o, state: 'Expired' }, ZONE).line, /This offer ended at/);
    assert.equal(offerAccess(o, { uid: 'u1' }), null);
    assert.equal(offerAccess(o, { uid: 'u2' }).message, OTHER_PERSON);
    assert.equal(offerAccess(o, null).code, 'unauthenticated');
  });

  it('writes no em or en dashes in any text it produces', async () => {
    const src = await import('node:fs').then((fs) => fs.readFileSync(new URL('../src/cohort/waitlist.js', import.meta.url), 'utf8'));
    assert.ok(!new RegExp(`[${String.fromCharCode(0x2014, 0x2013)}]`).test(src));
  });
});

// ---------- the flows ----------
describe('offers in week 1', () => {
  it('a declined decision place goes at once to rank 1, with a 48 hour deadline and two reminders', async () => {
    const s = scene({ seed: Object.fromEntries([entry('a', 1), entry('b', 2), decision('d1', 'Sent', { expiresAt: new Date(T0 + 48 * HOUR) }), decision('d2', 'Confirmed'), member('p-d2')]) });
    s.clock.t = T0 - 24 * HOUR; // before the first offer time: a decline still offers at once (SPEC)
    const r = await s.svc.declineOffer({ offerId: 'd1' }, { uid: 'p-d1' });
    assert.equal(r.state, 'Declined');
    assert.equal(r.fill.sent.length, 1);
    const id = r.fill.sent[0].offerId;
    const o = s.db.get(`offers/${id}`);
    assert.equal(o.personId, 'u-a');
    assert.equal(o.kind, 'waitlist');
    assert.equal(o.freedBy, 'd1');
    assert.equal(o.expiresAt.getTime() - o.sentAt.getTime(), 48 * HOUR);
    assert.deepEqual(o.reminderAts.map((d) => d.getTime() - o.sentAt.getTime()), [24 * HOUR, 42 * HOUR]);
    assert.equal(s.db.get(`waitlists/${C}_tech/entries/a`).state, 'Offered');
    assert.equal(s.db.get(`waitlists/${C}_tech/entries/b`).state, 'Waiting');
    assert.deepEqual(s.jobs.map((j) => j.name), ['waitlistExpire', 'waitlistRemind', 'waitlistRemind']);
    assert.ok(s.jobs.every((j) => j.key.includes(id)));
    const mail = s.mails.find((m) => m.template === 'cohort.offer');
    assert.equal(mail.zone, 'Europe/London');
    assert.equal(mail.data.expiresAt, o.expiresAt.toISOString(), 'the instant: T22 writes it in their zone');
    assert.equal(mail.data.confirmPath, `/account/confirm?offer=${id}`);
    assert.equal(mail.push, true);
    assert.equal(mail.data.link, `https://test.example/account/confirm?offer=${id}`);
    assert.ok(types(s.events).includes('offer.decline') && types(s.events).includes('offer.send') && types(s.events).includes('waitlist.offer'));
  });

  it('a forwarded link cannot decline someone else’s place', async () => {
    const s = scene({ seed: Object.fromEntries([decision('d1', 'Sent', { expiresAt: new Date(T0 + HOUR) })]) });
    await assert.rejects(s.svc.declineOffer({ offerId: 'd1' }, { uid: 'someone-else' }), { code: 'permission-denied', message: OTHER_PERSON });
    const card = await s.svc.openOffer({ offerId: 'd1' }, { uid: 'someone-else' });
    assert.equal(card.ok, false);
    assert.equal(card.code, 'other-person');
    assert.equal(s.db.get('offers/d1').state, 'Sent');
  });

  it('no seat, no offer (I19)', async () => {
    const s = scene({ seed: Object.fromEntries([entry('a', 1), decision('d1', 'Confirmed'), member('p-d1')]) });
    const r = await s.svc.fillSeats({ cohortId: C, trackId: 'tech' });
    assert.equal(r.reason, 'no-seat');
    assert.equal(s.mails.length, 0);
  });

  it('an expired offer passes on to the next rank; the old entry is Passed', async () => {
    const s = scene({ seed: Object.fromEntries([entry('a', 1), entry('b', 2), decision('d1', 'Declined')]) });
    const first = await s.svc.fillSeats({ cohortId: C, trackId: 'tech' });
    const id = first.sent[0].offerId;
    s.clock.t += 47 * HOUR;
    assert.equal((await s.svc.expireOffer({ offerId: id })).reason, 'not-yet', 'an early timer does nothing');
    s.clock.t += HOUR;
    const r = await s.svc.expireOffer({ offerId: id });
    assert.equal(r.state, 'Expired');
    assert.equal(s.db.get(`waitlists/${C}_tech/entries/a`).state, 'Passed');
    assert.equal(r.fill.sent[0].personId, 'u-b');
    assert.ok(s.cancelled.includes(key('waitlist.remind', id, 1)));
    assert.equal((await s.svc.expireOffer({ offerId: id })).reason, 'not-sent', 'idempotent');
  });

  it('after week 1 no new offer; a live offer keeps going and its seat stays empty (case 28)', async () => {
    const s = scene({ seed: Object.fromEntries([entry('a', 1), entry('b', 2), decision('d1', 'Declined')]) });
    s.clock.t = Date.parse(LAST) - HOUR;
    const id = (await s.svc.fillSeats({ cohortId: C, trackId: 'tech' })).sent[0].offerId;
    s.clock.t = Date.parse(LAST) + 47 * HOUR + 1;
    const r = await s.svc.expireOffer({ offerId: id });
    assert.equal(r.state, 'Expired');
    assert.equal(r.fill.reason, 'week1-over');
    assert.equal(s.db.get(`waitlists/${C}_tech/entries/b`).state, 'Waiting');
  });

  it('Ask me first makes one Needs you item per track and sends nothing until approved', async () => {
    const cohort = cohortDoc();
    cohort.settings.automations['auto.waitlistOffer'] = 'AskFirst';
    const s = scene({ cohort, seed: Object.fromEntries([entry('a', 1), entry('b', 2), decision('d1', 'Declined'), decision('d2', 'Withdrawn')]) });
    const r = await s.svc.fillSeats({ cohortId: C, trackId: 'tech' });
    assert.equal(r.asked, 2);
    await s.svc.fillSeats({ cohortId: C, trackId: 'tech' });
    const ap = s.db.get(`approvals/${r.approvalId}`);
    assert.equal(ap.state, 'Waiting');
    assert.equal(ap.version, 2, 'the same item, updated (I30)');
    assert.equal(s.events.filter((e) => e.type === 'needsYou.add').length, 1);
    assert.equal(s.mails.length, 0);
    // an operator without decide and approve cannot approve it
    s.db.store.set('staff/op1', { role: 'operator', powers: { [C]: ['people'] } });
    await assert.rejects(s.svc.approve({ approvalId: r.approvalId }, { uid: 'op1' }), { code: 'permission-denied' });
    const done = await s.svc.approve({ approvalId: r.approvalId }, ADMIN);
    assert.equal(done.sent.length, 2);
    assert.equal(s.db.get(`approvals/${r.approvalId}`).state, 'Done');
  });

  it('Off does nothing', async () => {
    const cohort = cohortDoc();
    cohort.settings.automations['auto.waitlistPassOn'] = 'Off';
    const s = scene({ cohort, seed: Object.fromEntries([entry('a', 1), decision('d1', 'Declined')]) });
    assert.equal((await s.svc.fillSeats({ cohortId: C, trackId: 'tech', modeKey: 'auto.waitlistPassOn' })).reason, 'off');
  });

  it('a confirmed waitlist offer moves the entry to Joined inside the confirm transaction (T14)', async () => {
    const s = scene({ seed: Object.fromEntries([entry('a', 1, 'Offered', { lastOfferId: 'o1', offeredCount: 1 }), ['offers/o1', { personId: 'u-a', cohortId: C, trackId: 'tech', kind: 'waitlist', entryId: 'a', state: 'Sent', expiresAt: new Date(T0 + HOUR) }]]) });
    await s.db.runTransaction(async (tx) => {
      const commit = await s.svc.prepareJoined(tx, { id: 'o1', ...s.db.get('offers/o1') });
      tx.update(s.db.doc('offers/o1'), { state: 'Confirmed' });
      commit();
    });
    assert.equal(s.db.get(`waitlists/${C}_tech/entries/a`).state, 'Joined');
    assert.ok(types(s.events).includes('waitlist.join'));
  });

  it('reminders go once each, only while the offer is Sent, in the person’s zone', async () => {
    const s = scene({ seed: Object.fromEntries([entry('b', 1), decision('d1', 'Declined')]) });
    const id = (await s.svc.fillSeats({ cohortId: C, trackId: 'tech' })).sent[0].offerId;
    s.clock.t += 24 * HOUR;
    assert.equal((await s.svc.remind({ offerId: id, n: 1 })).sent, true);
    assert.equal((await s.svc.remind({ offerId: id, n: 1 })).reason, 'already-sent');
    const m = s.mails.find((x) => x.template === 'cohort.offerReminder');
    assert.equal(m.zone, 'Asia/Karachi');
    assert.equal(typeof m.data.expiresAt, 'string');
    assert.equal(m.dedupeKey, key('offer.remind', id, 1));
    s.clock.t += 30 * HOUR;
    assert.equal((await s.svc.remind({ offerId: id, n: 2 })).reason, 'expired');
  });

  it('the team withdraws an offer with a reason; the person gets a short email; it passes on', async () => {
    const s = scene({ seed: Object.fromEntries([entry('a', 1), entry('b', 2), decision('d1', 'Declined')]) });
    const id = (await s.svc.fillSeats({ cohortId: C, trackId: 'tech' })).sent[0].offerId;
    await assert.rejects(s.svc.withdrawOffer({ offerId: id, reason: ' ' }, ADMIN), { code: 'invalid-argument' });
    const r = await s.svc.withdrawOffer({ offerId: id, reason: 'Applied twice' }, ADMIN);
    assert.equal(r.state, 'Withdrawn');
    assert.ok(s.mails.some((m) => m.template === 'cohort.offerWithdrawn'));
    assert.equal(r.fill.sent[0].personId, 'u-b');
  });
});

describe('the release and the close', () => {
  it('releases unconfirmed decision places at the first offer time, one offer per seat', async () => {
    const seed = Object.fromEntries([
      entry('a', 1),
      entry('b', 2),
      entry('c', 3),
      ...Array.from({ length: 8 }, (_, i) => decision(`ok${i}`, 'Confirmed')),
      ...Array.from({ length: 8 }, (_, i) => member(`p-ok${i}`)),
      decision('late1', 'Sent'),
      decision('late2', 'Sent'),
    ]);
    const s = scene({ seed, now: T0 - HOUR });
    assert.equal((await s.svc.releaseTrack({ cohortId: C, trackId: 'tech' })).reason, 'not-yet');
    s.clock.t = T0;
    const r = await s.svc.releaseTrack({ cohortId: C, trackId: 'tech' });
    assert.deepEqual(r.expired, ['late1', 'late2']);
    assert.deepEqual(r.fill.sent.map((x) => x.personId), ['u-a', 'u-b']);
    assert.equal((await s.svc.releaseTrack({ cohortId: C, trackId: 'tech' })).reason, 'done');
  });

  it('an Expired decision offer holds its seat until the release', async () => {
    const s = scene({ seed: Object.fromEntries([entry('a', 1), decision('d1', 'Expired')]), now: T0 - HOUR });
    assert.equal((await s.svc.fillSeats({ cohortId: C, trackId: 'tech' })).reason, 'no-seat');
  });

  it('pauses the release on a low confirm rate and makes a lowConfirmRate item; approving releases', async () => {
    const seed = Object.fromEntries([entry('a', 1), decision('x1', 'Confirmed'), decision('x2', 'Sent'), decision('x3', 'Sent'), member('p-x1')]);
    const s = scene({ seed });
    const r = await s.svc.releaseTrack({ cohortId: C, trackId: 'tech' });
    assert.equal(r.reason, 'paused');
    const pid = W.approvalIdFor('lowConfirmRate', C, 'tech');
    assert.equal(s.db.get(`approvals/${pid}`).kind, 'lowConfirmRate');
    assert.ok(s.db.get(`waitlists/${C}_tech`).pausedAt);
    const done = await s.svc.approve({ approvalId: pid }, ADMIN);
    assert.equal(done.released, true);
    assert.equal(done.fill.sent.length, 1);
    assert.equal(s.db.get(`approvals/${pid}`).state, 'Done');
  });

  it('closes Waiting entries at the last offer time with one short email each; Offered keep their offer', async () => {
    const s = scene({ seed: Object.fromEntries([entry('a', 1, 'Offered', { lastOfferId: 'o1' }), entry('b', 2), entry('c', 3), entry('d', 4, 'Passed')]) });
    assert.equal((await s.svc.closeTrack({ cohortId: C, trackId: 'tech' })).reason, 'not-yet');
    s.clock.t = Date.parse(LAST);
    assert.equal((await s.svc.closeTrack({ cohortId: C, trackId: 'tech' })).closed, 2);
    assert.equal(s.db.get(`waitlists/${C}_tech/entries/a`).state, 'Offered');
    assert.equal(s.db.get(`waitlists/${C}_tech/entries/d`).state, 'Passed');
    const closedMails = s.mails.filter((m) => m.template === 'cohort.waitlistClosed');
    assert.equal(closedMails.length, 2);
    assert.equal(closedMails[0].data.nextCohortLink, 'https://test.example/courses');
    assert.equal((await s.svc.closeTrack({ cohortId: C, trackId: 'tech' })).reason, 'done');
    await assert.rejects(s.svc.putBack({ cohortId: C, trackId: 'tech', entryId: 'd', reason: 'Mistake' }, ADMIN), { code: 'failed-precondition' });
  });

  it('schedules the release and the close per track, with the instant in the key', async () => {
    const s = scene();
    assert.equal((await s.svc.scheduleCohort({ cohortId: C })).scheduled, 4);
    assert.ok(s.jobs.some((j) => j.name === 'waitlistRelease' && j.at === T0 && j.payload.trackId === 'gov'));
    assert.ok(s.jobs.every((j) => j.key.endsWith(String(j.at))));
  });

  it('the hourly sweep catches a lost expiry timer and a lost reminder', async () => {
    const s = scene({ seed: Object.fromEntries([entry('a', 1), entry('b', 2), entry('c', 3), decision('d1', 'Declined'), decision('d2', 'Withdrawn')]) });
    const sent = (await s.svc.fillSeats({ cohortId: C, trackId: 'tech' })).sent;
    s.clock.t += 25 * HOUR;
    await s.svc.expireOffer({ offerId: 'nothing' });
    let r = await s.svc.sweep({ cohortId: C });
    assert.equal(r.reminded, 2);
    s.clock.t += 24 * HOUR;
    r = await s.svc.sweep({ cohortId: C });
    assert.equal(r.expired, 2);
    assert.equal(s.db.get(`waitlists/${C}_tech/entries/c`).state, 'Offered', 'passed on to rank 3');
    assert.equal(sent.length, 2);
  });
});

describe('team actions and the screen', () => {
  it('reorders with old and new ranks in the log; only the team with people', async () => {
    const s = scene({ seed: Object.fromEntries([entry('a', 1), entry('b', 2), entry('c', 3)]) });
    await assert.rejects(s.svc.reorder({ cohortId: C, trackId: 'tech', order: ['c', 'a', 'b'] }, { uid: 'nobody' }), { code: 'permission-denied' });
    s.db.store.set('staff/op1', { role: 'operator', powers: { [C]: ['people'] } });
    const r = await s.svc.reorder({ cohortId: C, trackId: 'tech', order: ['c', 'a', 'b'] }, OP1);
    assert.equal(r.moved, 3);
    assert.equal(s.db.get(`waitlists/${C}_tech/entries/c`).rank, 1);
    const ev = s.events.find((e) => e.type === 'waitlist.reorder' && e.object === `waitlistEntries/${C}_tech_c`);
    assert.deepEqual([ev.before.rank, ev.after.rank], [3, 1]);
    assert.deepEqual(ev.actor, { uid: 'op1', role: 'operator' });
    await assert.rejects(s.svc.reorder({ cohortId: C, trackId: 'tech', order: ['a'] }, ADMIN), { code: 'invalid-argument' });
  });

  it('an operator with powers only in another cohort gets nothing here', async () => {
    const s = scene({ seed: Object.fromEntries([entry('a', 1)]), staff: { op2: { role: 'operator', powers: { other: ['people'] } } } });
    await assert.rejects(s.svc.list({ cohortId: C, trackId: 'tech' }, { uid: 'op2' }), { code: 'permission-denied' });
  });

  it('removes a Waiting entry and puts a Passed one back, each with a reason', async () => {
    const s = scene({ seed: Object.fromEntries([entry('a', 1), entry('b', 2, 'Passed')]) });
    await s.svc.removeEntry({ cohortId: C, trackId: 'tech', entryId: 'a', reason: 'Asked to leave the list' }, ADMIN);
    assert.equal(s.db.get(`waitlists/${C}_tech/entries/a`).state, 'Removed');
    await assert.rejects(s.svc.putBack({ cohortId: C, trackId: 'tech', entryId: 'b' }, ADMIN), { code: 'invalid-argument' });
    await s.svc.putBack({ cohortId: C, trackId: 'tech', entryId: 'b', reason: 'Their email bounced' }, ADMIN);
    assert.equal(s.db.get(`waitlists/${C}_tech/entries/b`).state, 'Waiting');
    await assert.rejects(s.svc.removeEntry({ cohortId: C, trackId: 'tech', entryId: 'a', reason: 'x' }, ADMIN), { code: 'failed-precondition' });
  });

  it('adds entries from the decision batch in rank order, once', async () => {
    const s = scene({ seed: Object.fromEntries([entry('a', 1)]) });
    const items = [{ applicationId: 'n1', personId: 'u-n1' }, { applicationId: 'n2', personId: 'u-n2' }, { applicationId: 'a', personId: 'u-a' }];
    assert.equal((await s.svc.addEntries({ cohortId: C, trackId: 'tech', items })).added, 2);
    assert.equal(s.db.get(`waitlists/${C}_tech/entries/n2`).rank, 3);
    assert.equal((await s.svc.addEntries({ cohortId: C, trackId: 'tech', items })).added, 0);
  });

  it('builds the screen: positions, offer notes in the viewer’s zone, actions per state', async () => {
    const s = scene({ seed: Object.fromEntries([entry('a', 1), entry('b', 2), entry('c', 3, 'Passed'), decision('d1', 'Declined')]) });
    await s.svc.fillSeats({ cohortId: C, trackId: 'tech' });
    const v = await s.svc.list({ cohortId: C, trackId: 'tech', zone: 'Europe/London' }, ADMIN);
    assert.equal(v.trackName, 'Technical AI Safety');
    assert.equal(v.mode, 'Automatic');
    assert.match(v.lastOfferText, /GMT$/);
    const [a, b, c] = v.rows;
    assert.equal(a.state, 'Offered');
    assert.match(a.note, /Reply by .* GMT\. Reminders 0 of 2 sent\./);
    assert.deepEqual(a.actions, ['withdraw']);
    assert.equal(b.position, 1);
    assert.deepEqual(b.actions, ['move', 'remove']);
    assert.deepEqual(c.actions, ['putBack']);
    assert.equal(v.phase, 'open');
    const closed = buildView({ cohort: { id: C, ...cohortDoc() }, trackId: 'tech', entries: [], offers: [], members: [], names: new Map(), zone: ZONE, home: ZONE, now: Date.parse(LAST) });
    assert.equal(closed.phase, 'closed');
  });
});

describe('G19 fixes', () => {
  it('H6: an operator needs 2-step in this sign-in and the cohort access still open', async () => {
    const seed = Object.fromEntries([entry('a', 1), entry('b', 2)]);
    const staff = { op1: { role: 'operator', powers: { [C]: ['people'] } } };
    const s = scene({ seed, staff });
    await assert.rejects(s.svc.reorder({ cohortId: C, trackId: 'tech', order: ['b', 'a'] }, { uid: 'op1', token: { email_verified: true } }), { code: 'permission-denied' });
    await assert.rejects(s.svc.reorder({ cohortId: C, trackId: 'tech', order: ['b', 'a'] }, { uid: 'op1', token: { email_verified: true, firebase: { sign_in_provider: 'password' } } }), { code: 'permission-denied' });
    const ended = scene({ seed, staff, cohort: cohortDoc({ accessEndsAt: new Date(T0 - HOUR) }) });
    await assert.rejects(ended.svc.reorder({ cohortId: C, trackId: 'tech', order: ['b', 'a'] }, OP1), { code: 'permission-denied' });
    assert.equal((await s.svc.reorder({ cohortId: C, trackId: 'tech', order: ['b', 'a'] }, OP1)).moved, 2);
  });

  it('H7: entry and approval events use top level refs events.js accepts, with the cohort', async () => {
    const s = scene({ seed: Object.fromEntries([entry('a', 1), entry('b', 2)]), cohort: cohortDoc({ settings: { windows: { 'waitlist.firstOfferAt': FIRST, 'waitlist.lastOfferAt': LAST }, automations: { 'auto.waitlistOffer': 'AskFirst' } } }) });
    await s.svc.addEntries({ cohortId: C, trackId: 'tech', items: [{ applicationId: 'n1', personId: 'u-n1' }] });
    const r = await s.svc.fillSeats({ cohortId: C, trackId: 'tech', modeKey: 'auto.waitlistOffer' });
    assert.ok(s.events.length >= 1);
    assert.ok(s.events.every((e) => e.cohortId === C && /^[a-zA-Z]+\/[A-Za-z0-9_-]{1,200}$/.test(e.object)));
    assert.ok(r.reason || r.approvalId === undefined || /^[A-Za-z0-9_-]+$/.test(r.approvalId));
  });

  it('L2: a waitlist anchor written without a zone is not read as UTC', () => {
    const c = cohortDoc({ settings: { windows: { 'waitlist.firstOfferAt': FIRST, 'waitlist.lastOfferAt': '2030-01-20T23:59' } } });
    assert.equal(W.resolveAnchor(c, 'tech', 'waitlist.lastOfferAt', ZONE), null);
    assert.equal(W.resolveAnchor(cohortDoc(), 'tech', 'waitlist.lastOfferAt', ZONE), Date.parse(LAST));
  });

  it('M6 and L4: job names have no dots, a seat freed by T14 has a handler, and no one-call decline is exported', () => {
    const s = scene();
    for (const name of Object.keys(s.svc.handlers)) assert.match(name, /^[a-z][A-Za-z0-9]{0,59}$/);
    assert.equal(typeof s.svc.handlers.waitlistSeatFreed, 'function');
    const made = W.wire({ onCall: (_o, fn) => fn, HttpsError: Error }, s.svc);
    assert.equal(made.cohortOfferDecline, undefined);
  });
});
describe('email_verified on the default team check', () => {
  it('an unverified admin or operator is refused', async () => {
    const seed = Object.fromEntries([entry('a', 1), entry('b', 2)]);
    const s = scene({ seed, staff: {} });
    await assert.rejects(s.svc.reorder({ cohortId: C, trackId: 'tech', order: ['b', 'a'] }, { uid: 'admin1', token: { admin: true } }), { code: 'permission-denied' });
  });
});
