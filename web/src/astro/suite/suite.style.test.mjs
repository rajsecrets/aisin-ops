// node --test --test-concurrency=1 web/src/astro/suite/suite.style.test.mjs
// The look rules of the suite (docs/build/ADMIN-V3-SUITE-PLAN.md, D and the hard parts 6, 7, 8, 10, 13, 14, 15, 18): no dark
// mode, no style tag, only the allowed inks, no bare class from brand.css, no italic, one font, three weights, no size under 12.
// DIRS is the suite folder now; the Docs and Forms steps add their own folders to it as each one is redrawn.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

const here = (p) => new URL(p, import.meta.url);
const DIRS = ['.'];
const SERIF_FILES = ['docs.editor.css'];
const files = DIRS.flatMap((d) => readdirSync(here(d)).filter((f) => /\.(css|js|astro)$/.test(f) && !/\.test\./.test(f)).map((f) => ({ f: `${d}/${f}`.replace('./', ''), text: readFileSync(here(`${d}/${f}`), 'utf8') })));
const css = files.filter((x) => x.f.endsWith('.css'));
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);

test('the suite has files to check', () => {
  assert.ok(css.length >= 1 && files.length >= 3, files.map((x) => x.f).join(', '));
});

test('no dark mode words anywhere', () => {
  for (const { f, text } of files) assert.doesNotMatch(text, /prefers-color-scheme|data-theme|theme=dark|color-scheme\s*:\s*dark|colorScheme\s*=|theme-color/i, f);
});

