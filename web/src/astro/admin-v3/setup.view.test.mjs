// The new Admin (v3), the Setup assistant: the store (settings.setup.js), the first-run rule, the drawing (setup.view.js)
// and the wiring into the frame and Settings. Checked against mockups/m17-setup round 2 (owner approved 24 Nov 2026).
//   node --test web/src/astro/admin-v3/setup.view.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as St from './settings.setup.js';
import * as V from './setup.view.js';
import { V3_PAGES } from './pages.js';
import { PARENT } from './shell.views.js';
import { PAGES } from '../admin-v2/shell.js';
import { VOICE_DEFAULT } from './settings.voice.js';

const here = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const memory = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
};
const base = (over = {}) => ({
  step: 0,
  me: { name: 'Owner', role: 'admin' },
  org: { name: 'Org', short: '', site: '' },
  brand: '#9B1C2E',
  voice: { ...VOICE_DEFAULT },
  programs: St.PROGRAMS_DEFAULT.map((p) => ({ ...p })),
  tOpen: -1,
  zone: 'Asia/Kolkata',
  zoneFrom: 'browser',
  zoneSet: false,
  tzOpen: false,
  problem: '',
  saveNote: '',
  ...over,
});

test('store: the defaults are crimson, Technical in wine and Governance in deep teal, nothing done', () => {
  const s = St.cleanSetup(undefined);
  assert.equal(s.brand, '#9B1C2E');
  assert.deepEqual(s.programs, [{ name: 'Technical', colour: '#5A1A2A' }, { name: 'Governance', colour: '#123B3D' }]);
  assert.equal(s.done, 0);
  assert.equal(s.zone, '');
});

