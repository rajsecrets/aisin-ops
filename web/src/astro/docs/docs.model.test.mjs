// node --test web/src/astro/docs/docs.model.test.mjs
// Docs page logic: who may do what (mirrors the AISIN DOCS rules), the list's places, presence names, the state word,
// comment threads and anchors, crimson time words; and review E3 (no user text through innerHTML in the views).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ago, arrangeList, findQuote, livePresence, longTime, orderRows, pageStatus, powers, threads } from './docs.model.js';

const now = Date.UTC(2026, 10, 10, 12, 0);
const DAY = 86400000;
const people = { fac: { name: 'Rahul M.', role: 'facilitator' }, m1: { name: 'Ananya K.', role: 'member' }, m2: { name: 'Rohan P.', role: 'member' } };
const doc = (o = {}) => ({ id: 's_1', kind: 'session', cohortId: 'c1', groupId: 'g1', week: 3, people, memberRole: 'comment', accessOpen: true, trashed: false, membersFrom: null, membersEditUntil: now + DAY, sessionStartsAt: now + DAY, access: {}, ...o });

test('a member writes only their own row, inside the window, and never asks for the private block', () => {
  const p = powers(doc(), { uid: 'm1' }, now);
  assert.equal(p.rows('m1'), true);
  assert.equal(p.rows('m2'), false);
  assert.equal(p.rows('fac'), false);
  assert.equal(p.editMain, false);
  assert.equal(p.comment, true);
  assert.equal(p.private, false);
  assert.equal(p.share, false);
  const late = powers(doc({ membersEditUntil: now - 1 }), { uid: 'm1' }, now);
  assert.equal(late.rows('m1'), false);
  assert.equal(late.read, true);
  const edit = powers(doc({ memberRole: 'edit' }), { uid: 'm1' }, now);
  assert.equal(edit.editMain, true);
  assert.equal(edit.private, false);
});

test('before membersFrom a member sees the doc but not its contents; accessOpen false shuts members out', () => {
  const p = powers(doc({ membersFrom: now + DAY }), { uid: 'm1' }, now);
  assert.equal(p.see, true);
  assert.equal(p.read, false);
  assert.equal(p.notYet, true);
  const closed = powers(doc({ accessOpen: false }), { uid: 'm1' }, now);
  assert.equal(closed.see, false);
  assert.equal(powers(doc({ accessOpen: false }), { uid: 'fac' }, now).editMain, true);
});

test('facilitators edit everything in their group, the private block included; admins too', () => {
  const p = powers(doc(), { uid: 'fac' }, now);
  assert.ok(p.editMain && p.rows('m1') && p.rows('m2') && p.private && p.share);
  const a = powers(doc({ membersEditUntil: now - DAY }), { uid: 'boss', admin: true }, now);
  assert.ok(a.rows('m1') && a.private);
  const t = powers(doc({ trashed: true }), { uid: 'fac' }, now);
  assert.equal(t.read, false);
});

test('a link join reads or comments until it ends; never the private block', () => {
  const d = doc({ access: { x: { role: 'comment', via: 'link', until: now + DAY } } });
  const p = powers(d, { uid: 'x' }, now);
  assert.equal(p.comment, true);
  assert.equal(p.private, false);
  assert.equal(p.rows('x'), false);
  assert.equal(powers(d, { uid: 'x' }, now + 2 * DAY).read, false);
});

test('rows: facilitators first, then members by name', () => {
  assert.deepEqual(orderRows(people).map((r) => r.uid), ['fac', 'm1', 'm2']);
  assert.equal(orderRows(people)[1].initials, 'AK');
});

test('the list: my group this week is featured, other groups of the same week next, then earlier', () => {
  const docs = [
    doc({ id: 'mine', groupId: 'g1', week: 3 }),
    doc({ id: 'other', groupId: 'g2', people: {}, week: 3, sessionStartsAt: now + 2 * DAY }),
    doc({ id: 'w2', week: 2, sessionStartsAt: now - 6 * DAY }),
    doc({ id: 'tpl', kind: 'template', groupId: null, sessionStartsAt: null, updatedAt: now }),
  ];
  const a = arrangeList(docs, { uid: 'm1' }, now);
  assert.equal(a.featured.id, 'mine');
  assert.deepEqual(a.thisWeek.map((d) => d.id), ['other']);
  assert.deepEqual(a.earlier.map((d) => d.id), ['w2']);
  assert.equal(a.template.id, 'tpl');
});

test('presence: names only from the doc, expired and my own entries dropped (review Y5)', () => {
  const list = livePresence(
    [
      { uid: 'm2', part: 'row', rowUid: 'm2', typing: true, expiresAt: now + 1000, name: 'Forged Facilitator' },
      { uid: 'fac', part: 'main', expiresAt: now - 1 },
      { uid: 'm1', part: 'main', expiresAt: now + 1000 },
      { uid: 'stranger', part: 'main', expiresAt: now + 1000 },
    ],
    doc(),
    { uid: 'm1' },
    now,
  );
  assert.deepEqual(list.map((x) => [x.uid, x.name, x.typing]), [['m2', 'Rohan P.', true]]);
});

test('one state word for the page: the most serious part wins', () => {
  assert.equal(pageStatus(['saved', 'saving']), 'saving');
  assert.equal(pageStatus(['saving', 'offline']), 'offline');
  assert.equal(pageStatus(['offline', 'readOnly']), 'readOnly');
  assert.equal(pageStatus([]), 'saved');
});

test('threads: replies under their first comment, open first; quotes found near their offset or marked gone', () => {
  const t = threads([
    { id: 'a', createdAt: 1, resolved: true },
    { id: 'b', createdAt: 2, resolved: false },
    { id: 'r', parentId: 'b', createdAt: 3 },
  ]);
  assert.deepEqual(t.map((x) => x.id), ['b', 'a']);
  assert.deepEqual(t[0].replies.map((x) => x.id), ['r']);
  const text = 'the race. the race again.';
  assert.equal(findQuote(text, 'the race', 12), 10);
  assert.equal(findQuote(text, 'the race', 0), 0);
  assert.equal(findQuote(text, 'gone', 0), -1);
});

test('time words', () => {
  assert.equal(ago(now - 30e3, now), 'now');
  assert.equal(ago(now - 40 * 60e3, now), '40 min ago');
  assert.equal(ago(now - 2 * 3600e3, now), '2 hours ago');
  assert.equal(ago(now - 26 * 3600e3, now), 'Yesterday');
  assert.equal(longTime(Date.UTC(2026, 10, 12, 13, 30), 'Asia/Kolkata'), 'Thursday 12 November, 7:00 pm');
});

test('review E3: the views put user text in with textContent only, never innerHTML', () => {
  const src = ['shared', 'list', 'doc', 'panel', 'sheet'].map((n) => readFileSync(new URL(`./docs.view.${n}.js`, import.meta.url), 'utf8')).join('\n');
  const lines = src.split('\n').filter((l) => /innerHTML/.test(l) && !/^\s*\/\//.test(l));
  for (const l of lines) assert.match(l, /fixed artwork only/, l.trim());
  assert.ok(lines.length <= 3);
  const client = readFileSync(new URL('./docs.client.js', import.meta.url), 'utf8');
  assert.ok(!/innerHTML/.test(client), 'the client never uses innerHTML');
});
