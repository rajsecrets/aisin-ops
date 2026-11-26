// The new Admin (v3), Impact: the page's view, its sample source, the live source's pure parts, the file, and the page
// file. The plan these check against: docs/build/ADMIN-V3-IMPACT-PLAN.md.
//   node --test --test-concurrency=1 web/src/astro/admin-v3/impact.view.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { PAGES } from '../admin-v2/shell.js';
import { esc } from '../../static/esc.js';
import * as C from './impact.client.js';
import { SAMPLE, mockSource } from './impact.mock.js';
import * as V from './impact.view.js';
import { V3_PAGES } from './pages.js';

V.useEscape(esc);
const here = (f) => new URL(f, import.meta.url);
const read = (f) => readFileSync(here(f), 'utf8');
const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`); // en and em dash, by code so this file has none
const count = (html, re) => (html.match(re) || []).length;

const sampleModel = () => V.modelOf({ cohorts: SAMPLE.cohorts, hackathons: SAMPLE.hackathons, alumni: SAMPLE.alumni });
const vmOf = (period = 'all', over = {}, model = sampleModel()) => V.impactVm(model, { period, mock: true, ...over });
const HOSTILE = '<img src=x onerror=alert(1)>"\'&';

// ---------- the periods ----------

test('Periods: All time, then each cohort; a year only when there is more than one', () => {
  const ps = V.periodsOf(sampleModel());
  assert.deepEqual(ps.map((p) => p.name), ['All time', 'Cohort 1', 'Cohort 2']);
  const two = V.modelOf({ cohorts: [{ id: 'a', name: 'A', year: 2025 }, { id: 'b', name: 'B', year: 2026 }], hackathons: [] });
  assert.deepEqual(V.periodsOf(two).map((p) => p.name), ['All time', '2025', '2026', 'A', 'B']);
  assert.deepEqual(V.periodsOf(two).find((p) => p.name === '2026').cs.map((c) => c.id), ['b']);
});

test('Periods: a cohort id that looks like another period cannot collide with it', () => {
  const m = V.modelOf({ cohorts: [{ id: 'all', name: 'Odd', year: 2026 }], hackathons: [] });
  const ids = V.periodsOf(m).map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length);
});

// ---------- All time ----------

test('All time: the funnel counts only the cohort that finished, and the label says which is not counted yet', () => {
  const vm = vmOf('all');
  assert.equal(vm.funLabel, 'People. Cohort 2 is running, not counted yet');
  assert.deepEqual(vm.steps.map((s) => s.value), [64, 30, 28, 24]);
  assert.deepEqual(vm.steps.map((s) => s.last), [false, false, false, true], 'the last known step is the big one');
  assert.equal(vm.sub, '2 cohorts, 2 hackathons');
  assert.equal(vm.steps[0].pct, 100);
  assert.equal(Math.round(vm.steps[3].pct), 38);
});

test('All time: the page draws four steps, the big numeral on the last, and the labels', () => {
  const html = V.renderPage(vmOf('all'));
  assert.equal(count(html, /class="ax-im-st[ "]/g), 4);
  assert.equal(count(html, /ax-im-st last/g), 1);
  for (const w of ['Applied', 'Accepted', 'Started', 'Finished', 'Got a certificate', 'Where they are later', 'Hackathons', 'Came', 'Teams', 'Projects', 'Not held yet', '6 months later', '12 months later']) {
    assert.ok(html.includes(w), `${w} is on the page`);
  }
  assert.match(html, /role="list" aria-label="People by step"/);
  assert.match(html, /data-k="finished" aria-label="Finished 24"/);
});

// ---------- one cohort ----------

test('One cohort, finished: all four steps, the line says Finished, the 6 month answers show and 12 months waits', () => {
  const vm = vmOf('c:c1');
  assert.equal(vm.sub, 'Finished');
  assert.equal(vm.funLabel, 'People');
  assert.deepEqual(vm.steps.map((s) => s.value), [64, 30, 28, 24]);
  const [a, b] = vm.alumni;
  assert.equal(a.kind, 'wave');
  assert.equal(a.answered, 21);
  assert.equal(a.asked, 24);
  assert.deepEqual(a.parts.map((p) => p.value), [9, 7, 5]);
  assert.deepEqual(b, { kind: 'waiting', title: '12 months later', say: 'Not asked yet' });
  const html = V.renderPage(vm);
  assert.match(html, /21 of 24 answered/);
  assert.match(html, /grid-template-columns:minmax\(0,9fr\) minmax\(0,7fr\) minmax\(0,5fr\)/);
  assert.equal(count(html, /<i class="o">/g), 1, 'the last part is drawn open');
});

test('One cohort, running: Finished is quiet, never a zero; the last known step is Started; the line says the week', () => {
  const vm = vmOf('c:c2');
  assert.equal(vm.sub, 'Week 3 of 6, running');
  const fin = vm.steps[3];
  assert.equal(fin.has, false);
  assert.equal(fin.value, null);
  assert.equal(fin.text, 'After week 6');
  assert.equal(fin.pct, 0);
  assert.equal(vm.steps[2].last, true);
  assert.equal(vm.steps[2].value, 49);
  const html = V.renderPage(vm);
  assert.match(html, /<div class="t none"><i data-w="0\.0"><\/i>/);
  assert.match(html, /data-k="finished" aria-label="Finished not known yet"/);
  assert.match(html, /<div class="v q">After week 6<\/div>/);
  assert.equal(vm.alumni.length, 1);
  assert.equal(vm.alumni[0].say, 'Asked after the cohort ends');
  assert.match(html, /class="seg none"/);
  assert.match(html, /Asked after the cohort ends/);
});

test('A running cohort with no known weeks says Not known yet, and the line says Running', () => {
  const m = V.modelOf({ cohorts: [{ id: 'x', name: 'X', year: 2026, running: true, applied: 5, accepted: 4, started: 3, finished: null }], hackathons: [] });
  const vm = V.impactVm(m, { period: 'c:x' });
  assert.equal(vm.steps[3].text, 'Not known yet');
  assert.equal(vm.sub, 'Running');
});

test('A step nobody knows is not a zero anywhere on the page', () => {
  const m = V.modelOf({ cohorts: [{ id: 'x', name: 'X', year: 2026, running: false, applied: null, accepted: null, started: null, finished: null }], hackathons: [] });
  const html = V.renderPage(V.impactVm(m, { period: 'c:x' }));
  assert.equal(count(html, /class="t none"/g), 4);
  assert.equal(count(html, /Not known yet/g), 4, 'one quiet word on each step');
  assert.equal(count(html, /not known yet"/g), 4, 'and one in each label');
  assert.doesNotMatch(html, /<div class="v">0<\/div>/);
});

// ---------- a year ----------

test('A year shows only that year’s cohorts and hackathons', () => {
  const m = V.modelOf({
    cohorts: [{ id: 'a', name: 'A', year: 2025, applied: 10, accepted: 5, started: 4, finished: 3 }, { id: 'b', name: 'B', year: 2026, applied: 20, accepted: 8, started: 6, finished: 5 }],
    hackathons: [{ name: 'H25', place: 'P', year: 2025, cohort: 'a', held: true, came: 1, teams: 1, projects: 1 }, { name: 'H26', place: 'Q', year: 2026, cohort: 'b', held: true, came: 2, teams: 2, projects: 2 }],
  });
  const vm = V.impactVm(m, { period: 'y2026' });
  assert.deepEqual(vm.steps.map((s) => s.value), [20, 8, 6, 5]);
  assert.equal(vm.sub, 'Finished', 'a year with one cohort reads as that cohort, as the mockup does');
  const html = V.renderPage(vm);
  assert.ok(html.includes('H26') && !html.includes('H25'));
});

// ---------- the hackathons ----------

test('Hackathons: held ones first, Not held yet in the same list, a Total only when more than one was held', () => {
  const vm = vmOf('all');
  assert.deepEqual(vm.hack.shown.map((h) => h.name), ['AI x Epistemics', 'Agent Attribution']);
  assert.equal(vm.hack.total, null);
  const m = V.modelOf({
    cohorts: SAMPLE.cohorts,
    hackathons: [{ name: 'Later', place: 'L', held: false }, { name: 'One', place: 'A', held: true, came: 10, teams: 3, projects: 2 }, { name: 'Two', place: 'B', held: true, came: 5, teams: 2, projects: 1 }],
  });
  const v2 = V.impactVm(m, { period: 'all' });
  assert.deepEqual(v2.hack.shown.map((h) => h.name), ['One', 'Two', 'Later']);
  assert.deepEqual(v2.hack.total, { came: 15, teams: 5, projects: 3 });
  assert.match(V.renderPage(v2), /ax-im-hr tot/);
});

test('Hackathons: past six rows the rest is folded behind Show N more; open it and the word is Show fewer', () => {
  const hs = Array.from({ length: 8 }, (_, i) => ({ name: `H${i}`, place: 'P', year: 2026, cohort: 'c1', held: true, came: i + 1, teams: 1, projects: 1 }));
  const m = V.modelOf({ cohorts: SAMPLE.cohorts, hackathons: hs });
  const vm = V.impactVm(m, { period: 'all' });
  assert.equal(vm.hack.shown.length, 6);
  assert.equal(vm.hack.more.length, 2);
  const html = V.renderPage(vm);
  assert.match(html, /id="ax-im-all" aria-expanded="false" aria-controls="ax-im-fold" data-n="2">Show 2 more</);
  assert.doesNotMatch(html, /ax-im-fold open/);
  const open = V.renderPage(V.impactVm(m, { period: 'all', showAll: true }));
  assert.match(open, /ax-im-fold open/);
  assert.match(open, />Show fewer</);
  assert.equal(count(html, /class="ax-im-hr"/g), 8);
  assert.doesNotMatch(V.renderPage(vmOf('all')), /ax-im-all/, 'no button with two rows');
});

test('Hackathons: review mode, a period with none does not draw the section', () => {
  const vm = V.impactVm(V.modelOf({ cohorts: SAMPLE.cohorts, hackathons: [] }), { period: 'all', mock: true });
  assert.equal(vm.hack, null);
  const html = V.renderPage(vm);
  assert.doesNotMatch(html, /Hackathons/);
  assert.doesNotMatch(html, /Not held yet/);
});

test('The meta can change the steps, the three answers and the fold, so none of them is hardcoded in the view', () => {
  const m = V.modelOf({
    cohorts: [{ id: 'x', name: 'X', year: 2026, applied: 9, seen: 7, finished: 6 }],
    alumni: { x: { m6: { asked: 3, answered: 2, split: [1, 1] } } },
    meta: { steps: [{ k: 'applied', name: 'Sent' }, { k: 'seen', name: 'Seen' }, { k: 'finished', name: 'Done', note: 'A note' }], parts: ['Yes', 'No'], fold: 2 },
  });
  const html = V.renderPage(V.impactVm(m, { period: 'c:x' }));
  assert.equal(count(html, /class="ax-im-st[ "]/g), 3);
  assert.ok(html.includes('Sent') && html.includes('Done') && html.includes('A note'));
  assert.ok(html.includes('<span>Yes</span>') && html.includes('<span>No</span>'));
  assert.equal(m.fold, 2);
});

// ---------- every value is escaped ----------

test('Escaping: a hostile cohort, place, hackathon, answer, step note and period name never becomes markup', () => {
  const m = V.modelOf({
    cohorts: [{ id: HOSTILE, name: HOSTILE, year: 2026, running: false, applied: 5, accepted: 4, started: 3, finished: 2 }, { id: 'r', name: `${HOSTILE}2`, year: 2026, running: true, week: 1, weeks: 6, applied: 5, accepted: 4, started: 3, finished: null }],
    hackathons: [{ id: 'h', name: HOSTILE, place: HOSTILE, year: 2026, cohort: HOSTILE, held: true, came: 1, teams: 1, projects: 1 }, { name: HOSTILE, place: HOSTILE, held: false }],
    alumni: { [HOSTILE]: { m6: { asked: 3, answered: 2, split: [1, 1, 1] }, m12: null } },
    meta: { steps: [{ k: 'applied', name: HOSTILE }, { k: 'finished', name: HOSTILE, note: HOSTILE }], parts: [HOSTILE, HOSTILE, HOSTILE] },
  });
  for (const period of ['all', `c:${HOSTILE}`, 'c:r']) {
    const vm = V.impactVm(m, { period });
    const html = V.renderPage(vm) + V.barHtml(vm);
    assert.doesNotMatch(html, /<img/i, `${period}: no raw tag`);
    assert.doesNotMatch(html, /onerror=alert\(1\)>/, `${period}: no raw handler`);
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'), `${period}: it is shown as text`);
    // every attribute value is closed: no quote from the data ended one
    assert.doesNotMatch(html, /="[^"<>]*"[^\s>/]/, `${period}: a quote from the data did not end an attribute`);
  }
  const bar = V.barHtml(V.impactVm(m, { period: 'all' }));
  assert.equal(count(bar, /data-p="/g), 3);
  assert.doesNotMatch(bar, /data-p="[^"]*[<>']/);
});

test('Escaping: the loading, empty and message pages escape too', () => {
  assert.match(V.renderLoading(), /Loading the numbers/);
  assert.match(V.renderEmpty(), /No cohort has started yet/);
  const msg = V.renderMessage(HOSTILE, true);
  assert.doesNotMatch(msg, /<img/);
  assert.match(msg, /data-retry/);
  assert.doesNotMatch(V.renderMessage('x'), /data-retry/);
  assert.throws(() => V.useEscape(() => 'x'), TypeError);
  V.useEscape(esc);
});

test('Numbers that are not whole numbers are dropped, not drawn', () => {
  const m = V.modelOf({ cohorts: [{ id: 'x', name: 'X', year: 2026, applied: '<b>9</b>', accepted: -3, started: NaN, finished: Infinity }], hackathons: [] });
  const c = m.cohorts[0];
  assert.deepEqual([c.applied, c.accepted, c.started, c.finished], [null, null, null, null]);
  const bad = V.modelOf({ cohorts: [{ id: 'x', name: 'X', year: 2026, applied: 1 }], alumni: { x: { m6: { asked: 'a', answered: 1, split: [1, 1, 1] }, m12: { asked: 3, answered: 2, split: [1, 1] } } } });
  assert.equal(bad.cohorts[0].alumni, null, 'a wave with a wrong shape is not a wave');
});

// ---------- the toolbar ----------

test('The toolbar: the period picker with a check on the chosen one, and one main button', () => {
  const html = V.barHtml(vmOf('c:c1'));
  assert.match(html, /aria-label="Period, Cohort 1"/);
  assert.equal(count(html, /role="menuitemradio"/g), 3);
  assert.equal(count(html, /aria-checked="true"/g), 1);
  assert.match(html, /data-p="c:c1" aria-checked="true"/);
  assert.match(html, /<button type="button" class="p-button p-button-primary ax-im-main" id="ax-im-export">Export CSV<\/button>/);
  assert.match(html, /id="ax-im-menu" role="menu" aria-label="Period" hidden/);
  assert.equal(V.barHtml(null), '');
});

// ---------- the file ----------

test('The file: the head, one row per cohort and hackathon, and a total row, as the mockup builds it', () => {
  const rows = V.csvRows(sampleModel(), 'all');
  assert.equal(rows[0].length, 18);
  assert.ok(rows.every((r) => r.length === 18), 'every row has every column');
  assert.deepEqual(rows[0].slice(0, 8), ['Period', 'Name', 'Kind', 'Applied', 'Accepted', 'Started', 'Finished', 'Answered at 6 months']);
  assert.deepEqual(rows[0].slice(8, 11), ['6 months working or studying in AI safety', '6 months still learning', '6 months not active']);
  assert.deepEqual(rows[1], ['All time', 'Cohort 1', 'Cohort', 64, 30, 28, 24, 21, 9, 7, 5, 'not yet', 'not yet', 'not yet', 'not yet', 'n/a', 'n/a', 'n/a']);
  assert.deepEqual(rows[2].slice(0, 7), ['All time', 'Cohort 2', 'Cohort, running', 342, 49, 49, 'not yet']);
  assert.deepEqual(rows[3].slice(1, 3), ['AI x Epistemics, Bengaluru', 'Hackathon']);
  assert.deepEqual(rows[3].slice(15), [41, 11, 9]);
  assert.deepEqual(rows[4].slice(15), ['not held yet', 'not held yet', 'not held yet']);
  const total = rows[5];
  assert.deepEqual(total.slice(0, 7), ['All time', 'Total, Cohort 1 only', 'Total', 64, 30, 28, 24]);
  assert.deepEqual(total.slice(15), [41, 11, 9]);
  assert.equal(rows.length, 6);
});

test('The file: a missing number is "not yet", never 0, and a lone cohort with nothing else has no total row', () => {
  const rows = V.csvRows(sampleModel(), 'c:c2');
  assert.equal(rows.length, 4, 'head, the cohort, its one hackathon, the total of the two');
  assert.equal(rows[1][6], 'not yet');
  assert.ok(!rows.flat().includes(0));
  assert.equal(rows[2][15], 'not held yet');
  assert.deepEqual(rows[3].slice(1, 7), ['Total', 'Total', 342, 49, 49, 'not yet']);
  assert.deepEqual(rows[3].slice(15), ['not held yet', 'not held yet', 'not held yet']);
  const alone = V.csvRows(V.modelOf({ cohorts: [{ id: 'x', name: 'X', year: 2026, applied: 1 }], hackathons: [] }), 'c:x');
  assert.equal(alone.length, 2, 'head and the cohort only');
});

test('The file: a cell that starts with = + - or @ is neutralised, and every cell is quoted', () => {
  const evil = ['=HYPERLINK("http://x")', '+1+1', '-2+3', '@SUM(A1)', '\tTAB', '\rRET'];
  const hs = evil.map((name, i) => ({ id: `h${i}`, name, place: evil[(i + 1) % evil.length], year: 2026, cohort: 'c1', held: true, came: 1, teams: 1, projects: 1 }));
  const m = V.modelOf({ cohorts: [{ id: 'c1', name: '=cmd|calc', year: 2026, applied: 1, accepted: 1, started: 1, finished: 1 }, { id: 'c2', name: '@x', year: 2026, applied: 1 }], hackathons: hs });
  const text = V.csvText(V.csvRows(m, 'all'));
  assert.match(text, /"'=cmd\|calc"/);
  assert.match(text, /"'@x"/);
  for (const cell of text.match(/"(?:[^"]|"")*"/g)) {
    assert.doesNotMatch(cell.slice(1), /^[=+\-@\t\r]/, `${cell} would start a formula`);
  }
  // the name of a hackathon is "name, place": the name leads, so a leading = is caught
  assert.match(text, /"'=HYPERLINK\(""http:\/\/x""\), /);
  // and the period name leads the first column of every row
  const named = V.modelOf({ cohorts: [{ id: 'c1', name: '=EVIL', year: 2026, applied: 1 }], hackathons: [] });
  assert.match(V.csvText(V.csvRows(named, 'c:c1')), /\r\n"'=EVIL","'=EVIL"/);
});

test('The file name is made of letters, digits and hyphens whatever the cohort is called', () => {
  assert.equal(V.csvName('All time'), 'impact-all-time.csv');
  assert.equal(V.csvName('Cohort 1'), 'impact-cohort-1.csv');
  assert.equal(V.csvName('../../Evil"; name=x/.. \\ <b>'), 'impact-evil-name-x-b.csv');
  assert.equal(V.csvName(''), 'impact-all-time.csv');
  assert.match(V.csvName('a'.repeat(300)), /^impact-a{60}\.csv$/);
});

// ---------- the source ----------

test('The source: the sample answers the three calls in the shape the plan names', async () => {
  const s = mockSource({});
  const cohorts = await s.cohorts();
  assert.ok(Array.isArray(cohorts) && cohorts.length === 2);
  for (const c of cohorts) {
    for (const k of ['id', 'name', 'year', 'running', 'applied', 'accepted', 'started', 'finished']) assert.ok(k in c, `${k} is on a cohort`);
  }
  assert.equal(cohorts[1].finished, null, 'a number that does not exist yet is null');
  const hs = await s.hackathons();
  for (const h of hs) for (const k of ['id', 'name', 'place', 'year', 'cohort', 'held']) assert.ok(k in h, `${k} is on a hackathon`);
  const al = await s.alumni();
  assert.deepEqual(Object.keys(al.c1), ['m6', 'm12']);
  assert.deepEqual(Object.keys(al.c1.m6).sort(), ['answered', 'asked', 'split']);
  assert.equal(al.c2, null);
  // the sample is a copy: changing it leaves the next read alone
  cohorts[0].applied = 1;
  assert.equal((await s.cohorts())[0].applied, 64);
});

test('The source: the review states (empty, error) and the sample numbers are the mockup’s', async () => {
  assert.deepEqual(await mockSource({ state: 'empty' }).cohorts(), []);
  await assert.rejects(() => mockSource({ state: 'error' }).cohorts(), /unavailable/);
  const m = V.modelOf({ cohorts: await mockSource({}).cohorts(), hackathons: await mockSource({}).hackathons(), alumni: await mockSource({}).alumni() });
  assert.deepEqual(V.impactVm(m, { period: 'all' }).steps.map((s) => s.value), [64, 30, 28, 24]);
});

test('The live source: only what is stored. Started cohorts, counts from the server, a 0 is not stored', () => {
  const list = [
    { id: 'p', name: 'Cohort 3', number: 3, status: 'Planning' },
    { id: 'o', name: 'Cohort 4', number: 4, status: 'Applications open' },
    { id: 'r', name: 'Cohort 2', number: 2, status: 'Running', sessionCount: 6 },
    { id: 'c', name: 'Cohort 1', number: 1, status: 'Closed' },
  ];
  assert.deepEqual(V.startedCohorts(list).map((c) => c.id), ['c', 'r'], 'oldest first, none that has not started');
  const closed = V.countPlan(list[3]);
  assert.deepEqual(closed.map((p) => p.key), ['applied', 'accepted', 'started', 'finished']);
  assert.deepEqual(closed[0], { key: 'applied', coll: 'applications', where: [['cohortId', '==', 'c']] });
  assert.deepEqual(closed[1].where, [['cohortId', '==', 'c'], ['status', '==', 'accepted']]);
  assert.deepEqual(closed[2], { key: 'started', coll: 'members', where: [['cohortId', '==', 'c'], ['role', '==', 'participant']] });
  assert.deepEqual(closed[3], { key: 'finished', coll: 'certificates', where: [['cohort', '==', 'Cohort 1']] });
  assert.deepEqual(V.countPlan(list[2]).map((p) => p.key), ['applied', 'accepted', 'started'], 'a running cohort has no certificates to count');

  const DAY = 24 * 3600 * 1000;
  const first = Date.UTC(2026, 9, 5);
  const now = first + 16 * DAY;
  const run = V.cohortRecord({ ...list[2], firstWeekStart: first }, { applied: 342, accepted: 49, started: 49, finished: 7 }, now);
  assert.deepEqual(run, { id: 'r', name: 'Cohort 2', year: 2026, running: true, week: 3, weeks: 6, applied: 342, accepted: 49, started: 49, finished: null, failed: [] });
  const done = V.cohortRecord({ ...list[3], firstWeekStart: first, sessionCount: 6 }, { applied: 64, accepted: 0, started: null, finished: 24 }, now);
  assert.equal(done.running, false);
  assert.equal(done.week, null);
  assert.equal(done.accepted, null, 'a count of 0 is not stored, so it is not drawn as a zero');
  assert.equal(done.started, null);
  assert.equal(done.finished, 24);
  assert.equal(V.cohortRecord({ ...list[2], firstWeekStart: first, sessionCount: 6 }, {}, first + 99 * DAY).week, 6, 'the week never passes the last');
  assert.equal(V.cohortRecord({ ...list[2] }, {}, now).week, null, 'no first week, no week');
  assert.equal(V.yearOf(Date.UTC(2026, 11, 31, 20, 0)), 2027, 'the year is India’s');
  assert.equal(V.yearOf(undefined), null);
  // what the live source makes feeds the same page
  const m = V.modelOf({ cohorts: [done, run], hackathons: [], alumni: {} });
  const vm = V.impactVm(m, { period: 'all' });
  assert.deepEqual(vm.hack, { none: true }, 'nothing stores hackathon numbers yet: the section says so');
  assert.equal(vm.alumni.length, 1);
  assert.equal(vm.alumni[0].say, 'Not collected yet');
  const html = V.renderPage(vm);
  assert.match(html, /<p class="ax-gh">Hackathons<\/p>/);
  assert.match(html, /<p class="ax-empty">No hackathon numbers yet<\/p>/);
  assert.match(html, /<span class="q">Not collected yet<\/span>/);
  assert.doesNotMatch(html, /Asked after the cohort ends|Not asked yet/);
  assert.match(html, /<div class="v">64<\/div>/, 'real numbers stay');
  // a finished cohort with no answers says the same, and so does a wave that is missing next to one that exists
  const fin = V.impactVm(V.modelOf({ cohorts: [done], hackathons: [], alumni: {} }), { period: 'all' });
  assert.equal(fin.alumni[0].say, 'Not collected yet');
  const half = V.impactVm(V.modelOf({ cohorts: [done], hackathons: [], alumni: { [done.id]: { m6: { asked: 5, answered: 4, split: [1, 2, 1] } } } }), { period: 'all' });
  assert.equal(half.alumni[1].say, 'Not collected yet');
  // review mode keeps the mockup's words and draws no hackathon section
  const rv = V.impactVm(m, { period: 'all', mock: true });
  assert.equal(rv.hack, null);
  assert.equal(rv.alumni[0].say, 'Asked after the cohort ends');
});

test('Gate: an admin, or an all-cohorts Analytics power; never a power for one selected cohort', () => {
  assert.equal(V.orgWide({ role: 'admin' }), true);
  assert.equal(V.orgWide({ role: 'operator', powers: { '*': ['analytics'] } }), true);
  assert.equal(V.orgWide({ role: 'operator', powers: { '*': ['people'] } }), false);
  assert.equal(V.orgWide({ role: 'operator', powers: { c1: ['analytics'] } }), false, 'one cohort is not org wide');
  assert.equal(V.orgWide({ role: 'operator' }), false);
  assert.equal(V.orgWide(null), false);
  assert.doesNotMatch(read('impact.client.js'), /K\.allowed|shell\.can/, 'the page does not use the one-cohort check');
  assert.match(read('impact.client.js'), /V\.orgWide\(shell\?\.me\)/);
});

test('A refused read makes the whole step unknown, never a smaller total; the file says not yet', () => {
  const DAY = 24 * 3600 * 1000;
  const a = V.cohortRecord({ id: 'a', name: 'A', status: 'Closed', firstWeekStart: 1 }, { applied: 10, accepted: 5, started: 4, finished: 3, failed: [] }, DAY);
  const b = V.cohortRecord({ id: 'b', name: 'B', status: 'Closed', firstWeekStart: 1 }, { applied: 20, accepted: 8, finished: 6, failed: ['started'] }, DAY);
  assert.deepEqual(b.failed, ['started']);
  const m = V.modelOf({ cohorts: [a, b], hackathons: [] });
  const vm = V.impactVm(m, { period: 'all' });
  assert.equal(vm.steps[0].value, 30, 'steps that read fine add up');
  assert.equal(vm.steps[2].has, false);
  assert.equal(vm.steps[2].text, 'Not known yet', 'Started is not 4');
  assert.equal(vm.steps[2].aria, 'Started not known yet');
  const total = V.csvRows(m, 'all').find((r) => r[2] === 'Total');
  assert.equal(total[3], 30);
  assert.equal(total[5], 'not yet', 'the total of Started is not the 4 that were read');
  assert.equal(V.csvRows(m, 'c:b')[1][5], 'not yet');
  // a failed certificate read keeps the cohort in the count, so Finished is not 3 alone
  const c = V.cohortRecord({ id: 'c', name: 'C', status: 'Closed', firstWeekStart: 1 }, { applied: 5, failed: ['finished'] }, DAY);
  const m2 = V.modelOf({ cohorts: [a, c], hackathons: [] });
  assert.equal(V.impactVm(m2, { period: 'all' }).steps[3].text, 'Not known yet');
  assert.equal(V.csvRows(m2, 'all').find((r) => r[2] === 'Total')[6], 'not yet');
  // a running cohort never reads certificates, so nothing marks it failed
  assert.deepEqual(V.cohortRecord({ id: 'r', name: 'R', status: 'Running' }, { failed: ['finished'] }).failed, []);
});

test('The live source answers with no hackathons and no alumni, because nothing stores them', async () => {
  const s = C.liveSource({ cohorts: [] });
  assert.equal(s.mock, false);
  assert.deepEqual(await s.hackathons(), []);
  assert.deepEqual(await s.alumni(), {});
});

// ---------- the files ----------

test('No file of this page has an en dash or an em dash', () => {
  for (const f of ['impact.view.js', 'impact.client.js', 'impact.mock.js', 'impact.css', 'impact.astro', 'impact.view.test.mjs', '../pages/admin-v3/impact.astro', '../../../../docs/build/ADMIN-V3-IMPACT-PLAN.md']) {
    assert.doesNotMatch(read(f), DASHES, `${f} has a dash`);
  }
  assert.doesNotMatch(JSON.stringify(V.csvRows(sampleModel(), 'all')), DASHES);
});

test('The page exists, in the Home part, on the layout, at the address the plan names', () => {
  const page = read('../pages/admin-v3/impact.astro');
  assert.match(page, /import AdminApple from '..\/..\/layouts\/AdminApple\.astro'/);
  assert.match(page, /page="admin-v3\/impact\.html" active="impact" heading="Impact"/);
  assert.ok(existsSync(here('../layouts/AdminApple.astro')));
  assert.match(read('impact.astro'), /id="impact-v3"/);
  assert.match(read('impact.astro'), /import '\.\/impact\.css'/);
  assert.ok(V3_PAGES.includes('impact'));
  const entry = PAGES.find((p) => p.key === 'impact');
  assert.ok(entry, 'the shell has the page');
  assert.deepEqual(entry.powers, ['analytics']);
});

test('The client draws only what the view returns, and reads no address itself but through reviewOf', () => {
  const src = read('impact.client.js');
  for (const m of src.matchAll(/innerHTML\s*=\s*([^;]+);/g)) {
    assert.match(m[1].trim(), /^V\.(render\w+|barHtml)\(|^V\.render/, `an innerHTML that is not from the view: ${m[1]}`);
  }
  assert.doesNotMatch(src, /document\.write|insertAdjacentHTML|outerHTML/);
  assert.match(src, /K\.reviewOf\(/);
  assert.doesNotMatch(src, /import\s+[^;]*firebase\/firebase-admin-db/, 'no new Firebase module is pulled in');
  assert.doesNotMatch(src, /httpsCallable|setDoc|addDoc|updateDoc|deleteDoc|writeBatch/, 'nothing is written');
  assert.equal(typeof C.boot, 'function');
});

test('The css keeps to the sizes, weights and inks of the brief', () => {
  const css = read('impact.css').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of css.matchAll(/font(?:-size)?\s*:\s*(?:\d+\s+)?(\d+)px/g)) assert.ok([12, 14, 40].includes(Number(m[1])), `a text size of ${m[1]}px`);
  for (const m of css.matchAll(/font-weight\s*:\s*(\d+)/g)) assert.ok([400, 500, 700].includes(Number(m[1])), `a weight of ${m[1]}`);
  for (const m of css.matchAll(/font:\s*(\d+)\s/g)) assert.ok([400, 500, 700].includes(Number(m[1])), `a weight of ${m[1]}`);
  assert.doesNotMatch(css, /font-family\s*:(?!\s*var\(--f\))/, 'Satoshi comes from --f only');
  assert.doesNotMatch(css, /prefers-color-scheme/, 'light only');
  assert.doesNotMatch(css, /var\(--aisin\)|#9B1C2E/i, 'crimson is the main button’s, from the shared p-button, not repeated here');
});

test('A phone: Export CSV waits in More and the period chip is 44 px (phone review round 2, item 13)', () => {
  const bar = V.barHtml(vmOf('all'));
  assert.match(bar, /<button type="button" class="p-toolbar-circle ax-im-more" id="ax-im-more" aria-haspopup="menu" aria-label="More">/);
  assert.match(bar, /id="ax-im-export">Export CSV<\/button>/, 'a computer keeps the button');
  const css = readFileSync(new URL('./impact.css', import.meta.url), 'utf8');
  const phone = css.slice(css.indexOf('@media (max-width: 760px) {\n  .ax-bar .ax-im-main'));
  assert.match(phone, /\.ax-bar \.ax-im-main\.p-button \{ display: none; \}/);
  assert.match(phone, /\.ax-im-more\.p-toolbar-circle \{[^}]*width: 44px; height: 44px;/);
  assert.match(phone, /\.ax-im-per\.p-toolbar-btn \{ min-height: 44px; \}/);
  assert.match(readFileSync(new URL('./impact.client.js', import.meta.url), 'utf8'), /openMenu\([^)]*\[\{ key: 'csv', label: 'Export CSV' \}\]/);
});
