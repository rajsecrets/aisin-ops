// T23: the feedback form's markup (src/astro/member/feedback.view.js) and offline queue (feedback.queue.js). node --test.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const V = await import('../src/astro/member/feedback.view.js');
const Q = await import('../src/astro/member/feedback.queue.js');
const mock = JSON.parse(readFileSync(new URL('../src/astro/member/feedback.mock.json', import.meta.url), 'utf8'));

const ui = (x = {}) => ({ values: {}, private: '', privateOpen: false, errors: [], busy: false, result: null, queued: false, message: '', editing: false, ...x });
const view = (x = {}) => ({ ...structuredClone(mock.view), ...x });
const DASH = /[\u2014\u2013]/;

function memStorage() {
  const m = new Map();
  return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

test('form: the approved copy, ten taps per scale, the facilitator name, times as the server wrote them', () => {
  const h = V.page(view(), ui());
  assert.match(h, /Class 1 feedback · Group A/);
  assert.match(h, /How was today&#39;s class\?/);
  assert.match(h, /How well did Rahul run the class\?/);
  assert.match(h, /How well did Rahul run it\?/);
  assert.equal((h.match(/name="q-value"/g) || []).length, 10);
  assert.equal((h.match(/name="q-facilitation"/g) || []).length, 10);
  assert.match(h, /Open until 1:00 am IST/);
  assert.match(h, /when 4 or more people have answered/);
  assert.match(h, /Sending this also marks you present/);
  assert.match(V.page(view(), ui({ more: true })), /Goes to the course team, not your facilitator\./);
  assert.match(h, /Tell the team privately/);
  assert.match(h, /<button type="submit" class="fbk-send">Send<\/button>/);
  assert.ok(!DASH.test(h));
});

test('form: the two scales are the page; the optional boxes fold behind Say more until opened or answered', () => {
  const h = V.page(view(), ui());
  assert.match(h, /<button type="button" class="fbk-more" data-act="more" aria-expanded="false">Say more<\/button>/);
  assert.ok(!h.includes('<textarea class="fbk-ta" id="q-worked"'), 'folded: no optional box drawn');
  assert.match(h, /Tell the team privately/, 'the private line stays in sight');
  assert.match(V.page(view(), ui({ more: true })), /<textarea class="fbk-ta" id="q-worked"/);
  assert.match(V.page(view(), ui({ values: { worked: 'The pace' } })), /<textarea class="fbk-ta" id="q-worked"/, 'an answer keeps it open');
  assert.ok(!V.page(view(), ui({ more: true })).includes('data-act="more"'));
});

test('form: another day says "the class"; an edit keeps the answers and says Save changes', () => {
  assert.match(V.page(view({ todayText: 'Wed 18 Nov' }), ui()), /How was the class\?/);
  const h = V.page(view({ state: 'sent', answer: mock.answer }), ui({ editing: true, values: mock.answer.values }));
  assert.match(h, /value="8" checked/);
  assert.match(h, /value="30 to 60 min" data-i="1" checked/);
  assert.match(h, /The speed 1-1s\./);
  assert.match(h, />Save changes</);
});

test('form: a missing scale is marked and described; a message is an alert', () => {
  const h = V.page(view(), ui({ errors: ['facilitation'], message: 'Try again.' }));
  assert.match(h, /data-q="facilitation" aria-describedby="q-facilitation-err"/);
  assert.match(h, /Pick a number from 1 to 10\./);
  assert.match(h, /role="alert">Try again\./);
});

test('form: everything is escaped', () => {
  const h = V.page(view({ facilitator: '<img src=x>', group: { name: '"><b>' } }), ui({ values: { worked: '</textarea><script>' } }));
  assert.ok(!h.includes('<img src=x>'));
  assert.ok(!h.includes('"><b>'));
  assert.ok(!h.includes('</textarea><script>'));
});

test('visitor: the host group, and the visit counts as their session', () => {
  const v = view(mock.visitor);
  const h = V.page(v, ui());
  assert.match(h, /Class 1 feedback · Visiting Group C/);
  assert.match(h, /How well did Arjun run the class\?/);
  assert.match(h, /counts your visit to Group C as Class 1 for you/);
  assert.match(V.page({ ...v, state: 'sent' }, ui({ result: { markedPresent: true, asVisitor: true } })), /Your visit to Group C counts as Class 1 for you\./);
});

test('done: marked present with the edit time; no second credit says so plainly', () => {
  const v = view({ state: 'sent' });
  const h = V.page(v, ui({ result: { markedPresent: true, closesText: '1:00 am IST' } }));
  assert.match(h, /Thank you, Priya/);
  assert.match(h, /You are marked present for Class 1\. You can change your answers until 1:00 am IST\./);
  assert.match(h, /data-act="edit">Edit my answers/);
  assert.match(h, /Back to Today/);
  assert.match(V.page(v, ui({ result: { markedPresent: false } })), /already counts for you from another group/);
  assert.match(V.page(view({ state: 'sent', answer: mock.answer }), ui()), /marked present/);
});

test('queued and every notice state have plain words and a way on', () => {
  assert.match(V.page(view(), ui({ queued: true })), /Not sent yet[\s\S]*before 1:00 am IST/);
  const words = {
    notYet: /opens when the class starts, Tue 17 Nov, 7:00 pm IST/,
    closed: /closed at Wed 18 Nov, 1:00 am IST/,
    void: /marked as not held[\s\S]*nothing counts against you/,
    cancelled: /was cancelled/,
    facilitator: /Check in for Class 1[\s\S]*href="\/account\/checkin\?session=mock-session"/,
    away: /visiting another group[\s\S]*href="\?session=host%2F1"/,
    notExpected: /for the members of Group A/,
  };
  for (const [state, re] of Object.entries(words)) {
    const h = V.page(view({ state, hostSessionId: 'host/1' }), ui());
    assert.match(h, re, state);
    assert.ok(!DASH.test(h), state);
  }
  assert.match(V.signedOut('/signin?next=%2Faccount%2Ffeedback'), /href="\/signin\?next=%2Faccount%2Ffeedback"/);
  assert.match(V.failed('<b>'), /&lt;b&gt;/);
  assert.match(V.missingLink(), /weekly email/);
});

test('measureOffset: server minus the device time at the middle of the round trip', () => {
  assert.deepEqual(Q.measureOffset({ sentAt: 1000, receivedAt: 1200, serverNow: 61100 }), { offsetMs: 60000, measuredAt: 1200 });
  assert.equal(Q.measureOffset({ sentAt: 1000, receivedAt: 900, serverNow: 5 }), null);
  assert.equal(Q.measureOffset({ sentAt: 1000, receivedAt: 1200 }), null);
});

test('queue: enqueue stamps the device time and the last offset; requestOf sends them for G-A3', () => {
  let t = 5_000_000;
  const s = memStorage();
  const q = Q.createQueue(s, () => t);
  q.saveClock({ offsetMs: -3000, measuredAt: t - 1000 });
  const item = q.enqueue('s1', { answers: { value: 8, facilitation: 9 }, private: 'p', clientId: 'abcdefgh1' });
  assert.equal(item.writtenAt, t);
  assert.deepEqual(Q.requestOf(item).queued, { writtenAt: t, offsetMs: -3000, offsetMeasuredAt: t - 1000 });
  assert.equal(q.items().length, 1);
  // without a measured offset there is no queued block: it counts only while the window is open
  const q2 = Q.createQueue(memStorage(), () => t);
  assert.equal(Q.requestOf(q2.enqueue('s2', { answers: {}, clientId: 'abcdefgh2' })).queued, undefined);
  t += Q.QUEUE_MAX_AGE + 1;
  assert.equal(q.items().length, 0);
});

test('flush: sent ones and their drafts go, offline ones stay, refused ones go with the reason (draft kept)', async () => {
  const s = memStorage();
  const q = Q.createQueue(s, () => 1000);
  for (const id of ['a', 'b', 'c']) {
    q.enqueue(id, { answers: { value: 5, facilitation: 5 }, clientId: `client-${id}1` });
    q.saveDraft(id, { values: { value: 5 } });
  }
  const r = await Q.flush(q, async (req) => {
    if (req.sessionId === 'b') throw Object.assign(new Error('offline'), { code: 'functions/unavailable' });
    if (req.sessionId === 'c') throw Object.assign(new Error('This form has closed.'), { code: 'failed-precondition', details: { code: 'closed' } });
    return { status: 'sent' };
  });
  assert.deepEqual(r.sent.map((x) => x.sessionId), ['a']);
  assert.deepEqual(r.kept, ['b']);
  assert.deepEqual(r.refused, [{ sessionId: 'c', code: 'closed', message: 'This form has closed.' }]);
  assert.equal(q.get('a'), null);
  assert.equal(q.draft('a'), null);
  assert.ok(q.get('b'));
  assert.equal(q.get('c'), null);
  assert.ok(q.draft('c'));
});

test('queue: storage that throws never breaks the page', () => {
  const bad = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => { throw new Error('blocked'); } };
  const q = Q.createQueue(bad, () => 1);
  assert.equal(q.clock(), null);
  assert.equal(q.enqueue('x', { answers: {}, clientId: 'abcdefgh3' }), null);
  assert.deepEqual(q.items(), []);
  q.remove('x');
  q.clearDraft('x');
});
