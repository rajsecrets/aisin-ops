// Projects (docs/build/PROJECTS-PLAN.md): the rules and the drawing. The reading queue, people who could help (opted in
// only), gone quiet, the four promotion checks, the hidden reads, the window of rows, the course colours, escaping, the
// right-click hooks, no dashes, and the sample loaded only in sample mode.
//   node --test web/src/astro/admin-v3/projects.view.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { esc } from '../../static/esc.js';
import * as V from './projects.view.js';
import * as VD from './projects.verdict.js';
import { mockSource, cohortProjects, HELPERS } from './projects.mock.js';
import { mayDecide, mayOpen, readDoc, readsOf } from './projects.client.js';

V.useEscape(esc);
const TODAY = '2026-11-25';
const ME = { uid: 'mock-owner', name: 'Kavya Rao', role: 'admin' };
const READER = { uid: 'r1', name: 'Lina Das', role: 'operator', powers: { '*': ['review'] } };
const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const here = (f) => readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
const proj = (o = {}) => ({ id: 'p', space: 'cohort', title: 'T', track: 'technical', stage: 'submitted', source: { kind: 'cohort', name: 'Cohort 2, Technical' }, team: [{ uid: 'a', name: 'Asha Verma', role: 'Lead' }], needs: [], links: [], readers: [], reads: {}, submitted: '2026-11-01', updated: '2026-11-01', history: [], ...o });

test('the sample: 2,000 cohort and hackathon projects plus our own, every date counted back from today', async () => {
  const src = mockSource({ me: ME, today: TODAY });
  const d = await src.load();
  const cz = d.projects.filter((p) => p.space === 'cohort');
  assert.equal(cz.length, 2000);
  assert.ok(d.projects.filter((p) => p.space === 'aisin').length >= 4);
  for (const p of d.projects) {
    assert.ok(p.submitted <= TODAY && p.updated <= TODAY, p.id);
    assert.ok(Object.hasOwn(V.TRACKS, p.track), p.id);
  }
  assert.equal(V.readingQueue(cz, ME).length, 12, 'twelve waiting for the signed-in reviewer');
  assert.equal(new Set(d.projects.map((p) => p.id)).size, d.projects.length, 'ids are unique');
});

test('the reading queue: assigned to me, not read by me, still to read, oldest first', () => {
  const list = [
    proj({ id: 'a', readers: ['mock-owner'], submitted: '2026-11-10' }),
    proj({ id: 'b', readers: ['mock-owner'], submitted: '2026-11-02' }),
    proj({ id: 'c', readers: ['mock-owner'], reads: { 'mock-owner': { verdict: 'yes', at: '2026-11-20' } } }),
    proj({ id: 'd', readers: ['someone'] }),
    proj({ id: 'e', readers: ['mock-owner'], stage: 'accepted' }),
  ];
  assert.deepEqual(V.readingQueue(list, ME).map((p) => p.id), ['b', 'a']);
  assert.deepEqual(V.readingQueue(list, null), []);
});

test('people who could help: opted in only, never the team, what the project needs, its track, two at most', () => {
  const p = proj({ needs: ['mentoring', 'compute'], team: [{ uid: 'pj-dev', name: 'Dev', role: 'Lead' }] });
  const got = V.helpersFor(p, HELPERS);
  assert.ok(got.length <= 2 && got.length > 0);
  for (const h of got) {
    assert.equal(h.optIn, true);
    assert.notEqual(h.uid, 'pj-dev');
    assert.ok(h.can.some((c) => p.needs.includes(c)));
    assert.ok(h.track === 'technical' || h.track === 'both');
  }
  // someone who did not opt in is never suggested, even when they fit
  assert.deepEqual(V.helpersFor(proj({ needs: ['funding'], track: 'both' }), HELPERS.filter((h) => !h.optIn)), []);
  assert.deepEqual(V.helpersFor(proj({ needs: [] }), HELPERS), [], 'no needs, no suggestions');
});

