// The new Admin (v3), Apps: the page's view, its review mode, and the Apps group in the menu (shell.views.js).
// The plan these check against: docs/build/ADMIN-V3-APPS-PLAN.md.
//   node --test web/src/astro/admin-v3/apps.view.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { MOCK_PEOPLE } from '../admin-v2/shell.mock.js';
import { esc } from '../../static/esc.js';
import * as limits from '../../../../shared/schemas/cohort-limits.js';
import { boot, makeChoices } from './apps.client.js';
import { readAll } from './apps.sources.js';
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

// ---------- the page: U3 Live and recent (docs/build/ADMIN-V3-DESIGN-FIX-PLAN.md, "U3 Suite home") ----------

// one fixed moment: Tue 1 Dec 2026, 9:40 pm in India (the samples' day, sample.today.js)
const NOW = Date.UTC(2026, 11, 1, 16, 10);
const MIN = 60000;
const H = 60 * MIN;
const D = 24 * H;
const O = { now: NOW, zone: 'Asia/Kolkata', mock: false };
const docs = [
  { id: 'd1', title: 'Specification gaming', week: 3, groupName: 'Group 4', updatedAt: NOW - 2 * MIN },
  { id: 'd2', title: 'Compute governance', week: 3, groupName: 'Group 2', updatedAt: NOW - 40 * MIN },
  { id: 'd3', title: 'Reward hacking', groupName: 'Group 6', updatedAt: NOW - 2 * H },
  { id: 'd4', title: 'Never written', updatedAt: 0 },
  { id: 'd5', title: 'In the bin', trashed: true, updatedAt: NOW - MIN },
];
const forms = [
  { id: 'f1', title: 'Week 3 feedback', state: 'Live', liveVersion: 2, answerCount: 18, closesAt: NOW + 3 * D },
  { id: 'f2', title: 'Delhi meetup sign up', state: 'Live', liveVersion: 1, answerCount: 42, closesAt: NOW + 10 * D },
  { id: 'f3', title: 'Course reflection', state: 'Draft', liveVersion: null, answerCount: 0 },
];
const decks = [
  { id: 'open-evening', title: 'Open evening: who controls AI?', code: '482913', theme: 'stage', live: true, by: { name: 'Kavya Iyer' }, kinds: ['map'] },
  { id: 'c2-class3', title: 'Class 3: alignment', code: '305118', theme: 'crimson', track: 'technical', used: 'Tue 17 Nov', by: { name: 'Aditya Rao' }, kinds: ['poll'], first: { type: 'poll', title: 'Which risk next week?' } },
  { id: 'gov-week4', title: 'Who audits the auditors?', code: '771204', theme: 'teal', track: 'governance', used: 'Thu 12 Nov', by: { name: 'Priya Das' }, kinds: ['spectrum'] },
  { id: 'intro', title: 'Intro to AI safety', theme: 'indigo', used: 'Not used yet', by: { name: 'Dev Nair' }, kinds: ['cloud'] },
];
const threads = [
  { id: 't_inbox_career', subject: 'Career advising', from: { name: 'Ritu Malhotra', address: 'ritu@example.com' }, date: new Date(NOW - 72 * MIN).toISOString() },
  { id: 't_inbox_problem', subject: 'Problem report', from: { name: 'Dev Anand', address: 'dev@example.com' }, date: new Date(NOW - 30 * H).toISOString() },
  { id: 't_inbox_vol', subject: 'Volunteering', from: { name: 'Shreya Pillai', address: 's@example.com' }, date: new Date(NOW - 54 * H).toISOString() },
];
const polls = [
  { id: 'p1', title: 'Judges sync', dates: ['2026-12-02'], startMin: 600, status: 'open', answers: [{ at: NOW - 20 * MIN }, { at: NOW - 95 * MIN }] },
  { id: 'p2', title: 'Advisor onboarding', status: 'booked', booked: { start: Date.UTC(2026, 10, 25, 10, 30) }, answers: [{ at: NOW - 8 * D }] },
];
const everything = (o = O) => [...V.fromDocs(docs, o), ...V.fromForms(forms, o), ...V.fromDecks(decks, o), ...V.fromThreads(threads, o), ...V.fromPolls(polls, o)];
const OWNER_MAY = { docs: true, forms: true, slides: true, email: true, calendar: true };

