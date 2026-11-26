// The kit's new elements: calendar (one date element), soft pills, form fields, the top tab bar.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { calendarHtml, fieldText, fullName, isSheet, moveDay, nextMonth, parseDate } from './calendar.js';
import { checkField, countWords, errorSummaryHtml, fieldHtml } from './fields.js';
import { colorFor, contrast, HUES, PALETTE, pillHtml } from './pill.js';
import { tabbarHtml, tabbarState } from './tabbar.js';

const here = (f) => new URL(f, import.meta.url);
const T = '2026-11-24';

test('calendar: typing becomes a date, day first, the next such day when no year', () => {
  const cases = [
    ['5 Jan', '2027-01-05'],
    ['5 January 2027', '2027-01-05'],
    ['Jan 5', '2027-01-05'],
    ['5/1/27', '2027-01-05'],
    ['05-01-2027', '2027-01-05'],
    ['2027-01-05', '2027-01-05'],
    ['Mon 5 Jan 2027', '2027-01-05'],
    ['30 nov', '2026-11-30'],
    ['1 nov', '2027-11-01'],
    ['today', T],
    ['tomorrow', '2026-11-25'],
    ['', ''],
  ];
  for (const [raw, want] of cases) assert.equal(parseDate(raw, T), want, raw);
  for (const bad of ['31 Feb 2027', '13/13/27', 'soon', '5 Smarch']) assert.equal(parseDate(bad, T), null, bad);
});

test('calendar: words, next month, sheet under 600 px', () => {
  assert.equal(fullName('2027-01-05'), 'Tue 5 Jan 2027');
  assert.equal(nextMonth(T), '2026-12-01');
  assert.equal(fieldText('unsure', [['Not sure yet', 'unsure']]), 'Not sure yet');
  assert.equal(isSheet({ innerWidth: 390 }), true);
  assert.equal(isSheet({ innerWidth: 1440 }), false);
});

test('calendar: keys move the day (arrows, Page Up/Down a month, Shift a year, Home/End the week)', () => {
  assert.equal(moveDay('2026-11-26', 'ArrowRight'), '2026-11-27');
  assert.equal(moveDay('2026-11-26', 'ArrowUp'), '2026-11-19');
  assert.equal(moveDay('2026-01-31', 'PageDown'), '2026-02-28');
  assert.equal(moveDay('2026-11-26', 'PageDown', { shift: true }), '2027-11-26');
  assert.equal(moveDay('2026-11-26', 'Home'), '2026-11-23');
  assert.equal(moveDay('2026-11-26', 'End'), '2026-11-29');
  assert.equal(moveDay('2026-11-26', 'x'), null);
});

test('calendar: Monday first, chips, min disables days, one Tab stop, month grid, full labels', () => {
  const chips = [['As soon as possible', 'asap'], ['Next month', '2026-12-01'], ['Not sure yet', 'unsure']];
  const html = calendarHtml({ start: '2026-12-03', view: [2026, 11], word: '' }, { today: T, min: T, chips });
  assert.match(html, /<i>Mon<\/i><i>Tue<\/i>/);
  assert.match(html, /data-qk="asap"/);
  assert.match(html, /data-qk="unsure"/);
  assert.equal((html.match(/tabindex="0"/g) || []).length, 1);
  assert.match(html, /data-cd="2026-12-03" aria-label="Thursday 3 December 2026" aria-pressed="true" tabindex="0"/);
  assert.match(calendarHtml({ start: null, view: [2026, 10] }, { today: T, min: T }), /data-cd="2026-11-23"[^>]*disabled/);
  assert.match(html, /class="pt-ym" data-ym="1"/);
  const months = calendarHtml({ start: null, view: [2026, 10], months: true }, { today: T, min: T });
  assert.match(months, /data-mon="0" disabled/);
  assert.match(months, /class="pt-mon pt-sel" data-mon="10"/);
  assert.doesNotMatch(calendarHtml({ start: null, view: [2026, 10] }, { today: T, jump: false }), /pt-ym/);
});

