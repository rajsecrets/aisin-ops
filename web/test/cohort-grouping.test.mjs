// shared/logic/grouping.js (LOGIC 5.4, E19, E23): heat map counts, best times, suggested groups by track and
// unbroken blocks, facilitator clash avoidance, seats and visitors. The dates below are test fixtures only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../../shared/logic/grouping.js';
import { slotId, WEEKDAYS } from '../../shared/time.js';

const IN = 'Asia/Kolkata';
const UK = 'Europe/London';
const WINTER = '2026-12-13T18:30:00Z'; // Monday 14 Dec 2026, 00:00 IST
const ACROSS_DST = '2027-03-14T18:30:00Z'; // Monday 15 Mar 2027, 00:00 IST; UK clocks go forward Sun 28 Mar

// half hours from..to (to not included) on a weekday
function hours(day, from, to) {
  const out = [];
  const m = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
  for (let t = m(from); t < m(to); t += 30) out.push(slotId(day, `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`));
  return out;
}
const P = (id, slots, extra = {}) => ({ id, role: 'participant', trackId: 'tech', zone: IN, slots, ...extra });
const F = (id, slots, extra = {}) => ({ id, role: 'facilitator', trackId: 'tech', zone: IN, slots, ...extra });
const TECH = { groupMin: 6, groupTarget: 8, groupMax: 8, facilitatorsPerGroup: 1 };
const GOV = { groupMin: 6, groupTarget: 6, groupMax: 7, facilitatorsPerGroup: 1 };
const base = (people, extra = {}) => G.prepareTrack({ trackId: 'tech', firstWeekStart: WINTER, homeZone: IN, sessionCount: 6, sessionMinutes: 120, people, ...extra });
const ids = (prefix, n) => Array.from({ length: n }, (_, i) => `${prefix}${String(i + 1).padStart(2, '0')}`);

test('sizes come from the settings: track override > cohort > default', () => {
  const d = G.trackSizes({}, 'tech');
  assert.equal(d.sessionCount, 6);
  assert.equal(d.sessionMinutes, 120);
  assert.deepEqual([d.groupMin, d.groupTarget, d.groupMax, d.visitorCap], [6, 8, 8, 2]);
  const gov = G.trackSizes({ tracks: [{ id: 'gov', overrides: { groupTarget: 6, groupMax: 7 } }] }, 'gov');
  assert.deepEqual([gov.groupMin, gov.groupTarget, gov.groupMax], [6, 6, 7]);
});

test('heat map: an IST and a London person free at the same UTC moment count together, in the team zone', () => {
  const ctx = base([P('a', hours('tue', '19:00', '21:00')), P('b', hours('tue', '13:30', '15:30'), { zone: UK }), F('f', hours('tue', '18:00', '22:00'))]);
  const heat = G.heatMap(ctx);
  assert.equal(heat.length, 336);
  const at = (s) => heat.find((h) => h.slot === s);
  assert.deepEqual(at('tue-19:00').canStart, { participants: 2, facilitators: 1 });
  assert.deepEqual(at('tue-20:30').free, { participants: 2, facilitators: 1 });
  assert.deepEqual(at('tue-20:30').canStart, { participants: 0, facilitators: 0 });
  assert.deepEqual(at('tue-18:00').free, { participants: 0, facilitators: 1 });
  // the same map in London time: 7:00 pm IST is 1:30 pm GMT in December
  const uk = G.heatMap(ctx, { zone: UK });
  assert.equal(uk.find((h) => h.slot === 'tue-13:30').canStart.participants, 2);
});

test('a block shorter than one session is kept as Too short and never used', () => {
  const ctx = base([P('short', hours('wed', '19:00', '20:30')), P('ok', hours('wed', '19:00', '21:00')), P('none', [])]);
  const by = Object.fromEntries(ctx.people.map((p) => [p.id, p.reason]));
  assert.deepEqual(by, { short: 'tooShort', ok: null, none: 'noHours' });
  const heat = G.heatMap(ctx);
  assert.equal(heat.find((h) => h.slot === 'wed-19:00').canStart.participants, 1);
  assert.equal(heat.find((h) => h.slot === 'wed-19:00').free.participants, 1, 'a Too short block is not counted as free');
  assert.equal(ctx.people.find((p) => p.id === 'short').tooShort.length > 0, true);
});

