// node --test --test-concurrency=1 web/src/astro/docs/docs.panel.test.mjs
// Docs step 10 (docs/build/ADMIN-V3-DOCS-STEP10-PLAN.md): the side panels (comments, new comment, history) and the Share dialog in the
// Admin look. Hostile values reach the page as text only, every state has what the plan says, every class the clients query is drawn
// by the views, the Share dialog opens with showModal and gives the focus back, the look rules hold, no dash anywhere.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { all, FEl, installDom } from './docs.list.fakedom.mjs';

installDom('?mock=1&as=admin');
globalThis.location = { search: '?mock=1&as=admin', pathname: '/docs/doc', hostname: 'localhost', origin: 'http://localhost:8784' };
Object.defineProperty(document, 'activeElement', { get: () => FEl.active || null, configurable: true });
const V = await import('./docs.view.panel.js');
const S = await import('./docs.sheet.client.js');

const dir = new URL('./', import.meta.url);
const read = (f) => readFileSync(new URL(f, dir), 'utf8');
const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
const cls = (e) => e.className.split(/\s+/).filter(Boolean);
const has = (e, c) => cls(e).includes(c);
const byClass = (root, c) => all(root).filter((e) => has(e, c));
const wrap = (nodes) => {
  const root = new FEl('div');
  root.append(...nodes.flat(Infinity).filter(Boolean));
  return root;
};
const HOSTILE = ['<img src=x onerror=alert(1)>', '<script>alert(2)</script>', '"><svg onload=alert(3)>', "');alert(4);//", '{{7*7}}', '&lt;b&gt;'];
const TAGS = new Set(['div', 'p', 'span', 'section', 'button', 'form', 'input', 'textarea', 'h2', 'ul', 'li', 'select', 'option', 'dialog', 'b', 'a', 'img']);
const clean = (root, name) => {
  for (const e of all(root)) {
    assert.ok(TAGS.has(e.tagName), `${name}: unexpected <${e.tagName}> made from a value`);
    for (const k of e.attrs.keys()) assert.doesNotMatch(k, /^on|^style$/i, `${name}: attribute ${k}`);
  }
};
const NOW = Date.UTC(2026, 10, 20, 12, 0);
const me = { uid: 'me', admin: true };
const people = { me: { name: 'Kavya', role: 'facilitator', initials: 'K' }, u1: { name: HOSTILE[0], role: 'member', initials: 'U' }, f2: { name: HOSTILE[1], role: 'facilitator' } };
const thread = (id, over = {}) => ({ id, part: 'main', quote: HOSTILE[2], body: HOSTILE[3], authorUid: 'u1', createdAt: NOW - 3600e3, resolved: false, replies: [{ authorUid: 'me', body: HOSTILE[4], createdAt: NOW - 600e3 }], ...over });
const comments = (o = {}) => wrap(V.commentsPanel({ list: [thread('c1'), thread('c2', { resolved: true })], people, me, activeId: 'c1', showResolved: false, canComment: true, zone: 'UTC', now: NOW, ...o }));

// ---------- comments ----------

test('comments: the heading and Close, one white group for each open thread, the resolved ones folded', () => {
  const r = comments();
  clean(r, 'comments');
  assert.equal(byClass(r, 'dp-title')[0].textContent, 'Comments');
  assert.equal(r.querySelector('#dx-comments-close').textContent, 'Close');
  assert.equal(byClass(r, 'dp-thread').length, 1);
  assert.equal(r.querySelector('#dx-show-resolved').textContent, '1 resolved earlier');
  assert.equal(r.querySelector('#dx-show-resolved').getAttribute('aria-expanded'), 'false');
  const t = byClass(r, 'dp-thread')[0];
  assert.ok(has(t, 'is-active'));
  assert.equal(t.getAttribute('data-thread'), 'c1');
  assert.equal(byClass(t, 'dp-cm').length, 2, 'the comment and its reply');
});

