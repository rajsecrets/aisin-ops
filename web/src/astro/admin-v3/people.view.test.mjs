// The new Admin (v3), People and one person: draws the sample from the real server handlers (admin-v2/people.mock.js),
// escapes every value, keeps the hooks the shared client reads, shows nothing without the People view power, uses
// crimson only for what needs you, says "class" and no guessed gender, and has no em or en dashes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { mockBackend } from '../admin-v2/people.mock.js';
import { esc } from '../../static/esc.js';
import * as V from './people.view.js';

V.useEscape(esc);
const ZONE = 'Asia/Kolkata';
const COHORT = 'mock-cohort-2';

async function list(as = 'owner', over = {}) {
  const api = mockBackend({ as });
  const r = await api.listPeople({ cohortId: COHORT, tab: 'participants', limit: 25, ...over });
  return { api, vm: { ...r, tab: over.tab || 'participants', filter: null, q: '', total: r.counts?.[over.tab || 'participants'] ?? null, pageSize: 25 } };
}
async function storyOf(pred, as = 'owner') {
  const { api, vm } = await list(as);
  const p = vm.items.find(pred) || vm.items[0];
  return api.personStory({ cohortId: COHORT, uid: p.uid });
}

test('People: one table with Name, Group and Classes, a row per person linking to their page', async () => {
  const { vm } = await list();
  const html = V.renderList(vm);
  // the last column has no heading: it holds a standing word only on the rows that are not normal
  // each header with the kit table's field icon before its name, as Applications and Decisions (U44)
  const fi = '<svg class="pt-fi"[^>]*>.*?</svg>';
  assert.match(html, new RegExp(`<span>${fi}Name</span><span>${fi}Group</span><span>${fi}Classes</span><span>${fi}Status</span></span></li>`));
  assert.equal((html.match(/class="pv-tr" href="#person-/g) || []).length, vm.items.length);
  assert.equal((html.match(/data-person="/g) || []).length, vm.items.length);
  assert.match(html, /class="pv-dots" role="img" aria-label="Class 1: /);
  // no legend under the table: each dot says what it is
  assert.doesNotMatch(html, /A filled dot/);
  assert.match(html, /<i class="y" title="Class 1: attended \(feedback sent\)"><\/i>/);
  // a normal row says nothing; only the rows that are not normal carry a word
  const odd = vm.items.filter((p) => !['onTrack', 'eligible'].includes(p.cert));
  assert.ok(odd.length > 0 && odd.length < vm.items.length);
  assert.equal((html.match(/<\/span><span><\/span><\/a><\/li>/g) || []).length, vm.items.length - odd.length);
  assert.doesNotMatch(html, /On track/);
  // the count is in the tab; the line under the table shows only while there is more to load
  assert.match(html, new RegExp(`<span role="status">Loading everyone, 25 of ${vm.counts.participants}</span>`));
  assert.doesNotMatch(html, /Show d+ more|data-more/, "everyone is shown, never a Show more button");
  assert.doesNotMatch(V.renderList({ ...vm, next: null }), /data-more|pv-foot/);
  assert.equal((html.match(/<li class="pp-li">/g) || []).length, vm.items.length, 'Show more moves the keyboard to the first new .pp-li');
  // choosing people: a box on each row and one for everyone shown
  const picking = V.renderList({ ...vm, selecting: true, picked: new Map([[vm.items[0].uid, vm.items[0].name]]) });
  assert.equal((picking.match(/data-pick="/g) || []).length, vm.items.length);
  assert.equal((picking.match(/data-pick="[^"]*" checked/g) || []).length, 1);
  assert.match(picking, /<input type="checkbox" data-pick-all>/);
  assert.doesNotMatch(html, /data-pick/);
});

test('People: the tabs for the toolbar carry the counts and data-tab the client reads', async () => {
  const { vm } = await list();
  const seg = V.segHtml(vm);
  assert.match(seg, new RegExp(`data-tab="participants" aria-pressed="true">Participants ${vm.counts.participants}<`));
  assert.match(seg, /data-tab="facilitators" aria-pressed="false">Facilitators \d+</);
  assert.match(seg, /data-tab="waitlist" aria-pressed="false">Waitlist</);
  // the Waitlist says its number like the other two once the client knows it (U44)
  assert.match(V.segHtml({ ...vm, counts: { ...vm.counts, waitlist: 9 } }), /data-tab="waitlist" aria-pressed="false">Waitlist 9</);
  assert.deepEqual([...seg.matchAll(/data-tab="([a-z]+)"/g)].map((x) => x[1]), ['participants', 'facilitators', 'waitlist']);
  // the page takes the list's HTML as its one input and keeps the [data-body] the client fills
  assert.match(V.renderPage('<p>x</p>'), /<div data-body><p>x<\/p><\/div>/);
  assert.match(V.renderPage(), /<h1 class="vh" tabindex="-1">People<\/h1><div data-body><\/div>/);
  // the toolbar's frame: a place for the tabs, the search field with what was typed (escaped), a place for the buttons
  const bar = V.barShell('a"<b>');
  assert.match(bar, /^<span data-slot="seg"><\/span>/);
  assert.match(bar, /<form class="pt-search pv-search" role="search" data-search>/, 'the kit search field (ui/search.js)');
  assert.match(bar, /<input type="search" id="pv-q" name="q" value="a&quot;&lt;b&gt;" placeholder="Search" aria-label="Search people by name or email"/);
  assert.match(bar, /<span class="pv-acts" data-slot="acts"><\/span>/);
});

test('People: facilitators show their groups and status, no class dots', async () => {
  const { vm } = await list('owner', { tab: 'facilitators' });
  const html = V.renderList(vm);
  assert.match(html, /<\/svg>Groups<\/span><span><\/span><span><svg class="pt-fi"/);
  assert.doesNotMatch(html, /pv-dots/);
});

test('Standing: Cannot finish in crimson, warnings in ink, a normal state says nothing', () => {
  assert.equal(V.standingHtml({ role: 'participant', cert: 'outOfReach' }), '<span class="pv-need">Cannot finish</span>');
  assert.equal(V.standingHtml({ role: 'participant', cert: 'atRisk' }), '<span class="pv-warn">One miss left</span>');
  // "On track" is not printed on every row: a normal row gets an empty cell (the table keeps its four columns)
  for (const cert of ['onTrack', 'eligible', undefined]) assert.equal(V.standingHtml({ role: 'participant', cert }), '<span></span>');
  for (const status of ['Active', 'Assigned', 'Pool', '']) assert.equal(V.standingHtml({ role: 'facilitator', status }), '<span></span>');
  assert.match(V.standingHtml({ role: 'facilitator', status: '<b>x</b>' }), /^<span>[^<]*&lt;b&gt;x&lt;\/b&gt;[^<]*<\/span>$/);
  // crimson only for what needs the team; a warning is ink, never orange, amber or green
  const css = readFileSync(new URL('./people.css', import.meta.url), 'utf8');
  assert.match(css, /\.pv-need \{ color: var\(--aisin\);/);
  assert.match(css, /\.pv-warn \{ color: var\(--ax-label\);/);
  assert.doesNotMatch(css, /orange|amber|green/i);
});

test('Dots: filled, missed with a line, open now, not held, still to come', () => {
  const html = V.dotsHtml(['attended', 'missed', 'open', 'notHeld', 'notYet']);
  assert.match(html, /<i class="y"[^>]*><\/i><i class="x"[^>]*><\/i><i class="now"[^>]*><\/i><i class="dash"[^>]*><\/i><i class=""/);
  assert.match(html, /aria-label="Class 1: attended \(feedback sent\)\. Class 2: missed\./);
});

test('Person: hero, Course, Attendance and History, as drawn', async () => {
  const story = await storyOf((p) => p.groupName && p.cells?.some((c) => c === 'attended'));
  const html = V.renderPersonPage(story, ZONE);
  assert.match(html, /class="avatar pt-face pv-avatar"[^>]*data-avatar-seed="/, "a face, never initials");
  assert.doesNotMatch(html, /class="pv-avatar" aria-hidden="true">[A-Z?]{1,2}</);
  assert.match(html, new RegExp(`<h1 tabindex="-1">${story.person.name}</h1><p class="ax-lead">Participant in Cohort 2</p>`));
  for (const h of ['Course', 'Attendance', 'History']) assert.match(html, new RegExp(`<h2 class="ax-gh">${h}</h2>`));
  assert.match(html, /<b>Group<\/b><span class="ax-end">Group [A-Z], (Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2}:\d\d (am|pm) IST/);
  assert.match(html, /href="\/admin-v3\/groups\?cohort=mock-cohort-2"/); // the new Admin's Groups, which reads ?cohort=
  assert.match(html, /<b>Track<\/b>/);
  assert.match(html, /<b>(Came to|Missed) \d+ of \d+ class(es)?<\/b>/);
  assert.doesNotMatch(html, /class="ax-t"/, 'plain upcoming times are ink, not crimson');
});

test('Person: the toolbar has Back, and Write to only with the People power', async () => {
  const story = await storyOf(() => true);
  const bar = V.personBar(story);
  assert.match(bar, /<a class="pv-back" href="#" data-back>/);
  // Write to <first name> is the one main button; it opens the new Admin's own sheet (data-act), not a mail app
  assert.equal(story.can.contact, true);
  assert.match(bar, new RegExp(`<button type="button" class="p-button p-button-primary pv-btn" data-act="write">Write to ${story.person.name.split(' ')[0]}</button>`));
  assert.equal((bar.match(/p-button-primary/g) || []).length, 1);
  assert.doesNotMatch(bar, /mailto:/);
  // the rest is behind one "more" button, named for the person
  assert.match(bar, new RegExp(`data-menu="person" aria-haspopup="menu" aria-expanded="false" aria-label="More for ${story.person.name}"`));
  const menu = V.personMenu(story);
  assert.match(menu, /role="menuitem" data-act="correct"><span>Correct a mark</);
  const links = [...menu.matchAll(/<a class="pv-mi" role="menuitem" href="([^"]*)">/g)].map((x) => x[1]);
  assert.equal(links.length, 2); // Move group and Next cohort
  for (const h of links) assert.match(h, /^\/admin-v3\/groups\?cohort=mock-cohort-2#(move|next-cohort)-/);
  // the address is one row of Course, a mailto only for a plain address, only with the People power
  const page = V.renderPersonPage(story, ZONE);
  assert.match(page, new RegExp(`<a class="ax-rowlink" href="mailto:${story.person.email}" data-ctx="row" data-email="${story.person.email}"><b>Email</b>`));
  const op = await storyOf(() => true, 'operator');
  const noPower = { ...op, can: { ...op.can, contact: false } };
  assert.doesNotMatch(V.personBar(noPower) + V.renderPersonPage(noPower, ZONE), /mailto:|data-act="write"/);
  assert.doesNotMatch(V.personBar(null), /mailto:|data-act="write"|data-menu/);
  assert.equal(V.personMenu({ ...story, can: {} }), '');
  assert.doesNotMatch(V.personBar({ ...story, can: {} }), /pv-acts/);
});

test('Privacy: without the People view power, no names and no rows, only the access line', async () => {
  const api = mockBackend({ as: 'locked' });
  const err = await api.listPeople({ cohortId: COHORT, tab: 'participants' }).catch((e) => e);
  const html = V.renderFailure(err);
  assert.match(html, /Ask an admin for People access\./);
  assert.doesNotMatch(html, /data-person|pv-tr/);
  assert.match(V.renderPersonFailure(err), /Ask an admin for People access\./);
});

test('Escaping: names, groups, history and links never break out', async () => {
  const { vm } = await list();
  vm.items[0] = { ...vm.items[0], name: '<img src=x onerror=alert(1)>', groupName: '<b>g</b>', uid: 'a"b', initials: '<i>' };
  const html = V.renderList(vm);
  assert.doesNotMatch(html, /<img src=x|<b>g<\/b>|data-person="a"b"/);
  const story = await storyOf(() => true);
  story.person = { ...story.person, name: '<script>x</script>', trackName: '<u>t</u>', email: 'x@y.z" onclick="x' };
  story.cohort = { ...story.cohort, name: '<i>c</i>' };
  story.timeline.items = [{ id: 'e', at: Date.now(), type: 'member.removed', actorUid: 'system', reason: '<svg onload=x>' }];
  const page = V.renderPersonPage(story, ZONE) + V.personBar(story);
  assert.doesNotMatch(page, /<script>|<u>t<\/u>|<i>c<\/i>|<svg onload|onclick="x/);
  assert.equal(V.safeHref('javascript:alert(1)'), '#');
  assert.equal(V.safeHref('//evil.example'), '#');
  assert.equal(V.mailHref('a@b.co?bcc=x@y.z'), '#');
  assert.equal(V.mailHref('a@b.co'), 'mailto:a@b.co');
});

test('Words: class not session, a name not a pronoun', () => {
  assert.equal(V.classWords('Session 2: missed. Weekly session email sent'), 'Class 2: missed. Weekly class email sent');
  const sum = { done: 0, misses: 2, soft: 0, of: 6, maxMissed: 1, left: 4, spare: -1, cert: 'outOfReach' };
  assert.equal(V.attendanceTitle(sum), 'Missed 2 of 2 classes');
  assert.equal(V.standingLine(sum, 'Arjun Mehta'), 'The course needs 5 of 6, so Arjun can no longer finish.');
  assert.doesNotMatch(V.standingLine({ ...sum, cert: 'atRisk', misses: 1, spare: 0 }, 'Arjun'), /\b(he|she|his|her)\b/i);
  assert.equal(V.attendanceTitle({ done: 0, misses: 0, soft: 0 }), 'No class counted yet');
});

test('The client keeps v2 exactly; the new Admin has its own client over v2 data', () => {
  // admin v2's own People client is untouched
  const v2 = readFileSync(new URL('../admin-v2/people.client.js', import.meta.url), 'utf8');
  assert.match(v2, /export function mountPeople\(root, \{ api, review, views = null \}\)/);
  assert.match(v2, /export async function mountFromPage\(id = 'people-v2', \{ views = null \} = \{\}\)/);
  // the page mounts the new Admin's client, with the view's escape set first
  const astro = readFileSync(new URL('./people.astro', import.meta.url), 'utf8');
  assert.match(astro, /import \{ mountFromPage \} from '\.\/people\.client\.js';/);
  assert.match(astro, /views\.useEscape\(esc\);\s*mountFromPage\('people-v3'\);/);
  assert.doesNotMatch(astro, /from '\.\.\/admin-v2\/people\.client\.js'/);
  // that client takes its data, paging and review states from admin v2, and draws with people.view.js
  const v3 = readFileSync(new URL('./people.client.js', import.meta.url), 'utf8');
  const from = /import \{ ([^}]+) \} from '\.\.\/admin-v2\/people\.client\.js';/.exec(v3);
  assert.ok(from, 'people.client.js builds on admin-v2/people.client.js');
  const taken = from[1].split(', ');
  for (const k of ['backendFor', 'reviewOf', 'paintRead', 'shellContext']) assert.ok(taken.includes(k), k);
  for (const k of taken) assert.match(v2, new RegExp(`export (async )?(function|const) ${k}\\b`), k);
  assert.match(v3, /export async function mountFromPage\(id = 'people-v3'\)/);
  assert.match(v3, /import \* as V from '\.\/people\.view\.js';/);
  // everything the client asks the view for is there
  const used = [...new Set([...v3.matchAll(/\bV\.([A-Za-z_]+)/g)].map((x) => x[1]))];
  assert.ok(used.length >= 15);
  for (const k of used) assert.notEqual(V[k], undefined, k);
  for (const k of ['renderPage', 'renderList', 'renderLoading', 'renderFailure', 'barShell', 'segHtml', 'actsHtml', 'filterMenu', 'moreMenu', 'renderPersonPage', 'renderPersonLoading', 'renderPersonFailure', 'personBar', 'personMenu', 'emailSheet', 'facilitatorSheet', 'correctSheet']) assert.equal(typeof V[k], 'function', k);
});

test('No em or en dashes in anything drawn or in these files', async () => {
  const { vm } = await list();
  const story = await storyOf(() => true);
  const all = V.renderList(vm) + V.segHtml(vm) + V.renderPersonPage(story, ZONE) + V.personBar(story) + V.renderLoading() + V.renderPersonLoading() + V.renderFailure(new Error('x'));
  const DASH = new RegExp(`[${String.fromCharCode(8211, 8212)}]`);
  assert.doesNotMatch(all, DASH);
  for (const f of ['./people.view.js', './people.astro', './people.css', './people.view.test.mjs', '../pages/admin-v3/people.astro']) {
    assert.doesNotMatch(readFileSync(new URL(f, import.meta.url), 'utf8'), DASH, f);
  }
});

test('People: a list opened narrowed says so in the toolbar, with a way back to everyone', () => {
  // the chip is gone on purpose: the one Filter button says what is in use, and its menu has Everyone
  const none = { tab: 'participants', filter: null, counts: { participants: 3, atRisk: 2 }, can: { contact: true } };
  assert.equal(V.filterChip, undefined);
  assert.equal(V.filterWord(none), 'Filter');
  assert.match(V.actsHtml(none), /<button type="button" class="pv-tb" data-menu="filter" aria-haspopup="menu" aria-expanded="false">Filter<\/button>/);
  const vm = { ...none, filter: 'atRisk' };
  assert.match(V.actsHtml(vm), /<button type="button" class="pv-tb on" data-menu="filter" aria-haspopup="menu" aria-expanded="false">One miss left<\/button>/);
  assert.equal(V.filterWord({ ...none, filter: 'outOfReach' }), 'Cannot finish');
  // a filter is about participants, whatever tab it was opened from
  assert.match(V.segHtml({ ...vm, tab: 'facilitators' }), /data-tab="participants" aria-pressed="true"/);
  assert.match(V.segHtml({ ...vm, tab: 'facilitators' }), /data-tab="facilitators" aria-pressed="false"/);
  // the way back: Everyone, first in the Filter menu; the one in use is ticked, each standing with its count
  const menu = V.filterMenu(vm);
  assert.match(menu, /^<button type="button" class="pv-mi" role="menuitemradio" aria-checked="false" data-filter-clear><span>Everyone<\/span>/);
  assert.match(menu, /aria-checked="true" data-filter="atRisk"><span>One miss left<\/span><span class="pv-miv">2<\/span>/);
  assert.equal((menu.match(/aria-checked="true"/g) || []).length, 1);
  assert.match(V.filterMenu(none), /aria-checked="true" data-filter-clear>/);
  assert.deepEqual([...menu.matchAll(/data-filter="([A-Za-z]+)"/g)].map((x) => x[1]), Object.keys(V.FILTER_WORDS));
  // a track narrows too, and is said beside the filter; its name is escaped
  const tracks = [{ id: 't1', name: '<img src=x>', short: '<img src=x>' }, { id: 't2', name: 'AI Governance', short: 'Governance' }];
  assert.equal(V.filterWord({ ...vm, tracks, trackId: 't2' }), 'One miss left, Governance');
  assert.match(V.filterMenu({ ...vm, tracks, trackId: 't2' }), /<hr>.*aria-checked="false" data-track=""><span>All tracks<.*aria-checked="true" data-track="t2">/);
  // a filter this page does not know is never drawn as given
  assert.equal(V.filterWord({ ...none, filter: 'x"><img' }), 'Some people');
  assert.doesNotMatch(V.actsHtml({ ...none, tracks, trackId: 't1' }) + V.filterMenu({ ...none, tracks, trackId: 't1' }), /<img/);
});

// ---------- fixes of 20 Nov 2026 (security report 3, the walk report) ----------
import * as W from './people.waitlist.js';
import { plain } from './plain.js';

test('Plain errors: a server code or internal text never reaches the screen', () => {
  for (const raw of ['internal', 'functions/permission-denied', 'TypeError: x is undefined', 'firebase: Error', '', null, undefined, 'x'.repeat(400)]) {
    const html = V.renderFailure({ message: raw });
    assert.match(html, /Could not load this page\. Check your connection and try again\./, String(raw));
  }
  assert.match(V.renderFailure({ message: 'That cohort is closed.' }), /That cohort is closed\./);
  assert.equal(plain('Not allowed. Ask an admin.', 'x'), 'Not allowed. Ask an admin.');
  assert.equal(plain('permission-denied', 'x'), 'x');
  assert.equal(plain('Internal error. Try again.', 'x'), 'x');
});

const WL = (kind, payload, rows = 5) => ({
  replyHours: 48,
  approvals: [{ id: 'a1', kind, payload }],
  rows: Array.from({ length: rows }, (_, i) => ({ id: `r${i}`, name: `Person ${i + 1}`, state: 'Waiting', position: i + 1, actions: [] })),
});

test('Bulk email asks first: the sheet says how many and who, and only its button sends', () => {
  const offer = W.approvalAsk(WL('waitlistOffer', { seats: 3 }), 'a1');
  assert.equal(offer.count, 3);
  assert.equal(offer.h, 'Offer 3 places now?');
  assert.match(offer.p, /^3 emails go out now, to Person 1, Person 2 and Person 3\. Each person has 48 hours to confirm\.$/);
  assert.equal(W.approvalAsk(WL('waitlistOffer', { seats: 1 }), 'a1').h, 'Offer the place now?');
  const close = W.approvalAsk(WL('waitlistClose', { waiting: 5 }), 'a1');
  assert.equal(close.count, 5);
  assert.match(close.p, /^5 people still waiting get an email with the next cohort link: Person 1, Person 2, Person 3, Person 4 and Person 5\./);
  const low = W.approvalAsk(WL('lowConfirmRate', { confirmedShare: 62, minShare: 70, seats: 2 }), 'a1');
  assert.match(low.p, /2 people get an email now: Person 1 and Person 2\./);
  assert.equal(W.approvalAsk(WL('waitlistOffer', { seats: 3 }), 'nope'), null);
  // above twenty names the sheet says "and n more"
  const big = W.approvalAsk(WL('waitlistClose', { waiting: 30 }, 30), 'a1');
  assert.match(big.p, /30 people still waiting/);
  assert.match(big.p, /Person 20 and 10 more\./);
  // the sheet: Cancel and one send button; while the call runs both are disabled
  const open = W.approveSheet(offer);
  assert.match(open, /data-form="approve"/);
  assert.match(open, /data-close data-autofocus>Cancel<\/button><button type="submit" class="p-button p-button-primary">Offer 3 places</);
  const busy = W.approveSheet(offer, { busy: true });
  assert.match(busy, /data-close data-autofocus disabled>Cancel/);
  assert.match(busy, /type="submit" class="p-button p-button-primary" disabled aria-busy="true">Sending</);
  assert.match(W.approveSheet(offer, { problem: 'That did not work. Try again.' }), /role="alert">That did not work\. Try again\./);
});

test('The client: the three bulk emails go through the confirm sheet, with one busy flag', () => {
  const src = readFileSync(new URL('./people.client.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /wlRun\(\(\) => wl\.approve\(\{ approvalId \}\), 'Done\.'\);\s*\} catch/, 'no direct send from the button');
  assert.match(src, /function wlApprove\(approvalId\) \{\s*closeMenu\(\);\s*if \(wlBusy\) return;/);
  assert.match(src, /W\.approveSheet\(ask\)/);
  assert.match(src, /if \(wlBusy\) return;\s*wlBusy = true;\s*wlButtons\(true\);/);
  assert.match(src, /wlBusy = false;\s*wlButtons\(false\);/);
  for (const t of ['wlApprove(item.dataset.wlApprove)', 'wlApprove(ok.dataset.wlApprove)']) assert.ok(src.includes(t), t);
});

test('Write to n people: every name is on the sheet (and n more above twenty)', () => {
  const some = Array.from({ length: 12 }, (_, i) => ({ uid: `u${i}`, name: `Name ${i + 1}` }));
  const html = V.emailSheet(some);
  assert.match(html, /Write to 12 people/);
  assert.match(html, /Name 1, Name 2, .*Name 11 and Name 12<\/p>/);
  const many = Array.from({ length: 31 }, (_, i) => ({ uid: `u${i}`, name: `Name ${i + 1}` }));
  assert.match(V.emailSheet(many), /Name 20 and 11 more<\/p>/);
  assert.doesNotMatch(V.emailSheet(many), /Name 21/);
  assert.doesNotMatch(V.emailSheet([some[0]]), /pv-quiet">Name 1/, 'one person: the title names them');
});

test('Write to n people: the picks are dropped when the tab, filter, track or search changes', () => {
  const src = readFileSync(new URL('./people.client.js', import.meta.url), 'utf8');
  assert.match(src, /const dropPicks = \(\) => st\.picked\.clear\(\);/);
  assert.match(src, /function choose\(t\) \{\s*dropPicks\(\);/);
  assert.match(src, /st\.q = q;\s*dropPicks\(\);/);
  assert.match(src, /toList\(\);\s*dropPicks\(\);/);
});

test('Today\'s Correct a mark opens the correct sheet once', () => {
  const src = readFileSync(new URL('./people.client.js', import.meta.url), 'utf8');
  assert.match(src, /get\('correct'\) === '1' && person\?\.uid === uid && person\.story/);
  assert.match(src, /next\.delete\('correct'\);/);
});

test('Follow alumni: one quiet link to this app\'s Alumni page, for the people who can open it', async () => {
  // who: an admin, or a People grant in any cohort (alumni.client.js mayViewCohort); review mode always
  assert.equal(V.mayFollowAlumni({ role: 'admin' }), true);
  assert.equal(V.mayFollowAlumni({ role: 'operator', powers: { 'cohort-2': ['peopleView'] } }), true);
  assert.equal(V.mayFollowAlumni({ role: 'operator', powers: { '*': ['peopleView'] } }), true);
  assert.equal(V.mayFollowAlumni({ role: 'operator', powers: { 'cohort-2': ['review', 'decide'] } }), false);
  assert.equal(V.mayFollowAlumni({ role: 'reviewer' }), false);
  assert.equal(V.mayFollowAlumni(null), false);
  assert.equal(V.mayFollowAlumni(undefined, true), true);
  assert.equal(V.mayFollowAlumni({ role: 'operator', powers: { x: 'peopleView' } }), false, 'a string is not a list of powers');
  // what: a plain link, words and a chevron, nothing else
  const { vm } = await list();
  const live = V.renderPage(V.renderList(vm), { alumni: true });
  assert.match(live, /<div class="pv-follow"><a href="\/admin-v3\/alumni" data-alumni>Follow alumni<svg/);
  assert.equal((live.match(/Follow alumni/g) || []).length, 1);
  assert.match(V.renderPage('', { alumni: true, mock: true }), /href="\/admin-v3\/alumni\?mock=1"/);
  assert.doesNotMatch(V.renderPage(V.renderList(vm)), /Follow alumni/, 'hidden unless asked');
  assert.doesNotMatch(V.renderPage('', { alumni: false, mock: true }), /pv-follow/);
  // the link goes only to this app, and the page keeps its one h1
  assert.equal(V.safeHref(V.ALUMNI), '/admin-v3/alumni');
  assert.equal((live.match(/<h1/g) || []).length, 1);
  // the client asks the role check and keeps it off the Waitlist and before a cohort is chosen
  const src = readFileSync(new URL('./people.client.js', import.meta.url), 'utf8');
  assert.match(src, /alumni: st\.tab !== 'waitlist' && !!st\.cohortId && V\.mayFollowAlumni\(window\.aisinShell\?\.me, !!review\.mock\)/);
  for (const f of ['people.view.js', 'people.css']) assert.doesNotMatch(readFileSync(new URL(`./${f}`, import.meta.url), 'utf8'), /[\u2013\u2014]/, f);
});

test('People rows: a face beside every name, never initials, and the email only as a data value for the right-click menu', () => {
  const vm = { tab: 'participants', items: [{ uid: 'u1', name: 'Meera Shah', email: 'meera@example.com', role: 'participant', groupName: 'Group A', cells: [] }, { uid: 'u2', name: 'No Mail', role: 'participant', cells: [] }], counts: {} };
  const html = V.renderList(vm);
  assert.equal((html.match(/data-avatar-seed="u[12]"/g) || []).length, 2);
  assert.match(html, /data-person="u1" data-ctx="person" data-email="meera@example.com"/);
  assert.match(html, /data-person="u2" data-ctx="person"><b>/);
  assert.doesNotMatch(html, /data-copy=/, 'a name never copies on click outside Email');
});
