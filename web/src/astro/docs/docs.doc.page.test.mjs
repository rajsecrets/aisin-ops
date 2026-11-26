// node --test --test-concurrency=1 web/src/astro/docs/docs.doc.page.test.mjs
// Docs step 8 (docs/build/ADMIN-V3-DOCS-STEP8-PLAN.md): the open doc and the join page in the Admin frame. Hostile values reach
// the page as text only, every state has one title, one quiet line and at most one button, every class the client queries is
// drawn by the view, the six notices keep their words, the look rules hold, no dash anywhere.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const dir = new URL('./', import.meta.url);
const read = (f) => readFileSync(new URL(f, dir), 'utf8');
const page = (f) => readFileSync(new URL(`../pages/docs/${f}`, dir), 'utf8');
const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));

// ---------- a very small DOM, enough to build the views and read what they made ----------

class FNode {}
class FText extends FNode {
  constructor(t) { super(); this.data = t; this.parent = null; }
  get textContent() { return this.data; }
}
class FEl extends FNode {
  constructor(tag) { super(); this.tag = tag; this.attrs = {}; this.children = []; this.dataset = {}; this.className = ''; this.listeners = {}; this.parent = null; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  append(...kids) { for (const c of kids) { c.parent = this; this.children.push(c); } }
  replaceChildren(...kids) { this.children = []; this.append(...kids); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((x) => x !== this); this.parent = null; }
  contains(n) { for (let x = n; x; x = x.parent) if (x === this) return true; return false; }
  get textContent() { return this.children.map((c) => c.textContent).join(''); }
  querySelector(tag) { return this.find((e) => e !== this && e.tag === tag); }
  *walk() { yield this; for (const c of this.children) if (c instanceof FEl) yield* c.walk(); }
  find(pred) { for (const e of this.walk()) if (pred(e)) return e; return null; }
  findAll(pred) { return [...this.walk()].filter(pred); }
}
const docListeners = {};
globalThis.Node = FNode;
globalThis.document = {
  createElement: (tag) => new FEl(tag),
  createElementNS: (ns, tag) => new FEl(tag),
  createTextNode: (t) => new FText(String(t)),
  body: new FEl('body'),
  addEventListener: (t, f) => { (docListeners[t] ||= new Set()).add(f); },
  removeEventListener: (t, f) => { docListeners[t]?.delete(f); },
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
};
const V = await import('./docs.view.doc.js');
const hasClass = (e, c) => e.className.split(/\s+/).includes(c);
const TAGS = new Set(['div', 'p', 'span', 'section', 'button', 'a', 'h1', 'i', 'img', 'svg', 'circle', 'rect', 'path', 'article', 'aside']);
const HOSTILE = ['<img src=x onerror=alert(1)>', '<script>alert(2)</script>', '"><svg onload=alert(3)>', "');alert(4);//", '{{7*7}}', '&lt;b&gt;'];

const doc = (over = {}) => ({ id: 'd1', kind: 'session', title: HOSTILE[0], groupName: HOSTILE[1], week: 3, sessionStartsAt: Date.UTC(2026, 10, 22, 13, 30), membersEditUntil: Date.UTC(2026, 10, 24, 13, 30), people: {}, ...over });
const cleanTree = (root, name) => {
  for (const e of root.walk()) {
    assert.ok(TAGS.has(e.tag), `${name}: unexpected element <${e.tag}> made from a value`);
    for (const k of Object.keys(e.attrs)) assert.doesNotMatch(k, /^on/i, `${name}: ${k}`);
  }
};

test('hostile names, groups and titles reach the page as text, never as markup', () => {
  for (const bad of HOSTILE) {
    const row = V.rowSection({ uid: 'u1', name: bad, role: 'facilitator' }, { mine: false, editable: false });
    cleanTree(row, 'row');
    assert.ok(row.textContent.includes(bad), 'the name is shown as typed');
    const head = V.docHead(doc({ groupName: bad }), 'Asia/Kolkata', bad);
    for (const n of head) cleanTree(n, 'head');
    assert.ok(head[0].textContent.includes(bad));
    const tpl = V.docHead(doc({ kind: 'template', groupName: '', week: null }), 'Asia/Kolkata', bad);
    assert.ok(tpl[0].textContent.startsWith('Weekly template, ' + bad));
    const notes = V.notesGroup(doc(), [row], { zone: 'Asia/Kolkata', member: true });
    cleanTree(notes, 'notes');
    const st = V.docState(bad, ['Opens on ', V.docTime(bad), '.'], { href: '/docs', label: 'Back to Docs' });
    cleanTree(st, 'state');
    assert.equal(st.find((e) => e.tag === 'h1').textContent, bad);
    const t = V.docToast(bad);
    cleanTree(t, 'toast');
    assert.ok(t.textContent.includes(bad));
    const n = V.banner('warn', bad, { id: 'x', label: 'Reload' });
    cleanTree(n, 'banner');
  }
});

test('the doc view and the clients never write markup', () => {
  for (const f of ['docs.view.doc.js', 'docs.doc.client.js', 'docs.join.client.js']) assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(noComments(read(f))), `${f} writes no markup`);
});

