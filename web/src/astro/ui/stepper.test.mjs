// The kit stepper (ui/stepper.js): every number with minus and plus can also be typed (owner, 25 Nov 2026). The markup
// and the rules (clamp, step, parse, unit) are checked in Node; typing, Enter, blur, Esc, the arrow keys, the limits and
// the one ring in a real browser on a small page served from web/src (skipped, not failed, when no browser can start).
//   node --test web/src/astro/ui/stepper.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { clampStep, parseNum, stepperHtml, typedValue, unitFor } from './stepper.js';

test('stepperHtml: minus, a real number field (spinbutton), the unit as a quiet word, plus; escaped; limits on the field', () => {
  const html = stepperHtml({ id: 'seats', value: 12, min: 1, max: 500, unit: ['seat', 'seats'], labelledBy: 'seats-l', data: { key: 'seats' } });
  assert.match(html, /^<span class="pt-stp pt-stp-w3"><button type="button" class="pt-stp-b" data-stp-d="-1" tabindex="-1" aria-label="One less">/);
  assert.match(html, /<input type="text" inputmode="numeric" autocomplete="off" class="pt-stp-in" id="seats" role="spinbutton" value="12" aria-valuemin="1" aria-valuemax="500" aria-valuenow="12" aria-valuetext="12 seats" aria-labelledby="seats-l"/);
  assert.match(html, /data-key="seats"/);
  assert.match(html, /<span class="pt-stp-u" aria-hidden="true" data-stp-long="seats">seats<\/span><\/label><button type="button" class="pt-stp-b" data-stp-d="1" tabindex="-1" aria-label="One more">/);
  assert.doesNotMatch(html, /<output/, 'the number is a field, never a read-only output');
  const evil = stepperHtml({ id: '"><img src=x onerror=1>', unit: '<b>', label: '"><script>', value: 2 });
  assert.doesNotMatch(evil, /<img|<script|<b>/);
});

test('basics lesson 12: the field is sized from the largest number, so nothing moves while it grows', () => {
  assert.match(stepperHtml({ value: 5, min: 1, max: 9 }), /class="pt-stp pt-stp-w1"/);
  assert.match(stepperHtml({ value: 12, min: 1, max: 120 }), /class="pt-stp pt-stp-w3"/);
  assert.match(stepperHtml({ value: 200, min: 50, max: 2000, step: 50 }), /class="pt-stp pt-stp-w4"/);
  assert.match(stepperHtml({ value: 1, min: 1, max: 9, unit: ['person', 'people'] }), /data-stp-long="person"/, 'the longer word is kept');
  const css = readFileSync(new URL('./parts.css', import.meta.url), 'utf8');
  assert.match(css, /\.pt-stp-w3 \.pt-stp-in\.pt-stp-in \{ width: 3ch; \}/);
  assert.match(css, /field-sizing: fixed/);
});

test('the buttons are off at the limits; a disabled stepper is off everywhere', () => {
  assert.match(stepperHtml({ value: 1, min: 1, max: 3 }), /data-stp-d="-1" tabindex="-1" aria-label="One less" disabled/);
  assert.match(stepperHtml({ value: 3, min: 1, max: 3 }), /data-stp-d="1" tabindex="-1" aria-label="One more" disabled/);
  const off = stepperHtml({ value: 2, min: 1, max: 3, disabled: true });
  assert.equal((off.match(/ disabled/g) || []).length, 3);
  assert.match(off, /class="pt-stp pt-stp-w1 pt-stp-off"/);
});

test('clampStep: min and max, the step counted from min; parseNum reads what people type', () => {
  assert.equal(clampStep(0, { min: 1, max: 10 }), 1);
  assert.equal(clampStep(99, { min: 1, max: 10 }), 10);
  assert.equal(clampStep(17, { min: 0, max: 100, step: 5 }), 15);
  assert.equal(clampStep(18, { min: 0, max: 100, step: 5 }), 20);
  assert.equal(clampStep(NaN, { min: 3, max: 9 }), 3);
  assert.equal(parseNum(' 12 seats '), 12);
  assert.equal(parseNum('1,000'), 1000);
  assert.equal(parseNum('abc'), null);
  assert.equal(parseNum(''), null);
  assert.equal(typedValue('abc', 7, { min: 1, max: 10, step: 1 }), 7, 'not a number keeps the saved one');
  assert.equal(typedValue('400', 7, { min: 1, max: 10, step: 1 }), 10, 'too big is clamped');
  assert.equal(typedValue('137', 200, { min: 50, max: 2000, step: 50 }), 137, 'any whole number in range can be typed');
  assert.equal(typedValue('12.6', 1, { min: 1, max: 99, step: 1 }), 13, 'kept whole');
});

