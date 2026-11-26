// The admin v2 first-run guide (guide.js): the Get started model and card, the tour's marks and where they go, and
// the stylesheet's part.   node --test src/astro/admin-v2/guide.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { esc } from '../../static/esc.js';
import * as G from './guide.js';
import { ICON_NAMES, icon } from './shell.icons.js';
import { MOCK_PEOPLE } from './shell.mock.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(HERE, '..', '..', '..', p), 'utf8');
const deps = { esc, icon };
const owner = MOCK_PEOPLE.owner;
const NEW_ORG = { homeZone: null, adminCount: 1, teamCount: 1, connectors: {}, formChecked: false };
const SET_UP = { homeZone: 'Asia/Kolkata', teamCount: 4, connectors: { calendar: 'connected', slack: { status: 'connected' } }, formChecked: true };
const COHORT = [{ id: 'c1', name: 'Cohort 1', status: 'Planning' }];
const vm = (over = {}) => G.guideModel({ me: owner, cohorts: [], setup: NEW_ORG, memory: null, host: 'localhost', ...over });

test('five to seven steps in order, each with one place to go', () => {
  const keys = vm().steps.map((s) => s.key);
  assert.deepEqual(keys, ['zone', 'cohort', 'form', 'team', 'connect', 'demo'], 'the cohort before its form (first-run test)');
  assert.ok(keys.length >= 5 && keys.length <= 7);
  const by = Object.fromEntries(vm().steps.map((s) => [s.key, s.href]));
  assert.deepEqual(by, {
    zone: '/admin-v2/settings#zone',
    team: '/admin-v2/team',
    connect: '/admin-v2/settings#connectors',
    cohort: '/admin-v2/cohorts#new',
    form: '/admin-v2/forms',
    demo: '/admin-v2/settings#demo',
  });
  // the shell's own links (review state and cohort carried)
  const m = vm({ href: (p, h) => `/admin-v2/${p}?mock=1${h}` });
  assert.equal(m.steps[0].href, '/admin-v2/settings?mock=1#zone');
  assert.deepEqual(
    vm().steps.filter((s) => s.optional).map((s) => s.key),
    ['connect', 'demo'],
  );
});

test('the demo data step shows only on a test host, never on aisafetyindia.org', () => {
  for (const h of ['localhost', '127.0.0.1', 'test.aisafetyindia.org', 'app.localhost', 'TEST.aisafetyindia.org.']) assert.equal(G.isTestHost(h), true, h);
  for (const h of ['aisafetyindia.org', 'www.aisafetyindia.org', 'aisafetyindia.com', 'evil.test.aisafetyindia.org.example', 'example.com', '', null]) assert.equal(G.isTestHost(h), false, String(h));
  assert.ok(!vm({ host: 'aisafetyindia.org' }).steps.some((s) => s.key === 'demo'));
  assert.ok(!vm({ host: 'www.aisafetyindia.org' }).steps.some((s) => s.key === 'demo'));
  assert.ok(vm({ host: 'test.aisafetyindia.org' }).steps.some((s) => s.key === 'demo'));
});

test('progress comes from real data first: org record, team, cohorts, connectors', () => {
  assert.equal(vm().doneCount, 0);
  assert.equal(vm().total, 4);
  const done = vm({ setup: SET_UP, cohorts: COHORT });
  assert.deepEqual(done.steps.filter((s) => s.done).map((s) => s.key), ['zone', 'cohort', 'form', 'team', 'connect']);
  assert.equal(done.allDone, true);
  // the live orgSettings record: homeZone and adminCount, connectors as words or { status }
  const live = { homeZone: 'Asia/Kolkata', adminCount: 1, connectors: { calendar: 'connected', slack: 'needed' } };
  assert.equal(G.fromData('zone', { setup: live }), true);
  assert.equal(G.fromData('zone', { setup: { homeZone: null } }), false);
  assert.equal(G.fromData('team', { setup: live }), null, 'one admin: the record cannot tell about operators');
  assert.equal(G.fromData('team', { setup: { adminCount: 2 } }), true);
  assert.equal(G.fromData('team', { setup: { teamCount: 1 } }), false);
  assert.equal(G.fromData('connect', { setup: live }), null);
  assert.equal(G.fromData('connect', { setup: SET_UP }), true);
  assert.equal(G.fromData('form', { setup: live }), null);
  assert.equal(G.fromData('cohort', { cohorts: COHORT }), true);
  assert.equal(G.fromData('cohort', { cohorts: [] }), false);
  assert.equal(G.fromData('zone', { setup: null }), null);
});

