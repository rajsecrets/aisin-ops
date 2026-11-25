// Task T12: decisions in batches by track (firebase/functions/src/cohort/decisions.js), offline with fakes.
// No emulator, no network, no clock: a small in-memory Firestore, a fake event writer and a fake scheduler.
//
//   node --test src/astro/admin-v2/decisions.functions.test.mjs
//
// The functions import ../../shared/... (the copy tools/bundle-shared.mjs writes into firebase/functions/shared). Until
// that copy holds shared/logic, settings.js and time.js, a resolve hook below reads them from the repo's shared/.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
registerHooks({
  resolve(spec, ctx, next) {
    try {
      return next(spec, ctx);
    } catch (e) {
      const url = new URL(spec, ctx.parentURL).href;
      const m = url.match(/\/firebase\/functions\/shared\/(.+)$/);
      if (!m) throw e;
      const alt = pathToFileURL(`${ROOT}shared/${m[1]}`).href;
      if (!existsSync(fileURLToPath(alt))) throw e;
      return next(alt, ctx);
    }
  },
});
const D = await import('../../../../firebase/functions/src/cohort/decisions.js');
const { createDecisions, summarise, handlers, dedupeKey, decisionMode, trackOf, waitlistOrder, DecisionError } = D;

// ---------- fakes ----------
const clone = (v) => structuredClone(v);
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);
const merge = (a, b) => {
  const out = isObj(a) ? clone(a) : {};
  for (const [k, v] of Object.entries(b)) out[k] = isObj(v) && isObj(out[k]) ? merge(out[k], v) : clone(v);
  return out;
};
function fakeDb(seed = {}) {
  const store = new Map(Object.entries(seed).map(([k, v]) => [k, clone(v)]));
  const snap = (path) => {
    const d = store.has(path) ? clone(store.get(path)) : undefined;
    return { exists: d !== undefined, id: path.split('/').pop(), data: () => d };
  };
  const write = (p, d, o) => store.set(p, o?.merge && store.has(p) ? merge(store.get(p), d) : clone(d));
  const ref = (path) => ({ path, id: path.split('/').pop(), get: async () => snap(path) });
  const children = (coll) => [...store.keys()].filter((k) => k.startsWith(`${coll}/`) && k.split('/').length === coll.split('/').length + 1);
  const query = (coll, filters = []) => ({
    where: (f, op, v) => query(coll, [...filters, [f, v]]),
    get: async () => {
      const docs = children(coll).filter((k) => filters.every(([f, v]) => store.get(k)[f] === v)).map(snap);
      return { docs, size: docs.length, empty: !docs.length };
    },
  });
  return {
    store,
    doc: ref,
    collection: (c) => query(c),
    async runTransaction(fn) {
      const writes = [];
      const tx = {
        get: async (r) => {
          if (writes.length) throw new Error('read after write in a transaction');
          return snap(r.path);
        },
        set: (r, d, o) => void writes.push([r.path, d, o]),
      };
      const out = await fn(tx);
      for (const [p, d, o] of writes) write(p, d, o);
      return out;
    },
    data: (p) => (store.has(p) ? clone(store.get(p)) : undefined),
  };
}

const T0 = Date.parse('2030-01-10T06:00:00Z'); // made-up dates; nothing here is a real cohort
const COHORT = {
  name: 'Cohort Test',
  system: 'v2',
  status: 'Reviewing',
  homeZone: 'Asia/Kolkata',
  testMode: false, // T04 testModeOn: a cohort without the field is in test mode (INTEGRATION-ALL C10); the test mode case sets it
  confirmDeadlineAt: '2030-01-14T18:29:00Z',
  interviewBookingUrl: 'https://example.com/book',
  tracks: [
    { id: 'technical', name: 'Technical AI Safety', seats: 3 },
    { id: 'governance', name: 'AI Governance' },
  ],
};
const app = (id, status, extra = {}) => ({ cohortId: 'c-test', trackId: 'technical', userId: `u-${id}`, name: `Person ${id}`, email: `${id}@example.com`, status, version: 2, ...extra });

