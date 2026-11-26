// The new Admin (v3), the links between the steps, on the pages: Publish groups (Groups), Issue certificates and the two
// groups (Certificates), the Next line on Groups, and the toast that says what was done when the Undo time is up.
// Real assertions: states, hostile values, what is drawn only in review mode, no dashes.
//   node --test --test-concurrency=1 web/src/astro/admin-v3/nextstep.pages.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { mock } from 'node:test';
import { fromApp, fromCert } from '../admin-v2/certificates.view.js';
import { mockApi, mockData } from '../admin-v2/groups.mock.js';
import { esc } from '../../static/esc.js';
import * as C from './certificates.view.js';
import * as G from './groups.view.js';
import { makeToast } from './sessions.kit.js';

G.useEscape(esc);
C.useEscape(esc);
const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const NOW = Date.parse('2026-11-18T10:00:00Z');
// the suggestion run is slow, so each state is made once and handed out as a copy
const made = new Map();
async function sample(state = '', me = null) {
  if (!made.has(state)) {
    const d = mockData({ now: NOW, state });
    const data = await mockApi(d).load({ cohortId: d.cohort.id });
    made.set(state, { data, me: d.me });
  }
  const m = made.get(state);
  const data = structuredClone(m.data);
  data.me = structuredClone(me || m.me);
  return data;
}
const vmOf = (data, ui = {}) => G.groupsVm(data, { groups: data.groups }, ui);

// ---------- Groups: Publish groups ----------

test('Publish groups: the sample says how many groups and how many people are told, per track', async () => {
  const data = await sample();
  const p = vmOf(data).publish;
  const suggested = data.groups.filter((g) => g.status === 'Suggested');
  assert.equal(p.groups, suggested.length);
  assert.equal(p.told, suggested.reduce((n, g) => n + g.memberUids.length, 0));
  assert.deepEqual(p.tracks.map((t) => t.name).sort(), ['AI Governance', 'Technical AI Safety'].sort());
  assert.equal(p.tracks.reduce((n, t) => n + t.groups, 0), p.groups);
  assert.equal(p.ok, true);
  assert.equal(p.reason, null);
});

test('Publish groups: the toolbar has one crimson button, and it is the only one', async () => {
  const vm = vmOf(await sample());
  const bar = G.barHtml(vm);
  assert.match(bar, /<button type="button" class="p-button p-button-primary nx-main" data-publish aria-haspopup="dialog">Publish groups<\/button>/);
  assert.equal((bar.match(/p-button-primary/g) || []).length, 1);
  assert.match(bar, /data-suggest/, 'Suggest again stays, as a glass button');
  assert.match(G.barHtml({ ...vm, pubBusy: true }), /data-publish aria-haspopup="dialog" disabled>Publishing</);
  assert.match(G.barHtml({ ...vm, pubBusy: true }), /data-suggest disabled/, 'no suggesting while publishing');
});

test('Publish groups: the confirm names the count, has Cancel first and Tell, and undo is said in seconds', async () => {
  const p = vmOf(await sample()).publish;
  const html = G.publishSheetHtml(p);
  assert.match(html, new RegExp(`<h2 id="ax-sh-h" tabindex="-1">Publish ${p.groups} groups\\?</h2>`));
  assert.match(html, new RegExp(`${p.told} people will be told their group and class time\\.`));
  assert.match(html, /You can undo for 10 seconds after\./);
  assert.match(html, /<button type="button" class="p-button" data-close data-autofocus>Cancel<\/button><button type="button" class="p-button p-button-primary" data-publish-go>Tell \d+ people<\/button>/);
  assert.doesNotMatch(html, DASHES);
});

