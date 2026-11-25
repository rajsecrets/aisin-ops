// People gallery (Community): who may see whom, the filters, the cap, the watermark, the signals, the markup.
//   node --test web/src/astro/member/people-gallery.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as M from './people-gallery.model.js';
import { fromDoc, profileDoc } from './people-gallery.data.js';
import { SAMPLE_ME, SAMPLE_PEOPLE } from './people-gallery.mock.js';
import * as V from './people-gallery.view.js';

const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const people = () => SAMPLE_PEOPLE.map((p) => ({ ...p, link: M.safeLink(p.link) }));
const vmOf = (over = {}) => ({ me: SAMPLE_ME, f: {}, rules: false, left: 38, stamp: M.stampOf(SAMPLE_ME, Date.UTC(2026, 10, 24, 14, 12), 'Asia/Kolkata'), list: M.galleryOf(people(), SAMPLE_ME), revealed: new Set(), viewers: [], linkOpens: [], my: { who: 'everyone' }, mine: people()[0], ...over });

test('Only opted in profiles show: everyone, or my group; nobody, paused and other groups never', () => {
  const list = M.galleryOf(people(), SAMPLE_ME).map((p) => p.uid);
  assert.ok(list.includes('m-sneha'), 'my group sees a group-only profile');
  assert.ok(!list.includes('m-kabir') && !list.includes('m-zoya'), 'another group does not');
  assert.ok(!list.includes('m-hidden') && !list.includes('m-paused'));
  assert.equal(list[0], SAMPLE_ME.uid, 'the viewer first');
  assert.equal(M.visibleTo({ uid: 'x', visibility: 'group', groupId: '' }, { uid: 'y', groupId: '' }), false, 'no group never matches no group');
  assert.equal(M.visibleTo({ uid: 'x', visibility: 'EVERYONE' }, SAMPLE_ME), false, 'unknown words are hidden');
});

test('Filters and search; a hidden field is never searched or filtered on', () => {
  const ps = people();
  assert.deepEqual(M.galleryOf(ps, SAMPLE_ME, { type: 'Students' }).map((p) => p.uid).sort(), ['m-arjun', 'm-sneha']);
  assert.deepEqual(M.galleryOf(ps, SAMPLE_ME, { q: 'reward' }).map((p) => p.uid), []);
  assert.ok(M.galleryOf(ps, SAMPLE_ME, { q: 'interpretability' }).some((p) => p.uid === 'm-dev'));
  assert.equal(M.galleryOf(ps, SAMPLE_ME, { city: 'Chennai' }).length, 0, 'Rahul hid his city');
  assert.ok(!M.filterValues(ps, SAMPLE_ME, 'city').includes('Chennai'));
  assert.ok(!M.filterValues(ps, SAMPLE_ME, 'type').includes(undefined));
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

test('Cards: 4 Photo cards, five fixed rows, a face never initials, a lock on group-only, hooks for the client', () => {
  const html = V.galleryHtml(vmOf());
  const cards = html.match(/<article class="pg-card"/g) || [];
  assert.equal(cards.length, vmOf().list.length);
  const one = V.cardHtml(people().find((p) => p.uid === 'm-sneha'), SAMPLE_ME);
  assert.deepEqual([...one.matchAll(/class="pg-fl">([^<]+)</g)].map((x) => x[1]), ['Profile type', 'Affiliation', 'Location', 'Expertise', 'Focus areas']);
  assert.match(one, /class="avatar pt-face|class="pt-face/);
  assert.match(one, /class="pg-lock" title="Only Group D can see this person"/, 'a group-only profile says so');
  assert.doesNotMatch(V.cardHtml(people().find((p) => p.uid === 'm-dev'), SAMPLE_ME), /pg-lock/);
  assert.match(one, /data-row="m-sneha" data-ctx="person" tabindex="0" role="button"/);
  assert.match(html, /<b data-left>38<\/b> of 50/);
});

test('Profile: link shows only after Connect, watermark per viewer at 3.5 per cent, the open view line', () => {
  const p = people().find((x) => x.uid === 'm-dev');
  const closed = V.profileHtml(p, vmOf());
  assert.match(closed, /data-act="reveal" data-id="m-dev"/);
  assert.doesNotMatch(closed, /github\.com/, 'the link is not in the page before Connect');
  assert.match(closed, /Your view shows to Dev/);
  assert.match(closed, /class="pg-wm" aria-hidden="true"><span>Priya Sharma, member P 2041, /);
  const open = V.profileHtml(p, vmOf({ revealed: new Set(['m-dev']) }));
  assert.match(open, /href="https:\/\/github\.com\/devnair-sample" target="_blank" rel="noopener noreferrer nofollow"/);
  assert.match(V.profileHtml(p, vmOf({ left: 0 })), /data-act="reveal" data-id="m-dev" disabled/);
  const css = readFileSync(new URL('./people-gallery.css', import.meta.url), 'utf8');
  assert.match(css, /\.pg-wm \{[^}]*opacity: \.035;/);
  assert.match(css, /html\.pg-veil \.pg-wrap[^{]*\{ filter: blur\(14px\)/);
  assert.match(css, /@media print \{\s*\.pg, \.pg-peek, \.pg-layer \{ display: none !important; \}/);
});

test('Consent card, My profile and privacy, the check, the paused screen with the appeal to Maithili', () => {
  const c = V.consentHtml('start', vmOf(), 'everyone');
  assert.match(c, /Who can see your profile\?/);
  assert.equal((c.match(/role="radio"/g) || []).length, 3);
  assert.match(V.consentHtml('end', vmOf(), 'group'), /Keep your profile visible\?/);
  assert.match(V.consentHtml('start', vmOf(), 'group'), /Only the people in Group D can see you/);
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
  const all = V.galleryHtml(vmOf()) + V.profileHtml(people()[1], vmOf()) + V.consentHtml('start', vmOf(), 'everyone') + V.consentHtml('end', vmOf(), 'nobody') + V.sheetHtml(vmOf()) + V.checkHtml() + V.pausedHtml('x') + V.appealHtml() + V.rulesHtml() + V.capHtml();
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

test('The page: noindex, robots.txt and ai.txt keep AI crawlers out of Community', () => {
  const page = readFileSync(new URL('../pages/account/people.astro', import.meta.url), 'utf8');
  assert.match(page, /<meta name="robots" content="noindex, nofollow, noarchive, nosnippet, noimageindex">/);
  const robots = readFileSync(new URL('../../static/robots.txt', import.meta.url), 'utf8');
  for (const b of ['GPTBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended', 'CCBot', 'Bytespider', 'Applebot-Extended']) assert.match(robots, new RegExp(`User-agent: ${b}\\n`));
  assert.match(robots, /Disallow: \/account\/people\n/);
  assert.match(readFileSync(new URL('../../static/ai.txt', import.meta.url), 'utf8'), /User-Agent: \*\nDisallow: \/account\/people/);
});
