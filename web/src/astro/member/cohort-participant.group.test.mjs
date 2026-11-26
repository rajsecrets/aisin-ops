// Participant Group A, the round table made cleaner (M30). node --test src/astro/member/cohort-participant.group.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadParticipant } from './cohort-participant.data.js';
import { docIdOf, firstLine, tableHtml, thisWeekClass } from './cohort-participant.group.js';
import { sampleInput } from './cohort-participant.mock.js';
import { buildParticipant } from './cohort-participant.model.js';
import { render } from './cohort-participant.view.js';
import { ROWS_MAX, readRows } from '../docs/part-log.js';

const NOW = Date.UTC(2026, 11, 1, 8, 0); // Tue 1 Dec 2026, 13:30 IST
const HOUR = 3600e3;
const DASHES = /[—–]/;
const vmOf = (fix = (i) => i) => buildParticipant(fix(sampleInput('before', { now: NOW })));
const groupHtml = (vm) => {
  const h = render(vm, 'group');
  return h.slice(h.indexOf('id="group"'), h.indexOf('id="me"'));
};
const ticked = (html) => [...html.matchAll(/<li class="gt-seat[^"]*\bw\b[^"]*">[\s\S]*?<span class="gt-nm" aria-hidden="true">([^<]+)<\/span>/g)].map((m) => m[1]);

test('the table: the facilitator at the head, then every member, a tick on each who wrote', () => {
  const t = vmOf().table;
  assert.deepEqual(t.seats.map((s) => s.first), ['Rahul', 'You', 'Dev', 'Nikhil', 'Tara', 'Harsh', 'Lina', 'Om', 'Yash']);
  assert.equal(t.seats[0].fac, true);
  assert.equal(t.tone, 'wine');
  const html = groupHtml(vmOf());
  assert.deepEqual(ticked(html), ['Dev', 'Nikhil', 'Tara', 'Harsh', 'Lina']);
  assert.match(html, /<ul class="gt-ring n9" aria-label="Your group">/);
  assert.match(html, /Dev Nair, wrote their row/);
});

test('one line under the table, said once', () => {
  const html = groupHtml(vmOf());
  assert.equal((html.match(/wrote their row<\/p>/g) || []).length, 1);
  assert.match(html, /<p class="gt-count">5 of 8 wrote their row<\/p>/);
  assert.doesNotMatch(html, /Facilitator<\/span>|Newest first|Class doc, week|Google Meet|Cannot make it/);
});

test('the three newest rows, newest first, the first line only', () => {
  const t = vmOf((i) => {
    i.classRows.rows.find((r) => r.uid === 'u-lina').at = NOW; // Lina wrote last
    return i;
  }).table;
  assert.deepEqual(t.quotes.map((q) => q.first), ['Lina', 'Dev', 'Nikhil']);
  assert.equal(t.quotes[1].text, 'New to me: a probe can find an idea the model never says out loud.');
  assert.equal(firstLine('\n  one   line \nsecond'), 'one line');
  assert.ok(firstLine('word '.repeat(80)).endsWith('...'));
  assert.ok(firstLine('word '.repeat(80)).length <= 163);
});

test('a missing row or doc: the face stays, no quote, no tick', () => {
  const noRows = vmOf((i) => ({ ...i, classRows: null })).table;
  assert.equal(noRows.seats.length, 9);
  assert.equal(noRows.count, '');
  assert.deepEqual(noRows.quotes, []);
  assert.equal(noRows.write, null);
  const html = tableHtml(noRows);
  assert.deepEqual(ticked(html), []);
  assert.doesNotMatch(html, /gt-count|gt-qs|gt-write/);
  assert.match(html, /class="gt t-wine solo"/);
  // a failed read (rows null) is the same as no doc
  assert.equal(vmOf((i) => ({ ...i, classRows: { number: i.classRows.number, rows: null } })).table.count, '');
  // rows for another week are never shown as this week's
  assert.equal(vmOf((i) => ({ ...i, classRows: { ...i.classRows, number: 1 } })).table.quotes.length, 0);
  // no class doc this week: nothing to write in, so no button
  assert.equal(vmOf((i) => ({ ...i, docs: {} })).table.write, null);
  // a row with no words is not a row
  const t = vmOf((i) => {
    i.classRows.rows.find((r) => r.uid === 'u-dev').text = '   \n ';
    return i;
  }).table;
  assert.equal(t.count, '4 of 8 wrote their row');
  assert.ok(!t.quotes.some((q) => q.first === 'Dev'));
});

