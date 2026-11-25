// Times and groups (T18): sample data and a fake API for ?mock=1 and the tests. Fictional people only, nothing is
// written anywhere. States: '' (suggested), 'published' (Technical published), 'empty' (no suggestion yet), 'early'
// (before the confirm deadline), 'clashes' (a person and a facilitator who are not free). Dates are never fixed: the sample cohort starts on the Monday after `now`, so the page reads the
// same every day. The suggestion is the server's suggestion run (E19) through the same
// shared/logic/grouping.js the server uses.
//
//   mockData({ now, state })   the same shape the live API's load() returns (see groups.api.js)
//   mockApi(data)              the live API's interface, in memory

import { addDaysToDate, atLocalTime, localDate, toInstant, zonedParts, WEEKDAYS } from '../../../../shared/time.js';
import { suggestGroups } from '../../../../shared/logic/grouping.js';
import { closestGroup, makeCtx, numbersFor, prepFor } from './groups.model.js';

// sample data, not code: the home zone of the fictional cohort
const HOME = 'Asia/Kolkata';
const DAY = 24 * 3600 * 1000;

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST = ['Aarav', 'Diya', 'Tanvi', 'Harsh', 'Lakshmi', 'Om', 'Yash', 'Neha', 'Kiran', 'Qadir', 'Zoya', 'Uday', 'Gauri', 'Arjun', 'Bhavna', 'Sana', 'Wasim', 'Esha', 'Manav', 'Pooja', 'Chetan', 'Xavier', 'Ira', 'Farah', 'Rohan', 'Jaya', 'Vikram', 'Leela', 'Imran', 'Ananya', 'Dev', 'Mira', 'Nikhil', 'Ruhi', 'Tariq', 'Uma', 'Kabir', 'Meghna', 'Sid', 'Avni', 'Hamza', 'Isha'];
const LAST = ['Kapoor', 'Nair', 'Bose', 'Rao', 'Menon', 'Sethi', 'Kulkarni', 'Joshi', 'Gill', 'Ahmed', 'Patel', 'Chandra', 'Verma', 'Mehta', 'Bhatt', 'Khan', 'Shah', 'Iyer', 'Das', 'Pillai', 'Saxena', 'Dsouza', 'Reddy', 'Qureshi', 'Malik', 'Sen', 'Roy', 'Singh', 'Ali', 'Mishra', 'Dutta', 'Bajaj', 'Arora', 'Hegde', 'Rizvi', 'Tiwari', 'Sharma', 'Rao', 'Paul', 'Gupta', 'Lodhi', 'Kaur'];
const ZONES = ['Asia/Kolkata', 'Asia/Kolkata', 'Asia/Kolkata', 'Asia/Kolkata', 'Asia/Kolkata', 'Asia/Kolkata', 'Asia/Karachi', 'Europe/London', 'Asia/Dubai', 'America/New_York'];
const pad = (n) => String(n).padStart(2, '0');

// The free half hours someone in `zone` marks for a home evening (or weekend morning) block, as their own slot ids
function slotsFor(zone, homeBlocks, monday) {
  const out = new Set();
  for (const [day, from, to] of homeBlocks) {
    for (let m = from; m < to; m += 30) {
      const t = atLocalTime(addDaysToDate(monday, day), `${pad(Math.floor(m / 60))}:${pad(m % 60)}`, HOME);
      const p = zonedParts(t, zone);
      out.add(`${p.weekday}-${pad(p.hour)}:${pad(p.minute - (p.minute % 30))}`);
    }
  }
  return [...out];
}

const EVENINGS = [
  [1, 19 * 60, 21 * 60 + 30],
  [2, 19 * 60 + 30, 22 * 60],
  [3, 19 * 60, 22 * 60],
  [0, 18 * 60, 20 * 60],
  [4, 19 * 60, 21 * 60],
  [5, 10 * 60, 13 * 60],
  [6, 10 * 60 + 30, 13 * 60],
];

