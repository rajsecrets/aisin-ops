// The old admin brought into /admin-v2/ (2.11): Forms, Inbox, Analytics, Applications, Certificates, Organisations.
// node --test src/astro/admin-v2/old-admin.test.mjs   (pure views and models; the pages are checked in the browser)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { OPERATOR } from '../../../../shared/schemas/cohort-limits.js';
import * as A from './applications.view.js';
import * as An from './analytics.view.js';
import * as C from './certificates.view.js';
import * as F from './forms.view.js';
import * as I from './inbox.view.js';
import * as O from './orgs.view.js';
import * as S from './shell.js';
import { MOCK_PEOPLE } from './shell.mock.js';
import { csvText, reviewOf } from './inbox.kit.js';

const dir = fileURLToPath(new URL('.', import.meta.url));
const root = fileURLToPath(new URL('../../../', import.meta.url));
const json = (p) => JSON.parse(readFileSync(root + p, 'utf8'));
const D = json('src/astro/admin/admin.mock.json');
const KEYS = ['forms', 'inbox', 'analytics', 'applications', 'certificates', 'orgs'];
const EVIL = '<img src=x onerror=alert(1)>';
const fills = (h) => (h.match(/class="cm-btn fill"/g) || []).length;
const buttons = (h) => (h.match(/class="cm-btn (fill|gray)"/g) || []).length;
const NOW = new Date('2026-10-20T11:30:00+05:30');
const admin = { uid: 'kr', name: 'Kavya Rao', role: 'admin' };
const reviewer = { uid: 'lo', name: 'Lina Okafor', role: 'reviewer', canShortlist: true };

