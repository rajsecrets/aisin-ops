// node --test --test-concurrency=1 web/src/astro/docs/docs.split.test.mjs
// Step 6 of the Docs and Forms plan: the Docs code is split into files that later steps each own. These checks keep the
// split honest: every file exists, no em or en dash, the views still use textContent (never innerHTML for user text),
// and every name the pages and tests import still comes out of the entry files.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const dir = new URL('./', import.meta.url);
const DASH = new RegExp('[' + String.fromCharCode(0x2013, 0x2014) + ']');
const read = (f) => readFileSync(new URL(f, dir), 'utf8');

const CLIENTS = ['docs.client.js', 'docs.client.common.js', 'docs.list.client.js', 'docs.doc.client.js', 'docs.panel.client.js', 'docs.sheet.client.js', 'docs.join.client.js'];
const VIEWS = ['docs.view.shared.js', 'docs.view.list.js', 'docs.view.doc.js', 'docs.view.panel.js', 'docs.view.sheet.js'];
const STYLES = ['docs.css', 'docs.list.css', 'docs.doc.css', 'docs.panel.css', 'docs.sheet.css'];
const ALL = [...CLIENTS, ...VIEWS, 'docs.view.js', ...STYLES, 'DocsPage.astro'];

test('step 6: every split file exists and is not empty', () => {
  for (const f of ALL) {
    assert.ok(existsSync(new URL(f, dir)), `${f} exists`);
    assert.ok(read(f).trim().length > 40, `${f} has content`);
  }
});

test('step 6: no em dash and no en dash in any Docs file or in the plan', () => {
  for (const f of [...ALL, 'docs.split.test.mjs']) assert.ok(!DASH.test(read(f)), `${f} has a dash`);
  const plan = readFileSync(new URL('../../../../docs/build/ADMIN-V3-SUITE-STEP6-PLAN.md', dir), 'utf8');
  assert.ok(!DASH.test(plan), 'the plan has a dash');
});

test('step 6: the views build with textContent; innerHTML only on fixed artwork; no client uses it', () => {
  let artwork = 0;
  for (const f of ['docs.view.js', ...VIEWS]) {
    const src = read(f);
    for (const l of src.split('\n').filter((x) => /innerHTML/.test(x) && !/^\s*\/\//.test(x))) {
      assert.match(l, /fixed artwork only/, `${f}: ${l.trim()}`);
      artwork++;
    }
  }
  assert.ok(artwork <= 3, 'at most 3 fixed artwork lines in all the views');
  for (const f of CLIENTS) assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(read(f)), `${f} writes no markup`);
  // the text goes in through createTextNode, and h() is the one builder
  assert.match(read('docs.view.shared.js'), /document\.createTextNode\(String\(c\)\)/);
  for (const f of VIEWS.slice(1)) assert.match(read(f), /from '\.\/docs\.view\.shared\.js'/, `${f} uses the shared builder`);
});

test('step 6: the barrel holds no code and re-exports every view file', () => {
  const barrel = read('docs.view.js');
  const code = barrel.split('\n').filter((l) => l.trim() && !/^\s*\/\//.test(l));
  assert.equal(code.length, VIEWS.length);
  for (const f of VIEWS) assert.ok(code.includes(`export * from './${f}';`), f);
});

test('step 6: each view file exports what the clients call', () => {
  const need = {
    'docs.view.shared.js': ['h', 'icon', 'appIcon', 'iconBtn', 'time', 'statePage', 'toast'],
    'docs.view.list.js': ['docThumb', 'templateStack', 'listPage'],
    'docs.view.doc.js': ['topbar', 'moreMenu', 'banner', 'docHead', 'partSlot', 'privateBlock', 'notesHead', 'rowSection', 'formatBar', 'skeleton'],
    'docs.view.panel.js': ['commentsPanel', 'newCommentForm', 'historyPanel'],
    'docs.view.sheet.js': ['shareSheet', 'newSheet'],
  };
  for (const [f, names] of Object.entries(need)) {
    const src = read(f);
    for (const n of names) assert.match(src, new RegExp(`export (function|const) ${n}\\b`), `${f} exports ${n}`);
  }
});

test('step 6: the pages still get startList, startDoc, startJoin and STATUS_WORDS from docs.client.js', () => {
  const entry = read('docs.client.js');
  for (const n of ['startList', 'startDoc', 'startJoin', 'STATUS_WORDS']) assert.match(entry, new RegExp(`\\b${n}\\b`), n);
  assert.match(read('DocsPage.astro'), /import \{ startDoc, startList, startJoin \} from '\.\/docs\.client\.js'/);
  assert.match(read('docs.list.client.js'), /export async function startList/);
  assert.match(read('docs.doc.client.js'), /export async function startDoc/);
  assert.match(read('docs.join.client.js'), /export async function startJoin/);
});

test('step 6: every client module imports only files that exist', () => {
  for (const f of [...CLIENTS, ...VIEWS, 'docs.view.js']) {
    for (const m of read(f).matchAll(/from '(\.\/[^']+)'/g)) assert.ok(existsSync(new URL(m[1], dir)), `${f} imports ${m[1]}`);
  }
});

test('step 6: the page loads the five style files, in the order the cascade needs', () => {
  const page = read('DocsPage.astro');
  const at = STYLES.map((f) => page.indexOf(`import './${f}';`));
  for (const i of at) assert.ok(i > 0, 'style imported');
  assert.deepEqual([...at].sort((a, b) => a - b), at, 'base first, then list, doc, panel, sheet');
});

test('step 6: styles stay in their own file (no screen rule in the base, no base token in a screen file)', () => {
  const base = read('docs.css');
  for (const sel of ['.dx .wrap', '.dx .topbar', '.dx .threads', '.dx .sheet ', '.dx .doc-t', '.dx .lay']) assert.ok(!base.includes(sel), `base holds ${sel}`);
  for (const f of STYLES.slice(1)) assert.ok(!/^\.dx \{/m.test(read(f)), `${f} does not redefine the tokens`);
  assert.ok(read('docs.list.css').includes('.dl .dl-prev')); // step 7: the list is drawn in the Admin look, under .dl
  assert.ok(read('docs.doc.css').includes('.dd-card')); // step 8: the doc page is drawn in the Admin look, classes start with dd-
  assert.ok(read('docs.panel.css').includes('.dp-thread')); // step 10: the panels are drawn in the Admin look, classes start with dp-
  assert.ok(read('docs.sheet.css').includes('.dx .sheet '));
});
