// T14 onboarding (src/cohort/onboarding.js) with fakes only: no Firebase, no email, no Slack. node --test.
//
// The functions import ../../shared/, the copy tools/bundle-shared.mjs writes. Until that copy holds shared/logic,
// time.js and settings.js, the hook below reads them from the repo's shared/ instead (test only).
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

registerHooks({
  resolve(spec, ctx, next) {
    if (ctx.parentURL && /\/shared\//.test(spec) && ctx.parentURL.includes('/firebase/functions/')) {
      const url = new URL(spec, ctx.parentURL);
      const p = fileURLToPath(url);
      if (!existsSync(p)) {
        const alt = p.replace(/[\\/]firebase[\\/]functions[\\/]shared[\\/]/, '/shared/');
        if (existsSync(alt)) return next(pathToFileURL(alt).href, ctx);
      }
    }
    return next(spec, ctx);
  },
});

const ob = await import('../src/cohort/onboarding.js');
const { strictEvents } = await import('./cohort-strict-events.js');
const { createUndoService } = await import('../src/cohort/undo.js');
const { getSetting } = await import('../../../shared/settings.js');
const { formatDateTime, localDate } = await import('../../../shared/time.js');

const HOUR = 3600 * 1000;
const NOW = Date.parse('2030-03-04T06:00:00Z'); // any instant; every expected value below is derived from it
const HOME = 'Asia/Kolkata';

// ---------- fakes ----------

function fakeDb(seed) {
  const data = new Map(Object.entries(structuredClone(seed)));
  const ref = (path) => ({ path, id: path.split('/').pop(), get: async () => snap(path) });
  const snap = (path) => ({ exists: data.has(path), id: path.split('/').pop(), data: () => structuredClone(data.get(path)) });
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);
  return {
    data,
    doc: ref,
    collection: (c) => ({ doc: (id) => ref(`${c}/${id}`) }),
    async runTransaction(fn) {
      const backup = new Map([...data].map(([k, v]) => [k, structuredClone(v)]));
      const tx = {
        get: async (r) => snap(r.path),
        set: (r, d, o) => data.set(r.path, o?.merge && isObj(data.get(r.path)) ? { ...data.get(r.path), ...structuredClone(d) } : structuredClone(d)),
        create: (r, d) => {
          if (data.has(r.path)) throw Object.assign(new Error(`already exists: ${r.path}`), { code: 6 });
          data.set(r.path, structuredClone(d));
        },
        update: (r, patch) => data.set(r.path, { ...data.get(r.path), ...structuredClone(patch) }),
      };
      try {
        return await fn(tx);
      } catch (e) {
        data.clear();
        for (const [k, v] of backup) data.set(k, v);
        throw e;
      }
    },
  };
}

// every event goes through events.js buildEvent (cohortId, actor role, object ref) and is called with { db }
const strict = await strictEvents();
const HOLD = (n) => `u${String(n).padStart(40, '0')}`;

function makeDeps(seed, { now = NOW, published = false } = {}) {
  const log = { events: [], jobs: [], approvals: [], holds: [], cancelled: [] };
  const deps = {
    db: fakeDb(seed),
    now: () => deps.clock,
    clock: now,
    org: { homeZone: HOME },
    writeEvent: (tx, e, o) => {
      strict.writeEvent(tx, e, o);
      log.events.push(e);
    },
    jobs: { enqueue: async (j) => log.jobs.push(j), cancel: async () => {} },
    approvals: { add: async (_tx, a) => log.approvals.push(a) },
    // T16's real call shape: hold({ cohort, trackId, actor, kind, objectRef, payload, jobKey }) -> { holdId, runAt, seconds }
    undo: {
      hold: async (h) => {
        assert.match(h.cohort?.id ?? '', /^[A-Za-z0-9_-]{1,100}$/, 'a cohort with an id');
        assert.match(h.actor?.uid ?? '', /^[A-Za-z0-9_-]{1,128}$/, 'an actor');
        assert.match(h.objectRef ?? '', /^[a-zA-Z]+\/[A-Za-z0-9_-]{1,200}$/, 'an object ref');
        assert.ok(Object.values(ob.UNDO_KIND).includes(h.kind), 'a registered kind');
        assert.equal(typeof h.jobKey, 'string');
        log.holds.push(h);
        const seconds = getSetting(h.cohort, h.trackId, 'undo.seconds');
        return { holdId: HOLD(log.holds.length), status: 'held', seconds, runAt: new Date(deps.clock + seconds * 1000).toISOString() };
      },
      cancel: async ({ holdId, caller }) => {
        assert.equal(typeof caller?.uid, 'string');
        log.cancelled.push(holdId);
        return holdId === HOLD(1) ? { ok: true, status: 'cancelled' } : { ok: false, status: 'done', reason: 'too-late' };
      },
    },
    groupsPublished: async () => published,
  };
  // the outbox rows the module created, in order
  Object.defineProperty(log, 'mail', { get: () => [...deps.db.data].filter(([k]) => k.startsWith('outbox/')).map(([, v]) => ({ ...v, template: v.templateKey })) });
  return { deps, log };
}