test('two short blocks side by side are one unbroken block; a gap breaks it', () => {
  const joined = base([P('a', [...hours('thu', '19:00', '20:00'), ...hours('thu', '20:00', '21:00')])]);
  assert.equal(joined.people[0].reason, null);
  const gap = base([P('a', [...hours('thu', '19:00', '20:00'), ...hours('thu', '20:30', '21:30')])]);
  assert.equal(gap.people[0].reason, 'tooShort');
});

test('Sunday night runs into Monday morning', () => {
  const ctx = base([P('a', [...hours('sun', '23:00', '23:59'), ...hours('mon', '00:00', '01:00')])]);
  assert.equal(ctx.people[0].reason, null);
  assert.ok(ctx.free.get('a').has(ctx.candidates.find((c) => c.slot === 'sun-23:00').index));
});

test('clock change: a London block that fits 7 pm IST in March no longer fits after UK clocks go forward', () => {
  const people = [P('uk', hours('tue', '13:30', '15:30'), { zone: UK }), P('in', hours('tue', '19:00', '21:00'))];
  const ctx = G.prepareTrack({ trackId: 'tech', firstWeekStart: ACROSS_DST, homeZone: IN, sessionCount: 6, sessionMinutes: 120, people });
  const tue19 = ctx.candidates.find((c) => c.slot === 'tue-19:00').index;
  assert.ok(ctx.free.get('in').has(tue19));
  assert.ok(!ctx.free.get('uk').has(tue19), 'after 28 Mar, 1:30 pm BST is 6:00 pm IST');
  assert.equal(G.heatMap(ctx).find((h) => h.slot === 'tue-19:00').canStart.participants, 1);
  const changes = G.clockChanges([UK, IN, UK], ctx.rangeStart, ctx.rangeEnd);
  assert.deepEqual(changes, [{ zone: UK, at: Date.parse('2027-03-28T01:00:00Z'), before: 0, after: 60, direction: 'forward' }]);
  assert.deepEqual(G.clockChanges([IN], ctx.rangeStart, ctx.rangeEnd), []);
});

test('best times: ranked by how many can come, then by a facilitator being free', () => {
  const ctx = base([
    ...ids('p', 5).map((id) => P(id, [...hours('mon', '19:00', '21:00'), ...hours('wed', '19:00', '21:00')])),
    P('p06', hours('wed', '19:00', '21:00')),
    F('f1', hours('mon', '19:00', '21:00')),
  ]);
  const best = G.bestTimes(ctx, { limit: 3 });
  assert.equal(best[0].slot, 'wed-19:00');
  assert.equal(best[0].participants, 6);
  assert.equal(best[0].facilitators, 0);
  assert.equal(best[1].slot, 'mon-19:00');
  assert.deepEqual(best[1].facilitatorIds, ['f1']);
  // equal counts: the time with a facilitator free comes first
  const tie = base([...ids('p', 3).map((id) => P(id, [...hours('mon', '19:00', '21:00'), ...hours('wed', '19:00', '21:00')])), F('f1', hours('wed', '19:00', '21:00'))]);
  assert.equal(G.bestTimes(tie)[0].slot, 'wed-19:00');
});

test('suggested groups: 16 people at two times become two full groups, each with a free facilitator', () => {
  const people = [
    ...ids('a', 8).map((id) => P(id, hours('mon', '19:00', '21:00'))),
    ...ids('b', 8).map((id) => P(id, hours('thu', '18:00', '20:00'))),
    F('f1', [...hours('mon', '18:00', '22:00'), ...hours('thu', '18:00', '22:00')]),
    F('f2', hours('thu', '17:00', '21:00')),
  ];
  const { groups, notPlaced, poolFacilitators, problems } = G.suggestGroups(base(people), TECH);
  assert.equal(groups.length, 2);
  assert.deepEqual(notPlaced, []);
  assert.deepEqual(problems, []);
  assert.deepEqual(poolFacilitators, []);
  const mon = groups.find((g) => g.slot === 'mon-19:00');
  const thu = groups.find((g) => g.slot === 'thu-18:00');
  assert.deepEqual(mon.memberIds, ids('a', 8));
  assert.deepEqual(thu.memberIds, ids('b', 8));
  // f2 can only do Thursday, so f1 (free for both) must lead Monday
  assert.deepEqual(mon.facilitatorIds, ['f1']);
  assert.deepEqual(thu.facilitatorIds, ['f2']);
  assert.deepEqual(mon.schedule, { weekday: 0, startLocal: '19:00', tz: IN, durationMin: 120 });
  assert.equal(mon.size, 8);
  assert.equal(mon.seatsLeft, 0);
  assert.deepEqual(groups.map((g) => g.label).sort(), ['A', 'B']);
  for (const g of groups) assert.ok(G.checkGroup(base(people), g, TECH, groups).ok);
});