test('comments: the quote is one quiet line, each comment has a name and one quiet time, hostile text stays text', () => {
  const t = byClass(comments(), 'dp-thread')[0];
  assert.equal(byClass(t, 'dp-quote')[0].textContent, HOSTILE[2]);
  const first = byClass(t, 'dp-cm')[0];
  assert.equal(first.querySelector('b').textContent, HOSTILE[0], 'the name is text');
  assert.equal(byClass(first, 'dp-time')[0].textContent, '1 hour ago');
  assert.equal(byClass(first, 'dp-cm-t')[0].textContent, HOSTILE[3]);
  assert.equal(byClass(t, 'dp-cm')[1].querySelector('b').textContent, 'You');
});

test('comments: Reply is a field with a small Reply button, Resolve is a plain text button, nothing is filled or crimson', () => {
  const r = comments();
  const reply = r.querySelector('form');
  assert.equal(reply.getAttribute('data-reply'), 'c1');
  assert.equal(reply.querySelector('input').getAttribute('maxlength'), '2000');
  assert.equal(reply.querySelector('button').textContent, 'Reply');
  const res = r.querySelector('[data-resolve]');
  assert.equal(res.textContent, 'Resolve');
  assert.equal(res.getAttribute('data-to'), '1');
  assert.ok(has(res, 'dp-textbtn'));
  assert.equal(all(r).filter((e) => has(e, 'is-main')).length, 0, 'no filled button in the comments list');
});

test('comments: resolved ones open with a Reopen button and no reply field', () => {
  const r = comments({ showResolved: true });
  assert.equal(r.querySelector('#dx-show-resolved').textContent, 'Hide resolved');
  assert.equal(r.querySelector('#dx-show-resolved').getAttribute('aria-expanded'), 'true');
  const done = byClass(r, 'dp-thread').find((e) => has(e, 'is-resolved'));
  assert.ok(done);
  assert.equal(done.querySelector('[data-resolve]').textContent, 'Reopen');
  assert.equal(done.querySelector('[data-resolve]').getAttribute('data-to'), '0');
  assert.equal(done.querySelector('form'), null);
});

test('comments: a reader who may not comment gets no reply and no resolve; the empty lines', () => {
  const r = comments({ canComment: false });
  assert.equal(r.querySelector('form'), null);
  assert.equal(r.querySelector('[data-resolve]'), null);
  assert.equal(byClass(comments({ list: [], canComment: true }), 'dp-none')[0].textContent, 'Select text in the doc to comment on it.');
  assert.equal(byClass(comments({ list: [], canComment: false }), 'dp-none')[0].textContent, 'No comments yet.');
  assert.equal(comments({ list: [], canComment: true }).querySelector('#dx-show-resolved'), null);
});

test('comments: the changed text line is grey and plain', () => {
  const r = comments({ list: [thread('c1', { gone: true })] });
  assert.equal(byClass(r, 'dp-gone')[0].textContent, 'The text this was about has changed.');
  assert.equal(byClass(comments(), 'dp-gone').length, 0);
});

test('new comment: the quote, a text field, Comment (the one filled button) and Cancel', () => {
  const f = V.newCommentForm(HOSTILE[5]);
  clean(f, 'new comment');
  assert.equal(f.id, 'dx-newcomment');
  assert.equal(byClass(f, 'dp-quote')[0].textContent, HOSTILE[5]);
  assert.equal(f.querySelector('textarea').getAttribute('maxlength'), '2000');
  const main = all(f).filter((e) => has(e, 'is-main'));
  assert.equal(main.length, 1);
  assert.equal(main[0].textContent, 'Comment');
  assert.equal(main[0].getAttribute('type'), 'submit');
  assert.equal(f.querySelector('#dx-newcomment-cancel').textContent, 'Cancel');
});

// ---------- history ----------

const versions = [
  { id: 'v1', kind: 'version', part: 'main', by: 'me', at: Date.UTC(2026, 10, 20, 0, 34), name: HOSTILE[0] },
  { id: 'v2', kind: 'version', part: 'row', rowUid: 'u1', by: 'u1', at: Date.UTC(2026, 10, 19, 9, 0) },
  { id: 'v3', kind: 'version', part: 'private', by: 'me', at: Date.UTC(2026, 10, 19, 8, 0) },
  { id: 'e1', kind: 'created', by: 'me', at: Date.UTC(2026, 10, 15, 14, 0) },
  { id: 'e2', kind: 'mystery', by: 'nobody', at: Date.UTC(2026, 10, 14, 14, 0) },
];
const history = (o = {}) => wrap(V.historyPanel({ list: versions, people, me, canRestore: true, selected: null, zone: 'UTC', ...o }));

