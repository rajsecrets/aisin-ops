// node --test --test-concurrency=1 web/src/astro/docs/docs.list.views.test.mjs
// Docs step 7 (docs/build/ADMIN-V3-DOCS-STEP7-PLAN.md): the Docs list in the Admin look. Checks the views with hostile values
// and every state, that every class the client queries exists in the view, the sample data rule (visible), and the style rules
// (light only, our fonts, sizes, colours, crimson, widths, spacing, no dash).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { all, FEl, installDom } from './docs.list.fakedom.mjs';

installDom('?mock=1&as=member');
const V = await import('./docs.view.list.js');
const { arrangeList, powers } = await import('./docs.model.js');

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const DASH = new RegExp('[' + String.fromCharCode(0x2013, 0x2014) + ']');
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
const code = (f) => read(f).split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
const view = code('docs.view.list.js');
const client = code('docs.list.client.js');
const css = noComments(read('docs.list.css'));
const page = read('../pages/docs.astro');

const NOW = Date.UTC(2026, 10, 20, 8, 0);
const H = 3600000;
const D = 24 * H;
const mk = (o) => ({ kind: 'session', cohortId: 'c2', groupId: 'g4', groupName: 'Group 4', week: 3, title: 'Specification gaming', sessionStartsAt: NOW + D, updatedAt: NOW - 120000, people: { me: { name: 'Me M.', role: 'member' } }, trashed: false, ...o });
const me = { uid: 'me', name: 'Me M.', admin: false, leads: [] };
const text = (el) => el.textContent;
const classes = (el) => all(el).flatMap((e) => e.className.split(/\s+/).filter(Boolean));
const host = (nodes) => {
  const root = new FEl('div');
  root.append(...nodes);
  return root;
};
const page1 = (docs, o = {}) => {
  const arranged = arrangeList(docs, me, NOW);
  return host(V.listPage({ arranged, previews: { [arranged.featured?.id]: { main: 'An agent learned to circle a lagoon.' } }, now: NOW, zone: 'Asia/Kolkata', ...o }));
};

test('the live card: the doc name, one quiet line, the shared top, who is here; a link; nothing else', () => {
  const doc = mk({ id: 'a1', title: 'Spec', groupName: 'Group 4' });
  const root = page1([doc], { here: { a1: ['Ananya', 'Rohan', 'Rahul'] } });
  const card = root.querySelector('.dl-prev');
  assert.ok(card);
  assert.equal(card.tagName, 'a');
  assert.equal(card.getAttribute('href'), '/docs/doc?id=a1&mock=1&as=member');
  assert.equal(card.querySelector('.dl-prev-title').textContent, 'Week 3: Spec');
  assert.match(card.querySelector('.dl-prev-meta').textContent, /^Group 4, /);
  assert.equal(card.querySelector('.dl-prev-text').textContent, 'An agent learned to circle a lagoon.');
  assert.equal(card.querySelector('.dl-prev-names').textContent, 'Ananya, Rohan and Rahul here');
  assert.ok(!card.querySelector('.dl-prev-here').hidden);
  assert.match(card.getAttribute('aria-label'), /Ananya, Rohan and Rahul here/);
});

test('the live card is updated in place: new text, nobody here, nothing written', () => {
  const card = page1([mk({ id: 'a1' })]).querySelector('.dl-prev');
  V.updatePrev(card, { main: 'A new line.' });
  assert.equal(card.querySelector('.dl-prev-text').textContent, 'A new line.');
  V.updatePrev(card, { main: '' });
  assert.equal(card.querySelector('.dl-prev-text').textContent, 'Nothing written yet');
  assert.ok(card.querySelector('.dl-prev-text').classList.contains('is-none'));
  V.updatePrev(card, { here: [] });
  assert.ok(card.querySelector('.dl-prev-here').hidden);
  V.updatePrev(card, { main: 'x'.repeat(400) });
  assert.equal(card.querySelector('.dl-prev-text').textContent.length, 280);
});