const cohort = (extra = {}) => ({
  name: 'Cohort Test',
  tracks: [{ id: 'technical', name: 'Technical AI Safety' }],
  publishAt: NOW + 6 * 24 * HOUR,
  slackJoinUrl: 'https://example.test/slack',
  ...extra,
});
const offer = (extra = {}) => ({ cohortId: 'c1', personId: 'alice', trackId: 'technical', kind: 'decision', state: 'Sent', sentAt: NOW - 24 * HOUR, expiresAt: NOW + 3 * 24 * HOUR, version: 1, ...extra });
const seed = (o = {}, c = {}, more = {}) => ({ 'offers/o1': offer(o), 'cohorts/c1': cohort(c), ...more });
const ALICE = { uid: 'alice' };
// Tue 19:00 to 22:00 (3 hours, fits a 2 hour session) and Wed 20:00 to 21:00 (too short)
const SLOTS = ['tue-19:00', 'tue-19:30', 'tue-20:00', 'tue-20:30', 'tue-21:00', 'tue-21:30', 'wed-20:00', 'wed-20:30'];

const rejects = (p, code) => assert.rejects(p, (e) => e instanceof ob.OnboardingError && e.code === code);

// ---------- view ----------

test('view: the offer person sees the deadline in their own zone and a button that names it', async () => {
  const { deps } = makeDeps(seed());
  const v = await ob.confirmView(deps, ALICE, { offerId: 'o1', zone: 'Europe/London' });
  assert.equal(v.state, 'confirm');
  assert.equal(v.zone, 'Europe/London');
  assert.equal(v.deadline.text, formatDateTime(NOW + 3 * 24 * HOUR, 'Europe/London'));
  assert.equal(v.deadline.home, formatDateTime(NOW + 3 * 24 * HOUR, HOME));
  assert.match(v.buttonLabel, /^Confirm, times in (GMT|BST)$/);
  assert.equal(v.sessionMinutes, 120);
  assert.equal(v.track.name, 'Technical AI Safety');
});

test('view: a forwarded link shows nothing of the offer (I34)', async () => {
  const { deps } = makeDeps(seed());
  assert.deepEqual(await ob.confirmView(deps, { uid: 'bob' }, { offerId: 'o1' }), { state: 'wrongPerson' });
});

test('view: signed out is refused; an unknown offer is not found', async () => {
  const { deps } = makeDeps(seed());
  await rejects(ob.confirmView(deps, null, { offerId: 'o1' }), 'unauthenticated');
  await rejects(ob.confirmView(deps, ALICE, { offerId: 'nope' }), 'not-found');
});

test('view: an offer past its deadline says when it ended, home zone and theirs (case 4)', async () => {
  const { deps } = makeDeps(seed({ expiresAt: NOW - HOUR }));
  const v = await ob.confirmView(deps, ALICE, { offerId: 'o1', zone: 'Europe/London' });
  assert.equal(v.state, 'ended');
  assert.ok(v.endedText.startsWith(formatDateTime(NOW - HOUR, HOME)));
  assert.match(v.endedText, /\((.+) (GMT|BST)\)$/);
});

test('view: a zone picked in the menu wins over the browser zone', async () => {
  const { deps } = makeDeps(seed());
  const v = await ob.confirmView(deps, ALICE, { offerId: 'o1', zone: 'Europe/London', zoneChoice: 'Asia/Karachi' });
  assert.equal(v.zone, 'Asia/Karachi');
  assert.equal(v.buttonLabel, 'Confirm, times in PKT');
});

test('view: no home zone set throws rather than guessing one', async () => {
  const { deps } = makeDeps(seed());
  deps.org = {};
  await assert.rejects(ob.confirmView(deps, ALICE, { offerId: 'o1' }), /home zone/);
});

// ---------- confirm ----------

test('confirm: Sent to Confirmed, member record, two events, welcome and Slack jobs', async () => {
  const { deps, log } = makeDeps(seed());
  const r = await ob.confirmPlace(deps, ALICE, { offerId: 'o1', slots: SLOTS, zone: 'Asia/Kolkata' });
  assert.equal(r.ok, true);
  assert.equal(r.publishText, formatDateTime(NOW + 6 * 24 * HOUR, HOME).split(', ')[0]);
  assert.equal(r.slackUrl, 'https://example.test/slack');
  assert.equal(deps.db.data.get('offers/o1').state, 'Confirmed');
  const m = deps.db.data.get('members/c1_alice');
  assert.equal(m.status, 'Confirmed');
  assert.equal(m.role, 'participant');
  assert.equal(m.tz, 'Asia/Kolkata');
  assert.deepEqual(m.availability, SLOTS);
  assert.deepEqual(log.events.map((e) => e.type), ['offer.confirm', 'member.create']);
  assert.deepEqual(log.jobs.map((j) => j.name), ['onboardingWelcome', 'slackJoin']);
  assert.equal(log.jobs[0].key, 'o1:onboardingWelcome:1');
  assert.ok(log.jobs.every((j) => /^[a-z][A-Za-z0-9]{0,59}$/.test(j.name)), 'T04 job names have no dots');
  assert.equal(r.lateJoiner, false);
});

