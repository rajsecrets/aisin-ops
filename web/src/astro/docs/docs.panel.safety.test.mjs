// node --test --test-concurrency=1 web/src/astro/docs/docs.panel.safety.test.mjs
// Step 10 security review fixes, checked in the source: unsent text survives, the outside tap leaves dialogs alone, no raw error text.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const panel = read('docs.panel.client.js');
const sheet = read('docs.sheet.client.js');

test('every reply box is kept across a redraw, and focus goes back to the one that had it', () => {
  assert.match(panel, /const typed = new Map\(\)/);
  assert.match(panel, /querySelectorAll\('\[data-reply\]'\)\.forEach\(\(f\) => \{\s*const inp/);
  assert.match(panel, /typed\.set\(f\.dataset\.reply, inp\.value\)/);
  assert.match(panel, /typed\.has\(f\.dataset\.reply\)/);
  assert.match(panel, /focusId === f\.dataset\.reply/);
  assert.doesNotMatch(panel, /const typing = side\.querySelector/);
});

test('the outside tap ignores the Share dialog and never drops unsent text', () => {
  const i = panel.indexOf("addEventListener('pointerdown'");
  const body = panel.slice(i, panel.indexOf("addEventListener('keydown'"));
  assert.match(body, /sh\.open \|\| e\.target\.closest\('dialog'\)/);
  assert.match(body, /unsent\(\)/);
  assert.ok(body.indexOf('unsent()') < body.indexOf('draft = null'));
  assert.match(panel, /const unsent = \(\) =>[^\n]*dx-newcomment textarea[^\n]*data-reply\] input/);
});

test('the Share dialog shows fixed sentences, never err.message', () => {
  assert.doesNotMatch(sheet.slice(sheet.indexOf('const openShare')), /err\.message/);
  assert.match(sheet, /say\('Could not change the link\. Try again\.'\)/);
  assert.match(sheet, /say\('Could not change it\. Try again\.'\)/);
});

test('no dash of any kind in the changed files', () => {
  const D = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
  assert.doesNotMatch(panel, D);
  assert.doesNotMatch(sheet, D);
});
