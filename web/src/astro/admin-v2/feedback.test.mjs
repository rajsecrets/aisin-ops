// Admin Feedback (G17): the model, the view and the data layer, on the DATA.md sample (Tue 1 Dec 2026, 9:40 pm IST).
// Run: node --test src/astro/admin-v2/feedback.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { esc } from '../../static/esc.js';
import { CALLABLES, callableApi, loadFeedback } from './feedback.data.js';
import { MOCK_NOW, mockInput, mockPreview } from './feedback.mock.js';
import * as M from './feedback.model.js';
import { renderError, renderFeedback, renderLoading, renderPreview, useEscape } from './feedback.view.js';

useEscape(esc);
const DASH = /[—–]/;
const build = (o = {}, extra = {}) => M.buildFeedback({ ...mockInput(o), ...extra });
const html = (vm, ui) => renderFeedback(vm, ui, M);
const here = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');

test('header: week 3 so far and the answers from the groups that met tonight (slide 49)', () => {
  const vm = build();
  assert.equal(vm.week, 3);
  assert.equal(vm.subline, 'Week 3 so far · 9 answers from Groups A and D');
  assert.deepEqual(vm.tabs.map((t) => t.label), ['All groups', 'A', 'B', 'C', 'D', 'E', 'F']);
  assert.equal(vm.prevWeek, 2);
  assert.equal(vm.nextWeek, null, 'no week after the current one');
});

test('per session and group: forms against who was expected, the two scores out of 10, the window in IST', () => {
  const vm = build();
  const a = vm.rows.find((r) => r.letter === 'A');
  assert.equal(a.count, '6 of 8 sent');
  assert.equal(a.share, 0.75);
  assert.deepEqual(a.scores, { value: '8.7', facilitation: '9.1' });
  assert.equal(a.status.text, 'Form open until 1:00 am IST');
  assert.equal(a.facilitators, 'Priya S.');
  const b = vm.rows.find((r) => r.letter === 'B');
  assert.equal(b.none, true);
  assert.equal(b.status.text, 'Starts Wed 2 Dec, 8:00 pm IST');
  const c = vm.rows.find((r) => r.letter === 'C');
  assert.equal(c.facilitators, 'Priya S. and Nisha V.');
});

test('the viewer zone moves every time shown (R14)', () => {
  const vm = build({}, { zone: 'Europe/London' });
  assert.equal(vm.rows.find((r) => r.letter === 'A').status.text, 'Form open until 7:30 pm GMT');
});

test('a past week: the forms are final and the counts are all there', () => {
  const vm = build({}, { week: 2 });
  assert.equal(vm.subline.startsWith('Week 2 · '), true);
  const f = vm.rows.find((r) => r.letter === 'F');
  assert.equal(f.count, '2 of 6 sent');
  assert.equal(f.status.text, 'Form closed, attendance final');
  assert.equal(f.low, 'Low response: 2 of 6 sent');
});

test('low response flags: closed forms of this week and last, under half or under the minimum', () => {
  const vm = build({ state: 'low' });
  assert.deepEqual(
    vm.flags.map((f) => [f.text, f.detail]),
    [
      ['Group D, session 2', 'Low response: 2 of 6 sent'],
      ['Group F, session 2', 'Low response: 2 of 6 sent'],
    ],
  );
  const s = { expected: 8, sent: 3, startsAt: 0, window: { state: 'Final' } };
  assert.equal(M.lowOf(s, 1, 4), 'Low response: 3 of 8 sent');
  assert.equal(M.lowOf({ ...s, expected: 6, sent: 3 }, 1, 4), 'Under 4 answers: rolls into the next summary');
  assert.equal(M.lowOf({ ...s, window: { state: 'Open', closesAt: 10 } }, 1, 4), null, 'an open form is never flagged');
  assert.equal(M.lowOf({ ...s, status: 'NotHeld' }, 1, 4), null, 'not held: no flag');
  assert.match(html(vm), /Low response/);
});

