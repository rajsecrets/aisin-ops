// The native control guard (owner, 25 Nov 2026: the browser's own select list and date picker "look like the
// operating system, not us"). No page in web/src/astro draws a native <select>, a date, time, month or week field, or
// opens the browser picker, and neither does any file the member pages load from web/src/static (cohort/free-hours.js and the rest). Use the kit: ui/select.js (selectHtml, timeHtml) and ui/datepick.js (dateHtml) or
// calendar.js. Only the kit's own files may mention them.
//   node --test web/src/astro/admin-v3/guards/native.test.mjs
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const ROOT = fileURLToPath(new URL('../../', import.meta.url)); // web/src/astro
const STATIC = fileURLToPath(new URL('../../../static/', import.meta.url)); // web/src/static (served to the member pages)
const KIT = new Set(['ui/select.js', 'ui/datepick.js']);
const files = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (name === 'node_modules' || name.startsWith('.')) return [];
    return statSync(p).isDirectory() ? files(p) : [p];
  });

const RULES = [
  [/<select\b/i, 'a native <select>'],
  [/\bh\(\s*['"]select['"]/, "h('select')"],
  [/^\s*['"](select|option)['"]\s*,/, "h('select') or h('option') written over two lines"],
  [/\bh\(\s*['"]option['"]/, "h('option')"],
  [/createElement(NS)?\([^)]*['"]select['"]/, "createElement('select')"],
  [/\btype\s*=\s*["'](date|time|datetime-local|month|week)["']/i, 'a native date or time field'],
  [/\bh\(\s*['"]input['"]\s*,\s*\{[^}]*\btype\s*:\s*['"](date|time|datetime-local|month|week)['"]/, 'a native date or time field'],
  [/\.type\s*=\s*['"](date|time|datetime-local|month|week)['"]/, 'a native date or time field'],
  [/\.showPicker\s*\(/, "the browser's own picker"],
  [/<optgroup\b|<option\b/i, 'a native option list'],
];

test('no native select, date or time field anywhere in web/src/astro or web/src/static (the kit menu and calendar only)', () => {
  const bad = [];
  for (const f of [...files(ROOT), ...files(STATIC)]) {
    const rel = (f.startsWith(STATIC) ? 'static/' + relative(STATIC, f) : relative(ROOT, f)).split(sep).join('/');
    if (!/\.(js|mjs|ts|astro|html)$/.test(rel) || /\.test\.mjs$|fakedom\.mjs$/.test(rel) || KIT.has(rel)) continue;
    const lines = readFileSync(f, 'utf8').split(/\r?\n/);
    lines.forEach((line, i) => {
      for (const [re, what] of RULES) if (re.test(line)) bad.push(`${rel}:${i + 1} ${what}`);
    });
  }
  assert.deepEqual(bad, [], `Use ui/select.js or ui/datepick.js instead:\n${bad.join('\n')}`);
});

test('the guard itself catches each kind', () => {
  const hit = (s) => RULES.some(([re]) => re.test(s));
  for (const s of ['<select id="x">', "h('select', {})", "document.createElement('select')", '<input type="date">', "<input type='time'>", "h('input', { type: 'date' })", "i.type = 'datetime-local'", 'el.showPicker()', '<option value="a">', "            'select',", "h('option', { value })"])
    assert.ok(hit(s), s);
  for (const s of ["{ key: 'applied', type: 'date', cell }", 'selectHtml({ id })', 'aria-selected="true"', 'user-select: none'])
    assert.ok(!hit(s), s);
});