test('Governance: filled to the target of 6, the 7th seat stays for the Not placed flow', () => {
  const people = [...ids('g', 7).map((id) => P(id, hours('sat', '10:00', '12:00'))), F('f1', hours('sat', '09:00', '13:00'))];
  const ctx = base(people);
  const { groups, notPlaced } = G.suggestGroups(ctx, GOV);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].size, 6);
  assert.equal(groups[0].seatsLeft, 1);
  assert.deepEqual(notPlaced, [{ id: 'g07', reason: 'seatAvailable', options: ['A'] }]);
  const opts = G.notPlacedOptions(ctx, 'g07', groups, GOV);
  assert.deepEqual(opts.fitting.map((o) => [o.key, o.slot, o.seatsLeft]), [['A', 'sat-10:00', 1]]);
});

test('the most constrained people are placed first; leftovers fill groups below the target', () => {
  // 6 can only do Monday, 4 can do Monday or Friday, 2 only Friday: one group of 8 is not possible for all, so
  // Monday takes the 6 Monday-only people first, Friday gets the flexible ones
  const people = [
    ...ids('m', 6).map((id) => P(id, hours('mon', '19:00', '21:00'))),
    ...ids('x', 4).map((id) => P(id, [...hours('mon', '19:00', '21:00'), ...hours('fri', '19:00', '21:00')])),
    ...ids('f', 2).map((id) => P(id, hours('fri', '19:00', '21:00'))),
    F('fa', hours('mon', '19:00', '21:00')),
    F('fb', hours('fri', '19:00', '21:00')),
  ];
  const { groups, notPlaced } = G.suggestGroups(base(people), TECH);
  assert.deepEqual(notPlaced, []);
  const mon = groups.find((g) => g.slot === 'mon-19:00');
  const fri = groups.find((g) => g.slot === 'fri-19:00');
  for (const id of ids('m', 6)) assert.ok(mon.memberIds.includes(id));
  for (const id of ids('f', 2)) assert.ok(fri.memberIds.includes(id));
  assert.equal(mon.size + fri.size, 12);
  assert.ok(fri.size >= 6 && mon.size >= 6);
});

test('a facilitator with maxGroups 2 leads two groups whose times never overlap (I8)', () => {
  const people = [
    ...ids('a', 6).map((id) => P(id, hours('tue', '19:00', '21:00'))),
    ...ids('b', 6).map((id) => P(id, hours('tue', '20:00', '22:00'))),
    ...ids('c', 6).map((id) => P(id, hours('sat', '10:00', '12:00'))),
    F('solo', [...hours('tue', '19:00', '22:00'), ...hours('sat', '10:00', '12:00')], { maxGroups: 2 }),
  ];
  const { groups, notPlaced, problems } = G.suggestGroups(base(people), TECH);
  assert.equal(groups.length, 2, 'Tuesday 7 pm and 8 pm overlap, so only one of them gets the facilitator');
  assert.ok(groups.every((g) => g.facilitatorIds[0] === 'solo'));
  assert.ok(groups.some((g) => g.slot === 'sat-10:00'));
  assert.equal(notPlaced.length, 6);
  assert.ok(notPlaced.every((n) => n.reason === 'noGroupFits'));
  assert.equal(problems[0].kind, 'needsFacilitator');
  assert.equal(problems[0].count, 6);
});

test('maxGroups 1 is the default: the second group waits for another facilitator', () => {
  const people = [...ids('a', 6).map((id) => P(id, hours('tue', '19:00', '21:00'))), ...ids('c', 6).map((id) => P(id, hours('sat', '10:00', '12:00'))), F('solo', [...hours('tue', '19:00', '21:00'), ...hours('sat', '10:00', '12:00')])];
  const { groups, problems } = G.suggestGroups(base(people), TECH);
  assert.equal(groups.length, 1);
  assert.equal(problems[0].kind, 'needsFacilitator');
});

