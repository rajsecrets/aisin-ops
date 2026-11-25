// node --test --test-concurrency=1 web/src/astro/suite/suite.frame.test.mjs
// The suite frame (docs/build/ADMIN-V3-SUITE-STEP1-PLAN.md): who is on the team, what the address may say, and that the
// layout builds the same page as before when a page passes no `who`. No browser; the dist parts are skipped when the
// site is not built.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { isTeam, readReview } from '../admin-v2/shell.js';
import { chooseFrame, frameReview, frameSearch, heldSource, isTeamMe, needsData, sampleAs, withTimeout } from './suite.frame.js';

const here = (p) => new URL(p, import.meta.url);
const layout = readFileSync(here('../layouts/AdminApple.astro'), 'utf8');
const frameSrc = readFileSync(here('./suite.frame.js'), 'utf8');
const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);

test('frameSearch keeps mock, cohort and grid and drops every other word, as and state included', () => {
  assert.equal(frameSearch('?mock=1&as=admin&state=loading'), '?mock=1');
  assert.equal(frameSearch('?as=facilitator&state=empty&notyet=1&live=0&fail=1'), '');
  assert.equal(frameSearch('?mock=1&cohort=mock-cohort-2&grid=1&as=owner&w=phone&rail=1&open=me&zone=home&now=5'), '?mock=1&cohort=mock-cohort-2&grid=1');
  assert.equal(frameSearch('?grid=1'), '?grid=1');
  assert.equal(frameSearch(''), '');
  assert.equal(frameSearch(undefined), '');
  assert.equal(frameSearch(null), '');
  assert.equal(frameSearch('?mock=2&grid=yes&cohort=a b'), '', 'only the exact values pass');
  assert.equal(frameSearch('?cohort=' + 'x'.repeat(101)), '', 'a cohort id is at most 100 characters');
  assert.equal(frameSearch('?cohort=<script>alert(1)</script>'), '');
  assert.equal(frameSearch('?cohort=a%26as%3Dadmin'), '', 'an encoded & cannot smuggle a word in');
});

test('frameReview never lets as or state reach the review and gives the same answer as the shell for the words it reads', () => {
  for (const host of ['localhost', 'aisafetyindia.org', 'apps.aisafetyindia.org', 'www.aisafetyindia.com.']) {
    for (const search of ['?mock=1', '?mock=1&cohort=c_1', '?cohort=c_1', '?mock=1&as=admin&state=loading', '?as=outsider&state=gate', '', '?mock=0', '?mock=1&cohort=%3Cb%3E']) {
      const mine = frameReview(search, host);
      const shell = readReview(frameSearch(search), host);
      assert.deepEqual(mine, shell, `${host} ${search}`);
      assert.equal(mine.as, null);
      assert.equal(mine.state, null);
    }
  }
  // a host that is not this computer or a listed test host is live, so review is off (suite.review.test.mjs has the whole list)
  assert.equal(frameReview('?mock=1', 'staging.example.test').mock, false);
  assert.equal(frameReview('?mock=1', 'staging.example.test').live, true);
  // the shell would have read the page's words from the raw address; the frame does not
  assert.equal(readReview('?mock=1&state=loading', 'localhost').state, 'loading');
  assert.equal(frameReview('?mock=1&state=loading', 'localhost').state, null);
  assert.equal(readReview('?mock=1&as=outsider', 'localhost').as, 'outsider');
  assert.equal(frameReview('?mock=1&as=outsider', 'localhost').as, null);
});

test('review mode is off on the live host, the cohort stays (the same rule as the shell)', () => {
  const live = frameReview('?mock=1&cohort=c1&grid=1', 'aisafetyindia.org');
  assert.equal(live.mock, false);
  assert.equal(live.live, true);
  assert.equal(live.cohort, 'c1');
  assert.equal(sampleAs('?as=admin', 'docs', live), null, 'no sample person on the live host');
});

test('sampleAs: Docs as=admin is the team, everyone else is not; Forms as=shared is not, everyone else is', () => {
  const rv = frameReview('?mock=1', 'localhost');
  assert.equal(sampleAs('?mock=1&as=admin', 'docs', rv), 'owner');
  for (const q of ['?mock=1&as=facilitator', '?mock=1&as=member', '?mock=1', '?mock=1&as=', '?mock=1&as=ADMIN', '?mock=1&as=Owner']) assert.equal(sampleAs(q, 'docs', rv), 'outsider', q);
  // the Admin's own words mean the same person on Docs and Forms (the walk: Forms as=outsider showed the Owner's sidebar)
  for (const kind of ['docs', 'forms', undefined]) for (const w of ['owner', 'operator', 'reviewer', 'outsider']) assert.equal(sampleAs(`?mock=1&as=${w}`, kind, rv), w, `${kind} ${w}`);
  assert.equal(sampleAs('?mock=1&as=shared', 'forms', rv), 'outsider');
  for (const q of ['?mock=1', '?mock=1&as=admin', '?mock=1&as=member', '?mock=1&state=empty']) assert.equal(sampleAs(q, 'forms', rv), 'owner', q);
  assert.equal(sampleAs('?mock=1', undefined, rv), 'owner');
  assert.equal(sampleAs('?mock=1', 'docs', null), null);
  assert.equal(sampleAs('?mock=1', 'docs', { mock: false }), null);
});

