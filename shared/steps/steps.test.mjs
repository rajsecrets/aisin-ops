// node --test shared/steps/steps.test.mjs   The default steps and the resolver (plan: docs/build/ADMIN-V3-STEPS-PLAN.md, phase 2).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isKnownKey } from '../settings.js';
import { COHORT_STEPS, COHORT_TOPS, DEFAULT_STEPS, HACKATHON_ROLES, HACKATHON_STEPS, HACKATHON_TOPS } from './defaults.js';
import { MAX_CUSTOM, MAX_TITLE, allowedModes, cleanOverrides, diffFromDefault, gateStatus, removalImpact, resolveSteps } from './resolve.js';

const ids = (steps) => steps.map((s) => s.id);
const find = (r, id) => r.steps.find((s) => s.id === id);

test('the defaults: 7 and 50 for a cohort, 6 and 40 for a hackathon with 3 gates', () => {
  assert.equal(COHORT_TOPS.length, 7);
  assert.equal(COHORT_STEPS.length, 50);
  assert.equal(HACKATHON_TOPS.length, 6);
  assert.equal(HACKATHON_STEPS.length, 40);
  assert.deepEqual(HACKATHON_STEPS.filter((s) => s.gate).map((s) => s.id), ['H5', 'H13', 'H24']);
  const per = COHORT_TOPS.map((t) => COHORT_STEPS.filter((s) => s.top === t.id).length);
  assert.deepEqual(per, [5, 8, 6, 9, 8, 7, 7]);
});

for (const [kind, { tops, steps }] of Object.entries(DEFAULT_STEPS)) {
  test(`${kind}: ids are unique, each top exists, each need exists and comes earlier`, () => {
    assert.equal(new Set(ids(steps)).size, steps.length);
    const topIds = new Set(tops.map((t) => t.id));
    steps.forEach((s, i) => {
      assert.ok(topIds.has(s.top), `${s.id} top`);
      for (const n of s.needs) {
        const at = ids(steps).indexOf(n);
        assert.ok(at >= 0 && at < i, `${s.id} needs ${n}`);
      }
    });
  });
}

test('every automation key is a real setting, and each key is used by one step only', () => {
  const seen = new Map();
  for (const s of COHORT_STEPS) {
    for (const k of s.auto) {
      assert.ok(isKnownKey(k), `${s.id} ${k}`);
      assert.ok(!seen.has(k), `${k} is used by ${seen.get(k)} and ${s.id}`);
      seen.set(k, s.id);
    }
  }
  for (const s of HACKATHON_STEPS) assert.equal(s.auto.length, 0, 'hackathon emails stay in Luma');
});

test('the owner\'s rules: no Slides by default, no fixed date, no automatic deletion, no dash, roles are the six', () => {
  for (const s of [...COHORT_STEPS, ...HACKATHON_STEPS]) {
    assert.ok(!s.tool.includes('Slides'), `${s.id} Slides is an extra`);
    assert.doesNotMatch(`${s.title} ${s.when}`, /\b(20\d\d|Mon|Tue|Wed|Thu|Fri)\b.*\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/);
    assert.doesNotMatch(`${s.title} ${s.when}`, /[–—]/);
  }
  const keep = COHORT_STEPS.find((s) => s.id === '7.6');
  assert.deepEqual(keep.auto, []);
  assert.match(keep.title, /by hand/);
  for (const s of HACKATHON_STEPS) assert.ok(HACKATHON_ROLES.includes(s.who), s.id);
  assert.ok(!COHORT_STEPS.some((s) => /second read|score of 3/i.test(s.title)));
});

test('the defaults are frozen and the source file has no dash', () => {
  assert.throws(() => { 'use strict'; COHORT_STEPS[0].title = 'x'; }, TypeError);
  assert.throws(() => { 'use strict'; COHORT_STEPS.push({}); }, TypeError);
  for (const f of ['defaults.js', 'resolve.js']) assert.doesNotMatch(readFileSync(new URL(`./${f}`, import.meta.url), 'utf8'), /[–—]/);
});

test('no changes: the resolver returns the defaults', () => {
  const r = resolveSteps('cohort');
  assert.deepEqual(ids(r.steps), ids(COHORT_STEPS));
  assert.deepEqual(r.modes, {});
  assert.deepEqual(r.off, []);
  assert.deepEqual(r.tops.map((t) => t.count), [5, 8, 6, 9, 8, 7, 7]);
  assert.equal(find(r, '4.1').does, true);
  assert.equal(find(r, '4.1').mode, 'Automatic');
  assert.equal(find(r, '3.5').mode, 'AskFirst');
  assert.equal(find(r, '4.2').does, false);
  assert.equal(find(r, '4.2').mode, null);
  assert.deepEqual(resolveSteps('cohort', null).steps.map((s) => s.id), ids(COHORT_STEPS));
  assert.deepEqual(resolveSteps('hackathon').steps.map((s) => s.id), ids(HACKATHON_STEPS));
});

