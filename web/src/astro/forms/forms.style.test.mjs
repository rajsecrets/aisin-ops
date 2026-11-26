// node --test --test-concurrency=1 web/src/astro/forms/forms.style.test.mjs
// The look rules of the Forms files (docs/build/ADMIN-V3-FORMS-PLAN.md, ADMIN-V3-SUITE-PLAN.md D and the hard parts 6 to 15):
// no dark mode, no style tag or style attribute, only the allowed inks, crimson on a short list of rules, no bare class of
// brand.css, no italic, Satoshi only, three weights, no size under 12, no dash, every selector scoped to .fx, one phone width.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

const here = (p) => new URL(p, import.meta.url);
const files = readdirSync(here('.')).filter((f) => /\.(css|js)$/.test(f)).map((f) => ({ f, text: readFileSync(here(f), 'utf8') }));
const css = files.filter((x) => x.f.endsWith('.css'));
const js = files.filter((x) => x.f.endsWith('.js'));
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);

test('the Forms files exist: the shared sheet and the four screens', () => {
  for (const n of ['forms.css', 'forms.list.css', 'forms.answer.css', 'forms.build.css', 'forms.results.css']) assert.ok(css.some((x) => x.f === n), n);
});

test('no dark mode words anywhere', () => {
  for (const { f, text } of files) assert.doesNotMatch(text, /prefers-color-scheme|data-theme|theme=dark|color-scheme\s*:\s*dark|colorScheme\s*=|theme-color/i, f);
});

test('no style tag, no style attribute, no inline style written by a script or a view', () => {
  for (const { f, text } of files) {
    assert.doesNotMatch(text, /<style\b/i, f);
    assert.doesNotMatch(text, /\.style\.cssText|setAttribute\(\s*['"]style['"]|style="/, f);
  }
});

test('colours: only the three inks, the greys, crimson and white or black with alpha; no named colour', () => {
  // #F7F5F0 is the approved cream (the Live card, the email preview), the same as Docs
  const ALLOWED = ['#1D1D1F', '#515154', '#8A8A8F', '#9B1C2E', '#F5F5F7', '#FFFFFF', '#ECECEF', '#DADADF', '#E2E2E6', '#F7F5F0'];
  for (const { f, text } of css) {
    const c = noComments(text);
    for (const m of c.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) assert.ok(ALLOWED.includes(m[0].toUpperCase()), `${f}: ${m[0]} is not an allowed colour`);
    for (const m of c.matchAll(/rgba?\(([^)]*)\)/g)) assert.match(m[1].replace(/\s/g, ''), /^(0,0,0|255,255,255|60,60,67),[\d.]+$/, `${f}: ${m[0]} is not black or white with alpha`);
    assert.doesNotMatch(c, /(?<![\w-])(red|green|blue|yellow|orange|purple|pink|teal|crimson|gold|cyan)(?![\w-])/i, `${f}: a named colour`);
  }
});

test('crimson is used by a short list of rules only: the main button, the chosen mark, an error, an invalid field', () => {
  const OK = [/is-main/, /^\.fx, #v2-topr$/, /\.fx-mark\.on/, /\.fx-err/, /\.fx-banner\.is-bad/, /\.fx-group\.is-invalid/];
  let n = 0;
  for (const { f, text } of css) {
    const c = noComments(text);
    for (const m of c.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      if (!/var\(--fx-red\)|#9B1C2E/i.test(m[2])) continue;
      const sel = m[1].trim();
      n++;
      assert.ok(OK.some((re) => re.test(sel)), `${f}: crimson in ${sel}`);
    }
  }
  assert.ok(n >= 4 && n <= 8, `crimson rules: ${n}`);
  // never a time or a date
  for (const { f, text } of css) assert.doesNotMatch(noComments(text), /\.fx-(time|when-line|closes)[^{]*\{[^}]*fx-red/, f);
});

test('every class is a Forms class (fx-, is-, on, vh) and none is a bare class of brand.css', () => {
  const BARE = ['btn', 'wrap', 'meta', 'cap', 'glass', 'input', 'textarea', 'empty', 'time', 'lay', 'topbar', 'segmented', 'icon-btn'];
  // pt- classes are the shared kit's (web/src/astro/ui): the table, the face, the pills Forms reuses (AGENT-GUIDE section 6)
  const OWN = /^(fx(-[\w-]+)?|pt-[\w-]+|is-[\w-]+|on|vh|ax-(title|bar)|fx-framed)$/;
  for (const { f, text } of css) {
    const c = noComments(text).replace(/\{[^}]*\}/g, '{}');
    for (const m of c.matchAll(/\.([A-Za-z][\w-]*)/g)) {
      assert.ok(!BARE.includes(m[1]), `${f}: bare brand.css class .${m[1]}`);
      assert.ok(OWN.test(m[1]), `${f}: .${m[1]} has no fx- prefix`);
    }
  }
  for (const { f, text } of js.filter((x) => /view\.js$|list\.js$|fx\.frame\.js$/.test(x.f))) {
    for (const m of text.matchAll(/class="([^"$]+)"/g)) for (const k of m[1].split(/\s+/)) assert.ok(OWN.test(k), `${f}: class ${k}`);
  }
});

test('no italic anywhere in Forms', () => {
  for (const { f, text } of files) assert.doesNotMatch(noComments(text), /font-style\s*:\s*(italic|oblique)/i, f);
});

test('fonts: only var(--f) (Satoshi), no serif, font synthesis off', () => {
  for (const { f, text } of css) {
    const c = noComments(text);
    for (const m of c.matchAll(/font-family\s*:\s*([^;}]+)/g)) assert.match(m[1].trim(), /^(var\(--f\)|inherit)$/, `${f}: font-family ${m[1]}`);
    for (const m of c.matchAll(/(?<![\w-])font\s*:\s*([^;}]+)/g)) {
      if (/inherit/.test(m[1])) continue;
      if (/var\(--fx-serif\)\s*$/.test(m[1])) continue; // checked below: one rule only
      assert.match(m[1], /var\(--f(, [^)]*)?\)\s*$/, `${f}: font shorthand ${m[1]} names no font or the wrong one`);
    }
    // the one serif (owner, 24 Nov 2026): defined once as --fx-serif in forms.css, used only by the Live card's title
    const noSerifVar = c.replace(/--fx-serif:[^;]+;/g, '').replace(/sans-serif/g, '');
    assert.doesNotMatch(noSerifVar, /Libre|Baskerville|Georgia|(?<!-)serif(?!\))/i, `${f}: no serif`);
    for (const m of c.matchAll(/([^{}]+)\{([^}]*var\(--fx-serif\)[^}]*)\}/g)) assert.match(m[1].trim(), /^\.fx \.fx-htitle$/, `${f}: the serif only on the Live card title`);
  }
  assert.match(css.map((x) => x.text).join('\n'), /font-synthesis\s*:\s*none/);
});