test('every state: one title, one quiet line, at most one button', () => {
  const states = [
    V.docState('You can not open this doc', 'Ask your facilitator to share it with you.', { href: '/docs', label: 'Back to Docs' }),
    V.docState('This doc is in Trash', 'An admin can restore it.', { href: '/docs', label: 'Back to Docs' }),
    V.docState('This doc opens soon', ["Your group's notes open on ", V.docTime('Saturday 21 November, 7:00 pm'), '.'], { href: '/docs', label: 'Back to Docs' }),
    V.docSignedOut('/signin?next=%2Fdocs'),
  ];
  for (const s of states) {
    assert.ok(hasClass(s, 'suite-empty'));
    assert.equal(s.findAll((e) => e.tag === 'h1').length, 1);
    assert.equal(s.findAll((e) => e.tag === 'p').length, 1);
    assert.ok(s.findAll((e) => e.tag === 'a' || e.tag === 'button').length <= 1);
    assert.ok(s.find((e) => hasClass(e, 'is-main')), 'the one main button');
  }
  assert.equal(states[2].find((e) => hasClass(e, 'dd-time')).textContent, 'Saturday 21 November, 7:00 pm');
});

test('M6: the doc title is on the page once, as text, in docHead only; no crumb', () => {
  const head = V.docHead(doc(), 'Asia/Kolkata');
  const titles = head.filter((e) => e.tag === 'h1');
  assert.equal(titles.length, 1, 'one title on the page');
  assert.equal(titles[0].textContent, HOSTILE[0], 'the title is text, never markup');
  const others = [V.privateBlock(false), V.notesGroup(doc(), [V.rowSection({ uid: 'u', name: 'A', role: 'member' }, { mine: true, editable: true })], { zone: 'Asia/Kolkata', member: true }), V.skeleton()];
  for (const p of others) assert.equal(p.findAll((e) => e.tag === 'h1' || e.tag === 'h2').length, 0);
  assert.ok(!/crumb|>Docs</.test(read('docs.view.doc.js')), 'no crumb beside the back arrow');
});

test('M6: every person row has a face (never initials), seeded by the user id, not the name', () => {
  const row = V.rowSection({ uid: 'u9', name: 'Kavya Rao', role: 'member' }, { mine: false, editable: false });
  const img = row.find((e) => e.tag === 'img');
  assert.ok(img, 'a face');
  assert.equal(img.attrs['data-avatar-seed'], 'u9');
  assert.doesNotMatch(img.attrs.src || '', /KR|Kavya/, 'no initials or name in the picture');
  assert.equal(img.attrs.alt, '', 'the name is written beside it');
});

