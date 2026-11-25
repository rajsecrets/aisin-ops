// Guard (owner rule 9, 24 Nov 2026): every thing people work on has a right-click menu. A row or card that acts (opens
// something, moves a person, reads a week) must carry a right-click hook: a data-ctx attribute (bound with ui/ctx.js), or
// come from the table part (ui/table.js puts data-ctx on every row). The check reads the page views' markup, so a new
// row drawn without the hook fails here before anyone sees it.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const here = new URL('../', import.meta.url);
const docs = new URL('../../docs/', import.meta.url);

// what makes a tag "something people work on"
const ACTS = [/class="ax-rowlink"/, /\bdata-open=/, /\bdata-row=/, /\bdata-face=/, /\bdata-week=/, /\bdata-person\b/, /draggable="true"/, /class="(?:td-card|ss-tk|ce-bd)\b/];
// tags that act but are not things: controls, sort heads, view tabs, the sidebar
const NOT_THINGS = [/class="p-toolbar-btn/, /\bdata-sort=/, /\bdata-view=/, /\bdata-menu=/, /\bdata-retry\b/, /class="pt-th"/];
// pages whose rows are switches to sheets of this page only (Settings rows open their own sheet)
const SKIP = { 'settings.view.js': [/data-view=/] };

const files = () => [
  ...readdirSync(here).filter((f) => f.endsWith('.view.js')).map((f) => [f, new URL(f, here)]),
  ['docs.view.list.js', new URL('docs.view.list.js', docs)],
];

const tagsOf = (src) => src.match(/<(?:a|button|li|tr|div|article|section)\b[^<>]*>/g) || [];

test('right click: every row or card that acts carries a data-ctx hook', () => {
  const missing = [];
  for (const [name, url] of files()) {
    const src = readFileSync(url, 'utf8');
    for (const tag of tagsOf(src)) {
      if (!ACTS.some((r) => r.test(tag))) continue;
      if (NOT_THINGS.some((r) => r.test(tag))) continue;
      if ((SKIP[name] || []).some((r) => r.test(tag))) continue;
      if (!/data-ctx/.test(tag)) missing.push(`${name}: ${tag.slice(0, 110)}`);
    }
  }
  // h() based views (docs.view.list.js) write attributes as object keys
  const list = readFileSync(new URL('docs.view.list.js', docs), 'utf8');
  for (const m of list.matchAll(/h\('a', \{ class: '(?:ax-rowlink|dl-prev)'[^}]*\}/g)) if (!/'data-ctx'/.test(m[0])) missing.push(`docs.view.list.js: ${m[0].slice(0, 110)}`);
  assert.deepEqual(missing, [], `rows and cards with no right-click hook:\n${missing.join('\n')}`);
});

test('right click: the table part puts the hook on every row', () => {
  const src = readFileSync(new URL('../../ui/table.js', import.meta.url), 'utf8');
  assert.match(src, /data-row="\$\{esc\(k\)\}" data-ctx="row"/);
});