test('summaries: waiting first, with Preview, Approve and Skip only where they apply', () => {
  const vm = build();
  const rows = vm.digests.rows;
  assert.deepEqual(rows.map((d) => d.state), ['ToApprove', 'Ready', 'RolledOver', 'Sent', 'Sent', 'Sent']);
  assert.equal(vm.digests.waiting, 1);
  const e = rows[0];
  assert.equal(e.title, 'Group E · Session 2');
  assert.equal(e.chip, 'Waiting for you');
  assert.ok(e.canApprove && e.canSkip && e.canPreview);
  assert.equal(rows[1].text, "6 answers. Sunday, 10:00 am in each facilitator's zone.");
  assert.equal(rows[1].canApprove, false);
  assert.equal(rows[2].text, '2 answers, so it rolls into the next summary. Nothing goes yet.');
  assert.equal(rows[2].canSkip, false);
  assert.equal(rows[3].canSkip, false);
  const h = html(vm);
  assert.match(h, /data-approve="grp-e_2026-11-29"/);
  assert.match(h, /data-skip="grp-c_2026-11-29"/);
  assert.doesNotMatch(h, /data-approve="grp-c_2026-11-29"/);
});

test('Ask me first: five waiting, the settings show the mode, the group filter narrows the list', () => {
  const vm = build({ state: 'ask' });
  assert.equal(vm.digests.waiting, 5);
  assert.equal(vm.settings.mode, 'AskFirst');
  assert.match(vm.settings.intro, /after you approve it/);
  const one = build({ state: 'ask' }, { group: 'grp-b' });
  assert.deepEqual(one.digests.rows.map((d) => d.groupId), ['grp-b']);
  assert.deepEqual(one.rows.map((r) => r.letter), ['B']);
  assert.match(html(vm), /aria-pressed="true"[^>]*>Ask me first/);
});

test('summaries off: a note, and nothing pretends to go', () => {
  const vm = build({ state: 'off' });
  assert.equal(vm.digests.off, true);
  assert.match(html(vm), /Feedback summaries are off/);
});

test('approve needs Feedback and Approve; Feedback alone may still preview and skip', () => {
  const vm = build({}, { viewer: { uid: 'x', role: 'operator', powers: ['feedback'], leads: [] } });
  const e = vm.digests.rows.find((d) => d.state === 'ToApprove');
  assert.equal(e.canApprove, false);
  assert.equal(e.canSkip, true);
});

test('comments: names for the team, one card per answer, team only parts labelled', () => {
  const vm = build();
  assert.deepEqual(vm.cards.map((c) => c.name), ['Ananya K.', 'Tara B.', 'Fatima S.', 'Hira R.', 'Rohan M.', 'Kabir S.']);
  const tara = vm.cards.find((c) => c.name === 'Tara B.');
  assert.deepEqual(tara.parts.map((p) => [p.label, p.teamOnly]), [
    ['What worked well', false],
    ['About the doc and readings', true],
  ]);
  const hira = vm.cards.find((c) => c.name === 'Hira R.');
  assert.equal(hira.parts.at(-1).label, 'Told the team privately');
  const kabir = vm.cards.at(-1);
  assert.equal(kabir.hidden, true, 'hidden ones go last');
  assert.match(kabir.hiddenReason, /another participant/);
  const h = html(vm);
  assert.match(h, /Hide from facilitator/);
  assert.match(h, /data-show="grp-a_s3_kabir"/);
  assert.match(h, /fb-struck/);
  assert.deepEqual(vm.privates.map((x) => x.name), ['Hira R.']);
  assert.ok(h.indexOf('Told the team privately') < h.indexOf('Feedback summaries to facilitators'), 'private notes come first');
  assert.equal(build({ as: 'reports' }).privates.length, 0, 'never without the Feedback power');
});

test('R12 and case 18: an operator with Feedback who leads Group A never sees names on Group A', () => {
  const vm = build({ as: 'facilitating' });
  for (const c of vm.cards.filter((x) => x.groupId === 'grp-a')) {
    assert.equal(c.name, '');
    assert.equal(c.nameless, true);
    assert.equal(c.canHide, false);
    assert.ok(!c.parts.some((p) => p.key === 'private'), 'no private note either');
  }
  assert.equal(vm.cards.find((c) => c.groupId === 'grp-d').name, 'Fatima S.');
  const h = html(vm);
  for (const n of ['Ananya', 'Tara B', 'Kabir']) assert.ok(!h.includes(n), `${n} must not appear`);
  assert.match(vm.namelessNote, /You lead Group A and Group C/);
});

