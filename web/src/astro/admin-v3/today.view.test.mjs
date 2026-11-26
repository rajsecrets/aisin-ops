// The new Admin (v3): Today's view (one question: what needs me now?) and the frame's drawing. Draws the sample, escapes every value,
// keeps the hooks the shared client and shell wire to, and has no em or en dashes.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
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
  assert.match(html, /<h1 id="ax-today-h" tabindex="-1">Good evening, Kavya<\/h1><p class="td-date">Tuesday 1 December<\/p><p class="ax-lead">Week 3 of 6, Cohort 2\. A class today<\/p>/, 'the Needs you card has the count; the line does not repeat it');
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
  assert.match(hero, /<small>Ends in<\/small><b>\d+ (h \d+ )?min<\/b>/, 'the ring counts down; the end time is said once, in the line beside it (U04)');
  assert.equal(hero.split('10:00 pm').length - 1, 2, '10:00 pm in the label and the line, never a third time in the ring');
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

test('Today on a phone: the date under the title; the class in progress kept for the Now strip from the view model', () => {
  const m = vm();
  assert.match(V.renderToday(m), /<h1 id="ax-today-h"[^>]*>[^<]+<\/h1><p class="td-date">/);
  const at = Date.UTC(2026, 11, 1, 15, 10); // 8:40 pm in India, the class runs to 10:00 pm
  const rec = V.liveNow(m, at);
  assert.equal(rec.title, 'Group D, in class');
  assert.equal(rec.until, '10:00 pm');
  assert.match(rec.href, /^\/admin-v3\/sessions\?/);
  assert.ok(rec.end > at);
  m.sessions.rows = m.sessions.rows.map((r) => ({ ...r, live: false }));
  assert.equal(V.liveNow(m, at), null, 'no class on: the strip is cleared');
  // afterDraw writes it for the shell
  const kept = new Map();
  const store = { setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k), getItem: (k) => kept.get(k) ?? null };
  const doc = { getElementById: () => null, defaultView: { sessionStorage: store } };
  V.afterDraw(vm(), { ownerDocument: doc });
  assert.match(kept.get('aisi:v3:now') || '', /Group D, in class/);
  V.afterDraw(m, { ownerDocument: doc });
  assert.equal(kept.has('aisi:v3:now'), false);
});

// ---------- the phone Home, variation A "Lock screen" (owner, 25 Nov 2026: docs/build/PHONE-PLAN.md section 9) ----------
const phone = (m = vm()) => V.phoneHome(m);
const noLive = (m) => {
  // the class in progress has ended and was checked in: the next one is Group B tomorrow (the sample's Tue 1 Dec)
  const i = m.sessions.rows.findIndex((r) => r.live);
  m.sessions.rows.splice(i, 1);
  return m;
};

test('Home on a phone: the countdown says h:mm, rounded up, never 0:00 while time is left', () => {
  assert.equal(V.clockLeft(77 * 60000), '1:17');
  assert.equal(V.clockLeft(20 * 60000), '0:20');
  assert.equal(V.clockLeft(30000), '0:01');
  assert.equal(V.clockLeft(0), '');
  assert.equal(V.clockLeft(-5), '');
  assert.equal(V.trackTone('Governance'), 'gov');
  assert.equal(V.trackTone('Technical'), 'tech');
  assert.equal(V.trackTone(''), '');
});

test('Home on a phone: a live class is the hero, in its course colour, with the countdown, the faces and Check in', () => {
  const html = phone();
  assert.match(html, /^<section class="td-ph" aria-label="Home"><p class="td-pd">Tuesday 1 December<\/p><article class="td-lk gov"/);
  const hero = html.slice(html.indexOf('<article'), html.indexOf('</article>'));
  assert.match(hero, /<span class="td-lk-live"><i><\/i>In class now<\/span><span>Governance<\/span>/);
  assert.match(hero, /<span class="td-cd" data-cd="\d+" role="timer">0:20<\/span><span class="td-lk-u">left<\/span>/, '9:40 pm to 10:00 pm');
  assert.match(hero, /<p class="td-lk-t">Group D, class 3, until 10:00 pm<\/p>/);
  assert.equal((hero.match(/class="avatar pt-face"/g) || []).length, 6, 'the group\'s faces');
  assert.match(hero, /<span>6 in the group<\/span><a class="td-lk-btn" href="\/admin-v3\/sessions\?[^"]+">Check in<\/a>/);
  assert.doesNotMatch(hero, /IST/, 'the zone is in the bar, not on the hero');
});

test('Home on a phone: no class on, the hero is the next class; no class left this week, no hero', () => {
  const m = noLive(vm());
  const hero = phone(m).slice(0, phone(m).indexOf('</article>'));
  assert.match(hero, /<article class="td-lk tech"/, 'Group B is Technical: wine');
  assert.doesNotMatch(hero, /In class now|Check in/);
  assert.match(hero, /<span class="td-lk-e">Starts in<\/span>|<span class="td-lk-e">Next class<\/span>/);
  assert.match(hero, /Group B, class 3, (tomorrow at )?8:00 pm/);
  // near: within 12 hours it counts down
  const soon = noLive(vm());
  soon.now = soon.sessions.rows[0].start - 100 * 60000;
  assert.match(V.lockHero(soon, soon.sessions.rows[0]), /<span class="td-lk-e">Starts in<\/span><span>Technical<\/span><\/div>\n<div class="td-lk-big"><span class="td-cd" data-cd="\d+" role="timer">1:40<\/span><\/div>/);
  const none = vm();
  none.sessions.rows = [];
  assert.doesNotMatch(phone(none), /td-lk/);
});