test('store: every value is checked on the way in and out', () => {
  const s = St.cleanSetup({ brand: 'red', short: '<b>AISIN</b>', site: 'javascript:alert(1)', zone: '../../x', programs: [{ name: 'A', colour: 'url(x)' }, { name: 'a' }, { name: '' }, { name: '<img src=x>' }], done: 'x' });
  assert.equal(s.brand, '#9B1C2E');
  assert.doesNotMatch(s.short, /[<>]/);
  assert.equal(s.site, '');
  assert.equal(s.zone, '');
  assert.equal(s.done, 0);
  assert.equal(s.programs.length, 2, 'duplicates (any case) and empty names go');
  assert.match(s.programs[0].colour, /^#[0-9A-F]{6}$/);
  assert.doesNotMatch(s.programs[1].name, /[<>]/);
  assert.equal(St.cleanSetup({ site: 'aisafetyindia.org' }).site, 'https://aisafetyindia.org');
  assert.equal(St.cleanSetup({ zone: 'America/Argentina/Buenos_Aires' }).zone, 'America/Argentina/Buenos_Aires');
  assert.equal(St.cleanPrograms(Array.from({ length: 20 }, (_, i) => ({ name: `P${i}` }))).length, St.PROGRAMS_MAX);
});

test('store: save and load go through the same check; a broken store gives the defaults', () => {
  const m = memory();
  St.saveSetup({ brand: '#123456', programs: [{ name: 'Evals', colour: '#00657c' }], done: 5 }, m);
  const back = St.loadSetup(m);
  assert.equal(back.brand, '#123456');
  assert.deepEqual(back.programs, [{ name: 'Evals', colour: '#00657C' }]);
  assert.equal(back.done, 5);
  m.setItem(St.SETUP_KEY, '{not json');
  assert.equal(St.loadSetup(m).brand, '#9B1C2E');
  assert.doesNotThrow(() => St.saveSetup({}, { setItem: () => { throw new Error('full'); } }));
});

test('programs: plain problems, and a new one takes the first unused colour', () => {
  const list = St.PROGRAMS_DEFAULT.map((p) => ({ ...p }));
  assert.equal(St.programProblem('', list), 'Write the track name.');
  assert.equal(St.programProblem('technical', list), 'technical is already on the list.');
  assert.equal(St.programProblem('x'.repeat(41), list), 'Keep the name under 40 letters.');
  assert.equal(St.programProblem('Evals', list), '');
  assert.equal(St.nextColour(list), '#1E2042');
  assert.equal(St.orgProblem({ name: '' }), 'Enter your organisation name');
  assert.equal(St.orgProblem({ name: 'Org', site: 'not a site' }), 'Enter the website like aisafetyindia.org');
  assert.equal(St.orgProblem({ name: 'Org', site: 'aisafetyindia.org' }), '');
});

test('first run: an admin on an organisation with no home zone, once; the sample only when asked', () => {
  const admin = { role: 'admin' };
  assert.equal(St.isFirstRun({ me: admin, org: {} }), true);
  assert.equal(St.isFirstRun({ me: admin, org: { homeZone: 'Asia/Kolkata' } }), false, 'an organisation already set up');
  assert.equal(St.isFirstRun({ me: admin, org: {}, done: 1 }), false, 'finished or put off');
  assert.equal(St.isFirstRun({ me: { role: 'operator' }, org: {} }), false, 'never for an operator');
  assert.equal(St.isFirstRun({ me: admin, org: {}, mock: true }), false, 'the sample never jumps by itself');
  assert.equal(St.isFirstRun({ me: admin, org: {}, mock: true, ask: true }), true);
  // the layout's boot says the same rule (it is text, so it cannot import the function)
  const layout = here('../layouts/AdminApple.astro');
  assert.match(layout, /const firstRunBoot = pageKey === 'today' && !who \?/);
  assert.match(layout, /s\.me\.role !== 'admin'/);
  assert.match(layout, /localStorage\.getItem\('aisin\.v3\.setup'\)/);
  assert.match(layout, /if \(!done && !\(s\.org && s\.org\.homeZone\)\) location\.replace\('\/admin-v3\/setup' \+ location\.search\)/);
  assert.match(layout, /review\.mock && \(review\.as \|\| 'owner'\) === 'owner' && new URLSearchParams\(location\.search\)\.get\('firstrun'\) === '1'/);
  assert.equal(St.SETUP_KEY, 'aisin.v3.setup');
  assert.equal(V.withoutFirstRun('?mock=1&firstrun=1&as=owner'), '?mock=1&as=owner');
  assert.equal(V.withoutFirstRun('?firstrun=1'), '');
});

test('welcome: one card, the serif title, two true ticks, Not now and Start; no progress yet', () => {
  const html = V.pageHtml(base());
  assert.match(html, /<h1 class="su-h" id="su-h" tabindex="-1">Let.s set up your organisation<\/h1>/);
  assert.match(html, /3 short steps/);
  assert.match(html, /Signed in as Owner, an owner/);
  assert.match(html, /data-act="later">Not now/);
  assert.match(html, /data-go="next">Start/);
  assert.doesNotMatch(html, /su-prog/);
});

test('organisation: name, short name, website and the colour picker slot, step 1 of 3', () => {
  const html = V.pageHtml(base({ step: 1, org: { name: '<script>x</script>', short: '', site: '' } }));
  assert.match(html, /aria-valuenow="1"/);
  assert.match(html, /Step 1 of 3/);
  assert.match(html, /id="su-oname"[^>]*value="&lt;script&gt;x&lt;\/script&gt;"/);
  assert.doesNotMatch(html, /<script>x/);
  assert.match(html, /id="su-oshort"/);
  assert.match(html, /id="su-osite"[^>]*inputmode="url"/);
  assert.match(html, /<div id="su-brand" class="su-col"><\/div>/);
  assert.match(html, /<form class="su-form" id="su-orgf" novalidate>/);
  assert.match(html, /type="submit"[^>]*data-go="next">Continue/);
});

test('who signs: three choices, the persona with gender and eight faces, a live preview; own name; organisation only', () => {
  const p = V.pageHtml(base({ step: 2 }));
  assert.equal((p.match(/data-vmode="/g) || []).length, 3);
  assert.match(p, /data-vmode="persona"><b>Use a persona/);
  assert.match(p, /aria-checked="true" data-vmode="persona"/);
  assert.match(p, /id="su-pname"[^>]*value="Maithili"/);
  assert.equal((p.match(/data-gender="/g) || []).length, 4);
  assert.match(p, /aria-checked="true" data-gender="female"/);
  assert.equal((p.match(/data-av="/g) || []).length, 8);
  assert.match(p, /aria-checked="true" data-av="maithili"/);
  assert.doesNotMatch(p, /data-face=/, 'a face button is not a person: no data-face hook');
  assert.match(p, /Maithili will get back to you/);
  assert.match(p, /From: Maithili at Org/);
  const own = V.pageHtml(base({ step: 2, voice: { ...VOICE_DEFAULT, mode: 'own', ownName: 'Ritu <b>' } }));
  assert.match(own, /id="su-own"[^>]*autocomplete="name"/);
  assert.match(own, /Ritu b will get back to you/, "cleanVoice drops angle brackets");
  assert.doesNotMatch(own, /id="su-pname"/);
  const org = V.pageHtml(base({ step: 2, voice: { ...VOICE_DEFAULT, mode: 'org' } }));
  assert.match(org, /We will get back to you/);
  assert.match(org, /From: Org</);
});

test('programs: a row each with its Tonal pill, colour and remove, right click, the add box, the time zone', () => {
  const html = V.pageHtml(base({ step: 3, programs: [{ name: 'Technical', colour: '#5A1A2A' }, { name: 'Gov "x"', colour: '#123B3D' }], tOpen: 1 }));
  assert.equal((html.match(/data-ctx="program"/g) || []).length, 2);
  assert.equal((html.match(/<section class="su-card[^"]*" data-ctx="setup"/g) || []).length, 1); // the card's own right-click menu
  assert.match(html, /<span class="pt-tag pt-tone su-pill" data-tone="#5A1A2A">Technical<\/span>/);
  assert.match(html, /aria-label="Colour for Gov &quot;x&quot;"/);
  assert.match(html, /data-tcol="1" aria-expanded="true"/);
  assert.match(html, /<div class="su-tcp" id="su-tcp"><\/div>/);
  assert.match(html, /data-rm="0" aria-label="Remove Technical"/);
  assert.match(html, /id="su-tin" class="pt-finput"[^>]*maxlength="40"/);
  assert.match(html, /<b>Asia\/Kolkata<\/b>/);
  assert.match(html, /, detected<\/small>/);
  assert.match(html, /data-act="tz" aria-expanded="false"[^>]*>Change/);
  assert.match(html, /Step 3 of 3/);
  assert.doesNotMatch(html, /style=/);
  const open = V.pageHtml(base({ step: 3, tzOpen: true, zoneFrom: 'org' }));
  assert.match(open, /id="su-tzq" class="pt-finput su-tzq"/);
  assert.match(open, /role="listbox"/);
  assert.match(open, /, as saved<\/small>/);
  assert.match(V.pageHtml(base({ step: 3, programs: [] })), /No tracks yet/);
});

test('time zones: words from the browser, a search, the current one marked', () => {
  const z = V.zoneBits('Asia/Kolkata', new Date('2026-11-25T00:00:00Z'));
  assert.equal(z.city, 'Kolkata');
  assert.equal(z.off, 'UTC+5:30');
  assert.equal(V.zoneName('Asia/Calcutta'), 'Asia/Kolkata');
  assert.equal(V.zoneName(''), 'UTC');
  const all = ['Asia/Kolkata', 'Europe/Berlin', 'America/New_York'].map((x) => V.zoneBits(x));
  assert.deepEqual(V.zoneHits(all, 'berlin').map((x) => x.z), ['Europe/Berlin']);
  assert.equal(V.zoneHits(all, '').length, 3);
  const list = V.zoneListHtml(V.zoneHits(all, 'kol'), 'Asia/Kolkata');
  assert.match(list, /role="option" aria-selected="true" data-zone="Asia\/Kolkata"/);
  assert.match(V.zoneListHtml([], ''), /No time zone matches/);
});

test('ready: what is on, the save note when the zone failed, Settings for calendar and mail, Open Today', () => {
  const html = V.pageHtml(base({ step: 4, org: { name: 'A & B', short: '', site: '' }, saveNote: 'The time zone did not save. Set it in Settings, Time zone.' }));
  assert.match(html, /You are ready/);
  assert.match(html, /A &amp; B is set up/);
  assert.match(html, /<span>Signs as<\/span><b>Maithili, A &amp; B<\/b>/);
  assert.match(html, /data-tone="#5A1A2A">Technical/);
  assert.match(html, /role="alert">The time zone did not save/);
  assert.match(html, /Connect mail, Calendar and Slack in <a href="\/admin-v3\/settings#s-services"/, 'the same words as the Today checklist');
  // it ends on the first cohort (first-run test), with Today as the second way out
  assert.match(html, /href="\/admin-v3\/settings#cohort-new" data-act="open">Create your first cohort/);
  assert.match(html, /href="\/admin-v3\/today" data-act="today">Go to Today/);
  assert.match(html, /<span>Tracks<\/span>/);
});

test('the page: in the frame, Back to Settings, a Settings row for admins, no dashes, no inline handlers, the grid', () => {
  assert.ok(V3_PAGES.includes('setup'));
  assert.equal(PARENT.setup, 'settings');
  const p = PAGES.find((x) => x.key === 'setup');
  assert.ok(p && p.v3only && p.scope === 'org');
  assert.match(here('settings.view.js'), /linkRow\(PAGES\.setup, title\('Setup assistant'/);
  assert.match(here('../pages/admin-v3/setup.astro'), /active="setup"/);
  for (const f of ['setup.view.js', 'setup.client.js', 'settings.setup.js', 'setup.css', 'setup.astro', '../pages/admin-v3/setup.astro']) {
    const s = here(f);
    assert.doesNotMatch(s, DASH, f);
    assert.doesNotMatch(s, /\son[a-z]+=["']/, f);
  }
  // the client writes the voice with the Settings code and gates on the admin role before drawing
  const c = here('setup.client.js');
  assert.match(c, /saveVoice\(/);
  assert.match(c, /saveSetup\(/);
  assert.match(c, /zoneRequest\(/);
  assert.match(c, /shell\?\.me\?\.role !== 'admin'/);
  // sample values only in review mode
  assert.match(c, /org: R\.mock \? \{ \.\.\.SAMPLE_ORG \}/);
  const css = here('setup.css');
  assert.match(css, /max-width: calc\(var\(--ax-w-list\) - 160px\)/);
});

test('first-run words: the organisation, tracks (one name), and the colour preview reads as a preview, not a live button', () => {
  const all = [0, 1, 2, 3, 4].map((step) => V.pageHtml(base({ step }))).join('');
  assert.doesNotMatch(all.replace(/<[^>]*>/g, ' '), /Operations|[Pp]rogram/, 'say organisation and tracks');
  const colour = readFileSync(new URL('../ui/colour.js', import.meta.url), 'utf8');
  assert.doesNotMatch(colour, /Apply now|easy to read|Text on the pill/);
  assert.match(colour, /pt-col-k">Preview</);
});