test('gone quiet: more than 30 days with no update on a live project only', () => {
  assert.equal(V.isQuiet(proj({ stage: 'accepted', updated: '2026-10-20' }), TODAY), true);
  assert.equal(V.isQuiet(proj({ stage: 'accepted', updated: '2026-10-30' }), TODAY), false);
  assert.equal(V.isQuiet(proj({ stage: 'submitted', updated: '2026-09-01' }), TODAY), false, 'a submission waiting to be read is not quiet');
  assert.equal(V.isQuiet(proj({ space: 'aisin', stage: 'active', updated: '2026-10-01' }), TODAY), true);
  assert.equal(V.isQuiet(proj({ space: 'aisin', stage: 'showcased', updated: '2026-01-01' }), TODAY), false);
});

test('promotion: four plain checks; Promote only when all four are met', () => {
  const strong = { r1: { verdict: 'yes', at: '1' }, r2: { verdict: 'strong_yes', at: '2' } };
  const p = proj({ stage: 'accepted', reads: strong, links: [{ label: 'Slides', url: 'https://example.org/s' }] });
  assert.equal(V.readyToPromote(p, { support: new Set(['mentoring']) }), true);
  assert.equal(V.readyToPromote(p, { support: new Set() }), false, 'what we will help with');
  assert.equal(V.readyToPromote({ ...p, reads: { r1: strong.r1 } }, { support: new Set(['mentoring']) }), false, 'two reads');
  assert.equal(V.readyToPromote({ ...p, reads: { ...strong, r2: { verdict: 'no', at: '2' } } }, { support: new Set(['mentoring']) }), false, 'both strong');
  assert.equal(V.readyToPromote({ ...p, links: [] }, { support: new Set(['mentoring']) }), false, 'a write-up link');
  assert.equal(V.readyToPromote({ ...p, links: [] }, { support: new Set(['mentoring']), link: 'https://example.org/w' }), true, 'added in the sheet');
  assert.equal(V.readyToPromote({ ...p, links: [{ label: 'Slides', url: 'javascript:alert(1)' }] }, { support: new Set(['mentoring']) }), false, 'only a safe https link counts');
  assert.equal(V.readyToPromote({ ...p, team: [{ uid: 'a', name: 'A', role: 'Member' }] }, { support: new Set(['mentoring']) }), false, 'a lead');
  const html = V.promoteSheetHtml({ ...p, links: [] }, { support: new Set() }, { maithili: { uid: 'maithili', name: 'Maithili' } });
  assert.match(html, /data-promote disabled/);
  assert.match(html, /2 of 4 ready/);
  assert.match(html, /Maithili will write to the team/);
});

test('the reads stay hidden until you give yours (admins see them); split needs a third read', () => {
  const p = proj({ readers: ['r1', 'x'], reads: { x: { verdict: 'strong_yes', at: '1' }, y: { verdict: 'no', at: '2' } } });
  const ctx = (me) => ({ me, today: TODAY, names: new Map([['x', 'Zoya Khan'], ['y', 'Meera Nair']]), people: [], canRead: true, canEdit: true });
  const reader = V.panelHtml(p, ctx(READER));
  assert.doesNotMatch(reader, /Strong yes<\/b>|Zoya Khan/, 'no verdict words before your own read');
  assert.match(reader, /2 other reads, hidden until you give yours/);
  assert.match(reader, /data-verdict="strong_no"[\s\S]*<kbd>1<\/kbd>/);
  assert.doesNotMatch(V.rowHtml({ p }, 0, ctx(READER)), /Strong yes/, 'the table hides them too');
  const after = { ...p, reads: { ...p.reads, r1: { verdict: 'yes', at: '3' } } };
  assert.match(V.panelHtml(after, ctx(READER)), /Zoya Khan[\s\S]*Strong yes/);
  assert.match(V.rowHtml({ p }, 0, ctx(ME)), /Strong yes, No/);
  assert.equal(VD.isSplit(p), true);
  assert.match(V.rowHtml({ p }, 0, ctx(ME)), /split/);
});

