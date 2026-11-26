// Admin shell v2 (T05): the model and the markup of src/astro/admin-v2/shell.js, its sample data and its icons, plus
// static checks of the layout and the stylesheet.   node --test src/astro/admin-v2/shell.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import * as limits from '../../../../shared/schemas/cohort-limits.js';
import * as settings from '../../../../shared/settings.js';
import * as time from '../../../../shared/time.js';
import { esc } from '../../static/esc.js';
import * as S from './shell.js';
import { ICON_NAMES, icon } from './shell.icons.js';
import { MOCK_PEOPLE, mockCohorts, mockSource } from './shell.mock.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..', '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const deps = { esc, time, settings, limits, icon };
const ZONE = 'Asia/Kolkata';
const NOW = Date.now();
const cohorts = mockCohorts(NOW, ZONE, time);
const model = (over = {}) => {
  const m = {
    review: S.readReview('?mock=1', 'localhost'),
    base: '../',
    active: 'today',
    me: MOCK_PEOPLE.owner,
    cohorts: S.sortCohorts(cohorts),
    cohort: cohorts.find((c) => c.id === 'mock-cohort-2'),
    badges: { today: { n: 4, urgent: true }, people: { n: 49 } },
    zoneInfo: { show: true, mine: false, homeLabel: 'IST', zone: ZONE },
    ctx: { now: NOW, zone: ZONE, time, settings },
    ...over,
  };
  return m;
};

test('the sections in the law 17 order: the sidebar rows, then More', () => {
  assert.deepEqual(
    S.NAV.map((n) => n.label),
    ['Today', 'People', 'Times and groups', 'Sessions', 'Feedback', 'Forms', 'Applications', 'Inbox', 'Analytics', 'Certificates', 'Organisations', 'Cohorts', 'Docs', 'Growth', 'Settings'],
  );
  for (const n of S.NAV) for (const p of n.powers || []) assert.ok(limits.OPERATOR.powers.includes(p), `${n.key}: ${p} is a real power`);
});