test('co-facilitators up to facilitatorsPerGroup, then the rest stay in the pool', () => {
  const people = [...ids('a', 8).map((id) => P(id, hours('mon', '19:00', '21:00'))), F('f1', hours('mon', '19:00', '21:00')), F('f2', hours('mon', '19:00', '21:00')), F('f3', hours('mon', '19:00', '21:00')), F('f4', hours('wed', '19:00', '21:00'))];
  const two = G.suggestGroups(base(people), { ...TECH, facilitatorsPerGroup: 2 });
  assert.deepEqual(two.groups[0].facilitatorIds, ['f1', 'f2']);
  assert.deepEqual(two.poolFacilitators, ['f3', 'f4']);
  const one = G.suggestGroups(base(people), TECH);
  assert.deepEqual(one.groups[0].facilitatorIds, ['f1']);
});

test('groups are one track only: other tracks are left out of the run', () => {
  const people = [...ids('a', 6).map((id) => P(id, hours('mon', '19:00', '21:00'))), P('gov1', hours('mon', '19:00', '21:00'), { trackId: 'gov' }), F('fg', hours('mon', '19:00', '21:00'), { trackId: 'gov' }), F('ft', hours('mon', '19:00', '21:00'))];
  const ctx = base(people);
  assert.ok(!ctx.people.some((p) => p.id === 'gov1' || p.id === 'fg'));
  const { groups } = G.suggestGroups(ctx, TECH);
  assert.deepEqual(groups[0].memberIds, ids('a', 6));
  assert.deepEqual(groups[0].facilitatorIds, ['ft']);
  assert.equal(G.notPlacedOptions(ctx, 'gov1', groups, TECH).reason, 'otherTrack');
});

test('fewer people than groupMin at any time: nobody is grouped, everyone is Not placed with a reason', () => {
  const people = [...ids('a', 5).map((id) => P(id, hours('mon', '19:00', '21:00'))), P('night', hours('wed', '19:00', '20:00')), F('f', hours('mon', '19:00', '21:00'))];
  const { groups, notPlaced } = G.suggestGroups(base(people), TECH);
  assert.deepEqual(groups, []);
  assert.equal(notPlaced.length, 6);
  assert.equal(notPlaced.find((n) => n.id === 'night').reason, 'tooShort');
});

test('no facilitators at all is a problem for the team', () => {
  const { groups, problems } = G.suggestGroups(base(ids('a', 6).map((id) => P(id, hours('mon', '19:00', '21:00')))), TECH);
  assert.deepEqual(groups, []);
  assert.deepEqual(problems.map((p) => p.kind).sort(), ['needsFacilitator', 'noFacilitators']);
});

test('dates a facilitator can not make take them off that time; a person with no zone is never guessed', () => {
  const people = [
    ...ids('a', 6).map((id) => P(id, hours('mon', '19:00', '21:00'))),
    F('away', hours('mon', '19:00', '21:00'), { unavailableDates: ['2026-12-28'] }),
    F('here', hours('mon', '19:00', '21:00')),
    P('nozone', hours('mon', '19:00', '21:00'), { zone: undefined }),
  ];
  const ctx = base(people);
  const { groups, notPlaced, problems } = G.suggestGroups(ctx, TECH);
  assert.deepEqual(groups[0].facilitatorIds, ['here']);
  assert.deepEqual(notPlaced, [{ id: 'nozone', reason: 'noZone', options: [] }]);
  assert.deepEqual(problems[0], { kind: 'noZone', id: 'nozone' });
  const check = G.checkGroup(ctx, { ...groups[0], facilitatorIds: ['away'] }, TECH);
  assert.deepEqual(check.notFree, [{ id: 'away', role: 'facilitator', weeks: [3] }]);
});