test('Write your row only while hers is empty', () => {
  const t = vmOf().table;
  assert.deepEqual(t.write, { label: 'Write your row', href: '#doc' });
  assert.equal((groupHtml(vmOf()).match(/cp-fill/g) || []).length, 1, 'crimson once');
  const done = vmOf((i) => {
    i.classRows.rows.push({ uid: 'u-pooja', text: 'New to me: evals can be gamed.', at: NOW });
    return i;
  });
  assert.equal(done.table.write, null);
  assert.equal(done.table.count, '6 of 8 wrote their row');
  assert.equal(done.table.quotes[0].first, 'You');
  assert.doesNotMatch(groupHtml(done), /gt-write/);
});

test('the facilitator Message is a tap on their face: a small sheet', () => {
  const html = groupHtml(vmOf());
  assert.match(html, /<button type="button" class="gt-tap" data-sheet="cp-fac-sheet" aria-haspopup="dialog" aria-label="Rahul Desai, facilitator. Message">/);
  assert.match(html, /<dialog class="cp-sheet gt-sheet" id="cp-fac-sheet"/);
  assert.match(html, /href="mailto:rahul.desai@example.org"><svg[^]*?<b>Message Rahul<\/b>/);
  assert.match(html, /<b>Group channel<\/b><span>#sample-group-b<\/span>/);
  assert.doesNotMatch(html, /cp-fac-a|cp-card cp-fac/, 'no separate facilitator card');
  // no contact and no channel: the face is not a button and there is no sheet
  const none = groupHtml(vmOf((i) => ({ ...i, people: { ...i.people, 'u-priya': { name: 'Rahul Desai' } }, links: {} })));
  assert.doesNotMatch(none, /data-sheet="cp-fac-sheet"|<dialog/);
});

test('everything a person wrote is escaped, in quotes and names', () => {
  const vm = vmOf((i) => {
    i.people['u-dev'] = { name: '<img src=x onerror=alert(1)>' };
    i.classRows.rows.find((r) => r.uid === 'u-dev').text = '"><script>alert(1)</script> & <b>bold</b>';
    i.classRows.rows.find((r) => r.uid === 'u-dev').at = NOW;
    return i;
  });
  const html = groupHtml(vm);
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!html.includes('<b>bold</b>'));
  assert.match(html, /&quot;&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; &lt;b&gt;bold&lt;\/b&gt;/);
});

