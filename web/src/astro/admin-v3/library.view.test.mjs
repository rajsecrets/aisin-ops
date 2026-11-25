// The Library (docs/build/LIBRARY-PLAN.md): the drawing, the sample, the units file and the live source.
//   node --test web/src/astro/admin-v3/library.view.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { esc } from '../../static/esc.js';
import * as V from './library.view.js';
import { SAMPLE, mockSource } from './library.mock.js';
import { V3_PAGES } from './pages.js';
import { COHORT } from './shell.views.js';

V.useEscape(esc);
const here = (f) => readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
const UNITS = JSON.parse(here('library.units.json'));
const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const sample = () => mockSource({ units: UNITS }).load();
const stOf = (d, extra = {}) => {
  const p = d.progress[d.me] || {};
  return { view: 'me', unit: d.now, q: 0, read: new Set(p.read), hard: new Set(p.hard), answers: { ...(p.answers || {}) }, ...extra };
};

test('units file: six Technical units, BlueDot facts and links only, our credit line, no dashes', () => {
  const t = UNITS.tracks[0];
  assert.equal(t.id, 'tech');
  assert.deepEqual(t.units.map((u) => u.n), [1, 2, 3, 4, 5, 6]);
  assert.match(t.credit, /BlueDot Impact/);
  assert.match(t.credit, /Summaries and questions by AI Safety India/);
  const links = JSON.stringify(UNITS).match(/https?:\/\/[^"]+/g);
  for (const l of links) assert.match(l, /^https:\/\/bluedot\.org\//, l);
  assert.doesNotMatch(JSON.stringify(UNITS), DASH);
  const u3 = t.units.find((u) => u.n === 3);
  assert.equal(u3.readings.length, 5);
  assert.deepEqual(u3.questions.map((q) => q.kind), ['think', 'check', 'bring']);
  for (const q of u3.questions) assert.ok(u3.readings.some((r) => r.id === q.builds), `${q.id} builds on a reading of its unit`);
});

test('participant view: the promise, the ring counts required steps only, minutes left, the group ready', async () => {
  const d = await sample();
  const vm = V.build(d, stOf(d));
  assert.equal(vm.unit.title, 'Detecting danger');
  assert.equal(vm.required.length, 4, 'the extra reading is not required');
  assert.deepEqual(vm.ring, { done: 2, total: 7, mins: 20 });
  assert.deepEqual(vm.readyOthers.map((p) => p.name), ['Lina D Souza', 'Yash Kumar'], 'read r1 to r4 and answered all');
  const html = V.renderPage(vm);
  assert.match(html, /Detecting danger/);
  assert.match(html, /20 min to go/);
  assert.match(html, /2 of 7 done/);
  assert.match(html, /2 of 5 in your group ready/);
  assert.match(html, /Question 1 of 3/);
  assert.match(html, /data-rt="lb-a-q1"/, 'the first answer is a rich text box');
  assert.match(html, /BlueDot Impact/);
  assert.doesNotMatch(html, DASH);
});

test('the ring and the dots move as answers and read marks come in', async () => {
  const d = await sample();
  const st = stOf(d);
  st.read.add('r3');
  st.read.add('r4');
  st.answers.q1 = '- one\n- two';
  st.answers.q2 = 0;
  st.answers.q3 = 'Why?';
  const vm = V.build(d, st);
  assert.deepEqual(vm.ring, { done: 7, total: 7, mins: 0 });
  assert.match(V.readyHtml(vm), /Ready for class/);
  assert.deepEqual(vm.answeredIds, ['q1', 'q2', 'q3']);
  assert.equal(V.build(d, { ...st, answers: { q1: '   ' } }).answeredIds.length, 0, 'blank text is not an answer');
});

test('the check question gives instant feedback, right and not quite', async () => {
  const d = await sample();
  const right = V.questionHtml(V.build(d, stOf(d, { q: 1, answers: { q2: 0 } })));
  assert.match(right, /lb-right/);
  assert.match(right, /Right\./);
  const wrong = V.questionHtml(V.build(d, stOf(d, { q: 1, answers: { q2: 1 } })));
  assert.match(wrong, /lb-wrong/);
  assert.match(wrong, /Not quite/);
  assert.match(V.questionHtml(V.build(d, stOf(d, { q: 2 }))), />Done</);
});

test('facilitator view: a row per person with faces, ticks per required reading, the hardest reading first', async () => {
  const d = await sample();
  const vm = V.build(d, stOf(d, { view: 'class' }));
  assert.equal(vm.rows.length, 6);
  const lina = vm.rows.find((r) => r.name === 'Lina D Souza');
  assert.deepEqual(lina.read, [true, true, true, true]);
  assert.equal(lina.answered, true);
  assert.equal(vm.hardest.id, 'r4');
  assert.equal(vm.hardest.count, 3);
  const html = V.renderPage(vm);
  assert.match(html, /Who is ready/);
  assert.match(html, /Send answers to the class doc/);
  assert.match(html, /Found hard by 3 of 6/);
  assert.equal((html.match(/data-person=/g) || []).length, 6);
  assert.doesNotMatch(html, /class="[^"]*v2-av[^"]*">[A-Z]{1,2}</, 'faces, never initials');
  assert.deepEqual(V.personItems(vm, 'lb-nisha').map((i) => i.key), ['answers', 'remind']);
  assert.deepEqual(V.personItems(vm, 'lb-lina').map((i) => i.key), ['answers'], 'no reminder for someone ready');
});

test('every reading cover and person row carries a right-click hook', async () => {
  const d = await sample();
  for (const view of ['me', 'class']) {
    const html = V.renderPage(V.build(d, stOf(d, { view })));
    for (const tag of html.match(/<(?:button|tr)\b[^>]*\bdata-(?:open|person)=[^>]*>/g) || []) assert.match(tag, /data-ctx=/, tag);
  }
  const items = V.readingItems(V.build(d, stOf(d)), 'r1').map((i) => (i === '-' ? '-' : i.key));
  assert.deepEqual(items, ['open', 'orig', '-', 'tick', 'hard']);
});

test('the sheet: why, the idea it feeds, the original in a new tab, and the read mark', async () => {
  const d = await sample();
  const html = V.sheetHtml(V.build(d, stOf(d)), 'r3');
  assert.match(html, /role="dialog"/);
  assert.match(html, /Why read this/);
  assert.match(html, /It feeds the idea: A capability is not a choice/);
  assert.match(html, /href="https:\/\/bluedot\.org\/[^"]+" target="_blank" rel="noopener noreferrer"/);
  assert.match(html, /Mark as read/);
  assert.equal(V.sheetHtml(V.build(d, stOf(d)), 'nope'), '');
  const ans = V.answersSheetHtml(V.build(d, stOf(d, { view: 'class' })), SAMPLE.group.people[1], SAMPLE.progress['lb-lina'].answers);
  assert.match(ans, /held-out version/);
});

test('escaping: text from a stored Library cannot become markup, and only https links survive', async () => {
  const d = await sample();
  d.track.units[2].title = '<img src=x onerror=alert(1)>';
  d.track.units[2].readings[0].title = '"><script>x</script>';
  d.track.units[2].readings[0].href = 'javascript:alert(1)';
  const vm = V.build(d, stOf(d));
  const html = V.renderPage(vm) + V.sheetHtml(vm, 'r1') + V.barHtml(vm);
  assert.doesNotMatch(html, /<img src=x|<script>|javascript:/);
  assert.equal(vm.readings[0].href, '');
  assert.doesNotMatch(V.sheetHtml(vm, 'r1'), /Open reading/, 'no link when the address is not https');
});

test('colours follow the website (rule 12): Technical wine, Governance teal, never blue or violet', async () => {
  const d = await sample();
  assert.equal(V.build(d, stOf(d)).tone.ink, '#5A1A2A');
  assert.equal(V.build({ ...d, track: { ...d.track, id: 'gov' } }, stOf(d)).tone.ink, '#123B3D');
  const css = (here('library.css') + here('library.view.js')).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(css, /#2D4C80|#3B5BDB|#6D28D9|#7C3AED|\bblue\b|violet/i);
});

test('other sessions: no readings yet means one quiet line and the BlueDot unit link, no ring', async () => {
  const d = await sample();
  const vm = V.build(d, stOf(d, { unit: 1 }));
  assert.equal(vm.unit.title, 'The technical challenge with AI');
  assert.equal(vm.when, '', 'the date is only for this week');
  const html = V.renderPage(vm);
  assert.match(html, /Open it on BlueDot/);
  assert.doesNotMatch(html, /lb-ring/);
  assert.equal(V.unitItems(vm).length, 6);
  assert.match(V.unitItems(vm)[2].label, /this week/);
});

test('live: nothing stored, so no one is counted, the facilitator view says so, and the units come from the file', async () => {
  const { liveSource, okTrack } = await import('./library.client.js').catch(() => ({}));
  // the client imports the JSON for the bundler; in plain Node it may not load, so its pure parts are checked by source
  const src = here('library.client.js');
  assert.match(src, /R\.mock \? mockSource\(/, 'the sample only in review mode');
  assert.match(src, /known: false/);
  assert.doesNotMatch(src, /addDoc|setDoc|updateDoc|httpsCallable|fetch\(/, 'nothing is written from this page');
  if (liveSource) {
    const d = await liveSource({ shell: () => ({ cohort: { id: 'c1' } }), units: UNITS }).load();
    assert.equal(d.known, false);
    assert.equal(d.track.units.length, 6);
    assert.equal(okTrack(null), false);
  }
  const d = { track: UNITS.tracks[0], now: 1, known: false, group: null, me: null, progress: {} };
  const vm = V.build(d, { view: 'class', read: new Set(), hard: new Set(), answers: {} });
  assert.match(V.renderPage(vm), /Nothing is stored yet/);
  const me = V.renderPage(V.build(d, { view: 'me', unit: 3, read: new Set(), hard: new Set(), answers: {} }));
  assert.match(me, /Nothing is saved yet/);
  assert.doesNotMatch(me, /in your group ready/);
});

test('empty and error states are one plain line', async () => {
  assert.equal(V.build(null).state, 'empty');
  assert.match(V.renderPage(V.build(await mockSource({ units: UNITS, state: 'empty' }).load())), /No Library for this cohort yet/);
  await assert.rejects(mockSource({ units: UNITS, state: 'error' }).load());
  assert.match(V.renderError(), /could not load/);
});

test('the page is registered: a v3 page, a cohort row after Classes', () => {
  assert.ok(V3_PAGES.includes('library'));
  assert.equal(COHORT[COHORT.indexOf('sessions') + 1], 'library');
  assert.match(here('../pages/admin-v3/library.astro'), /active="library"/);
});

// night task 14 (25 Nov 2026): the reading marks and numbers on covers and in the class table keep at least 3:1
test('readings keep at least 3:1: read covers, their author line, and the not-read mark', () => {
  const css = here('library.css');
  const op = (sel) => { const m = css.match(new RegExp(`\${sel} \{[^}]*opacity: ([\d.]+)`)); return m ? +m[1] : 1; };
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const mix = (fg, bg, a) => fg.map((v, i) => v * a + bg[i] * (1 - a));
  const done = op('.lb-done');
  const author = op('.lb-ca');
  for (const t of Object.values(V.TONES)) {
    t.tints.forEach((tint, i) => {
      const bg = hex(tint);
      const ink = hex(t.inks[i]);
      // the whole cover fades: its tint over the white page, the words over the faded tint
      const page = [245, 245, 247];
      const shown = mix(bg, page, done);
      assert.ok(ratio(mix(ink, shown, done * author), shown) >= 3, `author on a read ${tint} cover`);
      assert.ok(ratio(mix(ink, shown, done), shown) >= 3, `title on a read ${tint} cover`);
    });
  }
  assert.match(css, /\.lb-tk-no \{[^}]*stroke: var\(--ax-label-3\)/);
  assert.ok(ratio(hex('#8A8A8F'), [255, 255, 255]) >= 3, 'the not-read mark on the white table');
});
