// node --test src/astro/admin-v2/team.logic.test.mjs   The Team screen's pure part (task T10).
import test from 'node:test';
import assert from 'node:assert/strict';
import { OPERATOR } from '../../../../shared/schemas/cohort-limits.js';
import { ALL, FUTURE, POWER_GROUPS, POWER_INFO, PRESETS, canGrant, canRemove, changedNote, changesFor, countIn, describeResult, initials, nearestPreset, presetChoices, viewOf } from './team.logic.js';

const COHORTS = [
  { id: 'cohort-1', name: 'Cohort 1', open: false },
  { id: 'cohort-2', name: 'Cohort 2', open: true },
  { id: 'cohort-3', name: 'Cohort 3', open: true },
];

test('every power has words and exactly one group', () => {
  const grouped = POWER_GROUPS.flatMap((g) => g.powers);
  assert.deepEqual([...grouped].sort(), [...OPERATOR.powers].sort());
  assert.equal(new Set(grouped).size, grouped.length);
  for (const p of OPERATOR.powers) assert.ok(POWER_INFO[p]?.label && POWER_INFO[p]?.help, p);
});

test('no dashes in any word the screen shows', () => {
  const words = JSON.stringify([POWER_INFO, POWER_GROUPS, PRESETS]);
  assert.doesNotMatch(words, /[\u2014\u2013]/);
});

test('viewOf: off, this cohort only, all (by * or every open cohort), other cohorts', () => {
  const v = viewOf({ '*': ['docs'], 'cohort-2': ['review', 'decide'], 'cohort-3': ['decide', 'settings'] }, 'cohort-2', COHORTS);
  assert.equal(v.choices.docs, 'all');
  assert.equal(v.choices.review, 'cohort');
  assert.equal(v.choices.decide, 'all');
  assert.equal(v.choices.settings, 'off');
  assert.deepEqual(v.elsewhere.settings, ['cohort-3']);
  assert.equal(v.future, true);
});

test('changesFor: each move turns into the request the server expects', () => {
  const held = { 'cohort-2': ['review'], '*': ['docs'] };
  const v = viewOf(held, 'cohort-2', COHORTS);
  const next = { ...v.choices, review: 'off', people: 'cohort', emails: 'all', docs: 'cohort' };
  assert.deepEqual(changesFor(held, next, true, 'cohort-2', COHORTS), [
    { power: 'review', scope: 'cohort-2', on: false },
    { power: 'people', scope: 'cohort-2', on: true },
    { power: 'emails', scope: FUTURE, on: true },
    { power: 'docs', scope: ALL, on: false },
    { power: 'docs', scope: 'cohort-2', on: true },
  ]);
  // untick "future cohorts": * becomes every open cohort
  assert.deepEqual(changesFor(held, v.choices, false, 'cohort-2', COHORTS), [
    { power: 'docs', scope: FUTURE, on: false },
    { power: 'docs', scope: ALL, on: true },
  ]);
  assert.deepEqual(changesFor(held, v.choices, true, 'cohort-2', COHORTS), [], 'no change, no request');
});

test('presets: pre-ticks, the nearest one, and the "Changed from" note', () => {
  const c = presetChoices('cohortOperator');
  assert.equal(c.settings, 'off');
  assert.equal(c.review, 'cohort');
  assert.equal(nearestPreset(c).diffs.length, 0);
  assert.equal(changedNote(c, 'Cohort 2'), '');
  assert.equal(changedNote({ ...c, docs: 'all' }, 'Cohort 2'), 'Changed from Cohort operator: Docs templates on for all cohorts.');
  assert.ok(Object.entries(presetChoices('fullOperator')).every(([p, x]) => x === (OPERATOR.offByDefault.includes(p) ? 'off' : 'all')));
  assert.deepEqual(Object.entries(presetChoices('reviewer')).filter(([, x]) => x !== 'off'), [['review', 'cohort']]);
});

test('owner answer 1: peopleView is off in every preset and has its own words', () => {
  for (const preset of PRESETS) assert.equal(presetChoices(preset.id).peopleView, 'off', preset.id);
  // 2.11: the old admin's admin-only areas are off in every preset too
  for (const p of ['forms', 'inbox', 'analytics', 'orgs']) for (const preset of PRESETS) assert.equal(presetChoices(preset.id)[p], 'off', p);
  assert.ok(OPERATOR.offByDefault.includes('peopleView'));
  assert.ok(OPERATOR.powers.includes('peopleView'));
  assert.equal(POWER_INFO.peopleView.label, 'See people');
  // switching it on for one cohort is one change, and nothing else moves
  const was = { 'cohort-2': ['review'] };
  const cohorts = [{ id: 'cohort-2', open: true }, { id: 'cohort-3', open: true }];
  const choices = { ...viewOf(was, 'cohort-2', cohorts).choices, peopleView: 'cohort' };
  assert.deepEqual(changesFor(was, choices, false, 'cohort-2', cohorts), [{ power: 'peopleView', scope: 'cohort-2', on: true }]);
});

test('canGrant and canRemove follow the server: never more than you have', () => {
  const opMe = { admin: false, powers: { 'cohort-2': ['inviteOperators', 'review'] } };
  assert.equal(canGrant({ admin: true }, 'settings', FUTURE), true);
  assert.equal(canGrant(opMe, 'review', 'cohort-2'), true);
  assert.equal(canGrant(opMe, 'decide', 'cohort-2'), false);
  assert.equal(canGrant(opMe, 'review', 'cohort-3'), false);
  assert.equal(canGrant(opMe, 'review', ALL), false);
  assert.equal(canGrant({ admin: false, powers: { '*': ['inviteOperators', 'review'] } }, 'review', 'cohort-3'), true);
  const person = { grants: { 'cohort-2~review': { mine: true }, 'cohort-2~people': { mine: false } } };
  assert.equal(canRemove(opMe, person, 'review', 'cohort-2'), true);
  assert.equal(canRemove(opMe, person, 'people', 'cohort-2'), false);
  assert.equal(canRemove({ admin: true }, person, 'people', 'cohort-2'), true);
});

test('describeResult, initials, countIn', () => {
  const r = { added: [{ scope: 'cohort-2', power: 'emails' }], removed: [{ scope: 'cohort-2', power: 'export' }, { scope: 'cohort-3', power: 'export' }] };
  assert.equal(describeResult(r, 'Cohort 2', COHORTS), 'turned on Send emails for Cohort 2, turned off Data export for all cohorts');
  assert.equal(describeResult({ added: [{ scope: '*', power: 'docs' }] }, 'Cohort 2', COHORTS), 'turned on Docs templates for all cohorts and future ones');
  assert.equal(describeResult({}, 'Cohort 2', COHORTS), 'no change for Cohort 2');
  assert.equal(initials('Neha Kapoor', 'n@example.com'), 'NK');
  assert.equal(initials('', 'arjun@example.com'), 'AR');
  assert.equal(countIn({ '*': ['docs'], 'cohort-2': ['docs', 'review'] }, 'cohort-2'), 2);
});
