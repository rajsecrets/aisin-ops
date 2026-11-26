// The new Admin (v3), Inbox: the view (inbox.view.js), the mail adapter (inbox.mail.js) against the adminMail contract,
// and the review state's mailbox (inbox.mock.js). Draws the sample, escapes every value, never puts a mail body in as
// HTML, checks links, keeps the hooks the client wires to, and has no em or en dashes.
//   node --test src/astro/admin-v3/inbox.view.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { esc } from '../../static/esc.js';
import { MOCK_TEAM } from '../admin-v2/applications.view.js';
import { mockSubs } from '../admin-v2/inbox.view.js';
import { mockReports } from '../admin-v2/report/inbox-report.client.js';
import { subFrom } from '../admin-v2/inbox.view.js';
import * as V from './inbox.view.js';
import { FOLDERS, makeMail, mailError, newRequestId, NOT_LIVE, REASONS } from './inbox.mail.js';
import { mockMailCall } from './inbox.mock.js';

V.useEscape(esc);
const D = JSON.parse(readFileSync(new URL('../admin/admin.mock.json', import.meta.url), 'utf8'));
const team = MOCK_TEAM(D);
const me = team[0];
const now = new Date(`${D.now}:00+05:30`);
const tz = 'Asia/Kolkata';
const subs = () => [...mockReports(now, subFrom), ...mockSubs(D, team)];
const mailOf = (o) => makeMail(mockMailCall(now, o));
const src = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');

// ---------- the form mailboxes ----------

/** our own faces are drawn pictures (data: images made here, never from a mail); a test about mail pictures leaves them out */
const noFaces = (h) => h.replace(/<img class="avatar pt-face[^"]*" src="data:image\/[^"]*"[^>]*>/g, '');

test('Form mailboxes: All forms, Contact, Advising, Volunteer, Problem reports, then Done; unread counts new ones only', () => {
  const all = subs();
  const b = V.formBoxes(all);
  assert.deepEqual(b.slice(0, 5).map((x) => x.label), ['All forms', 'Contact', 'Advising', 'Volunteer', 'Problem reports']);
  assert.equal(b.find((x) => x.key === 'f:done').label, 'Done');
  assert.equal(b[0].unread, all.filter((s) => s.status === 'new').length);
  assert.equal(b.find((x) => x.key === 'f:problem').unread, 2);
  assert.ok(!b.some((x) => x.key === 'f:spam'), 'no Spam box without spam');
  all[3].status = 'spam';
  assert.ok(V.formBoxes(all).some((x) => x.key === 'f:spam'));
});

test('Form rows: a box keeps its form, Done keeps done ones, a search looks in every form', () => {
  const all = subs();
  const adv = V.formRows(all, 'advising', '', me);
  assert.ok(adv.length && adv.every((s) => s.type === 'advising' && s.status !== 'done'));
  all[4].status = 'done';
  const done = V.formRows(all, 'done', '', me);
  assert.ok(done.includes(all[4]) && done.every((s) => s.status === 'done'));
  assert.ok(!V.formRows(all, 'all', '', me).includes(all[4]));
  const q = V.formRows(all, 'contact', 'Join session', me);
  assert.ok(q.some((s) => s.type === 'problem'), 'search crosses forms');
});

test('Form message: a letter with the form as subject, the answers, the details, where it came from', () => {
  const s = subs().find((x) => x.type === 'advising');
  const html = V.formPaneHtml(s, { now, tz, team, me });
  assert.match(html, /<h1 id="ib3-h" tabindex="-1">/);
  assert.match(html, /<p class="ib3-sj">Career advising<\/p>/);
  assert.match(html, /<h2 class="ax-gh">Details<\/h2>/);
  assert.match(html, /Sent from the website’s Career advising form/);
  assert.doesNotMatch(html, /\b(Her|His|She|He) /);
});

test('Problem report: escaped text, a javascript: page is never a link', () => {
  const s = subs().find((x) => x.type === 'problem' && !x.email);
  const html = noFaces(V.formPaneHtml(s, { now, tz, team, me }));
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /href="javascript:/i);
  assert.match(html, /javascript:alert\(1\)/, 'shown as plain text');
});

// ---------- the mail adapter, against the contract ----------

test('Adapter: the exact requests of the contract, images never asked for, limits checked before sending', async () => {
  const sent = [];
  const m = makeMail(async (d) => {
    sent.push(d);
    return { ok: true };
  });
  await m.status();
  await m.list({ folder: 'inbox' });
  await m.list({ folder: 'inbox', mode: 'sync', before: 811 });
  await m.read({ folder: 'inbox', v: 1, uids: [3, 2] });
  await m.flags({ folder: 'inbox', v: 1, uids: [3], set: { flagged: true, junk: 1 } });
  await m.move({ folder: 'inbox', v: 1, uids: [3], to: 'archive' });
  await m.attachment({ folder: 'inbox', v: 1, uid: 3, part: '2' });
  await m.send({ mode: 'forward', requestId: 'k3J9x2Lm8QpZ', folder: 'inbox', v: 1, uid: 3, text: 'For you', to: ['a@example.org'] });
  assert.deepEqual(sent, [
    { action: 'status' },
    { action: 'list', folder: 'inbox', mode: 'cache' },
    { action: 'list', folder: 'inbox', mode: 'sync', before: 811 },
    { action: 'read', folder: 'inbox', v: 1, uids: [3, 2], images: false, markRead: true },
    { action: 'flags', folder: 'inbox', v: 1, uids: [3], set: { flagged: true } },
    { action: 'move', folder: 'inbox', v: 1, uids: [3], to: 'archive' },
    { action: 'attachment', folder: 'inbox', v: 1, uid: 3, part: '2' },
    { action: 'send', mode: 'forward', requestId: 'k3J9x2Lm8QpZ', folder: 'inbox', v: 1, uid: 3, text: 'For you', to: ['a@example.org'], includeAttachments: true },
  ]);
  const badReq = (fn) => assert.throws(fn, (e) => e.reason === 'BAD_REQUEST');
  badReq(() => m.read({ folder: 'inbox', v: 1, uids: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] }));
  badReq(() => m.list({ folder: 'INBOX.Private' }));
  badReq(() => m.move({ folder: 'inbox', v: 1, uids: [1], to: 'gone' }));
  badReq(() => m.send({ mode: 'reply', requestId: 'k3J9x2Lm8QpZ', folder: 'inbox', v: 1, uid: 3, text: '  ' }));
  badReq(() => m.send({ mode: 'forward', requestId: 'k3J9x2Lm8QpZ', folder: 'inbox', v: 1, uid: 3, text: 'x' }));
  badReq(() => m.send({ mode: 'reply', requestId: 'k3J9x2Lm8QpZ', folder: 'inbox', v: 1, uid: 3, text: 'x'.repeat(20001) }));
  badReq(() => m.attachment({ folder: 'inbox', v: 1, uid: 3, part: '../x' }));
  assert.deepEqual(FOLDERS, ['inbox', 'sent', 'archive', 'trash']);
});

