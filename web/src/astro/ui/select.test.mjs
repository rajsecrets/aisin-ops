// The kit menu (select.js) and the date and time fields (datepick.js) that replace every native select, date and time
// field (owner, 25 Nov 2026). The markup is checked here in Node; the behaviour (mouse, keys, a custom city, Tab out,
// Esc) in a real browser on a small page served from web/src (skipped, not failed, when no browser can start).
//   node --test web/src/astro/ui/select.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { dateHtml, timeHtml, timeOptions, to24, timeWords } from './datepick.js';
import { jumpTo, labelFor, listHtml, normOption, selectHtml, withValue } from './select.js';

const unattr = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

test('selectHtml: a quiet button with the value, a chevron, a hidden input for the post, everything escaped', () => {
  const html = selectHtml({ id: 'f-co', name: 'cohort', value: 'c2', label: 'Cohort', options: [['all', 'All cohorts'], ['c2', 'Cohort <2>']], data: { act: 'set', kindOf: 'json' }, cls: 'my-field' });
  assert.match(html, /^<button type="button" class="pt-pick my-field" id="f-co" value="c2" aria-haspopup="listbox" aria-expanded="false" aria-label="Cohort" data-act="set" data-kind-of="json" data-opts="/);
  assert.match(html, /<span class="pt-pick-v">Cohort &lt;2&gt;<\/span><svg class="pt-pick-i"/);
  assert.match(html, /<input type="hidden" name="cohort" value="c2" data-sel-for="f-co">$/);
  assert.doesNotMatch(html, /<select|<option/);
  const evil = selectHtml({ id: 'x"><img src=x onerror=1>', value: '"><b>', options: [['"><b>', '<script>alert(1)</script>']] });
  assert.doesNotMatch(evil, /<img|<script|<b>/);
  const cfg = JSON.parse(unattr(evil.match(/data-opts="([^"]*)"/)[1]));
  assert.equal(cfg.o[0].label, '<script>alert(1)</script>', 'the JSON round trips through the attribute');
});

test('selectHtml: the placeholder when nothing is chosen; labelledBy names the button with its label and value', () => {
  const html = selectHtml({ id: 'q', labelledBy: 'q-l', options: [['a', 'A']], placeholder: 'Choose a track' });
  assert.match(html, /aria-labelledby="q-l q"/);
  assert.match(html, /<span class="pt-pick-v pt-pick-ph">Choose a track<\/span>/);
  assert.match(selectHtml({ options: [], title: true, cls: 'hk-h1' }), /class="pt-pick pt-pick-title hk-h1"/, 'a title keeps its type');
  assert.match(selectHtml({ options: [], disabled: true, required: true, invalid: true }), /aria-required="true" aria-invalid="true" disabled/);
  assert.match(selectHtml({ value: 'gone', options: [['a', 'A'], ['b', 'B']] }), /value="a".*>A<\/span>/, 'like the browser list: an unknown value means the first row');
});

test('a custom value is shown, kept as its own row and checked; the custom row comes last', () => {
  const custom = { label: 'Other place...' };
  const list = withValue([['Delhi', 'Delhi'], ['Bengaluru', 'Bengaluru']], 'Pune', custom);
  assert.deepEqual(list.at(-1), { value: 'Pune', label: 'Pune', custom: true });
  assert.deepEqual(labelFor(list, 'Pune', { custom }), { text: 'Pune', empty: false });
  assert.deepEqual(labelFor([['a', 'A']], 'zz'), { text: 'Choose one', empty: true }, 'without custom, an unknown value is not shown');
  const html = selectHtml({ id: 'city', value: 'Pune', options: [['Delhi', 'Delhi']], custom });
  assert.match(html, /<span class="pt-pick-v">Pune<\/span>/);
  const rows = listHtml(list, 'Pune', { base: 'b', custom });
  assert.match(rows, /id="b-o2" data-i="2" aria-selected="true"><span class="pt-lc"><svg/);
  assert.match(rows, /<span class="pt-sep" role="separator"><\/span><div role="option" class="pt-lo pt-lo-cu" id="b-cu" data-custom="1" aria-selected="false"><span class="pt-lc"><\/span><span class="pt-lt">Other place\.\.\.<\/span><\/div>$/);
});

test('listHtml: groups with quiet titles, counts as a plain number on the right (never in brackets), one check', () => {
  const list = [
    { value: 'inbox', label: 'Inbox', count: 2, group: 'Mailboxes' },
    { value: 'sent', label: 'Sent', group: 'Mailboxes' },
    { value: 'f1', label: 'Apply form', count: 12, group: 'Form replies' },
  ].map(normOption);
  const html = listHtml(list, 'inbox', { base: 'b' });
  assert.equal((html.match(/role="group"/g) || []).length, 2);
  assert.match(html, /<div role="group" aria-labelledby="b-g1"><div class="pt-lg" id="b-g1" role="presentation">Mailboxes<\/div>/);
  assert.match(html, /<span class="pt-lt">Inbox<\/span><span class="pt-ln">2<\/span>/);
  assert.doesNotMatch(html, /\(\d+/);
  assert.equal((html.match(/aria-selected="true"/g) || []).length, 1);
  assert.equal((html.match(/<svg/g) || []).length, 1, 'the check is drawn on the chosen row only');
});

test('type to jump: the next row that starts with the letters; the same letter again cycles', () => {
  const list = ['Bengaluru', 'Delhi', 'Dehradun', 'Mumbai'].map((x) => normOption([x, x]));
  assert.equal(jumpTo(list, 'd', -1), 1);
  assert.equal(jumpTo(list, 'd', 1), 2, 'd again moves on to Dehradun');
  assert.equal(jumpTo(list, 'dd', 2), 1, 'and round again');
  assert.equal(jumpTo(list, 'deh', 0), 2);
  assert.equal(jumpTo(list, 'mu', 3), 3, 'more letters stay on a row that still matches');
  assert.equal(jumpTo(list, 'x', 0), -1);
});

test('time fields: a row every step minutes, words for people, HH:MM for the code, any other time typed', () => {
  assert.equal(timeOptions(30).length, 48);
  assert.deepEqual(timeOptions(30)[19], ['09:30', '9:30 am']);
  assert.equal(timeOptions(15).length, 96);
  assert.equal(to24('9:30 pm'), '21:30');
  assert.equal(to24('930'), '09:30');
  assert.equal(to24('12 am'), '00:00');
  assert.equal(to24('nope'), null);
  assert.equal(timeWords('21:30'), '9:30 pm');
  const html = timeHtml({ id: 't', name: 'time', value: '09:45', step: 30 });
  assert.match(html, /value="09:45"/);
  assert.match(html, /<span class="pt-pick-v">9:45 am<\/span>/, 'an off-step time is kept and shown in words');
  assert.match(unattr(html), /"c":\{"label":"Other time...","placeholder":"For example 9:45 am","kind":"time"\}/);
  assert.match(timeHtml({ value: '18:00' }), /<span class="pt-pick-v">6:00 pm<\/span>/);
});

test('date fields: a quiet button with the date in words; the ISO value for the code; limits travel with it', () => {
  const html = dateHtml({ id: 'd', name: 'date', value: '2026-11-26', min: '2026-11-01', label: 'Day' });
  assert.match(html, /^<button type="button" class="pt-pick pt-date" id="d" value="2026-11-26" aria-haspopup="dialog" aria-expanded="false" aria-label="Day"/);
  assert.match(html, /<span class="pt-pick-v">Thu 26 Nov 2026<\/span>/);
  assert.match(unattr(html), /data-date="\{"min":"2026-11-01","label":"Day"\}"/);
  assert.match(html, /<input type="hidden" name="date" value="2026-11-26" data-sel-for="d">$/);
  assert.match(dateHtml({ value: 'soon' }), /value="" .*pt-pick-ph">Choose a date</);
  assert.doesNotMatch(dateHtml({ id: '"><x>', label: '<x>' }), /<x>/);
});

// ---------- in a real browser ----------
const SRC = fileURLToPath(new URL('../../', import.meta.url)); // web/src
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/astro/ui/parts.css"></head><body>
<form id="f"><label id="city-l" for="city">City</label><span id="city-box"></span><button type="button" id="after">After</button>
<span id="date-box"></span><span id="time-box"></span></form>
<script type="module">
import { selectHtml } from '/astro/ui/select.js';
import { dateHtml, timeHtml } from '/astro/ui/datepick.js';
document.getElementById('city-box').innerHTML = selectHtml({ id: 'city', name: 'city', labelledBy: 'city-l', value: 'Delhi',
  options: [{ value: 'Delhi', label: 'Delhi', group: 'Cities with a hub', count: 3 }, { value: 'Bengaluru', label: 'Bengaluru', group: 'Cities with a hub' }, { value: 'Dehradun', label: 'Dehradun', group: 'Others' }, { value: 'Mumbai', label: 'Mumbai', group: 'Others' }],
  custom: { label: 'Other place...', placeholder: 'Type a city' } });
document.getElementById('date-box').innerHTML = dateHtml({ id: 'day', name: 'day', value: '2026-11-26', today: '2026-11-25', label: 'Day' });
document.getElementById('time-box').innerHTML = timeHtml({ id: 'tm', name: 'tm', value: '09:30' });
window.changes = [];
document.addEventListener('change', (e) => window.changes.push(e.target.id + '=' + e.target.value));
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

test('in a browser: mouse and keys choose, a custom city is added and kept, Tab moves on, Esc closes, dates and times post', async (t) => {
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
    const city = page.locator('#city');
    assert.equal(await city.getAttribute('aria-expanded'), 'false');

    // mouse: open, the chosen row is checked, pick Mumbai
    await city.click();
    const lb = page.locator('.pt-lb[role="listbox"]');
    await lb.waitFor();
    assert.equal(await city.getAttribute('aria-expanded'), 'true');
    assert.equal(await lb.locator('[aria-selected="true"]').innerText(), 'Delhi\n3');
    assert.deepEqual(await lb.locator('.pt-lg').allInnerTexts(), ['Cities with a hub', 'Others']);
    const font = await lb.locator('.pt-lo').first().evaluate((e) => [getComputedStyle(e).height, getComputedStyle(e).fontSize]);
    assert.deepEqual(font, ['32px', '14px']);
    await lb.getByText('Mumbai').click();
    assert.equal(await lb.count(), 0);
    assert.equal(await city.evaluate((b) => b.value), 'Mumbai');
    assert.equal(await page.evaluate(() => new FormData(document.getElementById('f')).get('city')), 'Mumbai');
    assert.equal(await city.innerText(), 'Mumbai');

    // keyboard: Down opens, type to jump, Enter picks, focus comes back
    await city.focus();
    await page.keyboard.press('ArrowDown');
    await lb.waitFor();
    await page.keyboard.type('deh');
    await page.keyboard.press('Enter');
    assert.equal(await city.evaluate((b) => b.value), 'Dehradun');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'city');

    // Esc closes without a change
    await page.keyboard.press('Enter');
    await lb.waitFor();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Escape');
    assert.equal(await lb.count(), 0);
    assert.equal(await city.evaluate((b) => b.value), 'Dehradun');

    // Tab: closes, picks nothing, moves to the next thing
    await page.keyboard.press('Enter');
    await lb.waitFor();
    await page.keyboard.press('Tab');
    assert.equal(await lb.count(), 0);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'after');

    // a custom city: the last row becomes a field; Enter keeps it, it is shown, posted and checked next time
    await city.click();
    await lb.getByText('Other place...').click();
    const input = lb.locator('input.pt-lin');
    await input.fill('  Pune  ');
    await input.press('Enter');
    assert.equal(await city.evaluate((b) => b.value), 'Pune');
    assert.equal(await city.innerText(), 'Pune');
    assert.equal(await page.evaluate(() => new FormData(document.getElementById('f')).get('city')), 'Pune');
    await city.click();
    assert.equal(await lb.locator('[aria-selected="true"]').innerText(), 'Pune');
    await page.keyboard.press('Escape');

    // date: the kit calendar opens; a day click sets the ISO value
    await page.locator('#day').click();
    const cal = page.locator('.pt-cal');
    await cal.waitFor();
    await cal.locator('[data-cd="2026-11-28"]').click();
    assert.equal(await page.locator('#day').evaluate((b) => b.value), '2026-11-28');
    assert.equal(await page.locator('#day').innerText(), 'Sat 28 Nov 2026');
    assert.equal(await page.evaluate(() => new FormData(document.getElementById('f')).get('day')), '2026-11-28');

    // time: Other time... takes "6:45 pm" and keeps 18:45
    await page.locator('#tm').click();
    await lb.getByText('Other time...').click();
    await lb.locator('input.pt-lin').fill('6:45 pm');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#tm').evaluate((b) => b.value), '18:45');
    assert.equal(await page.locator('#tm').innerText(), '6:45 pm');

    // a box elsewhere scrolling leaves the menu open; a scroll that moves the button closes it (round 3: Settings "No
    // email until" closed the moment it opened, when opening scrolled a box of the page)
    await page.evaluate(() => {
      const box = document.createElement('div');
      box.id = 'box';
      box.style.cssText = 'height:40px;overflow:auto';
      box.innerHTML = '<div style="height:400px">x</div>';
      document.body.prepend(box);
      document.body.style.minHeight = '3000px';
    });
    await city.click();
    await lb.waitFor();
    await page.evaluate(() => { document.getElementById('box').scrollTop = 100; });
    await page.waitForTimeout(100);
    assert.equal(await lb.count(), 1, 'a scroll elsewhere keeps the menu open');
    await page.evaluate(() => window.scrollBy(0, 200));
    await page.waitForTimeout(100);
    assert.equal(await lb.count(), 0, 'a scroll that moves the button closes the menu');
    await page.evaluate(() => window.scrollTo(0, 0));

    assert.deepEqual(await page.evaluate(() => window.changes), ['city=Mumbai', 'city=Dehradun', 'city=Pune', 'day=2026-11-28', 'tm=18:45']);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.close();
  }
});
