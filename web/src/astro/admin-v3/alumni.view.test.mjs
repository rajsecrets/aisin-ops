// The new Admin (v3), Follow alumni: the view, the sources, the page. The plan these check against:
// docs/build/ADMIN-V3-ALUMNI-PLAN.md.
//   node --test --test-concurrency=1 web/src/astro/admin-v3/alumni.view.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { esc } from '../../static/esc.js';
import { liveSource, pickCohort, mayViewCohort } from './alumni.client.js';
import { SAMPLE, mockSource } from './alumni.mock.js';
import { V3_PAGES } from './pages.js';
import { PARENT } from './shell.views.js';
import * as V from './alumni.view.js';

V.useEscape(esc);
const here = (f) => new URL(f, import.meta.url);
const read = (f) => readFileSync(here(f), 'utf8');
const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`); // en and em dash, by code so this file has none
const count = (s, re) => (s.match(re) || []).length;
const HOSTILE = `<img src=x onerror=alert(1)> "q" & 'a'`;
const clone = (o) => structuredClone(o);

// ---------- dates ----------

test('Dates: a check is the ended day plus 6 or 12 months, and a month with no such day takes its last day', () => {
  assert.equal(V.addMonths('2025-10-12', 6), '2026-04-12');
  assert.equal(V.addMonths('2025-10-12', 12), '2026-10-12');
  assert.equal(V.addMonths('2025-08-31', 6), '2026-02-28', '31 Aug + 6 months');
  assert.equal(V.addMonths('2023-08-31', 6), '2024-02-29', 'a leap year');
  assert.equal(V.addMonths('2025-12-15', 2), '2026-02-15', 'across a year');
  assert.equal(V.addMonths('nope', 6), '');
  assert.equal(V.fmtDay('2026-04-12'), '12 April');
  assert.equal(V.fmtDay('2026-04-12', true), '12 Apr');
  assert.equal(V.fmtFull('2025-10-12'), '12 October 2025');
  assert.equal(V.okIso('2026-02-30'), false);
  assert.equal(V.okIso('2026-2-3'), false);
  assert.equal(V.initials('Aarav Mehta'), 'AM');
  assert.equal(V.initials('  madonna '), 'M');
  assert.equal(V.initials(''), '?');
});

// ---------- the build ----------

test('Build: the sample opens on the 6 month check, which went out; the 12 month check has not', () => {
  const vm = V.build(SAMPLE, { mock: true, canRemind: true });
  assert.equal(vm.state, 'list');
  assert.equal(vm.m, 6);
  assert.deepEqual(vm.checks.map((c) => [c.m, c.on, c.sent]), [[6, '2026-04-12', true], [12, '2026-10-12', false]]);
  assert.equal(vm.total, 24);
  assert.equal(vm.answered, 21);
  assert.deepEqual(vm.rows.slice(0, 3).map((r) => r.name), ['Harsh Vora', 'Neha Bhatt', 'Uday Reddy'], 'those without an answer first, then by name');
  assert.equal(vm.pending.length, 3);
  assert.equal(V.subOf(vm), 'Cohort 1, ended 12 October 2025');
});

test('Build: nothing is hardcoded: a different cohort, months and people change every number and word', () => {
  const data = { cohort: { id: 'c9', name: 'Cohort 9', ended: '2026-01-31' }, today: '2026-08-15', months: [3, 9], known: true,
    people: [{ id: 'a', name: 'Zed One', answers: { 3: { text: 'Hello', on: '2026-05-02' } } }, { id: 'b', name: 'Amy Two', answers: {} }] };
  const vm = V.build(data, { mock: true, canRemind: true });
  assert.deepEqual(vm.checks.map((c) => [c.m, c.on, c.sent]), [[3, '2026-04-30', true], [9, '2026-10-31', false]]);
  const html = V.renderPage(vm);
  assert.match(html, /3 months/);
  assert.match(html, /9 months/);
  assert.doesNotMatch(html, /12 months|6 months/);
  assert.match(V.renderSummary(vm), /<span class="al-num">1<\/span><span class="al-w">of 2 have answered<\/span>.*It went out by itself on 30 April\./);
  assert.equal(count(V.renderDots(vm), /<i/g), 2);
  assert.equal(count(V.renderDots(vm), /<i class="on"/g), 1);
  assert.equal(V.subOf(vm), 'Cohort 9, ended 31 January 2026');
});

test('Build: with no cohort, or one that has no valid end day, the page is empty', () => {
  assert.equal(V.build({ cohort: null, today: '2026-05-14', months: [6], people: [] }).state, 'empty');
  assert.equal(V.build({ cohort: { id: 'x', name: 'X', ended: 'soon' }, today: '2026-05-14', months: [6] }).state, 'empty');
  assert.equal(V.build(null).state, 'empty');
  assert.equal(V.build({ cohort: { id: 'x', name: 'X', ended: '2025-10-12' }, today: '2026-05-14', months: [] }).state, 'empty');
});

// ---------- the states, drawn ----------

test('State: the list for a check that went out: the track, the numeral, 24 dots (21 filled), everyone shown', () => {
  const vm = V.build(SAMPLE, { mock: true, canRemind: true });
  const html = V.renderPage(vm);
  assert.match(html, /<h1 class="vh"[^>]*>Follow alumni<\/h1>/);
  assert.doesNotMatch(html, /data-people/, 'one way back: the toolbar arrow (declutter review 25 Nov 2026)');
  assert.match(html, /<div class="al-stop"><span class="al-node"><\/span>Ended<\/div>/);
  assert.match(html, /data-m="6" data-sent="1" aria-pressed="true"><span class="al-node"><\/span>6 months/);
  assert.match(html, /data-m="12" data-sent="0" aria-pressed="false"><span class="al-node later"><\/span>12 months/);
  assert.match(html, /<span class="al-lines"[^>]*><i><\/i><i class="later"><\/i><\/span>/, 'solid before a check that went out, dashed before one still to come');
  assert.match(html, /<span class="al-num">21<\/span><span class="al-w">of 24 have answered<\/span>/);
  assert.match(html, /<p>It went out by itself on 12 April\.<\/p>/);
  const dots = V.renderDots(vm);
  assert.equal(count(dots, /<i( class="on")?><\/i>/g), 24);
  assert.equal(count(dots, /<i class="on"><\/i>/g), 21);
  assert.ok(html.includes(dots), 'the page draws those dots');
  assert.match(html, /aria-label="21 of 24 have answered"/);
  assert.equal(count(V.renderPeople(vm).split('id="al-more"')[0], /class="ax-row"/g), 24, 'everyone, no fold (24 Nov 2026)');
  assert.equal(count(html, /class="ax-row"/g), 24);
  assert.match(html, /id="al-all"[^>]* hidden/);
  assert.match(html, /<h2 class="ax-gh">People<\/h2>/);
  // a row is a link to the person's page, drawn with the real Admin parts
  // a face, never initials; someone who has not answered is drawn quieter
  assert.match(html, /<li class="ax-row"><a class="ax-rowlink" href="#person-mock-07" data-id="mock-07" data-ctx="row"><img class="avatar pt-face al-face no"[^>]*data-avatar-seed="mock-07"><div><b>Harsh Vora<\/b><p>No answer yet<\/p><\/div><span class="ax-end">/);
  assert.match(html, /<img class="avatar pt-face al-face"[^>]*><div><b>Aarav Mehta<\/b><p>Research engineer at a safety lab<\/p>/);
  assert.doesNotMatch(html, /aria-hidden="true">[A-Z]{2}<\/i>/, 'no initials');
  assert.match(V.barHtml(vm), /<button type="button" class="p-button al-go" id="al-go">Remind 3 people<\/button>/);
});

test('State: everyone is shown, never folded behind Show all (owner, 24 Nov 2026)', () => {
  const some = (n) => ({ ...SAMPLE, people: SAMPLE.people.slice(0, n) });
  for (const n of [8, 9, 24]) {
    const vm = V.build(some(n), { all: false });
    assert.equal(vm.foldable, false);
    assert.equal(count(V.renderPeople(vm), /class="ax-row"/g), n);
    assert.match(V.renderPeople(vm), /id="al-all"[^>]* hidden/);
  }
});

test('State: a check not yet asked: the date is the numeral, no dots, no Remind, each line says what they said before', () => {
  const vm = V.build(SAMPLE, { m: 12, mock: true, canRemind: true });
  assert.equal(vm.m, 12);
  assert.match(V.renderSummary(vm), /<span class="al-num">12 Oct<\/span><span class="al-w">is when the 12 month check goes out<\/span><\/div><p>It goes out by itself, to all 24\.<\/p>/);
  const dots = V.renderDots(vm);
  assert.match(dots, / hidden>/);
  assert.match(dots, /aria-label="Not sent yet"/);
  assert.equal(count(dots, /class="on"/g), 0);
  assert.equal(V.barHtml(vm), '');
  const rows = vm.rows.map((r) => r.line);
  assert.ok(rows.includes('At 6 months: Research engineer at a safety lab'));
  assert.ok(rows.includes('No answer at 6 months'), 'asked at 6 months and did not answer');
  assert.equal(vm.rows[0].name, 'Aarav Mehta', 'in name order: nobody is put first by an answer');
  const early = V.build({ ...SAMPLE, today: '2025-11-01', people: SAMPLE.people.map((p) => ({ ...p, answers: {} })) }, { mock: true });
  assert.equal(early.m, 6, 'before any check went out the first check opens');
  assert.ok(early.rows.every((r) => r.line === 'Not asked yet'));
});

test('State: reminded today: the button goes, the lines say so, and undone it comes back', () => {
  const ids = V.build(SAMPLE, { mock: true, canRemind: true }).pending;
  const after = V.build(SAMPLE, { mock: true, canRemind: true, reminded: { 6: new Set(ids) } });
  assert.equal(V.barHtml(after), '');
  assert.deepEqual(after.rows.slice(0, 3).map((r) => r.line), ['No answer yet, reminded today', 'No answer yet, reminded today', 'No answer yet, reminded today']);
  assert.match(V.barHtml(V.build(SAMPLE, { mock: true, canRemind: true, reminded: { 6: [ids[0]] } })), /Remind 2 people/);
  assert.match(V.barHtml(V.build(SAMPLE, { mock: true, canRemind: true, reminded: { 6: [ids[0], ids[1]] } })), />Remind 1 person</);
  assert.match(V.noteHtml('Reminder sent to 3 people'), /^<span>Reminder sent to 3 people<\/span><button type="button" data-undo>Undo<\/button>$/);
});

test('State: a person: two answers, what was asked and when', () => {
  const vm = V.build(SAMPLE, { mock: true });
  const html = V.renderPerson(vm, 'mock-01');
  assert.match(html, /<h1 class="vh[^"]*"[^>]*>Aarav Mehta<\/h1>/);
  assert.match(html, /<a class="al-back" href="\/admin-v3\/alumni\?mock=1" data-list>.*Follow alumni/);
  assert.match(html, /<h2 class="ax-gh">Where they are now<\/h2>/);
  assert.match(html, /<b>Research engineer at a safety lab<\/b><p>6 months, answered 14 April<\/p>/);
  assert.match(html, /<b class="q">Not asked yet<\/b><p>12 months, goes out 12 October<\/p>/);
  const none = V.renderPerson(vm, 'mock-07');
  assert.match(none, /<b class="q">No answer yet<\/b><p>6 months, asked 12 April<\/p>/);
  const reminded = V.renderPerson(V.build(SAMPLE, { mock: true, reminded: { 6: ['mock-07'] } }), 'mock-07');
  assert.match(reminded, /6 months, reminded today/);
  assert.match(V.renderPerson(vm, 'ghost'), /That person is not in this cohort/);
});

test('State: loading, empty and error are one quiet line each, with the way back', () => {
  assert.match(V.renderLoading(), /aria-busy="true".*role="status">Loading<\/p>/);
  assert.match(V.renderPage(V.build({ cohort: null, months: [6], people: [] }, { mock: true })), /No cohort has ended yet/);
  assert.match(V.renderError(false), /Follow alumni could not load\. Try again in a minute\./);
  assert.match(V.renderError(true), /href="\/admin-v3\/people\?mock=1"/);
  assert.match(V.renderError(false), /href="\/admin-v3\/people" data-people/);
});

test('State: answers that are not stored: never a zero, no dots, nobody put first, no Remind, no claim that it went out', () => {
  const data = { ...clone(SAMPLE), known: false, people: SAMPLE.people.map((p) => ({ ...p, answers: {} })) };
  const vm = V.build(data, { mock: false, canRemind: true });
  assert.equal(vm.canRemind, false, 'review mode only');
  const sum = V.renderSummary(vm);
  assert.equal(sum, '<p>The 6 and 12 month check has not been set up yet.</p>');
  assert.doesNotMatch(sum, /n\/a|have answered|went out by itself|al-num/);
  assert.match(V.renderDots(vm), / hidden>/);
  assert.equal(V.barHtml(vm), '');
  assert.equal(vm.rows[0].name, 'Aarav Mehta');
  assert.ok(vm.rows.every((r) => r.done === false && r.line === 'Not known yet'));
  assert.doesNotMatch(V.renderPeople(vm), /No answer/);
  assert.doesNotMatch(V.renderPage(vm), /No answer|n\/a|have answered/);
  assert.equal((V.renderPage(vm).match(/has not been set up yet/g) || []).length, 1, 'said once');
  const p1 = V.renderPerson(vm, 'mock-01');
  assert.match(p1, /<b class="q">Not known yet<\/b>/);
  assert.doesNotMatch(p1, /No answer/);
  // the 12 month check has not gone out: the date is true, the note is still said once
  const later0 = V.renderSummary(V.build(data, { m: 12 }));
  assert.match(later0, /has not been set up yet/);
  // review mode (known) is the mockup, unchanged
  assert.match(V.renderSummary(V.build(SAMPLE, { mock: true })), /<span class="al-w">of 24 have answered<\/span>/);
  const asked = V.renderPerson(vm, 'mock-01');
  assert.match(asked, /6 months, 12 April/);
  assert.doesNotMatch(asked, /asked 12 April/);
  const later = V.renderSummary(V.build(data, { m: 12 }));
  assert.doesNotMatch(later, /by itself/);
  assert.doesNotMatch(V.renderPage(vm), /Remind|reminded/);
});

// ---------- every value escaped ----------

test('Escaping: a hostile name, cohort name and answer is text in every drawing', () => {
  const data = { cohort: { id: 'c', name: HOSTILE, ended: '2025-10-12' }, today: '2026-05-14', months: [6, 12], known: true,
    people: [{ id: 'p1', name: HOSTILE, answers: { 6: { text: HOSTILE, on: '2026-04-14' } } }, { id: 'p2', name: HOSTILE, answers: {} }] };
  for (const m of [6, 12]) {
    const vm = V.build(data, { m, mock: true, canRemind: true, all: true });
    const out = [V.renderPage(vm), V.renderPerson(vm, 'p1'), V.renderPerson(vm, 'p2'), V.renderSummary(vm), V.renderDots(vm), V.barHtml(vm), V.renderTrack(vm), V.renderPeople(vm)].join('\n');
    // the only images are the drawn faces (data: SVG); the hostile <img src=x> is text
    assert.doesNotMatch(out, /<img src=x/, `month ${m}`);
    assert.doesNotMatch(out, /<script/i);
    assert.equal(count(out, /<img /g), count(out, /<img class="avatar pt-face/g), 'every image is a face');
    assert.match(out, /&lt;img src=x onerror=alert\(1\)&gt; &quot;q&quot; &amp; &#39;a&#39;/);
  }
  assert.equal(V.renderMessage(HOSTILE).includes('<img'), false);
  assert.equal(V.noteHtml(HOSTILE).includes('<img'), false);
  // an id with odd characters is still a person (counted, listed); it is escaped and encoded wherever it appears
  const bad = V.build({ ...SAMPLE, people: [{ id: '"><script>x</script>', name: 'Evil', answers: {} }, ...SAMPLE.people.slice(0, 2)] }, { mock: true });
  assert.equal(bad.total, 3);
  const page = V.renderPage(bad);
  assert.doesNotMatch(page, /<script/);
  assert.match(page, /href="#person-%22%3E%3Cscript%3Ex%3C%2Fscript%3E"/);
  assert.equal(V.parseHash('#person-%22%3E%3Cscript%3Ex%3C%2Fscript%3E'), '"><script>x</script>');
  // a person with no id, or one with a control character in it, cannot be linked and is left out
  assert.equal(V.build({ ...SAMPLE, people: [{ id: '', name: 'A', answers: {} }, { id: 'a\u0001b', name: 'B', answers: {} }] }, { mock: true }).total, 0);
});

test('The note that a double tap opens is not closed by the second tap', () => {
  assert.equal(V.noteGraceOver(1000, 1100), false);
  assert.equal(V.noteGraceOver(1000, 1000 + V.NOTE_GRACE), true);
  assert.equal(V.noteGraceOver(NaN, 5), true, 'no note open');
});

test('Links: only pages of this app; a person is an address hash; the hash is read back safely', () => {
  assert.equal(V.peopleHref(true), '/admin-v3/people?mock=1');
  assert.equal(V.peopleHref(false), '/admin-v3/people');
  assert.equal(V.selfHref(false), '/admin-v3/alumni');
  assert.equal(V.personHref('abc_DEF-1'), '#person-abc_DEF-1');
  assert.equal(V.personHref('a b'), '#person-a%20b', 'any plain id is encoded, never dropped');
  assert.equal(V.personHref('a\tb'), '#');
  assert.equal(V.parseHash('#person-a%20b'), 'a b');
  assert.equal(V.parseHash('#person-abc_DEF-1'), 'abc_DEF-1');
  assert.equal(V.parseHash('#person-%3Cb%3E'), '<b>', 'read back as text; it names nobody, so the page says so');
  assert.equal(V.parseHash('#person-a%09b'), null, 'a control character');
  assert.equal(V.parseHash('#person-'), null);
  assert.equal(V.parseHash('#person-a/b'), null);
  assert.equal(V.parseHash('#other'), null);
  assert.equal(V.parseHash(''), null);
  assert.equal(V.parseHash('#person-%E0%A4%A'), null, 'a broken escape');
  for (const h of ['//evil.example', 'https://evil.example', 'javascript:alert(1)', '/\\evil.example', '/\t/evil.example', '/\n/evil.example', '/ /x', '/a\tb', '', undefined]) assert.equal(V.safeHref(h), '#', String(h));
  const all = V.renderPage(V.build(SAMPLE, { mock: true })) + V.renderPerson(V.build(SAMPLE, { mock: true }), 'mock-01');
  for (const m of all.matchAll(/href="([^"]*)"/g)) assert.match(m[1], /^(\/admin-v3\/(people|alumni)(\?mock=1)?|#person-[\w-]+)$/, m[1]);
  assert.equal(count(all, /target=/g), 0);
});

test('useEscape refuses anything that is not esc()', () => {
  assert.throws(() => V.useEscape(null), TypeError);
  assert.throws(() => V.useEscape((s) => s), TypeError);
  V.useEscape(esc);
});

// ---------- no dashes, no stray sizes ----------

test('No en dash or em dash in the files, the sample, or any drawn text', () => {
  for (const f of ['alumni.view.js', 'alumni.client.js', 'alumni.css', 'alumni.mock.js', 'alumni.astro', '../pages/admin-v3/alumni.astro', '../../../../docs/build/ADMIN-V3-ALUMNI-PLAN.md']) assert.doesNotMatch(read(f), DASH, f);
  const vm = V.build(SAMPLE, { mock: true, canRemind: true, all: true });
  for (const m of [6, 12]) {
    const v = V.build(SAMPLE, { m, mock: true, canRemind: true, all: true });
    assert.doesNotMatch([V.renderPage(v), V.renderPerson(v, 'mock-07'), V.renderPerson(v, 'mock-01'), V.barHtml(v), V.renderLoading(), V.renderError()].join(' '), DASH);
  }
  assert.ok(vm.rows.length);
});

test('The CSS: Satoshi weights 400, 500, 700; sizes 12, 14, 24 and the one numeral; no second font, no dark mode', () => {
  const css = read('alumni.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const weights = new Set([...css.matchAll(/font(?:-weight)?\s*:\s*(?:[a-z]+\s+)?(\d{3})\b/g)].map((m) => m[1]));
  for (const w of weights) assert.ok(['400', '500', '700'].includes(w), `weight ${w}`);
  const sizes = new Set([...css.matchAll(/font(?:-size)?\s*:\s*(?:\d{3}\s+)?(\d+)px/g)].map((m) => Number(m[1])));
  // 17: the phone's row text (APPLE-MOBILE-GUIDE.md section 4), for the Remind row
  for (const s of sizes) assert.ok([12, 14, 17, 24, 40].includes(s), `size ${s}px`);
  assert.deepEqual([...sizes].sort((a, b) => a - b), [12, 14, 17, 24, 40]);
  assert.doesNotMatch(css, /font-family|prefers-color-scheme: dark|@font-face/);
  assert.doesNotMatch(css, /(?<![\w-])(width|max-width)\s*:\s*(720|980)px/, 'the column is the grid\'s');
  // crimson only on the one main button (on the phone it is the Remind row, so the colour is written twice)
  assert.equal(count(css, /var\(--aisin\)|#9B1C2E/gi), 2);
});

// ---------- the page, the plan, the sources ----------

test('The page exists, uses the Admin layout as "alumni", has no menu row, and People stays marked', () => {
  const page = read('../pages/admin-v3/alumni.astro');
  assert.match(page, /import AdminApple from '\.\.\/\.\.\/layouts\/AdminApple\.astro'/);
  assert.match(page, /active="alumni"/);
  assert.match(page, /page="admin-v3\/alumni\.html"/);
  assert.match(page, /heading="Follow alumni"/);
  assert.ok(existsSync(here('alumni.astro')) && existsSync(here('alumni.css')));
  assert.match(read('alumni.astro'), /import '\.\/alumni\.css'/);
  assert.match(read('alumni.astro'), /boot\(\{ esc \}\)/);
  assert.ok(V3_PAGES.includes('alumni'));
  assert.equal(PARENT.alumni, 'people');
  assert.match(read('../../../tools/astro-pages.mjs'), /'admin-v3\/alumni\.html'/);
  assert.match(read('../admin-v2/shell.js'), /key: 'alumni', label: 'Follow alumni'/);
});

test('No server code: the page calls only People\'s callable, and nothing is written', () => {
  const client = read('alumni.client.js');
  assert.doesNotMatch(client, /httpsCallable|setDoc|addDoc|updateDoc|deleteDoc|firebase-functions|innerHTML\s*=\s*[^V]*\$\{/);
  assert.match(client, /listPeople\(/);
  assert.doesNotMatch(read('alumni.view.js'), /document\.|window\.|Date\.now|new Date\(\)/, 'the view is pure: no DOM and no clock');
});

test('The sample has every key the view reads, and the mock source gives it back', async () => {
  assert.deepEqual(Object.keys(SAMPLE).sort(), ['cohort', 'known', 'months', 'people', 'today']);
  assert.deepEqual(Object.keys(SAMPLE.cohort).sort(), ['ended', 'id', 'name']);
  assert.equal(SAMPLE.people.length, 24);
  assert.equal(new Set(SAMPLE.people.map((p) => p.id)).size, 24);
  for (const p of SAMPLE.people) {
    assert.match(p.id, /^[A-Za-z0-9_-]+$/);
    assert.ok(p.name && typeof p.answers === 'object');
    for (const a of Object.values(p.answers)) assert.ok(a.text && V.okIso(a.on));
  }
  const src = mockSource({ wait: async () => {} });
  assert.equal(src.mock, true);
  assert.equal(src.canRemind, true);
  assert.deepEqual(await src.load(), SAMPLE);
  await src.remind(6, ['mock-07', 'mock-13']);
  assert.deepEqual(src.reminded(6), ['mock-07', 'mock-13']);
  await src.unremind(6, ['mock-07']);
  assert.deepEqual(src.reminded(6), ['mock-13']);
  assert.equal((await mockSource({ state: 'empty', wait: async () => {} }).load()).cohort, null);
  await assert.rejects(mockSource({ state: 'error', wait: async () => {} }).load(), /unavailable/);
});

test('The live source: the shell\'s ended cohort and People\'s callable, page by page, answers not stored', async () => {
  const calls = [];
  const pages = { null: { items: [{ uid: 'u1', name: 'Asha' }, { uid: 'u2', name: 'Bala' }], next: 'p2' }, p2: { items: [{ uid: 'u3', name: 'Chitra' }, { name: 'No uid' }], next: null } };
  const backend = { listPeople: async (a) => { calls.push(a); return pages[a.cursor]; } };
  const cohorts = [{ id: 'old', name: 'Cohort 1', endDate: '2025-10-12' }, { id: 'run', name: 'Cohort 2', endDate: '2026-12-20' }, { id: 'older', name: 'Pilot', endDate: '2025-02-01' }];
  const src = await liveSource({ backend, shell: () => ({ me: { role: 'admin' }, cohorts, cohort: cohorts[1] }), today: () => '2026-11-20' });
  assert.equal(src.mock, false);
  assert.equal(src.canRemind, false);
  const d = await src.load();
  assert.deepEqual(d.cohort, { id: 'old', name: 'Cohort 1', ended: '2025-10-12' }, 'the chosen cohort has not ended: the one that ended last');
  assert.deepEqual(d.people, [{ id: 'u1', name: 'Asha', answers: {} }, { id: 'u2', name: 'Bala', answers: {} }, { id: 'u3', name: 'Chitra', answers: {} }]);
  assert.equal(d.known, false);
  assert.deepEqual(d.months, [6, 12]);
  assert.equal(d.today, '2026-11-20');
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], { cohortId: 'old', tab: 'participants', filter: null, trackId: null, view: 'checklist', q: '', cursor: null, limit: 25 });
  assert.equal(calls[1].cursor, 'p2');
  const own = await liveSource({ backend, shell: () => ({ me: { role: 'admin' }, cohorts, cohort: cohorts[2] }), today: () => '2026-11-20' });
  assert.equal((await own.load()).cohort.id, 'older', 'the shell\'s own choice when it has ended');
  const none = await liveSource({ backend, shell: () => ({ me: { role: 'admin' }, cohorts: [cohorts[1]] }), today: () => '2026-11-20' });
  assert.equal((await none.load()).cohort, null);
  await assert.rejects(src.remind(6, ['u1']));
  // the same shape as the sample, so the view reads both alike
  assert.deepEqual(Object.keys(d).sort(), Object.keys(SAMPLE).sort());
  assert.equal(pickCohort([], null, '2026-11-20'), null);
  // only a cohort the person holds the People power for is ever loaded
  const two = [{ id: 'a', endDate: '2025-01-01' }, { id: 'b', endDate: '2025-06-01' }];
  assert.equal(pickCohort(two, null, '2026-11-20', (id) => id === 'a').id, 'a');
  assert.equal(pickCohort(two, two[1], '2026-11-20', (id) => id === 'a').id, 'a', 'the chosen one is skipped when not allowed');
  assert.equal(pickCohort(two, null, '2026-11-20', () => false), null);
  assert.equal(mayViewCohort({ role: 'operator', powers: { a: ['peopleView'] } }, 'a'), true);
  assert.equal(mayViewCohort({ role: 'operator', powers: { a: ['peopleView'] } }, 'b'), false);
  assert.equal(mayViewCohort({ role: 'operator', powers: { '*': ['peopleView'] } }, 'b'), true);
  assert.equal(mayViewCohort({ role: 'operator', powers: { b: ['feedback'] } }, 'b'), false);
  assert.equal(mayViewCohort({ role: 'admin' }, 'b'), true);
  assert.equal(mayViewCohort(null, 'b'), false);
  assert.equal(pickCohort([{ id: 'x', name: 'X', endDate: '2026-11-20' }], null, '2026-11-20'), null, 'ending today has not ended');
});
