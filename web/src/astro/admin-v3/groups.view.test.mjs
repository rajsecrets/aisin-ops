// The new Admin (v3), the Apple look: Groups. Draws the sample board from admin v2's groups mock, says each group's
// class in words, escapes every value, keeps the hooks admin-v3/groups.client.js wires to, and has no em or en dashes.
//   node --test src/astro/admin-v3/groups.view.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { esc } from '../../static/esc.js';
import { mockApi, mockData } from '../admin-v2/groups.mock.js';
import { moveMember } from '../admin-v2/groups.model.js';
import * as V from './groups.view.js';

V.useEscape(esc);
const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`); // en and em dash, by code so this file has none
const NOW = Date.parse('2026-11-18T10:00:00Z');
async function sample(state = '', me = null) {
  const d = mockData({ now: NOW, state });
  const data = await mockApi(d).load({ cohortId: d.cohort.id });
  data.me = me || d.me;
  return data;
}

test('Groups: a card per group, its class time in ink, one line with facilitator, track, people and status', async () => {
  const data = await sample();
  const vm = V.groupsVm(data, { groups: data.groups });
  const html = V.renderGroups(vm);
  assert.equal((html.match(/class="ax-group ax-gcard/g) || []).length, data.groups.length);
  assert.match(html, /<h2 id="gc0"><button type="button" class="ax-gc-open" data-row="[^"]+" data-ctx="group" aria-haspopup="dialog">Group A<\/button><\/h2><span>\w{3} \d{1,2}:\d\d( am| pm)? to \d{1,2}:\d\d (am|pm)<\/span>/);
  assert.doesNotMatch(html, /<span>[^<]* IST<\/span>/); // the zone is said once, in the line beside the title
  for (const c of vm.cards) assert.match(c.lead, /^.+, (Technical|Governance), \d+ (people|person), (suggested|published|too small|too big)$/);
  assert.match(vm.sub, /, times in IST$/);
  assert.doesNotMatch(html, /Times are/);
  assert.match(html, /Drag a person to another group, or right-click their name and choose Move to\./);
});

test('Groups: every person of a group is shown, with no "n more" fold', async () => {
  const data = await sample();
  const vm = V.groupsVm(data, { groups: data.groups });
  const html = V.renderGroups(vm);
  for (const c of vm.cards) {
    const card = html.split('data-group=').find((y) => y.startsWith(`"${c.id}"`));
    assert.equal((card.match(/data-uid=/g) || []).length, c.members.length);
  }
  assert.doesNotMatch(html, /data-more=|\d+ more|Show fewer/);
});

test('Groups: the toolbar says how many are placed and offers Suggest again as a glass button', async () => {
  const data = await sample();
  const vm = V.groupsVm(data, { groups: data.groups });
  const placed = data.groups.reduce((n, g) => n + g.memberUids.length, 0);
  assert.ok(vm.sub.startsWith(`${placed} people placed, `));
  assert.match(vm.sub, /, (nobody waiting|\d+ waiting), times in IST$/);
  assert.match(V.barHtml(vm), /class="p-toolbar-group ax-gp-tools"><button type="button" class="p-toolbar-btn p-toolbar-text-btn" data-suggest>Suggest again/);
  assert.equal(V.subWords(70, 0), '70 people placed, nobody waiting');
  assert.equal(V.subWords(1, 3), '1 person placed, 3 waiting');
});

test('Groups: a person who is not free for a class is crimson, shown first, in words', async () => {
  const data = await sample('clashes');
  const vm = V.groupsVm(data, { groups: data.groups });
  const flagged = vm.cards.flatMap((c) => c.members.filter((m) => m.missed));
  assert.ok(flagged.length > 0);
  const html = V.renderGroups(vm);
  assert.match(html, /class="ax-m flag"[^>]*>.*?misses class(es)? \d/);
  for (const c of vm.cards) if (c.members.some((m) => m.missed)) assert.ok(c.members[0].missed);
  assert.equal(V.missWords([3]), 'misses class 3');
  assert.equal(V.missWords([2, 4, 5]), 'misses classes 2, 4 and 5');
});

test('Groups: Move to lists the other groups of the same track, with the hooks the client reads', async () => {
  const data = await sample();
  const a = data.groups.find((g) => g.trackId === 'tech');
  const uid = a.memberUids[0];
  const vm = V.groupsVm(data, { groups: data.groups }, { menu: uid });
  const html = V.renderGroups(vm);
  assert.match(html, new RegExp(`data-uid="${uid}" data-ctx="member" draggable="true" aria-expanded="true"`));
  const tos = [...html.matchAll(/data-to="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(tos.sort(), data.groups.filter((g) => g.trackId === 'tech' && g.id !== a.id).map((g) => g.id).sort());
  assert.match(html, /data-menu-close/);
  // and the move it starts is admin v2's rule
  const res = moveMember({ groups: data.groups }, uid, tos[0], data.people);
  assert.ok(res.board.groups.find((g) => g.id === tos[0]).memberUids.includes(uid));
});

test('Groups: every name opens the person, every group name opens its peek (audit 25 Nov: nothing was clickable)', async () => {
  const data = await sample('published');
  const vm = V.groupsVm(data, { groups: data.groups }, { mock: true, cohortId: 'c1' });
  const html = V.renderGroups(vm);
  const names = data.groups.reduce((n, g) => n + g.memberUids.length, 0);
  assert.equal((html.match(/<a class="ax-m[^"]*" href="\/admin-v3\/people\?cohort=c1&amp;mock=1#person-[^"]+" data-person=/g) || []).length, names);
  assert.equal((html.match(/<section[^>]*data-ctx="group"/g) || []).length, data.groups.length);
  assert.equal((html.match(/class="ax-gc-open" data-row=/g) || []).length, data.groups.length);
  const pk = V.peekHtml(vm, data.groups[0].id);
  assert.match(pk, /<h2 id="ax-gpk-h" tabindex="-1">Group A<\/h2>/);
  assert.equal((pk.match(/data-person=/g) || []).length, data.groups[0].memberUids.length);
  assert.match(pk, /href="\/admin-v3\/sessions\?mock=1">Open the class</);
  assert.equal(V.personHref('u 1', {}), '/admin-v3/people#person-u%201');
  const src = readFileSync(new URL('./groups.client.js', import.meta.url), 'utf8');
  assert.match(src, /bindLinkMenu\(root, '\[data-ctx="member"\]'/);
  assert.match(src, /label: 'Move to another group'/);
  assert.match(src, /label: 'Copy group name'/);
});

test('Groups: someone without the Groups power only looks', async () => {
  const data = await sample('', { uid: 'v', name: 'Viewer', zone: 'Asia/Kolkata', admin: false, powers: ['people'] });
  const vm = V.groupsVm(data, { groups: data.groups });
  const html = V.renderGroups(vm);
  assert.doesNotMatch(html, /data-uid=|draggable|Drag a person/);
  assert.equal(V.barHtml(vm), '');
});

test('Groups: published groups do not move; no groups says so', async () => {
  const pub = await sample('published');
  const html = V.renderGroups(V.groupsVm(pub, { groups: pub.groups }));
  assert.doesNotMatch(html, /, published</, "a published group is the normal case and says nothing");
  const empty = await sample('empty');
  assert.match(V.renderGroups(V.groupsVm(empty, { groups: empty.groups })), /No groups yet/);
});

test('Groups: every value is escaped', async () => {
  const data = await sample();
  data.groups[0] = { ...data.groups[0], name: '<img src=x onerror=alert(1)>', id: '"><script>' };
  const p = data.people.find((x) => x.uid === data.groups[0].memberUids[0]);
  p.name = '<b>Bad</b> Name';
  const html = V.renderGroups(V.groupsVm(data, { groups: data.groups }, { msg: '<i>m</i>' }));
  assert.doesNotMatch(html, /<img src=x|<script>|<b>Bad|<i>m<\/i>/);
  assert.match(V.renderMessage('<b>x</b>'), /&lt;b&gt;x/);
});

test('No em or en dashes in anything drawn or written', async () => {
  const data = await sample('clashes');
  const vm = V.groupsVm(data, { groups: data.groups }, { menu: data.groups[0].memberUids[0] });
  const all = V.renderGroups(vm) + V.barHtml(vm) + V.renderLoading() + V.renderMessage('x');
  assert.doesNotMatch(all, DASHES);
  for (const f of ['groups.view.js', 'groups.client.js', 'groups.astro', 'groups.css', 'groups.view.test.mjs', '../pages/admin-v3/groups.astro']) {
    assert.doesNotMatch(readFileSync(new URL(f, import.meta.url), 'utf8'), DASHES, f);
  }
});

test('A move can be undone: the toast offers Undo, and Undo moves the person back (not a second Undo)', async () => {
  const src = readFileSync(new URL('./groups.client.js', import.meta.url), 'utf8');
  assert.match(src, /import \{ makeSheet, makeToast \} from '\.\/sessions\.kit\.js';/); // the sheet is the confirm of Publish groups
  assert.match(src, /toast\.show\(text, back \|\| !fromId \? \{\} : \{ seconds: 10, undo: \(\) => move\(uid, fromId, \{ back: true \}\) \}\);/);
  assert.match(src, /memberUids\?\.includes\(uid\)/);
  assert.match(src, /is back in \$\{names\(\)\.get\(toGroupId\)\}\./);
  assert.match(readFileSync(new URL('./groups.astro', import.meta.url), 'utf8'), /sessions\.kit\.css/, 'the toast styles are loaded');
  // the same rules decide the way back: a person moved and moved back is where they started
  const data = await sample();
  const board = { groups: data.groups };
  const p = data.groups[0].memberUids[0];
  const there = moveMember(board, p, data.groups[1].id, data.people);
  assert.ok(!there.error, String(there.error));
  const back = moveMember(there.board, p, data.groups[0].id, data.people);
  assert.ok(!back.error, String(back.error));
  assert.deepEqual(back.board.groups.find((g) => g.id === data.groups[0].id).memberUids.slice().sort(), data.groups[0].memberUids.slice().sort());
});

test('Drag and drop: only a name dragged on this page moves; text dragged in from outside is ignored', () => {
  const dt = (data) => ({ types: Object.keys(data), getData: (t) => data[t] ?? '' });
  assert.equal(V.DRAG_TYPE, 'application/x-aisin-uid');
  assert.equal(V.dropUid(dt({ [V.DRAG_TYPE]: 'u1' }), 'u1'), 'u1');
  assert.equal(V.dropUid(dt({ 'text/plain': 'u1' }), 'u1'), '', 'plain text from outside');
  assert.equal(V.dropUid(dt({ [V.DRAG_TYPE]: 'u1' }), ''), '', 'no drag started on this page');
  assert.equal(V.dropUid(dt({ [V.DRAG_TYPE]: 'u2' }), 'u1'), '', 'a different person than the one dragged');
  assert.equal(V.dropUid(null, 'u1'), '');
  const src = readFileSync(new URL("./groups.client.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /getData\('text\/plain'\)/, 'the client never reads plain text from a drop');
  assert.match(src, /dropUid\(e\.dataTransfer, dragging\)/);
});

test('Groups on a phone (mockups/m27-phone-declutter/groups.html): the large title, waiting first, a wall of faces per group, a tap opens Move to', async () => {
  const data = await sample();
  const vm = V.groupsVm(data, { groups: data.groups });
  const html = V.renderGroups(vm);
  const ph = V.phoneHtml(vm);
  assert.ok(html.includes(ph), 'the page draws the phone block beside the cards');
  assert.match(ph, /^<div class="ax-gp-ph"><h1 class="ax-gp-plt">Groups<\/h1><p class="ax-gp-sub">[^<]+, times in IST<\/p>/);
  assert.doesNotMatch(ph, /data-uid=|data-group=/, 'the desktop hooks are not repeated');
  // waiting first, in crimson words, with Place at the end
  assert.ok(vm.waiting.length > 0, 'the suggested sample leaves people waiting');
  assert.match(ph, new RegExp(`<p class="ax-gp-psh ax-gp-pwait"><span>Waiting<b>${vm.waiting.length}</b></span></p>`));
  assert.equal((ph.match(/<span class="ax-gp-pe">Place<\/span>/g) || []).length, vm.waiting.length);
  assert.ok(ph.indexOf('ax-gp-pwait') < ph.indexOf('ax-gp-pg'), 'waiting before the groups');
  // a wall per group: every member a face button with the first name, the group's line once
  for (const c of vm.cards) {
    const sec = ph.split('<section class="ax-gp-pg"').find((s) => s.startsWith(` aria-label="${c.name}"`));
    assert.ok(sec, c.name);
    assert.equal((sec.match(/class="ax-gp-pf/g) || []).length, c.members.length);
    assert.ok(sec.includes(`">${c.time}, ${c.track}, `), 'the time, the track, then who facilitates');
    assert.match(sec, /<i class="ax-gp-td (w|t)" aria-hidden="true"><\/i>/, 'the track tint: wine or teal');
  }
  assert.match(ph, /<img class="avatar pt-face"[^>]*width="56"/, 'faces at 56');
  // Move to: the other groups of the track that take changes, then the person's page
  const c = vm.cards.find((x) => x.movable && x.members.length);
  const m = c.members[0];
  const sh = V.phoneSheetHtml(vm, m.uid);
  assert.equal(sh.title, `Move ${m.short}`);
  assert.match(sh.html, new RegExp(`Now in ${c.name}`));
  const others = vm.cards.filter((x) => x.trackId === c.trackId && x !== c && x.movable);
  assert.equal((sh.html.match(/data-pto="/g) || []).length, others.length);
  assert.match(sh.html, /href="\/admin-v3\/people[^"]*#person-/);
  const w = V.phoneSheetHtml(vm, vm.waiting[0].uid);
  assert.equal(w.title, `Place ${vm.waiting[0].short}`);
  assert.match(w.html, /Not in a group yet/);
  assert.equal(V.phoneSheetHtml(vm, 'nobody'), null);
  // a moved person lands in the wall of the group they went to
  const to = others[0];
  if (to) {
    const res = moveMember({ groups: data.groups }, m.uid, to.id, data.people);
    const after = V.phoneHtml(V.groupsVm(data, res.board));
    const sec = after.split('<section class="ax-gp-pg"').find((s) => s.startsWith(` aria-label="${to.name}"`));
    assert.match(sec, new RegExp(`data-pface="${m.uid}"`));
  }
  assert.doesNotMatch(ph + sh.html, DASHES);
  const css = readFileSync(new URL('./groups.css', import.meta.url), 'utf8');
  assert.match(css, /\.ax-gp-ph, \.ax-gp-phone \{ display: none; \}\n@media \(max-width: 760px\)/, 'only on a phone');
  assert.match(css, /\.ax-gp-fw \{ display: grid; grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/, 'four to a row');
  assert.match(css, /\.ax-gp-pf \{[^}]*min-height: 44px/);
  assert.match(css, /#5A1A2A/);
  assert.match(css, /#123B3D/);
});

test('Groups on a phone, published: a face opens its page, and the sheet says where changes are made', async () => {
  const data = await sample('published');
  const vm = V.groupsVm(data, { groups: data.groups });
  const c = vm.cards.find((x) => x.members.length);
  const sh = V.phoneSheetHtml(vm, c.members[0].uid);
  assert.doesNotMatch(sh.html, /data-pto=/);
  assert.match(sh.html, /These groups are published\. Changes now are switches and placements, on the People page\./);
  assert.match(sh.html, /Open [^<]+&#39;s page/);
});
