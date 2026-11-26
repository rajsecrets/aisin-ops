// The Now strip's sheet (PHONE-PLAN.md section 14): the class from the strip's link, the words, crimson once, Message the
// group never sends by itself, and the marks and Check in go through classnow.js and the queue (the same as Class now).
//   node --test src/astro/admin-v3/now.sheet.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { classOf, groupOf, leftWords, nowSheetBody, slackOf } from './now.sheet.view.js';

const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const NOW = { title: 'Group D, in class', until: '10:00 pm', href: '/admin-v3/sessions?cohort=mock-cohort-2#session-mock-cohort-2-g004-s3', frac: 0.6, end: 10_000_000 };
const D = (over = {}) => ({
  now: 2000,
  session: { startsAt: 1000, endsAt: 9_000_000, groupZone: 'Asia/Kolkata', version: 1 },
  senders: [{ uid: 'u1', name: 'Ananya K.' }, { uid: 'u2', name: '<b>Rohan</b>' }, { uid: 'v1', name: 'Visitor', visitor: true }],
  checkIn: null,
  can: { checkIn: true },
  call: {},
  ...over,
});

test('the class comes from the strip\'s own link, nothing else', () => {
  assert.deepEqual(classOf(NOW.href), { cohortId: 'mock-cohort-2', sessionId: 'mock-cohort-2-g004-s3' });
  assert.deepEqual(classOf('/admin-v3/sessions?mock=1&cohort=c1&as=owner#session-s1'), { cohortId: 'c1', sessionId: 's1' });
  for (const bad of ['/admin-v3/sessions?mock=1', 'https://evil.com/admin-v3/sessions?cohort=c#session-s', '/admin-v3/people?cohort=c#session-s', '', null]) assert.equal(classOf(bad), null, String(bad));
});

test('how long is left, in words', () => {
  assert.equal(leftWords(45 * 60000, 0), '45 minutes left');
  assert.equal(leftWords(78 * 60000, 0), '1 hour 18 minutes left');
  assert.equal(leftWords(60000, 0), '1 minute left');
  assert.equal(leftWords(65 * 60000, 0), '1 hour 5 minutes left');
  assert.equal(leftWords(120 * 60000, 0), '2 hours left');
  assert.equal(leftWords(0, 10), '');
  assert.equal(leftWords(undefined, 0), '');
});

test('the sheet: the header, the faces to tap, Check in as the one crimson button, two quiet buttons; escaped; no dashes', () => {
  const html = nowSheetBody(NOW, D(), 'Asia/Kolkata', { at: NOW.end - 45 * 60000 });
  assert.match(html, /Until 10:00 pm, 45 minutes left/);
  assert.equal((html.match(/data-act="cn-tap"/g) || []).length, 3, 'every face, as Class now draws them');
  assert.equal((html.match(/p-button-primary/g) || []).length, 1, 'crimson once: Check in');
  assert.match(html, /data-act="cn-in"[^>]*>Check in</);
  assert.match(html, /Tap a face when they arrive\.<\/p>/, 'no long press here, so no hint of one');
  assert.match(html, /<button type="button" class="nw-b" data-nw="mail">Message the group<\/button>/);
  assert.match(html, /<a class="nw-b" href="\/admin-v3\/sessions\?cohort=mock-cohort-2#session-mock-cohort-2-g004-s3" data-nw="open">Open the class<\/a>/);
  assert.doesNotMatch(html, /<b>Rohan/);
  assert.doesNotMatch(html, DASHES);
  assert.doesNotMatch(html, /<form/, 'nothing here can send a message');
});

test('the sheet while loading, after a check-in, without the names, and when the class failed to load', () => {
  assert.match(nowSheetBody(NOW, null, 'Asia/Kolkata', {}), /role="status">Loading</);
  const done = nowSheetBody(NOW, D({ checkIn: { by: 'Nisha', at: Date.UTC(2026, 11, 1, 14, 43), note: '' } }), 'Asia/Kolkata', {});
  assert.match(done, /Checked in by Nisha at 8:13 pm\./);
  assert.doesNotMatch(done, /p-button-primary/);
  const blind = nowSheetBody(NOW, D({ senders: null }), 'Asia/Kolkata', {});
  assert.match(blind, /Names need the Attendance power\./);
  assert.doesNotMatch(blind, /data-nw="mail"/, 'no names, no one to write to');
  assert.match(nowSheetBody(NOW, null, 'Asia/Kolkata', { problem: 'Could not open the class.' }), /role="alert">Could not open the class\./);
});

test('Message the group: the Slack channel when the class has one (https on slack.com only), else the members by email', () => {
  assert.equal(slackOf(D()), '');
  assert.equal(slackOf(D({ call: { slackLink: 'https://aisin.slack.com/archives/C0123' } })), 'https://aisin.slack.com/archives/C0123');
  for (const bad of ['http://aisin.slack.com/x', 'https://slack.com.evil.com/x', 'javascript:alert(1)', 'https://evil.com/slack.com/']) assert.equal(slackOf(D({ call: { slackLink: bad } })), '', bad);
  const html = nowSheetBody(NOW, D({ call: { slackLink: 'https://aisin.slack.com/archives/C0123' } }), 'Asia/Kolkata', {});
  assert.match(html, /<a class="nw-b" href="https:\/\/aisin\.slack\.com\/archives\/C0123" target="_blank" rel="noopener noreferrer" data-nw="slack">Message the group<\/a>/);
  assert.deepEqual(groupOf(D()).map((p) => p.uid), ['u1', 'u2'], 'members, not visitors');
});

test('the taps: the same functions and queue as Class now; Message the group only opens the Write to people sheet', () => {
  const src = readFileSync(new URL('./now.sheet.js', import.meta.url), 'utf8');
  assert.match(src, /C\.classQueue\(me, review\.mock\)/, 'the same queue (one per person) as the Classes page');
  assert.match(src, /C\.makeSender\(\{/, 'the same send');
  assert.match(src, /C\.putMark\(queue, c\.cls\.cohortId, c\.cls\.sessionId, uid, C\.tapMark\(/, 'a tap is the same mark');
  const ci = src.slice(src.indexOf('async function checkIn('), src.indexOf('\nfunction settle('));
  assert.ok(ci.indexOf('C.putCheckIn(queue') > -1 && ci.indexOf('C.putCheckIn(queue') < ci.indexOf('flush()'), 'Check in is kept before it is sent');
  assert.doesNotMatch(src, /api\.teamCheckIn/, 'never around the queue');
  assert.match(src, /onReconnect\(\(\) => flush\(\)\)/, 'kept check-ins go when the signal is back');
  const mail = src.slice(src.indexOf('function writeToGroup('), src.indexOf('\n/**\n * Opens the sheet'));
  assert.ok(mail.indexOf('api.emailSelected') > mail.indexOf("addEventListener('submit'"), 'the email goes only from the person\'s Send');
  assert.equal((src.match(/api\.emailSelected/g) || []).length, 1);
  // the shell: the handle and a swipe up open it; the X and a swipe down still hide; the body still opens the class
  const shell = readFileSync(new URL('./shell.phone.js', import.meta.url), 'utf8');
  assert.match(shell, /#ax-now \[data-now-open\]/);
  assert.match(shell, /dy < -18 && dx < -dy/);
  assert.match(shell, /\[data-now-hide\]/);
  const layout = readFileSync(new URL('../layouts/AdminApple.astro', import.meta.url), 'utf8');
  assert.match(layout, /aisinNowSheet = \(o: unknown\) => import\('\.\.\/admin-v3\/now\.sheet\.js'\)/);
});
