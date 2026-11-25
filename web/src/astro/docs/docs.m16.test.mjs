// Docs M16 (approved 24 Nov 2026, mockups/m16-docs): the track docs with session tabs, the General section, the slash
// menu's safe blocks, and the Paper desk look rules (no side line on a block, light only, no dash).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { currentTab, generalDocs, sessionState, sessionTabs, trackDocs, trackNameOf, TRACK_WEEKS } from './docs.model.js';
import { applySlash, SLASH_ITEMS, wantsSlash } from './docs.slash.client.js';

const D = 86400000;
const NOW = Date.UTC(2026, 10, 24, 12);
const s = (id, o) => ({ id, kind: 'session', cohortId: 'c2', trackId: 'technical', groupId: 'g4', groupName: 'Group 4', week: 1, sessionStartsAt: NOW, title: id, people: {}, ...o });

test('a session is done, now or next by its start time', () => {
  assert.equal(sessionState({ sessionStartsAt: NOW - 3 * D }, NOW), 'done');
  assert.equal(sessionState({ sessionStartsAt: NOW + 2 * 3600e3 }, NOW), 'now');
  assert.equal(sessionState({ sessionStartsAt: NOW + 3 * D }, NOW), 'next');
  assert.equal(sessionState({}, NOW), 'next');
});

test('the tabs: one per week (six at least), from one group of one track; a missing week has no doc', () => {
  const docs = [s('w1', { week: 1, sessionStartsAt: NOW - 14 * D }), s('w2', { week: 2, sessionStartsAt: NOW - 7 * D }), s('w3', { week: 3, sessionStartsAt: NOW + 3600e3 }), s('other', { week: 3, groupId: 'g2' }), s('gov', { week: 1, trackId: 'governance' })];
  const tabs = sessionTabs(docs, { cohortId: 'c2', trackId: 'technical', groupId: 'g4' }, NOW);
  assert.equal(tabs.length, TRACK_WEEKS);
  assert.deepEqual(tabs.map((t) => t.doc && t.doc.id), ['w1', 'w2', 'w3', null, null, null]);
  assert.deepEqual(tabs.map((t) => t.state), ['done', 'done', 'now', 'next', 'next', 'next']);
  assert.equal(currentTab(tabs).doc.id, 'w3');
});

test('the Cohorts section: one track doc per track, my own group first, Technical before Governance', () => {
  const me = { uid: 'kavya', leads: [] };
  const docs = [
    s('g4w3', { week: 3, people: { kavya: { role: 'member' } }, sessionStartsAt: NOW + 3600e3 }),
    s('g2w3', { week: 3, groupId: 'g2', groupName: 'Group 2', sessionStartsAt: NOW }),
    s('gov', { week: 2, trackId: 'governance', groupId: 'g6', groupName: 'Group 6', sessionStartsAt: NOW - 2 * D }),
  ];
  const t = trackDocs(docs, me, NOW);
  assert.deepEqual(t.map((x) => x.name), ['Technical', 'Governance']);
  assert.equal(t[0].groupId, 'g4', 'my own group');
  assert.equal(t[0].current.id, 'g4w3');
  assert.equal(t[0].week, 3);
  assert.equal(t[1].mine, false);
  assert.equal(trackNameOf({ trackId: 'policy-lab' }), 'Policy-lab');
  assert.equal(trackNameOf({ trackId: 'technical', trackName: 'Technical AI safety' }), 'Technical AI safety', 'a stored name wins');
});

test('General: everything that is not a weekly session or a template, newest first, never the trash', () => {
  const g = generalDocs([{ id: 'a', kind: 'note', updatedAt: 1 }, { id: 'b', kind: 'note', updatedAt: 5 }, s('x'), { id: 't', kind: 'template' }, { id: 'z', kind: 'note', trashed: true }]);
  assert.deepEqual(g.map((d) => d.id), ['b', 'a']);
});

test('the slash menu offers only blocks the safe schema allows, and only on a fresh line holding just "/"', () => {
  assert.deepEqual(SLASH_ITEMS.map((i) => i.key), ['h2', 'h3', 'ul', 'ol', 'p']);
  const ed = (text, empty = true) => ({ state: { selection: { empty, $from: { parent: { isTextblock: true, textContent: text } } } } });
  assert.equal(wantsSlash(ed('/')), true);
  assert.equal(wantsSlash(ed('a /')), false);
  assert.equal(wantsSlash(ed('/', false)), false);
  const calls = [];
  const chain = new Proxy({}, { get: (_, k) => (k === 'run' ? () => calls.push('run') : (...a) => (calls.push([k, ...a]), chain)) });
  applySlash({ state: { selection: { from: 5 } }, chain: () => chain }, 'h3');
  assert.deepEqual(calls, ['focus', ['deleteRange', { from: 4, to: 5 }], ['setHeading', { level: 3 }], 'run'].map((c) => (c === 'focus' ? ['focus'] : c)));
});

test('the Paper desk look: light only, no dash, no side line on a block (only the session flow has a line)', () => {
  for (const f of ['docs.home.css', 'docs.desk.css']) {
    const css = readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(css, /prefers-color-scheme|color-scheme\s*:\s*dark/, f);
    assert.doesNotMatch(css, /[–—]/, `${f}: no dash`);
    assert.doesNotMatch(css, /border-left|inset\s+[1-9]\d*px\s+0\s+0/, `${f}: no side line`);
    for (const m of css.matchAll(/font:\s*\d{3}\s+(\d+)px/g)) assert.ok([12, 14, 17, 24, 32, 40].includes(Number(m[1])), `${f}: size ${m[1]}`);
  }
  for (const f of ['docs.sessions.client.js', 'docs.slash.client.js', 'docs.view.list.js', 'docs.view.panel.js', 'docs.model.js']) {
    assert.doesNotMatch(readFileSync(new URL(`./${f}`, import.meta.url), 'utf8'), /[–—]/, `${f}: no dash`);
  }
});