test('kept groups: their members are not suggested again, their facilitators keep their load and their times', () => {
  const people = [...ids('a', 14).map((id) => P(id, hours('mon', '19:00', '21:00'))), F('f1', hours('mon', '19:00', '21:00')), F('f2', hours('mon', '19:00', '21:00'))];
  const kept = { id: 'gA', label: 'A', trackId: 'tech', memberIds: ids('a', 8), facilitatorIds: ['f1'], schedule: { weekday: 0, startLocal: '19:00', tz: IN, durationMin: 120 } };
  const ctx = base(people, { existingGroups: [kept] });
  const { groups } = G.suggestGroups(ctx, TECH);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].label, 'B');
  assert.deepEqual(groups[0].facilitatorIds, ['f2']);
  assert.deepEqual(groups[0].memberIds, ids('a', 14).slice(8));
});

test('checkGroup: the clashes shown at once after a drag', () => {
  const people = [...ids('a', 6).map((id) => P(id, hours('mon', '19:00', '21:00'))), P('late', hours('mon', '20:00', '22:00')), F('f1', [...hours('mon', '19:00', '22:00')], { maxGroups: 2 }), P('other', hours('mon', '19:00', '21:00'), { trackId: 'gov' })];
  const ctx = base(people);
  const g1 = { key: 'A', trackId: 'tech', slot: 'mon-19:00', memberIds: [...ids('a', 6), 'late', 'other'], facilitatorIds: ['f1'] };
  const g2 = { key: 'B', trackId: 'tech', slot: 'mon-20:00', memberIds: [], facilitatorIds: ['f1'] };
  const c = G.checkGroup(ctx, g1, TECH, [g1, g2]);
  assert.equal(c.ok, false);
  assert.deepEqual(c.notFree, [{ id: 'late', role: 'participant', weeks: [1, 2, 3, 4, 5, 6] }]);
  assert.deepEqual(c.wrongTrack, ['other']);
  assert.deepEqual(c.facilitatorClashes, [{ id: 'f1', withGroup: 'B' }]);
  assert.equal(c.everyoneFree, false);
  const small = G.checkGroup(ctx, { ...g1, memberIds: ids('a', 5), facilitatorIds: [] }, TECH);
  assert.equal(small.tooSmall, true);
  assert.equal(small.noFacilitator, true);
  const good = G.checkGroup(ctx, { ...g1, memberIds: ids('a', 6) }, TECH);
  assert.equal(good.ok, true);
});

test('late joiners: groups with a seat they can make from the next session; the closest ones for the team', () => {
  const people = [P('late', hours('wed', '19:00', '21:00'), { unavailableDates: ['2026-12-30'] })];
  const ctx = base(people);
  const sched = (weekday, startLocal) => ({ weekday, startLocal, tz: IN, durationMin: 120 });
  const groups = [
    { id: 'gA', trackId: 'tech', memberIds: ids('a', 8), schedule: sched(2, '19:00') }, // full
    { id: 'gB', trackId: 'tech', memberIds: ids('b', 7), schedule: sched(2, '19:00') },
    { id: 'gC', trackId: 'tech', memberIds: ids('c', 6), schedule: sched(4, '19:00') },
    { id: 'gD', trackId: 'gov', memberIds: [], schedule: sched(2, '19:00') },
  ];
  // week 3 (30 Dec) is a date they can not make: from week 1 gB does not fit, from week 4 it does
  const w1 = G.notPlacedOptions(ctx, 'late', groups, TECH, { fromWeek: 1 });
  assert.deepEqual(w1.fitting, []);
  assert.deepEqual(w1.closest.map((r) => [r.key, r.weeksFree, r.weeks]), [['gB', 5, 6], ['gC', 0, 6]]);
  const w4 = G.notPlacedOptions(ctx, 'late', groups, TECH, { fromWeek: 4 });
  assert.deepEqual(w4.fitting.map((r) => [r.key, r.slot, r.seatsLeft, r.weeks]), [['gB', 'wed-19:00', 1, 3]]);
});

test('seats and visitors: has space means members < groupMax; visitors never use a seat (R1)', () => {
  assert.equal(G.seatsLeft({ memberIds: ids('a', 7) }, 8), 1);
  assert.equal(G.seatsLeft({ memberIds: ids('a', 9) }, 8), 0);
  assert.equal(G.hasSpace({ memberIds: ids('a', 8) }, 8), false);
  assert.equal(G.hasSpace({ memberIds: [] }, 8), true);
  assert.equal(G.visitorRoom(0, 2), true);
  assert.equal(G.visitorRoom(1, 2), true);
  assert.equal(G.visitorRoom(2, 2), false);
  assert.equal(G.visitorRoom(0, 0), false);
});

