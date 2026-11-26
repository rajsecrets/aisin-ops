// AISIN Slides: the deck, the tallies, the live writes, the themes and the guest page.
//   node --test web/src/astro/slides/slides.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as M from './model.js';
import * as T from './tally.js';
import * as L from './live.js';
import * as V from './view.js';
import * as W from './wall.js';
import * as K from './slides.mock.js';
import { cardOf, deckStore, LIST_MAX, wallFields } from './decks.data.js';
import { liveApi } from './api.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const P = (id, hub = 'Delhi', name = '') => ({ id, hub, name });

test('types: the 11 approved slide types, each with a name, a reason and a hue', () => {
  assert.deepEqual(M.TYPES, ['map', 'poll', 'scale', 'cloud', 'qa', 'quiz', 'spectrum', 'shift', 'claims', 'quiet', 'takeaway']);
  for (const t of M.TYPES) {
    const s = M.newSlide(t, 1);
    assert.equal(s.type, t);
    assert.ok(s.title && M.KINDS[t].name && M.KINDS[t].why, t);
    assert.ok(L.liveSpec(s).type, `${t} has a live form`);
  }
  assert.throws(() => M.newSlide('image', 1));
});

test('deck edits: add, move, duplicate, remove with undo, options kept in range', () => {
  let d = { id: 'd', title: 'x', theme: 'stage', slides: [M.newSlide('poll', 1)] };
  d = M.addSlide(d, 'quiz').deck;
  d = M.addSlide(d, 'cloud', 0).deck;
  assert.deepEqual(d.slides.map((s) => s.type), ['cloud', 'poll', 'quiz']);
  d = M.moveSlide(d, '3', 2);
  assert.deepEqual(d.slides.map((s) => s.type), ['poll', 'quiz', 'cloud']);
  const r = M.removeSlide(d, '1');
  assert.equal(r.deck.slides.length, 2);
  assert.equal(r.undo(), d);
  const q = d.slides.find((s) => s.type === 'quiz');
  let e = M.setField(d, q.id, 'correct', 2);
  e = M.setField(e, q.id, 'removeOption:2');
  assert.equal(e.slides.find((s) => s.id === q.id).correct, 0, 'removing the right answer moves it to the first');
  e = M.setField(e, q.id, 'removeOption:0');
  assert.equal(e.slides.find((s) => s.id === q.id).options.length, 2, 'never fewer than two options');
  e = M.setField(e, q.id, 'title', 'y'.repeat(500));
  assert.equal(e.slides.find((s) => s.id === q.id).title.length, M.LIMITS.title);
  assert.equal(M.duplicateSlide(d, '2').deck.slides.length, 4);
  assert.deepEqual(M.problems(M.setField(d, '1', 'option:0', '')), ['Slide 1 has an empty option.']);
});

test('room code: six digits, with or without the space', () => {
  assert.equal(M.normCode('482 913'), '482913');
  assert.equal(M.normCode('48291'), null);
  assert.equal(M.normCode('48a913'), null);
  assert.equal(M.codeWords('482913'), '482 913');
});

test('themes: five, every one passes the projector check; Technical and Governance take the website hues (rule 12)', () => {
  assert.deepEqual(M.THEMES.map((t) => t.id), ['paper', 'stage', 'crimson', 'teal', 'red']);
  // U30: only our colours: no blue, violet or green hue on any theme, and a deck that had one shows the stage
  for (const t of M.THEMES) assert.ok(t.id === 'teal' || t.h < 100 || t.h > 320, `${t.id} is blue, violet or green`);
  assert.equal(M.themeOf('indigo').id, 'stage');
  assert.equal(M.setDeck({ theme: 'stage' }, 'theme', 'forest').theme, 'stage');
  for (const t of M.THEMES) assert.ok(M.themeOf(t.id).pass, `${t.id} ${JSON.stringify(M.themeOf(t.id).checks)}`);
  assert.equal(M.THEMES.find((t) => t.track === 'technical').h, M.hueOf('#5A1A2A'));
  assert.equal(M.THEMES.find((t) => t.track === 'governance').h, M.hueOf('#123B3D'));
  for (const t of M.THEMES) assert.ok(t.h < 240 || t.h > 320 || !t.track, 'never blue or violet for a track');
  // the Dark stage is near ink with crimson's hue (it was magenta), and a dark slide's accent is quiet: no pink, no bright cyan
  const stage = M.THEMES.find((t) => t.id === 'stage');
  assert.equal(stage.h, M.hueOf('#9B1C2E'));
  assert.ok(stage.k <= 0.3);
  assert.ok(M.RULE.dark.ac[1] <= 0.06, 'a quiet accent on every dark theme');
});