test('the table: filters, views, sort, groups with the reader first, and a window of rows', () => {
  const list = cohortProjects(TODAY, ME);
  const tech = V.filterCohort(list, { view: 'all', track: 'technical' }, ME, TODAY);
  assert.ok(tech.length && tech.every((p) => p.track === 'technical'));
  assert.ok(V.filterCohort(list, { view: 'review' }, ME, TODAY).every((p) => p.stage === 'submitted' || p.stage === 'reviewed'));
  assert.equal(V.filterCohort(list, { view: 'all', mine: true }, ME, TODAY).length, 12);
  const vc = V.viewCounts(list, { view: 'all' }, ME, TODAY);
  assert.equal(vc.all, 2000);
  const sorted = V.sortCohort(list, { key: 'title', dir: 'asc' }, ME);
  assert.ok(sorted[0].title.toLowerCase() <= sorted[sorted.length - 1].title.toLowerCase());
  const flat = V.flatRows(V.sortCohort(list, null, ME), { group: true, groups: ['Cohort 1, Technical'], queue: V.readingQueue(list, ME), showQueue: true });
  assert.equal(flat[0].g, 'For you');
  assert.equal(flat.slice(1, 6).every((r) => r.mine && r.p), true, 'the next five');
  assert.equal(flat[6].g, 'Cohort 1, Technical', 'groups in the order given');
  const closed = V.flatRows(list, { group: true, groups: [], closed: new Set(['Cohort 1, Technical']) });
  assert.ok(closed.some((r) => r.g === 'Cohort 1, Technical' && r.open === false));
  assert.ok(!closed.some((r) => r.p?.source.name === 'Cohort 1, Technical'));
  // the window: only the rows on screen and a margin, never 2,000
  const [a, b] = V.windowOf(36 * 1000, 720, flat.length);
  assert.ok(b - a <= 40 && a > 900);
  const tb = V.windowHtml(flat, a, b, { me: ME, today: TODAY, names: new Map() });
  assert.ok((tb.match(/<tr/g) || []).length <= 42);
  assert.match(tb, /data-pad="top"/);
  assert.deepEqual(V.windowOf(0, 500, 3), [0, 3]);
});

