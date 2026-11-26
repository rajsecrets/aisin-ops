// Participant Today A, "Ticket and week sheet" (M30, approved 25 Nov 2026): the ticket in its states, the countdown,
// the tick ids and the save path. node --test src/astro/member/cohort-participant.today.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { V2_PATTERNS } from '../../../../shared/schemas/cohort-limits.js';
import { sampleInput } from './cohort-participant.mock.js';
import { buildParticipant } from './cohort-participant.model.js';
import { firestoreTicks, localStore, memoryStore, RETRY_DELAYS, tickQueue } from './cohort-participant.ticks.js';
import { JOIN_EARLY_MIN, leftText, rowId, tickId } from './cohort-participant.today.js';
import { render } from './cohort-participant.view.js';

// Tue 1 Dec 2026, 1:30 pm IST; Group B's Class 3 is Wed 2 Dec, 8:00 pm IST (admin-v3/sample.cohort.js)
const NOW = Date.UTC(2026, 11, 1, 8, 0);
const MIN = 60e3;
const input = (state = 'before', o = {}) => sampleInput(state, { now: NOW, ...o });
const start3 = (inp) => inp.sessions.find((s) => s.number === 3).startsAt;
const at = (state, now, edit = (x) => x) => {
  const inp = edit(input(state));
  return buildParticipant({ ...inp, now: now(inp) });
};
const DASHES = new RegExp('[—–]');

test('far from the class: the ticket says the day and time, the calendar line, no Join yet', () => {
  const vm = buildParticipant(input());
  const t = vm.today;
  assert.equal(vm.moment.kind, 'next');
  assert.equal(t.dateLine, 'Tuesday 1 December');
  assert.equal(t.title, 'Class 3 is tomorrow');
  assert.equal(t.tone, 'wine');
  assert.equal(t.ticket.when, 'Wed 2 Dec, 8:00 to 10:00 pm IST');
  assert.equal(t.ticket.name, 'Detecting danger');
  assert.equal(t.ticket.lead, 'Class 3 of 6 with Rahul Desai');
  assert.equal(t.ticket.who, 'Group B, 8 people and Rahul');
  assert.equal(t.ticket.faces.length, 8);
  assert.deepEqual(t.ticket.fac.map((f) => f.name), ['Rahul Desai']);
  assert.equal(t.ticket.big, 'Tomorrow');
  assert.equal(t.ticket.small, '8:00 pm');
  assert.equal(t.ticket.join, null);
  assert.match(t.ticket.calendar, /^Join opens here 10 minutes before\. The invite is in your Google Calendar\.$/);
  const html = render(vm, 'today');
  assert.match(html, /class="ct-ticket t-wine"/);
  assert.ok(!html.includes('ct-join'), 'no Join button while the class is far');
  assert.ok(!html.includes('Before you join'), 'the readings are on the page, not in a sheet');
});

test('near the class: Join the call (the group Meet link) from 10 minutes before', () => {
  const just = at('before', (i) => start3(i) - (JOIN_EARLY_MIN + 1) * MIN).today;
  assert.equal(just.ticket.join, null);
  const near = at('before', (i) => start3(i) - 5 * MIN);
  assert.equal(near.today.title, 'Class 3 is today');
  assert.equal(near.today.ticket.big, 'Today');
  assert.deepEqual(near.today.ticket.join, { label: 'Join the call', href: '#meet' });
  assert.equal(near.today.ticket.calendar, '');
  assert.equal(near.today.sheet.title, 'Before 8:00 pm');
  assert.match(render(near, 'today'), /<a class="ct-join" href="#meet" target="_blank" rel="noopener">/);
});

test('live: the same ticket says On now, Join stays, the open feedback form is a row', () => {
  const vm = buildParticipant(input('live'));
  const t = vm.today;
  assert.equal(vm.moment.kind, 'live');
  assert.match(t.title, /^Class 3 is on now$/);
  assert.equal(t.ticket.big, 'On now');
  assert.match(t.ticket.small, /^until \d{1,2}:\d\d (am|pm)$/);
  assert.equal(t.ticket.join.label, 'Join the call');
  assert.equal(t.sheet.title, 'For this class');
  assert.equal(t.feedback.title, 'Give feedback');
  assert.match(t.feedback.href, /^\/account\/feedback\?session=ses-3$/);
});