test('track pills: the CSS is the Tonal rule of the website colours, readable', () => {
  const css = read('./slides.css');
  for (const k of ['technical', 'governance', 'taig']) {
    const c = M.tonal(M.TRACKS[k].dot);
    const rule = css.match(new RegExp(`\\.sl-track-${k} \\{([^}]*)\\}`))[1];
    assert.match(rule, new RegExp(`background: ${c.bg};`));
    assert.match(rule, new RegExp(`color: ${c.fg};`));
    assert.match(rule, new RegExp(`--pt-bd: ${c.bd};`));
    assert.ok(M.ratio(M.hexToLinear(c.fg), M.hexToLinear(c.bg)) >= 4.5, k);
  }
});

test('tallies: one answer per person per question; a second tap is refused and counted as stopped', () => {
  const s = M.newSlide('poll', 1);
  const sum = T.blank(s, ['Delhi']);
  assert.equal(T.answer(sum, s, P('a'), { i: 0 }), true);
  assert.equal(T.answer(sum, s, P('a'), { i: 1 }), false);
  assert.equal(T.answer(sum, s, P('b'), { i: 2 }), true);
  assert.equal(T.answer(sum, s, P('c'), { i: 9 }), false, 'out of range');
  assert.deepEqual(sum.votes, [1, 0, 1]);
  assert.equal(sum.n, 2);
  assert.equal(sum.dup, 1);
  assert.deepEqual(sum.byHub.Delhi, [1, 0, 1]);
  sum.closed = true;
  assert.equal(T.answer(sum, s, P('d'), { i: 0 }), false, 'closed voting takes nothing');
});

test('tallies: scale, spectrum, before and after, map cells', () => {
  const sc = M.newSlide('scale', 1); const a = T.blank(sc);
  T.answer(a, sc, P('a'), 10); T.answer(a, sc, P('b'), 1);
  assert.equal(a.scale[9] + a.scale[0], 2);
  assert.equal(T.scaleMean(a.scale), 5.5);
  const sh = M.newSlide('shift', 2); const b = T.blank(sh);
  assert.equal(T.answer(b, sh, P('a'), 80), true);
  assert.equal(T.answer(b, sh, P('a'), 10), false);
  T.startAfter(b);
  assert.equal(T.answer(b, sh, P('a'), 10), true, 'the end of class is a new question');
  assert.equal(T.total(b.before) + T.total(b.after), 2);
  const mp = M.newSlide('map', 3); const c = T.blank(mp);
  T.answer(c, mp, P('a'), [0.5, 0.5]); T.answer(c, mp, P('b'), [0.5, 0.51]);
  assert.equal(T.clusters(c.cells).length, 1);
  assert.equal(T.answer(c, mp, P('c'), [2, 0]), false);
});

test('word cloud: similar words join; links and rude words are held back, never shown', () => {
  assert.deepEqual(T.cleanWord('Evals'), { word: 'evaluation' });
  assert.deepEqual(T.cleanWord('aligned'), { word: 'alignment' });
  assert.deepEqual(T.cleanWord('www.spam.example'), { skip: 'link' });
  assert.deepEqual(T.cleanWord('stupid question'), { skip: 'filter' });
  assert.deepEqual(T.cleanWord('  '), { skip: 'empty' });
  const s = M.newSlide('cloud', 1); const sum = T.blank(s);
  ['Alignment', 'aligned', 'Align', 'https://x.com', 'trust'].forEach((w, i) => T.answer(sum, s, P(`p${i}`), w));
  assert.deepEqual(T.topWords(sum), [['alignment', 3], ['trust', 1]]);
  assert.equal(sum.filtered, 1);
  sum.hidden.add('w:trust');
  assert.deepEqual(T.topWords(sum), [['alignment', 3]]);
});

test('questions: the same question asked many ways becomes one; a lift counts once per person', () => {
  const s = M.newSlide('qa', 1); const sum = T.blank(s);
  T.answer(sum, s, P('a'), { text: 'Who decides if a frontier model is safe to release?' });
  T.answer(sum, s, P('b'), { text: 'who decides if models are safe to release?' });
  T.answer(sum, s, P('c'), { text: 'Is a pause even enforceable?' });
  assert.equal(sum.qs.length, 2);
  assert.equal(sum.qs[0].votes, 2);
  assert.equal(T.answer(sum, s, P('c'), { up: 'q0' }), true);
  assert.equal(T.answer(sum, s, P('c'), { up: 'q0' }), false);
  assert.equal(sum.n, 3);
  assert.equal(T.visibleQs(sum)[0].votes, 3);
});

