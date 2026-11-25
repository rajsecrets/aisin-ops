// The named test cast (firebase/scripts/cast/, TEST-BRIEF.md section 1) and its seeder (seed-cohort-cast.mjs): the
// people the brief lists, every story, every document against shared/schemas, groups and sessions that agree with
// the free hours and the zones, stories.md in step with the data, and a seeder that refuses anything but the local
// emulator with project demo-aisin. The start dates below are test fixtures only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildCast, emailOf, renderStories } from '../../firebase/scripts/cast/build.mjs';
import { PARTICIPANTS, ZONES } from '../../firebase/scripts/cast/people.mjs';
import { CAST_COLLECTIONS, DEMO_PROJECT, RefuseError, STORIES_PATH, guard, nextMonday, seedCast, validateCast } from '../../firebase/scripts/seed-cohort-cast.mjs';
import { memberId, requestDoc } from '../../shared/schemas/cohort.js';
import { applicationId } from '../../shared/schemas/application.js';
import { OPERATOR } from '../../shared/schemas/cohort-limits.js';
import { freeBlocks, fitsBlocks, parseSlotId, slotAt, zonedParts } from '../../shared/time.js';

const START = '2027-01-04'; // a Monday
const cast = buildCast({ firstWeekStart: START });
const docsIn = (c, coll) => c.docs.filter((d) => d.path.split('/')[0] === coll);
const doc = (path) => cast.docs.find((d) => d.path === path)?.data;
const person = (name) => cast.people.find((x) => x.name === name);
const parts = cast.people.filter((x) => x.role === 'participant');
const facs = cast.people.filter((x) => x.role === 'facilitator');
const GOOD_ENV = { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' };

function fakeDb() {
  const writes = [];
  return {
    writes,
    doc: (path) => ({ path }),
    batch: () => {
      const pending = [];
      return { set: (ref, data) => pending.push({ path: ref.path, data }), commit: async () => writes.push(...pending) };
    },
  };
}

test('the team is exactly the brief: admin, two operators with their powers, six facilitators', () => {
  const admin = cast.people.filter((x) => x.role === 'admin');
  assert.deepEqual(admin.map((x) => x.name), ['Aditya Raj']);
  assert.deepEqual(cast.people.filter((x) => x.role === 'operator').map((x) => x.name), ['Meera Iyer', 'Kabir Menon']);
  assert.deepEqual(facs.map((x) => x.name).sort(), ['Ananya Rao', 'Arjun Bose', 'Priya Das', 'Rohan Kulkarni', 'Sana Sheikh', 'Vikram Nair']);
  assert.equal(doc(`staff/${admin[0].uid}`).role, 'admin');
  const meera = doc(`staff/${person('Meera Iyer').uid}`);
  assert.deepEqual(Object.keys(meera.powers), ['cohort-2'], 'Meera: Cohort 2 only');
  assert.deepEqual(meera.powers['cohort-2'], OPERATOR.powers, 'Meera: every power');
  assert.deepEqual(doc(`staff/${person('Kabir Menon').uid}`).powers, { 'cohort-2': ['sessions', 'attendance'] });
  assert.match(person('Kabir Menon').plan.map((s) => s[1]).join(' '), /grant himself/);
});

test('facilitators: tracks, groups and zones as the brief says', () => {
  const f = (n) => person(n);
  assert.deepEqual([f('Ananya Rao').track, f('Ananya Rao').groups.length, f('Ananya Rao').zone], ['technical', 1, ZONES.IST]);
  assert.deepEqual([f('Priya Das').track, f('Priya Das').groups.length], ['technical', 2]);
  assert.deepEqual([f('Rohan Kulkarni').track, f('Rohan Kulkarni').zone], ['governance', ZONES.IST]);
  assert.deepEqual([f('Sana Sheikh').track, f('Sana Sheikh').zone], ['governance', ZONES.DXB]);
  assert.deepEqual([f('Arjun Bose').track, f('Arjun Bose').zone], ['technical', ZONES.LON]);
  assert.deepEqual(f('Vikram Nair').groups, [], 'Vikram is a substitute only');
  assert.equal(doc(`members/cohort-2_${f('Vikram Nair').uid}`).status, 'Pool');
});

test('48 participants in both tracks across six zones, mostly IST', () => {
  assert.equal(parts.length, 48);
  assert.equal(PARTICIPANTS.length, 48);
  assert.deepEqual([...new Set(parts.map((x) => x.track))].sort(), ['governance', 'technical']);
  assert.deepEqual([...new Set(parts.map((x) => x.zone))].sort(), Object.values(ZONES).sort());
  const ist = parts.filter((x) => x.zone === ZONES.IST).length;
  assert.ok(ist > 48 / 2, `mostly IST (${ist})`);
});

test('names: real looking and unique, a long one, a single one, accents; emails @example.test', () => {
  const names = cast.people.map((x) => x.name);
  assert.equal(new Set(names).size, names.length);
  assert.ok(names.some((n) => n.length >= 40), 'a long name');
  assert.ok(names.some((n) => !n.includes(' ')), 'a single name');
  assert.ok(names.filter((n) => /[^\x00-\x7f]/.test(n)).length >= 3, 'names with accents');
  const emails = cast.people.map((x) => x.email);
  assert.equal(new Set(emails).size, emails.length);
  for (const e of emails) assert.match(e, /^[a-z0-9.]+@example\.test$/);
  assert.equal(emailOf('Siobhán Ní Bhriain'), 'siobhan.ni.bhriain@example.test');
});

test('every story the brief lists is there, the right number of times', () => {
  const count = (s) => parts.filter((x) => x.story === s).length;
  const want = {
    decline: 2,
    leave: 1,
    waitlistAccept: 1,
    waitlistExpire: 1,
    waitlistDecline: 1,
    notPlaced: 1,
    lateJoiner: 1,
    switchWeek: 1,
    switchGroup: 1,
    switchTrack: 1,
    visitor: 1,
    atRisk: 1,
    removed: 1,
    correction: 1,
    onTheCall: 1,
  };
  for (const [s, n] of Object.entries(want)) assert.equal(count(s), n, s);
  const rest = parts.filter((x) => !want[x.story]);
  assert.ok(rest.length >= 25 && rest.every((x) => x.final === 'Certified'), 'the rest earn the certificate');
  assert.equal(person('Prateek Jain').final, 'Removed');
  assert.deepEqual(parts.filter((x) => x.final === 'Withdrew').map((x) => x.story).sort(), ['decline', 'decline', 'leave']);
  assert.deepEqual(parts.filter((x) => x.waitlist).map((x) => [x.waitlist, x.story]).sort(), [[1, 'waitlistAccept'], [2, 'waitlistExpire'], [3, 'waitlistDecline']]);
  assert.ok(person('Prateek Jain').plan.some(([, t]) => /Ask me first/.test(t)));
  assert.equal(doc('cohorts/cohort-2').settings.automations['auto.removeOutOfReach'], 'AskFirst');
});

test('every plan is in day order, and every day is inside the cohort', () => {
  const lastDay = 7 * doc('cohorts/cohort-2').sessionCount;
  for (const x of cast.people) {
    assert.ok(x.plan.length > 0, x.name);
    const days = x.plan.map(([d]) => d);
    assert.deepEqual(days, [...days].sort((a, b) => a - b), x.name);
    assert.ok(days.every((d) => Number.isInteger(d) && d >= -14 && d <= lastDay + 7), x.name);
    assert.ok(x.final, x.name);
  }
});

test('every document passes shared/schemas, in the cast collections only', async () => {
  assert.deepEqual(await validateCast(cast), []);
  for (const { path } of cast.docs) assert.ok(CAST_COLLECTIONS.includes(path.split('/')[0]), path);
  assert.equal(new Set(cast.docs.map((d) => d.path)).size, cast.docs.length, 'no path twice');
  for (const r of cast.expected.requests) {
    const res = requestDoc.safeParse(r.data);
    assert.ok(res.success, `${r.id}: ${JSON.stringify(res.error?.issues)}`);
  }
  assert.deepEqual(cast.expected.requests.map((r) => r.data.kind).sort(), ['notPlaced', 'substitute', 'switchGroup', 'switchTrack', 'switchWeek', 'switchWeek']);
});

test('ids follow the schema helpers: members, applications, sessions', () => {
  for (const { path, data } of docsIn(cast, 'members')) assert.equal(path, `members/${memberId(data.cohortId, data.uid)}`);
  for (const { path, data } of docsIn(cast, 'applications')) assert.equal(path, `applications/${applicationId(data.cohortId, data.userId, data.applyingAs)}`);
  for (const { path, data } of docsIn(cast, 'sessions')) assert.equal(path, `sessions/${data.groupId}-s${data.number}`);
  for (const { path, data } of docsIn(cast, 'waitlists')) assert.ok(doc(`applications/${data.applicationId}`) && path.endsWith(data.applicationId));
});

test('groups agree with the members: track, size, capacity, facilitators', () => {
  const members = docsIn(cast, 'members').map((d) => d.data);
  for (const { path, data: g } of docsIn(cast, 'groups')) {
    const id = path.split('/')[1];
    const inIt = members.filter((m) => m.role === 'participant' && m.groupId === id).map((m) => m.uid).sort();
    assert.deepEqual([...g.memberUids].sort(), inIt, id);
    assert.ok(g.memberUids.length <= g.capacity, id);
    for (const m of members.filter((x) => g.memberUids.includes(x.uid))) assert.equal(m.trackId, g.trackId, id);
    for (const f of g.facilitatorUids) assert.equal(members.find((m) => m.uid === f).trackId, g.trackId);
  }
  const gov = docsIn(cast, 'groups').filter((d) => d.data.trackId === 'governance');
  assert.ok(gov.every((d) => d.data.capacity === 7), 'governance groups use the track override');
  assert.equal(members.filter((m) => m.role === 'participant' && m.status === 'Placed').length, 43);
  assert.deepEqual(members.filter((m) => m.status === 'NotPlaced').map((m) => m.uid), [person('Muhammad Haziq bin Rahman').uid]);
  for (const n of ['Tenzin Dolma', 'Brian Kiprotich', 'Emily Zhang', 'Wanjiru Kamau']) assert.equal(doc(`members/cohort-2_${person(n).uid}`), undefined, n);
});

test('free hours fit the group time in each person\'s zone; the Not placed person has no block long enough', () => {
  const L = doc('cohorts/cohort-2').sessionLengthMin;
  const firstSession = (gid) => doc(`sessions/${gid}-s1`).startsAt.getTime();
  for (const { data: m } of docsIn(cast, 'members')) {
    const blocks = freeBlocks(m.availability, m.tz, START, 2);
    if (m.groupId) assert.ok(fitsBlocks(blocks, firstSession(m.groupId), L), `${m.uid} fits ${m.groupId}`);
    if (m.status === 'NotPlaced') assert.ok(blocks.every((b) => b.end - b.start < L * 60000), 'too short');
  }
  for (const x of cast.people.filter((y) => y.plannedAvailability)) {
    assert.ok(fitsBlocks(freeBlocks(x.plannedAvailability, x.zone, START, 2), firstSession(`cohort-2-${x.joins}`), L), x.name);
  }
  // Priya's two groups never overlap
  const pri = docsIn(cast, 'groups').filter((d) => d.data.facilitatorUids.includes(person('Priya Das').uid));
  assert.equal(pri.length, 2);
  assert.notEqual(pri[0].data.schedule.weekday, pri[1].data.schedule.weekday);
});

test('sessions: one a week per group, at the local time the group was set in', () => {
  const N = doc('cohorts/cohort-2').sessionCount;
  for (const { path, data: g } of docsIn(cast, 'groups')) {
    const id = path.split('/')[1];
    const ss = docsIn(cast, 'sessions').filter((d) => d.data.groupId === id).map((d) => d.data).sort((a, b) => a.number - b.number);
    assert.equal(ss.length, N, id);
    for (const s of ss) {
      const slot = parseSlotId(slotAt(s.startsAt.getTime(), g.schedule.tz));
      assert.equal(slot.index % 48, parseSlotId(`mon-${g.schedule.startLocal}`).index, `${id} ${s.number} local start`);
      assert.equal(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].indexOf(slot.weekday), g.schedule.weekday);
      assert.ok(s.checkInDeadlineAt > s.startsAt);
      assert.equal(s.status, 'Scheduled');
    }
    for (let k = 1; k < ss.length; k++) {
      const days = (ss[k].startsAt - ss[k - 1].startsAt) / 86400000;
      assert.ok(days > 6.9 && days < 7.1, `${id} weekly`);
    }
  }
  // Arjun's group is set in London time: 15:00 there whatever IST shows
  const d1 = doc('sessions/cohort-2-tech-d-s1').startsAt.getTime();
  assert.equal(zonedParts(d1, ZONES.LON).hour, 15);
});