function setup({ cohort = COHORT, apps = {}, staff = {}, clock = { t: T0 } } = {}) {
  const seed = { 'cohorts/c-test': cohort };
  for (const [id, a] of Object.entries(apps)) seed[`applications/${id}`] = a;
  for (const [uid, s] of Object.entries(staff)) seed[`staff/${uid}`] = s;
  const db = fakeDb(seed);
  const events = [];
  const jobs = [];
  const cancelled = [];
  const svc = createDecisions({
    db,
    now: () => clock.t,
    writeEvent: (tx, e) => events.push(e),
    schedule: async (j) => void jobs.push(j),
    cancel: async (k) => void cancelled.push(k),
    logger: { info() {}, warn() {}, error() {} },
  });
  return { db, svc, events, jobs, cancelled, clock };
}
const ADMIN = { uid: 'admin1', token: { email_verified: true, admin: true, email: 'admin@example.org', name: 'Admin One' } };
const OP = (second = true) => ({ uid: 'op1', token: { email_verified: true, email: 'op@example.org', name: 'Op One', firebase: second ? { sign_in_second_factor: 'totp' } : {} } });
const opStaff = (powers) => ({ op1: { role: 'operator', email: 'op@example.org', powers: { 'c-test': powers } } });

const readyApps = () => ({
  a1: app('a1', 'Accepted', { tz: 'Europe/London' }),
  a2: app('a2', 'Accepted'),
  w1: app('w1', 'Waitlisted', { score: 3 }),
  w2: app('w2', 'Waitlisted', { score: 5 }),
  r1: app('r1', 'Rejected'),
  i1: app('i1', 'Interview'),
  f1: app('f1', 'Accepted', { role: 'facilitator' }),
  g1: app('g1', 'Submitted', { trackId: 'governance' }),
  d1: app('d1', 'Withdrawn'),
});

async function sendReady(ctx, extra = {}) {
  const p = await ctx.svc.preview({ auth: ADMIN, cohortId: 'c-test', trackId: 'technical' });
  const out = await ctx.svc.send({ auth: ADMIN, cohortId: 'c-test', trackId: 'technical', typedTrackName: 'technical ai safety', previewKey: p.previewKey, ...extra });
  return { ...out, previewKey: p.previewKey };
}