test('Publish groups: nothing to publish, or no power to publish, means no button at all', async () => {
  assert.equal(vmOf(await sample('empty')).publish, null);
  assert.equal(G.barHtml(vmOf(await sample('empty'))).includes('data-publish'), false);
  const d = await sample();
  assert.equal(vmOf(d, {}).publish !== null, true);
  assert.equal(vmOf(await sample('', { uid: 'x', name: 'Op', admin: false, powers: ['groups'] })).publish, null, 'groups power without approve');
  assert.equal(vmOf(await sample('', { uid: 'x', name: 'Vi', admin: false, powers: ['people'] })).publish, null);
  assert.equal(G.publishSheetHtml(null), '');
  // groups already published: only the track still Suggested is offered
  const pub = vmOf(await sample('published')).publish;
  assert.deepEqual(pub.tracks.map((t) => t.name), ['AI Governance']);
});

test('Publish groups: a guard that blocks it is said in plain words and the sheet has no Tell button', async () => {
  const early = vmOf(await sample('early')).publish;
  assert.equal(early.ok, false);
  assert.equal(early.reason, 'before-deadline');
  const html = G.publishSheetHtml(early);
  assert.match(html, /Groups can be published after the confirm deadline\./);
  assert.doesNotMatch(html, /data-publish-go/);
  assert.match(html, /data-close data-autofocus>Close</);
  const clashes = vmOf(await sample('clashes')).publish;
  assert.equal(clashes.ok, false);
  assert.ok(['clashes', 'facilitators'].includes(clashes.reason), clashes.reason);
  assert.doesNotMatch(G.publishSheetHtml(clashes), /data-publish-go/);
  assert.match(G.publishSheetHtml({ ...clashes, reason: 'something new' }), /These groups cannot be published yet\./);
});

