// The new Admin (v3), the Apple look: Applications (applications.view.js), the shared compact table and side peek
// (parts/, the A look), the search field (split.view.js) and the Applications switch (applications.switch.view.js over cohorts.view.js). Draws the sample,
// escapes every value, keeps the hooks the clients wire to, and has no em or en dashes.
//   node --test src/astro/admin-v3/applications.view.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { esc } from '../../static/esc.js';
import { applicationsState } from '../../../../shared/logic/applications.js';
import { atLocalTime } from '../../../../shared/time.js';
import { hydrateMock, MOCK_TEAM, avg4 } from '../admin-v2/applications.view.js';
import * as V from './applications.view.js';
import * as SX from './split.view.js';
import * as W from './applications.switch.view.js';
import { mockSwitchApi } from './applications.switch.client.js';

V.useEscape(esc);
W.useEscape(esc);
const D = JSON.parse(readFileSync(new URL('../admin/admin.mock.json', import.meta.url), 'utf8'));
const team = MOCK_TEAM(D);
const admin = team[0];
const reviewer = { ...team[2], role: 'reviewer', canShortlist: false };
const now = new Date(`${D.now}:00+05:30`);
const zone = 'Asia/Kolkata';
const S = { q: '', cohort: 'cohort-2', track: '', status: '', sort: 'new' };
const apps = () => hydrateMock(D);
const page = (over = {}) => V.renderPage({ apps: apps(), tab: 'needs', S, me: admin, now, zone, sel: null, ...over });

// ---------- Applications ----------

const pane = (a, o = {}) => V.paneHtml(a, { me: admin, zone, status: true, ...o });

test('Applications: the compact table with every row, and the application in the side peek', () => {
  const html = page();
  // every row is drawn (owner: show everyone, no "show more"); the table is the shared compact one
  const needs = V.countsOf(apps(), S, admin).needs;
  assert.equal((html.match(/<tr class="pt-row[ "]/g) || []).length, needs);
  assert.doesNotMatch(html, /data-more|Show \d+ more/);
  assert.match(html, /<table class="pt-table pt-d-compact pt-frozen" aria-label="Applications">/);
  assert.deepEqual([...html.matchAll(/data-sort="([a-z]+)"/g)].map((x) => x[1]), ['name', 'track', 'role', 'city', 'applied', 'reviews', 'score']);
  assert.match(page({ tab: 'all' }), /data-sort="status"/, 'Status only on All, where the tab does not say it');
  assert.match(html, /<p class="apx-line"><\/p>/, 'To review: the tab says the count, the line does not repeat it (U09)');
  // the open application's row is marked
  const last = V.rowsOf(apps(), 'needs', S, admin).at(-1);
  assert.match(page({ active: last.id }), new RegExp(`class="pt-row pt-on" data-row="${last.id}"`));
  assert.equal((page({ active: last.id }).match(/aria-selected="true"/g) || []).length, 1);
  // the peek: the pane of one application
  const first = V.rowsOf(apps(), 'needs', S, admin)[0];
  const p = pane(first);
  assert.match(p, new RegExp(`<h1 id="ap-name" tabindex="-1">${first.name}</h1>`));
  assert.match(p, /Your score/);
  assert.equal((p.match(/data-score="\d"/g) || []).length, 20); // four marks, 1 to 5 each
  assert.match(p, /<b id="ap-avg">Not yet<\/b>/);
  for (const h of ['About', 'Answers']) assert.match(p, new RegExp(`<h2 class="ax-gh">${h}</h2>`));
  for (const k of ['Role', 'Location', 'Profile', 'Done in AI safety', 'Proud of', 'Why now']) assert.match(p, new RegExp(`<span>${k}</span>`));
  // names are plain text in the table (no click to copy outside Email)
  assert.doesNotMatch(html, /data-copy|pt-nm\b/);
});

test('Applications: no guessed gender, and "Needs you" wording never "Need you"', () => {
  const html = page() + page({ tab: 'all' });
  assert.doesNotMatch(html, /\b(Her|His|She|He) /);
  assert.doesNotMatch(html, /Need you/);
});

test('Applications: the open application stays marked; the tabs list the right ones', () => {
  const list = V.rowsOf(apps(), 'shortlisted', S, admin);
  assert.ok(list.length > 0 && list.every((a) => a.status === 'shortlisted'));
  const html = page({ tab: 'shortlisted', active: list[2].id });
  assert.match(html, new RegExp(`class="pt-row pt-on" data-row="${list[2].id}"`));
  const c = V.countsOf(apps(), S, admin);
  assert.ok(c.all >= c.needs && c.all >= c.shortlisted);
});