test('confirm: a second tap is the same result and writes nothing again', async () => {
  const { deps, log } = makeDeps(seed());
  await ob.confirmPlace(deps, ALICE, { offerId: 'o1', slots: SLOTS, zone: HOME });
  const n = log.events.length;
  const r = await ob.confirmPlace(deps, ALICE, { offerId: 'o1', slots: SLOTS, zone: HOME });
  assert.equal(r.already, true);
  assert.equal(log.events.length, n);
});

test('confirm: refused for someone else, after the deadline, or a facilitator in the cohort (I7)', async () => {
  let { deps } = makeDeps(seed());
  await rejects(ob.confirmPlace(deps, { uid: 'bob' }, { offerId: 'o1', slots: SLOTS, zone: HOME }), 'wrong-person');
  ({ deps } = makeDeps(seed({ expiresAt: NOW })));
  await rejects(ob.confirmPlace(deps, ALICE, { offerId: 'o1', slots: SLOTS, zone: HOME }), 'ended');
  ({ deps } = makeDeps(seed({ state: 'Expired' })));
  await rejects(ob.confirmPlace(deps, ALICE, { offerId: 'o1', slots: SLOTS, zone: HOME }), 'ended');
  ({ deps } = makeDeps(seed({}, {}, { 'members/c1_alice': { cohortId: 'c1', uid: 'alice', role: 'facilitator', status: 'Invited' } })));
  await rejects(ob.confirmPlace(deps, ALICE, { offerId: 'o1', slots: SLOTS, zone: HOME }), 'facilitator');
});

test('confirm: bad hours, a bad zone, or no block long enough are refused and nothing is written', async () => {
  const { deps, log } = makeDeps(seed());
  await rejects(ob.confirmPlace(deps, ALICE, { offerId: 'o1', slots: ['tue-19:15'], zone: HOME }), 'invalid-hours');
  await rejects(ob.confirmPlace(deps, ALICE, { offerId: 'o1', slots: ['tue-19:00', 'tue-19:00'], zone: HOME }), 'invalid-hours');
  await rejects(ob.confirmPlace(deps, ALICE, { offerId: 'o1', slots: SLOTS, zone: 'Mars/Base' }), 'invalid-zone');
  await rejects(ob.confirmPlace(deps, ALICE, { offerId: 'o1', slots: ['wed-20:00', 'wed-20:30'], zone: HOME }), 'no-usable-block');
  assert.equal(deps.db.data.get('offers/o1').state, 'Sent');
  assert.equal(deps.db.data.has('members/c1_alice'), false);
  assert.equal(log.events.length, 0);
});

test('confirm: automation modes: Ask me first makes an Approval, Off does nothing', async () => {
  const { deps, log } = makeDeps(seed({}, { settings: { automations: { 'auto.welcome': 'AskFirst', 'auto.slack': 'Off' } } }));
  const r = await ob.confirmPlace(deps, ALICE, { offerId: 'o1', slots: SLOTS, zone: HOME });
  assert.deepEqual(r.effects, { welcome: 'asked', slack: 'off' });
  assert.equal(log.jobs.length, 0);
  assert.equal(log.approvals[0].kind, 'welcome');
});

test('confirm: after the track is published, the Not placed flow starts (E22)', async () => {
  const { deps, log } = makeDeps(seed(), { published: true });
  const r = await ob.confirmPlace(deps, ALICE, { offerId: 'o1', slots: SLOTS, zone: HOME });
  assert.equal(r.lateJoiner, true);
  assert.ok(log.jobs.some((j) => j.name === 'notPlacedLateJoiner'));
});

test('confirm: a longer session length from a track override changes what fits', async () => {
  const { deps } = makeDeps(seed({}, { tracks: [{ id: 'technical', name: 'T', overrides: { sessionLengthMin: 240 } }] }));
  await rejects(ob.confirmPlace(deps, ALICE, { offerId: 'o1', slots: SLOTS, zone: HOME }), 'no-usable-block');
});

const refusal = async (p) => { try { await p; } catch (e) { return e; } throw new Error('not refused'); };