test('isTeamMe: admin and operator are the team; no role, no person, other words are not', () => {
  for (const me of [{ role: 'admin' }, { role: 'operator' }]) assert.equal(isTeamMe(me), true);
  for (const me of [{ role: null }, { role: 'member' }, { role: 'Admin' }, { role: ['admin'] }, {}, null, undefined, 'admin', 0]) assert.equal(isTeamMe(me), false, JSON.stringify(me));
  // the same answer as the shell's own check, so the two can never disagree
  for (const me of [{ role: 'admin' }, { role: 'operator' }, { role: null }, {}, null, undefined, { role: 'facilitator' }]) assert.equal(isTeamMe(me), isTeam(me));
});

test('chooseFrame: the team gets the shell, a guest page never asks, a failed or empty read is a guest and never a gate', () => {
  const owner = { me: { role: 'admin' }, cohorts: [] };
  const first = chooseFrame({ who: 'either', data: owner });
  assert.deepEqual([first.team, first.guest, first.asked], [true, false, true]);
  assert.equal(chooseFrame({ who: 'either', data: { me: { role: 'operator' } } }).team, true);
  for (const data of [{ me: { role: null } }, { me: null }, {}, null, undefined, 'x', 7, { me: { role: 'member' } }]) {
    const c = chooseFrame({ who: 'either', data });
    assert.equal(c.team, false, JSON.stringify(data));
    assert.equal(c.guest, true);
  }
  // a guest page is a guest even when the data says the person is on the team, and it never asks
  const g = chooseFrame({ who: 'guest', data: owner });
  assert.equal(g.team, false);
  assert.equal(g.asked, false);
  assert.equal(needsData('guest'), false);
  assert.equal(needsData('either'), true);
  assert.equal(needsData(undefined), false);
  assert.equal(needsData('team'), false);
  // the review is the filtered one
  assert.equal(chooseFrame({ who: 'either', data: owner, search: '?mock=1&as=admin&state=gate', host: 'localhost' }).review.state, null);
  assert.equal(chooseFrame({ who: 'either', data: owner, search: '?mock=1', host: 'localhost' }).review.mock, true);
  const none = chooseFrame();
  assert.deepEqual([none.team, none.guest, none.asked], [false, true, false]);
});

test('suite.frame.js is standalone text: no import, only function declarations, and it runs as the layout writes it into the page', () => {
  assert.doesNotMatch(frameSrc, /^\s*import\s/m, 'no import: a guest page loads no file for it');
  assert.doesNotMatch(frameSrc, /\brequire\(|import\(/);
  assert.ok(!DASH.test(frameSrc), 'no em or en dash');
  const stripped = frameSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const top = stripped.split('\n').filter((l) => /^\S/.test(l) && !/^}/.test(l));
  for (const l of top) assert.match(l, /^export function \w+\(/, `a top level line that is not a function: ${l}`);
  // the layout's own transform (strip comments, drop export) gives code that runs and answers the same
  assert.ok(layout.includes("replace(/^export /gm, '')"), 'the layout uses this transform');
  const text = stripped.replace(/^export /gm, '');
  const ctx = vm.createContext({ URLSearchParams });
  vm.runInContext(`${text}\nthis.out = { a: frameSearch("?mock=1&as=x"), b: chooseFrame({ who: "either", data: { me: { role: "admin" } } }).team, c: frameReview("?mock=1", "localhost").mock, d: sampleAs("?as=admin", "docs", { mock: true }) };`, ctx);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.out)), { a: '?mock=1', b: true, c: true, d: 'owner' });
});

// ---------- the layout ----------