// ---------- tests ----------
describe('the preview (G-B1)', () => {
  test('counts per outcome and role, the deadline in the home zone, other tracks left out', async () => {
    const ctx = setup({ apps: readyApps() });
    const p = await ctx.svc.preview({ auth: ADMIN, cohortId: 'c-test', trackId: 'technical' });
    assert.deepEqual(p.counts.participant, { accepted: 2, waitlisted: 2, rejected: 1, interview: 1 });
    assert.equal(p.counts.facilitator.accepted, 1);
    assert.equal(p.total, 7);
    assert.deepEqual(p.blocks, []);
    assert.equal(p.track.name, 'Technical AI Safety');
    assert.match(p.deadline.home, /11:59 pm IST$/);
    assert.equal(p.mode, 'ask');
    assert.equal(p.undoSeconds, 10);
    assert.equal(p.people.length, 7);
  });
  test('waitlist order: the rank the team set, then score high to low', () => {
    const s = summarise({ cohort: COHORT, cohortId: 'c-test', trackId: 'technical', now: T0, apps: Object.entries(readyApps()).map(([id, a]) => ({ ...a, id })) });
    assert.equal(s.items.find((i) => i.id === 'w2').rank, 1);
    assert.equal(s.items.find((i) => i.id === 'w1').rank, 2);
    const ranked = [{ id: 'x', waitlistRank: 1, score: 1 }, { id: 'y', score: 5 }].sort(waitlistOrder);
    assert.equal(ranked[0].id, 'x');
  });
  test('anything still to score blocks the track; scored but undecided is only a warning', async () => {
    const ctx = setup({ apps: { ...readyApps(), u1: app('u1', 'InReview'), s1: app('s1', 'Scored') } });
    const p = await ctx.svc.preview({ auth: ADMIN, cohortId: 'c-test', trackId: 'technical' });
    assert.deepEqual(p.blocks, [{ code: 'unscored', n: 1 }]);
    assert.deepEqual(p.warnings, [{ code: 'undecided', n: 1 }]);
  });
  test('Off, a v1 cohort, no deadline, a passed deadline, no booking link and an unknown status each block', async () => {
    const off = { ...COHORT, settings: { automations: { 'auto.decisionEmails': 'Off' } } };
    assert.equal(decisionMode(off, 'technical'), 'off');
    const apps = Object.entries(readyApps()).map(([id, a]) => ({ ...a, id }));
    const codes = (cohort, list = apps, now = T0) => summarise({ cohort, cohortId: 'c-test', trackId: 'technical', apps: list, now }).blocks.map((b) => b.code);
    assert.ok(codes(off).includes('off'));
    assert.ok(codes({ ...COHORT, system: undefined }).includes('v1'));
    assert.ok(codes({ ...COHORT, confirmDeadlineAt: null }).includes('noDeadline'));
    assert.ok(codes(COHORT, apps, Date.parse('2030-02-01T00:00:00Z')).includes('deadlinePassed'));
    assert.ok(codes({ ...COHORT, interviewBookingUrl: '' }).includes('noBookingLink'));
    // a wrong cohort zone falls back to settings/org, then Asia/Kolkata (FX5, owner: home zone lives in settings/org), so it never blocks
    assert.ok(!codes({ ...COHORT, homeZone: 'Mars/Base' }).includes('noZone'));
    assert.ok(codes(COHORT, [...apps, { ...app('z', 'accepted'), id: 'z' }]).includes('unknownStatus'));
    assert.ok(codes(COHORT, []).includes('empty'));
  });
  test('I7: one person accepted as participant and facilitator blocks', () => {
    const apps = [
      { ...app('p', 'Accepted', { userId: 'same' }), id: 'p' },
      { ...app('q', 'Accepted', { userId: 'same', role: 'facilitator', trackId: 'governance' }), id: 'q' },
    ];
    const s = summarise({ cohort: COHORT, cohortId: 'c-test', trackId: 'technical', apps, now: T0 });
    assert.deepEqual(s.blocks, [{ code: 'bothRoles', n: 1 }]);
  });
  test('more accepted than seats is a block the sender can confirm', async () => {
    const ctx = setup({ apps: { ...readyApps(), a3: app('a3', 'Accepted'), a4: app('a4', 'Accepted') } });
    const p = await ctx.svc.preview({ auth: ADMIN, cohortId: 'c-test', trackId: 'technical' });
    assert.deepEqual(p.blocks, [{ code: 'overSeats', n: 1 }]);
    await assert.rejects(sendReady(ctx), (e) => e.details?.code === 'blocked');
    const out = await sendReady(ctx, { overSeatsConfirmed: true });
    assert.ok(out.batchId);
  });
  test('v1 applications map their track by name (trackInterest)', () => {
    assert.equal(trackOf({ trackInterest: ' ai governance ' }, COHORT.tracks), 'governance');
    assert.equal(trackOf({ trackInterest: 'Something else' }, COHORT.tracks), null);
  });
  test('the overview gives every track without names', async () => {
    const ctx = setup({ apps: readyApps() });
    const o = await ctx.svc.preview({ auth: ADMIN, cohortId: 'c-test' });
    assert.equal(o.tracks.length, 2);
    assert.equal(o.tracks[0].people, undefined);
    assert.deepEqual(o.tracks[1].blocks.map((b) => b.code), ['unscored', 'empty']);
    assert.equal(o.canSend, true);
  });
});