test('law 17: the sidebar is Today, People, Groups, Sessions, Feedback, Forms; More holds the rest in order', () => {
  assert.deepEqual(S.SIDEBAR_KEYS, ['today', 'people', 'groups', 'sessions', 'feedback', 'forms']);
  assert.deepEqual(S.MORE_KEYS, ['applications', 'inbox', 'analytics', 'certificates', 'orgs', 'cohorts', 'docs', 'growth', 'settings']);
  const owner = MOCK_PEOPLE.owner;
  const html = S.sidebarHtml({ me: owner, cohort: { id: 'mock-cohort-2', name: 'Cohort 2', status: 'Planning' }, cohorts: [], review: { mock: true }, active: 'forms', badges: {}, base: '/', ctx: { now: 0 }, rail: false }, { esc: (s) => String(s).replace(/</g, '&lt;'), icon: () => '<svg></svg>', limits: { OPERATOR } });
  const order = [...html.matchAll(/data-key="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ['today', 'people', 'groups', 'sessions', 'feedback', 'forms']);
  assert.match(html, /aria-current="page" data-key="forms"/);
});

test('powers: one new power per admin-only area, off for every operator by default', () => {
  for (const p of ['forms', 'inbox', 'analytics', 'orgs']) {
    assert.ok(OPERATOR.powers.includes(p), p);
    assert.ok(OPERATOR.offByDefault.includes(p), p);
  }
  const byKey = Object.fromEntries(S.NAV.map((n) => [n.key, n.powers]));
  assert.deepEqual(byKey.forms, ['forms']);
  assert.deepEqual(byKey.inbox, ['inbox']);
  assert.deepEqual(byKey.analytics, ['analytics']);
  assert.deepEqual(byKey.orgs, ['orgs']);
  assert.deepEqual(byKey.applications, ['review', 'decide']); // reviewers had it in the old admin
  assert.deepEqual(byKey.certificates, ['certificates']);
  const keys = (me, c) => S.navFor(me, c, { OPERATOR }).map((n) => n.key);
  assert.ok(KEYS.every((k) => keys(MOCK_PEOPLE.owner, 'mock-cohort-2').includes(k)));
  assert.ok(!keys(MOCK_PEOPLE.operator, 'mock-cohort-2').some((k) => KEYS.includes(k)));
  assert.deepEqual(keys(MOCK_PEOPLE.reviewer, 'mock-cohort-3'), ['today', 'applications']);
  assert.ok(keys({ role: 'operator', powers: { '*': ['inbox'] } }, 'mock-cohort-2').includes('inbox'));
});

test('Ctrl K: search finds each new page by name and its actions by their verbs', () => {
  const m = { me: MOCK_PEOPLE.owner, cohort: { id: 'mock-cohort-2' }, cohorts: [], review: { mock: true }, zoneInfo: { show: false }, size: 'desktop' };
  const index = S.searchIndex(m, { limits: { OPERATOR } });
  for (const [label] of [['Forms'], ['Applications'], ['Inbox'], ['Analytics'], ['Certificates'], ['Organisations']]) assert.equal(S.findIn(index, label)[0].label, label);
  for (const [q, label] of [['new form', 'New form'], ['reply', 'Reply to a message'], ['templates', 'Edit email templates'], ['funnel', 'See the apply funnel'], ['issue', 'Issue certificates'], ['approve', 'Approve a request'], ['assign rev', 'Assign reviewers'], ['directory', 'Organisations'], ['site status', 'See site status']])
    assert.ok(S.findIn(index, q, { limit: 40 }).some((e) => e.label === label), `${q} finds ${label}`);
  const op = S.searchIndex({ ...m, me: MOCK_PEOPLE.operator }, { limits: { OPERATOR } });
  assert.ok(!op.some((e) => ['Forms', 'Inbox', 'Analytics', 'Organisations'].includes(e.label)));
});

test('each screen has its page, its registry lines and no dash', { skip: 'stays with the website (public pages and generators are not in the app)' }, () => {
  const pages = readFileSync(`${root}tools/astro-pages.mjs`, 'utf8');
  const inv = json('docs/migration/url-inventory.json');
  const pkg = readFileSync(`${root}package.json`, 'utf8');
  assert.match(pkg, /src\/astro\/admin-v2\/old-admin\.test\.mjs/);
  for (const k of KEYS) {
    assert.ok(existsSync(`${root}src/astro/pages/admin-v2/${k}.astro`), k);
    assert.match(readFileSync(`${root}src/astro/pages/admin-v2/${k}.astro`, 'utf8'), new RegExp(`active="${k}"`));
    assert.ok(pages.includes(`'admin-v2/${k}.html'`), k);
    for (const p of [`/admin-v2/${k}`, `/admin-v2/${k}.html`, `/admin-v2/${k}/`]) assert.ok(inv.some((e) => e.path === p), p);
    for (const ext of ['astro', 'view.js', 'client.js']) assert.doesNotMatch(readFileSync(`${dir}${k}.${ext}`, 'utf8'), /[—–]/, `${k}.${ext}`);
  }
  for (const f of ['inbox.kit.js', 'inbox.kit.css']) assert.doesNotMatch(readFileSync(dir + f, 'utf8'), /[—–]/, f);
  // 2.11: the old pages left the site (301s to these screens, test/admin-pages.test.mjs)
  for (const p of ['admin', 'admin-settings', 'admin-certificates', 'admin-orgs']) assert.ok(!existsSync(`${root}src/astro/pages/${p}.astro`), p);
});

test('review states are read locally and dropped on the live host', () => {
  assert.deepEqual([reviewOf('?mock=1&state=reply', 'localhost').mock, reviewOf('?mock=1&state=reply', 'localhost').state], [true, 'reply']);
  const live = reviewOf('?mock=1&state=reply', 'aisafetyindia.org');
  assert.deepEqual([live.mock, live.state], [false, null]);
  assert.equal(reviewOf('?state=<x>', 'localhost').state, null);
  assert.equal(csvText([['=1+1', 'a"b']]), '"\'=1+1","a""b"');
});

// ---------- Applications ----------
test('Applications: the status machine is the old one, a move through review is two steps', () => {
  assert.deepEqual(A.pathTo('received', 'shortlisted', admin), ['review', 'shortlisted']);
  assert.deepEqual(A.pathTo('applied', 'accepted', admin), ['review', 'shortlisted', 'accepted']);
  assert.equal(A.pathTo('withdrawn', 'accepted', admin), null);
  assert.deepEqual(A.pathTo('received', 'shortlisted', reviewer), ['review', 'shortlisted']);
  assert.equal(A.pathTo('review', 'accepted', reviewer), null);
  assert.equal(A.pathTo('review', 'shortlisted', { ...reviewer, canShortlist: false }), null);
});

test('Applications: two reviews each, admins see the average and reviewers only their own', () => {
  const apps = A.hydrateMock(D);
  assert.equal(apps.length, D.apps.length);
  assert.ok(apps.every((a) => a.assignedTo.length <= 2 && new Set(a.assignedTo).size === a.assignedTo.length));
  const two = apps.find((a) => Object.keys(a.R).length === 2);
  assert.ok(two);
  assert.equal(A.scoreOf(two, admin).n, 2);
  const mine = A.scoreOf(two, { uid: 'nobody', role: 'reviewer' });
  assert.equal(mine.score, null);
  const S0 = { seg: 'needs', q: '', cohort: 'cohort-2', track: '', status: '', sort: 'new' };
  const c = A.counts(apps, S0, admin);
  assert.ok(c.needs > 0 && c.all >= c.needs && c.all >= c.decided);
  assert.ok(A.listOf(apps, S0, admin).every((a) => ['received', 'review'].includes(a.status)));
  assert.ok(A.listOf(apps, { ...S0, seg: 'queue' }, admin).every((a) => a.assignedTo.includes('kr')));
});

test('Applications: the list and sheets follow the laws and escape every value', () => {
  const apps = A.hydrateMock(D);
  apps[0].name = EVIL;
  apps[0].answers.wn = EVIL;
  const vm = { apps, S: { seg: 'all', q: '', cohort: 'all', track: '', status: '', sort: 'new' }, me: admin, cohorts: D.cohorts, now: NOW, admin: true };
  const list = A.renderList(vm);
  assert.equal((list.match(/<h1/g) || []).length, 1);
  assert.equal(fills(list), 0);
  assert.doesNotMatch(list, /<img src=x/);
  assert.match(list, /Show 50 more/);
  const sheet = A.renderApp(apps[0], { me: admin, team: A.MOCK_TEAM(D), closed: false, cohorts: D.cohorts, next: apps[1] });
  assert.doesNotMatch(sheet, /<img src=x/);
  assert.equal(fills(sheet), 1);
  assert.ok(buttons(sheet) <= 2);
  assert.match(sheet, /data-act="score"/);
  assert.match(sheet, /Reviews, \d of 2/);
  assert.doesNotMatch(A.renderApp(apps[0], { me: reviewer, team: [], closed: false, cohorts: D.cohorts }), /Reviews, /, 'blind review');
  assert.doesNotMatch(A.renderApp(apps[0], { me: admin, team: [], closed: true, cohorts: D.cohorts }), /data-act="decide"/, 'a closed cohort is read only');
  for (const h of [A.renderDecide(apps[1], admin), A.renderConfirm(apps[1], 'accepted'), A.renderFilter(vm.S, D.cohorts)]) assert.ok(fills(h) <= 1 && buttons(h) <= 2);
});

// ---------- Inbox ----------
test('Inbox: every old form, the mock messages and the three tabs', () => {
  assert.deepEqual(I.FTYPES, ['advising', 'volunteer', 'project', 'org', 'contact', 'hub-join', 'group-docs', 'uni-group']);
  for (const t of I.FTYPES) assert.ok(I.FQ[t]);
  const subs = I.mockSubs(D, A.MOCK_TEAM(D));
  assert.equal(subs.length, D.subs.length);
  const apps = A.hydrateMock(D);
  const tpls = I.defaultTemplates();
  for (const tab of ['forms', 'emails', 'templates']) {
    const h = I.renderHome({ subs, tab, apps, tpls, testMode: false, admin: true });
    assert.equal((h.match(/<h1/g) || []).length, 1, tab);
    assert.equal(fills(h), 0, tab);
  }
  assert.match(I.renderHome({ subs, tab: 'emails', apps, tpls }), /not yet emailed/);
  const S0 = { status: '', q: '', mine: false, sort: 'new' };
  assert.ok(I.formRows(subs, 'advising', S0, admin).length > 0);
  assert.ok(I.formRows(subs, 'advising', { ...S0, status: 'new' }, admin).every((s) => s.status === 'new'));
});

test('Inbox: the sheets keep one filled button and escape what people sent', () => {
  const subs = I.mockSubs(D, A.MOCK_TEAM(D));
  const s = subs[0];
  s.name = EVIL;
  s.answers.done = EVIL;
  const h = I.renderSub(s, { team: A.MOCK_TEAM(D), me: admin, admin: true, noting: false });
  assert.doesNotMatch(h, /<img src=x/);
  assert.equal(fills(h), 1);
  assert.match(h, /data-act="reply"/);
  const r = I.renderReply(s, { admin: true, testMode: true, meFirst: 'Kavya' });
  assert.match(r, /Open email app/);
  assert.match(I.renderReply(s, { admin: true, testMode: false, meFirst: 'Kavya' }), /Send reply/);
  const apps = A.hydrateMock(D);
  const list = I.toEmail(apps, 'accepted');
  const b = I.renderBulk({ list, tpls: I.defaultTemplates(), tplId: 'accepted', cur: 0, cohorts: D.cohorts, me: admin, group: 'accepted', testMode: false });
  assert.match(b, new RegExp(`Email ${list.length} people`));
  assert.match(b, /You have a place in Cohort 2/);
  assert.equal(fills(b), 1);
  for (const x of [I.renderDelete(subs[1]), I.renderTemplate(I.defaultTemplates()[0], { admin: true, sample: apps[0] })]) assert.ok(fills(x) === 1 && buttons(x) <= 2);
});

// ---------- Analytics ----------
test('Analytics: the old sample series, a few key numbers first, the rest behind rows', () => {
  const r = An.rangeOf('30', NOW, null);
  assert.equal(r.n, 30);
  assert.equal(r.end, '2026-10-19');
  const apps = A.hydrateMock(D).filter((a) => a.cohort === 'cohort-2');
  const docs = An.mockDocs(r);
  assert.ok(docs.length >= 60);
  const Dd = An.shape(r, docs, An.submitsOf(apps, r.prev.start, r.end), 300, 250);
  assert.equal(Dd.cur.length, 30);
  assert.ok(Dd.any);
  const status = An.mockStatus(NOW, false);
  const h = An.renderPage({ D: Dd, state: 'normal', range: '30', cohort: { name: 'Cohort 2' }, status, mock: true, now: NOW });
  assert.equal(fills(h), 0);
  for (const t of ['Visitors', 'Applications submitted', 'Conversion', 'Site right now', 'Apply funnel', 'Top pages', 'Where visitors come from', 'Events page to Luma']) assert.ok(h.includes(t), t);
  for (const k of ['chart', 'funnel', 'pages', 'sources', 'luma', 'numbers', 'counted', 'status']) assert.ok(An.renderSheet(k, { D: Dd, status, now: NOW, src: 'campaigns' }).includes('<h2'), k);
  assert.match(An.chartSvg(Dd), /^<svg class="an-chart"/);
  assert.match(An.renderSheet('status', { D: Dd, status: An.mockStatus(NOW, true), now: NOW }), /Ongoing/);
  assert.match(An.renderPage({ D: Dd, state: 'error', range: '30', status, now: NOW, err: 'permission-denied' }), /for admins/);
  assert.equal(An.csvRows(Dd).length, 31);
});

// ---------- Forms ----------
test('Forms: the old builder rules (answer ids, tidy, move) and the list of every form', () => {
  const base = json('src/astro/admin/admin-settings.form.json');
  const pub = F.normForm({ ...base, version: 2 });
  const draft = F.normForm(JSON.parse(JSON.stringify(pub)));
  assert.equal(F.isDirty(draft, pub), false);
  assert.match(F.nextQ(draft, pub), /^q\d+$/);
  const t = F.tidyQ({ ...draft.questions[0], type: 'single', options: [' a ', '', 'b'], maxWords: 10 });
  assert.deepEqual(t.options, ['a', 'b']);
  assert.equal(t.maxWords, null);
  const first = draft.questions[0];
  assert.equal(F.moveQ(draft, first.id, -1), false);
  assert.equal(F.moveQ(draft, first.id, 1), true);
  assert.equal(F.isDirty(draft, pub), true);
  const forms = [{ id: 'cohort-2', name: 'Cohort 2', pub, draft, dirty: true }];
  const list = F.renderList({ forms });
  assert.equal(fills(list), 1, 'New form is the one filled button');
  assert.match(list, /Cohort 2 application/);
  for (const ty of I.FTYPES) assert.ok(list.includes(I.FT[ty].label), ty);
  const ed = F.renderEditor(forms[0], { apps: 12 });
  assert.equal(fills(ed), 1);
  assert.match(ed, /Draft: changes not published/);
  assert.match(ed, /Add question/);
  const q = F.renderQuestion({ ...first, label: EVIL }, { isNew: false, published: true, sectionTitle: 'x' });
  assert.doesNotMatch(q, /<img src=x/);
  assert.equal(fills(q), 1);
  assert.match(F.renderNew({ cohorts: [{ id: 'cohort-1', name: 'Cohort 1' }], forms }), /Make the form/);
  assert.match(F.renderPublish(forms[0], 12), /Publish version 3\?/);
  assert.deepEqual(Object.keys(F.publishShape(draft, 3)), ['version', 'sections', 'questions']);
});

// ---------- Certificates ----------
test('Certificates: ready to issue then issued, the sheets of the old page', () => {
  const M = json('src/astro/admin/admin-certificates.mock.json');
  const apps = new Map(M.apps.map((a) => [a.id, C.fromApp(a.id, a)]));
  const certs = new Map(M.certs.map((c) => [c.id, C.fromCert(c.id, c)]));
  const rows = C.rowsOf(apps, certs);
  const ready = rows.filter((r) => r.kind === 'ready');
  assert.ok(ready.length > 0);
  assert.equal(rows.filter((r) => r.kind === 'issued').length, certs.size);
  assert.ok(rows.indexOf(ready[0]) < rows.findIndex((r) => r.kind === 'issued'));
  const cfg = Object.fromEntries(Object.entries(json('src/data/certificate.json')).filter(([k]) => !k.startsWith('_')));
  const cohorts = new Map(M.cohorts.map((c) => [c.id, c]));
  const vm = { rows, apps, certs, cohorts, cfg, today: '2026-10-20', sigsOk: true, mock: true, tab: 'all', q: '' };
  const list = C.renderList(vm);
  assert.equal(fills(list), 1);
  assert.equal(C.completionFor(cohorts, 'cohort-2', 'x'), '2026-10-12');
  for (const h of [C.renderIssue(vm), C.renderRow(ready[0], vm), C.renderRow(rows.find((r) => r.cert), vm), C.renderMark({ ...vm, sel: new Map() }), C.renderDelete(rows.find((r) => r.cert))]) assert.ok(fills(h) <= 1 && buttons(h) <= 2);
  assert.match(C.renderList({ ...vm, sigsOk: false }), /disabled/);
});

// ---------- Organisations ----------
test('Organisations: the rules limits, requests become entries, and the tabs', () => {
  assert.equal(O.check({ name: '', slug: 'Bad Slug', type: 'x', city: '' }, { isNew: true }).ok, false);
  const ok = O.check({ name: 'Kerala Lab', slug: 'kerala-lab', type: 'community', city: 'Kochi', website: 'example.com', focus: 'a, b' }, { isNew: true, taken: () => false });
  assert.equal(ok.ok, true);
  assert.equal(ok.o.website, 'https://example.com');
  assert.deepEqual(ok.o.focus, ['a', 'b']);
  assert.equal(O.check({ ...ok.o, focus: 'a' }, { isNew: true, taken: () => true }).bad.slug, 'This address is taken by another entry.');
  const r = O.fromReq('r1', { status: 'new', name: 'Meera', email: 'm@example.com', answers: { orgName: 'Kerala Responsible AI Lab', kind: 'Responsible AI initiative', city: 'Kochi', website: 'example.com/k', oneLine: 'Workshops.', listOk: true } });
  assert.deepEqual([O.orgFromReq(r).slug, O.orgFromReq(r).type, O.orgFromReq(r).status], ['kerala-responsible-ai-lab', 'community', 'published']);
  const starter = json('src/data/orgs.json').orgs;
  const orgs = new Map(starter.slice(0, 3).map((o) => [o.slug, O.fromOrg(o.slug, { ...o, name: o.slug === starter[0].slug ? EVIL : o.name })]));
  const reqs = new Map([['r1', r]]);
  for (const tab of ['all', 'published', 'hidden', 'requests']) {
    const h = O.renderList({ orgs, reqs, tab, q: '', starter, ready: true });
    assert.equal(fills(h), 1, tab);
    assert.doesNotMatch(h, /<img src=x/);
  }
  assert.match(O.renderList({ orgs, reqs, tab: 'all', q: '', starter, ready: true }), /Import the starter list/);
  for (const h of [O.renderOrg([...orgs.values()][1]), O.renderNew({ name: '', slug: '', type: 'community', focus: [] }), O.renderReq(r, O.orgFromReq(r), {}, orgs), O.renderImport(3), O.renderDelete([...orgs.values()][1])]) assert.ok(fills(h) <= 1 && buttons(h) <= 2);
});

test('S4: the review notes field tells the truth: reviewers who gave their verdict and admins read notes (rules verdictGiven)', () => {
  const src = readFileSync(new URL('./applications.view.js', import.meta.url), 'utf8');
  assert.match(src, /Visible to the reviewers who have given their verdict and to admins/);
  assert.doesNotMatch(src, /Visible to you and admins|Visible to admins only/);
});