// inside a phone block (under 760 px) Apple's phone sizes are allowed too: 13 (footnote) and 15 (subhead), as every
// phone screen of the Admin (docs/build/APPLE-MOBILE-GUIDE.md section 4; mockups/m27-phone-declutter)
const phoneRanges = (c) => {
  const out = [];
  for (const m of c.matchAll(/@media \(max-width: 760px\)\s*\{/g)) {
    let d = 1;
    let i = m.index + m[0].length;
    for (; i < c.length && d; i++) d += c[i] === '{' ? 1 : c[i] === '}' ? -1 : 0;
    out.push([m.index, i]);
  }
  return out;
};
test('weights are 400, 500 or 700; sizes are 12, 14, 16, 17 or 24 (13 and 15 on a phone), never under 12', () => {
  for (const { f, text } of css) {
    const c = noComments(text);
    const ph = phoneRanges(c);
    const ok = (n, at) => [12, 14, 16, 17, 24].includes(n) || ([13, 15].includes(n) && ph.some(([a, b]) => at > a && at < b));
    for (const m of c.matchAll(/font-weight\s*:\s*([^;}]+)/g)) assert.match(m[1].trim(), /^(400|500|700|inherit)$/, `${f}: weight ${m[1]}`);
    for (const m of c.matchAll(/(?<![\w-])font\s*:\s*(?:(\d+)\s+)?(\d+)px/g)) {
      if (m[1]) assert.ok(['400', '500', '700'].includes(m[1]), `${f}: weight ${m[1]}`);
      assert.ok(ok(Number(m[2]), m.index), `${f}: size ${m[2]}px`);
    }
    for (const m of c.matchAll(/font-size\s*:\s*([\d.]+)px/g)) assert.ok(ok(Number(m[1]), m.index), `${f}: size ${m[1]}px`);
  }
});

test('no em or en dash in any Forms file, code, comments and tests included', () => {
  for (const f of readdirSync(here('.')).filter((n) => /\.(css|js|mjs)$/.test(n))) assert.ok(!DASH.test(readFileSync(here(f), 'utf8')), f);
});

test('every selector is scoped to .fx (or the frame\'s title and toolbar), never a bare element rule', () => {
  for (const { f, text } of css) {
    const c = noComments(text).replace(/@keyframes[^{]*\{(?:[^{}]*\{[^}]*\})*[^}]*\}/g, '').replace(/@[a-z-]+[^{]*\{/g, '');
    for (const m of c.matchAll(/(^|\})\s*([^{}@][^{}]*)\{/g)) {
      for (const sel of m[2].split(/,(?![^(]*\))/)) {
        const s = sel.trim();
        if (!s) continue;
        assert.match(s, /^(:where\(\.fx|\.fx\b|#v2-topr|html\.fx-framed|body:has\(\.fx|\.fx-)/, `${f}: selector ${JSON.stringify(s)} is not scoped to Forms`);
      }
    }
  }
});

test('the phone width is the one named width (760) and the panel width lives in suite.size.js only', () => {
  for (const { f, text } of css) {
    const c = noComments(text);
    for (const m of c.matchAll(/@media\b([^{]*)\{/g)) {
      for (const w of m[1].matchAll(/(max|min)-width\s*:\s*([\d.]+)px/g)) assert.equal(Number(w[2]), 760, `${f}: ${m[0].trim()} is a third width`);
    }
    assert.doesNotMatch(c, /1040px|1000px/, `${f}: the panel width is in suite/suite.size.js`);
  }
  const size = readFileSync(here('../suite/suite.size.js'), 'utf8');
  assert.match(size, /PHONE\s*=\s*760/);
  assert.match(size, /PANEL\s*=\s*1040/);
  assert.match(readFileSync(here('fx.frame.js'), 'utf8'), /from '\.\.\/suite\/suite\.size\.js'/);
});

test('light only: the sheets say so, and the document never asks for a dark scheme', () => {
  assert.match(css.find((x) => x.f === 'forms.css').text, /color-scheme:\s*light/);
});