test('history: a heading, a Close, one group of rows, the date in ink over one quiet line, no dot column, no crimson date', () => {
  const r = history();
  clean(r, 'history');
  assert.equal(byClass(r, 'dp-title')[0].textContent, 'History');
  assert.equal(r.querySelector('#dx-history-close').textContent, 'Close');
  assert.equal(byClass(r, 'dp-group').length, 1);
  assert.equal(byClass(r, 'dp-ver').length, 5);
  assert.equal(all(r).filter((e) => e.tagName === 'i').length, 0, 'no dot column');
  const row = byClass(r, 'dp-ver')[0];
  assert.match(byClass(row, 'dp-when')[0].textContent, /^Friday 20 November, 12:34 am$/);
  assert.equal(byClass(row, 'dp-line')[0].textContent, `${HOSTILE[0]}, Shared top, You`, 'the version name, the part and who, joined with commas');
  assert.equal(byClass(byClass(r, 'dp-ver')[1], 'dp-line')[0].textContent, `${HOSTILE[0]}'s notes, ${HOSTILE[0]}`.replace(HOSTILE[0], people.u1.name));
  assert.equal(byClass(byClass(r, 'dp-ver')[2], 'dp-line')[0].textContent, 'Facilitator notes, You');
});

test('history: event rows are not buttons, say what happened, and an unknown kind says Changed', () => {
  const r = history();
  const [e1, e2] = byClass(r, 'dp-ver').slice(3);
  for (const e of [e1, e2]) {
    assert.notEqual(e.tagName, 'button');
    assert.ok(has(e, 'is-event'));
  }
  assert.equal(byClass(e1, 'dp-line')[0].textContent, 'Made, You');
  assert.equal(byClass(e2, 'dp-line')[0].textContent, 'Changed, The course team');
  for (const b of byClass(r, 'dp-ver').slice(0, 3)) assert.equal(b.tagName, 'button');
});

test('history: the chosen row is pressed, its text shows before restore, Restore is the one filled button', () => {
  const r = history({ selected: 'v2', preview: HOSTILE[1] });
  const pressed = all(r).filter((e) => e.getAttribute('aria-pressed') === 'true');
  assert.equal(pressed.length, 1);
  assert.equal(pressed[0].getAttribute('data-ver'), 'v2');
  assert.equal(byClass(r, 'dp-preview-t')[0].textContent, HOSTILE[1], 'the old words are text');
  assert.equal(byClass(r, 'dp-label')[0].textContent, 'This version');
  const main = all(r).filter((e) => has(e, 'is-main'));
  assert.equal(main.length, 1);
  assert.equal(main[0].id, 'dx-restore');
  assert.equal(main[0].textContent, 'Restore this version');
});

test('history: nothing chosen has no preview and no Restore; a chosen empty version says so; no right to restore hides the button', () => {
  const none = history();
  assert.equal(byClass(none, 'dp-preview').length, 0);
  assert.equal(none.querySelector('#dx-restore'), null);
  assert.equal(byClass(history({ selected: 'v1', preview: '' }), 'dp-preview-t')[0].textContent, 'Nothing was written in it.');
  assert.equal(history({ selected: 'v1', preview: 'x', canRestore: false }).querySelector('#dx-restore'), null);
  assert.equal(byClass(wrap(V.historyPanel({ list: [], people, me, canRestore: false, selected: null, zone: 'UTC' })), 'dp-none')[0].textContent, 'Saved versions show here.');
});

// ---------- the Share dialog ----------

const doc = (over = {}) => ({ id: 'd1', groupId: 'g4', memberRole: 'comment', people, access: { a1: { name: HOSTILE[2], role: 'view', via: 'person' }, a2: { role: 'edit', via: 'link', until: Date.UTC(2026, 10, 27, 12) } }, links: {}, ...over });
const share = (o = {}) => V.shareDialog({ doc: doc(), me, link: null, canChangeRoles: true, groupLabel: HOSTILE[3], ...o });