test('Tabs: one set for Applications and Decisions, with counts, links carried, Decisions without a number', () => {
  const hrefs = V.tabHrefs('?mock=1&as=operator&cohort=c3&state=empty');
  assert.equal(hrefs.needs, '/admin-v3/applications?mock=1&as=operator&cohort=c3&seg=needs');
  assert.equal(hrefs.decisions, '/admin-v3/decisions?mock=1&as=operator&cohort=c3');
  assert.equal(hrefs.waitlist, '/admin-v3/applications?mock=1&as=operator&cohort=c3&seg=waitlist');
  for (const k of Object.keys(hrefs)) assert.match(hrefs[k], /^\/admin-v3\//, k);
  const html = V.tabsHtml({ cur: 'shortlisted', counts: { needs: 12, shortlisted: 31, waitlist: 7, all: 96 }, hrefs });
  const labels = [...html.matchAll(/data-tab="([a-z]+)"/g)].map((x) => x[1]);
  assert.deepEqual(labels, ['needs', 'shortlisted', 'decisions', 'waitlist', 'all']);
  // the tabs that are lists are the ones the client switches in place and counts; Decisions is its own page
  assert.deepEqual([...V.LIST_TABS], labels.filter((k) => k !== 'decisions'));
  assert.deepEqual(Object.keys(V.countsOf(apps(), S, admin)), [...V.LIST_TABS]);
  assert.match(readFileSync(new URL('./applications.client.js', import.meta.url), 'utf8'), /export const TAB_KEYS = \[\.\.\.V\.LIST_TABS\];/);
  assert.match(html, /To review<span class="ap-n">12<\/span>/);
  assert.match(html, /Waitlist<span class="ap-n">7<\/span>/);
  assert.match(html, /data-tab="decisions">Decisions<\/a>/);
  assert.match(html, /data-tab="shortlisted" aria-current="page"/);
});

test('Decisions in the toolbar: Waitlist, Decline and the one main Shortlist, as the status machine allows', () => {
  const a = apps().find((x) => x.status === 'received');
  // the toolbar: the one main Shortlist and the "more" button; Waitlist and Decline are in its menu
  const html = V.actsHtml(a, admin);
  assert.equal((html.match(/p-button-primary/g) || []).length, 1);
  assert.equal((html.match(/data-move="/g) || []).length, 1);
  assert.match(html, new RegExp(`data-move="shortlisted" data-id="${a.id}">Shortlist<`)); // the button is bound to the application open when it was drawn
  assert.match(html, /data-act="more" aria-haspopup="menu" aria-expanded="false" aria-label="More"/);
  assert.doesNotMatch(html, /disabled/);
  const menu = V.moreHtml({ a, me: admin, n: 12, canExport: true });
  assert.match(menu, /role="menuitem" data-menu="waitlist" aria-haspopup="dialog">Waitlist…</);
  assert.match(menu, /role="menuitem" data-menu="rejected" aria-haspopup="dialog">Decline…</);
  assert.match(menu, /<hr><button type="button" role="menuitem" data-menu="export">Export 12 applications</);
  assert.doesNotMatch(menu, /disabled/);
  // Export is for admins only, says one in the singular, and is grey with nothing to export
  assert.doesNotMatch(V.moreHtml({ a, me: reviewer, n: 12 }), /export/i);
  assert.match(V.moreHtml({ a, me: admin, n: 1, canExport: true }), />Export 1 application</);
  assert.match(V.moreHtml({ a, me: admin, n: 0, canExport: true }), /data-menu="export" disabled aria-disabled="true"/);
  const greyed = (h) => (h.match(/ disabled aria-disabled="true"/g) || []).length;
  // a reviewer who cannot shortlist sees all three greyed
  assert.equal(greyed(V.actsHtml(a, reviewer)) + greyed(V.moreHtml({ a, me: reviewer })), 3);
  // a closed cohort: nothing moves
  assert.equal(greyed(V.actsHtml(a, admin, true)) + greyed(V.moreHtml({ a, me: admin, closed: true })), 3);
  // no application open: nothing to move
  assert.equal(greyed(V.actsHtml(null, admin)) + greyed(V.moreHtml({ a: null, me: admin })), 3);
  // an application already shortlisted cannot be shortlisted again
  const s = apps().find((x) => x.status === 'shortlisted');
  assert.match(V.actsHtml(s, admin), /data-move="shortlisted" data-id="[^"]*" disabled/);
});

test('Your score: the four marks of admin v2, each saved as itself, never made up', () => {
  // one press changes one mark and keeps the others, as admin v2 saves it
  assert.deepEqual(V.scoresWith({ motivation: 3, fit: 4 }, 'clarity', 5), { motivation: 3, fit: 4, clarity: 5 });
  assert.deepEqual(V.scoresWith(undefined, 'fit', 2), { fit: 2 });
  assert.equal(V.scoresWith({ motivation: 3 }, 'fit', 2).background, undefined);
  const a = { R: { [admin.uid]: { scores: { motivation: 3, background: 4, fit: 4, clarity: 5 } } } };
  assert.equal(V.yourScore(a, admin), avg4(a.R[admin.uid].scores));
  assert.equal(V.yourScore({ R: {} }, admin), null);
  // the pane: four rows, each mark marked where it was given, and the average shown
  const list = apps();
  const x = V.rowsOf(list, 'needs', S, admin)[0];
  x.R[admin.uid] = { scores: { motivation: 2, fit: 5 } };
  const html = pane(x);
  assert.equal((html.match(/class="ap-mark"/g) || []).length, 4);
  assert.match(html, /class="ap-sc on" aria-checked="true" data-k="motivation" data-score="2"/);
  assert.match(html, /class="ap-sc on" aria-checked="true" data-k="fit" data-score="5"/);
  assert.equal((html.match(/aria-checked="true"/g) || []).length, 2);
  assert.match(html, /<b id="ap-avg">3\.5<\/b>/);
});

test('Applications: every value is escaped, and links stay inside the app', () => {
  const list = apps();
  const a = V.rowsOf(list, 'needs', S, admin)[0];
  a.name = '<img src=x onerror=alert(1)>';
  a.role = '<script>x</script>';
  a.answers.wn = '"><b>y</b>';
  a.formAnswers = { '<i>q</i>': '<u>v</u>' };
  const html = V.renderPage({ apps: list, tab: 'needs', S, me: admin, now, zone }) + pane(a);
  assert.doesNotMatch(html, /<img src=x|<script>|<b>y<\/b>|<i>q<\/i>|<u>v<\/u>/);
  assert.match(html, /&lt;img src=x/);
  assert.equal(V.safeHref('javascript:alert(1)'), '#');
  assert.equal(V.safeHref('//evil.example'), '#');
  assert.equal(V.safeHref('/admin-v3/decisions'), '/admin-v3/decisions');
  assert.match(V.tabsHtml({ cur: 'needs', hrefs: { needs: 'javascript:alert(1)' } }), /href="#" data-tab="needs"/);
  assert.match(V.alertHtml(a, 'rejected'), /Decline &lt;img/);
});

test('Applications: the day in the list, in the home zone', () => {
  const n = new Date('2026-11-26T12:00:00+05:30');
  assert.equal(V.whenShort(new Date('2026-11-26T09:05:00+05:30'), n, zone), '9:05 am');
  assert.equal(V.whenShort(new Date('2026-11-24T09:00:00+05:30'), n, zone), 'Tue');
  assert.equal(V.whenShort(new Date('2026-11-12T09:00:00+05:30'), n, zone), '12 Nov');
  assert.equal(V.dayLong(new Date('2026-11-26T09:00:00+05:30'), zone), 'Thursday 26 November');
});

test('Alerts and the toast: Waitlist and Decline ask first, in plain words', () => {
  const a = apps()[0];
  assert.match(V.alertHtml(a, 'waitlist'), /data-alert="ok" data-to="waitlist">Waitlist</);
  assert.match(V.alertHtml(a, 'rejected'), /No email is sent with a move/);
  assert.equal(V.alertHtml(a, 'shortlisted'), '');
  assert.match(V.toastHtml('Done.', true), /data-undo>Undo</);
  assert.doesNotMatch(V.toastHtml('Done.'), /Undo/);
});

// ---------- the shared list and reading pane ----------

test('Split: one row style, the selection marked, arrow keys stay in the list', () => {
  const row = SX.rowHtml({ id: 'a"1', title: '<b>T</b>', when: 'Thu', lines: ['one', 'two'], selected: true });
  assert.match(row, /data-id="a&quot;1" aria-current="true"/);
  assert.match(row, /<p class="k" title="one">one<\/p><p title="two">two<\/p>/);
  assert.doesNotMatch(row, /<b>T<\/b>/);
  assert.match(SX.listHtml([], { empty: 'None <here>' }), /None &lt;here&gt;/);
  assert.equal(SX.moveSelection(['a', 'b', 'c'], 'b', 1), 'c');
  assert.equal(SX.moveSelection(['a', 'b', 'c'], 'c', 1), 'c');
  assert.equal(SX.moveSelection(['a', 'b', 'c'], 'a', -1), 'a');
  assert.equal(SX.moveSelection(['a', 'b'], 'x', 1), 'a');
  assert.equal(SX.moveSelection([], 'x', 1), null);
});

// ---------- the Applications switch ----------

const NOW = Date.parse('2026-11-18T12:00:00+05:30');
const at = (d, t) => atLocalTime(d, t, zone);
const base = { id: 'c3', name: 'Cohort 3', tracks: [{ id: 't', active: true }], settingsVersion: 2 };
const model = (cohort, over = {}) => W.switchModel({ cohort, zone, now: NOW, canAct: true, count: 64, apps: { applicationsState }, ...over });

test('Switch: Planning with a close date opens now; a later open date schedules', () => {
  const m = model({ ...base, status: 'Planning' }, { draft: { openDate: '', closeDate: '2026-12-07', startDate: '', moveDate: '', reopenDate: '' } });
  assert.equal(m.state, 'notset');
  assert.equal(m.act, 'open');
  assert.equal(m.canPress, true);
  const html = W.switchHtml(m);
  assert.match(html, /Applications for Cohort 3/);
  assert.match(html, /role="switch" aria-checked="false"[^>]*data-sw="open"/);
  assert.match(html, /All times are IST\. 64 people have applied so far\./);
  const s = model({ ...base, status: 'Planning' }, { draft: { openDate: '2026-11-23', closeDate: '2026-12-07', startDate: '', moveDate: '', reopenDate: '' } });
  assert.equal(s.act, 'schedule');
});

test('Switch: the checks say early what the server would refuse', () => {
  const m = model({ ...base, status: 'Planning' }, { draft: { openDate: '', closeDate: '2026-11-10', startDate: '', moveDate: '', reopenDate: '' } });
  assert.equal(m.problem, 'The close date has already passed.');
  assert.equal(m.canPress, false);
  assert.match(W.switchHtml(m), /data-sw="open" disabled/);
  const other = { id: 'c2', name: 'Cohort 2', status: 'Applications open', openAt: NOW - 864e5, closeAt: NOW + 5 * 864e5 };
  const o = model({ ...base, status: 'Planning' }, { draft: { openDate: '', closeDate: '2026-12-07', startDate: '', moveDate: '', reopenDate: '' }, others: [other] });
  assert.match(o.problem, /Cohort 2 is taking applications until .*\. Close it first\./);
  const noZone = W.switchModel({ cohort: { ...base, status: 'Planning' }, zone: null, now: NOW, canAct: true, apps: { applicationsState } });
  assert.equal(noZone.problem, 'Set the home zone in Settings first.');
});

test('Switch: the words match the page; the course start is a field beside the dates (first-run test)', () => {
  const empty = { openDate: '', closeDate: '', startDate: '', moveDate: '', reopenDate: '' };
  const none = model({ ...base, status: 'Planning' }, { draft: empty });
  assert.equal(none.problem, 'Pick the date applications close.', 'Closes says Not set, so the line asks for one');
  const html = W.switchHtml(none);
  assert.match(html, /<b id="axs-start">Course starts<\/b>/);
  assert.match(html, /data-f="startDate"/);
  // the course start before the close: the field to fix it is on the page
  const early = model({ ...base, status: 'Planning' }, { draft: { ...empty, closeDate: '2026-12-07', startDate: '2026-12-01' } });
  assert.equal(early.problem, 'The course must start after applications close.');
  assert.match(W.switchHtml(early), /data-f="startDate"[^>]*value="2026-12-01"|value="2026-12-01"[^>]*data-f="startDate"/);
  const fine = model({ ...base, status: 'Planning' }, { draft: { ...empty, closeDate: '2026-12-07', startDate: '2026-12-14' } });
  assert.equal(fine.canPress, true);
  // open with no close date: a whole sentence, never "close its close date"
  const open = model({ ...base, status: 'Applications open', openAt: NOW - 864e5, closeAt: null });
  assert.doesNotMatch(W.stateWords(open), /its close date/);
});

test('Applications, nothing yet: one true sentence and the next step, never an empty table (first-run test)', () => {
  const c = W.emptyIntroHtml({ cohortName: 'Cohort 4', formsHref: '/forms/?mock=1', canAct: true });
  assert.match(c, /No applications yet for Cohort 4/);
  assert.match(c, /turn on Take applications/);
  assert.match(c, /href="\/forms\/\?mock=1">Forms</);
  const n = W.emptyIntroHtml({ cohortName: '', newCohortHref: '/admin-v3/settings#cohort-new' });
  assert.match(n, /No cohort yet/);
  assert.match(n, /href="\/admin-v3\/settings#cohort-new">Create your first cohort/);
  assert.match(W.emptyIntroHtml({ cohortName: '<i>x</i>' }), /&lt;i&gt;/);
  const client = readFileSync(new URL('./applications.client.js', import.meta.url), 'utf8');
  assert.match(client, /noneYet \? `\$\{intro\}/, 'the empty page replaces the table');
});

test('Switch: open, closing soon, scheduled and closed; Close and Cancel always work', () => {
  const open = model({ ...base, status: 'Applications open', openAt: NOW - 864e5, closeAt: at('2026-12-07', '23:59') });
  assert.equal(open.state, 'open');
  assert.equal(open.act, 'close');
  assert.equal(open.canPress, true);
  assert.match(W.switchHtml(open), /aria-checked="true"/);
  assert.match(W.stateWords(open), /^Open\. Applications close Mon 7 Dec, 11:59 pm IST\.$/);
  const closing = model({ ...base, status: 'Applications open', openAt: NOW - 864e5, closeAt: NOW + 2 * 864e5 });
  assert.match(W.stateWords(closing), /^Closing soon, 2 days left\./);
  const sch = model({ ...base, status: 'Applications open', openAt: at('2026-11-23', '09:00'), closeAt: at('2026-12-07', '23:59') });
  assert.equal(sch.act, 'cancel');
  assert.equal(W.stateWords(sch), 'Opens in 5 days.');
  const closed = model({ ...base, status: 'Applications open', openAt: NOW - 9 * 864e5, closeAt: NOW - 864e5 });
  assert.equal(closed.act, 'reopen');
  assert.match(W.switchHtml(closed), /aria-label="Reopen until, date"/);
  const moved = model({ ...base, status: 'Reviewing', openAt: NOW - 9 * 864e5, closeAt: NOW - 864e5 });
  assert.equal(moved.act, null);
  assert.match(W.stateWords(moved), /moved on/);
});

test('Switch: only the owner and admins can press it', () => {
  const m = model({ ...base, status: 'Planning' }, { canAct: false, draft: { openDate: '', closeDate: '2026-12-07', startDate: '', moveDate: '', reopenDate: '' } });
  const html = W.switchHtml(m);
  assert.match(html, /role="switch"[^>]* disabled/);
  assert.match(html, /Only the owner and admins can open or close applications\./);
  assert.equal((html.match(/class="axs-day"/g) || []).length, 3); // Opens, Closes, Course starts in words, no empty field
  assert.doesNotMatch(html, /type="date"/);
});

test('Switch: every value is escaped; the alert lists the three dates', () => {
  const html = W.switchHtml(model({ ...base, name: '<b>x</b>', status: 'Planning' }));
  assert.doesNotMatch(html, /<b>x<\/b>/);
  const a = W.switchAlertHtml({ title: 'Open <i>?</i>', bold: 'b', text: 't', button: 'Open applications', cancel: 'Cancel', rows: [['Opens', 'Now'], ['Closes', 'Mon 7 Dec 2026, 11:59 pm IST'], ['Course starts', 'Not set']] });
  assert.doesNotMatch(a, /<i>\?<\/i>/);
  assert.equal((a.match(/class="ap-kv"/g) || []).length, 3);
  assert.match(a, /data-alert="ok">Open applications</);
});

test('Switch: the review state stand in writes what the server writes, and Cancel puts it back', async () => {
  const api = mockSwitchApi({ ...base, status: 'Planning' }, zone, () => NOW);
  const r1 = await api.applications({ op: 'applications', id: 'c3', action: 'open', openDate: '2026-11-18', closeDate: '2026-12-07', version: 2 });
  assert.equal(r1.state, 'open');
  assert.equal(r1.openAt, NOW);
  const r2 = await api.applications({ op: 'applications', id: 'c3', action: 'cancel', version: r1.version });
  assert.equal(r2.state, 'notset');
});

// ---------- the client hooks and the source ----------

test('Hooks: admin v2 Applications hands its data sources to the new Admin, and keeps its own boot', async () => {
  const v2 = await import('../admin-v2/applications.client.js');
  for (const k of ['boot', 'mockApi', 'liveApi']) assert.equal(typeof v2[k], 'function', k);
});

test('No em or en dashes in anything drawn or written', () => {
  const m = model({ ...base, status: 'Planning' });
  const all = page() + page({ tab: 'all' }) + V.renderLoading() + V.renderGate('x') + W.switchHtml(m) + V.alertHtml(apps()[0], 'waitlist');
  const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`); // en and em, written as codes
  assert.doesNotMatch(all, DASH);
  for (const f of ['applications.view.js', 'applications.client.js', 'applications.switch.view.js', 'applications.switch.client.js', 'applications.ui.js', 'applications.css', 'applications.astro', 'split.view.js', 'split.css', 'cohorts.view.js', 'applications.view.test.mjs', '../pages/admin-v3/applications.astro']) {
    assert.doesNotMatch(readFileSync(new URL(f, import.meta.url), 'utf8'), DASH, f);
  }
});

test('Applications: Your score sits under the name, before About, as the mockup draws it', () => {
  const html = pane(V.rowsOf(apps(), 'needs', S, admin)[0]);
  const iScore = html.indexOf('class="ap-score"');
  assert.ok(html.indexOf('class="ap-sub"') < iScore && iScore < html.indexOf('<h2 class="ax-gh">About</h2>'));
});

test('Switch: the time beside a saved date is the saved time, never a guessed 9:00 am or 11:59 pm', () => {
  // opened at 12:00 pm, closing at midnight: the rows say so, the same as the line under them and the alert
  const open = model({ ...base, status: 'Applications open', openAt: NOW - 864e5, closeAt: at('2026-12-04', '00:00') });
  const html = W.switchHtml(open);
  assert.match(html, /axs-time">12:00 pm<\/span>/);
  assert.match(html, /axs-time">12:00 am<\/span>/);
  assert.doesNotMatch(html, /9:00 am|11:59 pm/);
  // a new Closes date being chosen is saved at 11:59 pm
  const moving = model({ ...base, status: 'Applications open', openAt: NOW - 864e5, closeAt: at('2026-12-04', '00:00') }, { draft: { ...open.saved, moveDate: '2026-12-10' } });
  assert.match(W.switchHtml(moving), /axs-time">11:59 pm<\/span>/);
  // Planning, nothing saved: the times the form will save
  const plan = model({ ...base, status: 'Planning' }, { draft: { openDate: '2026-11-23', closeDate: '2026-12-07', startDate: '', moveDate: '', reopenDate: '' } });
  const p = W.switchHtml(plan);
  assert.match(p, /axs-time">9:00 am<\/span>/);
  assert.match(p, /axs-time">11:59 pm<\/span>/);
});

test('Applications: a reviewer\'s recommendation is saved under the name the save and the rules read', () => {
  const client = readFileSync(new URL('./applications.client.js', import.meta.url), 'utf8');
  // the save reads "recommendation" (firebase-admin-db.js saveReview), never "rec": a patch with rec is silently dropped
  const db = readFileSync(new URL('../../../public/firebase/firebase-admin-db.js', import.meta.url), 'utf8');
  assert.match(db, /'recommendation' in patch/);
  assert.doesNotMatch(db, /'rec' in patch/);
  assert.match(client, /const toSave = \(\{ rec, \.\.\.rest \}\) => \(rec === undefined \? rest : \{ \.\.\.rest, recommendation: rec \}\);/);
  assert.match(client, /await api\.save\(a, toSave\(patch\)\);/);
  // the score save sends scores only, and is unchanged
  assert.match(client, /await api\.save\(a, patch\);/);
});

// ---------- the fixes of the walk and the security review (applications and decisions) ----------

const client = () => readFileSync(new URL('./applications.client.js', import.meta.url), 'utf8');
const ui = () => readFileSync(new URL('./applications.ui.js', import.meta.url), 'utf8');

test('Shortlist: bound to the open application, and one tap at a time for 400 ms', () => {
  const list = apps();
  const [a, b] = V.rowsOf(list, 'needs', S, admin);
  assert.match(V.actsHtml(a, admin), new RegExp(`data-id="${a.id}"`));
  assert.match(V.actsHtml(b, admin), new RegExp(`data-id="${b.id}"`));
  // the guard: the first tap goes, the second inside 400 ms or before the first ends does not
  let t = 1000;
  const g = V.tapGuard(() => t, 400);
  assert.equal(g.start(), true);
  t += 50;
  assert.equal(g.start(), false);
  g.end();
  t += 100; // the first finished, but 400 ms are not over
  assert.equal(g.start(), false);
  t += 400;
  assert.equal(g.start(), true);
  t += 1000; // 400 ms over but the move still runs
  assert.equal(g.start(), false);
  g.end();
  assert.equal(g.start(), true);
  // the client uses it, and reads the application from the button, not from whatever is open now
  assert.match(client(), /if \(!guard\.start\(\)\) return;/);
  assert.match(client(), /api\.apps\.find\(\(x\) => x\.id === b\.dataset\.id\)/);
  assert.match(client(), /a\.id === ui\.sel\) askMove/);
});

test('Undo is shown only when the way back exists', () => {
  const a = apps().find((x) => x.status === 'received');
  assert.equal(V.undoable('received', 'shortlisted', admin), true);
  // Waitlist has no way back for an admin (the status machine has no step out of the waitlist to review): no Undo
  assert.equal(V.undoable('received', 'waitlist', admin), false);
  assert.equal(V.undoable('review', 'waitlist', admin), false);
  assert.equal(V.undoable('received', 'rejected', admin), true);
  assert.match(client(), /const back = V\.undoable\(from, to, me\);/);
  assert.match(client(), /V\.toastHtml\(`\$\{a\.name\} \$\{V\.DONE_WORD\[to\] \|\| 'moved'\}\.`, back\)/);
  assert.ok(a);
});

test('A half written note: kept across a redraw, saved after a short pause and on leaving the field', () => {
  const c = client();
  assert.match(c, /ui\.draft = \{ id, text: e\.target\.value\.slice\(0, 4000\) \};/);
  assert.match(c, /nT = setTimeout\(flushNotes, 800\);/);
  assert.match(c, /if \(nt && ui\.draft && ui\.draft\.id === ui\.sel\) nt\.value = ui\.draft\.text;/);
  assert.match(c, /const select = \(id, focus = true\) => \{\s+flushNotes\(\);/);
  // the note belongs to the application whose pane holds the field, not to whichever is open later
  assert.match(c, /e\.target\.closest\('\.ap-read'\)\?\.dataset\.id/);
});

test('Export: the record first, then the file; no file when the record fails', () => {
  const c = client();
  const i = c.indexOf('api.logExport(n).then(');
  assert.ok(i > 0);
  const after = c.slice(i, i + 700);
  assert.ok(after.indexOf('K.downloadCsv') > 0 && after.indexOf('K.downloadCsv') < after.indexOf('() => showToast'), 'the file is made inside the success branch');
  assert.match(after, /no file was made/);
  assert.doesNotMatch(c, /logExport\(l\.length\)\.catch/);
});

test('Cohort change: the power check runs again, the header follows the sidebar', () => {
  const c = client();
  assert.match(c, /gated = !mayHere\(\);/);
  assert.match(c, /const mayHere = \(\) => K\.allowed\(window\.aisinShell \|\| shell, V\.REVIEW_POWERS\);/);
  assert.match(c, /if \(gated\) return;/);
  assert.match(V.NO_POWER_HERE, /power in this cohort/);
  assert.match(c, /const cohortName = \(\) => \(sc\?\.name \? sc\.name :/);
  // a move or an Undo for a cohort the person lost power in is refused
  assert.match(c, /if \(!steps \|\| !mayHere\(\)\) return false;/);
});

test('Recommendation: Yes, Maybe, No sits right under the four marks, in Your score, not in the fold', () => {
  const list = apps();
  const x = V.rowsOf(list, 'needs', S, admin)[0];
  const html = pane(x, { open: { notes: false } });
  const group = html.match(/<div class="ap-score"[\s\S]*?<h2 class="ax-gh">About/)[0];
  assert.equal((group.match(/data-rec="/g) || []).length, 3);
  assert.ok(group.indexOf('data-k="clarity"') < group.indexOf('data-rec="yes"'));
  assert.equal((html.match(/data-rec="/g) || []).length, 3, 'the three buttons are drawn once');
  // opening the fold does not draw them again
  const open = pane(x, { open: { notes: true } });
  assert.equal((open.match(/data-rec="/g) || []).length, 3);
  assert.doesNotMatch(V.notesHtml(x, { me: admin }), /data-rec/);
  // a reviewer's fold does not repeat the choice in its end
  const rv = apps().find((z) => z.id === x.id);
  rv.R[reviewer.uid] = { scores: {}, rec: 'yes', notes: '' };
  assert.doesNotMatch(V.paneHtml(rv, { me: reviewer, zone, status: true }), /ap-fold-end">Yes/);
});

test('The toast never covers a field: it has three places and checks them', () => {
  assert.equal(V.toastHtml('x').includes('ap-toast'), false);
  const u = ui();
  assert.match(u, /export const TOAST_SPOTS = Object\.freeze\(\['', 'ap-toast-list', 'ap-toast-top'\]\);/);
  assert.match(u, /placeToast\(t\);/);
});

test('The toast: two boxes that touch are told apart, with room around the field', async () => {
  const { rectsTouch } = await import('./applications.ui.js');
  const toast = { left: 400, top: 800, right: 700, bottom: 840 };
  assert.equal(rectsTouch(toast, { left: 500, top: 780, right: 900, bottom: 860 }), true); // the note box under it
  assert.equal(rectsTouch(toast, { left: 500, top: 700, right: 900, bottom: 795 }), true); // 8 px of room
  assert.equal(rectsTouch(toast, { left: 500, top: 600, right: 900, bottom: 700 }), false);
  assert.equal(rectsTouch(toast, { left: 900, top: 800, right: 1200, bottom: 840 }), false);
});

test('Applications on a phone: rows not a table, the number left to read and Start reading; the verdict marks', () => {
  const html = page({ phone: true, me: reviewer });
  assert.doesNotMatch(html, /<table/, 'no table on a phone');
  const q = V.queueOf(apps(), S, reviewer);
  assert.match(html, new RegExp(`<b class="apx-big">${q.todo.length}</b><p><b>left for you to read</b><span>You have read ${q.done} of ${q.all}</span>`));
  const shown = (html.match(/class="apx-r" data-read=/g) || []).length;
  if (V.rowsOf(apps(), 'needs', S, reviewer, V.NO_FILTER).length > 7) {
    assert.equal(shown, 7, 'seven rows, then Show all');
    assert.match(html, /data-show-all>Show all \d+</);
    assert.ok((page({ phone: true, me: reviewer, allRows: true }).match(/class="apx-r" data-read=/g) || []).length > 7, 'Show all shows every row');
  }
  assert.ok(html.indexOf('data-read-start') > html.indexOf('class="apx-ls"'), 'Start reading sits low, after the rows');
  assert.match(html, /<button type="button" class="apx-r" data-read="[^"]+" data-ctx="row">/);
  assert.match(page(), /<table/, 'the desktop keeps its table');
  // a verdict is saved as the existing marks and recommendation: every mark the same, yes or no
  assert.deepEqual(Object.values(V.verdictScores(3)), [5, 5, 5, 5]);
  assert.equal(avg4(V.verdictScores(0)), 1);
  assert.deepEqual(V.VERDICTS.map((v) => v.rec), ['no', 'no', 'yes', 'yes']);
  assert.doesNotMatch(html, new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`));
});

test('Switch: cohort=c3 in a sample address is the sample Cohort 3, so the title and the URL agree (first-run test)', async () => {
  const { readReview } = await import('../admin-v2/shell.js');
  assert.equal(readReview('?mock=1&cohort=c3', 'localhost').cohort, 'mock-cohort-3');
  assert.equal(readReview('?cohort=c3', 'localhost').cohort, 'c3', 'a real id is left alone');
});

// ---------- reading on a phone: "Your ladder" (PHONE-PLAN.md section 13, applications.ladder.*) ----------

const LD = await import('./applications.ladder.js');
const { makeLadderCore, ladderStore } = await import('./applications.ladder.core.js');
const { makeQueue } = await import('../ui/queue.js');
LD.useEscape(esc);
const memStore = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m };
};
/** A ladder over the sample's Cohort 2 people, nobody read yet, with a save that records every call. */
const ladderRig = ({ net = true } = {}) => {
  const list = apps().filter((a) => a.cohort === 'cohort-2').slice(0, 12);
  for (const a of list) a.R = {};
  const saves = [];
  const reads = [];
  const st = memStore();
  let t = 1_000_000;
  const timers = [];
  const rig = { list, saves, reads, st, online: net, tick: (ms) => { t += ms; }, timers };
  const api = {
    mock: false,
    async save(a, patch) {
      if (!rig.online) throw new Error('offline');
      saves.push({ id: a.id, patch: JSON.parse(JSON.stringify(patch)) });
    },
    async reads(a) {
      reads.push(a.id);
    },
  };
  rig.core = makeLadderCore({ api, me: reviewer, apps: () => list, queue: makeQueue('reads:t', { storage: st, win: null, now: () => t }), store: ladderStore('t:c2', st), online: () => rig.online, now: () => t, later: (fn, ms) => { timers.push({ fn, ms }); return () => {}; }, cohort: () => 'cohort-2' });
  return rig;
};

test('Ladder: a step is the verdict given (or the four equal marks the phone saved), never guessed from an average', () => {
  assert.equal(LD.stepOf({ verdict: 'strong_yes' }), 0);
  assert.equal(LD.stepOf({ verdict: 'strong_no' }), 3);
  assert.equal(LD.stepOf({ scores: V.verdictScores(2) }), 1, 'four 4s, the phone Yes');
  assert.equal(LD.stepOf({ scores: { motivation: 4, background: 5, fit: 4, clarity: 4 } }), -1, 'mixed marks are not placed');
  assert.equal(LD.stepOf({ scores: { motivation: 3, background: 3, fit: 3, clarity: 3 } }), -1);
  assert.equal(LD.stepOf({ verdict: 'yes', conflict: true }), -1);
  assert.deepEqual(LD.patchFor(1), { verdict: 'yes', scores: V.verdictScores(2), recommendation: 'yes' });
  assert.deepEqual(LD.patchFor(3), { verdict: 'strong_no', scores: V.verdictScores(0), recommendation: 'no' });
  assert.deepEqual(LD.STEPS.map((s) => s.label), ['Strong yes', 'Yes', 'No', 'Strong no']);
});

test('Ladder: a kept line is a quote on the first line of the notes; the rest of the notes stays', () => {
  const q = (s) => `“${s}”`;
  assert.equal(LD.withKept('', 'It did, on average.'), q('It did, on average.'));
  assert.equal(LD.keptOf(q('It did, on average.')), 'It did, on average.');
  assert.equal(LD.withKept('Ask about the hospital.', 'One line.'), `${q('One line.')}\nAsk about the hospital.`);
  assert.equal(LD.withKept(`${q('Old.')}\nAsk about the hospital.`, 'New.'), `${q('New.')}\nAsk about the hospital.`, 'a new line replaces the old one');
  assert.equal(LD.withKept(`${q('Old.')}\nAsk about the hospital.`, ''), 'Ask about the hospital.', 'let go: only the line goes');
  assert.equal(LD.keptOf('Plain notes'), '');
  assert.ok(LD.withKept('x'.repeat(5000), 'A line.').length <= 4000, 'within what the save keeps');
  assert.deepEqual(LD.sentencesOf('I was asked. It did, on average! Why?\n- **Bold** [a link](https://x.y) here.'), [['I was asked.', 'It did, on average!', 'Why?'], ['Bold a link here.']]);
});

test('Ladder: keeping a line writes the note through the existing save', async () => {
  const r = ladderRig();
  const a = r.list[0];
  r.core.keep(a, 'A kept sentence.');
  await r.core.flush();
  assert.deepEqual(r.saves, [{ id: a.id, patch: { notes: '“A kept sentence.”' } }]);
  assert.equal(r.core.pending(a), false, 'confirmed, so it left the phone queue');
});

test('Ladder: placing writes the verdict through the existing save, after the Undo time; Undo before it sends nothing', async () => {
  const r = ladderRig();
  const [a, b] = r.list;
  const p = r.core.place(a, 1);
  assert.equal(a.R[reviewer.uid].verdict, 'yes');
  await r.core.flush();
  assert.equal(r.saves.length, 0, 'held for Undo: the rules lock a verdict once it is given');
  assert.ok(r.timers.length, 'wakes when the hold ends');
  r.tick(LD.HOLD_MS + 1);
  await r.core.flush();
  assert.deepEqual(r.saves, [{ id: a.id, patch: LD.patchFor(1) }]);
  assert.deepEqual(r.reads, [a.id], 'the other reads are asked for only once yours is sent (the blind rule)');
  assert.equal(r.core.sent(a), true);
  assert.equal(p.undo(), false, 'sent: Undo cannot change a locked verdict');
  assert.equal(r.core.place(a, 0), null, 'a sent verdict stays');
  const q = r.core.place(b, 2);
  assert.equal(q.undo(), true);
  r.tick(LD.HOLD_MS + 1);
  await r.core.flush();
  assert.equal(r.saves.length, 1, 'undone in time: nothing sent');
  assert.equal(b.R[reviewer.uid], undefined);
});

test('Ladder: Higher, About the same, Lower only reorder inside your step on this phone; the save is not called for them', async () => {
  const r = ladderRig();
  const [a, b, c, d] = r.list;
  r.core.place(a, 1);
  const pb = r.core.place(b, 1);
  assert.equal(pb.anchor.id, a.id, 'side by side with your last Yes');
  r.core.order(b, a, 'higher');
  assert.deepEqual(r.core.stepIds(1), [b.id, a.id]);
  const pc = r.core.place(c, 1);
  assert.equal(pc.anchor.id, b.id, 'your last placed on that step');
  r.core.order(c, b, 'same');
  r.core.place(d, 1);
  r.core.order(d, a, 'lower');
  assert.deepEqual(r.core.stepIds(1), [b.id, c.id, a.id, d.id]);
  assert.deepEqual(LD.placeWithin([['x']], 'y', 'x', 'lower'), [['x'], ['y']]);
  r.tick(LD.HOLD_MS + 1);
  await r.core.flush();
  assert.equal(r.saves.length, 4, 'one save per placing, none for the order');
  for (const s of r.saves) assert.deepEqual(Object.keys(s.patch).sort(), ['recommendation', 'scores', 'verdict'], 'no new server field');
  assert.ok(r.st.m.get('aisin:ladder:v1:t_c2').includes(b.id), 'the order is kept in this phone storage');
});

test('Ladder: with no signal a read stays on the phone, says so, survives a reload and sends when the signal returns', async () => {
  const r = ladderRig({ net: false });
  const a = r.list[0];
  r.core.place(a, 0);
  r.core.keep(a, 'Kept offline.');
  r.tick(LD.HOLD_MS + 1);
  await r.core.flush();
  assert.equal(r.saves.length, 0);
  assert.equal(r.core.stateWords(), 'No signal. Kept on this phone until it returns.');
  assert.equal(r.core.sent(a), false);
  // a reload: the page starts again from what the phone kept
  delete a.R[reviewer.uid];
  const again = makeLadderCore({ api: { save: async (x, patch) => r.saves.push({ id: x.id, patch }) }, me: reviewer, apps: () => r.list, queue: makeQueue('reads:t', { storage: r.st, win: null, now: () => 2e6 }), store: ladderStore('t:c2', r.st), online: () => true, now: () => 2e6, cohort: () => 'cohort-2' });
  assert.equal(a.R[reviewer.uid].verdict, 'strong_yes', 'put back on the screen from the phone');
  await again.flush();
  assert.deepEqual(r.saves, [{ id: a.id, patch: { ...LD.patchFor(0), notes: '“Kept offline.”' } }], 'one send, the verdict and the note together');
  assert.equal(again.stateWords(), '');
});

test('Ladder: the batch is ten; Later moves a person to the end; a tapped person joins the ten', () => {
  const r = ladderRig();
  const ids = r.list.map((a) => a.id);
  const b = r.core.ensureBatch({ todo: ids, done: 20, all: 70 });
  assert.equal(b.ids.length, 10);
  assert.deepEqual([b.no, b.of], [3, 7]);
  assert.equal(r.core.current().id, ids[0]);
  r.core.putLater(r.list[0]);
  assert.equal(r.core.current().id, ids[1]);
  const w = r.core.ensureBatch({ todo: ids, done: 20, all: 70, want: ids[11] });
  assert.equal(w.ids.length, 10);
  assert.equal(w.ids[0], ids[11]);
});

test('Ladder screens: sentences to keep, four steps, three choices, the ladder with the blind rule; no dashes', () => {
  const r = ladderRig();
  const [a, b, c] = r.list;
  const kept = LD.sentencesOf(a.answers.wn)[0][0];
  const read = LD.readScreenHtml(a, { n: 5, of: 10, kept, placed: [], counts: [2, 2, 0, 0] });
  assert.match(read, /<p class="apr-ct" aria-live="polite">5 of 10<\/p><button type="button" class="apr-skip ldr-later" data-ldr-later>Later<\/button>/);
  assert.match(read, /class="ldr-s on" role="button" tabindex="0" aria-pressed="true"/);
  assert.equal((read.match(/ldr-s on/g) || []).length, 1, 'one kept line');
  assert.match(read, /Placed so far: 2 Strong yes, 2 Yes/);
  assert.match(read, new RegExp(`data-ldr-place>Place ${a.f} on your ladder<`));
  assert.match(read, /<h1 id="apr-nm" class="ldr-nm"/, 'the name is the large title');
  assert.match(LD.readScreenHtml(a, { n: 1, of: 1, closed: true }), /This cohort is closed/);
  r.core.place(b, 1);
  const place = LD.placeScreenHtml(a, { steps: r.core.stepsNow('cohort-2'), kept: { [b.id]: 'Her line.' }, on: -1, line: kept });
  assert.deepEqual([...place.matchAll(/data-ldr-step="(\d)"/g)].map((m) => m[1]), ['0', '1', '2', '3']);
  assert.match(place, new RegExp(`${b.f}: Her line\\.`));
  assert.match(place, /data-ldr-card/);
  const cmp = LD.compareScreenHtml(a, b, { step: 1 });
  assert.deepEqual([...cmp.matchAll(/data-ldr-cmp="(\w+)"><b>([^<]+)/g)].map((m) => m[2]), ['Higher', 'About the same', 'Lower']);
  assert.match(cmp, /This order stays on this phone/);
  // the blind rule: another reviewer's read is there, and stays hidden until yours is sent
  for (const [p, s] of [[b, 1], [c, 2]]) {
    p.R[reviewer.uid] = { scores: LD.patchFor(s).scores, rec: '', notes: '', verdict: LD.STEPS[s].key };
    p.R.iv = { scores: LD.patchFor(0).scores, rec: 'yes', notes: '', name: 'Ishaan Varma', verdict: 'strong_yes' };
  }
  const steps = [[], [b], [c], []];
  const hidden = LD.ladderScreenHtml({ steps, sent: {}, me: reviewer, more: true });
  assert.doesNotMatch(hidden, /Ishaan|ldr-fc dif/, 'nothing of the other read before yours is sent');
  assert.equal((hidden.match(/Not sent/g) || []).length, 2, 'each face says Not sent');
  assert.equal(LD.otherOf(b, reviewer, false), null);
  const open = LD.ladderScreenHtml({ steps, sent: { [b.id]: true }, me: reviewer, more: true });
  assert.match(open, /Your ladder, with Ishaan/);
  assert.equal((open.match(/class="ldr-fc dif"/g) || []).length, 1, 'only the sent read opens');
  assert.match(open, /Ishaan Strong yes/);
  assert.match(open, /data-ldr-nextten>Next ten</);
  assert.doesNotMatch(read + place + cmp + open, new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`));
});