test('a class two weeks out, a visit and a Governance course', () => {
  const later = at('before', () => NOW, (i) => ({ ...i, sessions: i.sessions.filter((s) => s.number >= 3).map((s) => ({ ...s, startsAt: s.startsAt + 14 * 24 * 60 * MIN })) }));
  assert.match(later.today.title, /^Class 3 is on Wed 16 Dec$/);
  assert.equal(later.today.sheet.title, 'Before Wed 16 Dec');
  const visit = at('before', () => NOW, (i) => ({ ...i, visits: [{ number: 3, startsAt: start3(i) - 24 * 60 * MIN, groupName: 'Group A', facilitatorNames: ['Priya S.'], durationMin: 120 }] }));
  assert.equal(visit.today.ticket.who, 'Visiting Group A');
  assert.equal(visit.today.ticket.faces.length, 0);
  assert.equal(visit.today.ticket.lead, 'Class 3 of 6 with Priya S.');
  assert.equal(visit.today.feedback, null, 'a visit sends that group its form in its window');
  const gov = at('before', () => NOW, (i) => ({ ...i, member: { ...i.member, trackId: 'governance' }, cohort: { ...i.cohort, tracks: [{ id: 'governance', name: 'AI Governance' }] }, group: { ...i.group, trackId: 'governance' } }));
  assert.equal(gov.today.tone, 'teal');
  assert.match(render(gov, 'today'), /class="ct-ticket t-teal"/);
});

test('the other moments keep their own card', () => {
  for (const s of ['open', 'missed', 'confirmed', 'notplaced', 'reflection', 'certified', 'left', 'outofreach', 'none']) {
    assert.equal(buildParticipant(input(s)).today ?? null, null, s);
  }
  assert.ok(buildParticipant(input('sent')).today, 'feedback sent: the next class is the ticket');
  assert.match(buildParticipant(input('sent')).today.sentNote, /Class 3 feedback is sent/);
});

test('Before Wednesday: the readings and her row with minutes, and the countdown drops as she ticks', () => {
  const t = buildParticipant(input()).today;
  assert.equal(t.sheet.title, 'Before Wednesday');
  assert.deepEqual(t.sheet.items.map((x) => x.id), ['c3r1', 'c3r2', 'c3r3', 'c3r4', 'c3row']);
  assert.equal(t.sheet.items[0].title, 'Red teaming language models');
  assert.equal(t.sheet.items[0].sub, 'Reading 1, 12 min');
  assert.equal(t.sheet.items[4].title, 'Write your row in the class doc');
  assert.match(t.sheet.items[4].sub, /About 5 min$/);
  assert.equal(t.sheet.leftText, '53 minutes left');
  const ticked = at('before', () => NOW, (i) => ({ ...i, member: { ...i.member, readingsDone: { c3r1: true, c3row: true, c2r1: true, c3r9: false } } })).today.sheet;
  assert.equal(ticked.leftText, '36 minutes left');
  assert.deepEqual(ticked.items.filter((x) => x.done).map((x) => x.id), ['c3r1', 'c3row']);
  const all = at('before', () => NOW, (i) => ({ ...i, member: { ...i.member, readingsDone: { c3r1: true, c3r2: true, c3r3: true, c3r4: true, c3row: true } } })).today.sheet;
  assert.equal(all.leftText, 'All done. See you tomorrow');
  assert.match(render(at('before', () => NOW, (i) => ({ ...i, member: { ...i.member, readingsDone: { c3r2: true } } })), 'today'), /<li class="ct-item done" data-tick="c3r2" data-min="12"><button type="button" class="ct-tick" aria-pressed="true">/);
});

test('leftText: minutes, one minute, a count when no minutes are known, then done', () => {
  const all = { count: 3, minutes: 30 };
  assert.equal(leftText({ count: 2, minutes: 20 }, all, 'Done'), '20 minutes left');
  assert.equal(leftText({ count: 1, minutes: 1 }, all, 'Done'), '1 minute left');
  assert.equal(leftText({ count: 1, minutes: 0 }, all, 'Done'), '1 to do');
  assert.equal(leftText({ count: 0, minutes: 0 }, all, 'Done'), 'Done');
  assert.equal(leftText({ count: 2, minutes: 0 }, { count: 2, minutes: 0 }, 'Done'), '2 to do');
  assert.equal(leftText({ count: 0, minutes: 0 }, { count: 0, minutes: 0 }, 'Done'), '');
});