describe('who may preview and send (LOGIC 4.2, 4.3)', () => {
  test('signed out, unverified, no staff: refused', async () => {
    const ctx = setup({ apps: readyApps() });
    await assert.rejects(ctx.svc.preview({ auth: null, cohortId: 'c-test', trackId: 'technical' }), { code: 'unauthenticated' });
    await assert.rejects(ctx.svc.preview({ auth: { uid: 'x', token: { email_verified: false } }, cohortId: 'c-test', trackId: 'technical' }), { code: 'permission-denied' });
    await assert.rejects(ctx.svc.preview({ auth: { uid: 'x', token: { email_verified: true } }, cohortId: 'c-test', trackId: 'technical' }), { code: 'permission-denied' });
  });
  test('an operator with decide previews; sending also needs approve', async () => {
    const ctx = setup({ apps: readyApps(), staff: opStaff(['decide']) });
    const p = await ctx.svc.preview({ auth: OP(), cohortId: 'c-test', trackId: 'technical' });
    await assert.rejects(ctx.svc.send({ auth: OP(), cohortId: 'c-test', trackId: 'technical', typedTrackName: 'Technical AI Safety', previewKey: p.previewKey }), { code: 'permission-denied' });
    const ok = setup({ apps: readyApps(), staff: opStaff(['decide', 'approve']) });
    const p2 = await ok.svc.preview({ auth: OP(), cohortId: 'c-test', trackId: 'technical' });
    const out = await ok.svc.send({ auth: OP(), cohortId: 'c-test', trackId: 'technical', typedTrackName: 'Technical AI Safety', previewKey: p2.previewKey });
    assert.ok(out.batchId);
  });
  test('an operator without the second step has no powers', async () => {
    const ctx = setup({ apps: readyApps(), staff: opStaff(['decide', 'approve']) });
    await assert.rejects(ctx.svc.preview({ auth: OP(false), cohortId: 'c-test', trackId: 'technical' }), /second step/);
  });
  test('an operator after accessEndsAt has no powers', async () => {
    const ctx = setup({ cohort: { ...COHORT, accessEndsAt: '2030-01-01T00:00:00Z' }, apps: readyApps(), staff: opStaff(['decide', 'approve']) });
    await assert.rejects(ctx.svc.preview({ auth: OP(), cohortId: 'c-test', trackId: 'technical' }), { code: 'permission-denied' });
  });
  test('conflict: nobody sends a batch holding their own application', async () => {
    const ctx = setup({ apps: { ...readyApps(), mine: app('mine', 'Rejected', { userId: 'admin1' }) } });
    await assert.rejects(sendReady(ctx), (e) => e.details?.code === 'conflict');
  });
});