test('course colours come from the website: Technical wine, Governance teal, never blue or violet', () => {
  assert.match(V.trackPill('technical'), /pj-trk-technical/);
  assert.match(V.trackPill('governance'), /pj-trk-governance/);
  assert.equal(V.trackPill('<b>'), '');
  const css = here('projects.css');
  assert.match(css, /#5A1A2A/i);
  assert.match(css, /#123B3D/i);
  assert.doesNotMatch(V.trackPill('technical') + V.trackPill('governance'), /pt-c-(blue|violet)/);
});

test('hostile text is escaped everywhere; links are https only', () => {
  const bad = '<img src=x onerror=alert(1)>';
  const p = proj({ title: bad, summary: bad, source: { kind: 'cohort', name: bad }, team: [{ uid: bad, name: bad, role: bad }], problem: bad, links: [{ label: bad, url: 'javascript:alert(1)' }, { label: 'ok', url: 'https://example.org/a"b' }], history: [{ at: TODAY, text: bad }] });
  const ctx = { me: ME, today: TODAY, names: new Map(), people: [], canRead: true, canEdit: true, canDecide: true };
  for (const html of [V.rowHtml({ p }, 0, ctx), V.panelHtml(p, ctx), V.panelHtml({ ...p, space: 'aisin', stage: 'active' }, ctx), V.cardHtml({ ...p, space: 'aisin' }, TODAY), V.portfolioHtml([{ ...p, space: 'aisin' }], TODAY), V.rowHtml({ g: bad, n: 1 }, 0, ctx), V.chipsHtml({ q: bad, track: 'technical' })]) {
    assert.doesNotMatch(html, /<img src=x/);
    assert.doesNotMatch(html, /href="javascript/);
  }
  assert.doesNotMatch(V.panelHtml(p, ctx), /a"b/);
});

test('right-click on every row and card; faces never initials; no dashes; the sample only in sample mode', () => {
  const p = proj();
  const row = V.rowHtml({ p }, 0, { me: ME, today: TODAY, names: new Map() });
  assert.match(row, /data-row="p" data-ctx="row"/);
  assert.match(V.cardHtml({ ...p, space: 'aisin' }, TODAY), /data-open="p" data-ctx="card"/);
  assert.match(V.portfolioHtml([{ ...p, space: 'aisin' }], TODAY), /data-ctx="card"/);
  assert.doesNotMatch(row.replace('>T<', ''), />[A-Z]{1,2}</, 'no initials');
  assert.doesNotMatch(row, /%3Ctext|<text/, 'the face is a drawing, never letters');
  for (const f of ['projects.view.js', 'projects.client.js', 'projects.mock.js', 'projects.verdict.js', 'projects.css', 'projects.astro']) assert.doesNotMatch(here(f), DASH, f);
  const client = here('projects.client.js');
  assert.match(client, /R\.mock \? \(await import\('\.\/projects\.mock\.js'\)\)/, 'the sample loads only through the dynamic import in sample mode');
  assert.doesNotMatch(client, /^import .*projects\.mock/m);
  assert.doesNotMatch(client, /style="/, 'no inline style attributes (CSP)');
  assert.doesNotMatch(here('projects.view.js'), /style="|on(click|error|load)=/);
});

test('who may open and who may decide', () => {
  assert.equal(mayOpen(ME), true);
  assert.equal(mayOpen(READER), true);
  assert.equal(mayOpen({ role: 'participant' }), false);
  assert.equal(mayOpen(null), false);
  assert.equal(mayDecide(ME), true);
  assert.equal(mayDecide(READER), false);
  assert.equal(mayDecide({ role: 'operator', powers: { '*': ['decide'] } }), true);
});

test('the sample source: a read moves a submission on, promote makes our own project, each with Undo', async () => {
  const src = mockSource({ me: ME, today: TODAY });
  const d = await src.load();
  const q = V.readingQueue(d.projects, ME)[0];
  const undo = await src.read(q.id, 'yes', 'Good start');
  assert.equal(q.reads[ME.uid].verdict, 'yes');
  undo();
  assert.equal(q.reads[ME.uid], undefined);
  const acc = d.projects.find((p) => p.space === 'cohort' && p.stage === 'accepted');
  const r = await src.promote(acc.id, { owner: { uid: 'pj-priya', name: 'Priya Sharma' }, support: ['mentoring'], vis: 'members', link: 'https://example.org/w' });
  const made = d.projects.find((p) => p.id === r.id);
  assert.equal(made.space, 'aisin');
  assert.equal(made.promotedFrom.id, acc.id);
  assert.equal(acc.stage, 'promoted');
  r.undo();
  assert.equal(acc.stage, 'accepted');
  assert.ok(!d.projects.some((p) => p.id === r.id));
  await assert.rejects(src.read(q.id, 'maybe'));
});

test('the submit flow: one question per screen, rich text for long answers, the link helper, check your answers', () => {
  const steps = V.submitSteps('cohort', [['Cohort 2, Technical', 'cohort']]);
  assert.equal(steps.length + 2, V.SUBMIT_TOTAL);
  assert.ok(steps.flatMap((s) => s.f).some((f) => f.kind === 'longtext'));
  assert.ok(steps.flatMap((s) => s.f).filter((f) => f.kind === 'url').length === 2);
  const ctx = { space: 'cohort', sources: [['Cohort 2, Technical', 'cohort']], maithili: { uid: 'maithili', name: 'Maithili' } };
  assert.match(V.submitHtml(1, {}, ctx), /pt-rt/);
  assert.match(V.submitHtml(3, {}, ctx), /aisafetyindia\.org or a full link/);
  const check = V.submitHtml(5, { title: 'X', problem: '- one\n- two', team: [{ uid: 'a', name: 'Asha Verma' }], needs: ['compute'] }, ctx);
  assert.match(check, /Check your answers/);
  assert.match(check, /<li>one<\/li>/);
  const made = V.projectFrom({ title: ' X ', track: 'technical', source: 'Threat Intel hackathon', repo: 'https://example.org/r', writeup: 'javascript:x', team: [{ uid: 'a', name: 'Asha' }], needs: ['compute', 'nope'] }, 'cohort', ME);
  assert.equal(made.title, 'X');
  assert.equal(made.stage, 'submitted');
  assert.equal(made.source.kind, 'hackathon');
  assert.deepEqual(made.links.map((l) => l.label), ['Repo']);
  assert.deepEqual(made.needs, ['compute']);
  assert.equal(made.team[0].role, 'Lead');
  assert.match(V.submitHtml(6, {}, ctx), /Maithili will get back to the team/);
});

test('S8: live reads come from projects/{id}/reads/{uid}, never a map on the project; drafts and strays are dropped', () => {
  const at = { toDate: () => new Date(Date.UTC(2026, 10, 25, 6)) };
  const d = (project, uid, x, top = 'projects') => ({ id: uid, ref: { parent: { parent: { id: project, parent: { id: top } } } }, data: () => x });
  const r = readsOf([
    d('p1', 'opA', { readerUid: 'opA', verdict: 'yes', note: 'Clear', updatedAt: at }),
    d('p1', 'opB', { readerUid: 'opB', note: 'draft only' }),
    d('p1', 'opC', { readerUid: 'someone-else', verdict: 'no' }),
    d('a1', 'opA', { readerUid: 'opA', verdict: 'no' }, 'applications'),
    d('p2', 'opB', { readerUid: 'opB', verdict: 'maybe' }),
  ]);
  assert.deepEqual(Object.keys(r), ['p1']);
  assert.deepEqual(r.p1, { opA: { verdict: 'yes', note: 'Clear', at: '2026-11-25' } });
  assert.deepEqual(readDoc('opA', 'strong_no', 'x'.repeat(300), 'NOW'), { readerUid: 'opA', verdict: 'strong_no', note: 'x'.repeat(200), updatedAt: 'NOW' });
  assert.throws(() => readDoc('opA', 'maybe', '', 'NOW'));
  const client = here('projects.client.js');
  assert.match(client, /collection\(db, 'projects', id, 'reads'\)/);
  assert.match(client, /F\.doc\(db, 'projects', id, 'reads', uid\)/);
  assert.doesNotMatch(client, /reads: x\.reads/, 'the project document never carries the reads');
});

test('Projects on a phone (m27 projects.html): large title, one quiet line, three segments and one Filter, the plus low, search pulled down, no amber dot', () => {
  const c = { mine: 12, all: 2000 };
  const html = V.phoneHeadHtml({ view: 'all', q: '', mine: true }, c, { canEdit: true, space: 'cohort' });
  assert.match(html, /<h1 class="pj-plt">Projects<\/h1>/);
  assert.match(html, /data-act="space"[^>]*>Cohort and hackathon<svg[^]*<\/button>, 12 left for you<\/p>/);
  assert.deepEqual([...html.matchAll(/data-pseg="(\w+)"/g)].map((m) => m[1]), ['mine', 'all', 'accepted'], 'three segments');
  assert.match(html, /data-pseg="mine" aria-pressed="true">For you<span>12<\/span>/);
  assert.equal((html.match(/data-pfilter/g) || []).length, 1, 'one Filter button');
  assert.match(html, /class="pj-fab" data-act="add" aria-label="Add a project"/);
  assert.doesNotMatch(V.phoneHeadHtml({ view: 'all' }, c, { canEdit: false }), /pj-fab/, 'no plus without the power');
  assert.doesNotMatch(V.phoneHeadHtml({ view: 'all' }, { mine: 0 }, {}), /data-pseg="mine"/, 'no For you when nothing is left to read');
  // which segment is on, and the Filter count
  assert.equal(V.phoneSegOf({ view: 'all', mine: true }), 'mine');
  assert.equal(V.phoneSegOf({ view: 'accepted' }), 'accepted');
  assert.equal(V.phoneSegOf({ view: 'review' }), '', 'To review lives in the Filter sheet');
  assert.match(V.phoneHeadHtml({ view: 'review', track: 'technical' }, c, {}), /Filter<span>2<\/span>/);
  // the Filter sheet keeps every desktop choice: group, the two views, quiet, split, track, kind, stage, needs
  const rows = V.phoneFilterRows({ view: 'promoted', track: 'governance' }, false).flatMap(([, r]) => r);
  for (const k of ['group:on', 'group:off', 'view:review', 'view:promoted', 'quiet', 'split', 'track:technical', 'track:governance', 'kind:cohort', 'kind:hackathon', ...V.COHORT_STAGES.map(([s]) => `stage:${s}`), ...V.NEEDS.map(([n]) => `needs:${n}`)])
    assert.ok(rows.some(([key]) => key === k), k);
  assert.deepEqual(rows.filter(([, , on]) => on).map(([k]) => k), ['group:off', 'view:promoted', 'track:governance']);
  assert.match(V.phoneFilterHtml({ view: 'all' }, true), /data-pf="group:on" aria-pressed="true"><span>Cohort or hackathon<\/span><svg class="pj-fck"/);
  // the css: hidden above 760, search under the title until pulled, the amber dot gone, the desktop toolbar folded
  const css = here('projects.css');
  const ph = css.slice(css.indexOf("the phone's head"));
  assert.match(css, /\.pj-ph \{ display: none; \}/);
  assert.match(ph, /@media \(max-width: 760px\)/);
  assert.match(ph, /\.pj-cz \.pj-search \{ order: 3; display: none;/);
  assert.match(ph, /\.pj-cz\.pj-sopen \.pj-search \{ display: flex; \}/);
  assert.match(ph, /\.pj-qd \{ display: none !important; \}/);
  assert.match(ph, /\.pj-fab \{ position: fixed;[^}]*bottom: calc\(var\(--ax-dock/);
  assert.match(ph, /\.pj-cz \.pj-bar \.pt-views, \.pj-cz \.pj-tools \.pj-mb \{ display: none; \}|\.pj-cz \.pj-bar \.pt-views, \.pj-cz \.pj-tools \.pj-mb/);
  assert.doesNotMatch(ph, /#C77700|blue|violet/i);
  // the client: For you is not a group too on a phone; the phone opens on For you; pull to search
  const client = here('projects.client.js');
  assert.match(client, /showQueue: plain\(\) && !phone\(\)/);
  assert.match(client, /if \(phone\(\) && V\.readingQueue\(cohortList\(\), me\)\.length\) S\.f\.mine = true;/);
  assert.match(client, /openSheet\(\{ title: 'Filter'/);
  assert.match(client, /revealSearch/);
  assert.doesNotMatch(html + ph, DASH);
});

test('UI issues U47 and U50: the desktop toolbar has Filter and one main Add (Group by is in Filter); the phone title takes the whole row, the list ends above the plus, Projects sits under the Cohort tab', () => {
  const bar = V.cohortBarHtml({ view: 'all', q: '' }, { all: 1, review: 0, accepted: 0, promoted: 0 }, { canEdit: true });
  assert.doesNotMatch(bar, /data-menu="group"/);
  assert.equal((bar.match(/p-button-primary/g) || []).length, 1);
  assert.match(bar, /p-button-primary pj-mb" data-act="add">Add a project</);
  const client = here('projects.client.js');
  assert.match(client, /\{ key: 'group:on', label: 'Group by cohort or hackathon'/);
  assert.match(client, /Math\.min\(tabTop, fab\.top\)/);
  assert.match(here('projects.css'), /grid-template-areas: "t t t" "s r e"/);
  assert.match(here('shell.views.js'), /UNDER_COHORT = new Set\(\[[^\]]*'projects'/);
});