test('Adapter: one call at a time, and every failure in one shape', async () => {
  let open = 0;
  let most = 0;
  const m = makeMail(async () => {
    most = Math.max(most, ++open);
    await new Promise((r) => setTimeout(r, 5));
    open--;
    return { ok: true };
  });
  await Promise.all([m.status(), m.list({ folder: 'inbox' }), m.list({ folder: 'sent' })]);
  assert.equal(most, 1);
  const e = mailError({ code: 'functions/resource-exhausted', message: 'Too many calls.', details: { reason: 'SLOW_DOWN', retryAfter: 12 } });
  assert.deepEqual(e, { code: 'resource-exhausted', reason: 'SLOW_DOWN', message: 'Too many calls.', retryAfter: 12, field: null });
  assert.equal(mailError({ code: 'functions/permission-denied' }).reason, 'NOT_ALLOWED');
  assert.equal(mailError({ code: 'functions/internal', details: { reason: 'MADE_UP' } }).reason, 'ERROR');
  const fails = makeMail(async () => {
    throw Object.assign(new Error('The mail server did not answer.'), { code: 'functions/unavailable', details: { reason: 'MAIL_DOWN' } });
  });
  await assert.rejects(fails.status(), (x) => x.reason === 'MAIL_DOWN' && x.code === 'unavailable');
  await assert.rejects(makeMail(async () => ({ ok: false })).status(), (x) => x.reason === 'ERROR');
});

test('Errors: a plain sentence for every reason, the wait for SLOW_DOWN', () => {
  for (const r of REASONS) {
    const t = V.errorLine({ reason: r });
    assert.ok(t.length > 10 && /\.$/.test(t), r);
  }
  assert.equal(V.errorLine({ reason: 'SLOW_DOWN', retryAfter: 12 }), 'Too many steps at once. Try again in 12 seconds.');
  assert.equal(V.errorLine({ reason: 'TOO_LARGE', message: 'Open this one in Hostinger webmail.' }), 'Open this one in Hostinger webmail.');
  assert.match(V.errorLine({ reason: 'NOT_SET_UP' }), /Settings/);
});

// ---------- the review state's mailbox ----------

test('Mock mailbox: status, list, a conversation read and marked read, as the contract answers', async () => {
  const m = mailOf();
  const st = await m.status();
  assert.equal(st.connected, true);
  assert.deepEqual(st.folders.map((f) => f.key), FOLDERS);
  const l = await m.list({ folder: 'inbox', mode: 'cache' });
  assert.equal(typeof l.v, 'number');
  const ritu = l.threads.find((t) => t.from.name === 'Ritu Malhotra');
  assert.equal(ritu.count, 3, 'two from Ritu and the team reply in Sent');
  assert.deepEqual(ritu.uids, [823, 815]);
  assert.deepEqual(ritu.sentUids, [410]);
  assert.equal(l.sentV > 0, true);
  assert.ok(ritu.unread);
  const r = await m.read({ folder: 'inbox', v: l.v, uids: ritu.uids });
  assert.equal(r.messages.length, 2);
  assert.ok(!(await m.list({ folder: 'inbox' })).threads.find((t) => t.id === ritu.id).unread, 'read marks it read');
  await assert.rejects(m.read({ folder: 'inbox', v: 1, uids: ritu.uids }), (e) => e.reason === 'STALE');
});

test('Mock mailbox: mark done moves to Archive, delete moves to Trash, Trash is never emptied', async () => {
  const m = mailOf();
  const l = await m.list({ folder: 'inbox' });
  const t = l.threads.find((x) => x.from.name === 'Dev Anand');
  await m.move({ folder: 'inbox', v: l.v, uids: t.uids, to: 'archive' });
  assert.equal((await m.list({ folder: 'archive' })).threads.length, 1);
  const tr = await m.list({ folder: 'trash' });
  await assert.rejects(m.move({ folder: 'trash', v: tr.v, uids: tr.threads[0].uids, to: 'trash' }), (e) => e.reason === 'NO_HARD_DELETE');
  for (const [mode, reason] of [['off', 'NOT_SET_UP'], ['password', 'NEEDS_PASSWORD']]) {
    const s = await mailOf({ mail: mode }).status();
    assert.equal(s.connected, false);
    assert.equal(s.reason, reason);
  }
  await assert.rejects(mailOf({ mail: 'denied' }).status(), (e) => e.reason === 'NOT_ALLOWED');
});

// ---------- mail in the reading pane: never HTML ----------