test('quiz: points by speed, a top 10, everyone\'s own place, teams by average', () => {
  const s = M.newSlide('quiz', 1);
  const sum = T.blank(s, ['Delhi', 'Online']);
  T.answer(sum, s, P('a', 'Delhi'), { i: 0, ms: 2000 });
  T.answer(sum, s, P('b', 'Online'), { i: 0, ms: 9000 });
  T.answer(sum, s, P('c', 'Online'), { i: 1, ms: 1000 });
  assert.equal(T.leaderboard(sum, s)[0].p.id, 'a');
  assert.deepEqual(T.placeOf(sum, s, 'b'), { place: 2, of: 3 });
  assert.equal(T.teamBoard(sum, s, ['Delhi', 'Online'])[0].hub, 'Delhi');
});

test('500 sample phones: every one counted once, repeats stopped, tallies add up', () => {
  for (const id of ['2', '3', '4', '5', '9', '11']) {
    const deck = K.sampleDeck('open-evening');
    const s = deck.slides.find((x) => x.id === id);
    const r = K.seeded(7);
    const people = K.samplePeople(500, r);
    const sum = T.blank(s, K.HUBS);
    const ev = K.sampleEvents(people, r);
    for (const e of ev) T.answer(sum, s, e.p, K.sampleAnswer(s, e.p, e.i, sum, r));
    assert.equal(sum.n, 500, `${s.type} answered`);
    if (s.type === 'poll') assert.equal(T.total(sum.votes), 500);
    if (s.type === 'scale') assert.equal(T.total(sum.scale), 500);
    assert.ok(sum.dup > 0, `${s.type} stopped repeats`);
  }
});

test('live writes: one multi path update, the answer plus the count and the tally, server values only', () => {
  const inc = { inc: 1 }, ts = { ts: 1 };
  const poll = M.newSlide('poll', 2);
  assert.deepEqual(L.answerUpdate(poll, 'u1', { i: 1 }, { inc, ts }), { 'a/2/u1': { o: 1, at: ts }, 'count/2': inc, 't/2/1': inc });
  assert.equal(L.answerUpdate(poll, 'u1', { i: 7 }, { inc, ts }), null);
  const sh = M.newSlide('shift', 8);
  assert.ok('a/8-after/u1' in L.answerUpdate(sh, 'u1', 40, { inc, ts, phase: 'after' }));
  const cl = M.newSlide('cloud', 4);
  assert.deepEqual(L.answerUpdate(cl, 'u1', 'trust', { inc, ts }), { 'a/4/u1': { w: 'trust', at: ts }, 'count/4': inc });
  assert.equal(L.answerUpdate(cl, 'u1', 'x'.repeat(41), { inc, ts }), null);
  assert.equal(L.optionOf(M.newSlide('map', 1), [1, 1]), L.MAX_OPTIONS - 1);
  assert.deepEqual(L.nowDoc(M.newSlide('scale', 3)), { slideId: '3', type: 'choice', n: 10, open: true, reveal: false });
  const back = L.fromTallies(poll, { t: { 0: 3, 2: 1 }, count: 4 });
  assert.deepEqual(back.votes, [3, 0, 1]);
  assert.equal(back.n, 4);
});

test('live room: the presenter shows a slide, a phone sends one update, the projector rebuilds the summary', async () => {
  const calls = [];
  const subs = new Map();
  const fb = {
    ref: (_db, p) => p, set: async (p, v) => calls.push(['set', p, v]), update: async (p, v) => calls.push(['update', p, v]),
    increment: (n) => ({ inc: n }), serverTimestamp: () => 'TS', onValue: (p, cb) => { subs.set(p, cb); return () => subs.delete(p); },
  };
  const room = L.makeRoom(fb, {}, '482 913');
  const poll = M.newSlide('poll', 2);
  await room.show(poll);
  await room.send(poll, 'u1', { i: 0 });
  await assert.rejects(room.send(poll, 'u1', { i: 9 }));
  assert.deepEqual(calls.map((c) => c.slice(0, 2)), [['set', 'live/482913/now'], ['update', 'live/482913']]);
  let got = null;
  const stop = room.onSummary(poll, 'before', (s) => { got = s; });
  subs.get('live/482913/t/2')({ val: () => ({ 0: 5 }) });
  assert.equal(got.votes[0], 5);
  stop();
  assert.equal(subs.size, 0);
  assert.throws(() => L.makeRoom(fb, {}, '12'));
});