test('owner answer 2: confirm and change hours refuse with a plain error that names the cohort session length', async () => {
  const short = ['wed-20:00', 'wed-20:30']; // 1 hour
  let { deps } = makeDeps(seed());
  let e = await refusal(ob.confirmPlace(deps, ALICE, { offerId: 'o1', slots: short, zone: HOME }));
  assert.equal(e.code, 'no-usable-block');
  assert.equal(e.message, 'Mark at least 2 hours in one go on one day to continue.');
  assert.equal(e.details.sessionMinutes, 120);
  // the number is the cohort's setting, not a constant: 90 minutes, then 4 hours (a track override)
  ({ deps } = makeDeps(seed({}, { sessionLengthMin: 90 })));
  assert.equal((await refusal(ob.confirmPlace(deps, ALICE, { offerId: 'o1', slots: ['wed-20:00'], zone: HOME }))).message, 'Mark at least 1 hour 30 minutes in one go on one day to continue.');
  await ob.confirmPlace(deps, ALICE, { offerId: 'o1', slots: ['wed-20:00', 'wed-20:30', 'wed-21:00'], zone: HOME });
  ({ deps } = makeDeps(seed({}, { tracks: [{ id: 'technical', name: 'T', overrides: { sessionLengthMin: 240 } }] })));
  e = await refusal(ob.confirmPlace(deps, ALICE, { offerId: 'o1', slots: SLOTS, zone: HOME }));
  assert.equal(e.message, 'Mark at least 4 hours in one go on one day to continue.');
  // a day with only a short block is fine as long as one day has a full block
  ({ deps } = makeDeps(seed()));
  await ob.confirmPlace(deps, ALICE, { offerId: 'o1', slots: SLOTS, zone: HOME }); // Wed has only 1 hour, Tue a full block
  // change hours: the same rule, the same words
  e = await refusal(ob.saveFreeHours(deps, ALICE, { cohortId: 'c1', slots: short, zone: HOME }));
  assert.equal(e.message, 'Mark at least 2 hours in one go on one day to continue.');
  assert.deepEqual(deps.db.data.get('members/c1_alice').availability, SLOTS, 'nothing was written');
  // the callable error carries the plain words and the code
  const he = ob.toHttpsError(e, class extends Error { constructor(code, message, details) { super(message); this.code = code; this.details = details; } });
  assert.equal(he.message, 'Mark at least 2 hours in one go on one day to continue.');
  assert.equal(he.details.code, 'no-usable-block');
});

// ---------- change hours ----------

test('change hours: saved with an event; closed records refused', async () => {
  const { deps, log } = makeDeps(seed());
  await ob.confirmPlace(deps, ALICE, { offerId: 'o1', slots: SLOTS, zone: HOME });
  const sat = ['sat-10:00', 'sat-10:30', 'sat-11:00', 'sat-11:30'];
  await ob.saveFreeHours(deps, ALICE, { cohortId: 'c1', slots: sat, zone: 'Europe/London' });
  assert.deepEqual(deps.db.data.get('members/c1_alice').availability, sat);
  assert.equal(log.events.at(-1).type, 'member.freeHours');
  deps.db.data.set('members/c1_alice', { ...deps.db.data.get('members/c1_alice'), status: 'Withdrew' });
  await rejects(ob.saveFreeHours(deps, ALICE, { cohortId: 'c1', slots: sat, zone: HOME }), 'not-allowed');
});

// ---------- decline ----------

test('decline: needs the second screen; is held for undo.seconds; commit frees the seat at once', async () => {
  const { deps, log } = makeDeps(seed());
  await rejects(ob.declinePlace(deps, ALICE, { offerId: 'o1' }), 'second-screen');
  const h = await ob.declinePlace(deps, ALICE, { offerId: 'o1', secondScreen: true });
  assert.equal(h.seconds, 10);
  assert.equal(h.until, NOW + 10000);
  assert.equal(deps.db.data.get('offers/o1').state, 'Sent'); // nothing happens inside the undo window
  assert.equal(log.holds[0].kind, 'onboarding.declineCommit');
  assert.equal(log.holds[0].objectRef, 'offers/o1');
  assert.equal(log.holds[0].cohort.id, 'c1');
  assert.equal(log.holds[0].jobKey, 'o1:decline:1');
  deps.clock += 10000;
  const r = await ob.jobs.declineCommit(deps, log.holds[0].payload);
  assert.equal(r.declined, true);
  assert.equal(deps.db.data.get('offers/o1').state, 'Declined');
  assert.equal(log.jobs.at(-1).name, 'waitlistSeatFreed');
  assert.equal(log.events.at(-1).type, 'offer.decline');
});

test('decline: a decline asked a moment before the deadline still counts at commit', async () => {
  const { deps, log } = makeDeps(seed({ expiresAt: NOW + 2000 }));
  await ob.declinePlace(deps, ALICE, { offerId: 'o1', secondScreen: true });
  deps.clock += 10000;
  assert.equal((await ob.jobs.declineCommit(deps, log.holds[0].payload)).declined, true);
});

