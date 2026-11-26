// The new Admin (v3), Decisions (decisions.view.js), M8 variation C: the track as the title, the capsules, the compact
// table with Next to read first, the side peek with the four decisions pinned at the bottom, and the letters as before.
// Escapes every value, keeps the hooks the client wires to, and has no em or en dashes.
//   node --test src/astro/admin-v3/decisions.view.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { esc } from '../../static/esc.js';
import * as V from './decisions.view.js';
import { hydrateMock, MOCK_TEAM } from '../admin-v2/applications.view.js';
import { mockDecisionsApi } from './decisions.client.js';

V.useEscape(esc);
const MOCK = JSON.parse(readFileSync(new URL('../admin-v2/decisions.mock.json', import.meta.url), 'utf8'));
const NOW = 1_000_000;
const overview = (edit = (t) => t) => ({ cohort: MOCK.cohort, tracks: structuredClone(MOCK.tracks).map(({ people, ...t }) => edit(t)), canSend: true });
const people = Object.fromEntries(MOCK.tracks.map((t) => [t.track.id, t.people]));
const sum = (o) => MOCK.tracks.reduce((n, t) => n + (t.counts.participant[o] || 0) + (t.counts.facilitator[o] || 0), 0);
const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`); // en and em, written as codes

const D = JSON.parse(readFileSync(new URL('../admin/admin.mock.json', import.meta.url), 'utf8'));
const TEAM = MOCK_TEAM(D);
const ME = TEAM[0]; // an admin
const APPS = () => hydrateMock(D).filter((a) => a.cohort === 'cohort-2');
const TRACKS = [
  { id: 'technical', name: 'Technical AI Safety', seats: 24 },
  { id: 'governance', name: 'AI Governance', overrides: { seats: 16 } },
];
const desk = (o = {}) => V.deskModel({ apps: APPS(), tracks: V.tracksOf({ tracks: TRACKS }), track: 'technical', me: ME, closeAt: new Date('2026-11-30T18:29:00Z'), zone: 'Asia/Kolkata', ...o });

test('Desk: the track is the title, one line under it, the capsules count the track only', () => {
  const m = desk();
  const html = V.renderDesk(m, { zone: 'Asia/Kolkata', now: new Date('2026-11-24T10:00:00Z') });
  assert.match(html, /class="dk-title" data-act="track"[^>]*>Technical AI Safety<svg/);
  assert.match(html, new RegExp(`<p class="dk-sub">\\d+ of <button type="button" class="dk-seat" data-seat="technical"[^>]*>24</button> seats, applications close Mon 30 Nov</p>`));
  const tech = APPS().filter((a) => a.track === 'Technical AI Safety');
  assert.equal(m.counts.all, tech.length);
  assert.equal(m.counts.accepted, tech.filter((a) => a.status === 'accepted').length);
  assert.deepEqual([...html.matchAll(/data-f="([a-z]+)"/g)].map((x) => x[1]), ['all', 'needs', 'shortlisted', 'accepted', 'waitlist', 'rejected']);
  // single track: no Track column; every row is drawn (no fold, no "n more")
  assert.doesNotMatch(html, /data-sort="track"/);
  assert.equal((html.match(/data-row="/g) || []).length, tech.length);
  assert.doesNotMatch(html, /\d+ more/);
  // seats come from the track or its override
  assert.deepEqual(V.tracksOf({ tracks: TRACKS }).map((t) => t.seats), [24, 16]);
  assert.equal(V.withSeats(V.tracksOf({ tracks: TRACKS }), { technical: 30 })[0].seats, 30);
});

test('Desk: Next to read is the first row, tinted, and only when it helps', () => {
  const m = desk();
  assert.ok(m.next, 'the sample has an application waiting');
  assert.ok(V.needsRead(m.next));
  assert.equal(V.ordered(m)[0], m.next);
  const html = V.renderDesk(m, { zone: 'Asia/Kolkata' });
  const first = html.indexOf('data-row="');
  assert.equal(html.slice(first + 10, first + 10 + m.next.id.length), m.next.id);
  assert.equal((html.match(/dk-next/g) || []).length, 1);
  // not with a column sort, not on All tracks, not on Accepted, not while searching
  assert.doesNotMatch(V.renderDesk(m, { sort: { key: 'name', dir: 'asc' } }), /dk-next/);
  assert.equal(desk({ track: 'all' }).next, null);
  assert.equal(desk({ f: 'accepted' }).next, null);
  assert.equal(desk({ q: 'a' }).next, null);
});

test('Desk: All tracks shows each track as its own group, never mixed, with its seats', () => {
  const m = desk({ track: 'all' });
  const html = V.renderDesk(m, { zone: 'Asia/Kolkata' });
  assert.match(html, />All tracks<svg/);
  assert.match(html, /data-sort="track"/);
  assert.equal((html.match(/<table /g) || []).length, 1, 'one table, grouped by track');
  const heads = [...html.matchAll(/<tr class="pt-grp"><th[^>]*><span class="pt-grp-l">([^<]+)<\/span>/g)].map((x) => x[1]);
  assert.deepEqual(heads.slice(0, 2), ['Technical AI Safety', 'AI Governance']);
  const groups = html.split('<tr class="pt-grp">').slice(1);
  assert.ok(groups[0].includes('of 24 seats') && groups[1].includes('of 16 seats'));
  assert.match(V.subLine(m), /Technical AI Safety \d+ of <button[^>]*>24<\/button> seats, AI Governance \d+ of <button[^>]*>16<\/button> seats/);
  assert.match(V.subLine(desk({ tracks: V.tracksOf({ tracks: [{ id: 'technical', name: 'Technical AI Safety' }] }) })), /^<button[^>]*>Seats not set<\/button>/, 'the accepted count is on its capsule, not repeated in the line (U15)');
});

test('Desk: filters and the search narrow the rows', () => {
  const needs = desk({ f: 'needs' });
  assert.ok(needs.rows.length > 0 && needs.rows.every(V.needsRead));
  const w = desk({ f: 'waitlist' });
  assert.ok(w.rows.every((a) => a.status === 'waitlist'));
  const one = APPS().find((a) => a.track === 'Technical AI Safety');
  const s = desk({ q: one.name.toUpperCase() });
  assert.ok(s.rows.some((a) => a.id === one.id));
  assert.match(V.renderDesk(desk({ q: 'zzzz no one' })), /No one matches that search\./);
});

test('Peek: one render function; the body scrolls and the four decisions are pinned at the bottom', () => {
  const a = APPS().find((x) => x.status === 'review' && x.track === 'Technical AI Safety') || APPS()[0];
  const html = V.peekHtml(a, { me: ME, team: TEAM, zone: 'Asia/Kolkata' });
  // structure: .dk-pk > .dk-pk-in (scrolls) then .dk-pk-ft (pinned), the footer last
  assert.match(html, /^<div class="dk-pk" data-id="[^"]+">\s*<div class="dk-pk-in">/);
  assert.match(html, /<div class="dk-pk-dec" role="group" aria-label="Decide">(<button[^>]*data-dec="[a-z]+"[^>]*>[A-Za-z]+<kbd>\u21e7\d<\/kbd><\/button>){4}<\/div><\/div>\s*<\/div>$/);
  assert.deepEqual([...html.matchAll(/data-dec="([a-z]+)"/g)].map((x) => x[1]), ['shortlisted', 'accepted', 'waitlist', 'rejected']);
  assert.match(html, new RegExp(`<h2 class="dk-pkh" id="dk-pkh">${a.name}</h2>`));
  assert.match(html, /Why does this program matter to you right now\?/);
  assert.match(html, /<h3>Reads<\/h3>/);
  // the CSS pins it: the body is a column, the inside scrolls, the footer never shrinks
  const css = readFileSync(new URL('./decisions.css', import.meta.url), 'utf8');
  assert.match(css, /\.dk-peek \.pt-pk-body \{[^}]*display: flex;[^}]*flex-direction: column;[^}]*overflow: hidden;/);
  assert.match(css, /\.dk-pk \{[^}]*flex: 1;[^}]*min-height: 0;[^}]*flex-direction: column;/);
  assert.match(css, /\.dk-pk-in \{[^}]*flex: 1;[^}]*min-height: 0;[^}]*overflow: auto;/);
  assert.match(css, /\.dk-pk-ft \{[^}]*flex: none;/);
  // a reviewer sees only their own read (reviews are blind)
  const r = { ...ME, uid: TEAM[1].uid, role: 'reviewer', canShortlist: true };
  const two = APPS().find((x) => V.readersOf(x).length === 2 && !V.readersOf(x).includes(r.uid));
  if (two) assert.doesNotMatch(V.peekHtml(two, { me: r, team: TEAM }), /class="dk-read"/);
});

test('Seats: only an admin gets the double-click edit; a save changes one track and keeps the rest', () => {
  assert.match(V.subLine(desk()), /class="dk-seat" data-seat="technical"/);
  const r = { ...TEAM[1], role: 'reviewer' };
  const plain = V.subLine(desk({ me: r }));
  assert.doesNotMatch(plain, /dk-seat"|data-seat/);
  assert.match(plain, /<span class="dk-seatv">24<\/span> seats/);
  assert.equal(V.canEditSeats(ME), true);
  assert.equal(V.canEditSeats(r), false);
  assert.equal(V.canEditSeats(null), false);
  const list = [{ id: 'technical', name: 'T', seats: 24, sessionCount: 6 }, { id: 'governance', name: 'G', overrides: { groupMin: 6 } }];
  assert.deepEqual(V.tracksWithSeats(list, 'technical', 30), [{ id: 'technical', name: 'T', seats: 30, sessionCount: 6 }, list[1]]);
  assert.deepEqual(V.tracksWithSeats(list, 'technical', null), [{ id: 'technical', name: 'T', sessionCount: 6 }, list[1]], 'Undo back to not set takes the field away');
  assert.deepEqual(V.tracksWithSeats(list, 'governance', 12)[1], { id: 'governance', name: 'G', overrides: { groupMin: 6 }, seats: 12 });
  // withSeats: an explicit null on screen means not set
  assert.equal(V.withSeats(V.tracksOf({ tracks: TRACKS }), { technical: null })[0].seats, null);
  const c = readFileSync(new URL('./decisions.client.js', import.meta.url), 'utf8');
  assert.match(c, /if \(!V\.canEditSeats\(me\)\) return;/);
  assert.match(c, /await store\.load\(\)\)\.cohorts\.find/);
  assert.match(c, /undo: \(\) => setSeats\(tid, was \?\? null, n\)/);
});

test('Decide: the status machine says which of the four may be pressed; keys 1 to 4 map in order', async () => {
  const fresh = APPS().find((x) => x.status === 'received');
  assert.ok(V.canDecide(fresh, 'rejected', ME));
  assert.equal(V.canDecide(fresh, 'rejected', ME, true), false, 'never on a closed cohort');
  assert.equal(V.canDecide(fresh, 'accepted', null), false, 'no one, no move');
  const { decisionOfKey, typing } = await import('./decisions.client.js');
  assert.deepEqual(['1', '2', '3', '4', '5', 'j'].map(decisionOfKey), ['shortlisted', 'accepted', 'waitlist', 'rejected', null, null]);
  assert.equal(typing({ isContentEditable: false, closest: (s) => (/input/.test(s) ? {} : null) }), true);
  assert.equal(typing({ isContentEditable: false, closest: () => null }), false);
});

test('Desk: names are plain text; Copy email is only in the right-click menu', () => {
  const html = V.renderDesk(desk(), { zone: 'Asia/Kolkata' }) + V.peekHtml(APPS()[0], { me: ME, team: TEAM });
  assert.doesNotMatch(html, /data-copy|pt-nm\b/);
  const c = readFileSync(new URL('./decisions.client.js', import.meta.url), 'utf8');
  assert.match(c, /key: 'copy', label: 'Copy email'/);
});

test('Toolbar: the search, the one main button for the next ready track, and More (Preview the letters)', () => {
  const m = V.buildModel(overview(), { now: NOW, people });
  const html = V.actsHtml(m, { q: 'x' });
  assert.match(html, /<input type="search" id="dk-q"[^>]*value="x"/);
  assert.equal((html.match(/p-button-primary/g) || []).length, 1);
  assert.match(html, new RegExp(`data-track="${MOCK.tracks[0].track.id}">Send ${MOCK.tracks[0].total} letters…<`));
  assert.match(html, /data-act="more"/);
  assert.match(V.cohortBtnHtml('Cohort <2>'), /data-act="cohort"[^>]*>Cohort &lt;2&gt;<svg/);
  assert.match(V.actsHtml(null), /The letters are loading\.[^>]* disabled/);
});

test('Toolbar: Send is grey until a track is ready, while a batch is held, and without the powers', () => {
  const blocked = V.buildModel(overview((t) => ({ ...t, blocks: [{ code: 'unscored', n: 2 }] })), { now: NOW });
  assert.match(V.actsHtml(blocked), /data-act="send-open"[^>]* disabled aria-disabled="true">Send letters…</);
  const held = V.buildModel(overview((t, i) => t), { now: NOW });
  held.held = held.tracks[0];
  assert.match(V.actsHtml(held), /title="A batch is about to send\."[^>]* disabled/);
  const o = overview();
  o.canSend = false;
  assert.match(V.actsHtml(V.buildModel(o, { now: NOW })), /title="Sending needs the Decide places and Approve powers\."[^>]* disabled/);
  // over the seats only: the sender may still go on (they tick to confirm in the alert)
  const over = V.buildModel(overview((t) => ({ ...t, blocks: [{ code: 'overSeats', n: 2 }] })), { now: NOW });
  assert.doesNotMatch(V.actsHtml(over), /data-act="send-open"[^>]* disabled/);
});

test('Send alert: type the track name; Send waits for it and for the seats tick', () => {
  const p = { ...structuredClone(MOCK.tracks[0]), cohort: MOCK.cohort };
  assert.match(V.sendHtml(p, { typed: '' }), /data-alert="send" disabled/);
  assert.doesNotMatch(V.sendHtml(p, { typed: ` ${p.track.name.toUpperCase()} ` }), /data-alert="send" disabled/);
  assert.match(V.sendHtml(p, { typed: p.track.name }), /Accepted people confirm by/);
  const over = { ...p, blocks: [{ code: 'overSeats', n: 2 }] };
  assert.match(V.sendHtml(over, { typed: p.track.name }), /data-alert="send" disabled/);
  assert.doesNotMatch(V.sendHtml(over, { typed: p.track.name, overSeatsConfirmed: true }), /data-alert="send" disabled/);
  assert.match(V.sendHtml(p, { typed: p.track.name, busy: true }), /data-alert="send"[^>]* aria-busy="true">Sending</); // Escape waits (applications.ui.js)
  assert.doesNotMatch(V.sendHtml(p, { typed: p.track.name }), /aria-busy/);
});

test('Letters: what each letter says, track by track', () => {
  const m = V.buildModel(overview(), { now: NOW });
  const html = V.lettersHtml(m);
  for (const t of MOCK.tracks.filter((x) => x.total)) assert.match(html, new RegExp(`<h3 class="dc-h3">${t.track.name}</h3>`));
  assert.match(html, /Welcome, with the link to confirm/);
});

test('Decisions: every value is escaped, links stay safe', () => {
  const o = overview((t) => ({ ...t, track: { ...t.track, name: '<img src=x onerror=alert(1)>' }, blocks: [{ code: 'off', n: 1 }] }));
  o.cohort = { name: '<b>c</b>' };
  const m = V.buildModel(o, { now: NOW });
  const bad = { ...APPS()[0], id: 'x"y', name: '<i>n</i>', city: '<u>c</u>', role: '<s>r</s>', link: 'javascript:alert(1)', answers: { wn: '<script>1</script>' }, formAnswers: { '<q>': '<p>v</p>' }, track: '<b>t</b>' };
  const dm = V.deskModel({ apps: [bad], tracks: V.tracksOf({ tracks: [{ id: 't"', name: '<b>t</b>', seats: 2 }] }), track: 'all', me: ME });
  const html = V.actsHtml(m) + V.lettersHtml(m) + V.sendHtml({ ...o.tracks[0], cohort: o.cohort }, { typed: '"><x>' }) + V.renderDesk(dm) + V.peekHtml(bad, { me: ME, team: TEAM }) + V.cohortBtnHtml('<b>c</b>');
  assert.doesNotMatch(html, /<img src=x|<b>c<\/b>|<i>n<\/i>|"><x>|javascript:|<script>|<u>c<\/u>|<s>r<\/s>|<b>t<\/b>|<q>|<p>v<\/p>|x"y/);
  assert.match(V.peekHtml({ ...bad, link: 'https://example.com/in/x' }, { me: ME }), /href="https:\/\/example\.com\/in\/x" target="_blank" rel="noopener noreferrer"/);
  assert.match(V.renderGate('<x>'), /This page did not load/);
});

test('Hooks: the review sample sends, holds and undoes as admin v2 does', async () => {
  const api = mockDecisionsApi(MOCK, 'ready', () => NOW);
  const o = await api.overview();
  assert.ok(o.tracks.every((t) => !('people' in t)));
  const p = await api.preview(o.tracks[0].track.id);
  assert.ok(p.people.length > 0);
  const r = await api.send({ trackId: p.track.id, typedTrackName: p.track.name, previewKey: p.previewKey });
  assert.equal(r.runAt, NOW + p.undoSeconds * 1000);
  assert.deepEqual(await api.undo(r.batchId), { state: 'Undone' });
  assert.equal(V.heldText({ total: 26, trackName: 'Technical AI Safety', left: 1 }), 'Sending 26 letters for Technical AI Safety in 1 second.');
});

test('No em or en dashes in anything drawn or written', () => {
  const m = V.buildModel(overview(), { now: NOW, people });
  const all = V.renderDesk(desk()) + V.renderDesk(desk({ track: 'all' })) + V.peekHtml(APPS()[0], { me: ME, team: TEAM }) + V.actsHtml(m) + V.lettersHtml(m) + V.sendHtml({ ...MOCK.tracks[0], cohort: MOCK.cohort }) + V.renderLoading() + V.renderGate('no-access');
  assert.doesNotMatch(all, DASH);
  for (const f of ['decisions.view.js', 'decisions.client.js', 'decisions.css', 'decisions.astro', 'decisions.view.test.mjs', '../pages/admin-v3/decisions.astro']) {
    assert.doesNotMatch(readFileSync(new URL(f, import.meta.url), 'utf8'), DASH, f);
  }
});

test('Verdict: Your read row, keys 1 to 4 read and Shift with 1 to 4 decides, the verdict locks once given', async () => {
  const a = APPS().find((x) => x.status === 'received');
  a.R = {};
  const r = { ...TEAM[1], role: 'reviewer' };
  const html = V.peekHtml(a, { me: r, team: TEAM });
  for (const [k, l] of V.VERDICTS) assert.match(html, new RegExp(`data-verdict="${k}"[^>]*>${l}<kbd>`));
  assert.match(html, /id="dk-vnote"[^>]*maxlength="300"/);
  assert.match(html, /aria-keyshortcuts="Shift\+1"/);
  assert.doesNotMatch(html, /data-verdict="[a-z_]+"[^>]* disabled/);
  a.R[r.uid] = { scores: {}, verdict: 'yes', notes: '', name: r.name };
  assert.match(V.peekHtml(a, { me: r, team: TEAM }), /data-verdict="no"[^>]* disabled/, 'a given verdict locks, as the rules do');
  a.R[r.uid] = { scores: {}, verdict: '', conflict: true };
  assert.match(V.peekHtml(a, { me: r, team: TEAM }), /declared a conflict/);
  const { keyOf } = await import('./decisions.client.js');
  assert.deepEqual(keyOf({ code: 'Digit2', key: '2' }), { verdict: 'no' });
  assert.deepEqual(keyOf({ code: 'Digit4', key: '$', shiftKey: true }), { decide: 'rejected' });
  assert.deepEqual(keyOf({ code: 'Numpad1', key: '1' }), { verdict: 'strong_no' });
  assert.equal(keyOf({ code: 'Digit5', key: '5' }), null);
});

test('Verdict: others stay hidden until you give yours; split two steps apart asks for a third read; sort by verdict', () => {
  const r = { ...TEAM[1], role: 'reviewer' };
  const o = TEAM[2]?.uid || 'other';
  const a = { ...APPS()[0], R: { [o]: { scores: {}, verdict: 'strong_yes', notes: 'secret note', name: 'O' } } };
  assert.doesNotMatch(V.peekHtml(a, { me: r, team: TEAM }), /secret note|Strong yes<\/span>/);
  assert.equal(V.verdictScore(a, r), null, 'the sort leaks nothing before your read');
  a.R[r.uid] = { scores: {}, verdict: 'no', notes: '', name: r.name };
  const open = V.peekHtml(a, { me: r, team: TEAM });
  assert.match(open, /secret note/);
  assert.ok(V.isSplit(a));
  assert.match(open, /needs a third read/);
  assert.equal(V.verdictScore(a, r), 2);
  a.R[r.uid].verdict = 'yes';
  assert.equal(V.isSplit(a), false, 'one step apart is not split');
  const s = V.sampleVerdicts(APPS());
  assert.ok(s.some((x) => V.isSplit(x)), 'sample mode shows one split');
});

test('declutter 25 Nov: empty cells are blank, one status ink (no green, no orange)', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
  assert.doesNotMatch(read('./decisions.view.js'), /None yet/);
  assert.doesNotMatch(read('./applications.view.js'), /apx-nil">Not yet|`\$\{reviewers\(a\)\.length\} of 2`\) \},/);
  assert.doesNotMatch(read('./decisions.css'), /#3A7D5C|#B08A3E/i);
});

test('Decisions on a phone: track segments, seats left as one number with the seat bar, Accept N agreed, the reads that disagree, rows that swipe', () => {
  const apps = V.sampleVerdicts(APPS());
  const m = desk({ apps });
  const here = apps.filter((a) => V.inTrack(a, m.track));
  const html = V.renderDesk(m, { zone: 'Asia/Kolkata', now: NOW, phone: { here, closed: false } });
  assert.doesNotMatch(html, /<table/, 'no table on a phone');
  assert.match(html, /data-ptrack="technical" aria-pressed="true"/);
  const s = m.seats[0];
  if (s.seats != null) {
    assert.match(html, new RegExp(`<b class="dk-pbig">${Math.max(0, s.seats - s.accepted)}</b>`));
    assert.equal((html.match(/<i class="f"><\/i>/g) || []).length, Math.min(s.accepted, s.seats));
  }
  const agreed = V.agreedOf(here, ME);
  const n = s.seats == null ? 0 : V.acceptCount(agreed, s);
  if (s.seats == null) assert.doesNotMatch(html, /accept-agreed/, 'no seat limit: no Accept N agreed');
  assert.doesNotMatch(html, /Agreed<\/p><ul class="dk-pls">[^]*?, twice</, 'agreed rows do not repeat the reads');
  if (n) assert.match(html, new RegExp(`data-act="accept-agreed">Accept ${n} agreed<`));
  assert.equal((html.match(/p-button-primary/g) || []).length, n ? 1 : 0, 'one main button at most');
  const split = V.splitOf(here);
  assert.ok(split.length >= 1, 'the sample has one split per track');
  assert.match(html, /<p class="dk-plab">Reads far apart<\/p>/);
  assert.match(html, /<li class="dk-pli" data-pid="[^"]+"><button type="button" class="dk-pr" data-open="[^"]+" data-ctx="row">/);
  for (const a of agreed) assert.ok(V.readersOf(a).every((u) => V.verdictRank(a.R[u].verdict) >= 2));
  // Accept takes no more than the seats left
  assert.equal(V.acceptCount([1, 2, 3], { seats: 10, accepted: 9 }), 1);
  assert.equal(V.acceptCount([1, 2, 3], { seats: null, accepted: 9 }), 3);
  assert.equal(V.readsWords({ R: { a: { verdict: 'yes' }, b: { verdict: 'yes' } } }), 'Yes, twice');
  assert.equal(V.readsWords({ R: { a: { verdict: 'strong_yes' }, b: { verdict: 'no' } } }), 'Strong yes and No');
  assert.match(V.renderDesk(m, { zone: 'Asia/Kolkata', now: NOW }), /<table/, 'the desktop keeps its table');
  assert.doesNotMatch(html, DASH);
});

// ---------- one person on a phone (owner approved 25 Nov 2026: mockups/m27-phone-declutter/decide.html) ----------
const splitApp = () => {
  const a = structuredClone(APPS().find((x) => x.status === 'review' || x.status === 'received') || APPS()[0]);
  const [r1, r2] = TEAM.filter((t) => t.role === 'reviewer' || t.role === 'admin');
  a.status = 'review';
  a.R = { [r1.uid]: { verdict: 'strong_yes', notes: 'Ships LLM features with no evals', scores: {} }, [r2.uid]: { verdict: 'no', notes: '', scores: {} } };
  return a;
};

test('Decide on a phone: Back to Decisions and More, the reads that disagree first, then two answers, then Waitlist and Accept', () => {
  const a = splitApp();
  const html = V.phonePeekHtml(a, { me: ME, team: TEAM, seats: '8 seats left in Technical.' });
  assert.match(html, /data-pk-back><svg[^>]*>.*?<\/svg><span>Decisions<\/span><\/button><button type="button" class="dk-pmore" data-act="pk-more" aria-label="More"/);
  assert.match(html, /<h2 class="dk-pnm" id="dk-pkh" tabindex="-1">/);
  const order = ['Two reads disagree', 'Why now', 'Done in AI safety', '8 seats left in Technical.', 'data-dec="waitlist"', 'data-dec="accepted"'].map((w) => html.indexOf(w));
  assert.ok(order.every((x, i) => x > 0 && (i === 0 || x > order[i - 1])), `in order: ${order}`);
  assert.match(html, /<b>Strong yes, [^<]+<\/b><span>Ships LLM features with no evals<\/span>/, 'each read with the line its reader wrote');
  assert.equal((html.match(/class="dk-pyes"/g) || []).length, 1, 'one crimson pill');
  assert.equal((html.match(/data-dec=/g) || []).length, 2, 'two choices on the screen; the rest is in More');
  assert.doesNotMatch(html, /<kbd|aria-keyshortcuts|Shift/, 'no keyboard hints on a phone');
  assert.doesNotMatch(html, /dk-facts|Career stage|Heard about us/, 'the labelled facts fold into the quiet line');
  assert.doesNotMatch(html, DASH);
});

test('Decide on a phone: More holds Shortlist, Decline, your read, a note and the CV; the sheets have no keys', () => {
  const a = { ...splitApp(), link: 'https://example.com/cv' };
  const fresh = { ...ME, uid: 'admin-not-read-yet' };
  const items = V.phoneMoreItems(a, { me: fresh }).filter((x) => x !== '-');
  assert.deepEqual(items.map((x) => x.label), ['Shortlist', 'Decline', 'Give your read', 'Add a note', 'Open the CV']);
  const mine = { ...a, R: { ...a.R, [fresh.uid]: { verdict: 'yes', notes: 'ok', scores: {} } } };
  assert.deepEqual(V.phoneMoreItems(mine, { me: fresh }).filter((x) => x !== '-').map((x) => x.label), ['Shortlist', 'Decline', 'Change your note', 'Open the CV'], 'a read is given once');
  assert.equal((V.phoneReadHtml().match(/data-pverdict=/g) || []).length, 4);
  assert.doesNotMatch(V.phoneReadHtml() + V.phoneNoteHtml(a, ME), /<kbd|aria-keyshortcuts/);
  assert.match(V.phoneNoteHtml({ R: { [ME.uid]: { notes: '"><x>' } } }, ME), /value="&quot;&gt;&lt;x&gt;"/);
});

test('Decide on a phone: a reviewer who has not read sees no reads; every value escaped; decisions.css hides the peek bar on a phone only', () => {
  const r = TEAM.find((t) => t.role === 'reviewer') || { uid: 'rv', role: 'reviewer' };
  const a = splitApp();
  delete a.R[r.uid];
  const html = V.phonePeekHtml(a, { me: r, team: TEAM });
  assert.doesNotMatch(html, /Two reads disagree|Strong yes,/);
  assert.match(html, /Other reads stay hidden until you give yours\. Give it in More\./);
  const bad = V.phonePeekHtml({ ...a, name: '<img onerror=1>', role: '"x"' }, { me: ME, team: TEAM });
  assert.doesNotMatch(bad, /<img onerror/);
  const css = readFileSync(new URL('./decisions.css', import.meta.url), 'utf8');
  const tail = css.slice(css.indexOf('one person on a phone'));
  assert.match(tail, /@media \(max-width: 760px\) \{\n  \.dk-peek \.pt-pk-bar \{ display: none; \}/);
});