test('a rename, a new owner, a new gap and a new tool change only that step and mark it edited', () => {
  const r = resolveSteps('cohort', { edit: { '4.5': { title: '  Check in  ', who: 'Operator', when: 'Within an hour', tool: ['Docs'] } } });
  const s = find(r, '4.5');
  assert.deepEqual([s.title, s.who, s.when, s.tool, s.edited], ['Check in', 'Operator', 'Within an hour', ['Docs'], true]);
  assert.equal(find(r, '4.4').edited, false);
  assert.equal(find(r, '4.4').title, COHORT_STEPS.find((x) => x.id === '4.4').title);
});

test('a mode applies to every key of the step and only to a mode the keys allow', () => {
  const r = resolveSteps('cohort', { edit: { '4.1': { mode: 'AskFirst' }, '4.3': { mode: 'Off' }, '4.4': { mode: 'Off' }, '4.2': { mode: 'Off' } } });
  assert.equal(find(r, '4.1').mode, 'AskFirst');
  assert.equal(r.modes['auto.weeklyEmail'], 'AskFirst');
  assert.equal(find(r, '4.3').mode, 'Off');
  assert.equal(find(r, '4.4').mode, 'Automatic', 'a locked automation stays Automatic');
  assert.deepEqual(allowedModes(find(r, '4.4')), ['Automatic']);
  assert.equal(find(r, '4.2').mode, null, 'a to-do has no mode');
  assert.deepEqual(r.modes, { 'auto.weeklyEmail': 'AskFirst', 'auto.sessionReminder': 'Off' });
  // a step whose keys disagree: a mode is applied only to the keys that allow it
  assert.deepEqual(allowedModes(find(r, '4.9')), ['Automatic', 'AskFirst', 'Off']);
  const m = resolveSteps('cohort', { edit: { '4.9': { mode: 'AskFirst' }, '3.5': { mode: 'AskFirst' } } }).modes;
  assert.deepEqual(m, { 'auto.switchWithSpace': 'AskFirst', 'auto.switchNeedsLook': 'AskFirst', 'auto.publishGroups': 'AskFirst' }, 'a locked key and a key that does not allow it are left alone');
});

test('a team step is added at the end of its top step, with safe words', () => {
  const r = resolveSteps('cohort', { add: [{ id: 'u1', top: 4, title: 'Send a thank you note', who: 'Admin', when: 'After the last class', tool: ['Email', 'Slides', 'Nope'] }] });
  const four = r.tops.find((t) => t.id === 4).steps;
  assert.equal(four.at(-1).id, 'u1');
  assert.equal(four.at(-1).custom, true);
  assert.equal(four.at(-1).does, false);
  assert.deepEqual(four.at(-1).tool, ['Email', 'Slides'], 'Slides is allowed when the team adds it');
  assert.equal(r.tops.find((t) => t.id === 4).count, 10);
});

test('a hostile or broken stored list never throws and is cleaned', () => {
  const hostile = '<img src=x onerror=alert(1)>';
  const raw = {
    add: [
      { id: 'u1', top: 4, title: hostile }, { id: 'u1', top: 4, title: 'twice' }, { id: 'x9', top: 4, title: 'bad id' },
      { id: 'u2', top: 99, title: 'bad top' }, { id: 'u3', top: 4, title: '   ' }, { id: 'u4', top: 4, title: 'a'.repeat(MAX_TITLE + 1) },
      { id: 'u5', top: 4, title: 'line\u0000break\n two' }, null, 7,
    ],
    edit: { nope: { title: 'x' }, '4.1': { title: 5, who: 'Boss', mode: 'Loud', tool: 'Docs' }, '4.2': 'x' },
    hide: ['nope', '4.2', '4.2'],
    order: ['u1', 'nope', '4.1', '4.1'],
  };
  const { overrides, dropped } = cleanOverrides('cohort', raw);
  assert.deepEqual(overrides.add.map((a) => a.id), ['u1', 'u5']);
  assert.equal(overrides.add[0].title, hostile, 'text is kept as text: every view escapes it');
  assert.equal(overrides.add[1].title, 'line break two');
  assert.deepEqual(overrides.edit, {});
  assert.deepEqual(overrides.hide, ['4.2']);
  assert.deepEqual(overrides.order, ['u1', '4.1']);
  assert.ok(dropped >= 10);
  assert.doesNotThrow(() => resolveSteps('cohort', raw));
  for (const bad of [undefined, null, 5, 'x', [], { add: 'x', edit: [], hide: 3, order: {} }]) assert.doesNotThrow(() => resolveSteps('cohort', bad));
  assert.throws(() => resolveSteps('nope'), TypeError);
});

