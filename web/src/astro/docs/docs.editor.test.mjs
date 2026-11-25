// node --test --test-concurrency=1 web/src/astro/docs/docs.editor.test.mjs
// Docs step 9 (docs/build/ADMIN-V3-DOCS-STEP9-PLAN.md): the editor text and the format bar. The bar is built from fixed words only,
// every class the client queries in it is drawn by formatBar, the script sets only custom properties, the look rules hold.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const dir = new URL('./', import.meta.url);
const read = (f) => readFileSync(new URL(f, dir), 'utf8');
const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));

class FNode {}
class FText extends FNode { constructor(t) { super(); this.data = t; } get textContent() { return this.data; } }
class FEl extends FNode {
  constructor(tag) { super(); this.tag = tag; this.attrs = {}; this.children = []; this.dataset = {}; this.className = ''; this.innerHTML = ''; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  addEventListener() {}
  append(...kids) { this.children.push(...kids); }
  get textContent() { return this.children.map((c) => c.textContent).join(''); }
  *walk() { yield this; for (const c of this.children) if (c instanceof FEl) yield* c.walk(); }
  findAll(p) { return [...this.walk()].filter(p); }
}
globalThis.Node = FNode;
globalThis.document = { createElement: (t) => new FEl(t), createElementNS: (n, t) => new FEl(t), createTextNode: (t) => new FText(String(t)), body: new FEl('body'), getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] };
const V = await import('./docs.view.doc.js');
const cls = (e) => e.className.split(/\s+/);

const view = read('docs.view.doc.js');
const client = read('docs.doc.client.js');
const css = noComments(read('docs.editor.css'));
const fmtSrc = view.slice(view.indexOf('export function formatBar'), view.indexOf('// ---------- loading'));
const placeSrc = client.slice(client.indexOf('function placeFormat'), client.indexOf("window.visualViewport?.addEventListener('resize'"));

test('the bar has the seven buttons in order, the link field, and the two separators', () => {
  for (const [id, c] of [['dx-fmt', 'fmt'], ['dx-kb', 'kbrow']]) {
    const bar = V.formatBar(id, c);
    assert.equal(bar.attrs.id, id);
    assert.equal(bar.attrs.role, 'toolbar');
    assert.ok(cls(bar).includes(c) && cls(bar).includes('dd-fmt'));
    const btns = bar.findAll((e) => e.tag === 'button' && 'data-cmd' in e.attrs);
    assert.deepEqual(btns.map((b) => b.attrs['data-cmd']), ['bold', 'italic', 'heading', 'bullet', 'ordered', 'link', 'comment']);
    assert.deepEqual(btns.map((b) => b.attrs['aria-label']), ['Bold', 'Italic', 'Heading', 'Bulleted list', 'Numbered list', 'Link', 'Comment']);
    for (const b of btns) assert.equal(b.attrs['aria-pressed'], 'false');
    assert.equal(bar.findAll((e) => cls(e).includes('sep')).length, 2);
    assert.ok(bar.findAll((e) => cls(e).includes('sep') && cls(e).includes('c')).length === 1, 'the .sep.c the client hides for a reader');
    const form = bar.findAll((e) => e.tag === 'form')[0];
    assert.ok('hidden' in form.attrs, 'the link field starts hidden');
    const input = form.findAll((e) => e.tag === 'input')[0];
    assert.equal(input.attrs.type, 'text', 'text, not url: people type aisafetyindia.org without https://');
    assert.equal(input.attrs.inputmode, 'url');
    assert.equal(input.attrs.placeholder, 'aisafetyindia.org or a full link');
    assert.equal(input.attrs['aria-label'], 'Link address');
    assert.equal(form.findAll((e) => e.tag === 'button')[0].textContent, 'Add');
  }
});