test('series rules: weekday 0 is Monday, the group zone keeps the wall clock', () => {
  const s = G.seriesStarts({ weekday: 1, startLocal: '19:00', tz: IN }, { firstWeekStart: WINTER, homeZone: IN, sessionCount: 2 });
  assert.deepEqual(s, [Date.parse('2026-12-15T13:30:00Z'), Date.parse('2026-12-22T13:30:00Z')]);
  assert.deepEqual(G.scheduleFromSlot('sun-08:30', UK, 90), { weekday: 6, startLocal: '08:30', tz: UK, durationMin: 90 });
  assert.equal(WEEKDAYS[0], 'mon');
  assert.throws(() => G.seriesStarts({ weekday: 7, startLocal: '19:00', tz: IN }, { firstWeekStart: WINTER, homeZone: IN, sessionCount: 2 }), RangeError);
});

test('bad input is refused, never guessed', () => {
  assert.throws(() => base([P('a', []), P('a', [])]), RangeError);
  assert.throws(() => G.prepareTrack({ trackId: 't', firstWeekStart: WINTER, homeZone: IN, sessionCount: 6, sessionMinutes: 100, people: [] }), RangeError);
  assert.throws(() => G.suggestGroups(base([]), { groupMin: 9, groupTarget: 8, groupMax: 8 }), RangeError);
});

test('the same input in any order gives the same groups', () => {
  const people = [
    ...ids('a', 10).map((id, i) => P(id, i % 2 ? hours('mon', '19:00', '21:00') : [...hours('mon', '19:00', '21:00'), ...hours('thu', '19:00', '21:00')])),
    ...ids('b', 7).map((id) => P(id, hours('thu', '19:00', '21:00'))),
    F('f1', hours('mon', '18:00', '22:00')),
    F('f2', [...hours('mon', '18:00', '22:00'), ...hours('thu', '18:00', '22:00')]),
  ];
  const one = G.suggestGroups(base(people), TECH);
  const two = G.suggestGroups(base([...people].reverse()), TECH);
  assert.deepEqual(one, two);
  assert.ok(one.groups.length >= 2);
});

test('load: 400 people and 40 facilitators in a few seconds, every group valid', () => {
  const days = ['mon', 'tue', 'wed', 'thu', 'sat'];
  const people = [];
  for (let i = 0; i < 400; i++) {
    const d1 = days[i % 5];
    const d2 = days[(i * 7 + 3) % 5];
    const zone = i % 9 === 0 ? UK : IN;
    const slots = zone === UK ? hours(d1, '13:00', '16:00') : [...hours(d1, '18:30', '21:30'), ...(d2 !== d1 ? hours(d2, '19:00', '21:00') : [])];
    people.push(P(`p${String(i).padStart(3, '0')}`, slots, { zone }));
  }
  for (let i = 0; i < 40; i++) people.push(F(`f${String(i).padStart(2, '0')}`, [...hours(days[i % 5], '18:00', '22:00'), ...hours(days[(i + 2) % 5], '18:00', '22:00')], { maxGroups: 2 }));
  const t0 = Date.now();
  const ctx = base(people);
  const res = G.suggestGroups(ctx, TECH);
  const heat = G.heatMap(ctx);
  const ms = Date.now() - t0;
  assert.ok(ms < 30000, `took ${ms} ms`);
  assert.equal(heat.length, 336);
  assert.ok(res.groups.length >= 40, `${res.groups.length} groups`);
  const seen = new Set();
  for (const g of res.groups) {
    const c = G.checkGroup(ctx, g, TECH, res.groups);
    assert.ok(c.ok, `${g.key} ${JSON.stringify(c)}`);
    for (const id of g.memberIds) {
      assert.ok(!seen.has(id), `${id} in two groups`);
      seen.add(id);
    }
  }
  assert.equal(seen.size + res.notPlaced.length, 400);
});

