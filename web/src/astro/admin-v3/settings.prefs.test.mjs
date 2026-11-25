import assert from 'node:assert/strict';
import { test } from 'node:test';
import { esc } from '../../static/esc.js';
import * as P from './settings.prefs.js';

const mem = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
};

test('defaults when nothing is stored, and bad stored values fall back', () => {
  const s = mem();
  assert.deepEqual(P.seatsFor(P.loadPref('seats', s), 'c2'), { Technical: 20, Governance: 15 });
  assert.equal(P.loadPref('replies', s).length, 3);
  assert.equal(P.loadPref('docsTheme', s), 'cream');
  s.setItem(P.PREF_KEYS.seats, '{"c2":{"Technical":-4,"Governance":"x"}}');
  assert.deepEqual(P.seatsFor(P.loadPref('seats', s), 'c2'), { Technical: 20, Governance: 15 });
  s.setItem(P.PREF_KEYS.replies, 'not json');
  assert.equal(P.loadPref('replies', s).length, 3);
  s.setItem(P.PREF_KEYS.docsTheme, 'neon');
  assert.equal(P.loadPref('docsTheme', s), 'cream');
});

test('seats save per cohort', () => {
  const s = mem();
  P.savePref('seats', { c2: { Technical: 24, Governance: 16 } }, s);
  assert.deepEqual(P.seatsFor(P.loadPref('seats', s), 'c2'), { Technical: 24, Governance: 16 });
  assert.deepEqual(P.seatsFor(P.loadPref('seats', s), 'c3'), { Technical: 20, Governance: 15 });
});

test('reply and sending checks in plain words', () => {
  const list = P.cleanReplies(undefined);
  assert.match(P.replyProblem({ id: '', title: '', text: 'x' }, list), /title/);
  assert.match(P.replyProblem({ id: '', title: 'When it closes', text: 'x' }, list), /already saved/);
  assert.equal(P.replyProblem({ id: 'deadline', title: 'When it closes', text: 'y' }, list), '');
  assert.match(P.sendingProblem({ fromName: 'A', replyTo: 'nope', dailyLimit: 5 }), /reply-to/);
  assert.match(P.sendingProblem({ fromName: 'A', replyTo: '', dailyLimit: 0 }), /daily limit/);
  assert.equal(P.sendingProblem({ fromName: 'A', replyTo: 'a@b.org', dailyLimit: 200 }), '');
  assert.equal(P.cleanSending({ replyTo: 'bad', quietFrom: 99 }).replyTo, '');
});

test('every value is escaped and there are no dashes or initials', () => {
  const bad = '<img src=x onerror=alert(1)>';
  const st = { cohortName: bad, seats: { Technical: 20, Governance: 15 }, replies: [{ id: 'a', title: bad, text: bad }], sending: { ...P.SENDING_DEFAULT, fromName: bad }, docsTheme: 'cream' };
  const html = P.groupHtml(esc, st) + ['seats', 'replies', 'sending'].map((w) => P.sheetHtml(esc, w, st)).join('') + P.sheetHtml(esc, 'reply', st, { reply: st.replies[0], problem: bad });
  assert.doesNotMatch(html, /<img src=x/);
  assert.doesNotMatch(html, /[–—]/);
  assert.match(html, /Technical 20, Governance 15/);
  assert.match(html, /role="radio" data-pf-theme="cream" aria-checked="true"/);
});

// night task 12 (25 Nov 2026): the booking link sits under the voice's name; the old personal link is its value until changed
test('the booking link is a setting under the voice, kept safe, and the advising reply reads it', async () => {
  const VO = await import('./settings.voice.js');
  const { REPLIES } = await import('../admin-v2/inbox.view.js');
  const s = mem();
  assert.equal(VO.loadVoice(s).booking, 'https://aditya-raj.com/meet');
  assert.equal(VO.BOOKING_DEFAULT, 'https://aditya-raj.com/meet');
  for (const bad of ['javascript:alert(1)', 'http://cal.com/x', 'https://cal.com/a b', 'https://x.com/"><img>', 'https://user:pw@cal.com/x', 'https://localhost/x', `https://cal.com/${'a'.repeat(600)}`]) {
    assert.equal(VO.cleanBooking(bad), '', bad);
    assert.equal(VO.cleanVoice({ booking: bad }).booking, VO.BOOKING_DEFAULT, bad);
  }
  assert.equal(VO.voiceProblem({ mode: 'org', org: 'AI Safety India', booking: 'http://cal.com/x' }), 'The booking link must be a full https:// address.');
  assert.equal(VO.voiceProblem({ mode: 'org', org: 'AI Safety India', booking: 'https://cal.com/maithili' }), '');
  VO.saveVoice({ mode: 'persona', name: 'Maithili', org: 'AI Safety India', booking: 'https://cal.com/maithili' }, s);
  assert.equal(VO.loadVoice(s).booking, 'https://cal.com/maithili');
  VO.saveVoice({ mode: 'persona', name: 'Maithili', org: 'AI Safety India' }, s);   // the setup assistant does not know the link
  assert.equal(VO.loadVoice(s).booking, 'https://cal.com/maithili', 'a save without the link keeps it');
  const book = REPLIES.find((r) => r.id === 'adv-book');
  assert.match(book.body('Ritu', 'Maithili'), /Book a 30-minute call here: https:\/\/aditya-raj\.com\/meet\n/);
  assert.match(book.body('Ritu', 'Maithili', 'https://cal.com/maithili'), /call here: https:\/\/cal\.com\/maithili\n/);
  assert.match(book.body('Ritu', 'Maithili', 'javascript:alert(1)'), /call here: https:\/\/aditya-raj\.com\/meet\n/);
  const sheet = P.sheetHtml(esc, 'voice', { voice: VO.cleanVoice({ booking: 'https://cal.com/maithili' }) });
  assert.match(sheet, /<input id="pf-v-book" value="https:\/\/cal\.com\/maithili" autocomplete="off" type="url"/);
  assert.match(sheet, /under Maithili's name/);
});
