// node --test --test-concurrency=1 web/src/astro/docs/docs.security.test.mjs
// Review fixes: the review flag never opens on a real host, the address id is checked, link changes are guarded and
// say who was removed, Trash and Undo say when they fail, and a guest keeps the private link through sign-in.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const common = read('docs.client.common.js');
const sheet = read('docs.sheet.client.js');
const doc = read('docs.doc.client.js');
const join = read('docs.join.client.js');
const panel = read('docs.panel.client.js');
const DASH = new RegExp('[' + String.fromCharCode(0x2013, 0x2014) + ']');

const safe = new Function(`const SAFE_ID = ${common.match(/SAFE_ID = (\/.*\/);/)[1]}; return (v) => (typeof v === 'string' && SAFE_ID.test(v) ? v : '');`)();

test('review mode is off on every host but this computer and the test hosts (the rule is in suite.review.test.mjs)', () => {
  assert.match(common, /MOCK = reviewAllowed\(location\.hostname\) && q\.get\('mock'\) === '1'/);
  assert.doesNotMatch(common, /LIVE_HOST/);
});

test('the doc id from the address: only safe characters reach the database', () => {
  assert.equal(safe('abc_DEF-123'), 'abc_DEF-123');
  for (const bad of ['x/parts/main', '../x', 'a b', '', 'a'.repeat(121), null, undefined, 'x?y', '<img>']) assert.equal(safe(bad), '', String(bad));
  assert.match(doc, /q\.has\('id'\) \? safeDocId\(q\.get\('id'\)\)/);
});

test('link buttons, Copy, New template and Make docs can not run twice', () => {
  assert.match(sheet, /if \(busy \|\| !b/);
  assert.match(sheet, /const lock = \(on\)/);
  assert.match(sheet, /x\.disabled = on/);
  assert.match(sheet, /if \(tb\.disabled\) return;/);
  assert.match(sheet, /if \(btn\.disabled\) return;/);
});

test('the share sheet confirms before removing people, reports the count, restores the switch on failure', () => {
  assert.match(sheet, /joined by this link/);
  assert.match(sheet, /removedWord\(/);
  assert.match(sheet, /\.removed/);
  assert.match(sheet, /will stop working/);
  assert.match(sheet, /if \(!ok && before\)/);
  const words = new Function(`${sheet.match(/export const joinedByLink[^\n]*/)[0].replace('export ', '')}; ${sheet.match(/export const removedWord[^\n]*/)[0].replace('export ', '')}; return { joinedByLink, removedWord };`)();
  assert.equal(words.joinedByLink({ access: { a: { via: 'link' }, b: { via: 'person' }, c: { via: 'link' }, d: null } }), 2);
  assert.equal(words.joinedByLink({}), 0);
  assert.equal(words.removedWord('Link turned off', 0), 'Link turned off.');
  assert.equal(words.removedWord('Link turned off', 1), 'Link turned off. 1 person was removed.');
  assert.equal(words.removedWord('Link turned off', 3), 'Link turned off. 3 people were removed.');
});

test('Trash, Restore and Undo say when they fail', () => {
  assert.match(doc, /Could not move it to Trash/);
  assert.match(doc, /Could not restore it/);
  assert.match(doc, /Could not undo it/);
  assert.match(panel, /Could not undo it/);
  assert.ok(!/await api\.(trash|restore)\(doc\.id\);\n\s+doc\.trashed/.test(doc.replace(/try \{\n\s+await api\.(trash|restore)\(doc\.id\);\n\s+\} catch/g, '')), 'every trash or restore is inside try');
});

test('a guest keeps the private link through sign-in, in this tab only, used once, never in the address', () => {
  assert.match(join, /sessionStorage\.setItem\(KEEP, token\)/);
  assert.match(join, /sessionStorage\.getItem\(KEEP\)/);
  assert.match(join, /sessionStorage\.removeItem\(KEEP\)/);
  assert.match(join, /history\.replaceState/);
  assert.ok(!/localStorage/.test(join));
});

test('no dash in the changed files', () => {
  for (const t of [common, sheet, doc, join, panel, read('docs.security.test.mjs')]) assert.ok(!DASH.test(t));
});
