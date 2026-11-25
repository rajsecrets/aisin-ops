// AISIN Slides: the deck, the tallies, the live writes, the themes and the guest page.
//   node --test web/src/astro/slides/slides.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as M from './model.js';
import * as T from './tally.js';
import * as L from './live.js';
import * as V from './view.js';
import * as K from './slides.mock.js';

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

test('themes: seven, every one passes the projector check; Technical and Governance take the website hues (rule 12)', () => {
  assert.equal(M.THEMES.length, 7);
  for (const t of M.THEMES) assert.ok(M.themeOf(t.id).pass, `${t.id} ${JSON.stringify(M.themeOf(t.id).checks)}`);
  assert.equal(M.THEMES.find((t) => t.track === 'technical').h, M.hueOf('#5A1A2A'));
  assert.equal(M.THEMES.find((t) => t.track === 'governance').h, M.hueOf('#123B3D'));
  for (const t of M.THEMES) assert.ok(t.h < 240 || t.h > 320 || !t.track, 'never blue or violet for a track');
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
  for (const f of ['./model.js', './tally.js', './live.js', './view.js', './api.js', './paint.js', './deck.client.js', './list.client.js', './join.client.js', './slides.mock.js', './slides.css']) assert.doesNotMatch(read(f), /[–—]/, f);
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