test('every class and id the client reads in the bar is drawn by formatBar', () => {
  const sels = [...noComments(client).matchAll(/(?:querySelector(?:All)?|closest)\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
  const mine = sels.filter((s) => /fmt|sep|data-cmd|input/.test(s));
  assert.ok(mine.length >= 5, 'the client does query the bar');
  for (const s of mine) for (const m of s.matchAll(/\.([A-Za-z][\w-]*)/g)) assert.ok(fmtSrc.includes(m[1]), `.${m[1]} is not drawn by formatBar`);
  for (const k of ['fmt-btns', 'fmt-link', 'sep', "'dd-fmt-b'", 'dd-fmt-in', 'dd-fmt-add']) assert.ok(fmtSrc.includes(k), k);
});

test('the bar uses no bare brand.css class, no inline style and no markup string', () => {
  for (const m of fmtSrc.matchAll(/class:\s*[`'"]([^`'"]+)[`'"]/g)) for (const k of m[1].replace(/\$\{[^}]*\}/g, '').split(/\s+/).filter(Boolean)) assert.ok(!['glass', 'btn', 'btn-quiet', 'input'].includes(k), `bare class ${k}`);
  assert.doesNotMatch(fmtSrc, /innerHTML|style\s*:|style=/);
  assert.ok(!DASH.test(fmtSrc));
});

test('placeFormat sets only custom properties: --fx and --fy on the bar, --kb on the touch row', () => {
  assert.doesNotMatch(placeSrc, /\.style\.(left|top|bottom|right|cssText)|setAttribute\(\s*['"]style/, 'no position written by script');
  const props = [...placeSrc.matchAll(/style\.setProperty\(\s*'([^']+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual(props, ['--fx', '--fy', '--kb']);
  assert.doesNotMatch(placeSrc, /- 56\b/, 'the fixed 56px lift is gone');
  assert.match(placeSrc, /offsetHeight/, 'the lift is the bar own measured height');
  assert.match(placeSrc, /\.ax-bar/, 'it flips below when the top would sit under the toolbar');
  assert.ok(!DASH.test(placeSrc));
});

test('placeFormat keeps what it did: the reader bar, the link field closed, pressed states, the phone row', () => {
  for (const k of ["b.classList.toggle('ro'", "c === 'comment' ? !canC : !entry.canWrite", "ed.isActive('bold')", "ed.isActive('link')", ".sep.c').hidden", ".fmt-link').hidden = true", ".fmt-btns').hidden = false", 'if (!entry.canWrite && !canC) return hideFormat()', 'if (PHONE())', "kb.classList.add('on')", "fmt.classList.add('on')"]) assert.ok(placeSrc.includes(k), k);
});

test('the sheet: real italic and bold in Libre Baskerville through one variable, 16/24, synthesis off', () => {
  assert.match(css, /--suite-serif: "Libre Baskerville"/);
  const ed = css.match(/\.dx \.part-slot \.ProseMirror \{[^}]*\}/)[0];
  for (const k of ['font-family: var(--suite-serif)', 'font-size: 16px', 'line-height: 24px', 'font-weight: 400', 'font-synthesis: none', 'white-space: pre-wrap', 'overflow-wrap: anywhere', 'position: relative', 'outline: none']) assert.ok(ed.includes(k), k);
  assert.match(css, /\.part-slot \.ProseMirror strong[^{]*\{ font-weight: 700; \}/);
  assert.match(css, /\.part-slot \.ProseMirror em, \.dx \.part-slot \.ProseMirror i \{ font-style: italic;/);
  assert.match(css, /h2 \{[^}]*font-size: 20px; line-height: 28px; font-weight: 700/);
  assert.match(css, /h3 \{[^}]*font-size: 16px; line-height: 24px; font-weight: 700/);
  assert.match(css, /ul, \.dx \.part-slot \.ProseMirror ol \{[^}]*padding-left: 24px/);
  assert.doesNotMatch(css, /dotted/, 'the dotted underline is gone');
  assert.match(css, /\.is-empty \.ProseMirror::before \{[^}]*attr\(data-placeholder\)[^}]*position: absolute/);
  assert.match(css, /\.anchor \{[^}]*#ECECEF/);
  assert.match(css, /\.anchor\.on \{[^}]*text-decoration-thickness: 2px/);
  assert.match(css, /\.bad-link \{/);
});

test('italic is set by one rule, the editor em and i; no other rule leans anything', () => {
  const uses = [...css.matchAll(/([^{}]+)\{[^}]*font-style\s*:\s*italic[^}]*\}/g)].map((m) => m[1].trim());
  assert.deepEqual(uses, ['.dx .part-slot .ProseMirror em, .dx .part-slot .ProseMirror i']);
  assert.doesNotMatch(css, /oblique/);
});

test('look rules: inks from the list, no crimson, no named colour, no dark mode, no style tag, no dash', () => {
  const ALLOWED = ['#1D1D1F', '#515154', '#8A8A8F', '#9B1C2E', '#F5F5F7', '#FFFFFF', '#ECECEF', '#DADADF', '#E2E2E6'];
  for (const m of css.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) assert.ok(ALLOWED.includes(m[0].toUpperCase()), m[0]);
  for (const m of css.matchAll(/rgba?\(([^)]*)\)/g)) assert.match(m[1].replace(/\s/g, ''), /^(0,0,0|255,255,255|60,60,67),[\d.]+$/, m[0]);
  assert.doesNotMatch(css, /9B1C2E|--aisin|--red/i, 'no crimson in the editor or its bar');
  assert.doesNotMatch(css, /(?<![\w-])(red|green|blue|yellow|orange|purple|pink|teal|crimson|gold|cyan)(?![\w-])/i);
  assert.doesNotMatch(css, /prefers-color-scheme|data-theme|color-scheme\s*:\s*dark|<style/i);
  assert.ok(!DASH.test(read('docs.editor.css')));
  assert.ok(!DASH.test(read('../../../../docs/build/ADMIN-V3-DOCS-STEP9-PLAN.md')));
});

test('look rules: sizes, weights, fonts, widths, the 4px base, classes', () => {
  for (const m of css.matchAll(/font-size\s*:\s*([\d.]+)px/g)) assert.ok([12, 14, 16, 20].includes(Number(m[1])), `size ${m[1]}`);
  for (const m of css.matchAll(/font-weight\s*:\s*([^;}]+)/g)) assert.match(m[1].trim(), /^(400|500|700)$/);
  for (const m of css.matchAll(/font-family\s*:\s*([^;}]+)/g)) assert.match(m[1].trim(), /^var\(--(f|suite-serif)\)$/);
  assert.doesNotMatch(css, /(?<![\w-])font\s*:/, 'longhands only, so a serif can never come in through a shorthand');
  for (const m of css.matchAll(/@media[^{]*\((max|min)-width:\s*(\d+)px\)/g)) assert.equal(Number(m[2]), 760, m[0]);
  for (const m of css.matchAll(/(?<![\w-])(padding|margin|gap|top|right|bottom|left)(?:-\w+)?\s*:\s*([^;}]+)/g)) {
    for (const px of m[2].matchAll(/(-?[\d.]+)px/g)) {
      const v = Math.abs(Number(px[1]));
      assert.ok(v === 0 || v === 2 || v === 6 || v % 4 === 0 || v === 0.5, `${m[0]}: ${px[0]}`);
    }
  }
  const KEPT = new Set(['dx', 'fmt', 'kbrow', 'on', 'sep', 'ic', 'part-slot', 'is-empty', 'ProseMirror', 'anchor', 'bad-link', 'part-err', 'fmt-link']);
  for (const m of css.replace(/\{[^}]*\}/g, '{}').matchAll(/\.([A-Za-z][\w-]*)/g)) assert.ok(/^dd-/.test(m[1]) || KEPT.has(m[1]), `.${m[1]}`);
  assert.doesNotMatch(css, /\.(glass|btn|input|empty|textarea|cap|meta)(?![\w-])/, 'no bare brand.css class');
});

test('the bar and the row: flat white, light shadow, 160ms on the Admin curve, no spring, touch size', () => {
  assert.match(css, /\.dx \.fmt\.dd-fmt \{[^}]*background: #FFFFFF;[^}]*box-shadow: 0 0 0 \.5px rgba\(0, 0, 0, \.1\)/);
  assert.match(css, /left: var\(--fx, 0px\); top: var\(--fy, 0px\)/);
  assert.match(css, /bottom: var\(--kb,/);
  assert.match(css, /transition: opacity \.16s var\(--ax-ease\)/);
  assert.doesNotMatch(css, /spring|bouncy|backdrop-filter: blur|--d-/);
  assert.match(css, /width: var\(--suite-touch\); height: var\(--suite-touch\)/);
  assert.match(css, /\.dd-fmt-in \{[^}]*font-size: 16px/, 'the link field is 16px so a phone does not zoom');
  assert.match(css, /prefers-reduced-motion/);
});
