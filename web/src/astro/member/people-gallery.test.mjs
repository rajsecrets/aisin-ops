// People gallery (Community): who may see whom, the filters, the cap, the watermark, the signals, the markup.
//   node --test web/src/astro/member/people-gallery.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as M from './people-gallery.model.js';
import { fromDoc, hiddenDoc, profileDoc } from './people-gallery.data.js';
import { SAMPLE_ME, SAMPLE_PEOPLE } from './people-gallery.mock.js';
import * as V from './people-gallery.view.js';

const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const people = () => SAMPLE_PEOPLE.map((p) => ({ ...p, link: M.safeLink(p.link) }));
const vmOf = (over = {}) => ({ me: SAMPLE_ME, f: {}, rules: false, left: 38, stamp: M.stampOf(SAMPLE_ME, Date.UTC(2026, 10, 24, 14, 12), 'Asia/Kolkata'), list: M.galleryOf(people(), SAMPLE_ME), revealed: new Set(), viewers: [], linkOpens: [], my: { who: 'everyone' }, mine: people()[0], ...over });

test('Only opted in profiles show: everyone, or my group; nobody, paused and other groups never', () => {
  const list = M.galleryOf(people(), SAMPLE_ME).map((p) => p.uid);
  assert.ok(list.includes('m-zoya'), 'my group sees a group-only profile');
  assert.ok(!list.includes('m-sneha'), 'another group does not');
  assert.ok(!list.includes('m-hidden') && !list.includes('m-paused'));
  assert.equal(list[0], SAMPLE_ME.uid, 'the viewer first');
  assert.equal(M.visibleTo({ uid: 'x', visibility: 'group', groupId: '' }, { uid: 'y', groupId: '' }), false, 'no group never matches no group');
  assert.equal(M.visibleTo({ uid: 'x', visibility: 'EVERYONE' }, SAMPLE_ME), false, 'unknown words are hidden');
});

test('Search and Everyone / My group; a hidden field is never searched', () => {
  const ps = people();
  assert.deepEqual(M.galleryOf(ps, SAMPLE_ME, { q: 'public policy' }).map((p) => p.uid), [], 'Sneha is in another group');
  assert.ok(M.galleryOf(ps, SAMPLE_ME, { q: 'interpretability' }).some((p) => p.uid === 'm-dev'));
  assert.ok(M.galleryOf(ps, SAMPLE_ME, { q: 'kochi' }).some((p) => p.uid === 'm-dev'), 'a city finds a person');
  assert.equal(M.galleryOf(ps, SAMPLE_ME, { q: 'chennai' }).filter((p) => p.uid === 'm-rahul').length, 0, 'Rahul hid his city');
  const mine = M.galleryOf(ps, SAMPLE_ME, { who: 'group' }).map((p) => p.uid).sort();
  assert.deepEqual(mine, ['m-kabir', 'm-pooja', 'm-zoya'], 'My group: the people in Group B, me included');
  assert.deepEqual(M.galleryOf(ps, { ...SAMPLE_ME, groupId: '' }, { who: 'group' }), [], 'no group, nobody in My group');
  assert.deepEqual(M.galleryOf(ps, SAMPLE_ME, { who: 'group', q: 'zoya' }).map((p) => p.uid), ['m-zoya']);
});

test('The cap: 50 opens and reveals a day, the day in the viewer\'s zone', () => {
  assert.equal(M.DAY_CAP, 50);
  assert.equal(M.leftToday(12), 38);
  assert.equal(M.leftToday(80), 0);
  assert.equal(M.dayKey(Date.UTC(2026, 10, 24, 19, 0), 'Asia/Kolkata'), '2026-11-25', 'after midnight in India');
  assert.equal(M.dayKey(Date.UTC(2026, 10, 24, 17, 0), 'Asia/Kolkata'), '2026-11-24');
});