test('a step the data cannot answer is remembered per admin; real data wins over memory', () => {
  const memory = JSON.stringify({ done: { team: true, form: true, zone: true, nope: true }, toured: true });
  const m = vm({ setup: { homeZone: null, adminCount: 1 }, memory });
  const done = Object.fromEntries(m.steps.map((s) => [s.key, s.done]));
  assert.equal(done.team, true, 'remembered');
  assert.equal(done.form, true, 'remembered');
  assert.equal(done.zone, false, 'the record says no zone yet');
  assert.equal(m.toured, true);
  assert.deepEqual(G.readMemory('not json'), { done: {}, hidden: false, again: false, toured: false });
  assert.deepEqual(G.readMemory({ done: { nope: true, zone: 'yes' } }).done, {});
  assert.equal(G.memoryKey('u1', false), 'aisi:v2:guide:u1');
  assert.equal(G.memoryKey('u1', true), 'aisi:v2:guide:mock:u1');
});

test('the card shows for an admin while there is no cohort or a step is open, until it is hidden', () => {
  assert.equal(vm().show, true);
  assert.equal(vm({ setup: SET_UP }).show, true, 'no cohort yet');
  assert.equal(vm({ setup: { ...SET_UP, formChecked: false }, cohorts: COHORT }).show, true, 'a step is open');
  assert.equal(vm({ setup: SET_UP, cohorts: COHORT }).show, false, 'all set');
  assert.equal(vm({ memory: { hidden: true } }).show, false, 'hidden');
  assert.equal(vm({ setup: SET_UP, cohorts: COHORT, memory: { again: true } }).show, true, 'shown again from the Me menu');
  // optional steps never keep the card up
  assert.equal(vm({ setup: { ...SET_UP, connectors: {} }, cohorts: COHORT }).show, false);
  for (const me of [MOCK_PEOPLE.operator, MOCK_PEOPLE.reviewer, MOCK_PEOPLE.outsider, null]) assert.equal(vm({ me }).show, false, me?.name || 'nobody');
});