test('layout: who is checked, the page without who keeps the old boot, and a suite page never imports the shell statically', () => {
  assert.match(layout, /who !== undefined && who !== 'either' && who !== 'guest'\) throw/);
  assert.match(layout, /const boot = who \? bootWho \+ bootWhoMid \+ bootTail : bootHead \+ bootMid \+ bootTail;/);
  const who = layout.slice(layout.indexOf('const bootWho = `'), layout.indexOf('const bootWhoMid'));
  assert.doesNotMatch(who, /^import /m, 'the suite boot has no static import');
  assert.doesNotMatch(who, /readReview|mountShell\(document, \{ review, base: /);
  // the Admin's files are fetched only inside the team branch, by a variable path
  const team = who.slice(who.indexOf('if (team) {'), who.indexOf('} else {'));
  for (const f of ['admin-v2/shell.js', 'admin-v3/shell.views.js', 'admin-v2/shell.icons.js']) assert.ok(team.includes(f), f);
  const before = who.slice(0, who.indexOf('if (team) {'));
  assert.doesNotMatch(before, /admin-v2\/shell\.js|shell\.views|shell\.icons/, 'nothing of the shell is named before the team is known');
  // a guest never gets a menu or a team link
  const guest = who.slice(who.indexOf('} else {'));
  assert.match(guest, /getElementById\('v2-side'\)\?\.remove\(\)/);
  assert.match(guest, /startsWith\('aisi:v3:menu'\)/);
  assert.doesNotMatch(guest, /mountShell|import\(/);
  assert.match(guest, /guest: true/);
  assert.match(guest, /new CustomEvent\('v2:ready'/);
});

test('layout: the new props are checked, and every address is a path of this site', () => {
  assert.match(layout, /suite !== undefined && suite !== 'docs' && suite !== 'forms'/);
  assert.match(layout, /must be a path of this site/);
  assert.ok(!DASH.test(layout));
});

test('layout: each new part sits behind who, so a page with no who renders none of them', () => {
  for (const part of ['data-who={who}', "data-guest={who === 'guest'", '{who && <link rel="stylesheet" href={suiteCssUrl}>}', "{who !== 'guest' && <aside", '{who && back &&', "{who === 'guest' && !back &&", "{who === 'either' && teamBack &&"]) {
    assert.ok(layout.includes(part), part);
  }
  assert.match(layout, /import suiteCssUrl from '\.\.\/suite\/suite\.css\?url'/, 'the stylesheet is a ?url import, so it never enters the other pages CSS');
  assert.doesNotMatch(layout, /import '\.\.\/suite\/suite\.css'/);
  // the script and the main side stay on one line, as they were (no new white space)
  assert.ok(layout.includes('/>}<div class="p-window-main ax-main">'));
});

test('built pages: the old Admin pages carry nothing of the suite and keep their frame markup', (t) => {
  const dist = (f) => here(`../../../dist/${f}`);
  if (!existsSync(dist('admin-v3/today.html'))) return t.skip('the site is not built');
  for (const f of ['today', 'people', 'settings', 'analytics', 'inbox', 'orgs', 'team', 'groups', 'sessions', 'apps', 'applications', 'decisions', 'feedback', 'certificates', 'impact']) {
    if (!existsSync(dist(`admin-v3/${f}.html`))) continue;
    const html = readFileSync(dist(`admin-v3/${f}.html`), 'utf8');
    assert.doesNotMatch(html, /data-who|data-guest|suite-|suite\.[\w-]+\.css/, `${f} must be as before`);
    assert.match(html, /<aside class="p-sidebar p-sidebar-medium p-sidebar-floating ax-side" id="v2-side" aria-label="Admin menu"><\/aside>/, f);
    assert.match(html, /<\/script><div class="p-window-main ax-main">/, `${f}: no new white space`);
    assert.match(html, /id="ax-sidetoggle"/);
  }
});

// ---------- review findings: stale refresh, kept menu, base, hung load ----------

test('heldSource: the first load is the answer already read, later loads reach the real source (the shell refresh works)', async () => {
  let reads = 0;
  const source = { other: 'kept', load: async () => { reads += 1; return { me: { role: 'admin' }, n: reads }; } };
  const held = heldSource(source, { me: { role: 'admin' }, n: 0 });
  assert.equal(held.other, 'kept', 'the rest of the source is still there');
  assert.equal((await held.load()).n, 0);
  assert.equal(reads, 0, 'the first load reads nothing again');
  assert.equal((await held.load()).n, 1, 'admin:cohort-created reloads for real');
  assert.equal((await held.load()).n, 2);
  assert.equal(reads, 2);
});

test('withTimeout: a load that never settles becomes a rejection, a fast one and a failed one pass through, the timer is cleared', async () => {
  await assert.rejects(withTimeout(new Promise(() => {}), 20), /timeout/);
  assert.deepEqual(await withTimeout(Promise.resolve({ ok: 1 }), 1000), { ok: 1 });
  await assert.rejects(withTimeout(Promise.reject(new Error('offline')), 1000), /offline/);
});

test('layout: the load is raced against a timeout, the shell gets heldSource, and an empty base is refused when who is set', () => {
  assert.match(layout, /data = await withTimeout\(source\.load\(\), 8000\)/);
  assert.match(layout, /const kept = heldSource\(source, data\);/);
  assert.doesNotMatch(layout, /kept\.load = \(\) => Promise\.resolve\(data\)/);
  assert.match(layout, /if \(who && !base\) throw new Error/);
  // the timeout lands in the existing catch, so it is a guest page, not a gate
  const at = layout.indexOf('withTimeout(source.load()');
  assert.match(layout.slice(at, at + 250), /catch \(e\) \{ data = null; \}/);
  const css = readFileSync(here('./suite.css'), 'utf8');
  assert.match(css, /\.ax-cached \.ax\[data-who="either"\]\[data-state="loading"\] \.ax-side, \.ax-cached \.ax\[data-who="either"\]\[data-state="loading"\] \.ax-side > \* \{ visibility: hidden; \}/, 'a kept menu is hidden until the person is known');
  assert.ok(!DASH.test(css));
});
