// The new Admin (v3), Today's cards: what is hidden for today, and which addresses a card may open.
//   node --test src/astro/admin-v3/today.client.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { cardHref, hiddenFor } from './today.client.js';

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
