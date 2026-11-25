// The new Admin (v3), Feedback's view (M8, approved 24 Nov 2026). Draws the sample, escapes every value, keeps the hooks the
// shared admin v2 client wires to, never shows private or hidden words, and has no em or en dashes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import * as M from '../admin-v2/feedback.model.js';
import { mockInput } from '../admin-v2/feedback.mock.js';
import { esc } from '../../static/esc.js';
import * as V from './feedback.view.js';

V.useEscape(esc);
const input = (o = {}) => mockInput({ as: 'owner', state: 'full', ...o });
const draw = (o = {}, ui = {}) => {
  const i = input(o);
  const vm = M.buildFeedback({ ...i, ...ui });
  return { i, vm, html: V.renderFeedback(vm, {}, M, i) };
};

test('Feedback: the filter, one line, the score strips, what people said (no number tiles)', () => {
  const { html, vm, i } = draw();
  assert.match(html, /<section class="fb-view ax-inner ax-fb" data-v="main">/);
  assert.doesNotMatch(html, /data-group=/, 'the filter is in the toolbar, not the page');
  const bar = V.filterHtml(vm);
  assert.match(bar, /data-group="all" aria-pressed="true">All groups/);
  assert.match(bar, /data-group="grp-a" aria-pressed="false">Group A/);
  assert.doesNotMatch(html, /class="ax-tile"/, 'M8: the three tiles are gone');
  const t = V.trend(vm, M, i);
  assert.match(html, new RegExp(`<div class="fb-lead2"><b>${(Math.round(t.avg * 10) / 10).toFixed(1)} of 10</b><span>is the average across ${t.weeks.filter((w) => w.avg != null).length} classes\.`));
  assert.match(html, /sent the form, \d+ answers so far\./);
  // one strip per class, ten cells each, a click shows that week (the client's data-week tap)
  assert.equal((html.match(/class="fb-row/g) || []).length, 6);
  assert.deepEqual([...html.matchAll(/class="fb-row[^"]*" data-week="(\d+)"/g)].map((x) => x[1]), ['1', '2', '3', '4', '5', '6']);
  const first = html.slice(html.indexOf('data-week="1"'), html.indexOf('data-week="2"'));
  assert.equal((first.match(/<i[ >]/g) || []).length, 10);
  assert.doesNotMatch(first, /class="lo/, 'a good average is never crimson');
  const low = V.stripsHtml({ showScores: true, week: 1 }, { weeks: [{ n: 1, avg: 3.6, answers: 4 }] });
  assert.match(low, /class="lo on"/, 'an average of 4 or under turns light crimson');
  assert.equal((first.match(/class="on md"/g) || []).length, 1, 'one dot at the average');
  assert.match(html, new RegExp(`data-week="${vm.week}" data-ctx="week" aria-pressed="true"`));
  assert.match(html, /data-week="6" data-ctx="week" aria-pressed="false" aria-label="Week 6, no answers yet"/);
  assert.match(html, /What people said<span>Week 3, everyone who wrote, \d+<\/span>/);
  assert.match(html, /Group A, week 3/);
  assert.match(html, /data-fbq tabindex="0"/, 'each comment takes the right-click menu');
});

test('Feedback: the week that dipped is named, only when it dipped', () => {
  const vm = { showScores: true };
  const html = V.leadHtml(vm, { avg: 8, answers: 10, sent: 10, expected: 20, weeks: [{ n: 1, avg: 8.5, answers: 5 }, { n: 2, avg: 6.4, answers: 5 }] });
  assert.match(html, /<em>Week 2 dipped to 6\.4<\/em>\./);
  assert.doesNotMatch(V.leadHtml(vm, { avg: 8, answers: 10, sent: 10, expected: 20, weeks: [{ n: 1, avg: 8.2, answers: 5 }, { n: 2, avg: 7.8, answers: 5 }] }), /dipped/);
});

test('Feedback: the trend weighs each group by its answers', () => {
  const { i, vm } = draw();
  const t = V.trend(vm, M, i);
  assert.equal(t.weeks.length, 6);
  assert.equal(t.answers, t.weeks.reduce((n, w) => n + w.answers, 0));
  // week 1 from the sample: 8, 7, 8, 6, 5, 5 answers with values 8.4, 7.9, 8.8, 8.0, 7.6, 8.1
  const want = (8 * 8.4 + 7 * 7.9 + 8 * 8.8 + 6 * 8.0 + 5 * 7.6 + 5 * 8.1) / 39;
  assert.ok(Math.abs(t.weeks[0].avg - want) < 0.01);
  assert.equal(t.weeks[5].avg, null);
  assert.ok(t.expected >= t.sent);
});

test('Feedback: one group at a time', () => {
  const { html, vm } = draw({}, { group: 'grp-d' });
  assert.match(V.filterHtml(vm), /data-group="grp-d" aria-pressed="true"/);
  assert.doesNotMatch(html, /Group A, week/);
});

test('Feedback: words told privately and hidden answers never show', () => {
  const { html } = draw();
  assert.doesNotMatch(html, /Can someone from the team call me/);
  assert.doesNotMatch(html, /talked over everyone/);
  assert.doesNotMatch(html, /Hira|Ananya|Fatima/, 'no names in the list');
});

test('Feedback: without the scores power there are no averages', () => {
  const i = input();
  const vm = { ...M.buildFeedback(i), showScores: false, showWords: false };
  const html = V.renderFeedback(vm, {}, M, i);
  assert.doesNotMatch(html, /fb-row|of 10<|What people said/);
  assert.match(html, /sent the form/);
});

test('Feedback: empty, loading and error', () => {
  const { html } = draw({ state: 'empty' });
  assert.match(html, /has no groups yet/);
  assert.match(V.renderLoading(), /aria-busy="true"/);
  assert.match(V.renderError(), /data-retry/);
});

test('Feedback: every value is escaped', () => {
  const i = input();
  const vm = M.buildFeedback(i);
  vm.cards[0].parts[0].text = '<img src=x onerror=alert(1)>';
  vm.tabs[1].name = '<b>x</b>';
  vm.cohortName = '<i>c</i>';
  const html = V.renderFeedback(vm, {}, M, i) + V.renderFeedback({ ...vm, empty: true }, {}, M, i) + V.renderError('<u>e</u>');
  assert.doesNotMatch(html, /<img src=x|<b>x<\/b>|<i>c<\/i>|<u>e<\/u>/);
  assert.throws(() => V.useEscape((s) => s));
});

test('Feedback: the admin v2 client takes a views option and keeps its own drawing by default', () => {
  const src = fs.readFileSync(new URL('../admin-v2/feedback.client.js', import.meta.url), 'utf8');
  assert.match(src, /views = V2/);
  assert.match(src, /renderFeedback\(vm, ui, M, input\)/);
});

test('No em or en dashes in anything drawn', () => {
  const all = ['full', 'ask', 'low', 'off', 'none', 'empty'].map((s) => draw({ state: s }).html).join('') + V.renderLoading() + V.renderError();
  assert.doesNotMatch(all, /[\u2013\u2014]/);
});