test('decline: someone else, an ended offer, or a confirmed one is refused; a stale commit does nothing', async () => {
  let { deps, log } = makeDeps(seed());
  await rejects(ob.declinePlace(deps, { uid: 'bob' }, { offerId: 'o1', secondScreen: true }), 'wrong-person');
  ({ deps } = makeDeps(seed({ state: 'Expired' })));
  await rejects(ob.declinePlace(deps, ALICE, { offerId: 'o1', secondScreen: true }), 'ended');
  ({ deps, log } = makeDeps(seed()));
  await ob.declinePlace(deps, ALICE, { offerId: 'o1', secondScreen: true });
  await ob.confirmPlace(deps, ALICE, { offerId: 'o1', slots: SLOTS, zone: HOME });
  assert.deepEqual(await ob.jobs.declineCommit(deps, log.holds[0].payload), { skipped: 'state' });
  assert.equal(deps.db.data.get('offers/o1').state, 'Confirmed');
});

test('undo: cancels inside the window through T16; an ended undo is refused', async () => {
  const { deps, log } = makeDeps(seed());
  const h = await ob.declinePlace(deps, ALICE, { offerId: 'o1', secondScreen: true });
  assert.deepEqual(await ob.undoOnboarding(deps, ALICE, { undoId: h.undoId, offerId: 'o1' }), { ok: true });
  assert.deepEqual(log.cancelled, [h.undoId]);
  await rejects(ob.undoOnboarding(deps, ALICE, { undoId: HOLD(9) }), 'undo-ended');
});

// ---------- leave ----------

const placed = (status = 'Placed', groupId = 'g1') => ({ cohortId: 'c1', uid: 'alice', role: 'participant', trackId: 'technical', status, groupId, tz: HOME, availability: SLOTS });

test('leave: held, then Withdrew; out of the group; calendar, Slack and waitlist jobs', async () => {
  const { deps, log } = makeDeps(seed({}, { lastOfferAt: NOW + 9 * 24 * HOUR }, { 'members/c1_alice': placed(), 'groups/g1': { memberUids: ['alice', 'bob'] } }));
  await rejects(ob.leaveCourse(deps, ALICE, { cohortId: 'c1' }), 'second-screen');
  await ob.leaveCourse(deps, ALICE, { cohortId: 'c1', secondScreen: true });
  assert.equal(deps.db.data.get('members/c1_alice').status, 'Placed');
  const r = await ob.jobs.leaveCommit(deps, log.holds[0].payload);
  assert.deepEqual(r.jobs, ['calendarRemoveGuest', 'slackLeave', 'waitlistSeatFreed']);
  assert.equal(deps.db.data.get('members/c1_alice').status, 'Withdrew');
  assert.equal(deps.db.data.get('members/c1_alice').groupId, null);
  assert.deepEqual(deps.db.data.get('groups/g1').memberUids, ['bob']);
  assert.ok(log.events.some((e) => e.type === 'group.memberRemoved'));
});

test('leave: after waitlist.lastOfferAt the seat stays empty', async () => {
  const { deps, log } = makeDeps(seed({}, { lastOfferAt: NOW - HOUR }, { 'members/c1_alice': placed('Confirmed', null) }));
  await ob.leaveCourse(deps, ALICE, { cohortId: 'c1', secondScreen: true });
  const r = await ob.jobs.leaveCommit(deps, log.holds[0].payload);
  assert.deepEqual(r.jobs, []);
});

test('leave: not allowed from Removed or Eligible (2.4 table)', async () => {
  for (const s of ['Removed', 'Eligible', 'Withdrew']) {
    const { deps } = makeDeps(seed({}, {}, { 'members/c1_alice': placed(s) }));
    await rejects(ob.leaveCourse(deps, ALICE, { cohortId: 'c1', secondScreen: true }), 'not-allowed');
  }
});

test('view: a confirmed person sees their hours and may leave; a withdrawn one sees left', async () => {
  const { deps } = makeDeps(seed({}, {}, { 'members/c1_alice': placed() }));
  const v = await ob.confirmView(deps, ALICE, { cohortId: 'c1' });
  assert.equal(v.state, 'confirmed');
  assert.equal(v.canLeave, true);
  assert.deepEqual(v.slots, SLOTS);
  deps.db.data.set('members/c1_alice', placed('Withdrew'));
  assert.equal((await ob.confirmView(deps, ALICE, { cohortId: 'c1' })).state, 'left');
});

// ---------- nudges (E11) ----------

