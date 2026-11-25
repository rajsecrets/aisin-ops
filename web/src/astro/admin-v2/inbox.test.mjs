// Inbox (2.12): one list of every message, Apple Mail style. The model and the markup on the old admin's sample.
// Run: node --test src/astro/admin-v2/inbox.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as A from './applications.view.js';
import * as V from './inbox.view.js';

const D = JSON.parse(readFileSync(new URL('../admin/admin.mock.json', import.meta.url), 'utf8'));
const team = A.MOCK_TEAM(D);
const me = team[0];
const NOW = new Date(`${D.now}:00+05:30`);
const TZ = 'Asia/Kolkata';
const subs = () => V.mockSubs(D, team);
const fills = (h) => (h.match(/class="cm-btn fill"/g) || []).length;
const buttons = (h) => (h.match(/class="cm-btn (fill|gray)"/g) || []).length;
const home = (S = {}, x = {}) => V.renderHome({ subs: x.subs || subs(), tab: 'forms', S, me, now: NOW, tz: TZ, admin: true, apps: [], tpls: [], ...x });
const ids = (h) => [...h.matchAll(/class="cm-row ib-row" data-act="sub" data-id="([^"]+)"/g)].map((m) => m[1]);

test('one list of every form: new first, then newest first, spam left out', () => {
  const all = subs();
  all[5].status = 'spam';
  const list = V.inboxRows(all, V.S0(), me);
  assert.equal(list.length, all.length - 1);
  assert.ok(!list.includes(all[5]));
  assert.ok(new Set(list.map((s) => s.type)).size >= 4, 'every form in one list');
  const firstOld = list.findIndex((s) => s.status !== 'new');
  assert.ok(firstOld > 0 && list.slice(firstOld).every((s) => s.status !== 'new'), 'new ones first');
  for (const part of [list.slice(0, firstOld), list.slice(firstOld)]) for (let i = 1; i < part.length; i++) assert.ok(part[i - 1].at >= part[i].at, 'newest first');
  const old = V.inboxRows(all, { ...V.S0(), sort: 'old' }, me);
  assert.ok(old[0].at <= old.at(-1).at);
});

test('the filter: All, then each form with messages, with its count of new', () => {
  const all = subs();
  const opts = V.filterOpts(all, '');
  assert.deepEqual(opts[0], ['', 'All', 0]);
  assert.deepEqual(opts.slice(1).map((o) => o[0]), ['advising', 'volunteer', 'project', 'org']);
  const adv = opts.find((o) => o[0] === 'advising');
  assert.equal(adv[2], all.filter((s) => s.type === 'advising' && s.status === 'new').length);
  assert.ok(V.filterOpts(all, 'contact').some((o) => o[0] === 'contact'), 'the picked form stays even when empty');
  const h = home({ type: 'volunteer' });
  assert.match(h, /data-seg="type" data-v="volunteer" aria-pressed="true"/);
  assert.match(h, /<span class="ib-n">\d+<span class="cm-vh"> new<\/span><\/span>/);
  assert.ok(V.inboxRows(all, { ...V.S0(), type: 'volunteer' }, me).every((s) => s.type === 'volunteer'));
  assert.ok(V.formRows(all, 'advising', { ...V.S0(), status: 'new' }, me).every((s) => s.type === 'advising' && s.status === 'new'));
});

test('search looks in every form, in names, emails, references and answers', () => {
  const all = subs();
  const r = V.inboxRows(all, { ...V.S0(), type: 'org', q: 'interpretability' }, me);
  assert.ok(r.length > 0 && r.every((s) => JSON.stringify(s.answers).toLowerCase().includes('interpretability')), 'answers are searched, the form filter is set aside');
  assert.deepEqual(V.inboxRows(all, { ...V.S0(), q: 'ADV-4A0X' }, me).map((s) => s.id), ['sub_advising_01']);
  assert.deepEqual(V.inboxRows(all, { ...V.S0(), q: 'ishaan pune' }, me).map((s) => s.id), ['sub_advising_01'], 'every word must match');
  const h = home({ q: 'interpretability', type: 'org' });
  assert.match(h, /results? from every form/);
  assert.doesNotMatch(h, /ib-filter/, 'the filter steps aside while searching');
  assert.match(home({ q: 'zzzz nothing' }), /Nothing matches\.[\s\S]*data-act="clear"/, 'one sentence and one action');
});

