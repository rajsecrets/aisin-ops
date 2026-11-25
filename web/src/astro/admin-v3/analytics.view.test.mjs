// The new Admin (v3), the Apple look: Website analytics, to MINIMALISM-GUIDE.md. Draws the sample, checks the quiet
// toolbar (periods and one More menu), one big number, short lists and plain colours, opens only the periods the stored days
// support, checks Custom, Compare, the path to applying and the three export files (counts only, formula safe),
// escapes every value, keeps the hooks analytics.client.js wires to, and has no em or en dashes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { esc } from '../../static/esc.js';
import * as C from './analytics.csv.js';
import * as V from './analytics.view.js';

V.useEscape(esc);
const TODAY = '2026-11-18';
const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`); // en and em dash, by code so this file has none
const sample = (first = '2026-10-20') => {
  const docs = V.mockDocs(TODAY, first);
  const S = V.storeOf(docs);
  const sent = V.mockSent(docs);
  return { S, sent, docs, count: (key, o = {}) => { const vm = V.build(S, { key, today: TODAY, ...o }); return V.sentOf(sent, vm.start, vm.end); } };
};

test('Analytics: as the live site stands, counting began 20 Oct 2026, so 1 year and All years are not ready', () => {
  const { S, count } = sample();
  assert.equal(S.first, '2026-10-20');
  assert.deepEqual(V.readyOf(S, TODAY), { d14: true, m3: true, y1: false, all: false, custom: true });
  const vm = V.build(S, { key: 'd14', today: TODAY, sentCount: count('d14'), mock: true });
  assert.equal(vm.pts.length, 14);
  assert.equal(vm.unit, 'Day');
  assert.equal(vm.total, vm.pts.reduce((t, p) => t + p.v, 0));
  assert.match(vm.change.strong, /^(Up|Down) \d+%$|^The same$/);
  const html = V.renderPage(vm);
  assert.match(html, /Visitors each day, Thu 5 Nov to today/);
  assert.doesNotMatch(html, /are not ready yet|ax-an-why/, 'no paragraph above the chart about the periods that are off');
  assert.match(html, /The path to applying, these 14 days/);
  for (const w of ['visited the website', 'opened the Apply page', 'sent an application', 'Most read pages', 'Where people came from', 'On a phone']) assert.ok(html.includes(w), w);
  assert.equal((html.match(/class="ax-an-rk"/g) || []).length, 8, 'two lists of four');
  const bar = V.barHtml(vm);
  // a period the counts cannot fill yet is not shown (audit 25 Nov); it opens by itself on the day vm.why names
  assert.doesNotMatch(bar, /data-period="y1"/);
  assert.doesNotMatch(bar, /data-period="all"/);
  assert.match(bar, /data-period="custom" aria-pressed="false" aria-haspopup="dialog"/);
  assert.match(vm.why.y1, /^Opens on \w{3} 19 Jan 2027, when the counts go back more than 3 months$/);
  assert.match(vm.why.all, /^Opens on \w{3} 20 Oct 2027, when the counts go back a year$/);
  assert.match(bar, /data-compare aria-checked="false"><b>Compare<\/b><i>With the 14 days before<\/i>/, 'the 14 days before are counted, so Compare is on offer');
  // a period not ready falls back to 14 days
  assert.equal(V.build(S, { key: 'all', today: TODAY }).key, 'd14');
});

test('Analytics: 3 months shows only the weeks since counting began, never zeros before it, and cannot compare', () => {
  const { S } = sample();
  const vm = V.build(S, { key: 'm3', today: TODAY });
  assert.ok(vm.clipped);
  assert.ok(vm.pts.every((p) => p.end >= '2026-10-20'));
  assert.equal(vm.unit, 'Week');
  assert.match(vm.kick, /since counting began on Tue 20 Oct 2026/);
  assert.equal(vm.canCompare, false);
  assert.match(V.barHtml(vm), /data-compare aria-checked="false" disabled aria-disabled="true"><b>Compare<\/b><i>There is no earlier period yet/);
});

test('Analytics: with counts since April 2025 every period opens, by month for the years', () => {
  const { S } = sample('2025-04-01');
  assert.deepEqual(V.readyOf(S, TODAY), { d14: true, m3: true, y1: true, all: true, custom: true });
  const y1 = V.build(S, { key: 'y1', today: TODAY, compare: true });
  assert.equal(y1.pts.length, 12);
  assert.equal(y1.pts[0].full, 'December 2025');
  assert.equal(y1.unit, 'Month');
  assert.equal(y1.canCompare, false, 'the year before reaches past April 2025, so there is nothing to compare with');
  const older = sample('2024-11-01');
  const y1c = V.build(older.S, { key: 'y1', today: TODAY, compare: true });
  assert.ok(y1c.canCompare && y1c.prev.length === 12);
  assert.match(y1c.change.strong, /^(Up|Down) \d+%$|^The same$/);
  const all = V.build(S, { key: 'all', today: TODAY });
  assert.equal(all.pts.length, 20);
  assert.equal(all.pts[0].full, 'April 2025');
  assert.match(all.change.strong, /^2026 so far: /);
  assert.equal(all.canCompare, false);
  assert.deepEqual(V.whyOff(S, TODAY), { y1: '', all: '', custom: '' });
});

test('Analytics: Custom checks both dates, order and range, and shows days, then weeks, then months', () => {
  const { S } = sample('2025-04-01');
  assert.equal(V.customError('', '2026-11-01', S.first, TODAY), 'Choose both dates.');
  assert.equal(V.customError('2026-11-10', '2026-11-01', S.first, TODAY), 'The end date is before the start date.');
  assert.equal(V.customError('2024-01-01', '2026-11-01', S.first, TODAY), 'Choose dates from Tue 1 Apr 2025 to today.');
  assert.equal(V.customError('2026-10-01', '2026-11-19', S.first, TODAY), 'Choose dates from Tue 1 Apr 2025 to today.');
  assert.equal(V.customError('2026-10-01', '2026-10-31', S.first, TODAY), null);
  const days = V.build(S, { key: 'custom', custom: { from: '2026-10-01', to: '2026-10-31' }, today: TODAY, compare: true });
  assert.equal(days.key, 'custom');
  assert.equal(days.unit, 'Day');
  assert.equal(days.pts.length, 31);
  assert.equal(days.end, '2026-10-31');
  assert.equal(days.prevWords, 'the 31 days before');
  assert.equal(days.prev.length, 31);
  const weeks = V.build(S, { key: 'custom', custom: { from: '2026-01-01', to: '2026-10-31' }, today: TODAY });
  assert.equal(weeks.unit, 'Week');
  assert.equal(weeks.pts.at(-1).end, '2026-10-31');
  const months = V.build(S, { key: 'custom', custom: { from: '2025-04-01', to: '2026-11-18' }, today: TODAY });
  assert.equal(months.unit, 'Month');
  assert.equal(months.total, V.sumOf(S, '2025-04-01', '2026-11-18').v);
  // bad dates never draw: back to 14 days
  assert.equal(V.build(S, { key: 'custom', custom: { from: '2026-11-10', to: '2026-11-01' }, today: TODAY }).key, 'd14');
});

test('Analytics: the path uses real counts, says Counting while the count runs, and Not known when it fails', () => {
  const { S, count } = sample();
  const vm = V.build(S, { key: 'd14', today: TODAY, sentCount: count('d14') });
  const s = V.sumOf(S, vm.start, vm.end);
  assert.equal(vm.path.visited, s.v);
  assert.equal(vm.path.opened, s.ap);
  assert.equal(vm.path.sent, count('d14'));
  assert.match(vm.path.toApply, /^\d+(\.\d)?%$/);
  assert.match(vm.path.toSend, /^\d+(\.\d)?%$/);
  const busy = V.build(S, { key: 'd14', today: TODAY });
  assert.equal(busy.path.sent, undefined);
  assert.match(V.renderPage(busy), /<b>Counting<\/b><span>sent an application/);
  const none = V.build(S, { key: 'd14', today: TODAY, sentCount: null });
  assert.equal(none.path.sent, null);
  assert.match(V.renderPage(none), /<b>Not known<\/b><span>sent an application/);
});

test('Analytics, minimal: the toolbar is the periods and one More menu; Compare and the files are inside it', () => {
  const { S } = sample('2024-11-01');
  const vm = V.build(S, { key: 'd14', today: TODAY, compare: true });
  const bar = V.barHtml(vm);
  assert.equal((bar.match(/data-period=/g) || []).length, 5, '14 days, 3 months, 1 year, All years, Custom');
  for (const l of ['14 days', '3 months', '1 year', 'All years', 'Custom']) assert.ok(bar.includes(`>${l}</button>`), l);
  assert.equal((bar.match(/class="p-toolbar-btn/g) || []).length, 7, 'five periods, the phone capsule that folds them, and More; nothing else in the bar');
  const menu = bar.slice(bar.indexOf('id="ax-an-menu"'));
  assert.match(menu, /role="menu" aria-label="More" hidden/);
  assert.match(menu, /role="menuitemcheckbox" data-compare aria-checked="true"/);
  assert.match(menu, /Export CSV/);
  assert.equal((menu.match(/role="menuitem" data-file=/g) || []).length, 3);
  assert.ok(!bar.slice(0, bar.indexOf('class="ax-an-more"')).includes('data-compare'), 'Compare is not a toolbar button');
  // Compare draws the dashed line and names it on the chart, with no legend
  const html = V.renderPage(vm);
  assert.match(html, /class="ax-an-pv"/);
  assert.match(html, /class="ax-an-pvl[^"]*"[^>]*>The 14 days before</);
  assert.doesNotMatch(html, /legend/i);
});

test('Analytics, minimal: one big number, one quiet line, one short note, and no paragraph', () => {
  const { S, count } = sample();
  const vm = V.build(S, { key: 'd14', today: TODAY, sentCount: count('d14') });
  const html = V.renderPage(vm);
  assert.equal((html.match(/class="ax-an-big"/g) || []).length, 1);
  assert.equal((html.match(/class="ax-an-line"/g) || []).length, 1);
  assert.ok(vm.line.length <= 90, `the line under the number is short (${vm.line.length})`);
  const note = html.match(/<p class="ax-an-note">([^<]*)<\/p>/);
  assert.ok(note && note[1].length <= 90, 'one short line on how a visitor is counted');
  assert.equal((html.match(/<p class="ax-an-(?!saved|dev|line|note)/g) || []).length, 0, 'no other paragraph');
  // a cut period says when counting began once, not twice
  const m3 = V.build(S, { key: 'm3', today: TODAY });
  assert.equal((m3.line.match(/ounting began/g) || []).length, 1);
});

test('Analytics, minimal: each list shows four rows, then Show all, and opens in place', () => {
  const { S } = sample();
  assert.equal(V.SHOWN, 4);
  const vm = V.build(S, { today: TODAY });
  assert.ok(vm.pages.length > 4 && vm.refs.length > 4);
  const html = V.renderPage(vm);
  assert.match(html, new RegExp(`data-all="pages" aria-expanded="false">Show all ${vm.pages.length}<`));
  assert.match(html, new RegExp(`data-all="refs" aria-expanded="false">Show all ${vm.refs.length}<`));
  const open = V.renderPage(V.build(S, { today: TODAY, open: { pages: true } }));
  assert.equal((open.match(/class="ax-an-rk"/g) || []).length, vm.pages.length + 4);
  assert.match(open, /data-all="pages" aria-expanded="true">Show fewer</);
  // a short list has no Show all
  const few = V.storeOf([{ id: TODAY, views: 3, arrivals: 3, byPath: { '/': 2, '/about': 1 }, byRef: { '(direct)': 3 } }]);
  assert.doesNotMatch(V.renderPage(V.build(few, { today: TODAY })), /data-all=/);
});

test('Analytics, minimal: the path is three numbers in one row with two quiet arrows, on the page itself', () => {
  const { S, count } = sample();
  const html = V.renderPage(V.build(S, { today: TODAY, sentCount: count('d14') }));
  const path = html.slice(html.indexOf('<div class="ax-an-path">'), html.indexOf('<div class="ax-an-two">'));
  assert.equal((path.match(/<div><b>/g) || []).length, 3);
  assert.equal((path.match(/<svg /g) || []).length, 2);
  assert.doesNotMatch(path, /ax-group|ax-card|<p /, 'no box inside a box, no note');
  assert.match(path, /<span class="vh">\d+(\.\d)?% went on to open the Apply page<\/span>/);
});

test('Analytics, minimal: weights 400, 500 and 700 only, one bold, grey bars, and crimson on today alone', () => {
  const css = fs.readFileSync(new URL('./analytics.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const weights = [...css.matchAll(/font-weight:\s*(\d+)|font:\s*(\d+) /g)].map((m) => m[1] || m[2]);
  assert.ok(weights.length > 5);
  for (const w of weights) assert.ok(['400', '500', '700'].includes(w), `weight ${w}`);
  assert.equal(weights.filter((w) => w === '700').length, 1, 'bold is the big number alone');
  assert.match(css, /\.ax-an-big \{[^}]*font-weight: 700/);
  assert.doesNotMatch(css, /\.ax-an-n \{[^}]*font-weight/, 'list numbers are regular');
  assert.match(css, /\.ax-an-rk u i \{[^}]*background: #515154/);
  // disabled words are #6E6E73, never black at 38 percent
  assert.match(css, /\.p-toolbar-btn:disabled \{[^}]*color: #6E6E73/);
  assert.doesNotMatch(css, /color: rgba\(0, ?0, ?0|opacity: ?\.\d/);
  // the only colours: the inks, the greys, white, and crimson once
  assert.equal((css.match(/var\(--aisin\)/g) || []).length, 1);
  assert.match(css, /\.ax-an-pt\.now \{ stroke: var\(--aisin\)/);
  const hexes = new Set((css.match(/#[0-9A-Fa-f]{3,6}\b/g) || []).map((h) => h.toUpperCase()));
  for (const h of hexes) assert.ok(['#1D1D1F', '#515154', '#6E6E73', '#8A8A8F', '#C7C7CC', '#FFF'].includes(h), `colour ${h}`);
  // crimson only when the last point is today
  const { S } = sample('2025-04-01');
  assert.match(V.chartSvg(V.build(S, { today: TODAY })), /class="ax-an-pt now"/);
  assert.match(V.chartSvg(V.build(S, { key: 'custom', custom: { from: '2026-10-01', to: '2026-10-31' }, today: TODAY })), /class="ax-an-pt"/);
});

test('Analytics: applications are counted on the server, never read', () => {
  const client = fs.readFileSync(new URL('./analytics.client.js', import.meta.url), 'utf8');
  assert.match(client, /getCountFromServer/);
  assert.match(client, /where\('submittedAt', '>=',/);
  assert.match(client, /where\('submittedAt', '<',/);
  for (const bad of ['watchApplications', 'getDocs', 'onSnapshot', 'loadApplications']) assert.ok(!client.includes(bad), bad);
  assert.match(V.renderAdminsOnly(), /Website analytics is for admins/);
  assert.doesNotMatch(V.renderAdminsOnly(), /could not load|role="alert"/);
});

test('Analytics: the three files are counts only and safe from formulas', () => {
  const { S, sent } = sample('2025-04-01');
  const vm = V.build(S, { key: 'd14', today: TODAY, compare: true });
  const view = C.rowsFor('view', S, vm);
  assert.deepEqual(view[0], ['Day', 'From', 'To', 'Visitors', 'Page views', 'Apply page opens', 'Luma clicks', 'Visitors in the 14 days before']);
  assert.equal(view.length, 15);
  const ranges = C.monthRanges(S, TODAY);
  assert.equal(ranges.length, 20);
  assert.deepEqual(ranges.at(-1), { mk: '2026-11', from: '2026-11-01', to: TODAY });
  const counts = new Map(ranges.map((r, i) => [`${r.from}|${r.to}`, i === 3 ? null : V.sentOf(sent, r.from, r.to)]));
  const months = C.rowsFor('months', S, vm, counts);
  assert.equal(months[0][7], 'Applications sent');
  assert.equal(months[1][0], 'April 2025');
  assert.equal(months[4][7], 'Not counted');
  assert.equal(months.length, 21);
  assert.equal(months.slice(1).reduce((t, r) => t + r[4], 0), V.sumOf(S, '2025-04-01', TODAY).v, 'every month adds up to every day');
  assert.ok(!C.rowsFor('months', S, vm)[0].includes('Applications sent'), 'no counts, no column');
  const pages = C.rowsFor('pages', S, vm);
  assert.deepEqual(pages[0], ['Kind', 'Name', 'Address or tag', 'Count', 'What is counted', 'From', 'To']);
  for (const k of ['Page', 'Site', 'Campaign', 'Device', 'Luma event']) assert.ok(pages.some((r) => r[0] === k), k);
  for (const rows of [view, months, pages]) assert.doesNotMatch(rows[0].join(' '), /email|ip address|uid|user/i);
  assert.match(C.fileName('view', vm), /^aisin-visitors-14-days-2026-11-05-to-2026-11-18\.csv$/);
  // a tag that looks like a formula gets an apostrophe
  const evil = V.storeOf([{ id: TODAY, views: 3, arrivals: 3, byPath: { '/': 3 }, byRef: { '(direct)': 3 }, byCampaign: { '=HYPERLINK("x")': 2, '+1': 1 }, byLuma: { '@SUM(A1)': 1, '-2': 1 } }]);
  const text = C.csvText(C.pagesRows(evil, V.build(evil, { today: TODAY })));
  assert.match(text, /"'=HYPERLINK\(""x""\)"/);
  assert.match(text, /"'\+1"/);
  assert.match(text, /"'@SUM\(A1\)"/);
  assert.match(text, /"'-2"/);
});

test('Analytics: every value is escaped', () => {
  const EVIL = '<img src=x onerror=alert(1)>';
  const S = V.storeOf([{ id: TODAY, views: 5, arrivals: 4, byPath: { [`/${EVIL}`]: 5 }, byRef: { [EVIL]: 4 }, byDevice: { phone: 4 } }]);
  const vm = V.build(S, { today: TODAY });
  const html = V.renderPage(vm) + V.barHtml(vm) + V.tipHtml(vm, vm.pts.length - 1);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img src=x/);
});

test('Analytics: the empty, loading and error states', () => {
  const S = V.storeOf([]);
  const vm = V.build(S, { today: TODAY });
  assert.equal(vm.state, 'empty');
  assert.match(V.renderPage(vm), /No visits have been counted yet/);
  assert.match(V.barHtml(vm), /data-more aria-haspopup="menu" aria-expanded="false" aria-controls="ax-an-menu" disabled/);
  assert.match(V.renderLoading(), /aria-busy="true"/);
  assert.match(V.renderError('unavailable'), /data-retry/);
  assert.match(V.renderError('permission-denied'), /for admins/);
});

test('Analytics: keeps the hooks the client wires to', () => {
  const { S } = sample();
  const vm = V.build(S, { today: TODAY });
  const html = V.renderPage(vm) + V.barHtml(vm);
  for (const h of ['data-period="d14"', 'data-period="custom"', 'id="ax-an-cpop"', 'id="ax-an-from"', 'id="ax-an-to"', 'data-custom-apply', 'data-compare', 'data-more', 'id="ax-an-menu"', 'data-all="pages"', 'data-all="refs"', 'data-file="view"', 'data-file="months"', 'data-file="pages"', 'class="ax-an-tip"', 'class="ax-an-gd"', 'tabindex="0"', 'id="ax-an-read"', 'id="ax-an-saved"']) assert.ok(html.includes(h), h);
  const client = fs.readFileSync(new URL('./analytics.client.js', import.meta.url), 'utf8');
  for (const h of ['#ax-an-bar', 'data-custom-apply', '[data-compare]', '[data-more]', '[data-all]', '[data-file]', 'ArrowLeft', 'pointerdown', 'loadAnalytics', 'getCountFromServer']) assert.ok(client.includes(h), h);
});

test('No em or en dashes in anything drawn or written', () => {
  const { S } = sample('2025-04-01');
  let all = V.renderAdminsOnly();
  for (const key of ['d14', 'm3', 'y1', 'all']) {
    const vm = V.build(S, { key, today: TODAY, compare: true, sentCount: 12, mock: true });
    all += V.renderPage(vm) + V.barHtml(vm) + C.csvText(C.rowsFor('view', S, vm)) + C.csvText(C.rowsFor('months', S, vm, new Map())) + C.csvText(C.rowsFor('pages', S, vm));
  }
  all += V.renderPage(V.build(sample().S, { today: TODAY })) + V.renderLoading() + V.renderError('x');
  assert.doesNotMatch(all, DASHES);
  for (const f of ['analytics.view.js', 'analytics.csv.js', 'analytics.client.js', 'analytics.css', 'analytics.astro', 'analytics.view.test.mjs', '../pages/admin-v3/analytics.astro']) {
    assert.doesNotMatch(fs.readFileSync(new URL(`./${f}`, import.meta.url), 'utf8'), DASHES, f);
  }
});

test('Spacing: a <p> with its own margin is scoped under .ax-body, so the frame reset (.ax-body p { margin: 0 }) cannot undo it', async () => {
  const { readFileSync: read } = await import('node:fs');
  const css = (n) => read(new URL(`./${n}.css`, import.meta.url), 'utf8');
  const want = {
    analytics: ['ax-an-line', 'ax-an-dev', 'ax-an-note', 'ax-an-saved'],
    orgs: ['ax-og-say', 'ax-og-foot'],
    team: ['tm-note', 'tm-err'],
    applications: ['ap-sub', 'ap-score-h'],
    settings: ['ax-st-err'],
  };
  for (const [file, classes] of Object.entries(want)) {
    const s = css(file);
    for (const c of classes) {
      assert.match(s, new RegExp(`\.ax-body \.${c} \{[^}]*margin`), `${file}.css .${c}`);
      assert.doesNotMatch(s, new RegExp(`(^|\n)\.${c} \{[^}]*margin`), `${file}.css .${c} unscoped`);
    }
  }
});