test('nudges: 09:00 their zone 2 days before, and the last call on the local deadline date', () => {
  const zone = 'Europe/London';
  const exp = Date.parse('2030-03-10T18:29:00Z'); // 23:59 IST
  const plan = ob.nudgePlan({ offerId: 'o1', offer: offer({ expiresAt: exp }), cohort: cohort(), zone, now: NOW });
  assert.deepEqual(plan.map((p) => p.key), ['o1:nudge-2:1', 'o1:lastCall-0:1']);
  assert.equal(localDate(plan[0].runAt, zone), '2030-03-08');
  assert.equal(formatDateTime(plan[0].runAt, zone).split(', ')[1], '9:00 am GMT');
  assert.equal(localDate(plan[1].runAt, zone), '2030-03-10');
  // for someone east of home, 09:00 local can fall after the deadline minus 6 hours: the earlier wins
  const tokyo = ob.nudgePlan({ offerId: 'o1', offer: offer({ expiresAt: exp }), cohort: cohort(), zone: 'Asia/Tokyo', now: NOW });
  assert.ok(tokyo[1].runAt <= exp - 6 * HOUR);
});

test('nudges: only decision offers; past times dropped; the setting list is used', () => {
  assert.deepEqual(ob.nudgePlan({ offerId: 'o1', offer: offer({ kind: 'waitlist' }), cohort: cohort(), zone: HOME, now: NOW }), []);
  const late = ob.nudgePlan({ offerId: 'o1', offer: offer({ expiresAt: NOW + 2 * HOUR }), cohort: cohort(), zone: HOME, now: NOW });
  assert.ok(late.every((p) => p.runAt > NOW));
  const three = ob.nudgePlan({ offerId: 'o1', offer: offer({ expiresAt: NOW + 10 * 24 * HOUR }), cohort: cohort({ settings: { windows: { 'onboard.nudgeDays': [5, 2] } } }), zone: HOME, now: NOW });
  assert.deepEqual(three.map((p) => p.payload.kind), ['nudge', 'nudge', 'lastCall']);
});

test('scheduleNudges enqueues the plan', async () => {
  const { deps, log } = makeDeps(seed({ expiresAt: NOW + 5 * 24 * HOUR }));
  const plan = await ob.scheduleNudges(deps, 'o1');
  assert.equal(log.jobs.length, plan.length);
  assert.equal(plan.length, 2);
});

test('nudge job: sends while Sent, skips when confirmed, a new version, or Off; Ask me first asks', async () => {
  let { deps, log } = makeDeps(seed({}, { testMode: true }));
  assert.deepEqual(await ob.jobs.nudge(deps, { offerId: 'o1', kind: 'nudge', version: 1 }), { sent: 'cohort/nudge' });
  assert.equal(log.mail[0].testMode, true);
  assert.equal(log.mail[0].data.confirmPath, '/account/confirm?offer=o1');
  assert.equal(log.mail[0].data.confirmDeadlineAt, new Date(NOW + 3 * 24 * HOUR).toISOString(), 'the instant, not a formatted text');
  assert.equal(log.mail[0].toPersonId, 'alice');
  assert.deepEqual(await ob.jobs.nudge(deps, { offerId: 'o1', kind: 'nudge', version: 2 }), { skipped: 'stale' });
  ({ deps, log } = makeDeps(seed({ state: 'Confirmed' })));
  assert.deepEqual(await ob.jobs.nudge(deps, { offerId: 'o1', kind: 'lastCall', version: 1 }), { skipped: 'stale' });
  ({ deps, log } = makeDeps(seed({}, { settings: { automations: { 'auto.confirmNudges': 'Off' } } })));
  assert.deepEqual(await ob.jobs.nudge(deps, { offerId: 'o1', kind: 'nudge', version: 1 }), { skipped: 'off' });
  ({ deps, log } = makeDeps(seed({}, { settings: { automations: { 'auto.confirmNudges': 'AskFirst' } } })));
  assert.deepEqual(await ob.jobs.nudge(deps, { offerId: 'o1', kind: 'nudge', version: 1 }), { asked: true });
  assert.equal(log.mail.length, 0);
});

// ---------- welcome (E12a) ----------

test('welcome job: groups date in their zone and the Slack link; skipped once they left', async () => {
  const { deps, log } = makeDeps(seed({}, {}, { 'members/c1_alice': placed('Confirmed', null) }));
  await ob.jobs.welcome(deps, { offerId: 'o1', cohortId: 'c1', uid: 'alice' });
  assert.equal(log.mail[0].template, 'cohort/confirmed');
  assert.equal(log.mail[0].data.publishAt, new Date(NOW + 6 * 24 * HOUR).toISOString(), 'the instant: T22 writes it in their zone');
  assert.equal(log.mail[0].data.slackUrl, 'https://example.test/slack');
  deps.db.data.set('members/c1_alice', placed('Withdrew'));
  assert.deepEqual(await ob.jobs.welcome(deps, { offerId: 'o1', cohortId: 'c1', uid: 'alice' }), { skipped: 'gone' });
});

// ---------- helpers ----------