test('a row: the person, the time in the viewer zone, the form as a small label and one line of the message', () => {
  const s = subs()[0];
  const h = V.renderRow(s, { now: NOW, tz: TZ });
  assert.match(h, /<span class="cm-tt">Ishaan Bose<\/span>/);
  assert.match(h, /<span class="ib-t">11:19<\/span>/);
  assert.match(h, /<span class="ib-form">Career advising<\/span> I have an offer/);
  assert.match(h, /ib-dot[\s\S]*cm-vh">New: /, 'new has a dot and the word for screen readers');
  assert.match(h, /data-act="swipe"[^>]*tabindex="-1">Done</);
  assert.doesNotMatch(h, /cm-btn/, 'no buttons in a row');
  assert.match(V.renderRow({ ...s, status: 'done' }, { now: NOW, tz: TZ }), />Reopen<[\s\S]*ib-st">Done</);
  assert.doesNotMatch(V.renderRow({ ...s, status: 'spam' }, { now: NOW, tz: TZ }), /data-act="swipe"/);
  assert.match(V.renderRow(s, { now: NOW, tz: TZ, cur: s.id }), /aria-current="true"/);
  assert.equal(V.swipeTo('new'), 'done');
  assert.equal(V.swipeTo('done'), 'in_progress');
  assert.equal(V.swipeTo('spam'), null);
});

test('times: today, Yesterday, the weekday, then the date, in the zone asked for', () => {
  const d = new Date('2026-10-20T11:19:00+05:30');
  assert.equal(V.when(d, NOW, TZ), '11:19');
  assert.equal(V.when(d, NOW, 'America/New_York'), '01:49');
  assert.equal(V.when(new Date(+d - 864e5), NOW, TZ), 'Yesterday');
  assert.equal(V.when(new Date(+d - 3 * 864e5), NOW, TZ), 'Saturday');
  assert.match(V.when(new Date(+d - 30 * 864e5), NOW, TZ), /^20 Sep/);
  assert.match(V.when(new Date(+d - 400 * 864e5), NOW, TZ), /2025$/);
  assert.equal(V.whenFull(d, TZ, NOW), 'Tue 20 Oct, 11:19');
  assert.equal(V.when(new Date(0), NOW, TZ), '');
});

test('the page: one title, no filled button, rare things in the More menu', () => {
  const h = home();
  assert.equal((h.match(/<h1/g) || []).length, 1);
  assert.equal(fills(h), 0);
  assert.match(h, /data-seg="tab" data-v="forms" aria-pressed="true">Messages</);
  for (const l of ['Only new', 'Only in progress', 'Only done', 'Assigned to me', 'Oldest first', 'Export CSV']) assert.ok(h.includes(`>${l}<`), l);
  assert.doesNotMatch(h, />Spam</, 'Spam shows in the menu only when there is some');
  assert.doesNotMatch(h, /Copy form link/, 'no form picked');
  assert.match(home({ type: 'advising' }), />Copy form link</);
  const f = home({ status: 'in_progress', mine: true });
  assert.match(f, /In progress only · assigned to you/);
  assert.match(f, />Show everything</);
  assert.doesNotMatch(home({}, { admin: false }), /Export CSV/);
  assert.match(home({}, { subs: [] }), /No messages yet\./);
  const rows = ids(h);
  assert.equal(rows.length, D.subs.length);
});

test('the message: Reply is the one filled button, Mark done the other, the rest in More', () => {
  const s = subs()[0];
  const vm = { team, me, admin: true, noting: false, tz: TZ, now: NOW };
  const h = V.renderSub(s, vm);
  assert.equal(fills(h), 1);
  assert.equal(buttons(h), 2);
  assert.match(h, /class="cm-btn fill" data-act="reply">Reply</);
  assert.match(h, /data-act="set" data-id="done">Mark done</);
  assert.match(h, /Career advising · Pune · Tue 20 Oct, 11:19 · New/);
  assert.ok(h.indexOf('data-act="assign"') < h.indexOf('What have you done so far'), 'Assign and Notes come before the answers');
  assert.match(h, /data-act="note"/);
  for (const a of ['mine', 'copy', 'copy-link', 'export-one', 'spam', 'delete']) assert.match(h, new RegExp(`class="cm-mi" role="menuitem" data-act="${a}"`), a);
  assert.match(h, /data-act="set" data-id="in_progress">Mark in progress</);
  const reviewer = V.renderSub(s, { ...vm, admin: false });
  assert.doesNotMatch(reviewer, /data-act="(delete|export-one)"/);
  assert.match(V.renderSub({ ...s, status: 'done' }, vm), /data-act="set" data-id="in_progress">Reopen</);
  const spam = V.renderSub({ ...s, status: 'spam' }, vm);
  assert.match(spam, /data-act="set" data-id="new">Not spam</);
  assert.doesNotMatch(spam, /data-act="spam"/);
  assert.match(V.renderSub(s, { ...vm, noting: true }), /id="ib-note"/);
});

test('every value people sent is escaped in the list and the message', () => {
  const all = subs();
  const EVIL = '<img src=x onerror="alert(1)">';
  Object.assign(all[0], { name: EVIL, email: EVIL, ref: EVIL });
  all[0].answers.stuck = EVIL;
  all[0].answers.linkedin = 'javascript:alert(1)';
  const h = home({}, { subs: all }) + V.renderSub(all[0], { team, me, admin: true, tz: TZ, now: NOW });
  assert.doesNotMatch(h, /<img src=x/);
  assert.doesNotMatch(h, /href="javascript:/);
  assert.doesNotMatch(home({ q: EVIL }, { subs: all }), /<img src=x/);
});

test('no em or en dashes in the inbox files', () => {
  for (const f of ['inbox.view.js', 'inbox.client.js', 'inbox.css', 'inbox.astro', 'inbox.test.mjs']) assert.doesNotMatch(readFileSync(new URL(f, import.meta.url), 'utf8'), new RegExp(`[${String.fromCharCode(0x2014, 0x2013)}]`), f);
});