test('views escape what people type; numbers go to data-* (no style attribute)', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const s = { ...M.newSlide('qa', 1), title: evil };
  const sum = T.blank(s);
  T.answer(sum, s, P('a', '<b>x</b>', '<i>y</i>'), { text: evil });
  const deck = { id: 'd', title: evil, code: '482913', theme: 'stage', klass: evil, slides: [s] };
  const html = [V.stageHtml(s, sum, { here: 3, code: '482913', named: true }), V.editorHtml(deck, '1', () => sum), V.goLiveHtml(deck), V.presenterHtml(deck, 0, sum, { sumOf: () => sum }), V.phoneHtml({ step: 'answer', title: evil, slide: s, sum })].join('');
  assert.doesNotMatch(html, /<img src=x|<b>x<\/b>|<i>y<\/i>/);
  assert.doesNotMatch(html, /\sstyle="/);
  assert.doesNotMatch(html, /\son[a-z]+="/);
  for (const t of M.TYPES) {
    const x = M.newSlide(t, 1);
    for (const mode of ['stage', 'thumb', 'canvas']) assert.ok(V.stageHtml(x, T.blank(x, K.HUBS), { mode, code: '482913' }).includes(`t-${t}`));
  }
});

test('csv: every cell is safe in a spreadsheet', () => {
  const s = M.newSlide('takeaway', 1); const sum = T.blank(s);
  T.answer(sum, s, P('a'), '=HYPERLINK("x")');
  assert.match(T.toCsv(s, sum), /^Line,People,Hubs\r\n"'=HYPERLINK\(""x""\)",1,Delhi$/);
});

test('Simulate 500 is for the sample only: the live path cannot reach the sample or the simulator', () => {
  const api = read('./api.js');
  assert.match(api, /q\.get\('mock'\) === '1' && mockAllowed\(loc\.hostname\)/);
  const live = api.slice(api.indexOf('function liveApi'), api.indexOf('const KEY'));
  assert.doesNotMatch(live, /slides\.mock|sample/);
  const deck = read('./deck.client.js');
  assert.match(deck, /async function simulate\(\) \{\n\s+if \(!api\.mock\) return;/);
  // the simulation is a More menu row the sample alone adds (owner review 25 Nov: not a crimson button)
  assert.match(deck, /\.\.\.\(api\.mock \? \['-', \{ key: 'sim'/);
  assert.doesNotMatch(read('./view.js'), /Simulate 500/);
  for (const f of ['./deck.client.js', './list.client.js', './join.client.js', './view.js', './model.js', './tally.js', './live.js']) assert.doesNotMatch(read(f), /from '\.\/slides\.mock\.js'/, `${f} imports the sample only through the api`);
});

test('the phone page is a guest page: it loads no Admin file', () => {
  const page = readFileSync(new URL('../pages/slides/join.astro', import.meta.url), 'utf8');
  assert.match(page, /who="guest"/);
  const seen = new Set();
  const walk = (url) => {
    if (seen.has(url.href)) return;
    seen.add(url.href);
    const src = readFileSync(url, 'utf8');
    for (const m of src.matchAll(/^import\s[^'"]*['"]([^'"]+\.js)['"]/gm)) walk(new URL(m[1], url));
  };
  walk(new URL('./join.client.js', import.meta.url));
  const root = new URL('../../../../', import.meta.url).href;
  const files = [...seen].map((h) => h.slice(root.length));
  assert.ok(files.length > 8, files.join(' '));
  const admin = files.filter((f) => /admin-v2\/|admin-v3\/|firebase-cohort|shell/.test(f));
  assert.deepEqual(admin, [], files.join('\n'));
});

test('no em or en dashes in any Slides file', () => {
  for (const f of ['./model.js', './tally.js', './live.js', './view.js', './wall.js', './api.js', './paint.js', './deck.client.js', './list.client.js', './join.client.js', './slides.mock.js', './slides.css']) assert.doesNotMatch(read(f), /[–—]/, f);
});

test('S6: the "Sign in required for quiz answers" switch marks a quiz only, and a guest phone does not send', async () => {
  const quiz = M.newSlide('quiz', 1);
  const poll = M.newSlide('poll', 2);
  assert.equal(L.nowDoc(quiz).signin, undefined, 'off unless the presenter turns it on');
  assert.equal(L.nowDoc(quiz, { signin: true }).signin, true);
  assert.equal(L.nowDoc(poll, { signin: true }).signin, undefined, 'a poll stays open to guests');
  assert.equal(L.mayAnswer({ signin: true }, { isAnonymous: true }), false);
  assert.equal(L.mayAnswer({ signin: true }, null), false);
  assert.equal(L.mayAnswer({ signin: true }, { isAnonymous: false }), true);
  assert.equal(L.mayAnswer({}, { isAnonymous: true }), true);
  const calls = [];
  const fb = { ref: (_, p) => p, update: async (...a) => calls.push(a), increment: (n) => n, serverTimestamp: () => 0, set: async () => {}, onValue: () => () => {} };
  const room = L.makeRoom(fb, {}, '123456');
  await assert.rejects(room.send(quiz, 'g1', { i: 0 }, 'before', { now: { signin: true }, user: { isAnonymous: true } }), (e) => e.code === 'signin');
  assert.equal(calls.length, 0);
  await room.send(quiz, 'u1', { i: 0 }, 'before', { now: { signin: true }, user: { isAnonymous: false } });
  assert.equal(calls.length, 1);
  const rules = JSON.parse(readFileSync(new URL('../../../../firebase/database.rules.json', import.meta.url), 'utf8'));
  assert.match(rules.rules.live.$s.a.$slide.$uid['.write'], /now\/signin'\)\.val\(\) !== true \|\| auth\.provider !== 'anonymous'/);
});

// ---------- the home: a deck wall (S1, approved 25 Nov 2026, mockups/m25-declutter/s1.html) ----------
const cardsOf = (html) => [...html.matchAll(/<a class="sl-card" href="deck\?d=([^"&]+)"/g)].map((m) => m[1]);

test('deck wall: every deck that is not live is a card drawn from its own first slide, with "course, date" under it', () => {
  const decks = K.sampleDecks();
  const html = W.wallHtml(decks, { live: null });
  const rest = decks.filter((d) => !d.live);
  assert.deepEqual(cardsOf(html), rest.map((d) => d.id));
  for (const d of rest) {
    const at = html.indexOf(`data-cell="${d.id}"`);
    const card = html.slice(at, html.indexOf('</a></li>', at));
    assert.ok(card.includes(`t-${d.first.type}`), `${d.id} draws its first slide`);
    assert.ok(card.includes(V.stageHtml(d.first, T.blank(d.first), { mode: 'thumb' })), `${d.id} draws the real first question, with no made up answers`);
    assert.match(card, /data-ctx="deck"/, 'every card has its right-click menu');
    assert.ok(card.includes(`data-theme="${d.theme}"`));
  }
  assert.equal(W.quietOf(rest.find((d) => d.track === 'technical')), 'Technical, Tue 17 Nov');
  assert.equal(W.quietOf({ track: '', klass: '', used: 'Not used yet' }), 'Not used yet');
  assert.equal(W.quietOf({ track: 'governance', used: 'Not used yet' }), 'Governance, not used yet');
  // Find a deck: title, course and class
  const g = rest.find((d) => d.track === 'governance');
  assert.ok(W.matches(g, 'governance') && W.matches(g, 'AUDITORS') && W.matches(g, '') && !W.matches(g, 'hackathon'));
});

test('deck wall: the hero is there only when a deck is live; with none live the wall starts at the top', () => {
  const decks = K.sampleDecks();
  const live = decks.find((d) => d.live);
  const withLive = W.wallHtml(decks, { live: null });
  assert.equal((withLive.match(/data-hero/g) || []).length, 1);
  assert.ok(withLive.indexOf('data-hero') < withLive.indexOf('sl-wallg'), 'the live deck comes first');
  assert.ok(!cardsOf(withLive).includes(live.id), 'the live deck is not also a card');
  assert.match(withLive, /Open presenter/);
  assert.ok(withLive.includes(`deck?d=${live.id}&v=present`));
  assert.match(withLive, /482 913/);
  const none = W.wallHtml(decks.map((d) => ({ ...d, live: false, used: d.live ? 'Sat 21 Nov' : d.used })), { live: null });
  assert.doesNotMatch(none, /data-hero|Open presenter|Live now/);
  assert.match(none, /<h2 class="sl-sec is-top">All decks<\/h2>/);
  assert.equal(cardsOf(none).length, decks.length);
  assert.match(W.wallHtml([], {}), /No decks yet/);
});

test("deck wall: the hero says the room's number once, from the aggregate", () => {
  const d = K.sampleDecks().find((x) => x.live);
  const slide = K.sampleDeck(d.id).slides[1];
  const sum = T.blank(slide);
  sum.n = 38;
  const a = W.heroParts(d, { i: 1, slide, sum, here: 42 });
  assert.equal(a.num, '38 of 42');
  assert.equal(a.bar, 90);
  assert.equal(a.where, 'Live now, slide 2 of 11');
  assert.ok(a.pic.includes('t-poll'));
  const b = W.heroParts(d, { i: 1, slide, sum });
  assert.equal(b.num, '38', 'without the room size the number stands alone');
  assert.equal(b.bar, null);
  const c = W.heroParts(d, null);
  assert.equal(c.num, '0');
  assert.ok(c.pic.includes(`t-${d.first.type}`), 'before the first numbers, the first slide');
  const html = W.heroHtml(d, { i: 1, slide, sum, here: 42 });
  assert.equal((html.match(/38 of 42/g) || []).length, 1);
});

test('deck wall: cards, hero and peek escape what people typed; no style or on* attribute', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const first = { ...M.newSlide('poll', 1), title: evil, options: [evil, 'b'] };
  const d = { id: 'x"><b>', title: evil, code: '482913', theme: 'stage" onload="x', track: 'technical', klass: evil, by: { uid: 'u', name: evil }, used: evil, live: false, kinds: ['poll'], count: 1, first };
  const live = { ...d, id: 'y', live: true };
  const sum = T.blank(first);
  const html = [W.wallHtml([live, d], { live: { i: 0, slide: first, sum, here: 3 } }), W.cardHtml(d), W.peekHtml(d, { ...d, slides: [first] }), W.peekHtml(live, null)].join('');
  assert.doesNotMatch(html, /<img src=x|"><b>|onload="x/);
  assert.doesNotMatch(html, /\sstyle="/);
  assert.doesNotMatch(html, /\son[a-z]+="/);
  assert.ok(html.includes('deck?d=x%22%3E%3Cb%3E'), 'the id in a link is encoded');
});

test('deck wall: the hero follows the aggregate only (now, then t, count, hide), never the answers', () => {
  const subs = new Map();
  const fb = { ref: (_db, p) => p, onValue: (p, cb) => { subs.set(p, cb); return () => subs.delete(p); } };
  const room = L.makeRoom(fb, {}, '482913');
  const deck = K.sampleDeck('open-evening');
  const got = [];
  const stop = L.followLive(room, deck, (st) => got.push(st));
  assert.deepEqual([...subs.keys()], ['live/482913/now']);
  subs.get('live/482913/now')({ val: () => L.nowDoc(deck.slides[1]) });
  assert.deepEqual([...subs.keys()].sort(), ['live/482913/count/2', 'live/482913/hide/2', 'live/482913/now', 'live/482913/t/2']);
  subs.get('live/482913/count/2')({ val: () => 38 });
  assert.equal(got.at(-1).i, 1);
  assert.equal(got.at(-1).sum.n, 38);
  // the room moves on: the old slide's listeners close
  subs.get('live/482913/now')({ val: () => L.nowDoc(deck.slides[3]) });
  const paths = [...subs.keys()].sort();
  assert.deepEqual(paths, ['live/482913/count/4', 'live/482913/hide/4', 'live/482913/now', 'live/482913/t/4', 'live/482913/w/4']);
  assert.ok(paths.every((p) => !/\/a\//.test(p)), 'no listener on the answers');
  subs.get('live/482913/now')({ val: () => null });
  assert.equal(got.at(-1), null);
  stop();
  assert.equal(subs.size, 0);
  // the page itself opens no database listener of its own
  const page = read('./list.client.js');
  assert.doesNotMatch(page, /onValue|onChildAdded|\/a\/|firebase-database/);
  assert.match(page, /api\.watchLive/);
});

test('deck wall: at 390 wide two cards a row and the hero stacks, picture first; the search folds to its icon', () => {
  const css = read('./slides.css');
  assert.match(css, /@media \(max-width: 1000px\) \{ \.sl-hero \{ grid-template-columns: 1fr;/);
  const phone = css.slice(css.indexOf('@media (max-width: 700px) {'));
  assert.match(phone, /\.sl-wallg \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  assert.match(phone, /\.sl-find \{ width: 36px;/);
  const html = W.wallHtml(K.sampleDecks(), {});
  assert.ok(html.indexOf('data-live-pic') < html.indexOf('sl-hside'), 'the slide comes before the words');
  // the table is gone from the home
  assert.doesNotMatch(read('./list.client.js'), /mountTable|tableHtml/);
  assert.doesNotMatch(read('./view.js'), /export function listHtml/);
});

test('R4-5: the live deck\'s menu has no Delete until the room ends; Rename, Duplicate and Delete only for the owner or editors', () => {
  const decks = K.sampleDecks();
  const hero = decks.find((d) => d.live);
  const owner = hero.by.uid;
  const m = W.deckMenu(hero, owner);
  // U92: a live deck has no Delete at all, never a dead grey item, and the menu never ends in a separator
  assert.equal(m.find((x) => x.key === 'rm'), undefined, 'no Delete on the live deck');
  assert.equal(m.filter((x) => x.disabled).length, 0, 'no disabled item in the menu');
  assert.notEqual(m.at(-1), '-');
  const other = decks.find((d) => !d.live && d.by.uid !== owner);
  const keys = (list) => list.filter((x) => x !== '-').map((x) => x.key);
  assert.deepEqual(keys(W.deckMenu(other, owner)), ['open', 'present', 'copy'], 'not mine: no Rename, Duplicate or Delete');
  assert.deepEqual(keys(W.deckMenu({ ...other, editorUids: [owner] }, owner)), ['open', 'present', 'copy', 'rename', 'dup'], 'an editor renames and duplicates, never deletes');
  assert.equal(W.deckMenu(other, other.by.uid).find((x) => x.key === 'rm').disabled, undefined, 'the owner deletes a deck that is not live');
  assert.deepEqual(keys(W.deckMenu(other, '')), ['open', 'present', 'copy'], 'nobody signed in changes nothing');
  const client = read('./list.client.js');
  assert.match(client, /bindMenu\(view, '\[data-row\]', \(el\) => deckMenu\(byId\(el\.getAttribute\('data-row'\)\), myUid\)/);
  assert.match(client, /if \(key === 'rm' && \(d\.live \|\| !isOwner\(d, myUid\)\)\) return/, 'the handler checks again');
});

test('R4-5: the live removeDeck is a soft delete that returns an Undo; nothing calls deleteDoc', async () => {
  const calls = [];
  const F = {
    doc: (db, c, id) => `${c}/${id}`,
    serverTimestamp: () => 'NOW',
    updateDoc: async (ref, data) => { calls.push(['update', ref, data]); },
    deleteDoc: async (ref) => { calls.push(['delete', ref]); },
  };
  const api = liveApi({ load: () => ({ F, db: {}, uid: 'u1' }) });
  assert.equal(typeof api.removeDeck, 'function');
  const undo = await api.removeDeck('d1');
  assert.deepEqual(calls, [['update', 'decks/d1', { deletedAt: 'NOW', deletedBy: 'u1' }]]);
  assert.equal(typeof undo, 'function');
  await undo();
  assert.deepEqual(calls[1], ['update', 'decks/d1', { deletedAt: null, deletedBy: null }]);
  assert.ok(!calls.some((c) => c[0] === 'delete'), 'never a hard delete');
  assert.doesNotMatch(read('./decks.data.js') + read('./api.js'), /deleteDoc/);
  assert.equal(typeof deckStore, 'function');
});

test('R4-6: the live listDecks is one bounded query scoped to my decks, the first slide stored on the deck, no read per deck', async () => {
  const calls = [];
  const docs = [{ id: 'a', data: () => ({ title: 'A', ownerUid: 'u1', shareUids: ['u1'], first: { id: '1', type: 'poll', title: 'Q?', options: ['x', 'y'] }, count: 3, kinds: ['poll', 'cloud', 'qa'], deletedAt: null }) }];
  const F = {
    collection: (db, c) => ({ c }),
    where: (f, op, v) => ({ t: 'where', f, op, v }),
    limit: (n) => ({ t: 'limit', n }),
    query: (col, ...parts) => ({ col, parts }),
    getDocs: async (q) => { calls.push(['getDocs', q]); return { docs }; },
    getDoc: async (r) => { calls.push(['getDoc', r]); return null; },
    doc: (db, c, id) => `${c}/${id}`,
  };
  const api = liveApi({ load: () => ({ F, db: {}, uid: 'u1' }), on: true });
  const list = await api.listDecks();
  assert.equal(calls.length, 1, 'one query');
  assert.ok(!calls.some((c) => c[0] === 'getDoc'), 'no read per deck');
  const q = calls[0][1];
  assert.equal(q.col.c, 'decks');
  assert.ok(q.parts.some((p) => p.t === 'limit' && p.n === LIST_MAX && p.n <= 48), 'a limit');
  assert.ok(q.parts.some((p) => p.f === 'shareUids' && p.op === 'array-contains' && p.v === 'u1'), 'only my decks');
  assert.ok(q.parts.some((p) => p.f === 'deletedAt' && p.op === '==' && p.v === null), 'deleted decks never come back');
  assert.equal(list[0].first.title, 'Q?', 'the card draws the stored first slide');
  assert.ok(W.cardHtml(list[0]).includes('t-poll'));
  const wf = wallFields({ slides: [{ ...M.newSlide('poll', 1), notes: 'secret notes' }, M.newSlide('cloud', 2)] });
  assert.equal(wf.count, 2);
  assert.deepEqual(wf.kinds, ['poll', 'cloud']);
  assert.equal('notes' in wf.first, false, 'the presenter\'s notes never go on the list');
  assert.equal(cardOf('x', { title: 5 }).title, 'Untitled deck');
  assert.deepEqual(await liveApi({ load: () => ({ F, db: {}, uid: 'u1' }) }).listDecks(), [], 'switched off, the live wall reads nothing');
  assert.equal(calls.length, 1);
});

test('the presenter on a phone is the slides remote (m26 screens-3): the slide with "3 of 11", Next, the room ring from the aggregate, notes, Back and one big Next; no tab bar', () => {
  const deck = { id: 'd', title: 'Open evening', theme: 'stage', code: '482913', slides: [M.newSlide('poll', 1), M.newSlide('scale', 2), M.newSlide('cloud', 3)] };
  deck.slides[0].notes = 'Read the top answer aloud.';
  const s = deck.slides[0];
  const sum = T.blank(s);
  for (let k = 0; k < 500; k++) T.answer(sum, s, P(`p${k}`), { i: k % 3 === 0 ? 1 : 0 });
  const html = V.remoteHtml(deck, 0, sum, { here: 500 });
  assert.match(html, /<span class="sl-rsn">1 of 3<\/span>/, 'one "n of N", never a row of numbers');
  assert.doesNotMatch(html, /data-jump/);
  assert.match(html, new RegExp(`Next: ${deck.slides[1].title.replace(/[?.()]/g, '\$&')}`));
  assert.match(html, /<b data-n>500<\/b><span>of 500<\/span>/);
  assert.match(html, /class="sl-rnext" data-act="next">Next slide</);
  assert.match(html, /data-act="prev" aria-label="Previous slide" disabled/);
  assert.match(html, /<h2>Your notes<\/h2><p>Read the top answer aloud\.<\/p>/);
  assert.equal((html.match(/sl-rbr/g) || []).length, 2, 'the choices that have answers, the most first');
  assert.match(html, /<span>[^<]+<\/span><b>67%<\/b>/);
  assert.match(html, /<p class="sl-rof">Top answers<\/p>/);
  // the last slide: Next says so and is off
  assert.match(V.remoteHtml(deck, 2, T.blank(deck.slides[2]), {}), /disabled>Last slide</);
  assert.match(V.remoteHtml(deck, 2, T.blank(deck.slides[2]), {}), /This is the last slide/);
  // U97: the count is said once (the ring), Back names Slides, More sits in the bar beside the time
  assert.doesNotMatch(html, /Answered so far|data-act="rmore"/);
  assert.match(V.remoteTools({ timer: 65 }), /data-clock[^>]*>01:05<\/span><button type="button" class="sl-rmore" data-act="rmore"/);
  assert.match(read('./deck.client.js'), /backLabel: 'Slides'/);
  // the numbers come from the summary only: the remote never reads single answers (it holds for 500 people)
  const src = read('./view.js');
  const fn = src.slice(src.indexOf('export function remoteLiveHtml'), src.indexOf('export const remoteTools'));
  assert.doesNotMatch(fn, /\.seen|\.qs\b|\.thoughts|\.lines|\.claims/);
  assert.match(fn, /sum\?\.n/);
  // hostile slide text is escaped
  const bad = { ...deck, slides: [{ ...s, title: '<img src=x onerror=1>', options: ['<b>x</b>', 'y'] }] };
  assert.doesNotMatch(V.remoteHtml(bad, 0, sum, { here: 500 }), /<img|<b>x/);
  // the client draws it only under 760 px, hides the tab bar there, and the css keeps it off the computer
  const client = read('./deck.client.js');
  assert.match(client, /remote \? remoteHtml\(deck, S\.i, sum, \{ here: S\.here \}\) : presenterHtml/);
  assert.match(client, /PHONE_MEDIA/);
  assert.match(client, /classList\.toggle\('sl-remote-on', remote\)/);
  const css = read('./remote.css');
  assert.match(css, /html\.sl-remote-on \.ax-body \.ax \.ax-tabs[^{]*\{ display: none !important; \}/);
  assert.match(css, /@media \(min-width: 761px\) \{ \.sl-remote \{ display: none; \} \}/);
  assert.match(css, /\.sl-rnext \{[^}]*height: 60px;[^}]*background: #9B1C2E;/);
  assert.doesNotMatch(css, /blue|violet|#[0-9a-f]{3,6}\b(?<!#9B1C2E)/i.source ? /blue|violet/i : /x/);
  assert.doesNotMatch(html + css, /[–—]/);
});

test('UI issues U40, U72, U75: Add slide stays in sight and notes lists start at the words; More sits in the presenter row and the count is said once; a code in the join link is grouped and joins at once', () => {
  const css = read('./slides.css');
  assert.match(css, /\.sl-strip > li:last-child:has\(\.sl-add\) \{ position: sticky; bottom: -2px;/);
  assert.match(css, /\.sl-notes-f ul \{ margin: 0; padding-left: 20px; list-style: disc; \}/);
  assert.match(css, /\.sl-ctl \{ display: grid; grid-template-columns: 1fr 1fr 44px;/);
  assert.match(css, /\.sl-pres \.sl-now \.sl-count \{ visibility: hidden; \}/);
  const join = read('./join.client.js');
  assert.match(join, /st\.code = codeWords\(linkCode\) \|\| linkCode\.slice\(0, 7\);/);
  assert.match(join, /if \(st\.step === 'code' && normCode\(linkCode\)\) join\(linkCode\);/);
  assert.equal(M.codeWords('482913'), '482 913');
});
