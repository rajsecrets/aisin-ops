// Slides live rules on the Realtime Database emulator (demo-aisin-slides, never a real project). The answers are built by
// the app's own builder (web/src/astro/slides/live.js answerUpdate), so the page and the rules are tested together.
//   from firebase/: firebase emulators:start --only database --project demo-aisin-slides --config firebase.loadtest.json
//   then: node --test tools/loadtest/slides-rules.test.mjs        (skipped when the emulator is not running)
import assert from 'node:assert/strict';
import test from 'node:test';
import { answerUpdate, nowDoc } from '../../web/src/astro/slides/live.js';
import { newSlide } from '../../web/src/astro/slides/model.js';

// the emulator's own address when run under emulators:exec (any free port), else the default
const HOST = `http://${process.env.FIREBASE_DATABASE_EMULATOR_HOST || '127.0.0.1:9000'}`;
const NS = 'demo-aisin-slides-default-rtdb';
const owner = { Authorization: 'Bearer owner' };
const who = (uid) => (uid === 'presenter' ? { uid: 'presenter', provider: 'google', token: { presenter: true } } : /^guest/.test(uid) ? { uid, provider: 'anonymous', token: {} } : { uid, provider: 'google', token: {} });
const as = (uid) => (uid === 'owner' ? '' : `&auth_variable_override=${encodeURIComponent(JSON.stringify(who(uid)))}`);
async function req(method, path, uid, body) {
  const r = await fetch(`${HOST}/${path}.json?ns=${NS}${as(uid)}`, { method, headers: owner, body: body === undefined ? undefined : JSON.stringify(body) });
  return { ok: r.ok, status: r.status, json: await r.json().catch(() => null) };
}
const SV = { inc: { '.sv': { increment: 1 } }, ts: { '.sv': 'timestamp' } };
const send = (s, slide, uid, v, phase) => req('PATCH', `live/${s}`, uid, answerUpdate(slide, uid, v, { ...SV, phase }));

let up = false;
try { up = (await fetch(`${HOST}/.json?ns=${NS}`, { headers: owner, signal: AbortSignal.timeout(1500) })).ok; } catch { up = false; }
const opts = up ? {} : { skip: `the database emulator is not running on ${HOST}` };

test('slides rules: a scale of 10 takes options 0 to 9, once per person, tally +1', opts, async () => {
  await req('DELETE', '', 'owner');
  const s = '111111';
  const slide = newSlide('scale', 3);
  assert.equal((await req('PUT', `live/${s}/now`, 'presenter', nowDoc(slide))).ok, true);
  assert.equal((await send(s, slide, 'p1', 10)).ok, true, 'a 10 is option 9');
  assert.equal((await send(s, slide, 'p1', 2)).ok, false, 'a second answer is refused');
  assert.equal((await send(s, slide, 'p2', 2)).ok, true);
  const t = (await req('GET', `live/${s}/t/3`, 'owner')).json;
  assert.deepEqual(t, { 1: 1, 9: 1 });
  assert.equal((await req('GET', `live/${s}/count/3`, 'owner')).json, 2);
});

test('slides rules: an option past n, a phone moving the slide, a phone writing words or hide are refused', opts, async () => {
  const s = '222222';
  const poll = newSlide('poll', 2); // 3 options
  await req('PUT', `live/${s}/now`, 'presenter', nowDoc(poll));
  const bad = { [`a/2/p9`]: { o: 3, at: SV.ts }, 'count/2': SV.inc, 't/2/3': SV.inc };
  assert.equal((await req('PATCH', `live/${s}`, 'p9', bad)).ok, false, 'option 3 of 3 options');
  assert.equal((await req('PUT', `live/${s}/now`, 'p9', nowDoc(poll, { open: false }))).ok, false);
  assert.equal((await req('PUT', `live/${s}/w/2/alignment`, 'p9', 99)).ok, false);
  assert.equal((await req('PUT', `live/${s}/q/2/q1`, 'p9', { text: 'x', votes: 99 })).ok, false);
  assert.equal((await req('PUT', `live/${s}/hide/2/w:alignment`, 'p9', true)).ok, false);
  assert.equal((await req('PUT', `live/${s}/hide/2/w:alignment`, 'presenter', true)).ok, true);
  assert.equal((await req('PUT', `live/${s}/now`, 'presenter', { ...nowDoc(poll), n: 900 })).ok, false, 'n above 425');
});

test('slides rules: the map takes its 425 cells; a closed slide takes nothing', opts, async () => {
  const s = '333333';
  const map = newSlide('map', 1);
  await req('PUT', `live/${s}/now`, 'presenter', nowDoc(map));
  assert.equal((await send(s, map, 'p1', [1, 1])).ok, true, 'the last cell, 424');
  await req('PUT', `live/${s}/now`, 'presenter', nowDoc(map, { open: false }));
  assert.equal((await send(s, map, 'p2', [0.5, 0.5])).ok, false);
});

test('slides rules: text up to 140 characters; a phone reads only its own answer', opts, async () => {
  const s = '444444';
  const take = newSlide('takeaway', 11);
  await req('PUT', `live/${s}/now`, 'presenter', nowDoc(take));
  assert.equal((await send(s, take, 'p1', 'x'.repeat(140))).ok, true);
  const long = { 'a/11/p2': { w: 'x'.repeat(141), at: SV.ts }, 'count/11': SV.inc };
  assert.equal((await req('PATCH', `live/${s}`, 'p2', long)).ok, false);
  assert.equal((await req('GET', `live/${s}/a/11/p1`, 'p1')).ok, true);
  assert.equal((await req('GET', `live/${s}/a/11/p1`, 'p2')).ok, false);
  assert.equal((await req('GET', `live/${s}/a/11`, 'p2')).ok, false);
});

test('slides rules: before and after are two questions, so the same person answers each once', opts, async () => {
  const s = '555555';
  const shift = newSlide('shift', 8);
  await req('PUT', `live/${s}/now`, 'presenter', nowDoc(shift, { phase: 'before' }));
  assert.equal((await send(s, shift, 'p1', 70, 'before')).ok, true);
  assert.equal((await send(s, shift, 'p1', 20, 'before')).ok, false);
  await req('PUT', `live/${s}/now`, 'presenter', nowDoc(shift, { phase: 'after' }));
  assert.equal((await send(s, shift, 'p1', 20, 'after')).ok, true);
  assert.equal((await send(s, shift, 'p1', 70, 'before')).ok, false, 'the start question is closed now');
});

test('slides rules S6: with the quiz switch on, a guest (anonymous) answer is refused and a signed-in answer counts', opts, async () => {
  const s = '666666';
  const quiz = newSlide('quiz', 12);
  await req('PUT', `live/${s}/now`, 'presenter', nowDoc(quiz, { signin: true }));
  assert.equal((await send(s, quiz, 'guest1', { i: 0 })).ok, false, 'an anonymous uid cannot answer a quiz that needs sign-in');
  assert.equal((await send(s, quiz, 'p1', { i: 0 })).ok, true);
  assert.equal((await req('GET', `live/${s}/count/12`, 'owner')).json, 1, 'the refused guest did not move the count');
  await req('PUT', `live/${s}/now`, 'presenter', nowDoc(quiz));
  assert.equal((await send(s, quiz, 'guest2', { i: 1 })).ok, true, 'switch off: guests answer as before');
  const words = newSlide('takeaway', 13);
  assert.equal((await req('PUT', `live/${s}/now`, 'presenter', { ...nowDoc(words), signin: true })).ok, false, 'the switch marks choice slides only');
});
