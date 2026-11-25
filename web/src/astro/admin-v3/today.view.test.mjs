// The new Admin (v3): Today's view (one question: what needs me now?) and the frame's drawing. Draws the sample, escapes every value,
// keeps the hooks the shared client and shell wire to, and has no em or en dashes.
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildToday } from '../admin-v2/today.model.js';
import { mockInput } from '../admin-v2/today.mock.js';
import { MOCK_PEOPLE } from '../admin-v2/shell.mock.js';
import { esc } from '../../static/esc.js';
import * as limits from '../../../../shared/schemas/cohort-limits.js';
import * as V from './today.view.js';
import * as S from './shell.views.js';

V.useEscape(esc);
const vm = () => buildToday(mockInput({ as: 'admin', zone: 'home', state: 'full' }));

test('Today: the greeting, one quiet line, then the cards in order: Next up, Needs you, This week, Done for you', () => {
  const html = V.renderToday(vm());
  assert.equal((html.match(/<h1/g) || []).length, 1);
  assert.match(html, /<h1 id="ax-today-h" tabindex="-1">Good evening, Kavya<\/h1><p class="ax-lead">Week 3 of 6, Cohort 2\. A class today and 4 things that need you<\/p>/);
  assert.equal(V.weekLine(vm()), 'Week 3 of 6, Cohort 2');
  const at = ['data-card="next"', 'data-card="needs"', 'data-card="week"', 'data-card="done"'].map((x) => html.indexOf(x));
  assert.ok(at.every((x, i) => x > 0 && (i === 0 || x > at[i - 1])), String(at));
  assert.equal((html.match(/<li class="ax-row" data-id=/g) || []).length, 4);
});

test('Today: Next up is the class going on now (else the next one), with the ring; In class is said once', () => {
  const m = vm();
  const html = V.renderToday(m);
  const hero = html.slice(html.indexOf('data-card="next"'), html.indexOf('data-card="needs"'));
  assert.match(hero, /<span class="td-eyb live"><i><\/i>In class now<\/span><h2>Group D, Governance<\/h2>/);
  assert.match(hero, /class="td-ring"/);
  assert.match(hero, /<small>In class until<\/small><b>10:00 pm<\/b>/);
  assert.match(hero, /<a class="td-pri" href="\/admin-v3\/sessions\?[^"]+">Open the class<\/a>/);
  assert.doesNotMatch(hero, /[Ss]ession \d/, 'the screen says class');
  // nothing on now: the next class still to start, with the time left when it is near
  m.sessions.rows = m.sessions.rows.map((r) => ({ ...r, live: false }));
  assert.equal(V.nextClass(m).group, 'Group B');
  assert.equal(V.startsIn(100 * 60000), '1 h 40 min');
  assert.equal(V.startsIn(25 * 60000), '25 min');
  assert.equal(V.startsIn(13 * 3600000), '', 'far away: the hero names the day instead');
  // no class left this week: no hero, Needs you takes the whole row
  m.sessions.rows = [];
  const none = V.renderToday(m);
  assert.doesNotMatch(none, /data-card="next"|data-card="week"/);
  assert.match(none, /class="td-card td-needs wide"/);
});

test('Today: Needs you shows every item, no fold, and the count once in crimson', () => {
  const m = vm();
  const one = m.needs.items[0];
  m.needs.items = Array.from({ length: 9 }, (_, i) => ({ ...one, id: `n${i}` }));
  const html = V.renderToday(m);
  assert.equal((html.match(/<li class="ax-row" data-id=/g) || []).length, 9);
  assert.doesNotMatch(html, /Show all|<details/);
  assert.match(html, /<h3 id="ax-needs">Needs you<\/h3><span class="td-ct">9<\/span>/);
});

test('Today: This week shows every other class as a ticket that opens it; names are plain text, nothing copies', () => {
  const m = vm();
  const html = V.renderToday(m);
  const week = html.slice(html.indexOf('data-card="week"'), html.indexOf('data-card="done"'));
  // the class in the big card is not drawn twice (declutter review 25 Nov 2026)
  assert.equal((week.match(/class="td-tk[^"]*" href="\/admin-v3\/sessions/g) || []).length, m.sessions.rows.length - 1);
  assert.doesNotMatch(week, /<em class="live">In class<\/em>/);
  assert.doesNotMatch(week, /Week 3 of 6/, 'the week is said once, under the greeting');
  assert.match(week, />Held</);
  assert.doesNotMatch(html, /data-copy|class="nm"/);
});

