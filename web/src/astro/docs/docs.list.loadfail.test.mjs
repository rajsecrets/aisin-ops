// node --test --test-concurrency=1 web/src/astro/docs/docs.list.loadfail.test.mjs
// Security finding: if the data source cannot load (offline, blocked), the list must show the "could not load" state with a way to try again, never an endless skeleton.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const src = readFileSync(new URL('./docs.list.client.js', import.meta.url), 'utf8');

test('getApi is inside a try that ends in the could-not-load state', () => {
  assert.match(src, /try \{\s*api = await getApi\(\);\s*\} catch \{\s*couldNotLoad\(\);\s*return;\s*\}/);
  assert.equal((src.match(/await getApi\(\)/g) || []).length, 1);
});

test('could-not-load has a title, a message and a Try again link; listDocs failure uses the same state', () => {
  assert.match(src, /title: 'Docs could not load'[^\n]*label: 'Try again'/);
  assert.match(src, /docs = await api\.listDocs\(\);\s*\} catch \{\s*couldNotLoad\(\);/);
  assert.equal((src.match(/Docs could not load/g) || []).length, 1);
});

test('no dash characters in the file', () => {
  assert.ok(!new RegExp('[' + String.fromCharCode(0x2013, 0x2014) + ']').test(src));
});