test('no style tag and no inline style written by a script or a view', () => {
  for (const { f, text } of files) {
    assert.doesNotMatch(text, /<style\b/i, f);
    assert.doesNotMatch(text, /\.style\.cssText|setAttribute\(\s*['"]style['"]|style="/, f);
  }
});

test('colours: only the three inks, the greys, crimson and white or black with alpha; no named colour', () => {
  const ALLOWED = ['#1D1D1F', '#515154', '#8A8A8F', '#9B1C2E', '#F5F5F7', '#FFFFFF', '#ECECEF', '#DADADF', '#E2E2E6'];
  for (const { f, text } of css) {
    const c = noComments(text);
    for (const m of c.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) assert.ok(ALLOWED.includes(m[0].toUpperCase()), `${f}: ${m[0]} is not an allowed colour`);
    for (const m of c.matchAll(/rgba?\(([^)]*)\)/g)) assert.match(m[1].replace(/\s/g, ''), /^(0,0,0|255,255,255|60,60,67),[\d.]+$/, `${f}: ${m[0]} is not black or white with alpha`);
    assert.doesNotMatch(c, /(?<![\w-])(red|green|blue|yellow|orange|purple|pink|teal|crimson|gold|cyan)(?![\w-])/i, `${f}: a named colour`);
  }
});

test('crimson (the brand) is used by one rule at most: the one main button', () => {
  for (const { f, text } of css) {
    const c = noComments(text);
    const uses = [...c.matchAll(/([^{}]+)\{[^}]*(?:var\(--aisin\)|#9B1C2E)[^}]*\}/gi)].map((m) => m[1].trim());
    assert.ok(uses.length <= 1, `${f}: crimson in ${uses.join(' | ')}`);
    for (const u of uses) assert.match(u, /is-main/, `${f}: crimson outside the main button: ${u}`);
  }
});

test('every class and id starts with suite-, and none is a bare class of brand.css', () => {
  const BARE = ['btn', 'wrap', 'meta', 'cap', 'glass', 'input', 'textarea', 'empty'];
  const OWN = /^(suite-[\w-]+|is-[\w-]+)$/;
  // the Admin's classes and ids this file may name to place its parts inside the frame
  const FRAME = new Set(['ax', 'ax-body', 'ax-side', 'ax-tabs', 'ax-sidetoggle', 'ax-ic', 'ax-cached', 'ax-title']);
  for (const { f, text } of css) {
    const c = noComments(text).replace(/\{[^}]*\}/g, '{}');
    for (const m of c.matchAll(/\.([A-Za-z][\w-]*)/g)) {
      assert.ok(!BARE.includes(m[1]), `${f}: bare brand.css class .${m[1]}`);
      assert.ok(OWN.test(m[1]) || FRAME.has(m[1]), `${f}: .${m[1]} has no suite- prefix`);
    }
  }
  for (const { f, text } of files.filter((x) => x.f.endsWith('.js'))) {
    for (const m of text.matchAll(/class(?:Name)?\s*=\s*['"]([^'"]+)['"]/g)) for (const k of m[1].split(/\s+/)) assert.ok(OWN.test(k) || /^(ax|p)-/.test(k), `${f}: class ${k}`);
  }
});

test('no italic anywhere in the suite (the doc text is the one exception and lives in the Docs files)', () => {
  for (const { f, text } of files) assert.doesNotMatch(noComments(text), /font-style\s*:\s*(italic|oblique)/i, f);
});

test('fonts: only var(--f) (Satoshi); a serif only in the doc editor sheet; font synthesis off', () => {
  for (const { f, text } of css) {
    const c = noComments(text);
    for (const m of c.matchAll(/font-family\s*:\s*([^;}]+)/g)) {
      const ok = /^var\(--f\)$/.test(m[1].trim()) || (/^var\(--suite-serif\)$/.test(m[1].trim()) && SERIF_FILES.includes(f));
      assert.ok(ok, `${f}: font-family ${m[1]}`);
    }
    for (const m of c.matchAll(/(?<![\w-])font\s*:\s*([^;}]+)/g)) {
      if (/inherit/.test(m[1])) continue;
      assert.match(m[1], /var\(--f\)\s*$/, `${f}: font shorthand ${m[1]} names no font or the wrong one`);
    }
    assert.doesNotMatch(c, /Libre|Baskerville|Georgia|serif/i, `${f}: no named serif outside the editor sheet`);
  }
  assert.match(css.map((x) => x.text).join('\n'), /font-synthesis\s*:\s*none/);
});

test('weights are 400, 500 or 700; sizes are 12, 14, 16, 17, 20 or 24, never under 12', () => {
  for (const { f, text } of css) {
    const c = noComments(text);
    for (const m of c.matchAll(/font-weight\s*:\s*([^;}]+)/g)) assert.match(m[1].trim(), /^(400|500|700|inherit)$/, `${f}: weight ${m[1]}`);
    for (const m of c.matchAll(/(?<![\w-])font\s*:\s*(?:(\d+)\s+)?(\d+)px/g)) {
      if (m[1]) assert.ok(['400', '500', '700'].includes(m[1]), `${f}: weight ${m[1]}`);
      assert.ok([12, 14, 16, 17, 20, 24].includes(Number(m[2])), `${f}: size ${m[2]}px`);
    }
    for (const m of c.matchAll(/font-size\s*:\s*([\d.]+)px/g)) assert.ok([12, 14, 16, 17, 20, 24].includes(Number(m[1])), `${f}: size ${m[1]}px`);
  }
});

test('no em or en dash in any suite file, code and comments included', () => {
  for (const { f, text } of files) assert.ok(!DASH.test(text), f);
});

test('the suite css works only inside the frame it styles: light, no global element rule', () => {
  for (const { f, text } of css) {
    const c = noComments(text).replace(/@keyframes[^{]*\{(?:[^{}]*\{[^}]*\})*[^}]*\}/g, '').replace(/@[a-z-]+[^{]*\{/g, '');
    // every selector names a suite class, the frame (.ax) or :root; never a bare element like a, button or h1 alone
    for (const m of c.matchAll(/(^|\})\s*([^{}@][^{}]*)\{/g)) {
      for (const sel of m[2].split(',')) {
        const s = sel.trim();
        if (!s || s.startsWith('from') || /^\d/.test(s) || s.startsWith('to')) continue;
        assert.match(s, /suite-|^:root|^\.ax\[data-|^\.ax-body|^\.ax\b/, `${f}: selector ${s} is not scoped to the suite or the frame`);
      }
    }
  }
});