test('Suite home: the times read as people say them, 7:00 pm, never a 24 hour clock', () => {
  assert.equal(V.whenWords(NOW - 2 * MIN, NOW, 'Asia/Kolkata'), 'today 9:38 pm');
  assert.equal(V.whenWords(NOW - 25 * H, NOW, 'Asia/Kolkata'), 'yesterday 8:40 pm');
  assert.equal(V.whenWords(NOW - 20 * H, NOW, 'Asia/Kolkata'), 'today 1:40 am');
  assert.equal(V.whenWords(NOW - 7 * D, NOW, 'Asia/Kolkata'), 'Tue 24 Nov');
  assert.equal(V.whenWords(0, NOW, 'Asia/Kolkata'), '');
  assert.equal(V.usedAt('Tue 17 Nov', NOW, 'Asia/Kolkata') < NOW, true);
  assert.equal(V.usedAt('Thu 12 Nov', NOW, 'Asia/Kolkata') < V.usedAt('Tue 17 Nov', NOW, 'Asia/Kolkata'), true);
  assert.equal(V.usedAt('Not used yet', NOW, 'Asia/Kolkata'), 0);
  const html = V.renderSuite(V.suiteVm({ items: everything(), now: NOW }));
  assert.doesNotMatch(html, /\b([01]?\d|2[0-3]):[0-5]\d\b(?! ?[ap]m)/, 'no 24 hour time');
  assert.match(html, /Group 2, today 9:00 pm/);
});

test('Suite home: the live row shows only what is live, one tile per app, each a link straight in', () => {
  const vm = V.suiteVm({ items: everything(), now: NOW });
  assert.deepEqual(vm.live.map((t) => `${t.app}:${t.id}`), ['slides:open-evening', 'forms:f1', 'docs:d1'], 'the deck, the form that closes first, the doc written 2 min ago');
  const html = V.renderSuite(vm);
  assert.equal(count(html, /class="sui-lt"/g), 3);
  assert.match(html, /<h2 class="sui-sec" id="sui-lh">Live now<\/h2>/);
  assert.match(html, /href="\/slides\/deck\?d=open-evening&amp;v=present"[^>]*data-ctx="live"/, 'the live deck opens the presenter');
  assert.match(html, /href="\/forms\/results\?f=f1"[^>]*data-ctx="live"/, 'the form opens its answers');
  assert.match(html, /href="\/docs\/doc\?id=d1"[^>]*data-ctx="live"/, 'the doc opens the doc');
  assert.match(html, /Live, code 482 913/);
  assert.match(html, /<strong>18<\/strong> answers, closes Fri 4 Dec/);
  assert.match(html, /Group 4, edited 2 min ago/);
  assert.equal(count(html, /class="sui-dot"/g), 1, 'crimson only on the live deck');
  // nothing in the live row is said again in Recent
  for (const k of ['slides:open-evening', 'forms:f1', 'docs:d1']) assert.equal(count(html, new RegExp(`data-key="${k}"`, 'g')), 1, k);
});

test('Suite home: when nothing is live the live row and its label are not drawn', () => {
  const calm = everything({ ...O, now: NOW + 2 * D }).filter((it) => !it.live && !it.open && !it.writing);
  const vm = V.suiteVm({ items: calm, now: NOW + 2 * D });
  assert.deepEqual(vm.live, []);
  const html = V.renderSuite(vm);
  assert.doesNotMatch(html, /Live now|sui-lt|sui-live|sui-dot/);
  assert.match(html, /<h2 class="sui-sec" id="sui-rh">Recent<\/h2>/);
  // a form past its close is not taking answers, a doc written an hour ago is not being written
  const later = V.suiteVm({ items: [...V.fromForms(forms, { ...O, now: NOW + 11 * D }), ...V.fromDocs(docs, { ...O, now: NOW + H })], now: NOW + H });
  assert.deepEqual(later.live, []);
});