test('Today: Needs you is one line per item; the rest is read out and on hover', () => {
  const html = V.renderToday(vm());
  const needs = html.slice(html.indexOf('data-card="needs"'), html.indexOf('data-card="week"'));
  assert.doesNotMatch(needs, /<p>/, 'no second line');
  assert.match(needs, /<li class="ax-row" data-id="[^"]+" title="[^"]+">/);
  assert.match(needs, /<span class="vh">\. /);
});

test('Today: Done for you is one card that opens a sheet with what was done', () => {
  const m = vm();
  const total = m.autopilot.tiles.reduce((n, t) => n + t.n, 0);
  assert.ok(total > 1);
  const html = V.renderToday(m);
  assert.match(html, new RegExp(`<button type="button" class="td-donebtn" data-open="done" data-ctx="row" aria-haspopup="dialog"><b>${total} things done for you today</b>`));
  assert.equal((html.match(/done for you today/g) || []).length, 1);
  assert.match(html, /<dialog class="ax-sheet" data-sheet="done" aria-labelledby="ax-done-h"><h2 id="ax-done-h" tabindex="-1">Done for you today<\/h2>/);
  assert.match(html, /data-close>Close<\/button>/);
  const sheet = html.slice(html.indexOf('<dialog'));
  assert.equal((sheet.match(/<li class="ax-row plain">/g) || []).length, m.autopilot.tiles.filter((t) => t.n > 0).length);
  assert.match(sheet, /Emails sent<\/div><span class="ax-end">\d+<\/span>/);
  assert.doesNotMatch(sheet, /[Ss]ession/);
  assert.equal(V.doneLine(1), '1 thing done for you today');
  assert.equal(V.doneLine(0), '');
  assert.doesNotMatch(V.renderToday({ ...vm(), autopilot: null }), /done for you|<dialog/);
});

test('Today: nothing needs you is one calm line in its card', () => {
  const m = vm();
  m.needs.items = [];
  m.needs.count = 0;
  const html = V.renderToday(m);
  assert.match(html, /<p class="ax-calm" id="ax-needs">Nothing needs you today<\/p>/);
  assert.doesNotMatch(html, />Needs you</);
  assert.match(html, /\. A class today<\/p>/);
});

test('Today: no cohort: the greeting and one line, nothing else', () => {
  const none = V.renderToday({ empty: true, role: 'admin', greeting: 'Good evening, Kavya' });
  assert.match(none, /<p class="ax-lead">No cohort yet\.<\/p>/);
  assert.doesNotMatch(none, /td-card|ax-group|ax-empty/);
});