test('hostile values reach the page as text only: no element is made from a title, a group, a name or a preview', () => {
  const evil = '<img src=x onerror=alert(1)></b><script>alert(2)</script>"\'';
  const docs = [mk({ id: 'a1', title: evil, groupName: evil }), mk({ id: 'b2', title: evil, groupName: evil, groupId: 'g2', sessionStartsAt: NOW + 2 * D }), mk({ id: 'e1', title: evil, groupName: evil, sessionStartsAt: NOW - 20 * D, updatedAt: NOW - 20 * D })];
  const arranged = arrangeList(docs, me, NOW);
  const root = host(V.listPage({ arranged, previews: { a1: { main: evil } }, now: NOW, zone: 'Asia/Kolkata', here: { a1: [evil] } }));
  const tags = new Set(all(root).map((e) => e.tagName));
  for (const t of ['img', 'script', 'iframe', 'style']) assert.ok(!tags.has(t), `a ${t} element was made`);
  assert.ok(text(root).includes(evil), 'the text is there as text');
  const search = V.searchField(evil);
  assert.equal(search.querySelector('input').getAttribute('value'), evil);
  assert.ok(!all(search).some((e) => e.tagName === 'img' || e.tagName === 'script'));
  for (const a of all(root)) for (const [k, v] of a.attrs) if (k === 'href') assert.match(v, /^\/docs\/doc\?id=[A-Za-z0-9_%-]+(&mock=1&as=member)?$/);
});

test('a doc id with odd characters is encoded in the address', () => {
  assert.equal(V.docHref('a b/c?d'), '/docs/doc?id=a%20b%2Fc%3Fd&mock=1&as=member');
  globalThis.location.search = '?mock=1&as=%3Cscript%3E';
  assert.equal(V.docHref('x'), '/docs/doc?id=x&mock=1');
  globalThis.location.search = '';
  assert.equal(V.docHref('x'), '/docs/doc?id=x');
  globalThis.location.search = '?mock=1&as=member';
});

test('groups: This week with the card, Other groups, Earlier folded behind Show all; labels are quiet h2s', () => {
  const docs = [mk({ id: 'mine' }), mk({ id: 'o1', groupId: 'g2', groupName: 'Group 2', people: {}, sessionStartsAt: NOW + 2 * D })];
  for (let i = 0; i < 7; i++) docs.push(mk({ id: `e${i}`, week: i + 4, sessionStartsAt: NOW - (10 + i) * D, updatedAt: NOW - (10 + i) * D }));
  const root = page1(docs);
  const heads = all(root).filter((e) => e.classList.contains('ax-gh'));
  assert.deepEqual(heads.map((e) => e.textContent), ['This week', 'Other groups', 'Earlier']);
  assert.ok(heads.every((e) => e.tagName === 'h2'));
  const earlier = root.querySelector('[data-dl-earlier]');
  assert.equal(earlier.querySelectorAll('li').length, V.FOLD + 1, 'five rows and the Show all row');
  assert.equal(root.querySelector('[data-dl-all]').textContent, 'Show all 7');
  const open = page1(docs, { all: true });
  assert.equal(open.querySelector('[data-dl-earlier]').querySelectorAll('li').length, 7);
  assert.equal(open.querySelector('[data-dl-all]'), null);
  const searching = page1(docs, { query: 'week' });
  assert.equal(searching.querySelector('[data-dl-all]'), null, 'a search shows every match');
});

test('a row is a link with a name, one quiet line and one thing at the right end, then a chevron', () => {
  const root = page1([mk({ id: 'mine' }), mk({ id: 'o1', groupId: 'g2', groupName: 'Group 2', people: {}, title: 'Compute', sessionStartsAt: NOW + 2 * D, updatedAt: NOW - 40 * 60000 })]);
  const row = root.querySelector('.ax-row');
  const link = row.querySelector('a');
  assert.ok(link.classList.contains('ax-rowlink'));
  assert.equal(link.querySelector('b').textContent, 'Week 3: Compute');
  assert.match(link.querySelector('p').textContent, /^Group 2, \w{3} \d+, \d+:\d\d [ap]m$/);
  assert.equal(link.querySelector('.ax-end').textContent, '40 min ago');
  assert.ok(link.querySelector('svg'));
  assert.equal(all(row).filter((e) => e.tagName === 'b').length, 1, 'one name');
});

test('not open yet: no card, the row says when it opens; the rows of earlier docs say their day', () => {
  const doc = mk({ id: 'n1', notYet: true, membersFrom: NOW + 3 * D });
  const root = page1([doc, mk({ id: 'e1', sessionStartsAt: NOW - 20 * D, updatedAt: NOW - 20 * D, week: 1 })]);
  assert.equal(root.querySelector('.dl-prev'), null);
  const heads = all(root).filter((e) => e.classList.contains('ax-gh')).map((e) => e.textContent);
  assert.deepEqual(heads, ['This week', 'Earlier']);
  assert.match(root.querySelector('.ax-end').textContent, /^Opens \w{3} \d+, \d+:\d\d [ap]m$/);
  const late = root.querySelectorAll('[data-dl-earlier] .ax-end')[0];
  assert.equal(late.textContent, '', 'an earlier row has no second time');
});