test('Publish groups: hostile group and track names never reach the markup raw', async () => {
  const evil = '<img src=x onerror=alert(1)>';
  const data = await sample();
  data.groups[0].name = evil;
  data.cohort.tracks[0].name = evil;
  const vm = vmOf(data, { status: 'Onboarding' });
  const html = G.renderGroups(vm) + G.barHtml(vm) + G.publishSheetHtml(vm.publish);
  // faces are real <img> tags now (never initials), so check for the hostile tag itself, not any image
  assert.doesNotMatch(html, /<img src=x/);
  assert.doesNotMatch(html.replace(/&lt;img src=x onerror=alert\(1\)&gt;/g, ''), /onerror=alert/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

// ---------- Groups: the Next line ----------

test('Groups: all published before the first class draws the Next line under the title, with a link to Classes', async () => {
  const data = await sample();
  for (const g of data.groups) g.status = 'Published';
  const vm = vmOf(data, { status: 'Onboarding' });
  assert.equal(vm.publish, null, 'nothing left to publish');
  const html = G.renderGroups(vm);
  assert.match(html, /id="ax-gp-h" tabindex="-1">Groups<\/h1><p class="nx-line" data-next><span>Groups are published\.<\/span><a class="nx-pill" href="\/admin-v3\/sessions"/);
  assert.equal((html.match(/data-next/g) || []).length, 1);
});

test('Groups: no Next line while some are Suggested, once classes run, or when the status is not known', async () => {
  const data = await sample();
  assert.equal(vmOf(data, { status: 'Onboarding' }).next, null);
  for (const g of data.groups) g.status = 'Published';
  for (const status of ['Running', 'Closing', 'Reviewing', '', undefined]) assert.equal(vmOf(data, { status }).next, null, String(status));
  assert.doesNotMatch(G.renderGroups(vmOf(data, { status: 'Running' })), /data-next/);
  assert.doesNotMatch(G.renderGroups(vmOf(await sample(), {})), /data-next/);
});

// ---------- Certificates: the two groups and Issue certificates ----------

const APPS = (rows) => new Map(rows.map((r, i) => [`a${i}`, fromApp(`a${i}`, { name: r.name, cohortId: r.cohort || 'c1', status: r.status || 'accepted', trackInterest: 'Technical AI Safety', completed: !!r.done, certificateId: r.cert || '' })]));
const CERTS = (ids) => new Map(ids.map((id) => [id, fromCert(id, { holderName: 'X', programme: 'P', cohort: 'Cohort 1', issuedAt: '2026-10-12T12:00:00Z' })]));
const COHORT = { id: 'c1', name: 'Cohort 1', endDate: '2026-10-12', running: false };
const build = (over = {}) => C.buildCertificates({ certs: new Map(), cohort: COHORT, today: '2026-11-20', status: 'Closed', apps: new Map(), mock: false, ...over });

test('Certificates: who gets one and who does not, for this cohort only, sorted, with the reason', () => {
  const apps = APPS([
    { name: 'Zoya', done: true },
    { name: 'Aarav', done: true },
    { name: 'Meera', done: false },
    { name: 'Other cohort', done: true, cohort: 'c2' },
    { name: 'Declined', done: true, status: 'rejected' },
    { name: 'Has one', done: true, cert: 'TAS-1' },
    { name: '', done: false },
  ]);
  const w = C.whoOf(apps, CERTS(['TAS-1']), { cohortId: 'c1' });
  assert.deepEqual(w.gets.map((x) => x.name), ['Aarav', 'Zoya']);
  assert.deepEqual(w.not.map((x) => x.name), ['Meera', 'No name given']);
  assert.equal(w.issued, 1);
  assert.equal(w.not[0].why, 'Not marked as completed');
  assert.equal(C.whoOf(apps, CERTS([]), { cohortId: 'c1' }).gets.length, 3, 'a certificate id with no record is not issued');
  assert.equal(C.whoOf(apps, CERTS(['TAS-1']), { all: true }).gets.length, 3, 'the sample counts every application');
});

test('Certificates: everyone is drawn as faces in state groups, each badge with the name and the reason (M3, M8)', () => {
  const apps = APPS([{ name: 'Aarav', done: true }, { name: 'Meera', done: false }]);
  const html = C.renderCertificates(build({ apps }));
  assert.match(html, /<span class="ce-gl">Ready to issue <i>1<\/i><\/span>/);
  assert.match(html, /<span class="ce-gl">Not yet <i>1<\/i><\/span>/);
  assert.match(html, /<b>Aarav<\/b><span>Technical AI Safety<\/span><\/span><span class="ce-st ce-ready">Ready to issue<\/span>/);
  assert.match(html, /<b>Meera<\/b><span>Technical AI Safety<\/span><\/span><span class="ce-st ce-notYet">Not marked as completed<\/span>/);
  assert.match(html, /class="avatar pt-face"/, 'faces, never initials');
  assert.doesNotMatch(C.renderCertificates(build({ apps: null })), /Ready to issue|Not yet/, 'applications that could not be read: no groups, no guess');
  assert.doesNotMatch(C.renderCertificates(build({ apps: APPS([]) })), /ce-grp/);
});

test('Certificates: everyone is shown, never a "Show all" fold (owner rule)', () => {
  const apps = APPS(Array.from({ length: 12 }, (_, i) => ({ name: `Person ${String(i).padStart(2, '0')}`, done: true })));
  const html = C.renderCertificates(build({ apps }));
  // every person in each drawing (the computer list and the phone list, which certificates.css shows by width)
  assert.equal(new Set(html.match(/<b>Person \d\d<\/b>/g) || []).size, 12);
  assert.doesNotMatch(html, /Show all|data-extra|data-who-more|\d+ more/);
  assert.match(html, /Ready to issue <i>12<\/i>/);
});

test('Certificates: hostile names are escaped', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const html = C.renderCertificates(build({ apps: APPS([{ name: evil, done: true }, { name: `"${evil}`, done: false }]) }));
  // faces are real <img> tags now, so check for the hostile tag itself
  assert.doesNotMatch(html, /<img src=x/);
  assert.doesNotMatch(html.replace(/&lt;img src=x onerror=alert\(1\)&gt;/g, ''), /onerror=alert/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('Certificates: Issue certificates is review mode only. Real mode never draws the button, even for a finished cohort', () => {
  const apps = APPS([{ name: 'Aarav', done: true }, { name: 'Meera', done: false }]);
  const real = build({ apps, mock: false });
  assert.equal(real.issue, null);
  assert.equal(C.barHtml(real), '');
  assert.match(C.renderCertificates(real), /Ready to issue <i>1<\/i>/, 'the groups are real data and are drawn');
  const review = build({ apps, mock: true });
  assert.deepEqual(review.issue, { gets: 1, not: 1, ok: true });
  assert.match(C.barHtml(review), /^<button type="button" class="p-button p-button-primary nx-main" data-issue aria-haspopup="dialog">Issue certificates<\/button>$/);
  assert.match(C.barHtml({ ...review, busy: true }), /disabled>Issuing</);
});

test('Certificates: no button for a running cohort, or when nobody gets one, or with no signatory', () => {
  const apps = APPS([{ name: 'Aarav', done: true }, { name: 'Meera', done: false }]);
  assert.equal(build({ apps, mock: true, status: 'Running' }).issue, null);
  assert.equal(build({ apps, mock: true, status: 'Onboarding' }).issue, null);
  assert.equal(build({ apps: APPS([{ name: 'Meera', done: false }]), mock: true }).issue, null);
  assert.equal(build({ apps: null, mock: true }).issue, null);
  const noSig = build({ apps, mock: true, sigsOk: false });
  assert.equal(noSig.issue.ok, false);
  assert.match(C.barHtml(noSig), /data-issue aria-haspopup="dialog" disabled>/);
  const sheet = C.issueSheetHtml(noSig.issue);
  assert.match(sheet, /Add the signatory name before issuing\./);
  assert.doesNotMatch(sheet, /data-issue-go/);
});

test('Certificates: the confirm says who gets one and who does not, with the count, then Issue', () => {
  const apps = APPS([{ name: 'A', done: true }, { name: 'B', done: true }, { name: 'C', done: false }, { name: 'D', done: false }, { name: 'E', done: false }]);
  const sheet = C.issueSheetHtml(build({ apps, mock: true }).issue);
  assert.match(sheet, /<h2 id="ax-sh-h" tabindex="-1">Issue 2 certificates\?<\/h2>/);
  assert.match(sheet, /2 people get a certificate\. 3 people do not get one\./);
  assert.match(sheet, /You can undo for 10 seconds after\./);
  assert.match(sheet, /data-close data-autofocus>Cancel<\/button><button type="button" class="p-button p-button-primary" data-issue-go>Issue 2 certificates<\/button>/);
  assert.doesNotMatch(sheet, DASHES);
  assert.equal(C.issueSheetHtml(null), '');
});

test('Certificates: one quiet line, the counts once (the faces strip), no count capsules, the finish line (no number tiles)', () => {
  const html = C.renderCertificates(C.buildCertificates({ certs: CERTS(['TAS-1']), cohort: COHORT, today: '2026-11-20', standing: { onTrack: 32, atRisk: 7, outOfReach: 2 }, rule: { sessions: 6, need: 5 }, status: 'Running', apps: null }));
  assert.match(html, /<div class="ce-lead"><p class="ce-sub">Everyone who qualifies has one\.<\/p><\/div>/);
  assert.doesNotMatch(html, /ce-big|ce-cap|Cannot finish|One miss left/, 'declutter review 25 Nov 2026: the counts are said once');
  assert.match(html, /Issued Mon 12 Oct/);
  assert.doesNotMatch(html, /ax-tile|stat-tile/, 'the three number tiles are gone');
  assert.equal(C.buildCertificates({ cohort: COHORT, today: '2026-11-20' }).finish, 'Cohort 1 finished on Mon 12 October');
});

// ---------- the toast: says what was done when the Undo time is up ----------

function fakeDoc() {
  const mk = (tag) => {
    const el = { tag, children: [], listeners: {}, attrs: {}, removed: false, _text: '' };
    Object.defineProperty(el, 'textContent', { get: () => el._text, set: (v) => { el._text = String(v); } });
    el.className = '';
    el.setAttribute = (k, v) => { el.attrs[k] = v; };
    el.append = (...c) => { c.forEach((x) => { x.parent = el; }); el.children.push(...c); };
    el.addEventListener = (t, f) => { el.listeners[t] = f; };
    el.remove = () => { el.removed = true; if (el.parent) el.parent.children = el.parent.children.filter((x) => x !== el); };
    el.querySelector = (sel) => el.children.find((c) => c.tag === sel) || null;
    return el;
  };
  const body = mk('body');
  // no #v2 frame here: the toast reads the dock height from it only when it is there (sessions.kit.js)
  return { body, createElement: mk, getElementById: () => null };
}

test('the toast: counts down with Undo, then says what was done and goes', () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  try {
    const doc = fakeDoc();
    const t = makeToast(doc);
    let undone = 0;
    t.show('Telling 32 people.', { seconds: 3, undo: () => undone++, done: '32 people were told.' });
    const el = doc.body.children[0];
    assert.equal(el.children[0].textContent, 'Telling 32 people.');
    assert.ok(el.querySelector('button'));
    mock.timers.tick(2000);
    assert.equal(el.children[0].textContent, 'Telling 32 people.');
    mock.timers.tick(1000);
    assert.equal(el.children[0].textContent, '32 people were told.');
    assert.equal(el.querySelector('button'), null, 'no Undo once the time is up');
    assert.equal(el.removed, false);
    mock.timers.tick(4000);
    assert.equal(el.removed, true, 'then the line goes');
    assert.equal(undone, 0);
  } finally {
    mock.timers.reset();
  }
});

test('the toast: without done it simply goes when the time is up, as before', () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  try {
    const doc = fakeDoc();
    const t = makeToast(doc);
    t.show('Class moved.', { seconds: 2, undo: () => {} });
    const el = doc.body.children[0];
    mock.timers.tick(2000);
    assert.equal(el.removed, true);
    t.show('Plain note.');
    const el2 = doc.body.children[0];
    mock.timers.tick(6000);
    assert.equal(el2.removed, true);
  } finally {
    mock.timers.reset();
  }
});

test('the toast: a new note while the done line shows replaces it and the old timer does not remove the new one', () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  try {
    const doc = fakeDoc();
    const t = makeToast(doc);
    t.show('Telling 1 person.', { seconds: 1, undo: () => {}, done: '1 person was told.' });
    mock.timers.tick(1000);
    t.show('Next note.', { seconds: 6 });
    const el = doc.body.children.find((c) => !c.removed);
    mock.timers.tick(4500);
    assert.equal(el.removed, false);
    assert.equal(el.children[0].textContent, 'Next note.');
  } finally {
    mock.timers.reset();
  }
});

// ---------- the sources ----------

test('the pages draw the line, the button and the confirm from the one module; no dash in the changed files', () => {
  assert.match(read('./groups.view.js'), /NS\.nextNote\('groups'/);
  assert.match(read('./feedback.view.js'), /NS\.nextNote\('feedback'/);
  assert.match(read('./applications.client.js'), /NS\.nextNote\('applications'/);
  assert.match(read('./certificates.view.js'), /NS\.issueWords/);
  assert.match(read('./groups.view.js'), /NS\.publishWords/);
  for (const f of ['./groups.view.js', './groups.client.js', './certificates.view.js', './certificates.client.js', './feedback.view.js', './applications.client.js', './sessions.kit.js', './nextstep.css']) {
    assert.doesNotMatch(read(f), DASHES, f);
  }
});

test('Publish groups is wired to the real calls; Issue certificates has no real call and works only in review mode', () => {
  const g = read('./groups.client.js');
  assert.match(g, /st\.api\.publish\(\{ cohortId: st\.cohortId, trackId: t\.id, typedTrackName: t\.name, sizesConfirmed: false, clashesConfirmed: false \}\)/);
  assert.match(g, /st\.api\.undo\(\{ cohortId: st\.cohortId, undoToken: tok \}\)/);
  const c = read('./certificates.client.js');
  assert.match(c, /if \(!R\.mock \|\| !m\.issue/, 'both the confirm and the issue refuse outside review mode');
  assert.equal((c.match(/!R\.mock \|\| !m\.issue/g) || []).length, 2);
  assert.doesNotMatch(c, /httpsCallable|firebase\/firebase-functions/);
});