describe('send, undo and run', () => {
  test('a wrong typed name or a stale preview is refused and nothing is held', async () => {
    const ctx = setup({ apps: readyApps() });
    const p = await ctx.svc.preview({ auth: ADMIN, cohortId: 'c-test', trackId: 'technical' });
    await assert.rejects(ctx.svc.send({ auth: ADMIN, cohortId: 'c-test', trackId: 'technical', typedTrackName: 'AI Governance', previewKey: p.previewKey }), (e) => e.details?.code === 'typedName');
    ctx.db.store.set('applications/r1', { ...ctx.db.data('applications/r1'), status: 'Waitlisted', version: 3 });
    await assert.rejects(ctx.svc.send({ auth: ADMIN, cohortId: 'c-test', trackId: 'technical', typedTrackName: 'Technical AI Safety', previewKey: p.previewKey }), (e) => e.details?.code === 'stale');
    assert.equal(ctx.jobs.length, 0);
    assert.equal(ctx.events.length, 0);
  });
  test('send holds the batch for undo.seconds and schedules the run; nothing else changes', async () => {
    const ctx = setup({ apps: readyApps() });
    const out = await sendReady(ctx);
    assert.equal(out.runAt, T0 + 10_000);
    assert.equal(ctx.jobs.length, 1);
    assert.equal(ctx.jobs[0].key, `decisionsRun:${out.batchId}`);
    assert.equal(ctx.db.data(`decisionBatches/${out.batchId}`).state, 'Held');
    assert.equal(ctx.db.data('applications/a1').status, 'Accepted');
    assert.equal([...ctx.db.store.keys()].filter((k) => k.startsWith('mail/')).length, 0);
    assert.deepEqual(ctx.events.map((e) => e.type), ['decision.batchHeld']);
    // a second batch for the track is refused while one is held; the same click again gets the same batch
    const again = await ctx.svc.send({ auth: ADMIN, cohortId: 'c-test', trackId: 'technical', typedTrackName: 'Technical AI Safety', previewKey: out.previewKey });
    assert.equal(again.batchId, out.batchId);
    assert.equal(again.again, true);
    await assert.rejects(sendReady(ctx), (e) => e.details?.blocks?.some((b) => b.code === 'held'));
  });
  test('undo inside the window: Undone, the job cancelled, run does nothing', async () => {
    const ctx = setup({ apps: readyApps() });
    const out = await sendReady(ctx);
    ctx.clock.t = T0 + 9_000;
    const u = await ctx.svc.undo({ auth: ADMIN, batchId: out.batchId });
    assert.equal(u.state, 'Undone');
    assert.deepEqual(ctx.cancelled, [`decisionsRun:${out.batchId}`]);
    ctx.clock.t = T0 + 20_000;
    assert.equal((await ctx.svc.run({ batchId: out.batchId })).state, 'Undone');
    assert.equal(ctx.db.data('applications/a1').status, 'Accepted');
    // and the track can be sent again
    const p = await ctx.svc.preview({ auth: ADMIN, cohortId: 'c-test', trackId: 'technical' });
    assert.deepEqual(p.blocks, []);
  });
  test('undo after runAt is too late', async () => {
    const ctx = setup({ apps: readyApps() });
    const out = await sendReady(ctx);
    ctx.clock.t = T0 + 10_000;
    await assert.rejects(ctx.svc.undo({ auth: ADMIN, batchId: out.batchId }), (e) => e.details?.code === 'tooLate');
  });
  test('run before runAt reschedules and changes nothing', async () => {
    const ctx = setup({ apps: readyApps() });
    const out = await sendReady(ctx);
    const r = await ctx.svc.run({ batchId: out.batchId });
    assert.equal(r.early, true);
    assert.equal(ctx.jobs.length, 2);
    assert.equal(ctx.db.data('applications/a1').status, 'Accepted');
  });
  test('run: applications move, offers, waitlist entries, facilitator record, one email each, the cohort moves on', async () => {
    const ctx = setup({ apps: readyApps() });
    const out = await sendReady(ctx);
    ctx.clock.t = T0 + 10_000;
    const r = await ctx.svc.run({ batchId: out.batchId });
    assert.equal(r.state, 'Sent');
    assert.equal(r.done, 7);
    const a1 = ctx.db.data('applications/a1');
    assert.equal(a1.status, 'DecisionSent');
    assert.equal(a1.decision, 'accepted');
    assert.equal(a1.version, 3);
    const i1 = ctx.db.data('applications/i1');
    assert.equal(i1.status, 'Interview'); // stays: its final decision goes later
    assert.ok(i1.interviewInviteSentAt);
    const offer = ctx.db.data('offers/c-test__a1__decision');
    assert.equal(offer.state, 'Sent');
    assert.equal(offer.kind, 'decision');
    assert.equal(offer.expiresAt.getTime(), Date.parse(COHORT.confirmDeadlineAt));
    assert.equal(ctx.db.data('waitlists/c-test_technical/entries/w2').rank, 1);
    assert.equal(ctx.db.data('waitlists/c-test_technical/entries/w1').rank, 2);
    const fac = ctx.db.data('facilitators/c-test_u-f1');
    assert.equal(fac.state, 'Invited');
    assert.equal(fac.invitedEmail, 'f1@example.com');
    // one outbox row per person (C16, C17): template name and facts; T22 writes the deadline in the person's zone
    const mails = [...ctx.db.store.entries()].filter(([k]) => k.startsWith('outbox/')).map(([, v]) => v);
    assert.equal(mails.length, 7);
    const toA1 = mails.find((m) => m.toEmail === 'a1@example.com');
    assert.equal(toA1.templateKey, 'cohort-decision-accepted');
    assert.equal(toA1.data.confirmDeadlineAt, new Date(COHORT.confirmDeadlineAt).toISOString());
    assert.ok(toA1.zoneUsed);
    assert.match(toA1.data.confirmPath, /\/account\/confirm\?offer=c-test__a1__decision$/);
    assert.equal(mails.find((m) => m.toEmail === 'i1@example.com').data.bookingUrl, 'https://example.com/book');
    assert.equal(mails.find((m) => m.toEmail === 'f1@example.com').templateKey, 'cohort-decision-facilitator-accepted');
    assert.equal(ctx.db.data('cohorts/c-test').status, 'Onboarding');
    const types = ctx.events.map((e) => e.type);
    assert.equal(types.filter((t) => t === 'application.decisionSent').length, 6);
    assert.ok(types.includes('decision.send') && types.includes('cohort.status') && types.includes('offer.sent') && types.includes('facilitator.invited'));
    assert.equal(ctx.db.data('decisionLocks/c-test__technical').heldBatchId, null);
    assert.equal(ctx.db.data('decisionLocks/c-test__technical').lastSent.total, 7);
  });
  test('run twice sends nothing twice (idempotent)', async () => {
    const ctx = setup({ apps: readyApps() });
    const out = await sendReady(ctx);
    ctx.clock.t = T0 + 10_000;
    await ctx.svc.run({ batchId: out.batchId });
    const n = ctx.events.length;
    const mails = [...ctx.db.store.keys()].filter((k) => k.startsWith('outbox/')).length;
    assert.equal(mails, 7);
    // force a rerun from the middle, as a retried job would
    ctx.db.store.set(`decisionBatches/${out.batchId}`, { ...ctx.db.data(`decisionBatches/${out.batchId}`), state: 'Sending', cursor: 0 });
    await ctx.svc.run({ batchId: out.batchId });
    assert.equal([...ctx.db.store.keys()].filter((k) => k.startsWith('outbox/')).length, mails);
    assert.deepEqual(ctx.events.slice(n).map((e) => e.type), ['decision.send']);
    assert.equal(ctx.db.data('applications/a1').version, 3);
  });
  test('an application changed after the send is skipped, never sent (I42)', async () => {
    const ctx = setup({ apps: readyApps() });
    const out = await sendReady(ctx);
    ctx.db.store.set('applications/r1', { ...ctx.db.data('applications/r1'), status: 'Waitlisted', version: 3 });
    ctx.clock.t = T0 + 10_000;
    const r = await ctx.svc.run({ batchId: out.batchId });
    assert.equal(r.skipped, 1);
    assert.equal(ctx.db.data('applications/r1').status, 'Waitlisted');
    assert.ok(![...ctx.db.store.values()].some((v) => v.to === 'r1@example.com' || v.toEmail === 'r1@example.com'));
  });
  // the outbox sender (T04, wire.js) sends test mode rows to the team only, marked TEST; here each row says so
  test('test mode: every email to the sender, marked TEST', async () => {
    const ctx = setup({ cohort: { ...COHORT, testMode: true }, apps: readyApps() });
    const out = await sendReady(ctx);
    ctx.clock.t = T0 + 10_000;
    await ctx.svc.run({ batchId: out.batchId });
    const mails = [...ctx.db.store.entries()].filter(([k]) => k.startsWith('outbox/')).map(([, v]) => v);
    assert.ok(mails.length === 7 && mails.every((m) => m.testMode === true && m.status === 'Queued'));
    assert.ok(![...ctx.db.store.keys()].some((k) => k.startsWith('mail/')));
  });
  test('a power removed before the run stops the batch (4.4 rule 5)', async () => {
    const ctx = setup({ apps: readyApps(), staff: opStaff(['decide', 'approve']) });
    const p = await ctx.svc.preview({ auth: OP(), cohortId: 'c-test', trackId: 'technical' });
    const out = await ctx.svc.send({ auth: OP(), cohortId: 'c-test', trackId: 'technical', typedTrackName: 'Technical AI Safety', previewKey: p.previewKey });
    ctx.db.store.set('staff/op1', opStaff(['decide']).op1);
    ctx.clock.t = T0 + 10_000;
    const r = await ctx.svc.run({ batchId: out.batchId });
    assert.equal(r.state, 'Stopped');
    assert.equal(ctx.db.data('applications/a1').status, 'Accepted');
  });
  test('decision emails turned Off after the send: the run stops', async () => {
    const ctx = setup({ apps: readyApps() });
    const out = await sendReady(ctx);
    ctx.db.store.set('cohorts/c-test', { ...COHORT, settings: { automations: { 'auto.decisionEmails': 'Off' } } });
    ctx.clock.t = T0 + 10_000;
    assert.equal((await ctx.svc.run({ batchId: out.batchId })).state, 'Stopped');
  });
  test('a big track goes in many small transactions', async () => {
    const apps = {};
    for (let n = 0; n < 95; n++) apps[`r${n}`] = app(`r${n}`, 'Rejected');
    const ctx = setup({ apps });
    const out = await sendReady(ctx);
    ctx.clock.t = T0 + 10_000;
    const r = await ctx.svc.run({ batchId: out.batchId });
    assert.equal(r.done, 95);
  });
  test('the dedupe key is template, object id and version (3.3 rule 4)', () => {
    assert.equal(dedupeKey(['a1', 'Accepted', 2, 'accepted', 'participant']), 'cohort-decision-accepted:a1:v2');
  });
});

