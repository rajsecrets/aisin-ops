// The new Admin (v3), Today's cards: what is hidden for today, and which addresses a card may open.
//   node --test src/astro/admin-v3/today.client.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { cardHref, doneFor, hiddenFor } from './today.client.js';

test('Hide for today lasts until tomorrow, and only card names are kept', () => {
  const v = JSON.stringify({ day: '2026-11-24', cards: ['week', 'done', '<b>', 'x'.repeat(40)] });
  assert.deepEqual(hiddenFor(v, '2026-11-24'), ['week', 'done']);
  assert.deepEqual(hiddenFor(v, '2026-11-25'), [], 'a new day shows every card again');
  assert.deepEqual(hiddenFor('not json', '2026-11-24'), []);
  assert.deepEqual(hiddenFor(null, '2026-11-24'), []);
});

test('A card opens only a page of the new Admin', () => {
  assert.equal(cardHref('/admin-v3/sessions?cohort=c2#session-d-3'), '/admin-v3/sessions?cohort=c2#session-d-3');
  for (const bad of ['//evil.example/x', 'https://evil.example', 'javascript:alert(1)', '/admin-v2/today', '', null]) assert.equal(cardHref(bad), '', String(bad));
});

test('The page wires the cards before the shared client draws, and loads the shared parts', () => {
  const astro = readFileSync(new URL('./today.astro', import.meta.url), 'utf8');
  assert.match(astro, /import '\.\/parts\/parts\.css';/);
  assert.ok(astro.indexOf('mountTodayCards(root') < astro.indexOf('bootToday({'), 'the card behaviour is mounted first');
  const client = readFileSync(new URL('./today.client.js', import.meta.url), 'utf8');
  assert.doesNotMatch(client, /innerHTML|\.style\./, 'no HTML or inline style written here');
  assert.doesNotMatch(client, /[–—]/);
});

test('Done puts a Needs you row away until tomorrow; the swipe and the menu give the same two actions', () => {
  const v = JSON.stringify({ day: '2026-11-25', cards: [], rows: ['ap-1', 'x"><b>', 'a'.repeat(200)] });
  assert.deepEqual(doneFor(v, '2026-11-25'), ['ap-1']);
  assert.deepEqual(doneFor(v, '2026-11-26'), []);
  assert.deepEqual(doneFor(JSON.stringify({ day: '2026-11-25', cards: ['week'] }), '2026-11-25'), [], 'an older value has no rows');
  const client = readFileSync(new URL('./today.client.js', import.meta.url), 'utf8');
  assert.match(client, /bindSwipe\(\s*root,\s*'\.td-list \.ax-row'/);
  assert.match(client, /\{ key: 'snooze', label: 'Not now' \}/);
  assert.match(client, /\{ key: 'done', label: 'Done' \}/);
});

test('Home on a phone: Not now sends the top card to the back, until tomorrow, and Undo puts it back', async () => {
  const { backFor, sendBack, stackOrder, BACK_KEY } = await import('./today.stack.js');
  const ids = ['reads:c3', 'ap-1', 'ap-2', 'noCheckin:d-2'];
  assert.deepEqual(stackOrder(ids, []), ids, 'the model\'s order at first');
  let back = sendBack([], 'reads:c3');
  assert.deepEqual(stackOrder(ids, back), ['ap-1', 'ap-2', 'noCheckin:d-2', 'reads:c3'], 'the top card goes to the back');
  back = sendBack(back, 'ap-1');
  assert.deepEqual(stackOrder(ids, back), ['ap-2', 'noCheckin:d-2', 'reads:c3', 'ap-1'], 'the latest sent is last');
  assert.deepEqual(stackOrder(ids, sendBack(back, 'reads:c3')), ['ap-2', 'noCheckin:d-2', 'ap-1', 'reads:c3'], 'sent again: last again, never twice');
  assert.deepEqual(stackOrder(['ap-2'], back), ['ap-2'], 'a card that left the list is forgotten');
  const kept = JSON.stringify({ day: '2026-12-01', ids: ['ap-1', 'x"><b>', 'a'.repeat(200)] });
  assert.deepEqual(backFor(kept, '2026-12-01'), ['ap-1']);
  assert.deepEqual(backFor(kept, '2026-12-02'), [], 'a new day starts in the model\'s order');
  assert.deepEqual(backFor('nope', '2026-12-01'), []);
  assert.equal(BACK_KEY, 'ax-today-back');
  const stack = readFileSync(new URL('./today.stack.js', import.meta.url), 'utf8');
  assert.match(stack, /showToast\('Moved to the back', \{\s*undo: \(\) => \{\s*write\(before\);/, 'Undo restores the order before');
  assert.match(stack, /visibilitychange/, 'the countdown stops while the tab is hidden');
  assert.doesNotMatch(stack, /innerHTML|[–—]/);
});

test('Home on a phone: the menu of a stack card holds every action, its own last (crimson to take a person out); the page mounts the stack', () => {
  const client = readFileSync(new URL('./today.client.js', import.meta.url), 'utf8');
  assert.match(client, /'\.td-list \.ax-row, \.td-stk \.td-sc, \.td-donebtn, \[data-card\]'/);
  assert.match(client, /'later' in t\.dataset \? \[\{ key: 'later', label: 'Not now' \}\] : \[\]/);
  assert.match(client, /\['-', \{ key: 'act', label: t\.dataset\.act, danger: 'danger' in t\.dataset \}\]/);
  assert.match(client, /return \[\.\.\.\(h \? \[\{ key: 'open', label: 'Open' \}\] : \[\]\), \.\.\.later, \.\.\.\(h \? \[\{ key: 'link', label: 'Copy link' \}\] : \[\]\), \{ key: 'done', label: 'Done' \}, \.\.\.own\];/);
  assert.match(client, /if \(key === 'act'\) return stack\.act\(t\);/);
  assert.match(client, /mountStack\(root, \{ win, store, runs, open: \(li\) => go\(rowHref\(li\)\) \}\)/);
  assert.match(client, /\.td-stk \.td-sc\[data-id\]'\)\) r\.hidden = done\.includes/, 'Done puts a card away too');
  const stack = readFileSync(new URL('./today.stack.js', import.meta.url), 'utf8');
  assert.match(stack, /bindSwipeCard\(root, '\.td-stk > \.td-sc'/, 'the kit\'s drag');
  assert.match(stack, /ms: UNDO_MS,\s*undo:/, 'a destructive action that acts here waits for its Undo');
  assert.match(stack, /onEnd: \(\) => run\(li\)/);
  assert.doesNotMatch(stack, /innerHTML|[–—]/);
});