test('blockText and modeOf', () => {
  const { usable, tooShort } = ob.checkHours({ slots: SLOTS, zone: HOME, sessionMinutes: 120, now: NOW });
  assert.equal(usable.length, 1);
  assert.equal(tooShort.length, 1);
  assert.deepEqual(ob.blockText(usable[0], HOME), { text: 'Tue 19:00 to 22:00 IST', minutes: 180 });
  assert.equal(ob.modeOf(cohort(), 'technical', 'auto.welcome'), 'Automatic');
  assert.equal(ob.modeOf(cohort({ settings: { automations: { 'auto.welcome': 'AskFirst' } } }), 'technical', 'auto.welcome'), 'AskFirst');
});

test('callables wrap the onCall request; toHttpsError maps codes', async () => {
  const { deps } = makeDeps(seed());
  const c = ob.callables(deps);
  assert.equal((await c.confirmView({ auth: ALICE, data: { offerId: 'o1' } })).state, 'confirm');
  class HttpsError extends Error {
    constructor(code, message, details) {
      super(message);
      this.code = code;
      this.details = details;
    }
  }
  const e = ob.toHttpsError(new ob.OnboardingError('wrong-person'), HttpsError);
  assert.equal(e.code, 'permission-denied');
  assert.equal(e.details.code, 'wrong-person');
});

test('no em or en dash in the module', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/cohort/onboarding.js', import.meta.url), 'utf8');
  assert.equal(new RegExp(`[${String.fromCharCode(0x2014, 0x2013)}]`).test(src), false);
});

// ---------- G19: the contracts with T02, T04, T12, T15, T16 ----------

test('G19 H2: a decision offer as T12 writes it (personId, no uid) can be confirmed and declined', async () => {
  const t12 = { cohortId: 'c1', trackId: 'technical', personId: 'alice', applicationId: 'a1', kind: 'decision', state: 'Sent', sentAt: NOW, expiresAt: NOW + 3 * 24 * HOUR, version: 1 };
  const { deps } = makeDeps({ 'offers/o1': t12, 'cohorts/c1': cohort() });
  assert.equal((await ob.confirmView(deps, ALICE, { offerId: 'o1' })).state, 'confirm');
  assert.equal((await ob.confirmPlace(deps, ALICE, { offerId: 'o1', slots: SLOTS, zone: HOME })).ok, true);
  const d = makeDeps({ 'offers/o1': t12, 'cohorts/c1': cohort() }).deps;
  assert.equal((await ob.declinePlace(d, ALICE, { offerId: 'o1', secondScreen: true })).ok, true);
});

test('G19 H7: every onboarding event names its cohort and passes events.js (confirm, hours, nudge, welcome, decline, leave)', async () => {
  const { deps, log } = makeDeps(seed({}, { lastOfferAt: NOW + 9 * 24 * HOUR }, { 'groups/g1': { memberUids: ['alice'] } }));
  await ob.confirmPlace(deps, ALICE, { offerId: 'o1', slots: SLOTS, zone: HOME });
  await ob.saveFreeHours(deps, ALICE, { cohortId: 'c1', slots: SLOTS, zone: HOME });
  await ob.jobs.welcome(deps, { offerId: 'o1', cohortId: 'c1', uid: 'alice' });
  deps.db.data.set('members/c1_alice', placed());
  await ob.jobs.leaveCommit(deps, { cohortId: 'c1', uid: 'alice', requestedAt: NOW });
  const n = makeDeps(seed());
  await ob.jobs.nudge(n.deps, { offerId: 'o1', kind: 'nudge', days: 2, version: 1 });
  await ob.jobs.declineCommit(n.deps, { offerId: 'o1', uid: 'alice', requestedAt: NOW });
  const all = [...log.events, ...n.log.events];
  assert.ok(all.length >= 7);
  assert.ok(all.every((e) => e.cohortId === 'c1'));
});

test('G19 H1: a cohort with no testMode field sends its emails in test mode (absent means on)', async () => {
  const { deps, log } = makeDeps(seed());
  assert.equal(cohort().testMode, undefined);
  await ob.jobs.nudge(deps, { offerId: 'o1', kind: 'nudge', days: 2, version: 1 });
  assert.equal(log.mail[0].testMode, true);
  const off = makeDeps(seed({}, { testMode: false }));
  await ob.jobs.nudge(off.deps, { offerId: 'o1', kind: 'nudge', days: 2, version: 1 });
  assert.equal(off.log.mail[0].testMode, false);
  const per = makeDeps(seed({}, { testMode: { all: false, 'auto.confirmNudges': true } }));
  await ob.jobs.nudge(per.deps, { offerId: 'o1', kind: 'nudge', days: 2, version: 1 });
  assert.equal(per.log.mail[0].testMode, true);
});