test('Signals never block alone; behaviour with a signal pauses; two signals ask first', () => {
  assert.deepEqual(M.envSignals({ webdriver: true, userAgent: 'Mozilla HeadlessChrome/131', languages: [] }, {}), ['webdriver', 'headless', 'no-languages']);
  assert.deepEqual(M.envSignals({ webdriver: false, userAgent: 'Mozilla Chrome/131', languages: ['en'] }, {}), []);
  const even = Array.from({ length: 6 }, (_, i) => 1000 + i * 500);
  assert.deepEqual(M.behaviourSignals(even, 3), ['even']);
  assert.deepEqual(M.behaviourSignals(Array.from({ length: 22 }, (_, i) => i * 3000 + (i % 3) * 400), 9), ['fast']);
  assert.deepEqual(M.behaviourSignals([1, 900, 2500, 2600, 9000], 0), ['blind']);
  assert.equal(M.guardState({ env: ['webdriver'] }), 'normal', 'one signal is only logged');
  assert.equal(M.guardState({ env: ['webdriver', 'headless'] }), 'check');
  assert.equal(M.guardState({ env: ['webdriver', 'headless'], passed: true }), 'normal');
  assert.equal(M.guardState({ env: ['webdriver'], behaviour: ['fast'] }), 'paused');
  assert.equal(M.guardState({ behaviour: ['fast', 'even'] }), 'paused');
  assert.equal(M.guardState({ failed: true }), 'paused');
  assert.equal(M.guardState({ passed: true, behaviour: ['even'] }), 'paused', 'signals continue after the check');
  assert.match(M.pausedWhy([], ['fast', 'blind']), /faster than a person reads, with no pointer movement/);
});