test('who is here is drawn as faces, never as letters (U37)', () => {
  const src = noComments(read('docs.doc.client.js'));
  const place = src.slice(src.indexOf('const place = '), src.indexOf('place(mainWrap'));
  assert.match(place, /V\.face\(x\.uid\)/, 'one face per person, seeded by the user id');
  assert.doesNotMatch(place, /initials/, 'no letters');
});

test('an empty row of someone else says nothing: no "Nothing yet" under every name (U42); your own row says Class', () => {
  const src = noComments(read('docs.doc.client.js'));
  assert.doesNotMatch(src, /Nothing yet/);
  assert.match(src, /placeholder: mine \? 'Write your notes for the class' : ''/);
});

test('the facilitator group says who sees it; the template says the course team; the deadline is said once', () => {
  assert.match(V.privateBlock(false).textContent, /Only facilitators see this/);
  assert.match(V.privateBlock(true).textContent, /Only the course team sees this/);
  const open = V.notesGroup(doc({ membersEditUntil: Date.now() + 86400000 }), [], { zone: 'UTC', member: true }).textContent;
  assert.match(open, /Members can write until/);
  const closed = V.notesGroup(doc({ membersEditUntil: Date.now() - 86400000 }), [], { zone: 'UTC', member: true }).textContent;
  assert.match(closed, /Members could write until/);
  assert.match(closed, /Your row is read only now\./);
  assert.equal((closed.match(/read only now/g) || []).length, 1);
  const facClosed = V.notesGroup(doc({ membersEditUntil: Date.now() - 86400000 }), [], { zone: 'UTC', member: false }).textContent;
  assert.doesNotMatch(facClosed, /read only now/);
});

test('your own row is marked by ink weight, others are plain; a read only row is marked ro', () => {
  const mine = V.rowSection({ uid: 'me', name: 'Me', role: 'member' }, { mine: true, editable: true });
  const other = V.rowSection({ uid: 'o', name: 'Other', role: 'member' }, { mine: false, editable: false });
  assert.ok(hasClass(mine, 'mine') && !hasClass(mine, 'ro'));
  assert.ok(hasClass(other, 'ro') && !hasClass(other, 'mine'));
  assert.equal(mine.find((e) => hasClass(e, 'dd-name')).textContent, 'You');
  assert.ok(mine.find((e) => hasClass(e, 'dd-here')), 'presence sits in the row');
  assert.ok(mine.find((e) => e.attrs['data-slot'] === 'me'), 'the slot the client mounts into');
});

