// npm test   (node --test, no Firebase needed for this file)
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkAnswers, auditNote, ANSWER_ID } from '../src/answers.js';

const list = (n, len = 1) => Array.from({ length: n }, (_, i) => String(i).padEnd(len, 'x'));

test('answer ids are q1 to q60 only', () => {
  for (let i = 1; i <= 60; i++) assert.ok(ANSWER_ID.test(`q${i}`), `q${i}`);
  for (const k of ['q0', 'q07', 'q61', 'q100', 'Q1', 'q1 ', 'whyNow', '']) assert.equal(ANSWER_ID.test(k), false, k);
});

test('good answers pass unchanged, including the edge sizes', () => {
  const a = { q1: 'y'.repeat(8000), q2: list(20, 200), q60: '', q3: [] };
  const r = checkAnswers(a);
  assert.equal(r.ok, true);
  assert.equal(r.answers, a);
  assert.deepEqual(r.problems, []);
});

test('no answers field is fine', () => {
  assert.deepEqual(checkAnswers(undefined), { ok: true, answers: undefined, problems: [] });
});

test('8001-char string is cut to 8000', () => {
  const r = checkAnswers({ q1: 'y'.repeat(8001) });
  assert.equal(r.ok, false);
  assert.equal(r.answers.q1.length, 8000);
  assert.deepEqual(r.problems, ['q1: 8001 characters, cut to 8000']);
});

test('list of 21 items keeps 20, items over 200 are cut', () => {
  const r = checkAnswers({ q2: list(21), q3: ['a', 'z'.repeat(201)] });
  assert.equal(r.answers.q2.length, 20);
  assert.deepEqual(r.answers.q2, list(20));
  assert.deepEqual(r.answers.q3, ['a', 'z'.repeat(200)]);
  assert.deepEqual(r.problems, ['q2: 21 items, kept 20', 'q3[1]: 201 characters, cut to 200']);
});

test('numbers and booleans become strings, other types are dropped', () => {
  const r = checkAnswers({ q1: 5, q2: ['a', 5, true, null, { x: 1 }, ['b']], q3: null, q4: { a: 1 } });
  assert.deepEqual(r.answers, { q1: '5', q2: ['a', '5', 'true'], q3: '', q4: '' });
  assert.equal(r.problems.length, 8);
});

test('bad keys are removed, a non-map is replaced', () => {
  assert.deepEqual(checkAnswers({ q1: 'ok', q61: 'x', whyNow: 'y' }).answers, { q1: 'ok' });
  for (const bad of ['q1', ['q1'], null, 7]) {
    const r = checkAnswers(bad);
    assert.equal(r.ok, false);
    assert.deepEqual(r.answers, {});
  }
});

test('audit note stays within 500 characters', () => {
  assert.equal(auditNote(['a', 'b']), 'a; b');
  const many = Array.from({ length: 60 }, (_, i) => `q${i + 1}: 9000 characters, cut to 8000`);
  const note = auditNote(many);
  assert.ok(note.length <= 500, String(note.length));
  assert.match(note, /; and \d+ more$/);
  assert.ok(!note.includes(String.fromCharCode(0x2014)), 'no em dashes');
});

// v2.10 Y3 (red team B10, rules/attack.mjs C07): one application could carry about 480 KB of legitimate-shaped answers.
// Now all values together are at most MAX_TOTAL (40,000) characters; past that they are cut in key order (q1 first).
test('B10: answers over MAX_TOTAL characters in all are cut, the earlier questions kept whole', async () => {
  const { MAX_TOTAL } = await import('../src/answers.js');
  assert.equal(MAX_TOTAL, 40000);
  const a = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`q${i + 1}`, 'z'.repeat(4000)]));
  a.q13 = list(5, 100);
  const r = checkAnswers(a);
  assert.equal(r.ok, false);
  assert.equal(r.answers.q1.length, 4000);
  assert.equal(r.answers.q10.length, 4000);
  assert.equal(r.answers.q11, '');
  assert.deepEqual(r.answers.q13, []);
  const total = Object.values(r.answers).reduce((n, v) => n + (typeof v === 'string' ? v.length : v.join('').length), 0);
  assert.equal(total, MAX_TOTAL);
  assert.ok(r.problems.some((p) => /^answers: 48500 characters in all, cut to 40000$/.test(p)), r.problems.join('; '));
  const ok = checkAnswers(Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`q${i + 1}`, 'z'.repeat(4000)])));
  assert.equal(ok.ok, true, 'exactly MAX_TOTAL passes');
});