test('the template is one row in its own group, for an admin only', () => {
  const tpl = { id: 't1', kind: 'template', title: 'Cohort 2 session doc', people: {}, updatedAt: NOW };
  const docs = [mk({ id: 'mine' }), tpl];
  const arranged = arrangeList(docs, me, NOW);
  const asAdmin = host(V.listPage({ arranged, previews: {}, canCreate: true, now: NOW, zone: 'Asia/Kolkata' }));
  const t = asAdmin.querySelector('.dl-tpl');
  assert.ok(t);
  assert.equal(t.querySelector('p').textContent, 'Weekly template, no copies yet');
  const withCopies = V.templateStack(tpl, { href: '/x', copies: ['G1', 'G2'] });
  assert.equal(withCopies.querySelector('p').textContent, 'Weekly template, 2 copies made');
  assert.equal(V.templateStack(tpl, { href: '/x', copies: ['G1'] }).querySelector('p').textContent, 'Weekly template, 1 copy made');
  const asOther = host(V.listPage({ arranged, previews: {}, canCreate: false, now: NOW, zone: 'Asia/Kolkata' }));
  assert.equal(asOther.querySelector('.dl-tpl'), null);
});

test('states: one title, one quiet line, at most one button; no match keeps its own wording', () => {
  const none = host(V.listPage({ arranged: arrangeList([], me, NOW), previews: {}, now: NOW, query: 'zzz' }));
  assert.equal(none.querySelector('h2').textContent, 'No doc matches that.');
  assert.equal(none.querySelector('p').textContent, 'Try another word.');
  for (const s of [
    V.emptyState({ title: 'No docs yet', text: "Your group's session doc shows here before each session.", action: { label: 'New', attrs: { 'data-dl-new': '1' } } }),
    V.emptyState({ title: 'Docs could not load', text: 'Check your connection and try again.', action: { href: '/docs', label: 'Try again' }, focus: true }),
    V.emptyState({ title: 'Sign in to open Docs', text: 'Sign in with the account you use for the cohort.', action: { href: '/signin?next=%2Fdocs', label: 'Sign in' }, focus: true }),
    V.emptyState({ title: 'No docs yet', text: 'x' }),
  ]) {
    assert.equal(all(s).filter((e) => /^h[12]$/.test(e.tagName)).length, 1);
    assert.equal(all(s).filter((e) => e.tagName === 'p').length, 1);
    assert.ok(all(s).filter((e) => e.tagName === 'a' || e.tagName === 'button').length <= 1);
    assert.ok(s.classList.contains('suite-empty'));
  }
  const err = V.emptyState({ title: 't', text: 'x', action: { href: '/docs', label: 'Try again' }, focus: true });
  assert.equal(err.querySelector('h1').getAttribute('tabindex'), '-1', 'the focus moves to the title');
  assert.equal(V.emptyState({ title: 't', text: 'x' }).querySelector('h1').getAttribute('tabindex'), null);
});

test('loading: skeleton shapes of the list, busy, no "Loading" words shown', () => {
  const s = V.listLoading();
  assert.equal(s.getAttribute('aria-busy'), 'true');
  assert.ok(s.querySelector('.dl-skel-card'));
  assert.equal(s.querySelectorAll('.suite-skel-row').length, 4);
  assert.ok(!/loading/i.test(s.textContent));
});

test('the search field and the one main button of the toolbar', () => {
  const f = V.searchField('abc');
  assert.equal(f.querySelector('input').getAttribute('type'), 'search');
  assert.equal(f.querySelector('input').getAttribute('aria-label'), 'Search docs');
  assert.ok(f.querySelector('svg'));
  const b = V.newButton();
  assert.equal(b.textContent, 'New');
  assert.ok(b.classList.contains('p-button-primary'));
  assert.equal(b.getAttribute('aria-haspopup'), 'dialog');
});