test('unitFor: one and many', () => {
  assert.equal(unitFor(['person', 'people'], 1), 'person');
  assert.equal(unitFor(['person', 'people'], 4), 'people');
  assert.equal(unitFor('day', 1), 'day');
  assert.equal(unitFor('day', 2), 'days');
  assert.equal(unitFor('days', 1), 'day');
  assert.equal(unitFor('', 3), '');
});

// ---------- in a real browser ----------
const SRC = fileURLToPath(new URL('../../', import.meta.url)); // web/src
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/astro/ui/parts.css"></head><body>
<span id="l">Seats</span><span id="box"></span><button type="button" id="after">After</button>
<script type="module">
import { stepperHtml } from '/astro/ui/stepper.js';
document.getElementById('box').innerHTML = stepperHtml({ id: 'seats', value: 12, min: 1, max: 40, unit: ['seat', 'seats'], labelledBy: 'l' });
window.changes = [];
document.addEventListener('change', (e) => window.changes.push(e.target.value));
window.ready = true;
</script></body></html>`;

function serve() {
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    if (path === '/') return void res.writeHead(200, { 'content-type': TYPES['.html'] }).end(PAGE);
    const file = join(SRC, normalize(decodeURIComponent(path)).replace(/^([/\\])+/, ''));
    if (!file.startsWith(SRC) || !existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' }).end(readFileSync(file));
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done(server)));
}

test('in a browser: type and Enter, type and leave, Esc, arrows, Home and End, minus and plus, limits, one ring', async (t) => {
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    return t.skip('playwright is not installed');
  }
  let browser;
  try {
    browser = await chromium.launch();
  } catch {
    return t.skip('no browser can start here');
  }
  const server = await serve();
  try {
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.ready);
    const input = page.locator('#seats');
    const unit = page.locator('.pt-stp-u');
    const changes = () => page.evaluate(() => window.changes.slice());

    // click the number and type: focus selects it, so typing replaces it; Enter saves once
    await input.click();
    await page.keyboard.type('25');
    assert.deepEqual(await changes(), [], 'nothing is saved while typing');
    await page.keyboard.press('Enter');
    assert.equal(await input.inputValue(), '25');
    assert.deepEqual(await changes(), ['25']);

    // Esc puts the saved number back
    await page.keyboard.press('Control+A');
    await page.keyboard.type('9');
    await page.keyboard.press('Escape');
    assert.equal(await input.inputValue(), '25');

    // too big is clamped on leaving the field; the unit follows
    await page.keyboard.press('Control+A');
    await page.keyboard.type('400');
    await page.locator('#after').click();
    assert.equal(await input.inputValue(), '40');
    assert.equal(await page.locator('.pt-stp-b[data-stp-d="1"]').isDisabled(), true, 'plus is off at the top');
    assert.deepEqual(await changes(), ['25', '40']);

    // not a number: the saved one stays, no change
    await input.click();
    await page.keyboard.type('abc');
    await page.keyboard.press('Tab');
    assert.equal(await input.inputValue(), '40');
    assert.deepEqual(await changes(), ['25', '40']);

    // arrow keys, Home, End
    await input.focus();
    await page.keyboard.press('ArrowDown');
    assert.equal(await input.inputValue(), '39');
    await page.keyboard.press('Home');
    assert.equal(await input.inputValue(), '1');
    assert.equal(await unit.innerText(), 'seat');
    assert.equal(await input.getAttribute('aria-valuetext'), '1 seat');
    assert.equal(await page.locator('.pt-stp-b[data-stp-d="-1"]').isDisabled(), true, 'minus is off at the bottom');

    // basics lesson 12: minus and plus stay put from 1 (seat) to the top (seats)
    const xs = () => page.evaluate(() => [...document.querySelectorAll('.pt-stp-b')].map((b) => Math.round(b.getBoundingClientRect().x)));
    const atOne = await xs();
    await page.keyboard.press('End');
    assert.equal(await input.inputValue(), '40');
    assert.deepEqual(await xs(), atOne, 'the plus x stays put as the number grows');
    await page.keyboard.press('Home');

    // plus by mouse; the focus stays in the field
    await page.locator('.pt-stp-b[data-stp-d="1"]').click();
    await page.locator('.pt-stp-b[data-stp-d="1"]').click();
    assert.equal(await input.inputValue(), '3');
    assert.equal(await unit.innerText(), 'seats');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'seats');

    // one ring: on the field's box, none on the input
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    const rings = await page.evaluate(() => {
      const i = document.getElementById('seats');
      const f = i.closest('.pt-stp-f');
      return [getComputedStyle(i).outlineStyle, getComputedStyle(f).outlineStyle, getComputedStyle(f).outlineWidth];
    });
    assert.deepEqual(rings, ['none', 'solid', '2px']);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.close();
  }
});