test('share (M16, Google style made ours): Share and the doc name, People with access, General access, Copy link at the left, Done the one filled button', () => {
  const d = share({ doc: doc({ title: HOSTILE[4] }) });
  clean(d, 'share');
  assert.equal(d.tagName, 'dialog');
  assert.equal(d.getAttribute('aria-labelledby'), 'dx-share-h');
  assert.equal(d.querySelector('#dx-share-h').textContent, 'Share');
  assert.equal(byClass(d, 'dp-share-doc')[0].textContent, HOSTILE[4], 'the doc name is text');
  assert.deepEqual(byClass(d, 'dp-sec').map((e) => e.textContent), ['People with access', 'General access']);
  const main = all(d).filter((e) => has(e, 'is-main'));
  assert.equal(main.length, 1);
  assert.equal(main[0].textContent, 'Done');
  assert.ok(has(d, 'suite-dialog'));
  assert.equal(byClass(d, 'dp-msg')[0].getAttribute('role'), 'status');
  assert.ok(byClass(d, 'dp-msg')[0].hidden, 'the line is empty until something is said');
  assert.equal(byClass(d, 'dp-list').length, 2);
  const foot = byClass(d, 'dp-foot')[0];
  assert.equal(foot.children[0].id, 'dx-copy', 'Copy link at the left of the foot');
  assert.equal(d.querySelector('#dx-copy').textContent, 'Copy link');
  assert.ok(!/grabber|glass|sheet-h|\bav\b/.test(all(d).map((e) => e.className).join(' ')), 'no grabber, no glass, no initials avatar');
  assert.equal(all(d).filter((e) => e.tagName === 'select').length, 0, 'no browser drop-down');
});

test('share: each person has a face (never initials) and a role button that opens our menu; names are text; your own row is not drawn', () => {
  const d = share();
  const rows = byClass(d, 'dp-row');
  const titles = rows.map((r) => r.querySelector('b').textContent);
  assert.deepEqual(titles, [HOSTILE[3], HOSTILE[1], HOSTILE[2], 'Joined by link', 'Restricted']);
  assert.ok(!titles.includes('You') && !titles.includes('Kavya'), 'the You, Facilitator, Can edit row is cut');
  const btns = byClass(d, 'dp-role');
  assert.equal(btns.length, 3);
  assert.equal(btns[0].getAttribute('data-group'), '1');
  assert.equal(btns[1].getAttribute('data-uid'), 'a1');
  assert.equal(btns[0].textContent, 'Can comment', 'the group can comment');
  assert.equal(btns[1].textContent, 'Can view');
  assert.ok(btns.every((b) => b.getAttribute('aria-haspopup') === 'menu' && b.getAttribute('aria-label')));
  assert.deepEqual(V.ROLE_ITEMS.map((i) => i.label), ['Can view', 'Can comment', 'Can edit']);
  const faces = byClass(d, 'dp-face');
  assert.equal(faces.length, 3, 'a face for each person; the group has a group mark');
  assert.ok(faces.every((f) => f.getAttribute('data-avatar-seed') && f.getAttribute('alt') === ''));
  assert.equal(byClass(rows[1], 'dp-word')[0].textContent, 'Can edit', 'another facilitator is a grey word');
  assert.match(rows[3].textContent, /Until Fri 27 Nov/);
  assert.equal(rows[1].getAttribute('data-ctx'), 'person', 'right click a person (rule 9)');
});

test('share: when roles cannot be changed the words are grey, not role buttons', () => {
  const d = share({ canChangeRoles: false });
  assert.equal(byClass(d, 'dp-role').length, 0);
  const words = byClass(d, 'dp-word').map((e) => e.textContent);
  assert.deepEqual(words, ['Can comment', 'Can edit', 'Can view', 'Can edit']);
});