test('Suite home: recent files come from all five apps, newest first, two at most from one app, eight in all', () => {
  const vm = V.suiteVm({ items: everything(), now: NOW });
  assert.ok(vm.recent.length <= V.RECENT_MAX);
  assert.equal(vm.recent.length, 8);
  const apps = vm.recent.map((it) => it.app);
  for (const a of V.APP_KEYS) assert.ok(apps.includes(a), `${a} has a file`);
  for (const a of V.APP_KEYS) assert.ok(apps.filter((x) => x === a).length <= V.PER_APP, `${a}: at most ${V.PER_APP}`);
  const at = vm.recent.map((it) => it.at);
  assert.deepEqual(at, [...at].sort((a, b) => b - a), 'newest first');
  assert.deepEqual(vm.recent.slice(0, 2).map((it) => it.id), ['p1', 'd2'], 'the poll answered 20 min ago, then the doc from 40 min ago (the one written 2 min ago is live)');
  // never: a trashed doc, a doc never written
  assert.ok(!vm.recent.some((it) => ['d4', 'd5'].includes(it.id)));
  // one app with many files still leaves room for the rest
  const many = Array.from({ length: 12 }, (_, i) => ({ id: `x${i}`, title: `Doc ${i}`, updatedAt: NOW - (i + 1) * H }));
  const vm2 = V.suiteVm({ items: [...V.fromDocs(many, O), ...V.fromThreads(threads, O)], now: NOW });
  assert.equal(vm2.recent.filter((it) => it.app === 'docs').length, 2);
  assert.equal(vm2.recent.filter((it) => it.app === 'email').length, 2);
});