test('seats: a full group (members equal groupMax) is never offered, in suggestGroups and notPlacedOptions', () => {
  const people = [...ids('a', 9).map((id) => P(id, hours('mon', '19:00', '21:00'))), F('f1', hours('mon', '18:00', '22:00'))];
  const ctx = base(people);
  const { groups, notPlaced } = G.suggestGroups(ctx, TECH);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].size, 8);
  assert.equal(notPlaced.length, 1);
  assert.equal(notPlaced[0].reason, 'noGroupFits');
  assert.deepEqual(notPlaced[0].options, []);
  const r = G.notPlacedOptions(ctx, notPlaced[0].id, groups, TECH);
  assert.deepEqual(r.fitting, []);
  assert.deepEqual(r.closest, []);
  const seven = groups.map((g) => ({ ...g, memberIds: g.memberIds.slice(0, 7) }));
  assert.equal(G.notPlacedOptions(ctx, notPlaced[0].id, seven, TECH).fitting.length, 1);
});

// Frozen cases found by mutation fuzzing (Stryker gaps): each one gives a different answer if the fill step is emptied,
// the facilitator clash check `some` becomes `every`, or a seat check `<` becomes `<=`.
const shape = (r) => ({ groups: r.groups.map((g) => ({ slot: g.slot, memberIds: g.memberIds, facilitatorIds: g.facilitatorIds })), notPlaced: r.notPlaced.map((n) => [n.id, n.reason]) });
const runCase = (c) => G.suggestGroups(G.prepareTrack({ trackId: 't', firstWeekStart: WINTER, homeZone: IN, sessionCount: 3, sessionMinutes: 120, people: c.people }), c.sizes);

test('mutation gap: fill step places leftover people into groups below the target', () => {
  const c = {"people":[{"id":"p00","role":"participant","trackId":"t","zone":"Asia/Kolkata","slots":["wed-20:00","wed-20:30","wed-21:00","wed-21:30"]},{"id":"p02","role":"participant","trackId":"t","zone":"Asia/Kolkata","slots":["wed-19:00","wed-19:30","wed-20:00","wed-20:30","wed-21:00","wed-21:30","tue-18:00","tue-18:30","tue-19:00","tue-19:30"]},{"id":"p03","role":"participant","trackId":"t","zone":"Asia/Kolkata","slots":["thu-19:00","thu-19:30","thu-20:00","thu-20:30","thu-21:00","thu-21:30","wed-18:00","wed-18:30","wed-19:00","wed-19:30"]},{"id":"p06","role":"participant","trackId":"t","zone":"Asia/Kolkata","slots":["wed-20:00","wed-20:30","wed-21:00","wed-21:30","wed-18:00","wed-18:30","wed-19:00","wed-19:30"]},{"id":"p07","role":"participant","trackId":"t","zone":"Asia/Kolkata","slots":["wed-18:00","wed-18:30","wed-19:00","wed-19:30"]},{"id":"p08","role":"participant","trackId":"t","zone":"Asia/Kolkata","slots":["wed-19:00","wed-19:30","wed-20:00","wed-20:30","wed-21:00","wed-21:30"]},{"id":"p09","role":"participant","trackId":"t","zone":"Asia/Kolkata","slots":["wed-20:00","wed-20:30","wed-21:00","wed-21:30"]},{"id":"p10","role":"participant","trackId":"t","zone":"Asia/Kolkata","slots":["wed-19:00","wed-19:30","wed-20:00","wed-20:30","wed-21:00","wed-21:30","thu-20:00","thu-20:30","thu-21:00","thu-21:30","thu-22:00","thu-22:30"]},{"id":"f0","role":"facilitator","trackId":"t","zone":"Asia/Kolkata","slots":["wed-20:00","wed-20:30","wed-21:00","wed-21:30"],"maxGroups":2},{"id":"f1","role":"facilitator","trackId":"t","zone":"Asia/Kolkata","slots":["wed-18:00","wed-18:30","wed-19:00","wed-19:30","wed-20:00","wed-20:30","tue-19:00","tue-19:30","tue-20:00","tue-20:30"],"maxGroups":2}],"sizes":{"groupMin":3,"groupTarget":5,"groupMax":7,"facilitatorsPerGroup":1}};
  assert.deepEqual(shape(runCase(c)), {"groups":[{"slot":"wed-20:00","memberIds":["p00","p02","p08","p09","p10"],"facilitatorIds":["f0"]},{"slot":"wed-18:00","memberIds":["p03","p06","p07"],"facilitatorIds":["f1"]}],"notPlaced":[]});
});

