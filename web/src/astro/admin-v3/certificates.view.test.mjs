// The new Admin (v3), the Apple look: Certificates' view. Draws the sample, escapes every value, keeps links inside the
// app, and has no em or en dashes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fromCert } from '../admin-v2/certificates.view.js';
import { mockStore } from '../admin-v2/cohort-setup.data.js';
import { valueOf } from '../admin-v2/cohort-setup.logic.js';
import { esc } from '../../static/esc.js';
import * as V from './certificates.view.js';

V.useEscape(esc);
const M = JSON.parse(fs.readFileSync(new URL('../admin/admin-certificates.mock.json', import.meta.url), 'utf8'));
const CS = JSON.parse(fs.readFileSync(new URL('../admin-v2/cohort-setup.mock.json', import.meta.url), 'utf8'));
const certs = () => new Map(M.certs.map((c) => [c.id, fromCert(c.id, c)]));
const cohorts = () => new Map(M.cohorts.map((c) => [c.id, c]));
const rec = CS.cohorts.find((c) => c.id === 'cohort-2');

async function sample() {
  const standing = await mockStore(CS).preview(rec.id, { record: rec, maxMissedFor: (t) => valueOf(rec, t, 'maxMissed') });
  const cohort = V.pickCohort(cohorts(), { id: 'mock-cohort-2', name: 'Cohort 2' });
  return V.buildCertificates({ certs: certs(), cohort, today: '2026-10-20', standing, rule: V.ruleOf(rec, valueOf) });
}

const latestCount = () => {
  const by = new Map();
  for (const c of certs().values()) by.set(c.cohort, Math.max(by.get(c.cohort) || 0, +c.issuedAt || 0));
  const name = [...by].sort((a, b) => b[1] - a[1])[0][0];
  return [...certs().values()].filter((c) => c.cohort === name).length;
};