test('no date is built in: the cast follows the start date and the cohort id', () => {
  const later = buildCast({ firstWeekStart: '2027-01-11', cohortId: 'cohort-9', otherCohortId: 'cohort-10' });
  const a = doc('sessions/cohort-2-tech-a-s1').startsAt.getTime();
  const b = later.docs.find((d) => d.path === 'sessions/cohort-9-tech-a-s1').data.startsAt.getTime();
  assert.equal(b - a, 7 * 86400000);
  assert.ok(later.docs.every((d) => !d.path.includes('cohort-2')));
  assert.deepEqual(Object.keys(later.docs.find((d) => d.path === `staff/${person('Meera Iyer').uid}`).data.powers), ['cohort-9']);
  assert.deepEqual(JSON.stringify(buildCast({ firstWeekStart: START }).docs), JSON.stringify(cast.docs), 'same input, same cast');
  assert.throws(() => buildCast({ firstWeekStart: '2027-01-05' }), /Monday/);
  assert.throws(() => buildCast({}), /YYYY-MM-DD/);
  assert.equal(new Date(`${nextMonday(Date.parse('2027-01-01T06:00:00Z'))}T00:00:00Z`).getUTCDay(), 1);
});

test('stories.md has one line per person and matches people.mjs', () => {
  const text = readFileSync(STORIES_PATH, 'utf8');
  assert.equal(text, renderStories(cast), 'run: node firebase/scripts/seed-cohort-cast.mjs --stories');
  for (const x of cast.people) assert.equal(text.split('\n').filter((l) => l.startsWith(`- **${x.name}**`)).length, 1, x.name);
});