test('Reports only: scores and words without any name, no summaries, no hide', () => {
  const vm = build({ as: 'reports' });
  assert.ok(vm.showScores);
  assert.equal(vm.digests.show, false);
  assert.ok(vm.cards.length > 0);
  assert.ok(vm.cards.every((c) => c.name === '' && !c.canHide));
  assert.ok(vm.cards.every((c) => !c.parts.some((p) => p.key === 'private')));
  const h = html(vm);
  for (const n of ['Ananya', 'Fatima', 'Rohan', 'Tara', 'Hira', 'Kabir']) assert.ok(!h.includes(n), `${n} leaked`);
  assert.match(vm.namelessNote, /without names/);
});

test('attendance only: counts, nothing people wrote', () => {
  const vm = build({}, { viewer: { uid: 'x', role: 'operator', powers: ['attendance'], leads: [] } });
  assert.equal(vm.showScores, false);
  assert.equal(vm.showWords, false);
  assert.equal(vm.cards.length, 0);
  assert.equal(vm.rows.find((r) => r.letter === 'A').scores, null);
  assert.equal(vm.settings.show, false);
  const h = html(vm);
  assert.match(h, /6 of 8 sent/);
  assert.doesNotMatch(h, /breakout/);
});

test('hiding stops once that summary is Sent or Skipped', () => {
  const vm = build({}, { week: 2 });
  const a = vm.cards.find((c) => c.groupId === 'grp-a');
  assert.equal(a.canHide, false);
  assert.equal(a.lockedWhy, 'The summary already went');
  const f = vm.cards.find((c) => c.groupId === 'grp-f');
  assert.equal(f.canHide, true, 'a rolled over summary has not gone');
});

test('the hide form: reasons, an optional note, Cancel and the crimson action', () => {
  const vm = build();
  const h = html(vm, { hiding: 'grp-a_s3_ananya' });
  assert.match(h, /data-hide-form="grp-a_s3_ananya"/);
  for (const r of M.HIDE_REASONS) assert.ok(h.includes(esc(r)));
  assert.match(h, /aria-expanded="true"/);
});

test('settings: who may change what, and the patch for cohortSetup', () => {
  const owner = build();
  assert.equal(owner.settings.canMode && owner.settings.canEdit, true);
  assert.equal(owner.settings.minAnswers, 4);
  assert.equal(owner.settings.hourWords, '10:00 am');
  const fac = build({ as: 'facilitating' });
  assert.equal(fac.settings.canEdit, true);
  assert.equal(fac.settings.canMode, false);
  assert.match(html(fac), /The mode needs the Automations power/);
  const c = mockInput().cohort;
  assert.deepEqual(M.settingsPatch(c, 'auto.digest', 'AskFirst').settings.automations, { 'auto.digest': 'AskFirst' });
  assert.deepEqual(M.settingsPatch(c, 'digest.minAnswers', 5).settings.windows, { 'digest.minAnswers': 5 });
  assert.equal(c.settings.windows['digest.minAnswers'], undefined, 'the patch never changes the record it was given');
});

test('no session yet, and a cohort with no groups', () => {
  const none = build({ state: 'none' });
  assert.equal(none.week, null);
  assert.match(none.subline, /No session has started yet/);
  assert.match(html(none), /No session yet/);
  const empty = build({ state: 'empty' });
  assert.equal(empty.empty, true);
  assert.match(html(empty), /has no groups yet/);
});

test('the preview sheet: scores, quotes, no names, hidden ones left out, who it goes to', () => {
  const input = mockInput();
  const p = mockPreview(input, { groupId: 'grp-a' });
  const h = renderPreview(p, { canApprove: true, canSkip: true, title: 'Group A · Session 3' });
  assert.match(h, /role="dialog"/);
  assert.match(h, /Group A · Session 3/);
  assert.match(h, /The breakout was the best part/);
  assert.doesNotMatch(h, /talked over everyone/, 'the hidden comment stays out');
  assert.match(h, /1 comment hidden by the team is left out/);
  assert.doesNotMatch(h, /Ananya|Kabir|Tara B/);
  assert.match(h, /Priya Sharma/);
  const few = renderPreview(mockPreview(input, 'grp-f_2026-11-29'));
  assert.match(few, /2 of the 4 answers needed/);
  const skip = renderPreview(mockPreview(input, 'grp-c_2026-11-29'), { mode: 'skip' });
  assert.match(skip, /data-skip-form="grp-c_2026-11-29"/);
  assert.match(skip, /required/);
});

