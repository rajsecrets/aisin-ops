// People gallery, the server's pause (firebase/functions/src/gallery/pause.js, night security S10): written and tested,
// not exported, not deployed. A fake Firestore, no network. node --test firebase/functions/test/gallery-pause.test.js
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { pauseMember, resumeMember } from '../src/gallery/pause.js';

const DEL = Symbol('delete');
const FieldValue = { delete: () => DEL };
function fakeDb(start = {}) {
  const data = new Map(Object.entries(start));
  let commits = 0;
  const doc = (path) => ({ path, get: async () => ({ exists: data.has(path), data: () => data.get(path) }) });
  const batch = () => {
    const ops = [];
    return {
      set: (ref, v, o) => ops.push([ref.path, v, o]),
      commit: async () => {
        commits++;
        for (const [p, v, o] of ops) {
          const next = o?.merge ? { ...(data.get(p) || {}) } : {};
          for (const [k, x] of Object.entries(v)) (x === DEL ? delete next[k] : (next[k] = x));
          data.set(p, next);
        }
      },
    };
  };
  return { doc, batch, data, commits: () => commits };
}

test('it is not connected: index.js exports nothing from the gallery source', () => {
  assert.doesNotMatch(readFileSync(new URL('../index.js', import.meta.url), 'utf8'), /gallery\/pause/);
});

test('a pause marks access and the profile in one batch; the owner\'s own fields stay', async () => {
  const db = fakeDb({ 'galleryAccess/bot': { member: true, paused: false, name: 'Bot' }, 'galleryProfiles/bot': { name: 'Bot', visibility: 'everyone', paused: false } });
  const r = await pauseMember(db, 'bot', { why: 'scraping', now: new Date(0) });
  assert.equal(r.profile, true);
  assert.equal(db.commits(), 1);
  assert.equal(db.data.get('galleryAccess/bot').paused, true);
  assert.equal(db.data.get('galleryAccess/bot').pausedWhy, 'scraping');
  assert.equal(db.data.get('galleryProfiles/bot').visibility, 'held', 'no read or list returns a held profile');
  assert.equal(db.data.get('galleryProfiles/bot').heldVisibility, 'everyone');
  assert.equal(db.data.get('galleryProfiles/bot').paused, false, 'the owner\'s own switch is left alone');
  await pauseMember(db, 'bot');
  assert.equal(db.data.get('galleryProfiles/bot').heldVisibility, 'everyone', 'a second pause keeps the first one\'s choice');
});

test('a pause with no profile writes no profile; an unknown reason is stored as signals', async () => {
  const db = fakeDb({ 'galleryAccess/x': { member: true } });
  const r = await pauseMember(db, 'x', { why: '<script>' });
  assert.equal(r.profile, false);
  assert.equal(db.data.has('galleryProfiles/x'), false);
  assert.equal(db.data.get('galleryAccess/x').pausedWhy, 'signals');
});

test('resume lifts both and puts back the owner\'s choice, with no server field left behind', async () => {
  const db = fakeDb({ 'galleryAccess/bot': { member: true, paused: true, pausedWhy: 'scraping' }, 'galleryProfiles/bot': { name: 'Bot', visibility: 'held', heldVisibility: 'group' } });
  await resumeMember(db, 'bot', { FieldValue });
  assert.equal(db.data.get('galleryAccess/bot').paused, false);
  assert.equal('pausedWhy' in db.data.get('galleryAccess/bot'), false);
  assert.equal(db.data.get('galleryProfiles/bot').visibility, 'group');
  assert.equal('heldVisibility' in db.data.get('galleryProfiles/bot'), false);
  await assert.rejects(resumeMember(db, 'bot'), /FieldValue/);
});

test('a bad uid is refused before anything is written', async () => {
  const db = fakeDb();
  for (const u of ['', '../x', 'a/b', null, 'x'.repeat(129)]) await assert.rejects(pauseMember(db, u), /uid/);
  assert.equal(db.commits(), 0);
});