test('no em or en dashes in the cast files', () => {
  const files = ['../../firebase/scripts/cast/people.mjs', '../../firebase/scripts/cast/build.mjs', '../../firebase/scripts/cast/stories.md', '../../firebase/scripts/seed-cohort-cast.mjs'];
  for (const f of files) assert.doesNotMatch(readFileSync(fileURLToPath(new URL(f, import.meta.url)), 'utf8'), /[—–]/, f);
});

test('guard: refuses without the emulator, a non-local host or another project', () => {
  assert.throws(() => guard({}, DEMO_PROJECT), RefuseError);
  assert.throws(() => guard({ FIRESTORE_EMULATOR_HOST: 'firestore.googleapis.com:443' }, DEMO_PROJECT), RefuseError);
  assert.throws(() => guard({ FIRESTORE_EMULATOR_HOST: '10.0.0.5:8080' }, DEMO_PROJECT), RefuseError);
  assert.throws(() => guard(GOOD_ENV, 'aisafetyindia-nov2026'), RefuseError);
  assert.throws(() => guard({ ...GOOD_ENV, GCLOUD_PROJECT: 'aisafetyindia-nov2026' }, DEMO_PROJECT), RefuseError);
  assert.throws(() => guard({ ...GOOD_ENV, FIREBASE_AUTH_EMULATOR_HOST: 'identitytoolkit.googleapis.com:443' }, DEMO_PROJECT), RefuseError);
  assert.deepEqual(guard(GOOD_ENV, DEMO_PROJECT), { host: '127.0.0.1:8080', projectId: DEMO_PROJECT, withAuth: false });
  assert.equal(guard({ FIRESTORE_EMULATOR_HOST: 'localhost:8080', FIREBASE_AUTH_EMULATOR_HOST: '[::1]:9099' }).withAuth, true);
});

