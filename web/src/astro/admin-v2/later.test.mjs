// "Coming in a later release" (G18): node --test src/astro/admin-v2/later.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { NAV } from './shell.js';
import { LATER, LATER_KEYS, LINKS, renderLater } from './later.view.js';

test('Docs and Growth each get a calm page with one h1, a way back and nothing broken', () => {
  for (const key of ['docs', 'growth']) {
    const html = renderLater(key);
    assert.equal((html.match(/<h1/g) || []).length, 1, key);
    assert.match(html, /Coming in a later release/);
    assert.match(html, new RegExp(`<h1 id="lt-h">${LATER[key].title}</h1>`));
    assert.match(html, new RegExp(`href="${LINKS.today}"`));
    assert.equal(LATER[key].points.length, 3);
  }
  assert.throws(() => renderLater('people'), /section must be one of/);
});

test('every shell section without a screen this release is covered, so no nav item leads nowhere', () => {
  const navKeys = NAV.map((n) => n.key);
  for (const k of LATER_KEYS) assert.ok(navKeys.includes(k), k);
  assert.deepEqual(LATER_KEYS, ['docs', 'growth']);
  // the links go to sections the shell has
  for (const href of Object.values(LINKS)) assert.ok(navKeys.includes(href.replace('/admin-v2/', '')), href);
});

test('no em or en dash in the later files', () => {
  const dir = fileURLToPath(new URL('.', import.meta.url));
  for (const f of ['later.view.js', 'later.astro', 'later.css']) assert.doesNotMatch(readFileSync(dir + f, 'utf8'), /[—–]/, f);
});