test('share: General access is Restricted with no link, else Anyone with the link; Off, View, Comment; Copy is off with no link', () => {
  const off = share();
  const seg = off.querySelector('#dx-link-seg');
  assert.deepEqual(seg.children.map((b) => b.textContent), ['Off', 'View', 'Comment']);
  assert.deepEqual(seg.children.map((b) => b.getAttribute('aria-pressed')), ['true', 'false', 'false']);
  assert.ok(off.querySelector('#dx-copy').attrs.has('disabled'));
  const offRow = byClass(off, 'dp-linkrow')[0];
  assert.equal(offRow.querySelector('b').textContent, 'Restricted');
  assert.equal(byClass(offRow, 'dp-line')[0].textContent, 'Only the people above can open it');
  const on = share({ link: { role: 'comment', expiresAt: Date.UTC(2026, 10, 27, 12) } });
  assert.deepEqual(on.querySelector('#dx-link-seg').children.map((b) => b.getAttribute('aria-pressed')), ['false', 'false', 'true']);
  assert.ok(!on.querySelector('#dx-copy').attrs.has('disabled'));
  const onRow = byClass(on, 'dp-linkrow')[0];
  assert.equal(onRow.querySelector('b').textContent, 'Anyone with the link');
  assert.match(byClass(onRow, 'dp-line')[0].textContent, /Works until Fri 27 Nov$/);
  assert.equal(byClass(onRow, 'dp-time')[0].textContent, 'Fri 27 Nov', 'the date is grey');
});

test('share: a doc with no group and no one else still draws the link group', () => {
  const d = V.shareDialog({ doc: { id: 'x', people: { me: people.me }, links: {} }, me, link: null, canChangeRoles: true });
  assert.equal(byClass(d, 'dp-list').length, 1);
  assert.equal(byClass(d, 'dp-row').length, 1);
});

// ---------- every class and id the clients query is drawn by the views ----------

