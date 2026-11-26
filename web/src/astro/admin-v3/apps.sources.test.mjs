// Suite home sources (R4-7): the docs read is bounded, ordered by updatedAt and cut to TAKE on every query.
//   node --test web/src/astro/admin-v3/apps.sources.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { recentQueries } from '../docs/firestore-log.js';
import { PREVIEWS, SOURCES, TAKE } from './apps.sources.js';

const fakeF = () => ({
  where: (f, op, v) => ({ t: 'where', f, op, v }),
  orderBy: (f, dir) => ({ t: 'orderBy', f, dir }),
  limit: (n) => ({ t: 'limit', n }),
  query: (col, ...parts) => ({ col, parts }),
});
const bounded = (q) => q.parts.some((p) => p.t === 'limit' && p.n <= 6) && q.parts.some((p) => p.t === 'orderBy' && p.f === 'updatedAt' && p.dir === 'desc');

test('R4-7: every docs query for the Suite home has an updatedAt order and a limit of 6 or less', () => {
  const F = fakeF();
  const admin = recentQueries(F, 'docs', { admin: true, uid: 'a' }, TAKE).qs;
  assert.equal(admin.length, 1);
  assert.ok(admin.every(bounded), 'the admin read is not the whole organisation');
  const member = recentQueries(F, 'docs', { admin: false, uid: 'm', leads: ['g1'], memberOf: ['g2', 'g3'] }, TAKE).qs;
  assert.equal(member.length, 4, 'leads, member groups and shared');
  assert.ok(member.every(bounded), 'group and share queries are bounded too');
  assert.ok(member.some((q) => q.parts.some((p) => p.f === 'shareUids' && p.op === 'array-contains' && p.v === 'm')));
  assert.equal(recentQueries(F, 'docs', { admin: true }, 500).take, 24, 'never more than 24 however called');
  assert.ok(TAKE <= 6);
});

test('R4-7: the docs source asks the live api for recentDocs(TAKE), never the full listDocs', async () => {
  const calls = [];
  const api = { recentDocs: async (n) => { calls.push(n); return [{ id: 'a', updatedAt: 2 }, { id: 'b', updatedAt: 3 }]; }, listDocs: async () => { throw new Error('the full list was read'); } };
  const got = await SOURCES.docs({ mock: false, docsApi: api });
  assert.deepEqual(calls, [TAKE]);
  assert.deepEqual(got.map((d) => d.id), ['b', 'a'], 'newest first');
});

test('U48: the first lines are read for the newest PREVIEWS docs only, one read each, and a refused read leaves the title alone', async () => {
  const asked = [];
  const list = Array.from({ length: 6 }, (_, i) => ({ id: `d${i}`, updatedAt: 10 - i }));
  const api = {
    recentDocs: async () => list.map((d) => ({ ...d })),
    preview: async (d, o) => { asked.push([d.id, o.rows]); if (d.id === 'd1') throw new Error('refused'); return { main: `first lines of ${d.id}` }; },
  };
  const got = await SOURCES.docs({ mock: false, docsApi: api });
  assert.equal(PREVIEWS, 3);
  assert.deepEqual(asked, [['d0', false], ['d1', false], ['d2', false]], 'never the rows, never more than PREVIEWS');
  assert.equal(got[0].preview.main, 'first lines of d0');
  assert.equal(got[1].preview, undefined);
  assert.equal(got[3].preview, undefined);
});