test('the card: one row a step (title and one line), a check with a word, two quiet buttons and no filled one', () => {
  const html = G.guideCardHtml(vm({ setup: { ...NEW_ORG, homeZone: 'Asia/Kolkata' } }), deps);
  assert.match(html, /<h2 class="cm-label" id="v2-gd-t" tabindex="-1">Get started<\/h2>/);
  const rows = [...html.matchAll(/<li><a class="cm-row v2-gd-r[^"]*" href="([^"]+)" data-step="([a-z]+)"/g)];
  assert.equal(rows.length, 6);
  assert.match(html, /v2-gd-r done"[^>]*data-step="zone".*?<span class="cm-ts">Done<\/span>/s);
  assert.match(html, /data-step="team".*?<span class="cm-ts">In Team<\/span>/s);
  assert.match(html, /data-step="connect".*?Optional, in Settings/s);
  assert.match(html, /data-step="demo".*?Optional, in Settings, Data/s);
  assert.match(html, /1 of 6 done/, 'the line counts the rows shown (first-run test)');
  assert.equal((html.match(/<button/g) || []).length, 2, 'law 3: two buttons');
  assert.doesNotMatch(html, /btn-primary|cm-btn fill/, 'law 2: no filled button on the card');
  assert.doesNotMatch(html, /<li>[^]*?<button[^]*?<\/li>/, 'no buttons inside rows');
  assert.match(html, /data-gd-tour>Show me around</);
  assert.match(html, /data-gd-hide>Hide the guide</);
  assert.match(G.guideCardHtml(vm({ setup: SET_UP, cohorts: COHORT, memory: { again: true } }), deps), /All set/);
  // law 13: labels are plain and short
  for (const s of G.GUIDE_STEPS) assert.ok(s.label.split(' ').length <= 6, s.label);
});

test('every value from data is escaped', () => {
  const evil = '"><img src=x onerror=alert(1)>';
  const html = G.guideCardHtml(vm({ href: () => evil }), deps) + G.markHtml({ title: evil, text: evil }, 0, 1, deps);
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;img src=x/);
});

test('the tour: five marks over the sidebar, search, Needs you, More and the Me menu, with phone targets', () => {
  assert.deepEqual(
    G.TOUR.map((s) => s.key),
    ['side', 'find', 'needs', 'more', 'me'],
  );
  assert.deepEqual(
    G.TOUR.map((s) => s.target),
    ['#v2-side .v2-nav', '#v2-qb', '#td-needs-h', '#v2-moreb', '#v2-meb'],
  );
  assert.deepEqual(
    G.TOUR.filter((s) => s.phone).map((s) => s.phone.target),
    ['#v2-tabs', '#v2-pqb', '#v2-tabco', '#v2-tabme'],
  );
  for (const s of G.TOUR) for (const t of [s.text, s.phone?.text, s.fallback?.text].filter(Boolean)) assert.ok(t.length <= 80, t);
  // the shell draws every target the tour names (ids), and Today names Needs you
  const shell = read('src/astro/admin-v2/shell.js') + read('src/astro/layouts/AdminV2.astro');
  for (const id of ['v2-side', 'v2-qb', 'v2-moreb', 'v2-meb', 'v2-tabs', 'v2-pqb', 'v2-tabco', 'v2-tabme']) assert.ok(shell.includes(`id="${id}"`), id);
  assert.match(read('src/astro/admin-v2/today.view.js'), /id="td-needs-h"/);
});

test('tour steps: phone targets on a phone, a fallback for Needs you, missing targets left out', () => {
  const el = (sel) => ({ sel, isConnected: true, getClientRects: () => [1], closest: (q) => (q === 'section' && sel === '#td-needs-h' ? { sel: 'section' } : null) });
  const fake = (have) => ({ querySelector: (s) => (have.includes(s) ? el(s) : null) });
  const desk = G.tourSteps('desktop', fake(['#v2-side .v2-nav', '#v2-qb', '#td-needs-h', '#v2-moreb', '#v2-meb']));
  assert.deepEqual(
    desk.map((s) => s.el.sel),
    ['#v2-side .v2-nav', '#v2-qb', 'section', '#v2-moreb', '#v2-meb'],
  );
  const phone = G.tourSteps('phone', fake(['#v2-tabs', '#v2-pqb', '#today h1', '#v2-tabco', '#v2-tabme']));
  assert.deepEqual(
    phone.map((s) => [s.el.sel, s.title]),
    [
      ['#v2-tabs', 'Your sections'],
      ['#v2-pqb', 'Search everything'],
      ['#today h1', 'Needs you'],
      ['#v2-tabco', 'Cohort'],
      ['#v2-tabme', 'Your menu'],
    ],
  );
  assert.match(phone[2].text, /under Needs you/);
  // an operator with nothing behind More: that mark is left out
  assert.equal(G.tourSteps('desktop', fake(['#v2-side .v2-nav', '#v2-qb', '#v2-meb'])).length, 3);
});

test('a mark sits beside its target and stays inside the box', () => {
  const box = { w: 1440, h: 900 };
  const mark = { w: 320, h: 180 };
  // the sidebar: tall and narrow, so to its right
  assert.deepEqual(G.placeMark({ left: 8, top: 60, width: 248, height: 600 }, box, mark), { side: 'right', left: 268, top: 60 });
  // the search pill, top right: below it, pulled inside the right edge
  const find = G.placeMark({ left: 1180, top: 13, width: 228, height: 34 }, box, mark);
  assert.equal(find.side, 'below');
  assert.equal(find.left, 1440 - 320 - 16);
  // the Me button at the bottom: above it
  assert.equal(G.placeMark({ left: 18, top: 830, width: 200, height: 48 }, box, mark).side, 'above');
  // a phone: the tab bar at the bottom, the mark above it, 16 px from each side at most
  const p = G.placeMark({ left: 20, top: 740, width: 350, height: 62 }, { w: 390, h: 844 }, { w: 358, h: 190 });
  assert.equal(p.side, 'above');
  assert.equal(p.left, 16);
  assert.ok(p.top + 190 <= 740);
});

test('the mark: count, title, one line, Skip, Back and Next (the one filled button), Done at the end', () => {
  const first = G.markHtml({ title: 'Search everything', text: 'Find it.' }, 0, 5, deps);
  assert.match(first, /1 of 5/);
  assert.match(first, /<h2 id="v2-tour-t">Search everything<\/h2>/);
  assert.match(first, /<p id="v2-tour-d">Find it\.<\/p>/);
  assert.doesNotMatch(first, /data-back/);
  assert.equal((first.match(/btn-primary/g) || []).length, 1);
  const mid = G.markHtml({ title: 'T', text: 'x' }, 2, 5, deps);
  assert.match(mid, /data-skip>Skip<.*data-back>Back<.*data-next>Next</s);
  assert.match(G.markHtml({ title: 'T', text: 'x' }, 4, 5, deps), /data-next>Done</);
});

test('the tour is a labelled modal dialog with a keyboard and no motion of its own under reduced motion', () => {
  const src = read('src/astro/admin-v2/guide.js');
  assert.match(src, /setAttribute\('role', 'dialog'\)/);
  assert.match(src, /setAttribute\('aria-modal', 'true'\)/);
  assert.match(src, /aria-labelledby', 'v2-tour-t'/);
  assert.match(src, /aria-describedby', 'v2-tour-d'/);
  for (const k of ['Escape', 'ArrowRight', 'ArrowLeft', 'Tab']) assert.ok(src.includes(`'${k}'`), k);
  for (const [, name] of src.matchAll(/icon\('([a-z-]+)'/g)) assert.ok(ICON_NAMES.includes(name), name);
  assert.doesNotMatch(src, /\bimport\s/, 'a plain module with no imports');
  const css = read('src/styles/admin-v2.css');
  assert.match(css, /prefers-reduced-motion: no-preference\) \{ \.v2-tour/);
  // 44 px targets for every guide and tour button; no raw colours
  assert.match(css, /\.v2-gd-b, \.v2-tour-b \{ min-height: 44px; min-width: 44px;/);
  const part = css.slice(css.indexOf('first-run guide'));
  assert.doesNotMatch(part, /#[0-9a-fA-F]{3,8}\b|rgba?\(\s*\d/);
});

test('the new Admin: the checklist is the kit group of rows, and no step opens the old Admin (first-run test)', () => {
  const v3href = (p, h) => `/admin-v3/${p}?mock=1&as=owner${h}`;
  const m = vm({ href: v3href, setup: { ...NEW_ORG, homeZone: 'Asia/Kolkata' } });
  const by = Object.fromEntries(m.steps.map((s) => [s.key, s.href]));
  assert.equal(by.cohort, '/admin-v3/settings?mock=1&as=owner#cohort-new', 'the New cohort sheet in Settings');
  assert.equal(by.form, '/forms/?mock=1', 'the Suite Forms page');
  for (const s of m.steps) assert.doesNotMatch(s.href, /\/admin-v2\//, s.key);
  assert.equal(m.steps.find((s) => s.key === 'cohort').where, 'Settings');
  assert.equal(vm({ href: (p, h) => `/admin-v3/${p}${h}` }).steps.find((s) => s.key === 'form').href, '/forms/', 'the live site: no sample word');
  const html = G.guideCardHtml(m, deps);
  assert.match(html, /<ul class="ax-group gd-list">/);
  assert.equal([...html.matchAll(/<li class="ax-row plain gd-r[^"]*"><a class="ax-rowlink" href="[^"]+" data-step="[a-z]+">/g)].length, 6);
  // the title and its line are separate blocks, so the words never run together ("zoneIn Settings")
  assert.match(html, /<div><b>Set the home time zone<\/b><p>Done<\/p><\/div>/);
  assert.match(html, /<b>Add your team<\/b><p>In Team<\/p>/);
  assert.match(html, /1 of 6 done/);
  assert.doesNotMatch(html, /p-button-primary/, 'no filled button on the card');
  assert.equal((html.match(/<button/g) || []).length, 2);
  // the v3 Today stylesheet draws the checklist
  const css = read('src/astro/admin-v3/today.css');
  for (const sel of ['.gd-list', '.gd-c', '.gd-r.done .gd-c', '.gd-foot', '.gd-acts']) assert.ok(css.includes(sel), sel);
});

test('the services step says the same words as the Setup assistant', () => {
  assert.equal(G.GUIDE_STEPS.find((s) => s.key === 'connect').label, G.CONNECT_LABEL);
  assert.ok(read('src/astro/admin-v3/setup.view.js').includes('CONNECT_LABEL'), 'setup.view.js uses the same label');
  assert.equal(G.fromData('connect', { setup: { connectors: { calendar: 'connected', slack: 'connected', mail: 'needed' } } }), null, 'the mail sender too, when the record says');
});