test('pill: the Tonal system, ten hues from one rule plus the three course hues, every pair at least 5.7:1, known values keep their m14 hue', () => {
  assert.equal(HUES.length, 13);
  for (const [hue, p] of Object.entries(PALETTE)) {
    assert.ok(contrast(p.bg, p.fg) >= 5.7, `${hue} text ${contrast(p.bg, p.fg).toFixed(2)}`);
    assert.match(p.okBg, /^oklch\(0\.955 /, `${hue} background is step 3`);
    assert.match(p.okBd, /^oklch\(0\.860 /, `${hue} border is step 6`);
    assert.match(p.okFg, /^oklch\(0\.470 /, `${hue} text is step 11`);
  }
  // the same hues as mockups/m14-colours, so a value is the same colour in every table
  // course colours come from the website brand.css (rule 12): never blue or violet
  assert.equal(colorFor('Technical'), 'wine');
  assert.equal(colorFor('Governance'), 'deepteal');
  assert.equal(colorFor(' technical '), 'wine');
  assert.equal(colorFor('Technical AI Governance'), 'indigo');
  for (let i = 0; i < 200; i++) assert.ok(!['wine', 'deepteal', 'indigo'].includes(colorFor(`topic ${i}`)), 'course hues are never picked automatically');
  assert.equal(colorFor('Declined'), 'brand');
  for (let i = 0; i < 200; i++) assert.ok(!['grey', 'brand'].includes(colorFor(`value ${i}`)), 'crimson and grey are never picked automatically');
  assert.equal(colorFor('Some new topic'), colorFor('some new topic'));
  assert.equal(pillHtml('Accepted', { color: 'green' }), '<span class="pt-tag pt-c-olive">Accepted</span>');
  assert.match(pillHtml('<b>x</b>'), /&lt;b&gt;x&lt;\/b&gt;/);
  const css = readFileSync(here('parts.css'), 'utf8');
  for (const [hue, p] of Object.entries(PALETTE)) {
    assert.ok(css.includes(`.pt-c-${hue} { background: ${p.bg}; color: ${p.fg}; --pt-bd: ${p.bd}; }`), `hex css for ${hue}`);
    assert.ok(css.includes(`.pt-c-${hue} { background: ${p.okBg}; color: ${p.okFg}; --pt-bd: ${p.okBd}; }`), `oklch css for ${hue}`);
  }
  assert.match(css, /@supports \(color: oklch\(0 0 0\)\)/);
});

test('fields: label above, optional words, help and error tied, right keyboard and autocomplete', () => {
  const html = fieldHtml({ id: 'em', label: 'Email', kind: 'email', help: 'We write only about your application' });
  assert.match(html, /<label class="pt-flabel" for="em">Email<\/label>/);
  assert.match(html, /type="email" autocomplete="email" inputmode="email"/);
  assert.match(html, /aria-describedby="em-help em-err" aria-required="true"/);
  assert.match(fieldHtml({ id: 'w', label: 'Website', kind: 'url', optional: true }), /\(optional\)/);
  assert.equal(checkField({ label: 'Website', kind: 'url' }, 'aisafetyindia.org'), '', 'a bare domain is a link');
  assert.equal(checkField({ label: 'Website', kind: 'url' }, 'asdf'), 'Enter a link like aisafetyindia.org');
  assert.match(fieldHtml({ id: 'w2', label: 'Website', kind: 'url' }), /type="text"[^>]*inputmode="url"[^>]*placeholder="aisafetyindia.org or a full link"/);
  assert.doesNotMatch(fieldHtml({ id: 'w', label: 'Website', optional: true }), /aria-required/);
  assert.match(fieldHtml({ id: 'why', label: 'Why now?', kind: 'long', maxWords: 150 }), /id="why-count" aria-live="polite">0 of 150 words/);
  assert.match(fieldHtml({ id: 'n', label: '<i>', kind: 'name' }), /&lt;i&gt;/);
  assert.equal(checkField({ label: 'Your name' }, ''), 'Enter your name');
  assert.equal(checkField({ label: 'Where are you stuck?' }, ''), 'Please answer this question');
  assert.equal(checkField({ label: 'The problem' }, ''), 'Enter the problem');
  assert.equal(checkField({ label: 'Your name', optional: true }, ''), '');
  assert.equal(checkField({ label: 'Email', kind: 'email' }, 'nope'), 'Enter an email address like name@example.com');
  assert.equal(checkField({ label: 'Why now?', kind: 'long', maxWords: 3 }, 'one two three four'), 'Keep it to 3 words. You have 4');
  assert.equal(checkField({ label: 'Track', kind: 'select' }, ''), 'Choose track');
  assert.equal(countWords('  a  b\nc '), 3);
  assert.match(errorSummaryHtml([{ id: 'em', msg: 'Enter your email' }]), /There is a problem.*href="#em">Enter your email/);
  assert.equal(errorSummaryHtml([]), '');
});

test('tab bar: hidden by default, shown on hover, focus, a menu or pin; Esc hides; pin stays', () => {
  let s = tabbarState({}, '');
  assert.equal(s.shown, false);
  s = tabbarState(s, 'enter');
  assert.equal(s.shown, true);
  s = tabbarState(s, 'leave');
  assert.equal(s.shown, false);
  s = tabbarState(tabbarState(s, 'focusin'), 'menuopen');
  s = tabbarState(s, 'focusout');
  assert.equal(s.shown, true, 'a menu from the bar keeps it shown');
  s = tabbarState(s, 'esc');
  assert.equal(s.shown, false);
  s = tabbarState(tabbarState(s, 'pin'), 'esc');
  assert.equal(s.shown, true, 'pinned stays');
  const html = tabbarHtml({ spaces: [{ key: 'home', label: 'Home', href: '/admin-v3/today' }, { key: 'cohort', label: 'Cohort 2', href: '/admin-v3/decisions', count: 3 }], current: 'cohort' });
  assert.match(html, /data-space="cohort" aria-current="page">Cohort 2<span class="pt-tb-n"/);
  assert.match(html, /<nav class="pt-tb pt-fade-x" aria-label="Spaces">/);
  assert.match(html, /data-shown="false"/);
});

test('kit: no Admin page imports (guests load it), no dashes', () => {
  for (const f of readdirSync(here('.'))) {
    if (!/\.(js|css|mjs)$/.test(f)) continue;
    const src = readFileSync(here(f), 'utf8');
    assert.doesNotMatch(src, /from '\.\.\/(admin-v2|admin-v3)\//, `${f} imports Admin code`);
    assert.doesNotMatch(src, new RegExp(`[${String.fromCharCode(0x2013)}${String.fromCharCode(0x2014)}]`), `${f} has a dash`);
  }
});

test('rich text look: the bubble floats dark, docks above the keyboard on phones, one ring per style, a small link popover', () => {
  const css = readFileSync(here('parts.css'), 'utf8');
  const rule = (sel) => {
    const i = css.indexOf(`\n${sel} {`);
    return i < 0 ? '' : css.slice(i, css.indexOf('}', i));
  };
  assert.match(rule('.pt-rt-float'), /position: absolute;.*background: var\(--ax-label\)/);
  assert.match(rule('.pt-rt-float.pt-rt-dock'), /position: fixed;.*left: 8px; right: 8px/);
  assert.match(rule('.pt-rt-pop'), /width: min\(320px, 100%\)/);
  assert.match(rule('.pt-rt-bar[hidden]'), /display: none/);
  assert.ok(/box-shadow: none/.test(rule('.pt-rt[data-rt-style="composer"] .pt-rt-area, .pt-rt[data-rt-style="composer"] .pt-rt-area:focus')), 'the composer box rings, its area does not');
  assert.match(rule('.pt-rt[data-rt-style="composer"]:focus-within'), /box-shadow: inset 0 0 0 1.5px var\(--ax-label\)/);
  assert.match(css, /\.pt-rt-pop \.pt-rt-url, \.pt-rt-pop \.pt-rt-url:focus \{[^}]*box-shadow: none; outline: 0/, 'the link field rings through its row only');
  assert.doesNotMatch(css, /\.pt-rt-hint|\.pt-rt-no\b/, 'the old hint and Cancel button are gone');
});

// U13: one search field. Every Admin page draws the kit's (ui/search.js); its look lives once, in ui/parts.css and, on a
// phone, ui/phone.css. Left on their own: the old Admin (admin-v2, never shown), the website frame's Community, the
// Suite's Slides list (its own collapsing field) and the frame's search sheet (admin-v2/shell.js).
test('U13: every Admin page draws the kit search field; no page restyles it', async () => {
  const { readdirSync, readFileSync: read } = await import('node:fs');
  const dir = new URL('../admin-v3/', import.meta.url);
  const own = [];
  for (const f of readdirSync(dir)) {
    if (!/\.js$/.test(f) || /test/.test(f)) continue;
    if (/type="search"/.test(read(new URL(f, dir), 'utf8'))) own.push(f);
  }
  assert.deepEqual(own, [], 'these Admin files draw their own search field');
  const { searchHtml } = await import('./search.js');
  const h = searchHtml({ id: 'x-q', value: '"<b>', label: 'Search people', cls: 'x-find', attrs: 'data-x' });
  assert.match(h, /^<label class="pt-search x-find"><svg class="pt-search-ic"[^>]*>.*<\/svg><input type="search" id="x-q" value="&quot;&lt;b&gt;" placeholder="Search" aria-label="Search people" autocomplete="off" spellcheck="false" maxlength="120" data-x><\/label>$/);
  assert.match(searchHtml({ tag: 'form', formAttrs: 'role="search"', name: 'q' }), /^<form class="pt-search" role="search">.*name="q".*<\/form>$/);
  // no Admin stylesheet gives the kit field its own background, height, radius or font
  for (const f of readdirSync(dir)) {
    if (!/\.css$/.test(f)) continue;
    const css = read(new URL(f, dir), 'utf8');
    for (const cls of ['dk-find', 'ce-search', 'ib3-q', 'pv-search', 'pj-search', 'sx-find']) {
      for (const m of css.matchAll(new RegExp(`\\.${cls}(?![\\w-])[^{]*\\{([^}]*)\\}`, 'g'))) assert.doesNotMatch(m[1], /(^|[;\s])(background|height|border-radius|font)(-[a-z]+)?\s*:/, `${f}: .${cls} restyles the kit field`);
    }
  }
});

// U54: the account pages switch with the kit segmented control (ui/parts.css .pt-seg), not a control of their own
test('U54: the account pages use the kit segmented control, one chosen page, and account.css only places it', () => {
  for (const f of ['account', 'account-application', 'account-journey', 'account-settings']) {
    const html = readFileSync(new URL(`../member/${f}.main.html`, import.meta.url), 'utf8');
    const nav = /<nav class="pt-seg acc-seg" id="acc-pages" aria-label="Account pages">(.*?)<\/nav>/.exec(html);
    assert.ok(nav, `${f}: the kit segmented control`);
    assert.equal((nav[1].match(/<a data-acc /g) || []).length, 4, `${f}: four pages`);
    assert.equal((nav[1].match(/aria-current="page"/g) || []).length, 1, `${f}: one chosen`);
  }
  const css = readFileSync(new URL('../member/account.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\.seg[\s.{[]/, 'no segmented control of its own');
  const parts = readFileSync(here('parts.css'), 'utf8');
  assert.match(parts, /\.pt-seg > \[aria-pressed="true"\], \.pt-seg > \[aria-selected="true"\], \.pt-seg > \[aria-current="page"\]/);
});