test('there is a cap on the team\'s own steps', () => {
  const add = Array.from({ length: MAX_CUSTOM + 20 }, (_, i) => ({ id: `u${i + 1}`, top: 1, title: `Step ${i + 1}` }));
  assert.equal(cleanOverrides('cohort', { add }).overrides.add.length, MAX_CUSTOM);
});

test('removing a to-do changes nothing else; removing a step that does something turns its letter Off', () => {
  const todo = resolveSteps('cohort', { hide: ['4.2'] });
  assert.ok(!ids(todo.steps).includes('4.2'));
  assert.deepEqual(todo.off, []);
  assert.equal(todo.tops.find((t) => t.id === 4).count, 8);
  const mail = resolveSteps('cohort', { hide: ['4.1'] });
  assert.deepEqual(mail.off, ['auto.weeklyEmail']);
  assert.equal(mail.modes['auto.weeklyEmail'], 'Off');
  const locked = resolveSteps('cohort', { hide: ['4.4'] });
  assert.deepEqual(locked.off, []);
  assert.deepEqual(locked.stuck, ['auto.liveNow']);
});

test('order: listed steps lead their top step, the rest keep their place', () => {
  const r = resolveSteps('cohort', { order: ['4.3', '4.1'] });
  assert.deepEqual(ids(r.tops.find((t) => t.id === 4).steps).slice(0, 4), ['4.3', '4.1', '4.2', '4.4']);
  assert.deepEqual(ids(r.tops.find((t) => t.id === 3).steps), ids(COHORT_STEPS.filter((s) => s.top === 3)));
});

test('removal impact: what turns Off and which later steps need it', () => {
  const a = removalImpact('cohort', ['4.1']);
  assert.deepEqual(a.turnOff, ['auto.weeklyEmail']);
  assert.deepEqual(a.needed.map((n) => n.step), ['4.4']);
  assert.equal(a.needed[0].needs, '4.1');
  const b = removalImpact('cohort', ['4.1', '4.4']);
  assert.ok(!b.needed.some((n) => n.step === '4.4'), 'a step that is also going is not listed');
  assert.deepEqual(b.stuck, ['auto.liveNow']);
  const c = removalImpact('cohort', ['3.5']);
  assert.deepEqual(c.needed.map((n) => n.step).sort(), ['3.6', '4.1', '4.2', '4.3', '4.6', '4.9']);
  assert.deepEqual(removalImpact('cohort', ['4.2']).turnOff, []);
  // the chain the owner reads: certificates need attendance, attendance needs the form
  assert.ok(removalImpact('cohort', ['5.4']).needed.some((n) => n.step === '6.1'));
});

test('the changes from the default, in plain rows', () => {
  const rows = diffFromDefault('cohort', {
    edit: { '4.1': { mode: 'AskFirst' } },
    add: [{ id: 'u1', top: 4, title: 'Send a thank you note after the last class' }],
    hide: ['3.2'],
  });
  assert.deepEqual(rows.map((r) => r.what), ['Mode', 'Added', 'Removed']);
  assert.match(rows[0].text, /Weekly class email is AskFirst/);
  assert.deepEqual(diffFromDefault('cohort'), []);
});

test('a gate warns and never blocks: met when signed off or when what it needs is done', () => {
  const steps = resolveSteps('hackathon').steps;
  const g = (done, signed) => Object.fromEntries(gateStatus(steps, done, signed).map((x) => [x.id, x]));
  assert.equal(g([], []).H5.met, false);
  assert.deepEqual(g([], []).H5.missing, ['H1', 'H2', 'H3', 'H4']);
  assert.equal(g(['H1', 'H2', 'H3', 'H4'], []).H5.met, true);
  assert.equal(g([], ['H5']).H5.met, true, 'an operator or admin may sign it off');
  assert.equal(g([], ['H5']).H5.signed, true);
  assert.equal(gateStatus(resolveSteps('cohort').steps, [], []).length, 0);
});