test('A hostile email: nothing in it becomes markup, its html is never used, unsafe links stay text', async () => {
  const m = mailOf({ hostile: true });
  const l = await m.list({ folder: 'inbox' });
  const t = l.threads.find((x) => x.from.address === 'alerts@example.net');
  const { messages } = await m.read({ folder: 'inbox', v: l.v, uids: t.uids });
  const html = V.threadPaneHtml(t, messages, { now, tz, address: 'team@aisafetyindia.org' });
  const row = V.mailRowInput(t, { now, tz, sel: null, folder: 'inbox' });
  const page = noFaces(V.renderPage({ column: V.columnHtml({ picker: '', rows: [row], label: 'Messages', empty: '' }), pane: html }));
  for (const bad of [/<script/i, /<img/i, /<iframe/i, /srcdoc/i, /href="javascript:/i, /user:pass@/, /never shown here/, /onerror=alert[^)]*\)>/]) {
    if (bad.source === 'user:pass@') assert.doesNotMatch(page, /href="http:\/\/user:pass@/);
    else assert.doesNotMatch(page, bad);
  }
  assert.match(page, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(page, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(page, /<a class="ib3-link" href="https:\/\/example\.net\/safe\?a=1&amp;b=" target="_blank" rel="noopener noreferrer">/);
  assert.match(page, /Shown as plain text, so nothing in the email can load or run/);
});

test('Links: only http and https with no login inside; trailing full stops stay outside the link', () => {
  const ok = ['https://aisafetyindia.org/cohorts', 'http://example.org/a?b=1'];
  const no = ['javascript:alert(1)', 'data:text/html,x', 'https://u:p@example.org', 'vbscript:x', 'https://exa mple.org', '//example.org', 'mailto:a@example.org', 'https://example.org/"onmouseover=x'];
  for (const u of ok) assert.ok(V.safeLink(u), u);
  for (const u of no) assert.equal(V.safeLink(u), null, u);
  const h = V.textHtml('See https://aisafetyindia.org/cohorts. Then <b>reply</b>.');
  assert.match(h, /href="https:\/\/aisafetyindia\.org\/cohorts" target="_blank" rel="noopener noreferrer">https:\/\/aisafetyindia\.org\/cohorts<span class="ib3-vh"> \(opens in a new tab\)<\/span><\/a>\. Then &lt;b&gt;reply&lt;\/b&gt;\./);
});

test('A conversation: cards oldest first, the newest open, ours marked Sent; one message is a letter', async () => {
  const m = mailOf();
  const l = await m.list({ folder: 'inbox' });
  const t = l.threads.find((x) => x.uids.length === 2);
  const { messages } = await m.read({ folder: 'inbox', v: l.v, uids: t.uids });
  const sent = { ...messages[0], uid: 410, from: { name: 'AI Safety India', address: 'team@aisafetyindia.org' }, date: new Date(Date.parse(messages[1].date) + 6e5).toISOString(), text: 'Hello Ritu, yes.' };
  const html = V.threadPaneHtml(t, [...messages, sent], { now, tz, address: 'team@aisafetyindia.org' });
  assert.equal((html.match(/class="ib3-card/g) || []).length, 3);
  assert.equal((html.match(/data-act="unfold"/g) || []).length, 2, 'our reply is the newest here, the two before it fold');
  assert.ok(html.indexOf('I am moving from product') < html.indexOf('Hello Ritu, yes.'), 'oldest first');
  assert.match(html, /<span class="ib3-tag">Sent<\/span>/);
  const one = V.threadPaneHtml(t, [messages[0]], { now, tz });
  assert.match(one, /<article class="ib3-letter"/);
  assert.match(one, /Today at|Yesterday at|at \d/);
});

test('Attachments: a button each, saved on a click, never a link that opens the file', async () => {
  const m = mailOf();
  const l = await m.list({ folder: 'inbox' });
  const t = l.threads.find((x) => x.hasAttachment && x.from.name === 'Shreya Pillai');
  const { messages } = await m.read({ folder: 'inbox', v: l.v, uids: t.uids });
  const html = V.threadPaneHtml(t, messages, { now, tz });
  assert.match(html, /<button type="button" class="ib3-file" data-act="attachment" data-uid="809" data-part="2"/);
  assert.match(html, /Shreya Pillai CV\.pdf/);
  assert.match(html, /236 KB/);
});

// ---------- the toolbar, the list, the composer ----------

test('Toolbar: glass groups with titles, the word Mark done, the right steps per mailbox', () => {
  const t = { id: 'x', flagged: false };
  // the redraw: ONE main action with its word (Reply in the Inbox) and a More button; Mark done and every other
  // step is a line of the More menu
  const acts = (item) => {
    const o = V.toolsFor(item);
    return o && { main: o.main.act, more: o.more.map((m) => m.act) };
  };
  const steps = (html) => [...html.matchAll(/data-act="([A-Za-z]+)"/g)].map((x) => x[1]);
  const inbox = V.toolsHtml({ kind: 'mail', folder: 'inbox', thread: t });
  // one reply control: the box under the message; the toolbar's main word is Mark done (declutter review 25 Nov 2026)
  assert.match(inbox, /class="p-toolbar-btn p-toolbar-text-btn ib3-word" data-act="done" title="Mark done" aria-label="Mark done"><svg[^]*?<span>Mark done<\/span>/);
  assert.doesNotMatch(inbox, /data-act="reply"/, 'no Reply in the toolbar');
  assert.equal((inbox.match(/ib3-word/g) || []).length, 1, 'one main action');
  assert.match(inbox, /<button type="button" class="p-toolbar-btn" id="ib3-moreb" popovertarget="ib3-more" aria-haspopup="menu" title="More" aria-label="More actions">/);
  assert.match(inbox, /<div class="ib3-menu" id="ib3-more" popover role="menu" aria-label="More actions">/);
  assert.deepEqual(steps(inbox), ['done', 'replyAll', 'forward', 'unread', 'flag', 'delete']);
  assert.equal((inbox.match(/role="menuitem"/g) || []).length, 5);
  assert.doesNotMatch(inbox, /data-act="search"/, 'one search circle only: the frame’s; this mailbox is searched from the list');
  assert.equal((inbox.match(/class="p-toolbar-group"/g) || []).length, 2);
  assert.doesNotMatch(inbox, /disabled/);
  // the flag line says what a press does
  assert.match(inbox, /data-act="flag">Flag</);
  assert.match(V.toolsHtml({ kind: 'mail', folder: 'inbox', thread: { ...t, flagged: true } }), /data-act="flag">Remove flag</);
  // while a step runs, the main action and More wait
  const busy = V.toolsHtml({ kind: 'mail', folder: 'inbox', thread: t }, { busy: true });
  assert.match(busy, /data-act="done"[^>]* disabled>/);
  assert.match(busy, /id="ib3-moreb"[^>]* disabled>/);
  // Trash: Put back is the main action, and there is no Delete (mail in Trash is never deleted for good from here)
  assert.deepEqual(acts({ kind: 'mail', folder: 'trash', thread: t }), { main: 'putback', more: ['replyAll', 'forward', 'unread', 'flag'] });
  assert.doesNotMatch(V.toolsHtml({ kind: 'mail', folder: 'trash', thread: t }), /data-act="delete"|data-act="done"/);
  assert.match(V.toolsHtml({ kind: 'mail', folder: 'trash', thread: t }), /ib3-word" data-act="putback"[^>]*>[^]*?<span>Put back<\/span>/);
  // Archive: the same, with Delete
  assert.deepEqual(acts({ kind: 'mail', folder: 'archive', thread: t }), { main: 'putback', more: ['replyAll', 'forward', 'unread', 'flag', 'delete'] });
  // Sent: mail you sent has no one to answer and is never done or unread; Forward is the main action
  assert.deepEqual(acts({ kind: 'mail', folder: 'sent', thread: t }), { main: 'forward', more: ['flag', 'delete'] });
  assert.doesNotMatch(V.toolsHtml({ kind: 'mail', folder: 'sent', thread: t }), /data-act="(reply|replyAll|done|unread)"/);
  // nothing open: an empty toolbar, no step to press
  assert.equal(V.toolsFor({ kind: 'mail', folder: 'inbox', thread: null }), null);
  assert.equal(V.toolsHtml({ kind: 'mail', folder: 'inbox', thread: null }), V.toolsHtml(null));
  // a form message: the state is the main action (Mark done, Reopen, Not spam); Reply is the box under it
  const s = subs().find((x) => x.type === 'advising');
  const f = V.toolsHtml({ kind: 'form', sub: s, admin: false });
  assert.doesNotMatch(f, /data-act="delete"/, 'only admins delete form messages');
  assert.doesNotMatch(f, /data-act="flag"|data-act="forward"/);
  assert.deepEqual(acts({ kind: 'form', sub: { ...s, status: 'new' }, admin: false }), { main: 'done', more: [] });
  assert.deepEqual(acts({ kind: 'form', sub: { ...s, status: 'done' }, admin: true }), { main: 'reopen', more: ['delete'] });
  assert.deepEqual(acts({ kind: 'form', sub: { ...s, status: 'spam' }, admin: false }), { main: 'notspam', more: [] });
  assert.match(V.toolsHtml({ kind: 'form', sub: s, admin: true }), /role="menuitem" data-act="delete">Delete</);
  assert.equal(V.toolsHtml(null), '<div class="ib3-tools" role="toolbar" aria-label="Message actions"></div>');
});

test('The list: the picker with Email and Website forms, rows from split.view.js, counts in plain words', () => {
  const picker = V.pickerHtml({ mail: { folders: V.MAIL_FOLDERS.map(([key, label]) => ({ key, label, unread: key === 'inbox' ? 2 : 0 })) }, forms: V.formBoxes(subs()), cur: 'm:inbox' });
  // the kit menu (25 Nov 2026): quiet group titles, the unread count as a plain number, never the browser list
  const opts = JSON.parse(picker.match(/data-opts="([^"]*)"/)[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&')).o;
  assert.match(picker, /<button type="button" class="pt-pick" id="ib3-box" value="m:inbox"[^>]*aria-label="Mailbox"/);
  assert.match(picker, /<span class="pt-pick-v">Inbox<\/span>/);
  assert.deepEqual(opts[0], { value: 'm:inbox', label: 'Inbox', count: 2, group: 'Email' });
  assert.equal(opts.find((o) => o.value === 'f:all').group, 'Website forms');
  assert.doesNotMatch(picker, /<select|unread\)/);
  assert.doesNotMatch(V.pickerHtml({ mail: null, forms: V.formBoxes(subs()), cur: 'f:all' }), /Email/, 'no mail boxes for people without mail');
  const rows = V.formRows(subs(), 'all', '', me).map((s) => V.formRowInput(s, { now, tz, sel: null }));
  const col = V.columnHtml({ picker, rows, label: 'Messages', empty: 'None', more: true });
  assert.equal((col.match(/class="sx-row[ "]/g) || []).length, rows.length);
  assert.match(col, /data-act="older">Load older mail<\/button><\/nav><\/div>$/);
  // the count line of the toolbar is gone on purpose: the picker says how many are unread, and only when some are
  assert.equal(V.countLine, undefined);
  assert.equal(opts.filter((o) => o.count).length, 1 + V.formBoxes(subs()).filter((b) => b.unread).length);
  assert.deepEqual(opts.find((o) => o.value === 'm:sent'), { value: 'm:sent', label: 'Sent', group: 'Email' });
  // a mail row: the sender alone as the title (no count beside the name), the subject in ink, one line of the message
  const mail = { id: 'x1', from: { name: '<b>Ritu</b>' }, people: ['<b>Ritu</b>', 'Dev'], count: 3, date: now.toISOString(), subject: 'Career advising', snippet: 'Hello', unread: true };
  const mrow = V.mailRowInput(mail, { now, tz, sel: 't:x1', folder: 'inbox' });
  assert.equal(mrow.title, '<b>Ritu</b>');
  assert.deepEqual(mrow.lines, ['Career advising', 'Hello']);
  assert.equal(mrow.selected && mrow.unread, true);
  assert.equal(V.mailRowInput(mail, { now, tz, sel: null, folder: 'sent' }).title, 'Dev');
  assert.equal(V.mailRowInput(mail, { now, tz, sel: null, folder: 'sent' }).unread, false);
  const mcol = V.columnHtml({ picker, rows: [mrow], label: 'Messages', empty: 'None' });
  assert.match(mcol, /<b>&lt;b&gt;Ritu&lt;\/b&gt;<span>/);
  assert.doesNotMatch(mcol, /\(3\)|data-act="older"/);
  assert.equal(V.parseBox('m:inbox').folder, 'inbox');
  assert.equal(V.parseBox('f:advising').box, 'advising');
  assert.equal(V.parseBox('m:INBOX.Private'), null);
  assert.equal(V.parseBox('f:<x>'), null);
});

test('Composer: reply shows who it goes to, forward asks for addresses, every value escaped', () => {
  const r = V.composerHtml({ mode: 'reply', to: ['<b>Ritu</b>'], subject: V.subjectFor('reply', 'Re: Career advising'), from: 'team@aisafetyindia.org', text: '</textarea><script>x</script>' });
  assert.match(r, /<b id="ib3-ct">Reply<\/b>/);
  assert.match(r, /<i class="ib3-chip">&lt;b&gt;Ritu&lt;\/b&gt;<\/i>/);
  assert.match(r, /Re: Career advising</);
  assert.doesNotMatch(r, /Re: Re:/);
  assert.match(r, /&lt;\/textarea&gt;&lt;script&gt;/);
  assert.match(r, /class="ib3-pill go">Send<\/button>/);
  const f = V.composerHtml({ mode: 'forward', subject: V.subjectFor('forward', 'Volunteering'), toRaw: '"><x', files: 1 });
  assert.match(f, /id="ib3-to"[^>]*value="&quot;&gt;&lt;x"/);
  assert.match(f, /Include the 1 attachment/);
  assert.match(f, /Fwd: Volunteering/);
  assert.deepEqual(V.parseAddresses('a@example.org, B@Example.org; nope'), { list: ['a@example.org', 'b@example.org'], bad: ['nope'] });
  const fm = V.composerHtml({ mode: 'form', to: ['Ritu, ritu@example.com'], subject: 'Hi', text: 'x', tpls: V.repliesFor('advising'), tplId: 'adv-book' });
  assert.match(fm, /<button type="button" class="pt-pick" id="ib3-tpl" value="adv-book" aria-haspopup="listbox" aria-expanded="false" aria-labelledby="ib3-tpl-l ib3-tpl"/);
  assert.doesNotMatch(fm, /id="ib3-cc"/);
});

test('Times as Mail shows them; initials and sizes', () => {
  const at = (h) => new Date(+now - h * 36e5);
  assert.match(V.whenList(at(1), now, tz), /^\d{1,2}:\d{2} (am|pm)$/);
  assert.equal(V.whenList(at(30), now, tz), 'Yesterday');
  assert.match(V.whenFull(at(1), now, tz), /^Today at \d{1,2}:\d{2} (am|pm)$/);
  assert.doesNotMatch(V.whenFull(at(100), now, tz), /,/);
  assert.equal(V.initials('Ritu Malhotra'), 'RM');
  assert.equal(V.initials('<img'), '?');
  assert.equal(V.sizeWord(182044), '178 KB');
  assert.equal(V.sizeWord(2.5 * 1048576), '2.5 MB');
});

// ---------- the files: hooks, safety, words, type ----------

const MINE = ['inbox.view.js', 'inbox.client.js', 'inbox.mail.js', 'inbox.mock.js', 'inbox.css', 'inbox.astro', 'inbox.view.test.mjs', '../pages/admin-v3/inbox.astro'];

test('No em or en dashes in any Inbox file', () => {
  for (const f of MINE) assert.doesNotMatch(src(f), new RegExp('[\u2013\u2014]'), f);
});

test('Safety in the code: no mail HTML in the page, no frames, no remote pictures, links checked', () => {
  const client = src('inbox.client.js');
  const view = src('inbox.view.js');
  for (const s of [client, view]) {
    assert.doesNotMatch(s, /srcdoc|<iframe|allow-scripts|allow-same-origin|images:\s*true/);
  }
  // the server's html is read in one place only: to say the mail is shown as plain text
  assert.equal([...view.matchAll(/\.html\b/g)].length, 1);
  assert.match(view, /if \(m\.html\) return '<p class="ib3-small">Shown as plain text/);
  assert.doesNotMatch(client, /\.html\b/);
  assert.match(src('inbox.mail.js'), /images: false/);
  assert.doesNotMatch(view, /target="_blank"(?![^`]*noopener noreferrer)/);
  assert.match(client, /shell\?\.me\?\.role === 'admin'/, 'only owners and admins ask for mail');
});

test('The client keeps its hooks: the v2 data, the shared callable helper, the frame, the view and the split', () => {
  const client = src('inbox.client.js');
  assert.match(client, /import \{ liveApi, mockApi \} from '\.\.\/admin-v2\/inbox\.client\.js'/);
  assert.match(src('../admin-v2/inbox.client.js'), /^export async function mockApi\(R\)/m);
  assert.match(src('../admin-v2/inbox.client.js'), /^export async function liveApi\(\)/m);
  assert.match(src('inbox.mail.js'), /liveCall\('adminMail', data\)/);
  assert.match(client, /getElementById\('ax-sub'\)/);
  for (const a of ['done', 'reopen', 'notspam', 'delete', 'putback', 'flag', 'reply', 'forward', 'new', 'cancel', 'retry', 'older', 'attachment', 'unfold']) assert.match(client, new RegExp(`'${a}'`), a);
  for (const id of ['ib3-box', 'ib3-q', 'ib3-compose', 'ib3-text', 'ib3-to', 'ib3-cc', 'ib3-subj', 'ib3-tpl', 'ib3-files']) assert.match(client, new RegExp(id), id);
  assert.match(src('inbox.astro'), /import '\.\/split\.css';\nimport '\.\/inbox\.css';/);
  assert.match(src('../pages/admin-v3/inbox.astro'), /<AdminApple title="Email · AI Safety India Admin" page="admin-v3\/inbox\.html" active="inbox" heading="Email" base="\.\.\/">/);
});

test('Satoshi only: every font in inbox.css is the frame’s var(--f)', () => {
  const css = src('inbox.css');
  for (const m of css.matchAll(/font(?:-family)?:\s*([^;]+);/g)) assert.match(m[1], /var\(--f\)|^inherit$/, m[0]);
  assert.doesNotMatch(css, /prefers-color-scheme/);
});

// ---------- the contract of the last backend commits: requestId, a new email, the team's replies, the new reasons ----------

test('Adapter: every Send carries a requestId; a new email has no folder, v or uid; forward needs a note', async () => {
  const seen = [];
  const m = makeMail(async (d) => (seen.push(d), { ok: true, messageId: '<x>', savedToSent: true }));
  const id = newRequestId();
  assert.match(id, /^[A-Za-z0-9]{20}$/);
  assert.notEqual(newRequestId(), id);
  assert.throws(() => m.send({ mode: 'reply', folder: 'inbox', v: 1, uid: 2, text: 'Hi' }), (e) => e.field === 'requestId');
  assert.throws(() => m.send({ mode: 'reply', requestId: 'short', folder: 'inbox', v: 1, uid: 2, text: 'Hi' }), (e) => e.field === 'requestId');
  assert.throws(() => m.send({ mode: 'forward', requestId: id, folder: 'inbox', v: 1, uid: 2, text: ' ', to: ['a@example.org'] }), (e) => e.field === 'text');
  assert.throws(() => m.send({ mode: 'new', requestId: id, to: ['a@example.org'], subject: ' ', text: 'Hi' }), (e) => e.field === 'subject');
  assert.throws(() => m.send({ mode: 'new', requestId: id, to: [], subject: 'Hello', text: 'Hi' }), (e) => e.field === 'to');
  assert.throws(() => m.send({ mode: 'new', requestId: id, to: ['a@example.org'], subject: 'x'.repeat(201), text: 'Hi' }), (e) => e.field === 'subject');
  assert.throws(() => m.send({ mode: 'reply', requestId: id, folder: 'inbox', v: 0, uid: 2, text: 'Hi' }), (e) => e.field === 'v');
  await m.send({ mode: 'new', requestId: id, to: ['a@example.org'], cc: ['b@example.org'], subject: 'Bengaluru\nmeetups', text: 'Hello' });
  assert.deepEqual(seen.at(-1), { action: 'send', mode: 'new', requestId: id, subject: 'Bengaluru meetups', text: 'Hello', to: ['a@example.org'], cc: ['b@example.org'] });
  await m.send({ mode: 'reply', requestId: id, folder: 'inbox', v: 7, uid: 2, text: 'Hi' });
  assert.deepEqual(seen.at(-1), { action: 'send', mode: 'reply', requestId: id, folder: 'inbox', v: 7, uid: 2, text: 'Hi' });
});

test('Adapter: the new reasons (ALREADY_SENT, MAYBE_SENT, NO_MOVE) and a missing function as NOT_LIVE', async () => {
  for (const r of ['ALREADY_SENT', 'MAYBE_SENT', 'NO_MOVE']) assert.ok(REASONS.includes(r), r);
  assert.equal(mailError({ code: 'functions/already-exists' }).reason, 'ALREADY_SENT');
  assert.equal(mailError({ code: 'functions/unavailable', details: { reason: 'MAYBE_SENT' } }).reason, 'MAYBE_SENT');
  assert.match(V.errorLine({ reason: 'MAYBE_SENT' }), /Look in Sent/);
  await assert.rejects(mailOf({ mail: 'missing' }).status(), (e) => e.reason === NOT_LIVE);
  // a not-found from any other action stays GONE
  const m = makeMail(async () => { throw Object.assign(new Error('x'), { code: 'functions/not-found' }); });
  await assert.rejects(m.list({ folder: 'inbox' }), (e) => e.reason === 'GONE');
});

test('Mock mailbox: the same requestId never sends twice; a new email lands in Sent', async () => {
  const m = mailOf();
  const id = newRequestId();
  await m.send({ mode: 'new', requestId: id, to: ['shreya.p@example.com'], subject: 'Bengaluru meetups this winter', text: 'Hello Shreya' });
  await assert.rejects(m.send({ mode: 'new', requestId: id, to: ['shreya.p@example.com'], subject: 'Again', text: 'Again' }), (e) => e.reason === 'ALREADY_SENT');
  const sent = await m.list({ folder: 'sent' });
  assert.ok(sent.threads.some((t) => t.subject === 'Bengaluru meetups this winter'));
});

test('The team reply from Sent shows in place: tinted card marked Sent, in date order, its own keys', async () => {
  const m = mailOf();
  const l = await m.list({ folder: 'inbox', mode: 'sync' });
  const t = l.threads.find((x) => x.from.name === 'Ritu Malhotra');
  const ins = (await m.read({ folder: 'inbox', v: l.v, uids: t.uids })).messages;
  const outs = (await m.read({ folder: 'sent', v: l.sentV, uids: t.sentUids, markRead: false })).messages.map((x) => ({ ...x, sent: true }));
  const html = V.threadPaneHtml(t, [...ins, ...outs], { now, tz, address: '' });
  assert.equal((html.match(/class="ib3-card mine"/g) || []).length, 1, 'marked as ours by m.sent, even without the address');
  assert.match(html, /<span class="ib3-tag">Sent<\/span>/);
  const folded = V.threadPaneHtml(t, [...ins, ...outs], { now, tz, open: '815' });
  assert.match(folded, /data-act="unfold" data-uid="s410"/, 'a folded Sent card has its own key');
  const a = html.indexOf('I am moving from product');
  const b = html.indexOf('governance cohort is open');
  assert.ok(a > 0 && b > a, 'the team reply sits after the first message');
  assert.match(html, /<p class="ib3-n">3 messages<\/p>/);
  const withNote = V.threadPaneHtml(t, ins, { now, tz, note: 'The team\u2019s replies in this conversation could not be loaded. They are in Sent.' });
  assert.match(withNote, /could not be loaded\. They are in Sent\./);
  const att = V.threadPaneHtml(t, [...ins, { ...outs[0], attachments: [{ part: '2', name: 'a.pdf', size: 10, inline: false }] }], { now, tz });
  assert.match(att, /data-act="attachment" data-folder="sent" data-uid="410"/);
});

test('Not connected: a calm state with how to connect it, the form messages still listed', async () => {
  for (const r of V.OFF_REASONS) {
    const pane = V.offHtml(r);
    const small = V.offHtml(r, { small: true });
    assert.match(pane, /<h1 id="ib3-h" tabindex="-1">/);
    assert.match(pane, /Website forms/);
    assert.match(small, /^<div class="ib3-off sm" role="note">/);
    assert.match(pane + small, /Settings/);
    assert.doesNotMatch(pane + small, /error|failed|[\u2013\u2014]/i);
  }
  assert.match(V.offHtml('NOT_SET_UP'), /Hostinger mailbox address and its password in Settings, under Email/);
  assert.match(V.offHtml('NOT_SET_UP'), /<a class="ib3-tlink" href="\/admin-v3\/settings">Open Settings<\/a>/);
  assert.doesNotMatch(V.offHtml(NOT_LIVE), /Open Settings/, 'nothing for the owner to do there yet');
  assert.match(V.offHtml(NOT_LIVE), /not switched on for this app yet/);
  for (const [mode, reason] of [['off', 'NOT_SET_UP'], ['password', 'NEEDS_PASSWORD'], ['hostinger', 'NOT_HOSTINGER']]) {
    const st = await mailOf({ mail: mode }).status();
    assert.equal(st.connected, false);
    assert.ok(V.OFF_REASONS.includes(st.reason), reason);
  }
  // the client opens on the forms and puts the small note above them
  const client = src('inbox.client.js');
  assert.match(client, /const firstBox = \(\) => \(mailOn\(\) \? 'm:inbox' : api \? 'f:all'/);
  assert.match(client, /else if \(offReason\(\)\) note = V\.offHtml\(offReason\(\), \{ small: true \}\);/);
  assert.match(client, /if \(offReason\(\)\) return V\.offHtml\(offReason\(\)\);/);
});

test('New email: the sheet with To, Cc, Subject typed, every value escaped, plain text only', () => {
  const c = { mode: 'new', toRaw: '"><script>x</script>', ccRaw: '', subject: '<b>Hi</b> & "you"', text: '</textarea><img src=x onerror=alert(1)>', from: 'team@aisafetyindia.org' };
  const html = V.composerHtml(c);
  assert.match(html, /<b id="ib3-ct">New email<\/b>/);
  assert.match(html, /<input id="ib3-to" [^>]*value="&quot;&gt;&lt;script&gt;x&lt;\/script&gt;"/);
  assert.match(html, /<input id="ib3-cc" /);
  assert.match(html, /<input id="ib3-subj" type="text" maxlength="200" autocomplete="off" value="&lt;b&gt;Hi&lt;\/b&gt; &amp; &quot;you&quot;">/);
  assert.match(html, /&lt;\/textarea&gt;&lt;img src=x onerror=alert\(1\)&gt;<\/p><\/div>/, 'the writing box holds the words, escaped');
  assert.doesNotMatch(html, /<script|<img|<\/textarea><img/);
  assert.match(html, /as plain text, and a copy is saved to Sent/);
  assert.doesNotMatch(html, /quoted below/);
  assert.match(V.newButtonHtml(), /<button type="button" class="ib3-new pt-fab" data-act="new" title="New email" aria-label="New email">/);
  const col = V.columnHtml({ picker: '<p>P</p>', newBtn: V.newButtonHtml(), search: V.searchHtml('a"b'), rows: [], label: 'Messages', empty: '' });
  assert.match(col, /<div class="ib3-head"><div class="ib3-pick"><p>P<\/p><button type="button" class="ib3-new[ "]/);
  assert.match(col, /value="a&quot;b"/);
  const fwd = V.composerHtml({ mode: 'forward', toRaw: '', ccRaw: '', subject: 'Fwd: x', text: '' });
  assert.match(fwd, /data-ph="Add a note to go with it"/);
});

test('Escaping: names, subjects, counts and dates from the server never become markup in rows or cards', () => {
  const evil = '<svg onload=alert(1)>';
  const t = { id: 'e"1', subject: evil, from: { name: evil, address: 'a@b.c' }, people: [evil], date: evil, snippet: evil, unread: true, count: 2, uids: [1] };
  const row = V.mailRowInput(t, { now, tz, sel: null, folder: 'inbox' });
  const col = V.columnHtml({ picker: '', rows: [row], label: 'Messages', empty: '' });
  const pane = V.threadPaneHtml({ ...t, count: '<b>9</b>' }, [{ uid: '1"><i>', from: { name: evil, address: evil }, to: [{ name: evil }], date: evil, subject: evil, text: evil, attachments: [{ part: '2"x', name: evil, size: 1 }] }, { uid: 2, sent: true, from: { name: evil }, to: [], date: evil, text: evil }], { now, tz });
  for (const h of [col, pane]) {
    assert.doesNotMatch(h, /<svg onload|<b>9<\/b>|<i>/);
    assert.match(h, /&lt;svg onload=alert\(1\)&gt;/);
  }
});

// ---------- fixes of 20 Nov 2026 (security report 3) ----------
test('Mail errors: the server sentence shows only when it is a plain sentence', () => {
  assert.equal(V.errorLine({ reason: 'ERROR', message: 'internal' }), 'Something went wrong. Try again in a minute.');
  assert.equal(V.errorLine({ reason: 'GONE', message: 'functions/not-found' }), 'That message is not in this mailbox any more. The list has been loaded again.');
  assert.equal(V.errorLine({ reason: 'ERROR', message: 'TypeError: x is undefined' }), 'Something went wrong. Try again in a minute.');
  assert.equal(V.errorLine({ reason: 'ERROR', message: 'The mail server said no.' }), 'The mail server said no.');
});

test('Undo of a form message status saves first, and puts the new status back with a plain sentence when it fails', () => {
  const src = readFileSync(new URL('./inbox.client.js', import.meta.url), 'utf8');
  const undo = src.slice(src.indexOf('// the save comes first'), src.indexOf('Could not undo.') + 120);
  assert.match(undo, /try \{\s*await api\.set\(s, \{ status: was \}, \{ status \}\);\s*s\.status = was;/, 'the row goes back only after the save');
  assert.match(undo, /catch \{\s*s\.status = status;\s*draw\(\);\s*toast\(`Could not undo\. \$\{s\.name\} is still marked \$\{V\.SST\[status\]\}\.`\);/);
  assert.doesNotMatch(src, /\.catch\(\(\) => \{\}\);\s*\}\);\s*\} catch \(e\) \{\s*s\.status = was/, 'no silent catch on the undo');
  assert.doesNotMatch(src, /Not saved \(/, 'no raw code in the sentence');
});

test('List rows show a face for the person (M4 v2), never initials', async () => {
  const SX = await import('./split.view.js');
  SX.useEscape(esc);
  const row = V.mailRowInput({ id: 'x1', from: { name: 'Ritu Malhotra', address: 'ritu@example.com' }, subject: 'Hello', snippet: 'Hi', date: '2026-11-24T10:00:00Z' }, { now: Date.parse('2026-11-24T12:00:00Z'), tz: 'Asia/Kolkata', sel: '', folder: 'inbox' });
  const html = SX.rowHtml(row);
  assert.match(html, /class="sx-row sx-hasface"/);
  assert.match(html, /<span class="sx-face" aria-hidden="true"><(img|svg)/);
  assert.doesNotMatch(html, />RM</);
});

// night task 13 (SYSTEM-MAP gap 4): a Career advice request becomes an Advising request, and the message links to it
test('Career advice: the form or a Contact career pill makes an Advising request; the message then links to it', async () => {
  const A = await import('./advising.request.js');
  const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; };
  const s = subs().find((x) => x.type === 'advising');
  assert.ok(A.isCareerAdvice(s));
  assert.ok(A.isCareerAdvice({ type: 'contact', answers: { topic: 'Get career advice' } }));
  assert.ok(!A.isCareerAdvice({ type: 'contact', answers: { topic: 'Just stay in touch' } }));
  assert.equal(A.requestFromSubmission({ id: 'c9', person: 'Ritu', type: 'contact', answers: { topic: 'Get career advice', message: 'Where do I start?', role: 'Student' } }).question, 'Where do I start?');
  const st = mem();
  assert.equal(A.isQueued(s.id, st), false);
  assert.ok(A.queueRequest(s, st));
  assert.equal(A.isQueued(s.id, st), true);
  assert.equal(A.advisingHref('?mock=1&as=owner&next=//evil'), '/admin-v3/advising?mock=1&as=owner');
  assert.equal(A.advisingHref('?as=owner'), '/admin-v3/advising');
  const html = V.formPaneHtml(s, { now, tz, team, me, advising: A.advisingHref('?mock=1&as=owner') });
  assert.match(html, /<a class="ib3-link" href="\/admin-v3\/advising\?mock=1&amp;as=owner">Open in Advising<\/a>/);
  assert.doesNotMatch(V.formPaneHtml(s, { now, tz, team, me, advising: 'javascript:alert(1)' }), /Open in Advising/);
  assert.doesNotMatch(V.formPaneHtml(s, { now, tz, team, me }), /Open in Advising/);
});

test('The phone: older messages fold (ours too), one reply field signed by the voice, Back to the list', async () => {
  const m = mailOf();
  const l = await m.list({ folder: 'inbox' });
  const t = l.threads.find((x) => x.uids.length === 2);
  const { messages } = await m.read({ folder: 'inbox', v: l.v, uids: t.uids });
  const ours = { ...messages[0], uid: 409, from: { name: 'AI Safety India', address: 'team@aisafetyindia.org' }, date: new Date(Date.parse(messages[0].date) + 6e5).toISOString(), text: 'Yes.' };
  const list = [messages[0], ours, messages[1]];
  assert.equal((V.threadPaneHtml(t, list, { now, tz, address: 'team@aisafetyindia.org' }).match(/data-act="unfold"/g) || []).length, 1, 'on a computer our reply stays open');
  assert.equal((V.threadPaneHtml(t, list, { now, tz, address: 'team@aisafetyindia.org', fold: true }).match(/data-act="unfold"/g) || []).length, 2, 'on a phone only the newest is open');
  const d = V.dockHtml({ voice: 'Maithili' });
  assert.match(d, /placeholder="Reply as Maithili"/);
  assert.match(d, /class="ib3-dsnd" aria-label="Send" disabled/, 'Send sleeps until there are words');
  assert.doesNotMatch(V.dockHtml({ voice: 'Maithili', text: 'Yes' }), /aria-label="Send" disabled/);
  assert.match(V.dockHtml({ voice: '<b>', text: '"x' }), /Reply as &lt;b&gt;.*value="&quot;x"/);
  assert.match(V.phoneBackHtml('Inbox'), /data-act="phoneback".*<span>Inbox<\/span>/);
});