test('The sample never asks "are you a person": the guard runs on the live page only', () => {
  const bot = { env: ['webdriver', 'headless', 'no-languages'], behaviour: ['fast', 'even'] };
  assert.equal(M.pageState({ mock: true, ...bot }), 'normal', 'sample: no check, no pause, whatever the browser looks like');
  assert.equal(M.pageState({ mock: false, ...bot }), 'paused', 'live: the guard decides');
  assert.equal(M.pageState({ mock: false, env: ['webdriver', 'headless'] }), 'check');
  assert.equal(M.pageState({ mock: true, sim: 'check' }), 'check', 'only an explicit &sim=check shows the card for review');
  assert.equal(M.pageState({ mock: true, sim: 'paused' }), 'paused');
  const client = readFileSync(new URL('./people-gallery.client.js', import.meta.url), 'utf8');
  assert.match(client, /env: mock \? \[\] : M\.envSignals/, 'the sample does not even read the browser signals');
  assert.match(client, /M\.pageState\(\{ mock,/);
});

test('Links: https only, no credentials, no scripts', () => {
  assert.equal(M.safeLink('linkedin.com/in/x'), 'https://linkedin.com/in/x');
  assert.equal(M.safeLink('http://x.org/a'), 'https://x.org/a');
  assert.equal(M.safeLink('javascript:alert(1)'), '');
  assert.equal(M.safeLink('https://a:b@x.org'), '');
  assert.equal(M.safeLink('https://x.org/"><b>'), '');
  assert.equal(M.linkKind('https://github.com/x'), 'GitHub');
});

test('Consent: asked at start and at end, never twice for the same moment', () => {
  assert.equal(M.consentDue({ cohortId: 'c2', starts: 1 }), 'start');
  assert.equal(M.consentDue({ cohortId: 'c2', starts: 1, given: [{ cohortId: 'c2', moment: 'start' }] }), null);
  assert.equal(M.consentDue({ cohortId: 'c2', ended: true, given: [{ cohortId: 'c2', moment: 'start' }] }), 'end');
  assert.equal(M.consentDue({}), null);
});

test('Track colours from the website: Technical wine, Governance teal, never blue or violet', () => {
  assert.equal(M.trackHue('Technical AI Safety'), 'brand');
  assert.equal(M.trackHue('AI Governance'), 'teal');
  const html = V.profileHtml(people().find((p) => p.uid === 'm-tara'), vmOf());
  assert.match(html, /pt-tag pt-c-teal">AI Governance/);
  assert.match(html, /pt-tag pt-c-brand">Technical AI Safety/);
  assert.doesNotMatch(html, /pt-c-(blue|violet)">(Technical|AI Governance)/);
});

test('C1 Face wall: each card is a face, the name and one quiet line; no labelled rows, no pills, no lock', () => {
  const vm = vmOf();
  const html = V.galleryHtml(vm);
  const cards = html.match(/<article class="pg-card"/g) || [];
  assert.equal(cards.length, vm.list.length);
  const one = V.cardHtml(people().find((p) => p.uid === 'm-dev'), SAMPLE_ME);
  assert.match(one, /data-row="m-dev" data-ctx="person" tabindex="0" role="button"/, 'hooks for the peek and the right-click menu');
  assert.match(one, /class="avatar pt-face"[^>]*width="112"/, 'a face 112 wide, never initials');
  assert.match(one, /<b class="pg-nm">Dev Nair<\/b><span class="pg-ln" title="Research engineer, Kochi">Research engineer, Kochi<\/span>/, 'role up to its first comma, then the city');
  for (const gone of ['pg-fl', 'pt-tag', 'pg-lock', 'Profile type', 'Expertise', 'Focus areas', 'Not shared']) assert.ok(!html.includes(gone), `${gone} is not on the wall`);
  assert.match(V.cardHtml(people()[0], SAMPLE_ME), /<span class="pg-ln" title="Data analyst, Bengaluru">You<\/span>/, 'my own card says You');
  const rahul = V.cardHtml(people().find((p) => p.uid === 'm-rahul'), SAMPLE_ME);
  assert.doesNotMatch(rahul, /Chennai/, 'a hidden city never reaches the card');
  assert.equal(M.quietLine({ role: 'A, B', city: 'Goa', fields: { role: false } }), 'Goa');
  assert.equal(M.quietLine({ role: '', city: '' }), '');
});

test('C1 head: one title, then search, Everyone / My group and My profile; the old guard line, count and filters are gone', () => {
  const html = V.galleryHtml(vmOf());
  assert.equal((html.match(/<h1/g) || []).length, 1);
  assert.match(html, /<input id="pg-q" type="search" placeholder="Name, role or city"/);
  assert.match(html, /data-seg="all" aria-pressed="true">Everyone<\/button><button type="button" data-seg="group" aria-pressed="false">My group/);
  assert.match(V.galleryHtml(vmOf({ f: { who: 'group' } })), /data-seg="group" aria-pressed="true"/);
  assert.match(html, /data-act="me">My profile<\/button>/);
  for (const gone of ['pg-guard', 'data-fm', 'data-act="rules"', 'pg-open', 'data-left', 'pg-sub']) assert.ok(!html.includes(gone), `${gone} left the page`);
  assert.match(V.galleryHtml(vmOf({ list: [] })), /No one matches\. Try a city or a role\./);
  assert.match(V.galleryHtml(vmOf({ left: 0 })), /class="pg-cap"/, 'the cap still says so when it is reached');
  assert.match(V.sheetHtml(vmOf()), /Community rules/, 'the rules live in My profile');
});

test('C1 profile: face, name, role and city, the rows, the link behind a click, and the open view line', () => {
  const p = people().find((x) => x.uid === 'm-dev');
  const closed = V.profileHtml(p, vmOf());
  assert.match(closed, /class="avatar pt-face"[^>]*width="96"[^>]*><h2 id="pv-h">Dev Nair<\/h2><p>Research engineer, interpretability, Kochi<\/p>/);
  assert.deepEqual([...closed.matchAll(/<dt>([^<]+)<\/dt>/g)].map((x) => x[1]), ['Open to', 'Track', 'Profile type', 'Affiliation', 'Expertise', 'Focus areas', 'Where', 'Projects', 'Link']);
  assert.match(closed, /data-act="reveal" data-id="m-dev"><svg[^]*?<span>Show their link<\/span>/);
  assert.match(closed, /38 of 50 left today\./);
  assert.doesNotMatch(closed, /github\.com/, 'the link is not in the page before the click');
  assert.match(closed, /Dev sees that you opened this\./);
  assert.match(closed, /class="pg-wm" aria-hidden="true"><span>Pooja Bhat, member P 2041, /);
  const open = V.profileHtml(p, vmOf({ revealed: new Set(['m-dev']) }));
  assert.match(open, /href="https:\/\/github\.com\/devnair-sample" target="_blank" rel="noopener noreferrer nofollow"/);
  assert.match(open, /<span title="github\.com\/devnair-sample">github\.com\/devnair-sample<\/span>/, 'a long link ends in an ellipsis with its full text as the title');
  assert.match(V.profileHtml(p, vmOf({ left: 0 })), /data-act="reveal" data-id="m-dev" disabled/);
  assert.match(V.profileHtml(people().find((x) => x.uid === 'm-sneha'), vmOf()), /Only Group D sees this profile/);
  const rahul = V.profileHtml(people().find((x) => x.uid === 'm-rahul'), vmOf());
  assert.doesNotMatch(rahul, /Chennai</, 'a hidden city never reaches the profile');
  const hid = V.profileHtml({ ...p, fields: { bio: false, open: false, cohort: false } }, vmOf());
  assert.doesNotMatch(hid, /interpretability experiments|<dt>Open to|<dt>Where/, 'hidden fields leave their rows out');
  const me = V.profileHtml(people()[0], vmOf());
  assert.match(me, /This is how members see you/);
  assert.doesNotMatch(me, /data-act="reveal"|sees that you opened/);
  assert.doesNotMatch(closed + me, /Say hello/, 'no message channel is invented');
});

test('C1 layout: the 148 grid, three columns and the bottom sheet at phone width, website type scale, guards kept', () => {
  const css = readFileSync(new URL('./people-gallery.css', import.meta.url), 'utf8');
  assert.match(css, /\.pg-grid \{ display: grid; grid-template-columns: repeat\(auto-fill, minmax\(148px, 1fr\)\); gap: 28px 16px;/);
  assert.match(css, /\.pg-card \.pt-face \{ width: 112px; height: 112px;/);
  assert.match(css, /\.pg-ln \{[^}]*-webkit-line-clamp: 2;/, 'the quiet line wraps to two lines before its ellipsis (its full text is the title), U87');
  assert.match(css, /\.pg-wm \{[^}]*z-index: 0;/, 'the watermark sits behind the cards, never over a face (U87)');
  assert.match(css, /\.pt-peek\.pg-peek \{ width: min\(420px, calc\(100vw - 32px\)\); \}/);
  assert.match(css, /\.pv \{ position: relative; display: grid; grid-template-columns: minmax\(0, 1fr\);/, 'the profile column never grows past the panel');
  const phone = css.slice(css.indexOf('@media (max-width: 760px)'));
  assert.match(phone, /\.pg-grid \{ grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/);
  assert.match(phone, /\.pg-card \.pt-face \{ width: 88px; height: 88px; \}/);
  assert.match(phone, /\.pt-peek\.pg-peek \{ z-index: 66; top: auto; left: 8px; right: 8px; bottom: 8px; width: auto;/, 'a bottom sheet on a phone');
  assert.match(phone, /\.pg \{ padding: 12px 16px 48px; \}/, '16 px gutters at 390');
  const page = css.slice(0, css.indexOf('/* the watermark')) + css.slice(css.indexOf('/* the profile, inside'), css.indexOf('/* dialogs:'));
  const sizes = [...page.matchAll(/font(?:-size)?:[^;]*?(\d+)px/g)].map((m) => Number(m[1]));
  for (const n of sizes) assert.ok([13, 17, 24, 32].includes(n), `${n} px is on the website frame scale`);
  assert.match(css, /\.pg-wm \{[^}]*opacity: \.035;/);
  assert.match(css, /html\.pg-veil \.pg-wrap[^{]*\{ filter: blur\(14px\)/);
  assert.match(css, /@media print \{\s*\.pg, \.pg-peek, \.pg-layer \{ display: none !important; \}/);
  assert.doesNotMatch(css, /#(?:2563EB|3B82F6|7C3AED|8B5CF6)/i, 'never blue or violet');
});

test('C1 client: Everyone / My group, right-click and long press through the kit, no filter menus left', () => {
  const client = readFileSync(new URL('./people-gallery.client.js', import.meta.url), 'utf8');
  assert.match(client, /S\.f\.who = seg\.dataset\.seg === 'group' \? 'group' : ''/);
  assert.match(client, /bindMenu\(root, '\.pg-card'/, 'right-click and long press (ui/ctx.js) on every card');
  assert.match(client, /label: 'Show their link'/);
  assert.doesNotMatch(client, /filterMenu|data-fm|fitPills/);
  assert.match(client, /rowSelector: '\.pg-card'/);
});

test('Consent card, My profile and privacy, the check, the paused screen with the appeal to Maithili', () => {
  const c = V.consentHtml('start', vmOf(), 'everyone');
  assert.match(c, /Who can see your profile\?/);
  assert.equal((c.match(/role="radio"/g) || []).length, 3);
  assert.match(V.consentHtml('end', vmOf(), 'group'), /Keep your profile visible\?/);
  assert.match(V.consentHtml('start', vmOf(), 'group'), /Only the people in Group B can see you/);
  assert.match(V.sheetHtml(vmOf()), /data-who="nobody" aria-checked="false"/);
  assert.match(V.checkHtml(), /A quick check/);
  const z = V.pausedHtml(M.pausedWhy(['webdriver'], ['even']));
  assert.match(z, /We paused access to Community/);
  assert.match(z, /data-act="appeal">Write to Maithili/);
  assert.match(V.appealHtml(), /maxlength="1000"/);
});

test('Everything escapes; no em or en dashes', () => {
  const bad = { ...people()[1], uid: 'x"><b>', name: '<img src=x onerror=1>', aff: '"><script>', exp: ['<i>'], link: '' };
  const html = V.cardHtml(bad, SAMPLE_ME) + V.profileHtml(bad, vmOf()) + V.reportHtml(bad);
  assert.doesNotMatch(html, /<img src=x|<script>|<i>|x"><b>/);
  const all = V.galleryHtml(vmOf()) + V.galleryHtml(vmOf({ list: [], f: { who: 'group' } })) + V.profileHtml(people()[1], vmOf()) + V.consentHtml('start', vmOf(), 'everyone') + V.consentHtml('end', vmOf(), 'nobody') + V.sheetHtml(vmOf()) + V.checkHtml() + V.pausedHtml('x') + V.appealHtml() + V.rulesHtml() + V.capHtml();
  assert.doesNotMatch(all, DASH);
  for (const f of ['people-gallery.model.js', 'people-gallery.view.js', 'people-gallery.client.js', 'people-gallery.data.js', 'people-gallery.css', 'people-gallery.mock.js']) assert.doesNotMatch(readFileSync(new URL(f, import.meta.url), 'utf8'), DASH, f);
});

test('Live data: a profile document never carries the link; the owner writes only the known fields', () => {
  const p = fromDoc('u1', { name: 'A', visibility: 'group', groupId: 'g', link: 'https://x.org', fields: { city: false, other: false }, exp: ['a', 1, 'b'], evil: '<x>' });
  assert.equal(p.link, '');
  assert.deepEqual(p.fields, { city: false });
  assert.deepEqual(p.exp, ['a', 'b']);
  assert.equal(fromDoc('u2', { visibility: 'public' }).visibility, 'nobody');
  const d = profileDoc({ ...people()[0], evil: 1 });
  assert.deepEqual(Object.keys(d).sort(), ['aff', 'bio', 'city', 'cohort', 'exp', 'fields', 'foc', 'groupId', 'groupName', 'hasLink', 'hub', 'name', 'open', 'paused', 'role', 'tracks', 'type'].sort());
  assert.equal(d.hasLink, true);
  assert.equal(d.paused, false, 'S21: paused is always written, so lists can leave paused profiles out');
  assert.equal(profileDoc({ ...people()[0], paused: true }).paused, true);
  const data = readFileSync(new URL('./people-gallery.data.js', import.meta.url), 'utf8');
  assert.equal((data.match(/where\('paused', '==', false\)/g) || []).length, 2, 'both list queries leave paused profiles out');
});

test('R4-1: a field the member switched off is left out of the profile document, kept only in their own hidden doc', () => {
  assert.equal('role' in profileDoc({ role: 'x', fields: { role: false } }), false);
  const base = { ...people()[0], fields: { role: false, city: false, bio: false, open: false, cohort: false } };
  const d = profileDoc(base);
  for (const k of ['role', 'city', 'bio', 'open', 'cohort', 'groupName', 'hub']) assert.equal(k in d, false, `${k} is not written`);
  assert.deepEqual(d.fields, { role: false, city: false, bio: false, open: false, cohort: false });
  assert.ok(d.groupId && d.exp.length, 'the rest is still written');
  const h = hiddenDoc(base);
  assert.equal(h.role, base.role);
  assert.equal(h.groupName, base.groupName);
  assert.deepEqual(hiddenDoc(people()[0]), {}, 'nothing switched off, nothing kept');
  const on = profileDoc(people()[0]);
  assert.equal(on.role, people()[0].role, 'switched on, the value is written');
  const data = readFileSync(new URL('./people-gallery.data.js', import.meta.url), 'utf8');
  assert.match(data, /fromDoc\(uid, \{ \.\.\.kept, \.\.\.p\.data\(\) \}\)/, 'my own view fills switched off values from the hidden doc');
});

test('R4-2: a view row with my name only when the person may see my profile; otherwise counted without a name', () => {
  const dev = people().find((p) => p.uid === 'm-dev');
  const zoya = people().find((p) => p.uid === 'm-zoya');
  const vm = (my, mine = people()[0]) => ({ me: SAMPLE_ME, my, mine });
  assert.equal(M.viewNamed(M.myCard(vm({ who: 'everyone' })), dev), true);
  assert.equal(M.viewNamed(M.myCard(vm({ who: 'group' })), dev), false, 'My group only, Dev is outside the group');
  assert.equal(M.viewNamed(M.myCard(vm({ who: 'group' })), zoya), true, 'inside the group');
  assert.equal(M.viewNamed(M.myCard(vm({ who: 'everyone', paused: true })), dev), false, 'paused');
  assert.equal(M.viewNamed(M.myCard(vm({ who: 'nobody' })), dev), false, 'hidden');
  const client = readFileSync(new URL('./people-gallery.client.js', import.meta.url), 'utf8');
  assert.equal((client.match(/store\?\.view\(/g) || []).length, 1, 'one place writes a view row');
  assert.match(client, /if \(p && M\.viewNamed\(M\.myCard\(vm\(\)\), p\)\) store\?\.view\(p, me\.name\)/, 'and only behind viewNamed');
});

test('R4-3: the wall says opens are seen; the profile line follows the same test that writes the view row', () => {
  assert.match(V.galleryHtml(vmOf()), /data-views><svg[^]*?<span>Opening a profile tells that person you looked, when they can see your profile too\.<\/span>/);
  assert.match(V.galleryHtml(vmOf({ list: [] })), /data-views/, 'also on an empty wall');
  const dev = people().find((p) => p.uid === 'm-dev');
  assert.match(V.profileHtml(dev, vmOf()), /Dev sees that you opened this\./);
  for (const my of [{ who: 'nobody' }, { who: 'group' }, { who: 'everyone', paused: true }]) {
    const html = V.profileHtml(dev, vmOf({ my }));
    assert.doesNotMatch(html, /sees that you opened this/, JSON.stringify(my));
    assert.match(html, /Your open is counted, your name is not shown\./);
  }
});

test('R4-4: the revealed link goes through normaliseLink where it is drawn; a script link draws no href', () => {
  const dev = people().find((p) => p.uid === 'm-dev');
  for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<b>', 'https://a:b@x.org']) {
    const html = V.profileHtml({ ...dev, link: bad }, vmOf({ revealed: new Set(['m-dev']) }));
    assert.doesNotMatch(html, /href="(?!https?:\/\/)/i, bad);
    assert.doesNotMatch(html, /href="[^"]*(javascript|data:)/i, bad);
    assert.match(html, /This link does not look right, so it is not shown\./);
  }
  assert.match(V.profileHtml(dev, vmOf({ revealed: new Set(['m-dev']) })), /href="https:\/\/github\.com\/devnair-sample"/);
  assert.match(readFileSync(new URL('./people-gallery.view.js', import.meta.url), 'utf8'), /import \{ normaliseLink \} from '\.\.\/ui\/link\.js';/);
});

test('The page: noindex, robots.txt and ai.txt keep AI crawlers out of Community', () => {
  const page = readFileSync(new URL('../pages/account/people.astro', import.meta.url), 'utf8');
  assert.match(page, /<meta name="robots" content="noindex, nofollow, noarchive, nosnippet, noimageindex">/);
  const robots = readFileSync(new URL('../../static/robots.txt', import.meta.url), 'utf8');
  for (const b of ['GPTBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended', 'CCBot', 'Bytespider', 'Applebot-Extended']) assert.match(robots, new RegExp(`User-agent: ${b}\\n`));
  assert.match(robots, /Disallow: \/account\/people\n/);
  assert.match(readFileSync(new URL('../../static/ai.txt', import.meta.url), 'utf8'), /User-Agent: \*\nDisallow: \/account\/people/);
});