export function mockData({ now = Date.now(), state = '' } = {}) {
  const r = rng(20261103);
  const n = toInstant(now);
  // next Monday 00:00 home, at least 3 days on
  const d0 = localDate(n + 3 * DAY, HOME);
  const wd = WEEKDAYS.indexOf(zonedParts(atLocalTime(d0, '12:00', HOME), HOME).weekday);
  const monday = addDaysToDate(d0, (7 - wd) % 7);
  const firstWeekStart = atLocalTime(monday, '00:00', HOME);
  const cohort = {
    id: 'sample-cohort',
    name: 'Sample cohort',
    system: 'v2',
    tracks: [
      { id: 'tech', name: 'Technical AI Safety' },
      { id: 'gov', name: 'AI Governance', overrides: { groupMin: 6, groupTarget: 6, groupMax: 7 } },
    ],
    sessionLengthMin: 120,
    sessionCount: 6,
    settings: { windows: {}, automations: {} },
  };
  const people = [];
  let k = 0;
  const add = (role, trackId, extra = {}) => {
    const name = `${FIRST[k % FIRST.length]} ${LAST[(k * 7) % LAST.length]}`;
    const zone = role === 'facilitator' ? HOME : ZONES[Math.floor(r() * ZONES.length)];
    const blocks = EVENINGS.filter(() => r() < 0.45);
    if (!blocks.length) blocks.push(EVENINGS[Math.floor(r() * 3)]);
    if (role === 'facilitator') blocks.push(EVENINGS[1], EVENINGS[2], EVENINGS[5]);
    people.push({ uid: `u${pad(k)}`, name, role, trackId, status: 'Confirmed', tz: zone, availability: slotsFor(zone, blocks, monday), ...extra });
    k++;
  };
  for (let i = 0; i < 24; i++) add('participant', 'tech');
  for (let i = 0; i < 18; i++) add('participant', 'gov');
  for (let i = 0; i < 4; i++) add('facilitator', 'tech', { maxGroups: i === 0 ? 2 : 1 });
  for (let i = 0; i < 3; i++) add('facilitator', 'gov', { maxGroups: 1 });
  // two people with hours no group can use
  people[22].availability = slotsFor(people[22].tz, [[6, 7 * 60, 8 * 60 + 30]], monday);
  people[23].availability = slotsFor(people[23].tz, [[0, 13 * 60, 14 * 60]], monday);

  const data = {
    cohort,
    homeZone: HOME,
    anchors: { firstWeekStart, confirmDeadlineAt: n - DAY, publishAt: n + 2 * DAY },
    now: n,
    me: { uid: 'me', name: 'Kavya Rao', zone: 'Europe/London', admin: true, powers: [] },
    testMode: true,
    people,
    groups: [],
  };
  const ctx = makeCtx(data);
  for (const t of cohort.tracks) suggest(data, ctx, t.id);
  // one facilitator on a second group that clashes, so the screen shows a clash at once
  if (state === 'clashes') {
    const tech = data.groups.filter((g) => g.trackId === 'tech');
    const a = tech[0];
    const b = tech.find((g) => g !== a && g.facilitatorUids.length < 2);
    if (a && b) b.facilitatorUids.push(a.facilitatorUids[0]);
    const np = data.people.find((p) => p.uid === 'u22');
    if (a && np) a.memberUids.push(np.uid);
  }
  if (state === 'published') for (const g of data.groups) if (g.trackId === 'tech') g.status = 'Published';
  if (state === 'empty') {
    data.groups = [];
  }
  if (state === 'early') data.anchors.confirmDeadlineAt = n + DAY;
  return data;
}

// The suggestion run (E19) as the server does it: grouping.suggestGroups per track, kept as Suggested groups
function suggest(data, ctx, trackId) {
  const num = numbersFor(data.cohort, trackId);
  const used = new Set(data.groups.map((g) => g.name.replace(/^Group /, '')));
  const res = suggestGroups(prepFor(ctx, trackId), num);
  let n = 0;
  const label = () => {
    for (;;) {
      const l = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[n++];
      if (!used.has(l)) return l;
    }
  };
  for (const g of res.groups) {
    const l = label();
    data.groups.push({
      id: `g-${trackId}-${l.toLowerCase()}`,
      trackId,
      name: `Group ${l}`,
      status: 'Suggested',
      facilitatorUids: [...g.facilitatorIds],
      memberUids: [...g.memberIds],
      capacity: num.groupMax,
      schedule: g.schedule,
      version: 1,
    });
  }
}

// The live API's interface (groups.api.js), in memory. Every write bumps the group's version and refuses a stale one.
export function mockApi(data) {
  const db = structuredClone(data);
  const log = [];
  let undoTok = 0;
  const undos = new Map();
  const wait = () => new Promise((res) => setTimeout(res, 120));
  return {
    log,
    async load() {
      await wait();
      return structuredClone(db);
    },
    async saveGroups({ changes }) {
      await wait();
      for (const c of changes) {
        const g = db.groups.find((x) => x.id === c.groupId);
        if (!g) throw Object.assign(new Error('unknown group'), { code: 'not-found' });
        if (g.version !== c.version) throw Object.assign(new Error('Already changed by someone else'), { code: 'aborted' });
      }
      for (const c of changes) {
        const g = db.groups.find((x) => x.id === c.groupId);
        g.memberUids = [...c.memberUids];
        g.facilitatorUids = [...c.facilitatorUids];
        g.version++;
      }
      log.push({ type: 'groups.edit', changes });
      return { versions: Object.fromEntries(changes.map((c) => [c.groupId, db.groups.find((x) => x.id === c.groupId).version])) };
    },
    async suggestAgain({ trackId }) {
      await wait();
      db.groups = db.groups.filter((g) => g.trackId !== trackId || g.status !== 'Suggested');
      suggest(db, makeCtx(db), trackId);
      log.push({ type: 'groups.suggest', trackId });
      return structuredClone(db);
    },
    async publish({ trackId, typedTrackName, sizesConfirmed, clashesConfirmed }) {
      await wait();
      const ids = db.groups.filter((g) => g.trackId === trackId && g.status === 'Suggested').map((g) => g.id);
      for (const g of db.groups) if (ids.includes(g.id)) g.status = 'Published';
      const token = `undo-${++undoTok}`;
      undos.set(token, ids);
      log.push({ type: 'groups.publish', trackId, typedTrackName, sizesConfirmed, clashesConfirmed });
      return { undoToken: token, seconds: 10 };
    },
    async undo({ undoToken }) {
      await wait();
      const ids = undos.get(undoToken) || [];
      for (const g of db.groups) if (ids.includes(g.id)) g.status = 'Suggested';
      undos.delete(undoToken);
      log.push({ type: 'groups.publishUndone', undoToken });
      return { ok: true };
    },
    async notPlaced({ uid, action, groupId }) {
      await wait();
      if (action === 'closest') {
        const p = db.people.find((x) => x.uid === uid);
        const g = groupId ? db.groups.find((x) => x.id === groupId) : null;
        const c = !g && p ? closestGroup(p, db, makeCtx(db)) : null;
        const target = g || (c?.groupId ? db.groups.find((x) => x.id === c.groupId) : null);
        if (target) {
          target.memberUids.push(uid);
          target.version++;
        }
      }
      log.push({ type: `notPlaced.${action}`, uid, groupId });
      return { ok: true };
    },
  };
}