test('Certificates: the counts said once (the faces strip), no count capsules; everyone in the latest cohort shown', async () => {
  const vm = await sample();
  const html = V.renderCertificates(vm);
  assert.doesNotMatch(html, /ce-cap|ce-big/, 'no headline count and no count capsules (declutter review 25 Nov 2026)');
  assert.doesNotMatch(html, /ax-tile/, 'no number tiles');
  assert.equal((html.match(/href="\/certificate\//g) || []).length, latestCount(), 'everyone issued in the latest cohort, no fold');
  assert.doesNotMatch(html, /Show all|n more|\d+ more/);
  assert.doesNotMatch(html, /admin-v2/, 'never a link into the old Admin');
});

test('Certificates: everyone accepted is issued, ready or not yet; the groups filter and the search finds words', () => {
  const apps = new Map([
    ['a1', { id: 'a1', name: 'Meera Shah', email: 'meera@example.com', cohortId: 'c2', track: 'Technical', accepted: true, completed: true, certificateId: 'K1' }],
    ['a2', { id: 'a2', name: 'Dev Nair', email: 'dev@example.com', cohortId: 'c2', track: 'Governance', accepted: true, completed: true, certificateId: '' }],
    ['a3', { id: 'a3', name: 'Tara Bose', email: '', cohortId: 'c2', track: 'Technical', accepted: true, completed: false, certificateId: '' }],
    ['a4', { id: 'a4', name: 'Other Cohort', email: '', cohortId: 'c1', accepted: true, completed: true }],
    ['a5', { id: 'a5', name: 'Not Accepted', email: '', cohortId: 'c2', accepted: false }],
  ]);
  const c = new Map([['K1', { id: 'K1', holderName: 'Meera Shah', programme: 'Technical AI Safety', cohort: 'Cohort 2', issuedAt: new Date('2026-11-20T06:00:00Z') }]]);
  const vm = V.buildCertificates({ certs: c, apps, cohort: { id: 'c2', name: 'Cohort 2' } });
  assert.deepEqual(vm.people.map((p) => [p.name, p.state]), [['Dev Nair', 'ready'], ['Meera Shah', 'issued'], ['Tara Bose', 'notYet']]);
  const html = V.renderCertificates(vm);
  assert.doesNotMatch(html, /have a certificate/);
  assert.match(html, /1 is ready to issue now\./);
  assert.equal((html.match(/data-cf="/g) || []).length, 3);
  assert.match(html, /class="avatar pt-face/, "faces");
  assert.doesNotMatch(html, />(MS|DN|TB)</, 'never initials');
  assert.equal((V.badgesHtml(vm, { cf: 'ready' }).match(/class="ce-bd/g) || []).length, 1);
  assert.equal((V.badgesHtml(vm, { q: 'gov' }).match(/class="ce-bd/g) || []).length, 1, 'the start of a word');
  assert.equal((V.badgesHtml(vm, { q: 'e' }).match(/class="ce-bd/g) || []).length, 0, 'never a lone letter inside a word');
  assert.match(V.badgesHtml(vm, { q: 'zzz' }), /Nobody matches/);
  // names are plain text: the email is only in the right-click menu
  assert.doesNotMatch(html, /data-copy=/);
  const el = (attrs) => ({ getAttribute: (k) => attrs[k] ?? null });
  assert.deepEqual(V.badgeMenu(el({ 'data-cert': '/certificate/K1', 'data-email': 'm@x.org' })).map((i) => i.key), ['open', 'link', 'email']);
  assert.deepEqual(V.badgeMenu(el({})), []);
  // U91: a Ready to issue badge has its row actions, not only Copy
  assert.deepEqual(V.badgeMenu(el({ 'data-ce-id': 'p1', 'data-email': 'm@x.org' })).map((i) => i.key || i), ['issue', 'hold', '-', 'email']);
});

test('Certificates: the finish date beside the title, in words', async () => {
  const vm = await sample();
  assert.equal(vm.finish, 'Cohort 1 finished on Sun 28 June', 'the certificate sample is the earlier cohort: Cohort 2 is in week 3 (U45)');
  assert.equal(V.buildCertificates({ cohort: { name: 'Cohort 2', endDate: '2026-12-27' }, today: '2026-12-01' }).finish, 'Cohort 2 finishes on Sun 27 December');
  assert.equal(V.shortDay('2026-09-19T06:00:00Z'), 'Sat 19 Sep');
});

test('Certificates: no count capsules in any state; an empty page says so', () => {
  assert.doesNotMatch(V.renderCertificates(V.buildCertificates({ standing: { onTrack: 5, atRisk: 0, outOfReach: 3 } })), /ce-cap/);
  assert.doesNotMatch(V.renderCertificates(V.buildCertificates({})), /ce-cap/);
  assert.match(V.renderCertificates(V.buildCertificates({})), /No certificates issued yet/);
});

test('Certificates: the rule is left out when the tracks disagree', () => {
  const r = structuredClone(rec);
  r.tracks[1].overrides = { ...(r.tracks[1].overrides || {}), maxMissed: 2 };
  assert.equal(V.ruleOf(r, valueOf), null);
  assert.deepEqual(V.ruleOf(rec, valueOf), { sessions: 6, need: 5 });
});

test('Certificates: the cohort is the shell\'s, by id, then by name, then the last to end', () => {
  const m = new Map([['a', { name: 'Cohort 1', endDate: '2026-01-01' }], ['b', { name: 'Cohort 2', endDate: '2026-12-01' }]]);
  assert.equal(V.pickCohort(m, { id: 'a' }).id, 'a');
  assert.equal(V.pickCohort(m, { id: 'x', name: 'Cohort 1' }).id, 'a');
  assert.equal(V.pickCohort(m, {}).id, 'b');
  assert.equal(V.pickCohort(new Map(), {}), null);
});

test('Certificates: every value is escaped, and links stay inside the app', async () => {
  const c = certs();
  const first = [...c.values()][0];
  first.holderName = '<img src=x onerror=alert(1)>';
  first.programme = '<b>p</b>';
  first.cohort = '<i>c</i>';
  first.id = '"><script>x</script>';
  first.issuedAt = new Date('2030-01-01');
  const html = V.renderCertificates(V.buildCertificates({ certs: c })) + V.renderMessage('<u>x</u>', true);
  assert.doesNotMatch(html, /<img src=x|<b>p<\/b>|<i>c<\/i>|<script>|<u>x<\/u>/);
  assert.match(html, /href="\/certificate\/%22%3E%3Cscript%3Ex%3C%2Fscript%3E"/);
  assert.equal(V.safeHref('javascript:alert(1)'), '#');
  assert.equal(V.safeHref('//evil.example'), '#');
  assert.throws(() => V.useEscape((s) => s));
});

test('Certificates: the admin v2 client shares its data and keeps its own page', () => {
  const src = fs.readFileSync(new URL('../admin-v2/certificates.client.js', import.meta.url), 'utf8');
  assert.match(src, /export async function mockApi\(R\)/);
  assert.match(src, /export async function liveApi\(\)/);
  assert.match(src, /root\.innerHTML = V\.renderList\(vm\(\)\)/);
});

test('No em or en dashes in anything drawn', async () => {
  const all = V.renderCertificates(await sample()) + V.renderLoading() + V.renderMessage('x', true) + V.renderCertificates(V.buildCertificates({}));
  assert.doesNotMatch(all, /[\u2013\u2014]/);
});

// ---------- fixes of 20 Nov 2026 (the walk report) ----------
import { mockBackend } from '../admin-v2/people.mock.js';
import { mockCohorts } from '../admin-v2/shell.mock.js';
import * as time from '../../../../shared/time.js';

test('Certificates: a running cohort never "finished"; the date follows its own weeks', () => {
  const NOW = Date.parse('2026-11-20T10:00:00Z'); // week 3 of 6
  const shellCohort = mockCohorts(NOW, 'Asia/Kolkata', time).find((c) => c.id === 'mock-cohort-2');
  assert.equal(shellCohort.status, 'Running');
  const old = { id: 'cohort-2', name: 'Cohort 2', endDate: '2026-10-12' }; // the certificate sample's old record
  const now = V.cohortNow(shellCohort, old);
  assert.equal(now.running, true);
  assert.equal(now.id, 'mock-cohort-2', 'the frame id, so the tiles open the right cohort');
  assert.notEqual(now.endDate, '2026-10-12', 'the old record date is not used');
  // the last day is a Sunday, 6 weeks after the first Monday
  const first = time.localDate(time.toInstant(shellCohort.firstWeekStart), 'Asia/Kolkata');
  assert.equal(now.endDate, time.addDaysToDate(first, 6 * 7 - 1));
  const finish = V.buildCertificates({ cohort: now, today: '2026-11-20' }).finish;
  assert.match(finish, /^Cohort 2 finishes on Sun \d+ (November|December)$/);
  // even when the computed end is already past, a running cohort says "finishes"
  assert.match(V.buildCertificates({ cohort: now, today: '2030-01-01' }).finish, /finishes on/);
  // running but weeks unknown: no date at all, never a wrong one
  assert.equal(V.buildCertificates({ cohort: V.cohortNow({ id: 'x', name: 'Cohort 9', status: 'Running' }, old), today: '2026-11-20' }).finish, '');
  // a closed cohort uses its record and says finished
  const closed = V.cohortNow({ id: 'c1', name: 'Cohort 1', status: 'Closed' }, { name: 'Cohort 1', endDate: '2026-01-04' });
  assert.equal(V.buildCertificates({ cohort: closed, today: '2026-11-20' }).finish, 'Cohort 1 finished on Sun 4 January');
  // a cohort not started has no end date to show
  assert.equal(V.buildCertificates({ cohort: V.cohortNow({ id: 'c3', name: 'Cohort 3', status: 'Applications open' }, null), today: '2026-11-20' }).finish, '');
});

test('Certificates: in the sample a certificate is text, never a link to a page that is not there', async () => {
  const vm = await sample();
  const live = V.renderCertificates(vm);
  assert.equal((live.match(/href="\/certificate\//g) || []).length, latestCount());
  const html = V.renderCertificates({ ...vm, mock: true });
  assert.doesNotMatch(html, /href="\/certificate\//);
  assert.equal((html.match(/<div class="ce-bd" tabindex="0"/g) || []).length, latestCount());
  assert.match(html, /<b>[^<]+<\/b>/);
  assert.equal(V.buildCertificates({ mock: true }).mock, true);
});

test('Certificates: the tiles use the numbers People shows, so the tile and the list it opens agree', async () => {
  const people = mockBackend({ as: 'owner' });
  const counts = (await people.listPeople({ cohortId: 'mock-cohort-2', tab: 'participants', filter: null, trackId: null, view: 'checklist', q: '', cursor: null, limit: 1 })).counts;
  const list = await people.listPeople({ cohortId: 'mock-cohort-2', tab: 'participants', filter: 'outOfReach', trackId: null, view: 'checklist', q: '', cursor: null, limit: 50 });
  assert.equal(list.items.length, counts.outOfReach, 'the list has as many rows as the count');
  const src = fs.readFileSync(new URL('./certificates.client.js', import.meta.url), 'utf8');
  assert.match(src, /api\.listPeople\(\{ cohortId: cohort\.id, tab: 'participants'/);
  assert.match(src, /outOfReach: c\.outOfReach, atRisk: c\.atRisk/);
  assert.match(src, /const people = await peopleStanding\(cohort\);\s*if \(people\) return/);
  assert.match(src, /V\.cohortNow\(mine, rec,/);
  assert.match(src, /mock: !!R\.mock/);
});

// ---------- the phone (owner approved 25 Nov 2026: mockups/m27-phone-declutter/certificates.html) ----------
import { fromApp } from '../admin-v2/certificates.view.js';
const phoneVm = (extra = {}) => {
  const apps = new Map(M.apps.map((a) => [a.id, fromApp(a.id, a)]));
  return V.buildCertificates({ certs: certs(), apps, mock: true, status: 'Closed', cohort: { id: 'cohort-1', name: 'Cohort 1', endDate: '2026-06-28' }, today: '2026-07-02', ...extra });
};

test('Certificates on a phone: one big number of what is left, one quiet line, one crimson Issue pill under it', () => {
  const vm = phoneVm();
  const ph = V.phoneHtml(vm, {});
  const g = V.phoneGroups(vm, {});
  assert.equal(g.ready.length, 2);
  assert.match(ph, /<h1 class="ce-plt"[^>]*>Certificates<\/h1>/, 'the large title');
  assert.match(ph, /<span class="ce-pnum">2<\/span><span class="ce-hx"><b>ready to issue<\/b><span>24 issued, 4 not yet<\/span>/);
  assert.equal((ph.match(/class="ce-pill"/g) || []).length, 1, 'one filled button on the screen');
  assert.match(ph, />Issue 2<\/button>/);
  // the pill is review mode only, as the toolbar's button: no honest issue on the live site
  assert.doesNotMatch(V.phoneHtml({ ...vm, issue: null }, {}), /ce-pill/);
  // the phone block sits after the desktop parts, which certificates.css hides under 760 px
  assert.ok(V.renderCertificates(vm).includes(ph));
  const css = fs.readFileSync(new URL('./certificates.css', import.meta.url), 'utf8');
  assert.match(css, /\.ce-ph \{ display: none; \}/, 'never drawn on a computer');
  assert.match(css, /\.ax-ce > :not\(\.ce-ph\), \.ax-ce-bar \{ display: none !important; \}/);
  assert.doesNotMatch(css.slice(css.indexOf('---------- the phone')), /serif|Baskerville/, 'Satoshi only: the large title is the frame\'s');
});

test('Certificates on a phone: Ready, Not yet with each reason, and the issued as one row of faces', () => {
  const vm = phoneVm();
  const ph = V.phoneHtml(vm, {});
  const heads = [...ph.matchAll(/<h2 class="ce-psh">([^<]+)<\/h2>/g)].map((m) => m[1]);
  assert.deepEqual(heads, ['Ready', 'Not yet', 'Issued']);
  assert.equal((ph.match(/data-ce-ready=/g) || []).length, 2, 'the two ready rows swipe');
  assert.equal((ph.match(/<span>Not marked as completed<\/span>/g) || []).length, 4, 'each not yet says why, in one quiet line');
  assert.match(ph, /<button type="button" class="ce-prow ce-pmore" data-ce-push="issued"><span class="ce-pstack" aria-hidden="true">(<img[^>]+>){5}<\/span><span class="ce-prt"><b>24 people<\/b><span>Mon 29 Jun<\/span>/, 'the newest issue');
  assert.doesNotMatch(ph, /data-badges|ce-grp|Search/, 'no face strips, no badges, no search on the main screen');
  assert.doesNotMatch(V.phoneIssuedRowsHtml(vm, {}), /Issued Mon/, 'the date is said once, not on each row');
});

test('Certificates on a phone: Hold moves a ready person to Not yet and out of the Issue count; the menu is review mode only', () => {
  const vm = phoneVm();
  const id = V.phoneGroups(vm, {}).ready[0].id;
  const ph = V.phoneHtml(vm, { held: new Set([id]) });
  assert.match(ph, /<span class="ce-pnum">1<\/span>/);
  assert.match(ph, />Issue 1<\/button>/);
  assert.match(ph, /<span>Held back<\/span>/);
  assert.match(ph, /24 issued, 5 not yet/);
  assert.deepEqual(V.readyMenu(vm).map((x) => x.label), ['Hold', 'Issue']);
  assert.deepEqual(V.readyMenu({ ...vm, issue: null }), [], 'no swipe on the live site');
  assert.deepEqual(V.readyMenu({ ...vm, busy: true }), []);
});

test('Certificates on a phone: the issued list is pushed, Back to Certificates, its search at the top finds words', () => {
  const vm = phoneVm();
  const ph = V.phoneHtml(vm, { view: 'issued' });
  assert.match(ph, /data-ce-back><svg[^>]*>.*?<\/svg><span>Certificates<\/span><\/button>/);
  assert.match(ph, /<h1 class="ce-plt" tabindex="-1">Issued<\/h1>\s*<label class="pt-search ce-search ce-psearch">/, 'the search right under the title');
  assert.equal((ph.match(/<li>/g) || []).length, 24);
  const rows = V.phoneIssuedRowsHtml(vm, { pq: 'div' });
  assert.deepEqual([...rows.matchAll(/<b>([^<]+)<\/b>/g)].map((m) => m[1]), ['Divya Menon']);
  assert.match(V.phoneIssuedRowsHtml(vm, { pq: 'zzz' }), /Nobody matches &quot;zzz&quot;\./);
  // live data: an issued row is a link to its certificate and carries the right-click menu
  const live = V.phoneIssuedRowsHtml({ ...vm, mock: false }, {});
  assert.equal((live.match(/<a class="ce-prow" href="\/certificate\/[^"]+" data-ctx-ce/g) || []).length, 24);
  assert.doesNotMatch(V.phoneIssuedRowsHtml(vm, {}), /href=/, 'the sample has no certificate pages');
});

test('Certificates on a phone: sample faces fit the names (a woman\'s face for a woman\'s name), live faces come from the id', () => {
  const W = ['Ananya', 'Harsh', 'Isha', 'Kabir', 'Nikhil', 'Sneha', 'Aditya', 'Priya', 'Zoya'];
  const Mn = ['Dev', 'Karan', 'Lina', 'Om', 'Mohit', 'Nisha', 'Meera', 'Rahul', 'Yash', 'Arjun', 'Waqar', 'Tara'];
  for (const n of ['Meera Pillai', 'Tanvi Deshpande', 'Leela Ramaswamy', 'Divya Menon', 'Zara Qureshi']) assert.ok(W.includes(V.sampleSeed(n)), n);
  for (const n of ['Karan Verma', 'Omar Siddiqui', 'Rohan Mehta', 'Aarav Shetty']) assert.ok(Mn.includes(V.sampleSeed(n)), n);
  for (const a of M.apps) assert.ok(V.sampleSeed(a.name), `every sample name has a face: ${a.name}`);
  // ui/face.js takes the seed only in the sample on a review host; here (no page) every face comes from the id
  assert.doesNotMatch(V.phoneHtml({ ...phoneVm(), mock: false }, {}), /data-avatar-seed="Harsh"/);
});

test('Certificates on a phone: no em or en dashes, every value escaped', () => {
  const vm = phoneVm();
  const all = V.phoneHtml(vm, {}) + V.phoneHtml(vm, { view: 'issued', pq: '<b>' });
  assert.doesNotMatch(all, /[–—]/);
  assert.match(all, /value="&lt;b&gt;"/);
  const bad = V.phoneHtml({ ...vm, people: [{ id: 'x', name: '<img onerror=1>', state: 'ready', programme: '"p"' }] }, {});
  assert.doesNotMatch(bad, /<img onerror/);
});