test('every string is escaped', () => {
  const input = mockInput();
  input.answers[0].values.better = '<img src=x onerror=alert(1)>';
  input.groups[0].name = 'Group <b>A</b>';
  const h = html(M.buildFeedback(input));
  assert.ok(!h.includes('<img src=x'));
  assert.ok(!h.includes('<b>A</b>'));
  assert.ok(h.includes('&lt;img src=x'));
});

test('no em or en dash anywhere in the screen, its states or its files', () => {
  for (const st of ['full', 'ask', 'low', 'off', 'none', 'empty']) {
    for (const as of ['owner', 'operator', 'facilitating', 'reports']) assert.doesNotMatch(html(build({ as, state: st })), DASH, `${as} ${st}`);
  }
  assert.doesNotMatch(renderLoading() + renderError(), DASH);
  for (const f of ['feedback.model.js', 'feedback.view.js', 'feedback.client.js', 'feedback.data.js', 'feedback.mock.js', 'feedback.css', 'feedback.astro', 'INTEGRATION-G17.md']) {
    assert.doesNotMatch(here(f), DASH, f);
  }
});

test('helpers', () => {
  assert.equal(M.shortName('Priya Sharma'), 'Priya S.');
  assert.equal(M.shortName('Priya'), 'Priya');
  assert.equal(M.listWords(['A', 'B', 'C']), 'A, B and C');
  assert.equal(M.hhmmWords('18:30'), '6:30 pm');
  assert.equal(M.hhmmWords('00:00'), '12:00 am');
  assert.equal(M.score1(8.66), '8.7');
  assert.equal(M.score1(null), null);
});

test('data: loadFeedback asks for summaries only with the Feedback power, and keeps going without them', async () => {
  const calls = [];
  const api = {
    overview: async (d) => (calls.push(['overview', d]), { ...mockInput({ as: 'operator' }), digests: undefined }),
    digests: async () => (calls.push(['digests']), { items: [] }),
  };
  const r = await loadFeedback(api, { cohortId: 'mock-cohort-2', zone: 'Asia/Kolkata' });
  assert.deepEqual(calls.map((c) => c[0]), ['overview']);
  assert.deepEqual(r.digests, []);
  const owner = { ...api, overview: async () => mockInput(), digests: async () => { throw Object.assign(new Error('x'), { code: 'unavailable' }); } };
  const r2 = await loadFeedback(owner, { cohortId: 'mock-cohort-2' });
  assert.deepEqual(r2.problems, [{ what: 'digests', code: 'unavailable' }]);
  await assert.rejects(loadFeedback(api, {}), /no-cohort/);
});

test('data: the callables carry the real names (G12 digest.js, G1 cohortSetup) and a stale hide throws', async () => {
  const seen = [];
  const call = (name) => async (data) => (seen.push([name, data]), { data: name === 'feedbackHide' ? { stale: true } : { ok: true } });
  const api = callableApi(call);
  await api.preview({ digestId: 'd1' });
  await api.approve({ digestId: 'd1' });
  await api.skip({ digestId: 'd1', reason: 'r' });
  await api.digests({ cohortId: 'c' });
  await api.saveSettings({ id: 'c', patch: { settings: {} }, version: 3 });
  await assert.rejects(api.hide({ answerId: 'a', hidden: true, reason: 'r', version: 1 }), /stale/);
  assert.deepEqual(seen.map((s) => s[0]), ['digestPreview', 'digestApprove', 'digestSkip', 'digestList', 'cohortSetup', 'feedbackHide']);
  assert.deepEqual(seen[4][1], { op: 'save', id: 'c', patch: { settings: {} }, version: 3, reason: 'Feedback screen' });
  assert.equal(CALLABLES.overview, 'feedbackOverview');
  // the G12 file exports these four callables under these names
  const dg = here('../../../../firebase/functions/src/cohort/digest.js');
  for (const n of ['digestPreview', 'digestList', 'digestApprove', 'digestSkip']) assert.match(dg, new RegExp(`export async function ${n}\\(`));
});

test('the mock clock is the DATA.md evening', () => {
  assert.equal(new Date(MOCK_NOW).toISOString(), '2026-12-01T16:10:00.000Z');
});