test('Suite home: each file is drawn as itself and opens its own page', () => {
  const html = V.renderSuite(V.suiteVm({ items: everything(), now: NOW }));
  // each picture holds the file's own words (U48): its title, then its first lines; never grey bars that read as loading
  const docPic = V.picHtml(V.fromDocs([{ ...docs[1], preview: { main: 'Who controls the chips decides who trains the frontier.' } }], O)[0].pic);
  assert.equal(docPic, '<span class="sui-pic sui-doc sui-txt" aria-hidden="true"><b class="sui-h">Compute governance</b><span class="sui-p">Who controls the chips decides who trains the frontier.</span></span>', 'a doc as its title and first lines');
  assert.match(html, /<span class="sui-pic sui-doc sui-txt" aria-hidden="true"><b class="sui-h">Compute governance<\/b><\/span>/, 'a doc with no lines read yet: its title alone');
  assert.match(html, /<span class="sui-pic sui-deck" data-tone="tech" aria-hidden="true"><b>Which risk next week\?<\/b><span class="sui-sh" data-shape="bars">/, 'a deck as its slide, Technical wine');
  assert.match(V.picHtml(V.fromDecks([decks[2]], O)[0].pic), /data-tone="gov"[^>]*><span class="sui-sh" data-shape="line">/, 'Governance teal, a spectrum as a line');
  const formPic = V.picHtml(V.fromForms([{ ...forms[1], purpose: 'Sign up for the Delhi meetup.' }], O)[0].pic);
  assert.equal(formPic, '<span class="sui-pic sui-form sui-txt" aria-hidden="true"><b class="sui-h">Delhi meetup sign up</b><span class="sui-p">Sign up for the Delhi meetup.</span><i class="b"></i><i class="b"></i></span>', 'a form as its title, its line and its answer boxes');
  const draft = V.fromForms([forms[2]], O)[0];
  assert.match(V.picHtml(draft.pic), /^<span class="sui-pic sui-form sui-txt" aria-hidden="true"><b class="sui-h">Course reflection<\/b><i class="b"><\/i><i class="b"><\/i><\/span>$/, 'a draft: its title');
  assert.equal(draft.href, '/forms/build?f=f3', 'a draft opens the builder');
  assert.equal(draft.quiet, 'Draft');
  assert.match(html, /<span class="sui-pic sui-mail sui-txt" aria-hidden="true"><img class="avatar pt-face"[^>]*data-avatar-seed="ritu@example.com">.*?<b class="sui-h">Career advising<\/b>/, 'an email with the sender face and its subject');
  assert.match(V.picHtml(V.fromThreads([{ ...threads[1], snippet: 'The feedback form would not send.' }], O)[0].pic), /<b class="sui-h">Problem report<\/b><span class="sui-p">The feedback form would not send\.<\/span>/, 'and its first lines');
  assert.match(html, /<span class="sui-pic sui-cal sui-txt" aria-hidden="true"><b class="sui-h">Judges sync<\/b><span class="sui-days"><span><small>Mon<\/small>.*?<i class="pk r/, 'a Find a time as its name over a week with the time picked');
  const recentHtml = html.replace(/<a class="sui-lt"[\s\S]*?<\/a>/g, '').replace(/<span class="sui-sh"[^>]*>(<i><\/i>)*<\/span>/g, '');
  assert.doesNotMatch(recentHtml, /<i><\/i>|<i class="q">/, 'no grey bars in Recent (a deck keeps its own answer bars)');
  // the live row keeps the plain shape: the name is written beside the picture
  assert.doesNotMatch(V.picHtml(V.fromDocs([docs[1]], O)[0].pic, { live: true }), /sui-h|Compute/);
  // the file's words are text, never markup
  assert.match(V.picHtml({ kind: 'doc', head: '<img src=x onerror=1>', body: '<b>x</b>' }), /&lt;img src=x onerror=1&gt;.*&lt;b&gt;x&lt;\/b&gt;/);
  assert.match(html, /href="\/slides\/deck\?d=c2-class3"/);
  assert.match(html, /href="\/admin-v3\/inbox\?box=m%3Ainbox"/);
  assert.match(html, /href="\/admin-v3\/calendar\?go=meet"/);
  assert.match(html, /Find a time: Judges sync<\/b><small>.*?2 answered/);
  assert.match(html, /From Ritu Malhotra, today 8:28 pm/);
  assert.match(html, /Aditya, Tue 17 Nov/);
  // the app is named for screen readers once per file, its icon drawn
  assert.equal(count(html, /<i class="sui-ic"><svg class="ax-ic"[^>]*>.+?<\/svg><\/i>/g), 8);
  // never blue or violet: an indigo deck draws in ink
  assert.equal(V.fromDecks([decks[3]], O)[0].pic.tone, 'dark');
  const css = readFileSync(here('./apps.css'), 'utf8');
  assert.match(css, /data-tone="tech"\] \{ background: #5A1A2A; \}/);
  assert.match(css, /data-tone="gov"\] \{ background: #123B3D; \}/);
});

test('Suite home: every file and tile has a right-click menu with Keep at the top and Remove from recent', () => {
  const html = V.renderSuite(V.suiteVm({ items: everything(), now: NOW }));
  assert.equal(count(html, /<a class="sui-(?:item|lt)" [^>]*data-ctx="(?:file|live)"/g), 11);
  assert.deepEqual(V.fileMenu(false).map((i) => i.label), ['Keep at the top', 'Remove from recent']);
  assert.deepEqual(V.fileMenu(true).map((i) => i.label), ['Stop keeping at the top', 'Remove from recent']);
  // kept at the top comes first, removed is gone
  const vm = V.suiteVm({ items: everything(), now: NOW, pinned: ['calendar:p2'], hidden: ['docs:d2'] });
  assert.equal(vm.recent[0].id, 'p2');
  assert.equal(vm.recent[0].pinned, true);
  assert.ok(!vm.recent.some((it) => it.id === 'd2'));
  assert.match(V.renderSuite(vm), /data-key="calendar:p2" data-app="calendar" data-pinned="1"/);
});

test('Suite home: the page loads the kit styles, so the right-click menu and the toast are drawn as the kit draws them', () => {
  assert.match(readFileSync(here('./apps.astro'), 'utf8'), /^import '\.\.\/ui\/parts\.css';/m);
});

test('Suite home: a person sees only the apps the sidebar shows them', () => {
  const owner = V.appsFor(MOCK_PEOPLE.owner, 'mock-cohort-2', limits);
  assert.deepEqual({ ...owner }, OWNER_MAY);
  const op = V.appsFor(MOCK_PEOPLE.operator, 'mock-cohort-2', limits);
  assert.deepEqual({ ...op }, { docs: false, forms: false, slides: false, email: false, calendar: true }, 'an operator without the Docs, Forms or Inbox power');
  const rev = V.appsFor(MOCK_PEOPLE.reviewer, 'mock-cohort-3', limits);
  assert.deepEqual({ ...rev }, { docs: false, forms: false, slides: false, email: false, calendar: true });
  assert.deepEqual({ ...V.appsFor(MOCK_PEOPLE.outsider, 'mock-cohort-2', limits) }, { docs: false, forms: false, slides: false, email: false, calendar: false });
  assert.deepEqual({ ...V.appsFor(null, null, limits) }, { docs: false, forms: false, slides: false, email: false, calendar: false });
  // an operator given the Inbox power still has no mailbox (admins only, as the Email page); Forms opens Slides too
  const op2 = { ...MOCK_PEOPLE.operator, powers: { '*': ['inbox', 'forms'] } };
  assert.deepEqual({ ...V.appsFor(op2, 'mock-cohort-2', limits) }, { docs: false, forms: true, slides: true, email: false, calendar: true });
});

test('Suite home: an app the person may not open is never read', async () => {
  const asked = [];
  const sources = Object.fromEntries(V.APP_KEYS.map((k) => [k, async () => (asked.push(k), [])]));
  const r = await readAll({ docs: false, forms: false, slides: false, email: false, calendar: true }, {}, { sources });
  assert.deepEqual(asked, ['calendar']);
  assert.deepEqual(r.failed, []);
  // a read that fails or hangs is named, the others still arrive
  const bad = { ...sources, docs: async () => { throw new Error('x'); }, forms: () => new Promise(() => {}), email: async () => threads };
  const r2 = await readAll(OWNER_MAY, {}, { sources: bad, wait: 50 });
  assert.deepEqual(r2.failed.sort(), ['docs', 'forms']);
  assert.equal(r2.data.email.length, 3);
  const html = V.renderSuite(V.suiteVm({ items: V.fromThreads(r2.data.email, O), failed: r2.failed, now: NOW }));
  assert.match(html, /<p class="sui-fail">Docs and Forms could not load\. <button type="button" class="sui-retry" data-retry>Try again<\/button><\/p>/);
});

test('Suite home: every title, name and line is escaped; a bad id or address is never drawn', () => {
  const evil = '<img src=x onerror=alert(1)>"\'&';
  const o = { ...O, mock: true, as: 'owner"><b>' };
  const items = [
    ...V.fromDocs([{ id: 'd1', title: evil, groupName: evil, updatedAt: NOW - H }, { id: 'bad"id', title: 'x', updatedAt: NOW }], o),
    ...V.fromForms([{ id: 'f1', title: evil, state: 'Draft' }, { id: '../x', title: 'x' }], o),
    ...V.fromDecks([{ id: 'k1', title: evil, used: 'Tue 17 Nov', by: { name: evil }, first: { type: 'poll', title: evil } }], o),
    ...V.fromThreads([{ id: 't1', subject: evil, from: { name: evil, address: evil }, date: new Date(NOW - H).toISOString() }, { id: 'x"><', subject: 'x', date: new Date(NOW).toISOString() }], o),
    ...V.fromPolls([{ id: 'p1', title: evil, answers: [{ at: NOW - H }] }], o),
    { app: 'docs', id: 'z', title: 'z', at: NOW, href: 'javascript:alert(1)', quiet: '', pic: { kind: 'doc' } },
    { app: 'docs', id: 'y', title: 'y', at: NOW, href: '//evil.example/x', quiet: '', pic: { kind: 'doc' } },
  ];
  assert.equal(items.filter((it) => /bad|\.\.|x"/.test(it.id)).length, 0, 'a bad id is dropped');
  const html = V.renderSuite(V.suiteVm({ items, now: NOW }));
  assert.doesNotMatch(html, /<img src=x|<b>"|javascript:|\/\/evil|style=/);
  assert.doesNotMatch(html, /<[a-z]+(?:\s+[a-z-]+(?:="[^"]*")?)*\s+on[a-z]+=/i, 'no on* attribute');
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;&quot;&#39;&amp;/);
  assert.match(html, /as=owner/, 'a bad role word falls back to owner');
  assert.doesNotMatch(html, /as=owner%22/);
});

test('Suite home: the empty states are one quiet line, and loading keeps the title in place', () => {
  assert.match(V.renderSuite(V.suiteVm({ items: [] })), /<p class="sui-empty">Nothing yet\. What you open in Docs, Forms, Slides, Email and Calendar shows here\.<\/p>/);
  const wait = V.renderLoading();
  assert.match(wait, /<h1 class="sui-title" id="sui-t">Suite<\/h1>/);
  assert.equal(count(wait, /class="sui-frame"/g), 4);
  assert.doesNotMatch(wait, /<a |<button/);
  const html = V.renderSuite(V.suiteVm({ items: everything(), now: NOW }));
  assert.equal(count(html, /<h1 /g), 1);
  assert.doesNotMatch(html, /admin-v2|target=|Coming/);
});

test('Suite home at 390: two files a row, the live tiles stacked, nothing wider than the window', () => {
  const css = readFileSync(here('./apps.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const phone = css.match(/@media \(max-width: 700px\) \{([\s\S]*?)\n\}/);
  assert.ok(phone, 'a phone rule');
  assert.match(phone[1], /\.sui-wall \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  const mid = css.match(/@media \(max-width: 1100px\) \{([^\n]*)\}/);
  assert.match(mid[1], /\.sui-live \{ grid-template-columns: minmax\(0, 1fr\); \}/, 'the live tiles stack below 1100');
  // every column can shrink and long words are cut with a title to read them in full
  assert.doesNotMatch(css, /repeat\(\d, \d+px\)/, 'every column of the wall can shrink');
  assert.match(css, /\.sui-t b \{[^}]*text-overflow: ellipsis/);
  assert.match(V.renderSuite(V.suiteVm({ items: everything(), now: NOW })), /<b title="Class 3: alignment">/);
  assert.doesNotMatch(css, /(?<![\w-])width:\s*(?:[4-9]\d\d|\d{4})px/, 'no fixed width wider than a phone');
});

test('Suite home: the view needs esc() from src/static/esc.js', () => {
  assert.throws(() => V.useEscape((s) => s), /useEscape needs esc/);
  V.useEscape(esc);
});

test('Suite home: no em or en dashes in anything drawn or written', () => {
  const drawn = V.renderSuite(V.suiteVm({ items: everything(), now: NOW })) + V.renderLoading() + S.sidebarHtml(model(), deps);
  assert.doesNotMatch(drawn, DASHES);
  for (const f of ['./apps.view.js', './apps.client.js', './apps.sources.js', './apps.css', './apps.astro', '../pages/admin-v3/apps.astro']) {
    assert.doesNotMatch(readFileSync(here(f), 'utf8'), DASHES, f);
  }
});

// ---------- the browser part ----------

function fakePage(shell) {
  const root = { innerHTML: '', querySelector: () => null };
  const doc = { getElementById: (id) => (id === 'apps-v3' ? root : null), addEventListener() {} };
  return { root, doc, win: { aisinShell: shell, location: { search: '' } } };
}

test('Browser part: reads only what the person may see and draws the page', async () => {
  const asked = [];
  const sources = {
    docs: async () => (asked.push('docs'), docs),
    forms: async () => (asked.push('forms'), forms),
    slides: async () => (asked.push('slides'), { decks, api: {} }),
    email: async () => (asked.push('email'), threads),
    calendar: async () => (asked.push('calendar'), polls),
  };
  const p = fakePage({ me: MOCK_PEOPLE.owner, cohort: { id: 'mock-cohort-2' }, mock: true, review: { mock: true, as: 'owner' }, zone: 'Asia/Kolkata' });
  await boot({ esc, doc: p.doc, win: p.win, sources, store: null });
  assert.deepEqual(asked.sort(), ['calendar', 'docs', 'email', 'forms', 'slides']);
  assert.match(p.root.innerHTML, /<h2 class="sui-sec" id="sui-rh">Recent<\/h2>/);
  assert.match(p.root.innerHTML, /mock=1&amp;as=owner/, 'the sample keeps the sample person on every link');
  const asked2 = [];
  const q = fakePage({ me: MOCK_PEOPLE.reviewer, cohort: { id: 'mock-cohort-3' }, mock: true, review: { mock: true, as: 'reviewer' } });
  await boot({ esc, doc: q.doc, win: q.win, sources: Object.fromEntries(Object.keys(sources).map((k) => [k, async () => (asked2.push(k), [])])), store: null });
  assert.deepEqual(asked2, ['calendar'], 'a reviewer: no docs, forms, decks or mail are read');
  assert.match(q.root.innerHTML, /sui-empty/);
});

test('Browser part: the choices are kept in this browser, and a broken store is ignored', () => {
  const mem = new Map();
  const store = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const c = makeChoices(store);
  assert.equal(c.pin('docs:d1'), true);
  c.hide('forms:f1');
  assert.deepEqual(makeChoices(store).get(), { pinned: ['docs:d1'], hidden: ['forms:f1'] });
  c.unhide('forms:f1');
  assert.equal(c.pin('docs:d1'), false);
  assert.deepEqual(makeChoices(store).get(), { pinned: [], hidden: [] });
  assert.deepEqual(makeChoices({ getItem: () => '{bad', setItem() { throw new Error('full'); } }).get(), { pinned: [], hidden: [] });
  assert.doesNotThrow(() => makeChoices({ getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } }).pin('x:y'));
});

test('Browser part: a page without the Suite home does nothing', async () => {
  await assert.doesNotReject(() => boot({ esc, doc: { getElementById: () => null, addEventListener() {} }, win: {} }));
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
  // the cohort part carries the cohort's name; Suite opens the Suite home (U3)
  assert.match(html, /data-part="cohort"><svg[^>]*>.*?<\/svg><span class="ax-pt">Cohort 2<\/span>/);
  assert.match(html, /<a class="ax-pc" href="\/admin-v3\/apps\?cohort=mock-cohort-2" data-part="suite"><svg[^>]*>.*?<\/svg><span class="ax-pt">Suite<\/span>/);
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
  assert.deepEqual(Object.keys(S.VIEWS).sort(), ['appbarHtml', 'badgeHtml', 'cohortSheetHtml', 'meSheetHtml', 'sidebarHtml', 'tabDotHtml', 'tabbarHtml', 'topbarHtml']);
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

test('Menu: the Suite part opens the Suite home again (U3 Live and recent, 25 Nov 2026), and its rows open each app', () => {
  const html = S.sidebarHtml(model(), deps);
  assert.match(html, /<a class="ax-pc" href="\/admin-v3\/apps\?cohort=mock-cohort-2" data-part="suite">/);
  assert.match(S.sidebarHtml(model({ active: 'apps' }), deps), /<a class="ax-pc on" href="\/admin-v3\/apps\?cohort=mock-cohort-2" data-part="suite" aria-current="true">/);
  assert.equal(S.suiteHref({ mock: true, as: 'owner' }, null), '/admin-v3/apps?mock=1&as=owner', 'in the sample, the same team member');
  assert.equal(S.suiteHref({}, null), '/admin-v3/apps');
  assert.equal(S.appsHomeHref({}, null), '/admin-v3/apps');
  assert.equal(S.appsHomeHref(undefined, undefined), '/admin-v3/apps');
  assert.match(S.sidebarHtml(model({ active: 'apps' }), deps), /href="\/docs" data-app="docs"/, 'Docs is still one click from the Suite part');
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
  assert.match(html, /<a class="ax-pc" href="\/admin-v3\/apps\?mock=1&amp;as=owner&amp;cohort=mock-cohort-2" data-part="suite">/, 'the Suite cell opens the Suite home as the same sample person');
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
  assert.match(none, /<a class="ax-pc" href="\/admin-v3\/apps" data-part="suite">/);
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

test('one title pattern for the Suite (U39): Suite, Docs, Forms and Slides show the toolbar title on a computer; their own h1 is the phone large title', () => {
  const css = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
  // the h1 is kept for screen readers only (clipped to 1 px) above the phone width
  const hidden = (file, start) => {
    const s = css(file);
    const at = s.indexOf(start);
    assert.ok(at >= 0, `${file}: ${start}`);
    assert.match(s.slice(at, s.indexOf('}', at)), /position: absolute; width: 1px; height: 1px;.*clip-path: inset\(50%\)/, file);
  };
  hidden('apps.css', '@media (min-width: 761px) { .sui-title {');
  assert.doesNotMatch(css('apps.css'), /\.ax-title/, 'the Suite home leaves the toolbar title alone');
  hidden('../docs/docs.home.css', '@media (min-width: 761px) { .dl .dl-h1 {');
  assert.doesNotMatch(css('../docs/docs.list.css'), /\.ax-title/, 'the Docs list leaves the toolbar title alone');
  hidden('../forms/forms.list.css', '.fx .fx-h1 {');
  hidden('../slides/slides.css', '@media (min-width: 761px) { .sl-h1 {');
  assert.match(css('../forms/forms.css'), /body:has\(\.fx\):not\(:has\(\.fx-h1, \.fx-listh\)\) \.ax-title:not\(\.fx-titled\) \{ display: none; \}/, 'the Forms and Slides lists keep the toolbar title');
  assert.match(css('../slides/wall.js'), /<h1 class="sl-h1 fx-listh"/);
});