test('seedCast writes nothing when the guard refuses, and everything when it passes', async () => {
  const bad = fakeDb();
  await assert.rejects(seedCast({ db: bad, cast, env: {} }), RefuseError);
  await assert.rejects(seedCast({ db: bad, cast, env: GOOD_ENV, projectId: 'aisafetyindia-nov2026' }), RefuseError);
  assert.equal(bad.writes.length, 0);

  const good = fakeDb();
  const r = await seedCast({ db: good, cast, env: GOOD_ENV });
  assert.equal(r.written, cast.docs.length);
  assert.deepEqual(good.writes.map((w) => w.path), cast.docs.map((d) => d.path));
  assert.equal(r.accounts, 0, 'no auth emulator: no accounts');
});

test('seedCast makes the sign-in accounts only with the auth emulator, and the admin claim', async () => {
  const made = [];
  const claims = {};
  const auth = { createUser: async (u) => made.push(u), updateUser: async () => {}, setCustomUserClaims: async (uid, c) => (claims[uid] = c) };
  const r = await seedCast({ db: fakeDb(), auth, cast, env: { ...GOOD_ENV, FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099' } });
  assert.equal(r.accounts, cast.people.length);
  assert.ok(made.every((u) => u.email.endsWith('@example.test') && u.emailVerified));
  // 2-step for the team (team.js defaultTwoStep reads token.passkey), admin on top for the admin
  assert.deepEqual(claims, { [person('Aditya Raj').uid]: { admin: true, passkey: true }, [person('Meera Iyer').uid]: { passkey: true }, [person('Kabir Menon').uid]: { passkey: true } });
});

test('the seeder loads firebase-admin only after the guard (no static import)', () => {
  const src = readFileSync(fileURLToPath(new URL('../../firebase/scripts/seed-cohort-cast.mjs', import.meta.url)), 'utf8');
  assert.doesNotMatch(src, /^import .*firebase-admin/m);
  const build = readFileSync(fileURLToPath(new URL('../../firebase/scripts/cast/build.mjs', import.meta.url)), 'utf8');
  assert.doesNotMatch(build, /firebase-admin|from 'zod'/, 'the cast is pure data');
});