test('mutation gap: a facilitator can lead when their series is empty or does not overlap', () => {
  const c = {"people":[{"id":"p01","role":"participant","trackId":"t","zone":"Asia/Kolkata","slots":["tue-19:00","tue-19:30","tue-20:00","tue-20:30","tue-21:00","tue-21:30"]},{"id":"p02","role":"participant","trackId":"t","zone":"Asia/Kolkata","slots":["tue-19:00","tue-19:30","tue-20:00","tue-20:30","tue-21:00","tue-21:30"]},{"id":"p03","role":"participant","trackId":"t","zone":"Asia/Kolkata","slots":["tue-19:00","tue-19:30","tue-20:00","tue-20:30","wed-18:00","wed-18:30","wed-19:00","wed-19:30","wed-20:00","wed-20:30"]},{"id":"f1","role":"facilitator","trackId":"t","zone":"Asia/Kolkata","slots":["tue-19:00","tue-19:30","tue-20:00","tue-20:30","tue-21:00","tue-21:30","thu-19:00","thu-19:30","thu-20:00","thu-20:30"],"maxGroups":1}],"sizes":{"groupMin":3,"groupTarget":5,"groupMax":6,"facilitatorsPerGroup":1}};
  assert.deepEqual(shape(runCase(c)), {"groups":[{"slot":"tue-19:00","memberIds":["p01","p02","p03"],"facilitatorIds":["f1"]}],"notPlaced":[]});
});

test('mutation gap: facilitator clash check needs any overlapping pair, not all', () => {
  const c = {"people":[{"id":"p01","role":"participant","trackId":"t","zone":"Asia/Kolkata","slots":["thu-19:00","thu-19:30","thu-20:00","thu-20:30","thu-21:00","thu-21:30","tue-18:00","tue-18:30","tue-19:00","tue-19:30","tue-20:00","tue-20:30"]},{"id":"p05","role":"participant","trackId":"t","zone":"Asia/Kolkata","slots":["tue-19:00","tue-19:30","tue-20:00","tue-20:30","tue-21:00","tue-21:30","thu-18:00","thu-18:30","thu-19:00","thu-19:30","thu-20:00","thu-20:30"]},{"id":"p07","role":"participant","trackId":"t","zone":"Asia/Kolkata","slots":["tue-19:00","tue-19:30","tue-20:00","tue-20:30"]},{"id":"p08","role":"participant","trackId":"t","zone":"Asia/Kolkata","slots":["wed-19:00","wed-19:30","wed-20:00","wed-20:30","tue-19:00","tue-19:30","tue-20:00","tue-20:30","tue-21:00","tue-21:30"]},{"id":"p09","role":"participant","trackId":"t","zone":"Asia/Kolkata","slots":["tue-19:00","tue-19:30","tue-20:00","tue-20:30","tue-21:00","tue-21:30"]},{"id":"p11","role":"participant","trackId":"t","zone":"Asia/Kolkata","slots":["tue-19:00","tue-19:30","tue-20:00","tue-20:30","tue-21:00","tue-21:30"]},{"id":"f0","role":"facilitator","trackId":"t","zone":"Asia/Kolkata","slots":["tue-18:00","tue-18:30","tue-19:00","tue-19:30","tue-20:00","tue-20:30"],"maxGroups":2}],"sizes":{"groupMin":3,"groupTarget":5,"groupMax":7,"facilitatorsPerGroup":1}};
  assert.deepEqual(shape(runCase(c)), {"groups":[{"slot":"tue-19:00","memberIds":["p01","p07","p08","p09","p11"],"facilitatorIds":["f0"]}],"notPlaced":[["p05","seatAvailable"]]});
});

test('seats: a group at its target takes no one more in the fill step, the extra person is left with a seat option', () => {
  const people = [...ids('a', 7).map((id) => P(id, hours('mon', '19:00', '21:00'))), F('f1', hours('mon', '18:00', '22:00'))];
  const { groups, notPlaced } = G.suggestGroups(base(people), { groupMin: 6, groupTarget: 6, groupMax: 8, facilitatorsPerGroup: 1 });
  assert.equal(groups[0].size, 6);
  assert.deepEqual(notPlaced.map((n) => n.reason), ['seatAvailable']);
});
