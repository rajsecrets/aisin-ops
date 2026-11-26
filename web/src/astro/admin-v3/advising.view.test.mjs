// Advising: the rules and the drawing (advising.view.js), the sample (advising.mock.js) and the Inbox request
// (advising.request.js).   node --test web/src/astro/admin-v3/advising.view.test.mjs
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import test from 'node:test';
import * as V from './advising.view.js';
import { mockSource, sampleCases, caseFromRequest } from './advising.mock.js';
import { PENDING_KEY, queueRequest, requestFromSubmission } from './advising.request.js';
import { VOICE_DEFAULT } from './settings.voice.js';
import { V3_PAGES } from './pages.js';
import { PARTS } from './shell.views.js';

const TODAY = '2026-11-25';
const here = (p) => new URL(p, import.meta.url);
const memStore = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};
const model = (over = {}) => ({ cases: sampleCases(TODAY), today: TODAY, view: 'caseload', sort: { key: 'next', dir: 'asc' }, open: null, preview: null, showClosed: false, voice: VOICE_DEFAULT, ...over });

test('overdue only when the date has passed and the case is open', () => {
  assert.equal(V.isOverdue({ next: '2026-11-24', stage: 'following' }, TODAY), true);
  assert.equal(V.isOverdue({ next: TODAY, stage: 'following' }, TODAY), false);
  assert.equal(V.isOverdue({ next: '2026-11-01', stage: 'closed' }, TODAY), false);
  assert.equal(V.isOverdue({ next: '', stage: 'met' }, TODAY), false);
});

test('the desk lists: triage, this week (overdue first), check-ins back, recent milestones', () => {
  const cs = sampleCases(TODAY);
  assert.deepEqual(V.toTriage(cs).map((c) => c.id), ['a1', 'a2']);
  const due = V.dueThisWeek(cs, TODAY);
  assert.ok(due.every((c) => c.next <= V.addDays(TODAY, 6) && c.stage !== 'closed'));
  assert.deepEqual(due.map((c) => c.next), [...due.map((c) => c.next)].sort());
  assert.ok(V.isOverdue(due[0], TODAY));
  assert.deepEqual(V.checkinsBack(cs).map((x) => x.c.id).sort(), ['a5', 'a6']);
  assert.ok(V.recentMilestones(cs, TODAY).every((x) => x.m.at >= V.addDays(TODAY, -30)));
});

test('outcomes count only people who said yes', () => {
  const o = V.outcomes(sampleCases(TODAY));
  assert.equal(o.notCounted, 1); // Meera said no
  assert.equal(o.people + o.notCounted, 8);
  assert.equal(o.kinds['Got a role'], 1);
  assert.ok(o.rate >= 0 && o.rate <= 100);
  assert.equal(V.outcomes([]).rate, null);
});

test('the check-in email is signed by the voice, Maithili by default', () => {
  const e = V.checkinEmail({ person: { name: 'Sneha Pillai' } }, VOICE_DEFAULT);
  assert.equal(e.lines[0], 'Hello Sneha,');
  assert.equal(e.lines.at(-1), 'Maithili, AI Safety India');
  assert.equal(V.checkinEmail({ person: { name: 'X' } }, { mode: 'org', org: 'AI Safety India' }).lines.at(-1), 'AI Safety India');
});

test('notes links: our own paths and https only, checked again when drawn (hostile values)', () => {
  for (const bad of ['javascript:alert(1)', ' JaVaScript:alert(1)', 'data:text/html,<b>', 'vbscript:x', 'http://example.com', '/\\evil.com', '"><img src=x onerror=alert(1)>', 'file:///c:/x', '', null, undefined, 42])
    assert.equal(V.safeNotesHref(bad), '', String(bad));
  assert.equal(V.safeNotesHref('/docs'), '/docs');
  assert.equal(V.safeNotesHref('https://docs.google.com/document/d/x'), 'https://docs.google.com/document/d/x');
  assert.equal(V.notesFrom('docs.google.com/document/d/abc').notes.kind, 'gdoc');
  assert.equal(V.notesFrom('javascript:alert(1)').ok, false);
  assert.equal(V.notesFrom('http://example.com').ok, false);
  const c = { ...sampleCases(TODAY)[2], notes: { kind: 'gdoc', href: 'javascript:alert(1)' } };
  const html = V.panelHtml(c, model());
  assert.doesNotMatch(html, /javascript:/i);
  assert.match(html, /Start notes from our template/);
});

test('names and questions are escaped everywhere', () => {
  const evil = { ...sampleCases(TODAY)[0], person: { uid: 'x', name: '<img src=x onerror=alert(1)>', city: '<b>', track: '<i>' }, question: '<script>x</script>' };
  for (const view of ['caseload', 'desk', 'outcomes']) {
    const html = V.renderPage(model({ cases: [evil], view }));
    assert.doesNotMatch(html, /<img src=x|<script>|<b>|<i>/, view);
  }
  assert.doesNotMatch(V.panelHtml(evil, model()), /<img src=x|<script>/);
});

