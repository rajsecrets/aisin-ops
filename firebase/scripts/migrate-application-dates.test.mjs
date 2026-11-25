// node --test firebase/scripts/migrate-application-dates.test.mjs   The one time move of the application dates, with
// an in-memory store: no Firebase, no network, no project. The dry run lists what would move and writes nothing.
import assert from 'node:assert/strict';
import test from 'node:test';
import { planFor, run } from './migrate-application-dates.mjs';

const OPEN = '2027-01-04T03:30:00.000Z';
const CLOSE = '2027-01-24T18:29:00.000Z';
const ms = (s) => Date.parse(s);

function fakeDb(docs) {
  const writes = [];
  const snap = (id) => ({ id, exists: Object.hasOwn(docs, id), data: () => structuredClone(docs[id]) });
  const db = {
    writes,
    collection: (name) => ({
      get: async () => ({ docs: Object.keys(docs).map(snap) }),
      doc: (id) => ({ get: async () => snap(id), update: async (...args) => writes.push({ name, id, args }) }),
      add: async (d) => writes.push({ name, add: d }),
    }),
  };
  return db;
}
const deps = { stamp: (x) => ({ ms: x }), del: () => 'DELETE', path: (...p) => p.join('|'), now: () => 'NOW', log: () => {} };

test('planFor: moves each windows date up, keeps a top level date, lists conflicts and bad text', () => {
  assert.deepEqual(planFor('c3', { settings: { windows: { 'cohort.openAt': OPEN, 'cohort.closeAt': CLOSE, 'feedback.windowHours': 6 } } }), {
    id: 'c3', set: { openAt: ms(OPEN), closeAt: ms(CLOSE) }, remove: ['cohort.openAt', 'cohort.closeAt'], conflicts: [], bad: [], changesOld: [],
  });
  const same = planFor('c4', { openAt: { toMillis: () => ms(OPEN) }, settings: { windows: { 'cohort.openAt': OPEN } } });
  assert.deepEqual(same.set, {}, 'the same date at the top: nothing to set');
  assert.deepEqual(same.remove, ['cohort.openAt'], 'the copy goes');
  const clash = planFor('c5', { closeAt: new Date(ms(CLOSE) + 1), settings: { windows: { 'cohort.closeAt': CLOSE } } });
  assert.equal(clash.conflicts.length, 1);
  assert.deepEqual(clash.remove, []);
  assert.deepEqual(planFor('c6', { settings: { windows: { 'cohort.openAt': '2027-01-04 09:00' } } }).bad, [{ key: 'cohort.openAt', value: '2027-01-04 09:00' }]);
  assert.deepEqual(planFor('c2', { status: 'open', opensAt: { toMillis: () => 1 }, startDate: '2026-12-15' }), { id: 'c2', set: {}, remove: [], conflicts: [], bad: [], changesOld: [] }, 'old names are never touched');
});

test('the dry run lists what would move and writes nothing', async () => {
  const db = fakeDb({ c3: { settings: { windows: { 'cohort.openAt': OPEN } } }, c2: { status: 'open' } });
  const lines = [];
  const r = await run({ db, ...deps, log: (l) => lines.push(l) });
  assert.equal(db.writes.length, 0);
  assert.deepEqual(r.written, []);
  assert.ok(lines.includes('cohorts/c3'));
  assert.ok(lines.some((l) => l.includes(`set openAt = ${OPEN}`)));
  assert.ok(lines.some((l) => l.startsWith('Dry run: 1 cohort(s) would change. Nothing was written.')));
});

test('--write: one update per cohort, never for a conflict, and one auditLog note', async () => {
  const db = fakeDb({ c3: { settings: { windows: { 'cohort.openAt': OPEN } } }, c5: { closeAt: new Date(1), settings: { windows: { 'cohort.closeAt': CLOSE } } } });
  const r = await run({ db, ...deps, write: true });
  assert.deepEqual(r.written, ['c3']);
  const up = db.writes.filter((w) => w.id);
  assert.equal(up.length, 1);
  assert.deepEqual(up[0].args, ['openAt', { ms: ms(OPEN) }, 'settings|windows|cohort.openAt', 'DELETE', 'updatedAt', 'NOW']);
  assert.equal(db.writes.filter((w) => w.add).length, 1);
});

test('old names: a move that would change an old date is flagged, skipped by --write, moved with --replace-old', async () => {
  const same = planFor('c7', { opensAt: { toMillis: () => ms(OPEN) }, startDate: '2027-02-08', settings: { windows: { 'cohort.openAt': OPEN, 'cohort.firstWeekStart': '2027-02-07T18:30:00.000Z' } } });
  assert.deepEqual(same.changesOld, [], 'the same dates (startDate as a day) are no change');
  const differ = planFor('c8', { closesAt: { toMillis: () => ms(CLOSE) - 1 }, startDate: '2027-03-01', settings: { windows: { 'cohort.closeAt': CLOSE, 'cohort.firstWeekStart': '2027-02-07T18:30:00.000Z' } } });
  assert.deepEqual(differ.changesOld.map((c) => c.old), ['closesAt', 'startDate']);

  const docs = { c8: { closesAt: new Date(1), settings: { windows: { 'cohort.closeAt': CLOSE } } }, c9: { settings: { windows: { 'cohort.openAt': OPEN } } } };
  const lines = [];
  const dry = await run({ db: fakeDb(docs), ...deps, log: (l) => lines.push(l) });
  assert.deepEqual(dry.held, ['c8']);
  assert.ok(lines.some((l) => l.includes('OLD DATE CHANGES closesAt')));
  const db = fakeDb(docs);
  const w = await run({ db, ...deps, write: true });
  assert.deepEqual(w.written, ['c9'], 'c8 is skipped without --replace-old');
  const db2 = fakeDb(docs);
  const w2 = await run({ db: db2, ...deps, write: true, replaceOld: true });
  assert.deepEqual(w2.written.sort(), ['c8', 'c9']);
});