test('every icon the shell names exists', () => {
  for (const n of S.NAV) assert.ok(ICON_NAMES.includes(n.icon), n.icon);
  const src = read('src/astro/admin-v2/shell.js');
  for (const [, name] of src.matchAll(/icon\('([a-z-]+)'/g)) assert.ok(ICON_NAMES.includes(name), name);
  assert.throws(() => icon('nope'), RangeError);
  assert.match(icon('sun'), /^<svg class="i"[^>]*aria-hidden="true"/);
});

test('an admin sees every section; operators only what their powers open', () => {
  assert.deepEqual(
    S.navFor(MOCK_PEOPLE.owner, 'mock-cohort-2', limits).map((n) => n.key),
    S.NAV_KEYS,
  );
  assert.deepEqual(
    S.navFor(MOCK_PEOPLE.operator, 'mock-cohort-2', limits).map((n) => n.key),
    ['today', 'groups', 'sessions', 'feedback'],
  );
  // People needs See people (peopleView, A1), which no other power gives and no preset turns on
  const seer = { ...MOCK_PEOPLE.operator, powers: { 'mock-cohort-2': [...MOCK_PEOPLE.operator.powers['mock-cohort-2'], 'peopleView'] } };
  assert.deepEqual(
    S.navFor(seer, 'mock-cohort-2', limits).map((n) => n.key),
    ['today', 'people', 'groups', 'sessions', 'feedback'],
  );
  assert.ok(limits.OPERATOR.offByDefault.includes('peopleView'));
  assert.deepEqual(S.NAV.find((n) => n.key === 'people').powers, ['peopleView']);
  // in another cohort only the all-cohorts grant counts (reports opens Feedback)
  assert.deepEqual(
    S.navFor(MOCK_PEOPLE.operator, 'mock-cohort-3', limits).map((n) => n.key),
    ['today', 'feedback'],
  );
  assert.deepEqual(
    S.navFor(MOCK_PEOPLE.reviewer, 'mock-cohort-3', limits).map((n) => n.key),
    ['today', 'applications'],
  );
  assert.deepEqual(S.navFor(MOCK_PEOPLE.outsider, 'mock-cohort-2', limits), []);
  assert.deepEqual(S.navFor(null, 'mock-cohort-2', limits), []);
  // without a cohort an admin still sees every section (the cohort ones open an empty state)
  assert.deepEqual(
    S.navFor(MOCK_PEOPLE.owner, null, limits).map((n) => n.key),
    S.NAV_KEYS,
  );
  // an admin of some cohorts only
  const some = { role: 'admin', cohortIds: ['mock-cohort-2'] };
  assert.equal(S.powersFor(some, 'mock-cohort-2', limits).length, limits.OPERATOR.powers.length);
  assert.deepEqual(S.powersFor(some, 'mock-cohort-3', limits), []);
});

test('powersFor answers as powersIn() in the schemas (which the browser cannot load)', async () => {
  const { powersIn } = await import('../../../../shared/schemas/cohort.js');
  for (const who of [MOCK_PEOPLE.operator, MOCK_PEOPLE.reviewer, { role: 'operator', powers: { '*': ['growth', 'docs'] } }, { role: 'participant' }]) {
    for (const c of ['mock-cohort-1', 'mock-cohort-2', 'mock-cohort-3']) {
      assert.deepEqual(new Set(S.powersFor(who, c, limits)), new Set(powersIn(who, c)), `${who.name || who.role} in ${c}`);
    }
  }
});

test('review states: on locally, dropped on the live host (cohort kept), bad values ignored', () => {
  const q = '?mock=1&as=operator&w=phone&rail=1&open=me&state=empty&zone=mine&cohort=mock-cohort-2';
  const local = S.readReview(q, 'localhost');
  assert.equal(local.mock, true);
  assert.equal(local.as, 'operator');
  assert.equal(local.w, 'phone');
  assert.equal(local.rail, true);
  assert.equal(local.open, 'me');
  assert.equal(local.state, 'empty');
  assert.equal(local.zone, 'mine');
  for (const host of ['aisafetyindia.org', 'www.aisafetyindia.org', 'AISAFETYINDIA.COM', 'aisafetyindia.org.']) {
    const live = S.readReview(q, host);
    assert.equal(live.mock, false, host);
    assert.equal(live.as, null);
    assert.equal(live.w, null);
    assert.equal(live.state, null);
    assert.equal(live.cohort, 'mock-cohort-2');
  }
  assert.equal(S.readReview('?mock=1&state=new-org', 'localhost').state, 'new-org');
  assert.equal(S.readReview('?mock=1&state=new-org', 'aisafetyindia.org').state, null);
  const bad = S.readReview('?as=god&w=watch&state=boom&cohort=a/b&open=x', 'localhost');
  assert.deepEqual([bad.as, bad.w, bad.state, bad.cohort, bad.open], [null, null, null, null, null]);
});

test('nav links carry the review state and the cohort', () => {
  const r = S.readReview('?mock=1&as=operator&w=tablet', 'localhost');
  assert.equal(S.hrefFor('people', r, 'mock-cohort-2'), '/admin-v2/people?mock=1&as=operator&w=tablet&cohort=mock-cohort-2');
  assert.equal(S.hrefFor('today', S.readReview('', 'localhost'), null), '/admin-v2/today');
});

test('cohorts sort open first, and the chosen one comes from the URL, then memory, then the first open', () => {
  assert.deepEqual(
    S.sortCohorts(cohorts).map((c) => c.id),
    ['mock-cohort-2', 'mock-cohort-3', 'mock-cohort-1'],
  );
  assert.equal(S.pickCohort(cohorts, 'mock-cohort-3', 'mock-cohort-1').id, 'mock-cohort-3');
  assert.equal(S.pickCohort(cohorts, 'gone', 'mock-cohort-1').id, 'mock-cohort-1');
  assert.equal(S.pickCohort(cohorts, null, null).id, 'mock-cohort-2');
  assert.equal(S.pickCohort([], 'x'), null);
  assert.equal(S.pickCohort([{ id: 'old', status: 'Closed' }]).id, 'old');
});

test('the cohort line reads the week in the home zone, through shared/time.js', () => {
  const ctx = { now: NOW, zone: ZONE, time, settings };
  const by = Object.fromEntries(cohorts.map((c) => [c.id, c]));
  assert.equal(S.cohortLine(by['mock-cohort-2'], ctx), 'Running · week 3 of 6');
  assert.equal(S.cohortLine(by['mock-cohort-3'], ctx), 'Applications open · 64 in');
  assert.equal(S.cohortLine(by['mock-cohort-1'], ctx), 'Closed');
  assert.equal(S.trackLine(by['mock-cohort-2']), 'Technical AI Safety · AI Governance');
  // a track override for a longer course wins the "of N"
  const longer = { ...by['mock-cohort-2'], tracks: [{ id: 'a', name: 'A', overrides: { sessionCount: 8 } }, { id: 'b', name: 'B' }] };
  assert.equal(S.cohortLine(longer, ctx), 'Running · week 3 of 8');
  // before week 1 and without a first week: just the status
  assert.equal(S.cohortLine({ ...by['mock-cohort-2'], firstWeekStart: NOW + 7 * 864e5 }, ctx), 'Running');
  assert.equal(S.cohortLine({ status: 'Running' }, ctx), 'Running');
  assert.equal(S.cohortLine({ status: 'Planning' }, ctx), 'Planning');
  assert.equal(S.cohortLine(null, ctx), '');
});

test('weeks follow the wall clock across a clock change (London, last Sunday of March)', () => {
  const zone = 'Europe/London';
  const first = time.atLocalTime('2027-03-15', '00:00', zone); // a Monday, two weeks before the change
  const c = { status: 'Running', firstWeekStart: first, sessionCount: 6, tracks: [] };
  const at = (date, hhmm) => S.cohortLine(c, { now: time.atLocalTime(date, hhmm, zone), zone, time, settings });
  assert.equal(at('2027-03-28', '23:30'), 'Running · week 2 of 6'); // Sunday night, summer time
  assert.equal(at('2027-03-29', '00:00'), 'Running · week 3 of 6'); // Monday 00:00 local
  assert.equal(at('2027-03-28', '12:00'), 'Running · week 2 of 6');
});

test('the zone switch shows only when the two zones differ now', () => {
  const same = S.zoneChoice({ homeZone: ZONE, myZone: ZONE, want: 'mine', now: NOW, time });
  assert.deepEqual([same.show, same.zone], [false, ZONE]);
  const away = S.zoneChoice({ homeZone: ZONE, myZone: 'Europe/London', want: 'mine', now: NOW, time });
  assert.deepEqual([away.show, away.zone, away.mine, away.homeLabel], [true, 'Europe/London', true, 'IST']);
  const home = S.zoneChoice({ homeZone: ZONE, myZone: 'Europe/London', want: null, now: NOW, time });
  assert.deepEqual([home.zone, home.mine], [ZONE, false]);
  const bad = S.zoneChoice({ homeZone: ZONE, myZone: 'Not/AZone', want: 'mine', now: NOW, time });
  assert.deepEqual([bad.show, bad.zone], [false, ZONE]);
});

test('the sidebar marks the page, counts waiting work, and keeps cohort sections when there is no cohort', () => {
  const html = S.sidebarHtml(model({ active: 'people' }), deps);
  assert.match(html, /class="v2-nv on"[^>]*aria-current="page" data-key="people"/);
  assert.equal((html.match(/aria-current="page"/g) || []).length, 1);
  assert.match(html, /v2-n urgent"><span aria-hidden="true">4<\/span><span class="vh">, 4 waiting/);
  assert.match(html, /This cohort<\/h2>/);
  assert.match(html, /Kavya Rao/);
  assert.match(html, /<span>Owner<\/span>/);
  const none = S.sidebarHtml(model({ cohort: null, cohorts: [] }), deps);
  assert.match(none, /No cohort yet/);
  assert.match(none, /class="v2-swb"[^>]*disabled/);
  // the cohort rows stay, as real links (they open the "Create your first cohort" empty state)
  for (const k of ['people', 'groups', 'sessions', 'feedback']) assert.match(none, new RegExp(`href="/admin-v2/${k}\\?mock=1" data-key="${k}"`), k);
  assert.doesNotMatch(none, /aria-disabled/);
});

test('no cohort yet: More still holds every section that is not tied to a cohort (2.11 fix)', () => {
  const none = model({ cohort: null, cohorts: [], active: 'today' });
  const more = S.moreHtml(none, deps);
  for (const k of S.MORE_KEYS) assert.match(more, new RegExp(`data-key="${k}"`), k);
  for (const label of ['Settings', 'Applications', 'Certificates', 'Docs', 'Growth', 'Cohorts', 'Inbox']) assert.match(more, new RegExp(`>${label}<`), label);
  assert.deepEqual(S.COHORT_KEYS, ['people', 'groups', 'sessions', 'feedback']);
  for (const n of S.NAV) if (!S.COHORT_KEYS.includes(n.key)) assert.notEqual(n.scope, 'cohort', n.key);
  // a non-owner admin (cohortIds) sees the same with no cohort
  assert.deepEqual(S.navFor({ role: 'admin', cohortIds: [] }, null, limits).map((n) => n.key), S.NAV_KEYS);
  // an operator: what the '*' grant opens, with or without a cohort; a one-cohort grant opens nothing without it
  const ops = { role: 'operator', powers: { '*': ['docs', 'settings', 'groups'] } };
  assert.deepEqual(S.navFor(ops, null, limits).map((n) => n.key), ['today', 'groups', 'cohorts', 'docs', 'settings']);
  assert.deepEqual(S.navFor({ role: 'operator', powers: { 'mock-cohort-2': ['docs', 'groups'] } }, null, limits).map((n) => n.key), ['today']);
  assert.deepEqual(S.navFor({ role: 'operator', powers: { 'mock-cohort-2': ['docs', 'groups'] } }, 'mock-cohort-2', limits).map((n) => n.key), ['today', 'groups', 'docs']);
});

test('no cohort yet: a cohort section shows one sentence and one action', () => {
  const none = (over) => model({ cohort: null, cohorts: [], ...over });
  for (const k of S.COHORT_KEYS) {
    assert.equal(S.waitsForCohort(none({ active: k })), true, k);
    const html = S.noCohortHtml(none({ active: k }), deps);
    assert.match(html, /<h1 id="v2-none-t" tabindex="-1">/);
    assert.equal((html.match(/<p>/g) || []).length, 1, 'one sentence');
    assert.equal((html.match(/<a /g) || []).length, 1, 'one action');
    assert.match(html, /href="\/admin-v2\/cohorts\?mock=1#new">Create your first cohort<\/a>/);
  }
  assert.equal(S.waitsForCohort(none({ active: 'settings' })), false);
  assert.equal(S.waitsForCohort(model({ active: 'people' })), false);
  // someone who cannot make a cohort is told who can, with no button
  const op = S.noCohortHtml(none({ active: 'groups', me: { role: 'operator', name: 'O', powers: { '*': ['groups'] } } }), deps);
  assert.doesNotMatch(op, /<a /);
  assert.match(op, /An admin adds you/);
});

test('every value from data is escaped', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const c = { id: 'x', name: evil, status: 'Running', tracks: [{ id: 't', name: evil }], counts: {} };
  const m = model({ cohort: c, cohorts: [c], me: { ...MOCK_PEOPLE.owner, name: evil, email: evil } });
  const all = [S.sidebarHtml, S.switcherHtml, S.meSheetHtml, S.cohortSheetHtml, S.tabbarHtml, S.topbarHtml, S.appbarHtml].map((f) => f(m, deps)).join('');
  assert.doesNotMatch(all, /<img src=x/);
  assert.match(all, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.equal(S.crumbText({ ...m, active: 'people' }), `${evil} · People`); // set with textContent, never innerHTML
});

test('the switcher lists open and closed cohorts, with the chosen one pressed', () => {
  const html = S.switcherHtml(model(), deps);
  assert.match(html, /role="dialog"/);
  assert.match(html, /<h3 class="v2-h">Open<\/h3>.*mock-cohort-2.*mock-cohort-3.*<h3 class="v2-h">Closed<\/h3>.*mock-cohort-1/s);
  assert.match(html, /data-cohort="mock-cohort-2" aria-pressed="true"/);
  assert.match(html, /Running · week 3 of 6/);
  assert.match(html, /New cohort/);
  assert.doesNotMatch(S.switcherHtml(model({ me: MOCK_PEOPLE.operator }), deps), /New cohort/);
});

test('the phone tab bar: Today, Cohort, People, Me; People only with the power', () => {
  const tabs = (m) => [...S.tabbarHtml(m, deps).matchAll(/<span class="l">([^<]+)<\/span>/g)].map((x) => x[1]);
  assert.deepEqual(tabs(model()), ['Today', 'Cohort', 'People', 'Me']);
  assert.deepEqual(tabs(model({ me: MOCK_PEOPLE.reviewer, cohort: cohorts[0] })), ['Today', 'Cohort', 'Me']);
  assert.match(S.tabbarHtml(model({ active: 'sessions' }), deps), /class="v2-tab on" id="v2-tabco"/);
  assert.match(S.tabbarHtml(model(), deps), /v2-tdot/); // Today has waiting work
});

test('the crumb names the scope', () => {
  assert.equal(S.crumbText(model()), 'Today · all cohorts');
  assert.equal(S.crumbText(model({ active: 'groups' })), 'Cohort 2 · Times and groups');
  assert.equal(S.crumbText(model({ active: 'groups', cohort: null })), 'Times and groups');
});

test('avatars: the helper when given, a plain head otherwise, never initials', () => {
  const plain = S.avatarHtml({ name: 'Kavya Rao' }, deps);
  assert.doesNotMatch(plain, />KR<|>K</);
  assert.match(plain, /<svg[^>]*aria-hidden="true"/);
  assert.doesNotMatch(S.avatarHtml({ name: '' }, deps), />\?</);
  assert.match(S.avatarHtml({ uid: 'u1' }, { ...deps, avatar: (p) => `<img src="a/${p.uid}.svg" alt="">` }), /a\/u1\.svg/);
  const broken = S.avatarHtml({ name: 'Ana Bose' }, { ...deps, avatar: () => { throw new Error('x'); } });
  assert.doesNotMatch(broken, />AB</);
  assert.match(broken, /<svg/);
});

test('the gate pages', () => {
  const m = model({ path: '/admin-v2/people' });
  assert.match(S.gateHtml('gate', m, deps), /You need team access.*signin\?next=%2Fadmin-v2%2Fpeople/s);
  assert.match(S.gateHtml('offline', m, deps), /Open the sample/);
  assert.match(S.gateHtml('error', m, deps), /data-retry/);
});

test('the sample: valid cohort records, the review states, nothing hard-coded', async () => {
  const { cohortConfig } = await import('../../../../shared/schemas/cohort.js');
  for (const c of cohorts) assert.ok(cohortConfig.safeParse(c).success, c.id);
  const src = mockSource(S.readReview('?mock=1', 'localhost'), { time, now: () => NOW });
  const d = await src.load();
  assert.equal(d.me.role, 'admin');
  assert.equal(d.cohorts.length, 3);
  assert.deepEqual(Object.keys(await src.badges('mock-cohort-2')).sort(), ['feedback', 'people', 'sessions', 'today']);
  assert.deepEqual(await src.badges('nope'), {});
  assert.equal((await mockSource(S.readReview('?mock=1&state=empty', 'localhost'), { time, now: () => NOW }).load()).cohorts.length, 0);
  assert.equal((await mockSource(S.readReview('?mock=1&state=gate', 'localhost'), { time, now: () => NOW }).load()).me.role, 'participant');
  const fresh = mockSource(S.readReview('?mock=1&state=new-org', 'localhost'), { time, now: () => NOW });
  assert.equal((await fresh.load()).cohorts.length, 0);
  assert.deepEqual(await fresh.setup(), { homeZone: null, adminCount: 1, teamCount: 1, connectors: {}, formChecked: false });
  assert.equal((await src.setup()).homeZone, ZONE);
  assert.equal((await mockSource(S.readReview('?mock=1&as=operator', 'localhost'), { time, now: () => NOW }).load()).me.role, 'operator');
  // the running sample starts on a Monday 00:00 in the home zone, two weeks before this one
  const running = cohorts.find((c) => c.status === 'Running');
  assert.equal(time.zonedParts(running.firstWeekStart, ZONE).weekday, 'mon');
  assert.equal(time.zonedParts(running.firstWeekStart, ZONE).hour, 0);
  const mock = read('src/astro/admin-v2/shell.mock.js');
  assert.doesNotMatch(mock, /\b20\d\d-\d\d-\d\d\b/, 'no date written in the sample');
  for (const p of Object.values(MOCK_PEOPLE)) assert.match(p.email, /@example\.com$/);
});

test('the layout wraps Admin.astro and loads the shell with its deps', () => {
  const astro = read('src/astro/layouts/AdminV2.astro');
  assert.match(astro, /import Admin from '\.\/Admin\.astro'/);
  assert.match(astro, /NAV_KEYS\.includes\(active\)/);
  for (const id of ['v2-frame', 'v2-side', 'v2-appbar', 'v2-crumb', 'v2-topr', 'v2-content', 'v2-gate', 'v2-tabs', 'v2-scrim', 'v2-layer', 'v2-live'])
    assert.match(astro, new RegExp(`id="${id}"`), id);
  // every id the shell looks up is in the layout or drawn by the shell itself
  const src = read('src/astro/admin-v2/shell.js');
  const drawn = new Set([...src.matchAll(/id(?:="| = ')(v2-[a-z]+)/g)].map((x) => x[1]));
  for (const [, id] of src.matchAll(/\$\('(v2-[a-z]+)'\)/g)) assert.ok(drawn.has(id) || astro.includes(`id="${id}"`), id);
  for (const mod of ['admin-v2/shell.js', 'admin-v2/shell.icons.js', 'admin-v2/shell.mock.js', 'esc.js', 'shared/time.js', 'shared/settings.js', 'shared/schemas/cohort-limits.js'])
    assert.ok(astro.includes(`\${root}${mod}`), mod);
  assert.match(astro, /<slot \/>/);
  assert.match(astro, /<slot name="head" \/>/);
  assert.match(astro, /if \(\$\{IS_LIVE_HOST_JS\}\) \{ q\.delete\('w'\)/); // the review states are off on the live host before first paint too (the one list, shared/sites.js)
});

test('the stylesheet: brand tokens, container sizes, reduced motion, no new colours', () => {
  const css = read('src/styles/admin-v2.css');
  assert.match(css, /container: v2 \/ inline-size/);
  assert.match(css, /@container v2 \(max-width: 760px\)/);
  assert.match(css, /@container v2 \(min-width: 761px\) and \(max-width: 1100px\)/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  const hex = [...css.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((x) => x[0].toLowerCase());
  assert.deepEqual([...new Set(hex)].filter((h) => h !== '#fff'), [], 'colours come from brand.css tokens');
});

test('no em or en dashes in any shell file', () => {
  for (const p of [
    'src/astro/admin-v2/shell.js',
    'src/astro/admin-v2/shell.mock.js',
    'src/astro/admin-v2/shell.icons.js',
    'src/astro/admin-v2/shell.test.mjs',
    'src/astro/admin-v2/guide.js',
    'src/astro/admin-v2/guide.test.mjs',
    'src/astro/layouts/AdminV2.astro',
    'src/styles/admin-v2.css',
  ])
    assert.doesNotMatch(read(p), /[\u2014\u2013]/, p);
});

// ---------- the calm pass (mockups/cohort-admin/apple-pass-2, DESIGN-LAWS.md) ----------

test('law 17: the sidebar shows 7 rows or fewer plus More, and More holds every other section', () => {
  assert.ok(S.SIDEBAR_KEYS.length <= 7);
  assert.deepEqual([...S.SIDEBAR_KEYS, ...S.MORE_KEYS].sort(), [...S.NAV_KEYS].sort());
  const html = S.sidebarHtml(model({ active: 'today' }), deps);
  const rows = [...html.matchAll(/class="v2-nv[^"]*"/g)].length;
  assert.ok(rows <= 8, `${rows} rows`);
  assert.match(html, /id="v2-moreb"[^>]*aria-controls="v2-more"/);
  for (const k of S.MORE_KEYS) assert.doesNotMatch(html, new RegExp(`data-key="${k}"`), k);
  const more = S.moreHtml(model({ active: 'settings' }), deps);
  for (const k of S.MORE_KEYS) assert.match(more, new RegExp(`data-key="${k}"`), k);
  assert.match(more, /aria-current="page" data-key="settings"/);
  // a page behind More marks the More row as the chosen one, still with one aria-current on the page
  const onMore = S.sidebarHtml(model({ active: 'settings' }), deps);
  assert.match(onMore, /class="v2-nv v2-moreb on"/);
  assert.doesNotMatch(onMore, /aria-current/);
  // an operator with no section behind More sees no More row
  assert.doesNotMatch(S.sidebarHtml(model({ me: MOCK_PEOPLE.operator }), deps), /v2-moreb/);
});

test('the switcher is one quiet row; only waiting work carries a count', () => {
  const html = S.switcherButtonHtml(model(), deps);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /<b>Cohort 2<\/b><span class="vh">, Running · week 3 of 6<\/span>/);
  const side = S.sidebarHtml(model({ badges: { today: { n: 4, urgent: true }, people: { n: 49 } } }), deps);
  assert.doesNotMatch(side, />49</);
});

test('law 7: search finds every page, every action by its verb, people and the commands', () => {
  const m = model({ people: [{ name: 'Isha Banerjee', line: 'Participant, Group F' }] });
  const index = S.searchIndex(m, deps);
  for (const p of S.PAGES.filter((x) => !x.v3only)) assert.ok(index.some((e) => e.kind === 'page' && e.label === p.label), p.label);
  assert.ok(!index.some((e) => e.kind === 'page' && e.label === 'Apps'), 'a page of the new Admin only is not offered in the old one');
  for (const a of S.ACTIONS) {
    const verb = a.label.split(' ')[0];
    assert.ok(S.findIn(index, verb, { limit: 200 }).some((e) => e.label === a.label), `${verb} finds ${a.label}`);
    assert.ok(S.PAGES.some((p) => p.key === a.page), a.page);
  }
  assert.equal(S.findIn(index, 'isha')[0].label, 'Isha Banerjee');
  assert.equal(S.findIn(index, 'settings')[0].label, 'Settings');
  assert.equal(S.findIn(index, 'zone')[0].cmd, 'zone:mine');
  const list = S.findIn(index, 'remove');
  assert.deepEqual(list.slice(0, 2).map((e) => e.label).sort(), ['Remove access', 'Remove from group']);
  assert.equal(list.at(-1).kind, 'find');
  assert.equal(S.findIn(index, '').every((e) => e.kind === 'page'), true);
  assert.deepEqual(S.findIn(index, 'zzqx').map((e) => e.kind), ['find']);
  // every action link opens its page with the review state and the cohort
  assert.ok(index.filter((e) => e.kind === 'action').every((e) => /^\/admin-v2\/[a-z]+\?mock=1&cohort=mock-cohort-2(#[a-z][\w.:-]*)?$/.test(e.href)));
});

test('search respects powers: an operator finds only what they may open', () => {
  const index = S.searchIndex(model({ me: MOCK_PEOPLE.operator, people: [{ name: 'Dev Nair' }] }), deps);
  const pages = index.filter((e) => e.kind === 'page').map((e) => e.label);
  assert.deepEqual(pages, ['Today', 'Times and groups', 'Sessions', 'Feedback', 'Import', 'Decisions', 'Waitlist']);
  assert.ok(!index.some((e) => e.kind === 'person' || e.label === 'Remove from group'), 'no People, no names, no People actions');
  assert.ok(!S.findIn(index, 'dev').some((e) => e.kind === 'find'));
  assert.doesNotMatch(S.tabbarHtml(model({ me: MOCK_PEOPLE.operator }), deps), />People</);
  assert.ok(!index.some((e) => e.label === 'Add operator'));
  assert.ok(index.some((e) => e.label === 'Publish groups'));
  const reviewer = S.searchIndex(model({ me: MOCK_PEOPLE.reviewer, cohort: cohorts[0], people: [{ name: 'Dev Nair' }] }), deps);
  assert.ok(!reviewer.some((e) => e.kind === 'person'), 'no names without People');
  assert.ok(!S.findIn(reviewer, 'dev').some((e) => e.kind === 'find'));
});

test('search results and the new panels escape every value', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const index = S.searchIndex(model({ people: [{ name: evil, line: evil }] }), deps);
  const html = S.resultsHtml(S.findIn(index, 'img'), deps) + S.findHtml(model(), deps) + S.moreHtml(model(), deps) + S.zoneHtml(model({ zoneInfo: { show: true, homeLabel: evil } }), deps);
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;img src=x/);
  assert.match(S.resultsHtml([], deps), /Nothing found/);
});

test('every icon the pages, actions and panels name exists', () => {
  for (const p of S.PAGES) assert.ok(ICON_NAMES.includes(p.icon), p.icon);
  for (const e of S.searchIndex(model(), deps)) assert.ok(ICON_NAMES.includes(e.icon), e.icon);
});

test('law 11 in the stylesheet: nav icons grey until chosen, the chosen row grey, the tab bar 4 tabs or fewer', () => {
  const css = read('src/styles/admin-v2.css');
  assert.match(css, /\.v2-nv \.i \{[^}]*color: var\(--ink-3\)/);
  assert.match(css, /\.v2-nv\.on \{ background: var\(--v2-sel\)/);
  assert.doesNotMatch(css, /\.v2-nv\.on \{[^}]*var\(--red\)/);
  assert.match(css, /backdrop-filter: blur/);
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b|rgba?\(\s*\d/, 'no raw colours');
  const tabs = [...S.tabbarHtml(model(), deps).matchAll(/class="v2-tab/g)].length;
  assert.ok(tabs <= 4);
});

test('the guide can be reopened: the Me menu and search, for an admin only', () => {
  assert.match(S.meSheetHtml(model(), deps), /id="v2-guideb"[^>]*>.*Show the guide again/s);
  assert.doesNotMatch(S.meSheetHtml(model({ me: MOCK_PEOPLE.operator }), deps), /v2-guideb/);
  assert.equal(S.findIn(S.searchIndex(model(), deps), 'guide')[0].cmd, 'guide');
  assert.ok(!S.searchIndex(model({ me: MOCK_PEOPLE.operator }), deps).some((e) => e.cmd === 'guide'));
  // the shell loads the guide on Today from its own folder, and the build publishes it there
  assert.match(read('src/astro/admin-v2/shell.js'), /admin-v2\/guide\.js/);
  assert.match(read('tools/sync-public.mjs'), /'guide\.js'/);
});

test('menu rows match their page gates: Advising (S7), Projects (S14), Calendar (S16)', async () => {
  const AV = await import('../admin-v3/advising.view.js');
  const PJ = await import('../admin-v3/projects.client.js');
  const CL = await import('../admin-v3/calendar.client.js');
  const keys = (me) => S.navFor(me, 'c1', limits, S.PAGES).map((p) => p.key);
  const people = [
    { uid: 'a', role: 'admin', allCohorts: true },
    { uid: 'o1', role: 'operator', powers: { c1: ['sessions'] } },
    { uid: 'o2', role: 'operator', powers: { '*': ['inbox'] } },
    { uid: 'o3', role: 'operator', powers: { c1: ['inbox'] } },
    { uid: 'r', role: 'reviewer' },
  ];
  for (const me of people) {
    const k = keys(me);
    assert.equal(k.includes('advising'), AV.canOpen(me), `Advising for ${me.uid}`);
    assert.equal(k.includes('projects'), PJ.mayOpen(me), `Projects for ${me.uid}`);
    assert.equal(k.includes('calendar'), CL.mayOpen(me), `Calendar for ${me.uid}`);
  }
  const evs = [{ id: '1', kind: 'class' }, { id: '2', kind: 'adv', who: { name: 'Meera' } }, { id: '3', kind: 'own' }];
  assert.deepEqual(CL.eventsFor(evs, people[1]).map((e) => e.id), ['1', '3'], 'no Advising meetings without the Advising gate');
  assert.deepEqual(CL.eventsFor(evs, people[2]).map((e) => e.id), ['1', '2', '3']);
  assert.deepEqual(CL.eventsFor(evs, people[0]).map((e) => e.id), ['1', '2', '3']);
});

test('S7: the v3 sidebar draws the Advising space only for people the Advising page lets in', async () => {
  const SV = await import('../admin-v3/shell.views.js');
  const draw = (me) => SV.sidebarHtml({ me, cohort: { id: 'c1', name: 'Cohort 3' }, cohorts: [], active: 'today', review: {}, badges: {}, org: {} }, { esc, limits });
  assert.match(draw({ uid: 'o2', name: 'O', role: 'operator', powers: { '*': ['inbox'] } }), /data-space="advising"/);
  assert.doesNotMatch(draw({ uid: 'o1', name: 'O', role: 'operator', powers: { c1: ['sessions'] } }), /data-space="advising"/);
  assert.match(draw({ uid: 'o1', name: 'O', role: 'operator', powers: { c1: ['sessions'] } }), /data-space="projects"/);
});