test('every selector the panel and share clients use is drawn by the views', () => {
  const drawn = new Set();
  const ids = new Set(['dx-comments', 'dx-more']); // the toolbar buttons are drawn by the doc view (step 8)
  const take = (root) => {
    for (const e of all(root)) {
      cls(e).forEach((c) => drawn.add(c));
      if (e.id) ids.add(e.id);
      for (const k of e.attrs.keys()) if (k.startsWith('data-')) drawn.add(`[${k}`);
    }
  };
  take(comments({ showResolved: true }));
  take(V.newCommentForm('q'));
  take(history({ selected: 'v1', preview: 'x' }));
  take(share({ link: { role: 'view', expiresAt: 1 } }));
  for (const f of ['docs.panel.client.js', 'docs.sheet.client.js']) {
    const src = noComments(read(f));
    const share = f === 'docs.sheet.client.js' ? src.slice(src.indexOf('// ---------- share')) : src;
    for (const m of share.matchAll(/querySelector(?:All)?\(\s*[`'"]([^`'"]+)[`'"]/g)) {
      for (const part of m[1].split(/[\s,>]+/)) {
        for (const id of part.matchAll(/#([\w-]+)/g)) if (!/\$\{/.test(part)) assert.ok(ids.has(id[1]), `${f}: #${id[1]} is not drawn`);
        for (const c of part.matchAll(/\.((?:dp|suite|is)-[\w-]+)/g)) assert.ok(drawn.has(c[1]), `${f}: .${c[1]} is not drawn`);
        for (const a of part.matchAll(/\[(data-[\w-]+)/g)) assert.ok(drawn.has(`[${a[1]}`), `${f}: [${a[1]}] is not drawn`);
      }
    }
  }
});

// ---------- the sheet host and the Share control, run on a very small DOM ----------

function stage({ roles = true, joined = 0 } = {}) {
  const root = new FEl('div');
  const opener = new FEl('button');
  opener.setAttribute('id', 'dx-share');
  FEl.active = opener;
  const calls = [];
  const d = doc({ access: joined ? { j1: { via: 'link', role: 'view' } } : {}, links: joined ? { l0: { role: 'view', expiresAt: 5 } } : {} });
  const api = {
    canChangeRoles: roles,
    async linkCreate(id, role) { calls.push(['create', role]); return { token: 'tok', linkId: 'l1', expiresAt: Date.UTC(2026, 10, 27, 12) }; },
    async linkRevoke() { calls.push(['revoke']); return { removed: joined }; },
    async setRole(id, who, role) { calls.push(['role', who, role]); if (api.failRole) throw new Error('No.'); },
  };
  const sh = S.sheets(root);
  let lastPick = null;
  const menu = (x, y, items, onPick) => {
    lastPick = onPick;
  };
  const control = S.shareSheetControl({ root, api, doc: d, me, getPw: () => ({ share: true }), sh, menu });
  const pick = async (btn, key) => {
    await btn.dispatch('click');
    await lastPick(key);
  };
  return { root, opener, calls, api, sh, control, doc: d, pick };
}
const say = (root) => byClass(root, 'dp-msg').map((e) => e.textContent).find(Boolean) || '';

test('the host: showModal opens the dialog, Done and the backdrop close it, focus goes back to the button that opened it', async () => {
  const s = stage();
  const dlg = s.control.openShare();
  assert.equal(dlg.tagName, 'dialog');
  s.sh.show(dlg);
  assert.ok(dlg.open && dlg.modal, 'opened with showModal');
  assert.equal(s.sh.open, dlg);
  FEl.active = dlg.querySelector('[data-dp-done]');
  await dlg.querySelector('[data-dp-done]').click();
  assert.ok(!dlg.open);
  assert.equal(s.sh.open, null);
  assert.equal(FEl.active, s.opener, 'focus is back on Share');
  assert.equal(s.root.querySelectorAll('#dx-share-sheet').length, 0, 'the closed dialog is removed');
  const again = s.control.openShare();
  s.sh.show(again);
  await again.dispatch('click', { target: again }); // a click on the backdrop is a click on the dialog itself
  assert.ok(!again.open);
});

test('the host: Esc is the dialog\'s own; its close event clears the host and returns focus', () => {
  const s = stage();
  const dlg = s.control.openShare();
  s.sh.show(dlg);
  FEl.active = null;
  dlg.close();
  assert.equal(s.sh.open, null);
  assert.equal(FEl.active, s.opener);
});

test('the host: a rebuilt dialog replaces the old one and the focus still goes back to the first opener', async () => {
  const s = stage();
  const first = s.control.openShare();
  s.sh.show(first);
  const second = s.control.openShare();
  s.sh.show(second);
  assert.ok(!first.open && second.open);
  assert.equal(s.root.querySelectorAll('#dx-share-sheet').length, 1);
  FEl.active = null;
  second.close();
  assert.equal(FEl.active, s.opener);
});

test('share: turning the link on makes one link and says so inside the dialog (a toast would sit under the modal)', async () => {
  const s = stage();
  s.sh.show(s.control.openShare());
  await s.root.querySelector('#dx-link-seg').children[1].dispatch('click');
  assert.deepEqual(s.calls, [['create', 'view']]);
  assert.equal(say(s.root), 'Anyone signed in with the link can view.');
  const pressed = s.root.querySelector('#dx-link-seg').children.filter((b) => b.getAttribute('aria-pressed') === 'true');
  assert.equal(pressed.length, 1);
  assert.equal(pressed[0].textContent, 'View');
  assert.ok(!s.root.querySelector('#dx-copy').attrs.has('disabled'));
  assert.equal(s.root.querySelectorAll('#dx-share-sheet').length, 1, 'one dialog, rebuilt');
});

test('share: turning it off revokes, says how many were removed, and Copy goes off', async () => {
  const s = stage({ joined: 2 });
  globalThis.confirm = () => true;
  s.sh.show(s.control.openShare());
  await s.root.querySelector('#dx-link-seg').children[0].dispatch('click');
  assert.deepEqual(s.calls, [['revoke']]);
  assert.equal(say(s.root), 'Link turned off. 2 people were removed.');
  assert.ok(s.root.querySelector('#dx-copy').attrs.has('disabled'));
});

test('share: a person who joined by the link is asked first, and "no" changes nothing', async () => {
  const s = stage({ joined: 1 });
  let asked = '';
  globalThis.confirm = (t) => { asked = t; return false; };
  s.sh.show(s.control.openShare());
  await s.root.querySelector('#dx-link-seg').children[0].dispatch('click');
  assert.match(asked, /1 person joined by this link/);
  assert.deepEqual(s.calls, []);
});

test('share: a role picked from our menu is sent, can be undone in the dialog, and a failure keeps the old role with one quiet line', async () => {
  const s = stage();
  s.sh.show(s.control.openShare());
  const btn = byClass(s.root, 'dp-role')[0];
  await s.pick(btn, 'edit');
  assert.deepEqual(s.calls, [['role', 'group', 'edit']]);
  assert.equal(s.doc.memberRole, 'edit');
  assert.equal(btn.textContent, 'Can edit');
  assert.match(say(s.root), /^Changed to can edit\./);
  const undo = byClass(s.root, 'dp-undo')[0];
  assert.ok(undo, 'Undo is inside the dialog (the toast sits under a modal)');
  await undo.dispatch('click');
  assert.deepEqual(s.calls.at(-1), ['role', 'group', 'comment']);
  assert.equal(s.doc.memberRole, 'comment');
  s.api.failRole = true;
  await s.pick(btn, 'view');
  assert.equal(btn.textContent, 'Can comment', 'kept');
  assert.equal(say(s.root), 'Could not change it. Try again.');
  assert.equal(s.doc.memberRole, 'comment');
});

test('share: Copy link copies the address with the token and says so inside the dialog', async () => {
  const s = stage();
  let copied = '';
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async (t) => { copied = t; } } }, configurable: true });
  s.sh.show(s.control.openShare());
  await s.root.querySelector('#dx-link-seg').children[2].dispatch('click');
  await s.root.querySelector('#dx-copy').dispatch('click');
  assert.equal(copied, 'http://localhost:8784/docs/join#t=tok');
  assert.equal(say(s.root), 'Link copied');
});

// ---------- the clients and the style file ----------

const FILES = ['docs.view.panel.js', 'docs.panel.client.js', 'docs.sheet.client.js', 'docs.panel.css', 'docs.panel.test.mjs'];

test('no dash of any kind in the files of this step', () => {
  for (const f of FILES) assert.ok(!DASH.test(read(f)), `${f} holds an en or em dash`);
});

test('no markup is ever written: the views and clients use textContent and DOM nodes only; no inline style; no old toast or scrim', () => {
  for (const f of ['docs.view.panel.js', 'docs.panel.client.js']) {
    const src = noComments(read(f));
    assert.doesNotMatch(src, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\.style\b|style:/, `${f} writes markup or a style`);
  }
  const sheet = noComments(read('docs.sheet.client.js'));
  const shareOnly = sheet.slice(sheet.indexOf('// ---------- the host of the Share dialog'), sheet.indexOf('// ---------- New (admins)')) + sheet.slice(sheet.indexOf('// ---------- share'));
  assert.doesNotMatch(shareOnly, /innerHTML|scrim|V\.toast|shareSheet\(|\.style\b/);
  assert.doesNotMatch(noComments(read('docs.panel.client.js')), /V\.toast\(|class: 'threads'|class: 'skel'|\.thread\[/);
});

test('the Share control keeps its guards (one link call at a time, a confirm before people are removed)', () => {
  const sheet = read('docs.sheet.client.js');
  for (const need of ['if (busy || !b', 'const lock = (on)', 'x.disabled = on', 'joined by this link', 'removedWord(', 'if (!ok && before)', 'will stop working']) assert.ok(sheet.includes(need), need);
});

test('css: colours are the allowed greys, crimson is not set here, no dark mode, no italic', () => {
  const css = noComments(read('docs.panel.css'));
  const ALLOWED = ['#1D1D1F', '#515154', '#8A8A8F', '#F5F5F7', '#FFFFFF', '#ECECEF', '#DADADF', '#E2E2E6'];
  for (const m of css.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) assert.ok(ALLOWED.includes(m[0].toUpperCase()), m[0]);
  for (const m of css.matchAll(/rgba?\(([^)]*)\)/g)) assert.match(m[1].replace(/\s/g, ''), /^(0,0,0|255,255,255),[\d.]+$/, m[0]);
  assert.doesNotMatch(css, /#9B1C2E|--aisin|--red|crimson/i);
  assert.doesNotMatch(css, /prefers-color-scheme|data-theme|color-scheme\s*:\s*dark|font-style\s*:\s*(italic|oblique)|text-decoration[^;]*dotted/i);
  assert.doesNotMatch(css, /(?<![\w-])(red|green|blue|yellow|orange|purple|pink|teal|gold|cyan)(?![\w-])/i);
});

test('css: every class is dp-, the frame\'s suite- or is-; weights 400, 500, 700; sizes 12, 14 (16 on a touch screen)', () => {
  const css = noComments(read('docs.panel.css'));
  for (const m of css.replace(/\{[^}]*\}/g, '{}').matchAll(/\.([A-Za-z][\w-]*)/g)) assert.match(m[1], /^(dp-|suite-|is-)/, `.${m[1]}`);
  for (const m of css.matchAll(/(?<![\w-])font\s*:\s*(\d+)\s+(\d+)px\/(\d+)px\s+([^;}]+)/g)) {
    assert.ok(['400', '500', '700'].includes(m[1]), `weight ${m[1]}`);
    assert.ok([12, 14].includes(Number(m[2])), `size ${m[2]}`);
    assert.match(m[4].trim(), /^(var\(--f\)|"Libre Baskerville", Georgia, serif)$/, `family ${m[4]}`);
  }
  for (const m of css.matchAll(/(?<![\w-])font\s*:\s*([^;}]+)/g)) assert.match(m[1], /^\d+ \d+px\/\d+px (var\(--f\)|"Libre Baskerville", Georgia, serif)$|^inherit$/, `shorthand ${m[1]}`);
  for (const m of css.matchAll(/font-size\s*:\s*([\d.]+)px/g)) assert.equal(Number(m[1]), 16, 'only the touch field size is set alone');
  assert.equal([...css.matchAll(/Libre Baskerville/g)].length, 1, 'the one serif is the old version text');
  assert.match(css, /\.dp-preview-t \{[^}]*Libre Baskerville/);
});

test('css: spacing on the 4px step (2px half steps and hairlines allowed); the two named widths only; no container query', () => {
  const css = noComments(read('docs.panel.css'));
  for (const m of css.matchAll(/(?<![\w-])(padding|margin|gap|top|right|bottom|left|height|min-height)(?:-\w+)?\s*:\s*([^;}]+)/g)) {
    const v = m[2].replace(/calc\([^)]*\)|var\([^)]*\)/g, '');
    for (const px of v.matchAll(/(-?[\d.]+)px/g)) {
      const n = Math.abs(Number(px[1]));
      assert.ok(n === 0 || n === 2 || n <= 1 || n % 4 === 0, `${m[0]}`);
    }
  }
  for (const m of css.matchAll(/@media[^{]*\((max|min)-width:\s*(\d+)px\)/g)) assert.ok([760, 1000].includes(Number(m[2])), `a third width: ${m[0]}`);
  assert.doesNotMatch(css, /@container|1040px/);
  assert.doesNotMatch(css, /!important/);
});

test('css: the touch size, focus rings, and the aside is the doc page\'s (no position or width for it here)', () => {
  const css = noComments(read('docs.panel.css'));
  assert.match(css, /min-height: var\(--suite-touch\)/);
  assert.match(css, /:focus-visible \{ outline: 2px solid var\(--ax-label\)/);
  assert.doesNotMatch(css, /\.side\b|#dx-side|position:\s*(fixed|sticky)/);
  assert.match(css, /prefers-reduced-motion/);
});

test('the doc page still loads the panel style after the doc style, and the old names are gone from it', () => {
  const page = readFileSync(new URL('../pages/docs/doc.astro', dir), 'utf8');
  assert.ok(page.indexOf('docs.doc.css') < page.indexOf('docs.panel.css'));
  const css = read('docs.panel.css');
  for (const old of ['.dx .threads', '.dx .ph ', '.dx .ver', '.dx .thread ']) assert.ok(!css.includes(old), old);
});