test('the certificate row: on track or at risk, links to Me, the strip in the track colour', () => {
  const t = buildParticipant(input()).today;
  assert.equal(t.cert.title, 'Certificate on track');
  assert.equal(t.cert.sub, '2 of 5 classes. See what is left in Me');
  assert.equal(t.cert.href, '#me');
  assert.deepEqual(t.cert.cells, ['d', 'd', 'n', '', '', '']);
  assert.equal(buildParticipant(input('atrisk')).today.cert.title, 'Certificate at risk');
});

test('tick ids are the ones the rule allows', () => {
  const re = new RegExp(V2_PATTERNS.READING_TICK);
  for (const id of [tickId(1, 1), tickId(20, 20), rowId(3), rowId(20)]) assert.match(id, re);
  assert.doesNotMatch(tickId(21, 1), re);
  assert.doesNotMatch(tickId(3, 21), re);
});

test('the markup: escaped, no inline style, no dash, Class not Session, one h1', () => {
  const inp = input();
  inp.curriculum[2].readings[0].title = '<img src=x onerror=alert(1)>';
  inp.curriculum[2].title = '"><script>x</script>';
  inp.people['u-priya'] = { name: 'Rahul <b>Desai</b>' };
  const html = render(buildParticipant(inp), 'today');
  assert.ok(!html.includes('<img src=x') && !html.includes('<script>') && !html.includes('<b>Desai'));
  for (const s of ['before', 'live', 'sent', 'atrisk']) {
    const h = render(buildParticipant(input(s)), 'today');
    const today = h.slice(h.indexOf('data-tab="today"'), h.indexOf('data-tab="course"'));
    assert.ok(!/style="/.test(today), `${s}: inline style`);
    assert.ok(!DASHES.test(today), `${s}: dash`);
    assert.ok(!/\bsession\b/i.test(today.replace(/session=ses-\d/g, '')), `${s}: Session`);
    assert.equal((today.match(/<h1 /g) || []).length, 1, `${s}: one h1`);
    assert.ok(!/undefined|NaN|\[object/.test(today), `${s}: raw value`);
  }
});

test('the CSS: 17 body and 13 meta, 44 px ticks and Join, the track colours, no blue or violet, no serif', () => {
  const css = readFileSync(new URL('./cohort-participant.today.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /\.ct \{[^}]*font-size: 17px/);
  assert.match(css, /\.ct-tick \{[^}]*width: 44px; height: 44px/);
  assert.match(css, /a\.ct-join \{[^}]*min-height: 44px/);
  assert.match(css, /--ct-wine: #5A1A2A/);
  assert.match(css, /--ct-teal: #123B3D/);
  const sizes = [...css.matchAll(/font-size: (\d+)px/g)].map((m) => Number(m[1]));
  assert.ok(sizes.every((s) => [13, 17, 22, 24, 26, 28].includes(s)), `sizes ${[...new Set(sizes)]}`);
  assert.ok(!/serif/.test(css.replace(/sans/g, '')), 'Libre Baskerville only on the big title (.cp-title)');
  assert.ok(!/#(00f|0000ff|3b82f6|2563eb|8b5cf6|7c3aed)\b|\bblue\b|violet|indigo/i.test(css), 'never blue or violet');
  assert.ok(!/crimson|--red\b|#9B1C2E/i.test(css), 'crimson stays on the tab');
});

// ---------- the save path ----------

function fakeTimer() {
  const q = [];
  const live = () => q.filter((t) => t.fn);
  return {
    set: (fn, ms) => { const t = { fn, ms }; q.push(t); return t; },
    clear: (t) => { t.fn = null; const k = q.indexOf(t); if (k >= 0) q.splice(k, 1); },
    q,
    async run() { const t = live()[0]; if (!t) return undefined; q.splice(q.indexOf(t), 1); await t.fn(); return t.ms; },
  };
}

test('a tick saves in the background: one write of the changed ids, then nothing pending', async () => {
  const sent = [];
  const timer = fakeTimer();
  const store = memoryStore();
  const q = tickQueue({ send: async (c) => sent.push(c), store, timer });
  q.set('c3r1', true);
  q.set('c3row', true);
  assert.deepEqual(store.read(), { c3r1: true, c3row: true }, 'kept in this browser until saved');
  assert.deepEqual(q.overlay({ c3r2: true }), { c3r1: true, c3r2: true, c3row: true });
  await timer.run();
  assert.deepEqual(sent, [{ c3r1: true, c3row: true }]);
  assert.equal(q.state().unsaved, 0);
  assert.deepEqual(store.read(), {});
  q.set('c3r1', false);
  assert.deepEqual(q.overlay({ c3r1: true }), {}, 'an unsaved untick hides the saved tick');
  await timer.run();
  assert.deepEqual(sent[1], { c3r1: false }, 'an untick is sent as false (the field is deleted)');
  q.set('nope', true);
  assert.equal(q.state().unsaved, 0, 'an id the rule refuses is never queued');
});

test('a failed save keeps the tick and tries again after 2, 5, 15, 30 and 60 s', async () => {
  let fails = 6;
  const sent = [];
  const timer = fakeTimer();
  const q = tickQueue({ send: async (c) => { sent.push(c); if (fails-- > 0) throw new Error('unavailable'); }, timer });
  q.set('c3r2', true);
  const waits = [];
  for (let k = 0; k < 7; k++) {
    await timer.run();
    if (timer.q.length) waits.push(timer.q[0].ms);
  }
  assert.deepEqual(waits, [...RETRY_DELAYS, 60000]);
  assert.equal(q.state().unsaved, 0, 'saved on the seventh try');
  assert.deepEqual(q.overlay({}), {});
  assert.equal(sent.length, 7);
});

test('a tick changed while its save is out stays pending with the new state; retry() goes at once', async () => {
  let release;
  const sent = [];
  const timer = fakeTimer();
  const q = tickQueue({ send: (c) => (sent.push(c), new Promise((r) => (release = r))), timer });
  q.set('c3r3', true);
  const out = timer.run();
  q.set('c3r3', false);
  release();
  await out;
  assert.deepEqual(q.overlay({ c3r3: true }), {}, 'the untick wins over the saved tick');
  assert.equal(q.state().unsaved, 1);
  await timer.run();
  release();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(sent, [{ c3r3: true }, { c3r3: false }]);
  assert.equal(q.state().unsaved, 0);
  q.retry();
  assert.equal(timer.q.length, 0, 'nothing to retry');
});

test('unsaved ticks survive a reload from this browser; a broken store never throws', () => {
  const mem = new Map();
  const ls = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const timer = fakeTimer();
  tickQueue({ send: async () => { throw new Error('offline'); }, store: localStore('cp-ticks:x', ls), timer }).set('c3r4', true);
  const again = tickQueue({ send: async () => {}, store: localStore('cp-ticks:x', ls), timer });
  assert.deepEqual(again.overlay({}), { c3r4: true });
  const bad = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } };
  assert.deepEqual(localStore('k', bad).read(), {});
  assert.doesNotThrow(() => localStore('k', bad).write({ c3r1: true }));
  mem.set('cp-ticks:y', '{"c3r1":true,"evil":true,"c3r2":"yes"}');
  assert.deepEqual(tickQueue({ send: async () => {}, store: localStore('cp-ticks:y', ls), timer }).overlay({}), { c3r1: true });
});

test('firestoreTicks: one update on her own record, a field per tick, deleteField for an untick, the server time', async () => {
  const calls = [];
  const fs = { doc: (db, c, id) => `${c}/${id}`, updateDoc: async (ref, data) => calls.push([ref, data]), deleteField: () => 'DELETE', serverTimestamp: () => 'NOW' };
  await firestoreTicks({ db: {}, fs, memberId: 'sample_u-ananya' })({ c3r1: true, c3row: false, 'x.y': true });
  assert.deepEqual(calls, [['members/sample_u-ananya', { updatedAt: 'NOW', 'readingsDone.c3r1': true, 'readingsDone.c3row': 'DELETE' }]]);
  await assert.rejects(firestoreTicks({ db: {}, fs, memberId: '' })({ c3r1: true }));
});