test('no inline style, no dash, Class not Session', () => {
  const html = groupHtml(vmOf());
  assert.doesNotMatch(html, /style=/);
  assert.doesNotMatch(html, DASHES);
  assert.doesNotMatch(html, /Session/);
  const css = readFileSync(new URL('./cohort-participant.group.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, DASHES);
  assert.match(css, /#5A1A2A/);
  assert.match(css, /#123B3D/);
  assert.doesNotMatch(css, /blue|violet|purple/i);
});

test('this week: the first class not ended, else the last', () => {
  const s = (n, at, extra = {}) => ({ groupId: 'g', number: n, startsAt: at, durationMin: 120, status: 'Scheduled', ...extra });
  assert.equal(thisWeekClass([s(1, NOW - 200 * HOUR), s(2, NOW - HOUR), s(3, NOW + 100 * HOUR)], 'g', NOW).number, 2); // live
  assert.equal(thisWeekClass([s(1, NOW - 200 * HOUR), s(2, NOW - 3 * HOUR), s(3, NOW + 100 * HOUR)], 'g', NOW).number, 3);
  assert.equal(thisWeekClass([s(1, NOW - 200 * HOUR), s(2, NOW - 30 * HOUR)], 'g', NOW).number, 2);
  assert.equal(thisWeekClass([s(3, NOW + HOUR, { status: 'Cancelled' }), s(4, NOW + 99 * HOUR)], 'g', NOW).number, 4);
  assert.equal(thisWeekClass([s(1, NOW, { groupId: 'other' })], 'g', NOW), null);
});

test('a class doc link is read only when it is one of ours', () => {
  assert.equal(docIdOf('/docs/s_g4w3'), 's_g4w3');
  assert.equal(docIdOf('/docs/doc?id=abc-1'), 'abc-1');
  assert.equal(docIdOf('https://app.aisafetyindia.org/docs/abc'), 'abc');
  for (const bad of ['#doc', '', 'https://evil.example/docs/abc', '//evil.example/docs/abc', 'javascript:alert(1)', '/docs/a/b', '/docs/doc?id=a/../b', '/docs/doc', 'docs/abc', '/docs/..%2Fusers']) assert.equal(docIdOf(bad), '', bad);
});

test('the bounded read: one rows read, only this week, capped, a failure kept as a problem', async () => {
  const sample = sampleInput('before', { now: NOW });
  const docs = { ...sample.docs, 3: '/docs/week3', 4: '/docs/week4' };
  const reads = [];
  const store = (classRows) => ({
    viewer: () => ({ uid: 'u-pooja', name: 'Pooja Bhat' }),
    members: () => [sample.member],
    cohort: () => sample.cohort,
    group: () => sample.group,
    sessions: () => sample.sessions,
    requests: () => [],
    extras: () => ({ serverNow: NOW, people: sample.people, curriculum: sample.curriculum, docs }),
    classRows,
  });
  const input = await loadParticipant(store((id) => (reads.push(id), [{ uid: 'u-dev', text: 'Hi', at: NOW }])), {});
  assert.deepEqual(reads, ['week3']);
  assert.deepEqual(input.classRows, { number: 3, rows: [{ uid: 'u-dev', text: 'Hi', at: NOW }] });
  assert.equal(buildParticipant(input).table.count, '1 of 8 wrote their row');

  const failed = await loadParticipant(store(() => { throw Object.assign(new Error('no'), { code: 'permission-denied' }); }), {});
  assert.equal(failed.classRows.rows, null);
  assert.equal(failed.problems.at(-1).what, 'rows');
  assert.equal(buildParticipant(failed).table.seats.length, 9);

  // a link that is not one of our docs is never read
  reads.length = 0;
  const foreign = await loadParticipant({ ...store((id) => reads.push(id)), extras: () => ({ serverNow: NOW, docs: { 3: 'https://evil.example/docs/x' } }) }, {});
  assert.deepEqual(reads, []);
  assert.equal(foreign.classRows, null);

  // readRows: one query on docs/{id}/rows with a limit, never more than ROWS_MAX
  const calls = [];
  const F = {
    collection: (...p) => (calls.push(['collection', ...p.slice(1)]), 'col'),
    limit: (n) => (calls.push(['limit', n]), 'lim'),
    query: (...a) => (calls.push(['query', ...a]), 'q'),
    getDocs: async (q) => (calls.push(['getDocs', q]), { docs: [{ id: 'u1', data: () => ({ text: 'Row', upTo: { toMillis: () => 5 } }) }, { id: 'u2', data: () => ({}) }] }),
  };
  assert.deepEqual(await readRows(F, 'db', 'week3', 999), [{ uid: 'u1', text: 'Row', at: 5 }, { uid: 'u2', text: '', at: null }]);
  assert.deepEqual(calls, [['collection', 'docs', 'week3', 'rows'], ['limit', ROWS_MAX], ['query', 'col', 'lim'], ['getDocs', 'q']]);
  assert.equal(calls.filter((c) => c[0] === 'getDocs').length, 1);
});
