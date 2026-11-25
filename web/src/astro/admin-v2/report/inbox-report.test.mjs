// Report a problem in the admin Inbox: its own type and filter, the message as plain text, the page link only for our
// own hosts, and the Mark fixed sheet. Run: node --test web/src/astro/admin-v2/report/inbox-report.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as V from '../inbox.view.js';
import { mockReports } from './inbox-report.client.js';
import * as R from './inbox-report.view.js';

const NOW = new Date('2026-12-01T21:41:00+05:30');
const [member, visitor] = mockReports(NOW, V.subFrom);
const vm = { team: [], me: { uid: 'boss' }, admin: true, now: NOW, tz: 'Asia/Kolkata' };

test('reports are their own type, with a Problem reports filter', () => {
  assert.equal(V.FT.problem.label, 'Problem reports');
  assert.equal(member.type, 'problem');
  assert.equal(visitor.person, 'Visitor');
  const opts = V.filterOpts([member, visitor], '').map(([v, l]) => [v, l]);
  assert.deepEqual(opts, [['', 'All'], ['problem', 'Problem reports']]);
  assert.deepEqual(V.inboxRows([member, visitor], { ...V.S0(), type: 'problem' }).length, 2);
  assert.match(V.renderRow(member, { now: NOW }), /Problem reports<\/span> The Join session button/);
});

test('the message is plain text: markup a person typed is shown, never run', () => {
  const h = V.renderSub(visitor, vm);
  assert.match(h, /Problem report/);
  assert.match(h, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(h, /<img/);
  assert.doesNotMatch(h, /href="javascript:/i, 'a page of javascript: is text');
  assert.match(h, /javascript:alert\(1\)/);
  assert.match(h, /No email given/);
  assert.doesNotMatch(h, /data-act="reply"/, 'nobody to reply to');
  assert.match(V.renderRow(visitor, { now: NOW }), /&lt;img/);
});

test('the page is a link only when https on one of our hosts', () => {
  assert.deepEqual(R.pageLink('https://app.aisafetyindia.org/account/course'), { href: 'https://app.aisafetyindia.org/account/course', text: 'app.aisafetyindia.org/account/course' });
  assert.ok(R.pageLink('https://aisafetyindia.org/events'));
  for (const bad of ['http://aisafetyindia.org/events', 'https://evil.example/x', 'https://aisafetyindia.org.evil.example/', 'https://u:p@aisafetyindia.org/', 'javascript:alert(1)', ''])
    assert.equal(R.pageLink(bad), null, bad);
  const h = V.renderSub(member, vm);
  assert.match(h, /href="https:\/\/app\.aisafetyindia\.org\/account\/course" target="_blank" rel="noopener noreferrer"/);
  assert.match(h, /iPhone, iOS 18, Safari 18, 390 by 844/);
  assert.equal((h.match(/class="cm-btn fill"/g) || []).length, 1, 'Mark fixed is the one filled button');
  assert.match(h, /data-act="fixed">Mark fixed/);
});

test('a fixed report offers Reopen instead', () => {
  const h = V.renderSub({ ...member, status: 'done' }, vm);
  assert.doesNotMatch(h, /data-act="fixed"/);
  assert.match(h, /data-act="set" data-id="in_progress">Reopen/);
});

test('Mark fixed: the email switch on when there is an address, the Undo line, one filled button', () => {
  const h = R.renderFixed(member);
  assert.match(h, /Email Ananya that it is fixed/);
  assert.match(h, /role="switch" data-act="toggle" aria-checked="true"/);
  assert.match(h, /Thanks for telling us, Ananya\./);
  assert.match(h, /Undo stays open for 10 seconds; the email waits until then\./);
  assert.equal((h.match(/class="cm-btn fill"/g) || []).length, 1);
  const v = R.renderFixed(visitor);
  assert.match(v, /aria-checked="false" aria-labelledby="rp-fx-l" disabled/);
  assert.match(v, /No email address to write to/);
  assert.match(R.fixedText(visitor), /^Thanks for telling us\. /);
});