test('the toolbar tools: Comments, Share (the one main button) and More; no Comments in More', () => {
  const menu = V.moreMenu([{ id: 'dx-m-history', art: 'history', label: 'History' }, { id: 'dx-m-trash', art: 'trash', label: 'Move to Trash' }]);
  const full = V.topbar({ canShare: true, canComment: true, menu });
  assert.ok(full.find((e) => e.attrs.id === 'dx-comments'));
  assert.equal(full.findAll((e) => hasClass(e, 'is-main')).length, 1);
  assert.ok(full.find((e) => e.attrs.id === 'dx-share'));
  assert.ok(full.find((e) => e.attrs.id === 'dx-more' && e.attrs['aria-haspopup'] === 'menu'));
  assert.ok(full.find((e) => e.attrs.id === 'dx-menu' && 'hidden' in e.attrs));
  const reader = V.topbar({ canShare: false, canComment: false, menu });
  assert.ok(!reader.find((e) => e.attrs.id === 'dx-share' || e.attrs.id === 'dx-comments'));
  assert.ok(!menu.find((e) => e.attrs.id === 'dx-m-comments'));
  assert.doesNotMatch(read('docs.doc.client.js'), /dx-m-comments|comment['"],? label: 'Comments'/);
});

test('the saved word: a crimson dot only for the states that need the person; offline is only the word', () => {
  for (const s of ['saved', 'saving', 'loading', 'offline', 'dayCap', 'rebuilt']) assert.ok(!V.savedWord(s).find((e) => hasClass(e, 'dd-dot')), s);
  for (const s of ['readOnly', 'tooLarge', 'error']) assert.ok(V.savedWord(s).find((e) => hasClass(e, 'dd-dot')), s);
  assert.match(V.savedWord('offline').textContent, /Offline, kept on this device/);
  assert.equal(V.savedWord('saved').attrs.role, 'status');
  const client = read('docs.doc.client.js');
  assert.doesNotMatch(client, /V\.banner\('offline'/, 'no offline notice');
  assert.doesNotMatch(client, /This doc is read only now/, 'the closed window is the line under Notes only');
});

test('the six notices keep their words and buttons; only the three that need the person have the dot', () => {
  const client = read('docs.doc.client.js');
  for (const w of [
    'This doc is in Trash. Members can not open it.',
    'Your last change could not be saved: you can not write here now. Copy anything you want to keep.',
    'You have saved a lot in this doc today. New edits stay on this device and are sent later. Keep this tab open.',
    'This doc was tidied to make room. Reload to keep editing. Copy anything you typed in the last few seconds first.',
    'This part is full. Remove some text, or start a new doc, to keep writing.',
    'Some of your recent changes could not be saved, because they built on a change the server removed. Copy anything you want to keep, then reload.',
  ]) assert.ok(client.includes(w), w);
  for (const b of ["label: 'Restore'", "label: 'Reload'"]) assert.ok(client.includes(b), b);
  const dotted = [...client.matchAll(/V\.banner\('(warn|info)'/g)].map((m) => m[1]);
  assert.deepEqual(dotted, ['info', 'warn', 'info', 'info', 'warn', 'warn']);
  const n = V.banner('warn', 'x', { id: 'a', label: 'b' });
  assert.ok(n.find((e) => hasClass(e, 'dd-dot')));
  assert.ok(!V.banner('info', 'x').find((e) => hasClass(e, 'dd-dot')));
});

test('every class and id the clients look for is drawn by the view, the page or the client itself', () => {
  const drawn = [read('docs.view.doc.js'), read('docs.view.shared.js'), read('docs.doc.client.js'), page('doc.astro'), page('join.astro')].join('\n');
  for (const f of ['docs.doc.client.js', 'docs.join.client.js']) {
    const src = noComments(read(f));
    const sels = [...src.matchAll(/(?:querySelector(?:All)?|closest|getElementById)\(\s*[`'"]([^`'"]+)[`'"]/g)].map((m) => m[1]);
    assert.ok(sels.length > (f === 'docs.doc.client.js' ? 3 : 0), `${f} queries something`);
    for (const sel of sels) {
      for (const m of sel.matchAll(/\.([A-Za-z][\w-]*)/g)) if (!/^\d/.test(m[1])) assert.ok(drawn.includes(m[1]) || ['ProseMirror', 'live'].includes(m[1]), `${f}: .${m[1]} is not drawn`);
      for (const m of sel.matchAll(/#([A-Za-z][\w-]*)/g)) assert.ok(drawn.includes(m[1]) || ['dx-reload', 'dx-reload2', 'dx-untrash'].includes(m[1]), `${f}: #${m[1]} is not drawn`);
    }
  }
  // the slots the doc client mounts the editors into
  const view = read('docs.view.doc.js');
  for (const k of ["id: 'dx-main'", "id: 'dx-private'", "'data-slot'", "'data-row'", "'data-part': 'main'"]) assert.ok(view.includes(k), k);
});

test('the toast: white on ink, no icon; Undo stays until the next action; a plain one goes by itself', () => {
  const timers = [];
  const real = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms) => { timers.push(ms); return 1; };
  try {
    const plain = V.docToast('Restored');
    assert.deepEqual(timers, [5000]);
    assert.ok(hasClass(plain, 'suite-toast'));
    assert.ok(!plain.find((e) => e.tag === 'svg' || e.tag === 'span' && hasClass(e, 'ic')), 'no icon');
    timers.length = 0;
    let undone = 0;
    const withUndo = V.docToast('Moved to Trash', { action: 'Undo', onAction: () => { undone++; } });
    assert.deepEqual(timers, [], 'no timer on a toast that holds Undo');
    assert.ok(docListeners.pointerdown?.size && docListeners.keydown?.size, 'it waits for the next press or key');
    const host = withUndo.parent;
    assert.ok(host.children.includes(withUndo));
    // a press inside the toast does not dismiss it; one outside does
    for (const f of [...docListeners.pointerdown]) f({ target: withUndo });
    assert.ok(host.children.includes(withUndo));
    for (const f of [...docListeners.pointerdown]) f({ target: new FEl('div') });
    assert.ok(!host.children.includes(withUndo));
    assert.ok(!docListeners.pointerdown?.size, 'the listeners are gone');
    // the Undo button runs the action and closes it
    const again = V.docToast('Moved to Trash', { action: 'Undo', onAction: () => { undone++; } });
    again.find((e) => e.tag === 'button').listeners.click[0]();
    assert.equal(undone, 1);
    assert.ok(!again.parent || !again.parent.children.includes(again));
    // a new toast replaces the last one
    const a = V.docToast('One');
    const b = V.docToast('Two');
    assert.ok(!b.parent.children.includes(a) && b.parent.children.includes(b));
  } finally {
    globalThis.setTimeout = real;
  }
});

test('the frame: both pages use the Admin frame, the right kind, and not the old page or the bare layout', () => {
  const doc = page('doc.astro');
  assert.match(doc, /import AdminApple from '\.\.\/\.\.\/layouts\/AdminApple\.astro'/);
  assert.match(doc, /who="either"/);
  assert.match(doc, /suite="docs"/);
  assert.match(doc, /active="apps"/);
  assert.match(doc, /back="\/docs"/);
  assert.match(doc, /teamBack="\/docs"/);
  assert.match(doc, /base="\.\.\/"/);
  assert.match(doc, /name="referrer" content="no-referrer"/);
  assert.match(doc, /id="dx-root"/);
  assert.match(doc, /class="dd-lay"/);
  const join = page('join.astro');
  assert.match(join, /who="guest"/);
  assert.match(join, /suite="docs"/);
  assert.match(join, /name="referrer" content="no-referrer"/);
  assert.doesNotMatch(join, /back=|teamBack=/, 'a guest has no back control on the join page');
  for (const t of [doc, join]) {
    assert.doesNotMatch(t, /DocsPage|layouts\/Bare/);
    assert.ok(!DASH.test(t));
  }
});

test('the clients wait for the frame, set the one title, and put the tools before the frame tools', () => {
  const c = read('docs.doc.client.js');
  assert.match(c, /await V\.docFrameReady\(\)/);
  assert.match(c, /V\.docSetTitle\(doc\.title\)/);
  assert.match(c, /tools\.before\(bar\)/);
  assert.match(c, /watchPanel\(page/);
  assert.match(c, /V\.docBackTo\(back, 'Docs'\)/, 'on a phone Back names Docs');
  assert.doesNotMatch(c, /theme\(|signedOutPage|V\.toast|V\.statePage/);
  assert.doesNotMatch(c, /menu\.style|moreBtn\.style/, 'the menu is placed by css, not by script');
  const j = read('docs.join.client.js');
  assert.match(j, /await V\.docFrameReady\(\)/);
  assert.match(j, /history\.replaceState/);
  assert.ok(j.indexOf('history.replaceState') < j.indexOf('await V.docFrameReady()'), 'the token leaves the address before anything waits');
  assert.doesNotMatch(j, /theme\(|signedOutPage|V\.statePage/);
});

test('no dash, no italic in the Docs step 8 files or in the plan', () => {
  for (const f of ['docs.view.doc.js', 'docs.doc.client.js', 'docs.join.client.js', 'docs.doc.css', 'docs.doc.page.test.mjs']) assert.ok(!DASH.test(read(f)), f);
  assert.ok(!DASH.test(readFileSync(new URL('../../../../docs/build/ADMIN-V3-DOCS-STEP8-PLAN.md', dir), 'utf8')), 'the plan');
});

// ---------- the look: the doc page's own css (everything before the block marked for step 9) ----------

const css = read('docs.doc.css');
const mark = css.indexOf('STEP 9 OWNS THIS BLOCK');
const endMark = css.indexOf('end of step 9');
const own = noComments(css.slice(0, css.lastIndexOf('/*', mark)) + css.slice(css.indexOf('*/', endMark) + 2));

test('the css: the step 9 block is marked and everything else is the doc page', () => {
  assert.ok(mark > 0 && endMark > mark);
  assert.match(css.slice(mark, endMark), /\.ProseMirror/);
  assert.match(css.slice(mark, endMark), /\.fmt\b/);
  assert.doesNotMatch(own, /\.fmt|kbrow/);
  assert.equal((own.match(/ProseMirror/g) || []).length, 1, 'one rule of the page names the editor: a read only row shows the text cursor');
});

test('the css: colours, fonts, sizes, weights, no italic, no dark mode, no style tag', () => {
  const ALLOWED = ['#1D1D1F', '#515154', '#8A8A8F', '#9B1C2E', '#F5F5F7', '#FFFFFF', '#ECECEF', '#DADADF', '#E2E2E6'];
  for (const m of own.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) assert.ok(ALLOWED.includes(m[0].toUpperCase()), `${m[0]} is not an allowed colour`);
  for (const m of own.matchAll(/rgba?\(([^)]*)\)/g)) assert.match(m[1].replace(/\s/g, ''), /^(0,0,0|255,255,255|60,60,67),[\d.]+$/, m[0]);
  assert.doesNotMatch(own, /(?<![\w-])(red|green|blue|yellow|orange|purple|pink|teal|crimson|gold|cyan)(?![\w-])/i);
  assert.doesNotMatch(own, /prefers-color-scheme|data-theme|color-scheme\s*:\s*dark|<style/i);
  assert.doesNotMatch(own, /font-style\s*:\s*(italic|oblique)/i);
  assert.doesNotMatch(own, /Libre|Baskerville|Georgia|serif/i, 'the doc text serif is in step 9 block only');
  for (const m of own.matchAll(/font-family\s*:\s*([^;}]+)/g)) assert.equal(m[1].trim(), 'var(--f)');
  for (const m of own.matchAll(/font-weight\s*:\s*([^;}]+)/g)) assert.match(m[1].trim(), /^(400|500|700)$/);
  for (const m of own.matchAll(/(?<![\w-])font\s*:\s*(\d+)\s+(\d+)px\/(\d+)px\s+var\(--f\)/g)) {
    assert.ok(['400', '500', '700'].includes(m[1]), `weight ${m[1]}`);
    assert.ok([12, 14, 17, 24].includes(Number(m[2])), `size ${m[2]}`);
  }
  for (const m of own.matchAll(/(?<![\w-])font\s*:\s*([^;}]+)/g)) assert.match(m[1], /^\d+ \d+px\/\d+px var\(--f\)$/, `font shorthand ${m[1]}`);
  for (const m of own.matchAll(/font-size\s*:\s*([\d.]+)px/g)) assert.ok([12, 14, 17, 24].includes(Number(m[1])), `size ${m[1]}`);
});

test('the css: every new class starts with dd- or suite-; the old names kept are named; crimson only on the dot', () => {
  const KEPT = new Set(['dx', 'side', 'center', 'toast', 'toast-host', 'ic', 'out', 'ax', 'ax-body', 'ax-bar', 'ax-title', 'ax-sub', 'ax-tools', 'ax-content', 'ax-ic', 'mine', 'ro', 'live', 'is-main', 'p-toolbar-circle', 'part-slot', 'ProseMirror']);
  const sel = own.replace(/\{[^}]*\}/g, '{}');
  for (const m of sel.matchAll(/\.([A-Za-z][\w-]*)/g)) assert.ok(/^(dd-|suite-)/.test(m[1]) || KEPT.has(m[1]), `.${m[1]} has no dd- prefix`);
  const uses = [...own.matchAll(/([^{}]+)\{[^}]*(?:var\(--aisin\)|#9B1C2E)[^}]*\}/gi)].map((m) => m[1].trim());
  assert.deepEqual(uses, ['.dd-dot'], 'crimson is the small dot only (the Share button is suite.css)');
  assert.doesNotMatch(own, /color\s*:\s*var\(--red/, 'no crimson text');
});

test('the css: times are grey, the toolbar title is cut with dots, the menu is placed by css', () => {
  assert.match(own, /\.dd-time \{ color: var\(--ax-label-2\)/);
  assert.match(own, /\.ax:has\(\.dd-page\) \.ax-title \{ display: none; \}/, 'one title: the doc name sits on the paper (declutter 25 Nov)');
  assert.match(own, /\.dd-menu \{ position: absolute; right: 0; top: calc\(100% \+ var\(--ax-s2\)\)/);
  assert.match(own, /--red-text: #515154/, 'the base crimson time of the panels and sheets is grey on this page');
});

test('the css: spacing is on the 4px base (the half step 2px and hairlines aside); widths are the two named ones only', () => {
  for (const m of own.matchAll(/(?<![\w-])(padding|margin|gap|top|right|bottom|left)(?:-\w+)?\s*:\s*([^;}]+)/g)) {
    for (const px of m[2].matchAll(/(-?[\d.]+)px/g)) {
      const v = Math.abs(Number(px[1]));
      assert.ok(v === 0 || v === 2 || v === 6 || v % 4 === 0, `${m[0]}: ${px[0]} is off the 4px base`);
    }
  }
  for (const m of own.matchAll(/@media[^{]*\((max|min)-width:\s*(\d+)px\)/g)) assert.ok([760, 1000].includes(Number(m[2])), `a third width: ${m[0]}`);
  assert.doesNotMatch(own, /@container/);
});

test('the css: the page frame for steps 9 and 10: the doc column, the aside, the panel as a column or a sheet', () => {
  assert.match(own, /\.dd-lay \{ display: flex/);
  assert.match(own, /\.dd-doc \{[^}]*max-width: var\(--ax-w-list\)/);
  assert.match(own, /\.dd-lay\[data-panel="column"\] > \.side/);
  assert.match(own, /\.dd-lay\[data-panel="sheet"\] > \.side/);
  assert.match(own, /\.dd-lay > \.side \{ flex: 0 0 var\(--ax-split\)/);
  const view = read('docs.view.doc.js');
  assert.doesNotMatch(view, /style=|\.style\./, 'no inline style from the view');
  assert.match(read('docs.doc.client.js'), /id: 'dx-doc'/);
  assert.match(read('docs.doc.client.js'), /id: 'dx-side'/);
});

test('join: a network failure does not say the link is dead', () => {
  assert.equal(V.joinFailure(new TypeError('Failed to fetch')), 'network');
  assert.equal(V.joinFailure({ code: 'functions/unavailable' }), 'network');
  assert.equal(V.joinFailure({ code: 'deadline-exceeded' }), 'network');
  assert.equal(V.joinFailure(null), 'network');
  assert.equal(V.joinFailure({ code: 'functions/not-found' }), 'dead');
  assert.equal(V.joinFailure({ code: 'permission-denied' }), 'dead');
  assert.equal(V.joinFailure({ code: 'failed-precondition' }), 'dead');
  assert.equal(V.joinFailure({ code: 'resource-exhausted' }), 'many');
  const src = noComments(read('docs.join.client.js'));
  assert.match(src, /Could not reach the server/);
  assert.ok(src.includes("V.joinFailure(e)"));
});