test('G19 M3: a nudge or welcome run twice queues one outbox row; a rolled back transaction queues none', async () => {
  const { deps, log } = makeDeps(seed({}, {}, { 'members/c1_alice': placed('Confirmed', null) }));
  await ob.jobs.nudge(deps, { offerId: 'o1', kind: 'nudge', days: 2, version: 1 });
  assert.deepEqual(await ob.jobs.nudge(deps, { offerId: 'o1', kind: 'nudge', days: 2, version: 1 }), { skipped: 'sent' });
  await ob.jobs.welcome(deps, { offerId: 'o1', cohortId: 'c1', uid: 'alice' });
  assert.deepEqual(await ob.jobs.welcome(deps, { offerId: 'o1', cohortId: 'c1', uid: 'alice' }), { skipped: 'sent' });
  assert.equal(log.mail.length, 2);
  const bad = makeDeps(seed());
  bad.deps.writeEvent = () => {
    throw new Error('event refused');
  };
  await assert.rejects(ob.jobs.nudge(bad.deps, { offerId: 'o1', kind: 'nudge', days: 2, version: 1 }), /event refused/);
  assert.equal(bad.log.mail.length, 0, 'no email without its event');
});

test('G19 L5: leaving again after an undone removal queues fresh calendar and waitlist jobs', async () => {
  const { deps, log } = makeDeps(seed({}, { lastOfferAt: NOW + 9 * 24 * HOUR }, { 'members/c1_alice': placed(), 'groups/g1': { memberUids: ['alice'] } }));
  await ob.jobs.leaveCommit(deps, { cohortId: 'c1', uid: 'alice', requestedAt: NOW });
  deps.db.data.set('members/c1_alice', placed());
  await ob.jobs.leaveCommit(deps, { cohortId: 'c1', uid: 'alice', requestedAt: NOW + HOUR });
  const keys = log.jobs.filter((j) => j.name === 'calendarRemoveGuest').map((j) => j.key);
  assert.equal(new Set(keys).size, 2);
});

test('G19 H4 and M7: with the real T16 undo service, decline holds, runs, and a leave undone then asked again goes through', async () => {
  const { deps, log } = makeDeps(seed({}, { lastOfferAt: NOW + 9 * 24 * HOUR }, { 'members/c1_alice': placed('Confirmed', null) }));
  const tasks = [];
  const undo = createUndoService({
    db: deps.db,
    scheduler: { enqueue: async (t) => tasks.push(t), cancel: async () => {} },
    writeEvent: deps.writeEvent,
    getSetting,
    executors: ob.undoExecutors(deps),
    now: () => new Date(deps.clock),
    log: { warn() {} },
  });
  deps.undo = undo;
  // decline: held, then run by the task
  const h = await ob.declinePlace(deps, ALICE, { offerId: 'o1', secondScreen: true });
  assert.match(h.undoId, /^u[0-9a-f]{40}$/);
  assert.equal(h.until, NOW + 10000);
  deps.clock += 10000;
  assert.equal((await undo.run({ holdId: h.undoId })).ran, true);
  assert.equal(deps.db.data.get('offers/o1').state, 'Declined');
  // leave, undo, leave again: the second leave runs
  const l1 = await ob.leaveCourse(deps, ALICE, { cohortId: 'c1', secondScreen: true });
  assert.deepEqual(await ob.undoOnboarding(deps, ALICE, { undoId: l1.undoId }), { ok: true });
  const l2 = await ob.leaveCourse(deps, ALICE, { cohortId: 'c1', secondScreen: true });
  assert.notEqual(l2.undoId, l1.undoId, 'a fresh hold, not the cancelled one');
  deps.clock += 10000;
  assert.equal((await undo.run({ holdId: l2.undoId })).ran, true);
  assert.equal(deps.db.data.get('members/c1_alice').status, 'Withdrew');
  assert.ok(log.events.every((e) => e.cohortId === 'c1'));
});

test('G19: T15 onConfirmed reads before the confirm writes, and its write runs after them', async () => {
  const { deps } = makeDeps(seed());
  const order = [];
  const run = deps.db.runTransaction.bind(deps.db);
  deps.db.runTransaction = (fn) =>
    run((tx) => {
      const spy = { ...tx, get: (r) => (order.push(`get ${r.path}`), tx.get(r)), set: (r, d, o) => (order.push('write'), tx.set(r, d, o)), update: (r, d) => (order.push('write'), tx.update(r, d)) };
      return fn(spy);
    });
  deps.hooks = {
    onConfirmed: async (tx, o) => {
      await tx.get(deps.db.doc(`waitlists/c1_technical/entries/${o.id}`));
      return () => order.push('hook write');
    },
  };
  await ob.confirmPlace(deps, ALICE, { offerId: 'o1', slots: SLOTS, zone: HOME });
  const firstWrite = order.indexOf('write');
  assert.ok(order.lastIndexOf('get waitlists/c1_technical/entries/o1') < firstWrite, 'every read before the first write');
  assert.ok(order.indexOf('hook write') > firstWrite);
});
