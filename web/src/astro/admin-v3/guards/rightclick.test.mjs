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

// U89: a menu opened by a pointer has no item lit; from the keyboard the first item wears the kit's focus grey, never the
// filled black of a pick
test('right click: no item is lit when a pointer opens the menu; a key lit item is the kit focus grey', () => {
  const ctx = readFileSync(new URL('../../ui/ctx.js', import.meta.url), 'utf8');
  assert.match(ctx, /if \(keyboard\) btns\(\)\[0\]\?\.focus\(\);\s*else el\.focus\(/);
  assert.doesNotMatch(ctx, /^\s*btns\(\)\[0\]\?\.focus\(\);$/m);
  const css = readFileSync(new URL('../../ui/parts.css', import.meta.url), 'utf8');
  assert.match(css, /\.pt-mi:focus-visible \{ background: #F2F2F5; color: var\(--ax-label\);/);
  assert.doesNotMatch(css, /\.pt-mi:hover, \.pt-mi:focus-visible \{ background: var\(--ax-label\)/);
});

// U88: one menu size everywhere: only the kit (ui/parts.css, and ui/phone.css for the phone sheet) styles the menu and its
// items, so no page draws a smaller or tighter menu of its own
test('right click: one kit menu size; no page stylesheet restyles .pt-menu or .pt-mi', async () => {
  const { readdirSync: rd, statSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const top = fileURLToPath(new URL('../../', import.meta.url));
  const found = [];
  const walk = (dir) => {
    for (const f of rd(dir)) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) { if (!/node_modules|paraglide/.test(f)) walk(p); continue; }
      if (!/\.(css|astro)$/.test(f) || /[\\/]ui[\\/](parts|phone)\.css$/.test(p)) continue;
      const src = readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      if (/\.pt-(menu|mi)\b[^{]*\{/.test(src)) found.push(p.slice(top.length));
    }
  };
  walk(top);
  assert.deepEqual(found, [], `menu styles outside the kit:\n${found.join('\n')}`);
});