test('Home on a phone: Needs you is a stack of cards with faces and no buttons; each carries its action, Not now and its page for the swipe', () => {
  const html = phone();
  assert.match(html, /<header class="td-sl"><h2 id="td-ny">Needs you<\/h2><span class="td-ct">4<\/span><\/header>/);
  const cards = [...html.matchAll(/<li class="td-sc" data-id="([^"]+)"([^>]*)>(.*?)<\/li>/g)];
  assert.deepEqual(cards.map((c) => c[1]), ['ap-removal-arjun', 'ap-claim-isha', 'ap-notheld-f2', 'noCheckin:b-2'], 'the model\'s order');
  for (const [, , attrs, inner] of cards) {
    assert.match(inner, /^<img class="avatar pt-face"[^>]+width="44"/, 'a face first');
    assert.doesNotMatch(inner, /<button|<a /, 'no buttons on the card: swipe it, tap it or hold it');
    assert.match(attrs, /^ data-href="\/admin-v3\/[^"]+" data-act="[^"]+"( data-danger)? data-later tabindex="0" aria-haspopup="menu" aria-label="[^"]+\. Enter opens it, the menu key shows every action"$/);
  }
  assert.deepEqual(cards.map((c) => /data-act="([^"]+)"/.exec(c[2])[1]), ['Remove from Group C', 'Correct the mark', 'Set a new date', 'Call Rahul'], 'the action said in full');
  assert.deepEqual(cards.map((c) => / data-danger/.test(c[2])), [true, false, false, false], 'only taking a person out is crimson');
  assert.match(cards[0][3], /data-avatar-seed="arjun"/, 'the person the item is about');
  assert.match(cards[3][3], /data-avatar-seed="rahul"/, 'a class not checked in: its facilitator');
  assert.equal(V.swipeLabel({ kind: 'removal', title: 'Remove a participant' }), 'Remove');
  assert.equal(V.swipeLabel({ kind: 'moveRequest', action: 'Decide' }), 'Decide');
  assert.equal(V.swipeLabel({ read: { left: 3 } }), 'Start reading');
  const m = vm();
  m.needs.items = [];
  assert.match(phone(m), /<p class="td-calm">Nothing needs you today<\/p>/);
});

test('Home on a phone: a reviewer with applications waiting sees them first, never "Nothing needs you"', () => {
  const m = vm();
  m.needs.items = [];
  m.reads = [{ cohortId: 'cohort-3', cohortName: 'Cohort 3', left: 127, done: 1, all: 128 }];
  const html = phone(m);
  assert.doesNotMatch(html, /Nothing needs you/);
  assert.match(html, /<span class="td-ct">1<\/span>/);
  assert.match(html, /<li class="td-sc" data-id="reads:cohort-3" data-href="\/admin-v3\/applications\?cohort=cohort-3" data-act="Start reading" tabindex="0" aria-haspopup="menu" aria-label="127 applications to read\. Cohort 3\. You have read 1 of 128\. Enter opens it, the menu key shows every action"><i class="td-sc-ic">.*?<\/i><div class="td-sc-tx"><b>127 applications to read<\/b><span title="Cohort 3\. You have read 1 of 128">Cohort 3\. You have read 1 of 128<\/span><\/div><\/li>/, 'one card alone: no Not now (no data-later)');
  m.needs.items = vm().needs.items;
  assert.ok(phone(m).indexOf('reads:cohort-3') < phone(m).indexOf('ap-removal-arjun'), 'the reads come first');
  assert.match(phone(m), /data-id="reads:cohort-3" [^>]*data-act="Start reading" data-later /, 'with more cards, Not now');
  assert.equal(V.readsTitle(1), '1 application to read');
  // the model keeps only real counts for cohorts the person may see
  const input = mockInput({ as: 'admin' });
  input.reads = [{ cohortId: 'cohort-3', left: 127, done: 1, all: 128 }, { cohortId: 'nope', left: 3 }, { cohortId: 'cohort-2', left: 0 }, { cohortId: 'cohort-2', left: '9' }];
  assert.deepEqual(buildToday(input).reads, [{ cohortId: 'cohort-3', cohortName: 'Cohort 3', left: 127, done: 1, all: 128 }]);
});

test('Home on a phone: drawn with the page, the desktop cards stay, plain words, every value escaped', () => {
  const html = V.renderToday(vm());
  assert.ok(html.indexOf('class="td-ph"') > html.indexOf('</h1>') && html.indexOf('class="td-ph"') < html.indexOf('class="td-bento"'));
  assert.equal((html.match(/<h1/g) || []).length, 1);
  assert.match(html, /data-card="week"/, 'This week stays for the phone too');
  assert.doesNotMatch(phone().replace(/<[^>]+>/g, ' '), /[–—]|\bsession\b/i, 'the words say class');
  const m = vm();
  m.needs.items[0] = { ...m.needs.items[0], title: '<img src=x onerror=1>', who: { uid: '"x', name: 'A<b>' } };
  assert.doesNotMatch(phone(m), /<img src=x|"x"|A<b>/);
});

test('Home on a phone: the Now strip hides on Home only (the hero says it); every other page keeps it', () => {
  const shell = readFileSync(new URL('./shell.phone.js', import.meta.url), 'utf8');
  assert.match(shell, /const today = root\.dataset\.active === 'today';/);
  assert.match(shell, /now = phone\(\) && !today \? readNow\(store, /, 'no strip on Home');
  // Today still keeps the class for the other pages
  const kept = new Map();
  const store = { setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k), getItem: (k) => kept.get(k) ?? null };
  V.afterDraw(vm(), { ownerDocument: { getElementById: () => null, defaultView: { sessionStorage: store } } });
  assert.ok(kept.has('aisi:v3:now'));
});
