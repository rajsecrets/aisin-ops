// The new Admin (v3), Apps: the page's view, its review mode, and the Apps group in the menu (shell.views.js).
// The plan these check against: docs/build/ADMIN-V3-APPS-PLAN.md.
//   node --test web/src/astro/admin-v3/apps.view.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { MOCK_PEOPLE } from '../admin-v2/shell.mock.js';
import { esc } from '../../static/esc.js';
import * as limits from '../../../../shared/schemas/cohort-limits.js';
import { boot } from './apps.client.js';
import * as V from './apps.view.js';
import { V3_PAGES } from './pages.js';
import * as S from './shell.views.js';

V.useEscape(esc);
const here = (f) => new URL(f, import.meta.url);
const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`); // en and em dash, by code so this file has none
const deps = { esc, limits };
const model = (over = {}) => ({
  review: {}, base: '/', active: 'today', me: MOCK_PEOPLE.owner, cohort: { id: 'mock-cohort-2', name: 'Cohort 2' },
  cohorts: [{ id: 'mock-cohort-2', name: 'Cohort 2' }], badges: {}, ...over,
});
const count = (html, re) => (html.match(re) || []).length;

// ---------- the list ----------

test('The list: Docs, Forms, Email and Slides are live, Meet is coming, the five candidates wait', () => {
  const by = (stage) => S.APPS.filter((a) => a.stage === stage).map((a) => a.key);
  assert.deepEqual(by('live'), ['docs', 'forms', 'email', 'slides']);
  assert.deepEqual(S.APPS.filter((a) => a.inside).map((a) => a.key), ['email'], 'only Email is a page of the Admin itself');
  assert.deepEqual(by('coming'), ['meet']);
  assert.deepEqual(by('candidate'), ['library', 'projects', 'advising', 'people', 'groupkit']);
  assert.equal(S.APPS.length, 10);
  for (const a of S.APPS) {
    assert.ok(Object.isFrozen(a), a.key);
    assert.ok(a.name && a.line, a.key);
    assert.ok(a.line.split(' ').length <= 8, `${a.key}: one short line`);
    assert.equal(!!a.href, a.stage === 'live', `${a.key}: only a live app has an address`);
  }
});

test('The list: a live app is a page that exists in this repo', () => {
  const page = { '/docs': '../pages/docs.astro', '/forms/': '../pages/forms/index.astro', '/admin-v3/inbox': '../pages/admin-v3/inbox.astro', '/slides/': '../pages/slides/index.astro' };
  for (const a of S.APPS.filter(S.isLive)) {
    assert.ok(page[a.href], `${a.key}: ${a.href} is a known page`);
    assert.ok(existsSync(here(page[a.href])), `${a.key}: ${page[a.href]} exists`);
  }
});

test('The list: an address is always a path of this site, and only a live app has one', () => {
  assert.equal(S.appHref(S.APPS[0], false), '/docs');
  assert.equal(S.appHref(S.APPS[0], true), '/docs?mock=1');
  assert.equal(S.appHref(S.APPS[1], true), '/forms/?mock=1');
  assert.equal(S.appHref(S.APPS.find((a) => a.key === 'meet'), false), '');
  for (const href of ['//evil.example', 'https://evil.example', 'javascript:alert(1)', '/\\evil.example', '', undefined]) {
    const a = { key: 'x', name: 'X', line: 'x', stage: 'live', href };
    assert.equal(S.isLive(a), false, String(href));
    assert.equal(S.appHref(a, false), '', String(href));
  }
  assert.equal(S.isLive(null), false);
});

// ---------- the page ----------

test('Suite page: one group, five rows, live apps first as links, then Coming as a quiet word', () => {
  const vm = V.appsVm();
  assert.deepEqual(vm.rows.map((r) => r.key), ['docs', 'forms', 'email', 'slides', 'meet']);
  const html = V.renderApps(vm);
  assert.equal(count(html, /class="ax-group"/g), 1);
  assert.equal(count(html, /<li class="ax-row"/g), 5);
  assert.equal(count(html, /<a /g), 4);
  // Email is a page of the Admin: the same tab, so no target and no "new tab" words
  assert.match(html, /<a class="ax-rowlink" href="\/admin-v3\/inbox" data-app="email" data-ctx="row">.*?<b>Email<\/b><p>Every letter, reminder and reply, in one inbox<\/p>/);
  assert.match(html, /<a class="ax-rowlink" href="\/docs" data-app="docs" data-ctx="row">/);
  assert.match(html, /<a class="ax-rowlink" href="\/forms\/" data-app="forms" data-ctx="row">/);
  // the three live apps are pages of the Admin now: no row opens a new tab
  assert.doesNotMatch(html, /target=|rel="noopener"|new tab/i);
  assert.match(html, /<b>Docs<\/b><p>Class docs your groups write together<\/p>/);
  assert.match(html, /<li class="ax-row" data-app="meet">.*?<b>Meet<\/b><p>Find a time that suits everyone<\/p><\/div><span class="ax-end">Coming<\/span><\/li>/);
  assert.match(html, /<a class="ax-rowlink" href="\/slides\/" data-app="slides" data-ctx="row">/);
  assert.equal(count(html, />Coming</g), 1);
  assert.ok(html.indexOf('Forms') < html.indexOf('>Email<') && html.indexOf('>Email<') < html.indexOf('Meet'), 'live before coming');
});

test('Apps page: the candidates are not drawn, and no row is a dead link', () => {
  const html = V.renderApps(V.appsVm());
  for (const name of ['Library', 'Projects', 'Advising', 'People', 'Group kit']) assert.doesNotMatch(html, new RegExp(`>${name}<`));
  assert.doesNotMatch(html, /href=""|href="#"/);
});

test('Suite page: minimal. One heading, every row has an icon and two lines, no button, no crimson, no old Admin', () => {
  const html = V.renderApps(V.appsVm());
  assert.equal(count(html, /<h1 /g), 1);
  assert.match(html, /<h1 class="vh" id="ax-apps-t">Suite<\/h1>/);
  assert.match(html, /<ul class="ax-group" aria-labelledby="ax-apps-t">/);
  assert.equal(count(html, /<i class="ax-apps-ic"><svg class="ax-ic"[^>]*>.+?<\/svg><\/i>/g), 5);
  assert.equal(count(html, /<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><\/svg>/g), 0, 'no empty icon');
  assert.equal(count(html, /<p>/g), 5);
  assert.doesNotMatch(html, /<button|<h2|ax-t"|ax-live|ax-gh|style=/);
  assert.doesNotMatch(html, /admin-v2/);
  assert.equal(count(html, /Opens in a new tab/gi), 0);
  const css = readFileSync(here('./apps.css'), 'utf8');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b|rgb\(|--aisin/, 'apps.css adds no colour');
  assert.doesNotMatch(css, /font-weight|font-size/, 'apps.css adds no text size or weight');
});

test('Apps page: review mode opens each app in its own sample', () => {
  const html = V.renderApps(V.appsVm({ mock: true }));
  assert.match(html, /href="\/docs\?mock=1"/);
  assert.match(html, /href="\/forms\/\?mock=1"/);
  assert.match(html, /href="\/admin-v3\/inbox\?mock=1"/);
  assert.match(html, /href="\/slides\/\?mock=1"/);
  assert.equal(count(html, /mock=1/g), 4);
  assert.doesNotMatch(V.renderApps(V.appsVm({ mock: false })), /mock/);
});

test('Apps page: every value is escaped, a bad address is never drawn, and an empty list says so', () => {
  const list = [
    { key: 'docs', name: '<img src=x onerror=alert(1)>', line: '"><b>x</b>', stage: 'live', href: '/docs' },
    { key: 'forms', name: 'Bad', line: 'x', stage: 'live', href: 'javascript:alert(1)' },
    { key: 'meet"><i>', name: 'Meet', line: 'x', stage: 'coming' },
  ];
  const vm = V.appsVm({ list });
  assert.deepEqual(vm.rows.map((r) => r.name), ['<img src=x onerror=alert(1)>', 'Meet']);
  const html = V.renderApps(vm);
  assert.doesNotMatch(html, /<img|<b>x<\/b>|javascript:|"><i>/);
  assert.match(V.renderApps({ rows: [] }), /<p class="ax-group ax-empty">No apps yet<\/p>/);
  assert.match(V.renderApps(V.appsVm({ list: [] })), /No apps yet/);
});

test('Apps page: the view needs esc() from src/static/esc.js', () => {
  assert.throws(() => V.useEscape((s) => s), /useEscape needs esc/);
  V.useEscape(esc);
});

test('Apps page: no em or en dashes in anything drawn or written', () => {
  const drawn = V.renderApps(V.appsVm()) + V.renderApps(V.appsVm({ mock: true })) + S.sidebarHtml(model(), deps);
  assert.doesNotMatch(drawn, DASHES);
  for (const f of ['./apps.view.js', './apps.client.js', './apps.css', './apps.astro', '../pages/admin-v3/apps.astro', '../../../../docs/build/ADMIN-V3-APPS-PLAN.md']) {
    assert.doesNotMatch(readFileSync(here(f), 'utf8'), DASHES, f);
  }
});

// ---------- the browser part (review mode only) ----------

function fakePage(shell) {
  const root = { innerHTML: 'built' };
  const on = {};
  const doc = { getElementById: (id) => (id === 'apps-v3' ? root : null), addEventListener: (t, fn) => (on[t] = fn) };
  return { root, on, doc, win: { aisinShell: shell } };
}

test('Browser part: outside review mode the built page is left alone', () => {
  const p = fakePage(undefined);
  boot({ esc, doc: p.doc, win: p.win });
  assert.equal(p.root.innerHTML, 'built');
  p.on['v2:ready']({ detail: { mock: false } });
  assert.equal(p.root.innerHTML, 'built');
});

test('Browser part: in review mode the links are drawn again with the sample switch, once', () => {
  const late = fakePage(undefined);
  boot({ esc, doc: late.doc, win: late.win });
  late.on['v2:ready']({ detail: { mock: true } });
  assert.match(late.root.innerHTML, /href="\/docs\?mock=1"/);
  late.root.innerHTML = 'kept';
  late.on['v2:ready']({ detail: { mock: true } });
  assert.equal(late.root.innerHTML, 'kept');
  const early = fakePage({ mock: true });
  boot({ esc, doc: early.doc, win: early.win });
  assert.match(early.root.innerHTML, /href="\/forms\/\?mock=1"/);
});

test('Browser part: a page without the list does nothing', () => {
  assert.doesNotThrow(() => boot({ esc, doc: { getElementById: () => null, addEventListener() {} }, win: {} }));
});

// ---------- the menu ----------

test('Menu: two levels. The parts are Home, the cohort, Hackathons and Suite; only the open part shows its pages', () => {
  const html = S.sidebarHtml(model(), deps);
  assert.deepEqual([...html.matchAll(/class="ax-pc[^"]*"[^>]*data-part="([a-z]+)"/g)].map((x) => x[1]), ['home', 'cohort', 'hackathons', 'advising', 'projects', 'suite']);
  assert.deepEqual(S.PARTS.map((p) => p.id), ['home', 'cohort', 'hackathons', 'advising', 'projects', 'suite']);
  // the open part is marked once, and it is the only list not hidden
  assert.equal(count(html, /class="ax-pc on"/g), 1);
  // 6c: the open space is the ink pill with its icon filled, and a chevron says its pages are open below
  assert.match(html, /<a class="ax-pc on" href="[^"]*today[^"]*" data-part="home" aria-current="true"><svg class="ax-ic ax-ic-fill ax-si"[^>]*>.*?<\/svg><span class="ax-pt">Home<\/span><svg class="ax-ic ax-chev"[^>]*>.*?<\/svg><\/a>/);
  assert.match(html, /<div class="ax-part" data-part="home">/);
  assert.match(html, /<div class="ax-part ax-flow" data-part="cohort" hidden>/, 'only the cohort steps are a flow with a guide line');
  assert.match(html, /<div class="ax-part" data-part="suite" hidden>/);
  // the cohort part carries the cohort's name; Suite opens Docs, its first app
  assert.match(html, /data-part="cohort"><svg[^>]*>.*?<\/svg><span class="ax-pt">Cohort 2<\/span>/);
  assert.match(html, /<a class="ax-pc" href="\/docs\?cohort=mock-cohort-2" data-part="suite"><svg[^>]*>.*?<\/svg><span class="ax-pt">Suite<\/span>/);
  // inside Suite: Docs, Forms (their own tabs), then Email, which is the inbox page as a section row
  const suite = html.slice(html.indexOf('data-part="suite" hidden>'));
  assert.ok(suite.indexOf('data-app="docs"') < suite.indexOf('data-app="forms"') && suite.indexOf('data-app="forms"') < suite.indexOf('data-key="inbox"'));
  assert.match(suite, /<a class="p-sidebar-row v2-nv" href="[^"]*\/inbox[^"]*" data-key="inbox"><span class="ax-dot" aria-hidden="true"><\/span><span class="ax-l">Email<\/span>/);
  assert.deepEqual([...html.matchAll(/data-app="([a-z]+)"/g)].map((x) => x[1]), ['docs', 'forms', 'slides']);
  assert.match(html, /<a class="p-sidebar-row v2-nv" href="\/docs" data-app="docs"><span class="ax-dot" aria-hidden="true"><\/span><span class="ax-l">Docs<\/span>/, 'pages carry no icon in 6c');
  assert.match(html, /<span class="ax-l">Forms<\/span><\/a>/);
  assert.doesNotMatch(html, /target=|rel="noopener"|opens in a new tab/i, 'Docs and Forms open in the same tab');
  // Library is a cohort page now (a row under Classes), no longer a suite candidate
  assert.doesNotMatch(html, />Inbox<|>Apps<|>Organisation<|Meet|Coming/);
});

test('Menu: a page opens its own part, and Settings opens none and has no row', () => {
  const partOf = { today: 'home', people: 'home', applications: 'cohort', decisions: 'cohort', groups: 'cohort', sessions: 'cohort', feedback: 'cohort', certificates: 'cohort', inbox: 'suite', apps: 'suite', hackathons: 'hackathons', advising: 'advising', projects: 'projects', settings: '', team: '', orgs: '', analytics: '' };
  for (const [page, part] of Object.entries(partOf)) {
    assert.equal(S.partOf(page), part, page);
    const html = S.sidebarHtml(model({ active: page }), deps);
    assert.equal(count(html, /class="ax-pc on"/g), part ? 1 : 0, page);
    // Hackathons is one page: its cell is the page, and no list is drawn under it
    assert.equal(count(html, /<div class="ax-part( ax-flow)?" data-part="[a-z]+">/g), part && part !== 'hackathons' && part !== 'advising' && part !== 'projects' ? 1 : 0, `${page}: one open list, or none`);
    if (part) assert.match(html, new RegExp(`class="ax-pc on"[^>]*data-part="${part}"`), page);
    // the person at the foot is the one thing marked on Settings and the pages reached from it
    assert.equal(/class="ax-who on"/.test(html), !part, page);
  }
  assert.doesNotMatch(S.sidebarHtml(model({ active: 'settings' }), deps), /data-key="settings"/, 'Settings is in the person\'s menu, not a row');
});

test('Menu: a closed part shows the sum of what waits inside it; the open part shows counts on its rows only', () => {
  const badges = { today: { n: 4, urgent: true }, sessions: { n: 1, urgent: true }, applications: { n: 2, urgent: true }, feedback: { n: 9, urgent: false }, inbox: { n: 3, urgent: true } };
  const home = S.sidebarHtml(model({ badges }), deps);
  assert.doesNotMatch(home.slice(home.indexOf('data-part="home"'), home.indexOf('</a>', home.indexOf('data-part="home"'))), /ax-pn/, 'the open part has no number of its own');
  assert.match(home, /data-part="cohort"><svg[^>]*>.*?<\/svg><span class="ax-pt">Cohort 2<\/span><span class="ax-pn"><span aria-hidden="true">3<\/span><span class="vh">, 3 waiting<\/span><\/span>/);
  assert.match(home, /data-part="suite"><svg[^>]*>.*?<\/svg><span class="ax-pt">Suite<\/span><span class="ax-pn"><span aria-hidden="true">3<\/span>/);
  const cohort = S.sidebarHtml(model({ active: 'sessions', badges }), deps);
  assert.match(cohort, /data-part="home"><svg[^>]*>.*?<\/svg><span class="ax-pt">Home<\/span><span class="ax-pn"><span aria-hidden="true">4<\/span>/);
  assert.match(S.sidebarHtml(model(), deps), /<span class="ax-pn"><\/span>/, 'nothing waiting: an empty slot, not a zero');
});

test('Menu: the open cohort part is the cohort switch when there is more than one cohort', () => {
  const two = { cohorts: [{ id: 'mock-cohort-2', name: 'Cohort 2' }, { id: 'c3', name: 'Cohort 3' }] };
  const open = S.sidebarHtml(model({ active: 'groups', ...two }), deps);
  assert.match(open, /<button type="button" class="ax-pc on" id="v2-swb" data-part="cohort" aria-haspopup="dialog" aria-expanded="false" aria-controls="v2-sw"><svg class="ax-ic ax-ic-fill ax-si"[^>]*>.*?<\/svg><span class="ax-pt">Cohort 2<\/span><svg[^>]*>.+?<\/svg><span class="vh">, change cohort<\/span><\/button>/);
  assert.doesNotMatch(S.sidebarHtml(model({ active: 'today', ...two }), deps), /id="v2-swb"/, 'a closed part is a link to the part, not the switch');
  assert.doesNotMatch(S.sidebarHtml(model({ active: 'groups' }), deps), /id="v2-swb"/, 'one cohort: nothing to switch');
});

test('Menu: the cohort pages wear a step mark that follows the cohort status, and say it in words', () => {
  const cases = {
    Planning: { now: '', done: [] },
    'Applications open': { now: 'applications', done: [] },
    Reviewing: { now: 'applications', done: [] },
    Onboarding: { now: 'groups', done: ['applications'] },
    Running: { now: 'sessions', done: ['applications', 'groups'] },
    Closing: { now: 'feedback', done: ['applications', 'groups', 'sessions', 'library'] },
    Closed: { now: '', done: ['applications', 'groups', 'sessions', 'library', 'feedback', 'certificates'] },
    Archived: { now: '', done: ['applications', 'groups', 'sessions', 'library', 'feedback', 'certificates'] },
    'a word nobody knows': { now: '', done: [] },
  };
  for (const [status, want] of Object.entries(cases)) assert.deepEqual(S.stepsOf(status), want, status);
  assert.deepEqual(S.stepsOf(undefined), { now: '', done: [] });
  const html = S.sidebarHtml(model({ active: 'groups', cohort: { id: 'mock-cohort-2', name: 'Cohort 2', status: 'Running' } }), deps);
  const mark = (key) => html.match(new RegExp(`data-key="${key}"[^>]*><span class="ax-dot ([a-z]+)"`))?.[1];
  assert.deepEqual(['applications', 'groups', 'sessions', 'feedback', 'certificates'].map(mark), ['done', 'done', 'now', 'later', 'later']);
  assert.match(html, /data-key="applications"[^>]*>.*?<span class="ax-l">Applications<\/span><span class="vh">, done<\/span>/);
  assert.match(html, /data-key="sessions"[^>]*>.*?<span class="ax-l">Classes<\/span><span class="vh">, the cohort is here<\/span>/);
  // the page that is open is still the one selected row: where the cohort stands is a quieter, separate fact
  assert.equal(count(html, /p-selected/g), 1);
  assert.match(html, /p-sidebar-row v2-nv p-selected"[^>]*data-key="groups"/);
  // pages outside the cohort carry an empty slot (no dot), and a cohort with no known status marks nothing
  assert.match(html, /data-key="today"[^>]*><span class="ax-dot" aria-hidden="true"><\/span>/);
  assert.doesNotMatch(S.sidebarHtml(model({ active: 'groups' }), deps), /ax-dot (done|now|later)/);
  const css = readFileSync(here('../../styles/admin-v3.css'), 'utf8');
  const dots = css.slice(css.indexOf('.ax-dot {'), css.indexOf('.ax-foot {'));
  assert.doesNotMatch(dots.replace(/\.ax-body \.ax-side \.ax-nav \.p-sidebar-row \.p-sidebar-detail[^}]*\}/, ''), /--aisin|#9B1C2E/i, 'the step dots are grey: crimson stays for what needs you');
});

test('Menu: the hooks the shell wires to are all still there', () => {
  const html = S.sidebarHtml(model({ badges: { today: { n: 4, urgent: true } } }), deps);
  for (const id of ['v2-qb', 'v2-meb']) assert.equal(count(html, new RegExp(`id="${id}"`, 'g')), 1, id);
  // every section row is in the page (hidden parts too), so the shell can paint the counts onto them
  assert.deepEqual([...html.matchAll(/data-key="([a-z]+)"/g)].map((x) => x[1]), ['today', 'people', 'impact', 'applications', 'groups', 'sessions', 'library', 'feedback', 'certificates', 'inbox', 'calendar']);
  assert.match(html, /class="p-sidebar-detail v2-n"><span aria-hidden="true">4/);
  assert.match(S.topbarHtml(model(), deps), /id="v2-pqb"/);
  assert.deepEqual(Object.keys(S.VIEWS).sort(), ['appbarHtml', 'badgeHtml', 'meSheetHtml', 'sidebarHtml', 'tabbarHtml', 'topbarHtml']);
  // the layout paints the remembered menu and the part counts by these names
  const layout = readFileSync(here('../layouts/AdminApple.astro'), 'utf8');
  assert.match(layout, /partOf\(root\.dataset\.active\)/);
  assert.match(layout, /\.ax-pc\[data-part\]:not\(\.on\) \.ax-pn/);
});

test('Menu: an app row is never a section row, so the shell patches no badge onto it and no row is selected', () => {
  const html = S.sidebarHtml(model({ active: 'apps', badges: { docs: { n: 3, urgent: true }, forms: { n: 2, urgent: true } } }), deps);
  for (const row of html.match(/<a class="p-sidebar-row[^>]*data-app="[a-z]+"[^>]*>.*?<\/a>/g)) {
    assert.doesNotMatch(row, /data-key|v2-n"|p-selected|aria-current/);
  }
  assert.doesNotMatch(html, /p-selected/);
});

test('Menu: Hackathons is a part with one page: one click, the word once, and the page exists', () => {
  const html = S.sidebarHtml(model(), deps);
  assert.match(html, /<a class="ax-pc" href="\/admin-v3\/hackathons\?cohort=mock-cohort-2" data-part="hackathons"><svg[^>]*>.*?<\/svg><span class="ax-pt">Hackathons<\/span>/);
  const open = S.sidebarHtml(model({ active: 'hackathons' }), deps);
  assert.match(open, /<a class="ax-pc on" href="\/admin-v3\/hackathons\?cohort=mock-cohort-2" data-part="hackathons" aria-current="page">/);
  assert.equal(count(open, />Hackathons</g), 1, 'the word is said once');
  assert.doesNotMatch(open, /data-part="hackathons"( hidden)?>\s*<a class="p-sidebar-row/, 'no row repeats the cell');
  assert.ok(V3_PAGES.includes('hackathons'));
  assert.ok(existsSync(here('../pages/admin-v3/hackathons.astro')));
  const page = readFileSync(here('../pages/admin-v3/hackathons.astro'), 'utf8');
  assert.match(page, /active="hackathons" heading="Hackathons"/);
  assert.match(page, /Nothing here yet/);
  assert.doesNotMatch(page, DASHES);
});

test('Menu: the Suite part opens Docs, its first app (M7: the sidebar is the list, no Suite page beside it)', () => {
  const html = S.sidebarHtml(model(), deps);
  assert.match(html, /<a class="ax-pc" href="\/docs\?cohort=mock-cohort-2" data-part="suite">/);
  assert.match(S.sidebarHtml(model({ active: 'apps' }), deps), /<a class="ax-pc on" href="\/docs\?cohort=mock-cohort-2" data-part="suite" aria-current="true">/);
  assert.equal(S.suiteHref({ mock: true }, null), '/docs?mock=1&as=owner', 'in the sample, Docs opens as the same team member, with the sidebar');
  assert.equal(S.suiteHref({}, null), '/docs');
  assert.equal(S.appsHomeHref({}, null), '/admin-v3/apps');
  assert.equal(S.appsHomeHref(undefined, undefined), '/admin-v3/apps');
  assert.ok(V3_PAGES.includes('apps'));
  assert.ok(existsSync(here('../pages/admin-v3/apps.astro')));
});

test('The person\'s menu: Settings is its first line, only for people who may open it', () => {
  const d = { ...deps, icon: (n) => `<i data-icon="${n}"></i>` };
  const m = { ...model(), mac: false };
  const html = S.meSheetHtml(m, d);
  assert.match(html, /<ul class="v2-menu"><li><a class="v2-mi" href="[^"]*settings[^"]*" data-key="settings"><i data-icon="sliders-horizontal"><\/i><span>Settings<\/span><\/a><\/li>/);
  assert.equal(count(html, />Settings</g), 1);
  assert.match(S.meSheetHtml({ ...m, active: 'settings' }, d), /data-key="settings" aria-current="page"/);
  assert.match(S.meSheetHtml({ ...m, active: 'team' }, d), /data-key="settings" aria-current="page"/);
  assert.doesNotMatch(S.meSheetHtml({ ...m, me: MOCK_PEOPLE.operator }, d), /data-key="settings"/);
  // the icon name must be one the shell has: a wrong name stops the whole frame from drawing
  assert.match(readFileSync(here('../admin-v2/shell.js'), 'utf8'), /key: 'settings', label: 'Settings', icon: 'sliders-horizontal'/);
});

test('Menu: review mode keeps the sample, for the Suite cell and for each app', () => {
  const html = S.sidebarHtml(model({ review: { mock: true, as: 'owner' } }), deps);
  assert.match(html, /<a class="ax-pc" href="\/docs\?mock=1&amp;as=owner&amp;cohort=mock-cohort-2" data-part="suite">/, 'the Suite cell opens Docs as the same sample person');
  assert.match(html, /href="\/docs\?mock=1"/);
  assert.match(html, /href="\/forms\/\?mock=1"/);
});

test('Menu: Docs and Forms follow their own power, like every other row (audit ROLES 13)', () => {
  const rows = (me) => S.sidebarHtml(model({ me }), deps);
  const owner = rows(MOCK_PEOPLE.owner);
  assert.match(owner, /data-app="docs"/);
  assert.match(owner, /data-app="forms"/);
  // the sample operator holds neither the Docs nor the Forms power: no row for them; the Suite part holds only the
  // Calendar, which is for the whole team (night task 8)
  const op = rows(MOCK_PEOPLE.operator);
  assert.doesNotMatch(op, /data-app="docs"/);
  assert.doesNotMatch(op, /data-app="forms"/);
  assert.match(op, /data-part="suite"[\s\S]*data-key="calendar"/);
  // Docs is read in the chosen cohort, Forms in the all cohorts grant (NAV scope), as navFor decides
  const only = (power) => rows({ ...MOCK_PEOPLE.operator, powers: power === 'forms' ? { '*': ['forms'] } : { 'mock-cohort-2': [power] } });
  assert.match(only('docs'), /data-app="docs"/);
  assert.doesNotMatch(only('docs'), /data-app="forms"/);
  assert.match(only('forms'), /data-app="forms"/);
  assert.doesNotMatch(only('forms'), /data-app="docs"/);
  // the same rule through the one list both the menu and the page read
  assert.match(S.appsGroupHtml(model(), deps), /data-app="docs"/); // no list given: every live app
  assert.doesNotMatch(S.appsGroupHtml(model(), deps, new Set()), /data-app="docs"/);
});

test('Menu: the group never links into the old Admin', () => {
  const none = S.sidebarHtml(model({ cohort: null, cohorts: [] }), deps);
  assert.match(none, /data-app="docs"/);
  assert.match(none, /<a class="ax-pc" href="\/docs" data-part="suite">/);
  // (the section rows are the shell's own: in a test no v3 page list is set, so only the Apps group is checked here)
  for (const m of [model(), model({ me: MOCK_PEOPLE.operator }), model({ cohort: null, cohorts: [] }), model({ review: { mock: true } })]) {
    assert.doesNotMatch(S.appsGroupHtml(m, deps), /admin-v2/);
  }
});

// ---------- suite step 1: the Docs and Forms rows are same tab links and the row of the page is selected ----------

test('Menu: the Docs and Forms rows are plain links; on a page of the app the row is selected, once, with aria-current', () => {
  const cases = [
    ['/docs', 'docs'], ['/docs/doc', 'docs'], ['/docs/s_a1', 'docs'], ['/docs.html', 'docs'], ['/docs/', 'docs'],
    ['/forms/', 'forms'], ['/forms', 'forms'], ['/forms/build', 'forms'], ['/forms/results.html', 'forms'], ['/forms/index.html', 'forms'],
    ['/admin-v3/apps', null], ['/admin-v3/inbox', null], ['/docsx', null], ['/formsy/a', null], ['/', null], ['', null],
  ];
  for (const [path, want] of cases) {
    const html = S.sidebarHtml(model({ active: 'apps', path }), deps);
    const picked = [...html.matchAll(/<a class="p-sidebar-row v2-nv p-selected" href="[^"]*" data-app="([a-z]+)" aria-current="page">/g)].map((x) => x[1]);
    assert.deepEqual(picked, want ? [want] : [], path);
    assert.equal(count(html, /data-app="[a-z]+"[^>]*aria-current/g), want ? 1 : 0, path);
    assert.doesNotMatch(html, /data-app="[a-z]+"[^>]*target=/, path);
  }
  // the Suite part is the open part on those pages
  assert.match(S.sidebarHtml(model({ active: 'apps', path: '/docs/doc' }), deps), /class="ax-pc on"[^>]*data-part="suite"/);
});

test('appHere: a prefix of the path by whole segments only, with the query and the .html ignored', () => {
  const docs = S.APPS.find((a) => a.key === 'docs');
  const forms = S.APPS.find((a) => a.key === 'forms');
  assert.equal(S.appHere(docs, '/docs?mock=1'), true);
  assert.equal(S.appHere(docs, '/docs/doc?id=x&mock=1'), true);
  assert.equal(S.appHere(docs, '/docs-old'), false);
  assert.equal(S.appHere(forms, '/forms'), true);
  assert.equal(S.appHere(forms, '/forms/answer?f=1'), true);
  assert.equal(S.appHere(forms, '/docs'), false);
  assert.equal(S.appHere(null, '/docs'), false);
  assert.equal(S.appHere({ href: '' }, '/docs'), false);
  assert.equal(S.appHere(docs, undefined), false);
  assert.equal(S.appHere(docs, '/DOCS'), false, 'paths are case sensitive');
});

test('Menu: a hostile app name or path cannot reach the row as markup', () => {
  const html = S.sidebarHtml(model({ active: 'apps', path: '/docs/"><img src=x onerror=1>' }), deps);
  // the only picture in the sidebar is our own logo at the foot; the hostile path never becomes one
  assert.deepEqual(html.match(/<img[^>]*>/g), ['<img class="ax-flogo" src="/logo/horizontal.svg" alt="AI Safety India" width="120" height="24">']);
  assert.doesNotMatch(html, /<img src=x|onerror=1>/);
});