describe('Needs you and the callables', () => {
  test('syncApproval: Waiting while ready, Done once sent', async () => {
    const ctx = setup({ apps: readyApps() });
    assert.equal((await ctx.svc.syncApproval({ cohortId: 'c-test', trackId: 'technical' })).state, 'Waiting');
    assert.equal((await ctx.svc.syncApproval({ cohortId: 'c-test', trackId: 'technical' })).changed, false);
    assert.equal((await ctx.svc.syncApproval({ cohortId: 'c-test', trackId: 'governance' })).state, 'None');
    const out = await sendReady(ctx);
    ctx.clock.t = T0 + 10_000;
    await ctx.svc.run({ batchId: out.batchId });
    assert.equal(ctx.db.data('approvals/c-test__decisionBatch__technical').state, 'Done');
  });
  test('handlers turn errors into HttpsError codes and hide internal ones', async () => {
    const ctx = setup({ apps: readyApps() });
    const h = handlers(ctx.svc, { error() {} });
    await assert.rejects(h.previewDecisionBatch({ auth: null, data: { cohortId: 'c-test', trackId: 'technical' } }), (e) => e.code === 'unauthenticated' && !(e instanceof DecisionError));
    const broken = handlers({ preview: async () => { throw new Error('secret detail'); } }, { error() {} });
    await assert.rejects(broken.decisionsOverview({ auth: ADMIN, data: {} }), (e) => e.code === 'internal' && !/secret/.test(e.message));
    const o = await h.decisionsOverview({ auth: ADMIN, data: { cohortId: 'c-test' } });
    assert.equal(o.tracks.length, 2);
  });
});