test('Today: every link stays inside the new Admin', () => {
  const html = V.renderToday(vm()) + V.renderLoading() + V.renderError();
  const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((x) => x[1]);
  assert.ok(hrefs.length >= 8);
  for (const h of hrefs) assert.match(h, /^\/admin-v3\//, h);
  assert.doesNotMatch(html, /admin-v2/);
  assert.equal(V.v3Href('/admin-v2/growth?cohort=x'), '', 'a section with no page here gets no link');
});

test('Today: Not now keeps the hooks the shared client reads', () => {
  const html = V.renderToday(vm());
  assert.match(html, /data-snooze="[^"]+" data-version="[^"]*" data-days="\d+"/);
  assert.match(html, /<li class="ax-row" data-id="ap-removal-arjun"[ >]/);
});

test('Today: every value is escaped, and links stay inside the app', () => {
  const m = vm();
  m.needs.items[0].title = '<img src=x onerror=alert(1)>';
  m.needs.items[0].href = 'javascript:alert(1)';
  m.greeting = '<b>x</b>';
  const html = V.renderToday(m);
  assert.doesNotMatch(html, /<img src=x/);
  assert.doesNotMatch(html, /<b>x<\/b>/);
  assert.doesNotMatch(html, /javascript:/);
  assert.equal(V.safeHref('//evil.example'), '#');
  assert.equal(V.safeHref('/admin-v2/people#x'), '/admin-v2/people#x');
});

test('Today: the greeting uses the frame\'s person; both samples name the same people', async () => {
  const { withName } = await import('../admin-v2/today.client.js');
  const input = mockInput({ as: 'admin', zone: 'home', state: 'full' });
  assert.equal(buildToday({ ...input, viewer: withName({ ...input.viewer, firstName: 'Old' }, 'Meera Iyer') }).greeting, 'Good evening, Meera');
  assert.equal(mockInput({ as: 'admin' }).viewer.name, MOCK_PEOPLE.owner.name);
  assert.equal(mockInput({ as: 'operator' }).viewer.name, MOCK_PEOPLE.operator.name);
});

// ---------- the frame's drawing ----------

const model = (over = {}) => ({
  review: {}, base: '/', active: 'today', me: MOCK_PEOPLE.owner, cohort: { id: 'mock-cohort-2', name: 'Cohort 2' },
  cohorts: [{ id: 'mock-cohort-2', name: 'Cohort 2' }, { id: 'mock-cohort-3', name: 'Cohort 3' }], badges: { today: { n: 4, urgent: true } }, ...over,
});
const deps = { esc, limits };

test('Frame: the two level sidebar, in order, with the ids the shell wires to', () => {
  const html = S.sidebarHtml(model(), deps);
  const keys = [...html.matchAll(/data-key="([a-z]+)"/g)].map((x) => x[1]);
  assert.deepEqual(keys, ['today', 'people', 'impact', 'applications', 'groups', 'sessions', 'library', 'feedback', 'certificates', 'inbox', 'calendar']);
  for (const id of ['v2-qb', 'v2-meb']) assert.match(html, new RegExp(`id="${id}"`));
  assert.match(html, /p-sidebar-row v2-nv p-selected" href="\/admin-v3\/today|p-sidebar-row v2-nv p-selected" href="\/admin-v2\/today/);
  assert.match(html, /class="p-sidebar-detail v2-n"><span aria-hidden="true">4/);
  assert.doesNotMatch(html, />Organisation<|>Inbox</);
  assert.match(html, /<span class="ax-pt">Home<\/span>/);
  assert.match(html, /<span class="ax-pt">Suite<\/span>/);
  assert.match(html, />Email</);
  assert.match(html, />Groups</);
  assert.match(html, />Classes</);
});

test('Frame: an operator sees only the sections their powers allow', () => {
  const html = S.sidebarHtml(model({ me: MOCK_PEOPLE.operator }), deps);
  assert.doesNotMatch(html, /data-key="settings"/);
  assert.match(html, /data-key="today"/);
});

test('Frame: names are escaped, and one cohort cannot be switched', () => {
  const html = S.sidebarHtml(model({ active: 'groups', me: { ...MOCK_PEOPLE.owner, name: '<i>x</i>' }, cohort: { id: 'c', name: '<b>c</b>' }, cohorts: [{ id: 'c', name: '<b>c</b>' }] }), deps);
  assert.doesNotMatch(html, /<i>x<\/i>|<b>c<\/b>/);
  assert.match(html, /&lt;b&gt;c&lt;\/b&gt;/);
  assert.doesNotMatch(html, /id="v2-swb"/);
});

test('No em or en dashes in anything drawn', () => {
  const all = V.renderToday(vm()) + V.renderLoading() + V.renderError() + S.sidebarHtml(model(), deps) + S.topbarHtml(model(), deps) + S.appbarHtml(model(), deps);
  assert.doesNotMatch(all, /[–—]/);
});

test('Frame: no link into the old Admin (owner, 19 Nov 2026: keep the two apart)', () => {
  const html = S.topbarHtml(model({ active: 'groups' }), deps);
  assert.doesNotMatch(html, /admin-v2|old Admin/);
  assert.match(html, /id="v2-pqb"/);
});

test('Frame: on Organisations no part is open and the person at the foot is marked; no row claims the page', () => {
  const html = S.sidebarHtml(model({ active: 'orgs' }), deps);
  assert.match(html, /class="ax-who on"/);
  assert.doesNotMatch(html, /class="ax-pc on"|p-selected/);
  assert.doesNotMatch(html, /aria-current/);
});

test('Today: a row about one person opens that person (the correct sheet for a mark), never an approval hash', () => {
  const claim = { kind: 'attendanceClaim', uid: 'seed-p0007', cohortId: 'mock-cohort-2', href: '/admin-v2/sessions?cohort=mock-cohort-2#approval-x' };
  assert.equal(V.itemHref(claim), '/admin-v3/people?cohort=mock-cohort-2&correct=1#person-seed-p0007');
  assert.equal(V.itemHref({ ...claim, kind: 'removal' }), '/admin-v3/people?cohort=mock-cohort-2#person-seed-p0007');
  assert.equal(V.itemHref({ ...claim, uid: undefined }), claim.href, 'no person known: the model link stays');
  assert.equal(V.itemHref({ ...claim, uid: 'a"b' }), claim.href, 'a bad id is never put in a link');
  assert.equal(V.itemHref({ ...claim, kind: 'noCheckin' }), claim.href);
});

test('Errors: Today never shows server text that is not a plain sentence', () => {
  assert.match(V.renderError('internal'), /Today could not load\. Check your connection and try again\./);
  assert.match(V.renderError('Sign in with a verified team account to see Today.'), /Sign in with a verified team account/);
});