test('caseload: compact kit table, crimson only on overdue, closed hidden', () => {
  const html = V.caseloadHtml(model());
  assert.match(html, /class="pt-table pt-d-compact/);
  assert.equal((html.match(/data-row="/g) || []).length, 7);
  assert.doesNotMatch(html, /Rohan Nair/);
  const late = (html.match(/class="adv-late"/g) || []).length;
  assert.equal(late, sampleCases(TODAY).filter((c) => V.isOverdue(c, TODAY)).length);
  assert.match(html, /data-ctx="row"/);
});

test('course colours come from the website, never blue or violet', () => {
  assert.equal(V.trackOf('Technical AI Safety'), 'tech');
  assert.equal(V.trackOf('AI Governance'), 'gov');
  assert.equal(V.trackOf('Technical AI Governance'), 'tag');
  assert.doesNotMatch(V.trackPill('Technical AI Safety'), /pt-c-blue|pt-c-violet/);
  const css = readFileSync(here('./advising.css'), 'utf8');
  assert.match(css, /#5A1A2A/);
  assert.match(css, /#123B3D/);
});

test('desk: four sections; the triage card has its three actions; panel has timeline, steps and preview', () => {
  const html = V.deskHtml(model());
  for (const t of ['To triage', 'Follow-ups this week', 'Check-ins back', 'Milestones']) assert.match(html, new RegExp(t));
  assert.match(html, /data-act="accept"[\s\S]*data-act="refer"[\s\S]*data-act="decline"/);
  const c = sampleCases(TODAY)[3];
  const p = V.panelHtml(c, model({ preview: c.id }));
  assert.match(p, /class="adv-tl"/);
  assert.match(p, /type="checkbox"/);
  assert.match(p, /Maithili sends this on/);
  assert.match(p, /Open the notes doc/);
  assert.equal(V.renderPage(model({ cases: [] })).includes('No one is being advised yet'), true);
});

test('who may open it', () => {
  assert.equal(V.canOpen({ role: 'admin' }), true);
  assert.equal(V.canOpen({ role: 'operator', powers: { '*': ['inbox'] } }), true);
  assert.equal(V.canOpen({ role: 'operator', powers: { c1: ['inbox'] } }), false);
  assert.equal(V.canOpen({ role: 'reviewer' }), false);
  assert.equal(V.canOpen(null), false);
});

test('the sample: changes in memory with Undo; states', async () => {
  const s = mockSource({ today: TODAY, store: memStore() });
  const cs = await s.cases();
  const undo = s.accept('a1', s.advisors[0]);
  assert.equal(cs.find((c) => c.id === 'a1').stage, 'matched');
  undo();
  assert.equal(cs.find((c) => c.id === 'a1').stage, 'requested');
  s.setNext('a3', '2026-12-09');
  assert.equal(cs.find((c) => c.id === 'a3').next, '2026-12-09');
  assert.deepEqual(await mockSource({ state: 'empty', today: TODAY, store: memStore() }).cases(), []);
  await assert.rejects(mockSource({ state: 'error', today: TODAY, store: memStore() }).cases());
});

test('Inbox "Create Advising request": queued once, shown in Advising, no email copied', async () => {
  const store = memStore();
  const sub = { id: 'sub9', type: 'advising', person: 'Tara Sen', email: 'tara@example.com', city: 'Goa', answers: { stage: 'Student', side: 'AI Governance', stuck: 'Where do I start?' } };
  assert.equal(queueRequest(sub, store), true);
  assert.equal(queueRequest(sub, store), false);
  assert.doesNotMatch(store.getItem(PENDING_KEY), /example\.com/);
  const cs = await mockSource({ today: TODAY, store }).cases();
  assert.equal(cs[0].person.name, 'Tara Sen');
  assert.equal(cs[0].stage, 'requested');
  assert.equal((await mockSource({ today: TODAY, store }).cases()).filter((c) => c.person.name === 'Tara Sen').length, 1);
  assert.equal(requestFromSubmission({ person: 'a\u0000b' }).name, 'a b');
  assert.equal(caseFromRequest({ id: '<x>' }, TODAY, 0).id, 'new-x');
  const inbox = readFileSync(here('./inbox.client.js'), 'utf8');
  assert.match(inbox, /R\.mock && isCareerAdvice\(s\)/);   // sample mode only: the career form, or a Contact career pill
});

test('the page is registered: a space in the sidebar, a page file, mock loaded only in review mode', () => {
  assert.ok(V3_PAGES.includes('advising'));
  assert.ok(PARTS.some((p) => p.id === 'advising' && p.page === 'advising'));
  assert.ok(existsSync(here('../pages/admin-v3/advising.astro')));
  const client = readFileSync(here('./advising.client.js'), 'utf8');
  assert.match(client, /R\.mock \? \(await import\('\.\/advising\.mock\.js'\)\)/);
  assert.doesNotMatch(client, /^import .*advising\.mock/m);
  assert.doesNotMatch(readFileSync(here('./advising.view.js'), 'utf8') + client, /[\u2013\u2014]/);
});

test('right-click: one Move to item that opens the stages, never a row of Move to items (U93)', () => {
  const src = readFileSync(new URL('./advising.client.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /label: `Move to \$\{/);
  assert.match(src, /\{ key: 'move', label: 'Move to' \}/);
  assert.match(src, /else if \(k === 'move'\) pickStage\(/);
});