test('every class and id the client queries exists in the view; the page has the mount point', () => {
  const wanted = new Set();
  for (const c of client.matchAll(/[.#]?(dl-[\w-]+)|(data-dl-[\w-]+)/g)) wanted.add(c[1] || c[2]);
  assert.ok(wanted.size >= 6, [...wanted].join(' '));
  for (const w of wanted) {
    if (['dl-bar', 'dl-results'].includes(w)) continue; // made by the client itself, checked below
    assert.ok(view.includes(w), `${w} is queried by the client but not drawn by the view`);
  }
  assert.match(client, /class: 'dl-bar', id: 'dl-bar'/);
  assert.match(client, /class: 'dl-results', id: 'dl-results'/);
  assert.match(page, /id="dl-root"/);
  assert.match(page, /who="either"/);
  assert.match(page, /suite="docs"/);
  assert.match(page, /active="apps"/);
  assert.match(page, /back="\/"/);
  assert.doesNotMatch(page, /DocsPage|Bare/, 'the list leaves the old page wrapper');
});

test('the client: waits for the frame, never writes markup, no dark mode, no old theme code, no sheet scrim', () => {
  assert.match(client, /await frameReady\(\)/);
  assert.doesNotMatch(client, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  assert.doesNotMatch(client, /theme\(|prefers-color-scheme|data-theme|sheets\(|scrim/);
  assert.doesNotMatch(view, /innerHTML|outerHTML|insertAdjacentHTML/);
  assert.doesNotMatch(view + client, /\.style\b|style:|setAttribute\('style'|<style/, 'no inline style');
  assert.doesNotMatch(view, /appIcon|statePage|\bicon\(/, 'no old app icon, state page or fixed artwork');
});

test('the sample: a member or a facilitator sees only their own group; an admin sees all, with the template', async () => {
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
  const { mockApi } = await import('./docs.mock.js');
  const run = async (as, state) => {
    const api = mockApi(new URLSearchParams(`mock=1&as=${as}${state ? `&state=${state}` : ''}`));
    return (await api.listDocs()).map((d) => d.id);
  };
  const member = await run('member');
  assert.deepEqual(member.sort(), ['n_brief', 's_g4w1', 's_g4w2', 's_g4w3']); // n_brief: a general doc shared with this member (M16)
  assert.deepEqual((await run('facilitator')).sort(), ['n_brief', 'n_meet', 's_g4w1', 's_g4w2', 's_g4w3']); // two general docs shared with the facilitator
  const admin = await run('admin');
  assert.equal(admin.length, 10);
  assert.ok(admin.includes('t1'));
  assert.deepEqual(await run('admin', 'empty'), []);
  assert.equal(mockApi(new URLSearchParams('mock=1&state=signedout')).signedOut, true);
  assert.equal(!!mockApi(new URLSearchParams('mock=1')).signedOut, false);
  // the rule is the real one: nobody sees a doc the model says they may not
  const api = mockApi(new URLSearchParams('mock=1&as=member'));
  for (const d of await api.listDocs()) assert.ok(powers(d, api.me, Date.now()).see);
});

test('the sample names groups by letter, as Today, People and Groups do, never by number (U32)', async () => {
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
  const { mockApi } = await import('./docs.mock.js');
  const docs = await mockApi(new URLSearchParams('mock=1&as=admin')).listDocs();
  const named = docs.filter((d) => d.groupName);
  assert.ok(named.length >= 5);
  for (const d of named) assert.match(d.groupName, /^Group [A-Z]$/, d.id);
  // the page writes what the data says: no group label is made up from a number in the Docs code
  for (const f of ['docs.view.doc.js', 'docs.view.list.js', 'docs.sessions.client.js', 'docs.model.js']) assert.doesNotMatch(readFileSync(new URL(f, import.meta.url), 'utf8'), /Group \d|`Group \$\{/, f);
});

// ---------- style rules for docs.list.css ----------

test('css: light only, our fonts, no italic, no dash, no style tag', () => {
  assert.doesNotMatch(css, /prefers-color-scheme|data-theme|color-scheme\s*:\s*dark|theme-color/);
  for (const m of css.matchAll(/font-family\s*:\s*([^;}]+)/g)) assert.match(m[1].trim(), /^var\(--(f|dl-serif)\)$/);
  for (const m of css.matchAll(/(?<![\w-])font\s*:\s*([^;}]+)/g)) if (!/inherit/.test(m[1])) assert.match(m[1], /var\(--(f|dl-serif)\)\s*$/, m[0]);
  assert.doesNotMatch(css, /font-style\s*:\s*(italic|oblique)/i);
  assert.match(css, /font-synthesis\s*:\s*none/);
  for (const f of ['docs.list.css', 'docs.view.list.js', 'docs.list.client.js', 'docs.sheet.client.js', 'docs.mock.js', '../pages/docs.astro', 'docs.list.views.test.mjs', 'docs.list.sheet.test.mjs', '../../../../docs/build/ADMIN-V3-DOCS-STEP7-PLAN.md']) assert.ok(!DASH.test(read(f)), `${f} has a dash`);
  assert.doesNotMatch(css, /<style|!important/);
});

test('css: sizes 12, 14, 16 (a field on touch) or 24; weights 400, 500, 700; the serif only on the card text', () => {
  const OK = [12, 14, 16, 24];
  for (const m of css.matchAll(/font-size\s*:\s*([\d.]+)px/g)) assert.ok(OK.includes(Number(m[1])), m[0]);
  for (const m of css.matchAll(/(?<![\w-])font\s*:\s*(\d+)\s+(\d+)px/g)) {
    assert.ok(['400', '500', '700'].includes(m[1]), m[0]);
    assert.ok(OK.includes(Number(m[2])), m[0]);
  }
  for (const m of css.matchAll(/font-weight\s*:\s*(\d+)/g)) assert.ok(['400', '500', '700'].includes(m[1]));
  const serif = css.split('}').filter((r) => /var\(--dl-serif\)/.test(r) && !/--dl-serif\s*:/.test(r));
  assert.equal(serif.length, 1);
  assert.match(serif[0], /\.dl-prev-text/);
});

test('css: colours are the allowed ones; crimson is not set here at all (the main button is the Admin and the frame\'s)', () => {
  const ALLOWED = ['#1D1D1F', '#515154', '#8A8A8F', '#F5F5F7', '#FFFFFF', '#ECECEF', '#DADADF', '#E2E2E6'];
  for (const m of css.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) assert.ok(ALLOWED.includes(m[0].toUpperCase()), m[0]);
  for (const m of css.matchAll(/rgba?\(([^)]*)\)/g)) assert.match(m[1].replace(/\s/g, ''), /^(0,0,0|255,255,255),[\d.]+$/, m[0]);
  assert.doesNotMatch(css, /#9B1C2E|--aisin|crimson/i);
  assert.doesNotMatch(css, /(?<![\w-])(red|green|blue|yellow|orange|purple|pink|teal|gold|cyan)(?![\w-])/i);
  // crimson on a screen: the one filled button (the Admin's p-button-primary): New in the toolbar, or the one in an empty state
  assert.equal([...view.matchAll(/p-button-primary/g)].length, 1);
  assert.equal([...view.matchAll(/suite-btn is-main/g)].length, 3, 'the empty state button, Make docs, and nothing else');
});

test('css: every class is this page\'s, the Admin\'s or the frame\'s; no bare brand.css class; widths 1000 and 760 only', () => {
  const BARE = ['btn', 'wrap', 'meta', 'cap', 'glass', 'input', 'textarea', 'empty', 'sheet', 'scrim', 'toast'];
  for (const m of css.replace(/\{[^}]*\}/g, '{}').matchAll(/\.([A-Za-z][\w-]*)/g)) {
    assert.ok(!BARE.includes(m[1]), `bare class .${m[1]}`);
    assert.match(m[1], /^(dl-|ax-|p-|suite-|is-)|^(dl|vh)$/, `.${m[1]}`);
  }
  for (const m of css.matchAll(/@(media|container)\b([^{]*)\{/g)) for (const w of m[2].matchAll(/(max|min)-width\s*:\s*([\d.]+)px/g)) assert.ok([760, 1000].includes(Number(w[2])), m[0]);
  assert.doesNotMatch(css, /1040px/);
  for (const c of classes(page1([mk({ id: 'a' })]))) assert.match(c, /^(dl-|ax-|p-|suite-|is-)/, `class ${c} in the view`);
});

test('css: spacing is on the 4px step (2px half steps, hairlines and the skeleton height allowed)', () => {
  for (const m of css.matchAll(/(?:margin|padding|gap|margin-\w+|padding-\w+|height|min-height)\s*:\s*([^;}]+)/g)) {
    const v = m[1].replace(/calc\([^)]*\)|var\([^)]*\)/g, '');
    for (const n of v.matchAll(/(-?[\d.]+)px/g)) {
      const px = Math.abs(Number(n[1]));
      assert.ok(px === 0 || px % 4 === 0 || px === 2 || px <= 1, `${m[0]}`);
    }
  }
});
