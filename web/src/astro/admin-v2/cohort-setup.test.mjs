// Cohort setup (T09): the pure logic of the create cohort, tracks and settings screens. Run: node --test <this file>
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { cohortConfig } from '../../../../shared/schemas/cohort.js';
import { SPECS, getSetting, isLocked, storageOf } from '../../../../shared/settings.js';
import * as L from './cohort-setup.logic.js';

const ZONE = 'Asia/Kolkata';
const base = () => L.newCohort({ name: 'Cohort 9', number: 9 });
const ok = (c) => {
  const r = cohortConfig.safeParse(c);
  assert.equal(r.success, true, JSON.stringify(r.error?.issues));
};

test('a new cohort: Planning, v2, two default tracks, valid for the schema, no dates', () => {
  const c = base();
  assert.equal(c.status, 'Planning');
  assert.equal(c.system, 'v2');
  assert.equal(c.format, 'weekly');
  assert.deepEqual(c.tracks.map((t) => t.id), ['technical', 'governance']);
  assert.equal(getSetting(c, 'governance', 'groupMax'), 7);
  assert.equal(getSetting(c, 'technical', 'groupMax'), 8);
  assert.equal(getSetting(c, null, 'cohort.openAt'), null);
  ok(c);
  assert.deepEqual(L.problems(c), []);
  assert.throws(() => L.newCohort({ name: '  ' }), /name/);
  assert.throws(() => L.newCohort({ name: 'X', format: 'daily' }), /format/);
});

test('dates: open 09:00 and close 23:59 in the home zone, stored as instants; close after open', () => {
  const c = L.newCohort({ name: 'C', openDate: '2027-01-04', closeDate: '2027-01-24', homeZone: ZONE });
  assert.equal(c.settings.windows['cohort.openAt'], '2027-01-04T03:30:00.000Z');
  assert.equal(c.settings.windows['cohort.closeAt'], '2027-01-24T18:29:00.000Z');
  ok(c);
  assert.equal(L.dateOf(c, 'cohort.openAt', ZONE), '2027-01-04');
  assert.throws(() => L.setDates(c, { openDate: '2027-02-01', homeZone: ZONE }), /close after/);
  assert.throws(() => L.setDates(c, { openDate: '2027-02-01' }), /home zone/);
  assert.throws(() => L.setDates(c, { openDate: '4 Jan', homeZone: ZONE }), /YYYY/);
  const cleared = L.setDates(c, { openDate: '', closeDate: '', homeZone: ZONE });
  assert.equal(cleared.settings, undefined);
});

test('timeline: every anchor follows from the dates, in the home zone; nothing before the dates are set', () => {
  const none = L.timeline(base(), ZONE);
  assert.ok(none.every((r) => r.at === null));
  const c = L.newCohort({ name: 'C', openDate: '2027-01-04', closeDate: '2027-01-24', homeZone: ZONE });
  const t = Object.fromEntries(L.timeline(c, ZONE).map((r) => [r.key, r.at]));
  const iso = (k) => new Date(t[k]).toISOString();
  assert.equal(iso('cohort.decisionAt'), '2027-01-28T18:29:00.000Z');
  assert.equal(iso('cohort.confirmDeadlineAt'), '2027-02-01T18:29:00.000Z');
  assert.equal(iso('cohort.publishAt'), '2027-02-04T18:29:00.000Z');
  // publish + 3 days is Sun 7 Feb; week 1 starts on the Monday after, 00:00 IST
  assert.equal(iso('cohort.firstWeekStart'), '2027-02-07T18:30:00.000Z');
  assert.equal(iso('waitlist.lastOfferAt'), '2027-02-14T18:30:00.000Z');
  assert.match(L.shownAt(t['cohort.openAt'], ZONE), /^Mon 4 Jan, 9:00 am IST$/);
  assert.equal(L.shownAt(null, ZONE), 'Not set yet');
  const order = L.timeline(c, ZONE).map((r) => r.at);
  assert.deepEqual([...order].sort((a, b) => a - b), order);
});

test('duplicate (E1): copies tracks, numbers, rules, automations and form; clears dates; not the people', () => {
  const src = L.setDates(
    {
      id: 'cohort-2',
      name: 'Cohort 2',
      status: 'Running',
      format: 'intensive',
      sessionCount: 5,
      sessionLengthMin: 90,
      tracks: L.defaultTracks(),
      settings: { windows: { 'feedback.windowHours': 12 }, automations: { 'auto.digest': 'AskFirst' } },
      form: { questions: [] },
      members: ['x'],
    },
    { openDate: '2026-11-01', closeDate: '2026-11-20', homeZone: ZONE },
  );
  const d = L.newCohort({ name: 'Cohort 3', source: src });
  assert.equal(d.duplicatedFrom, 'cohort-2');
  assert.equal(d.status, 'Planning');
  assert.equal(d.format, 'intensive');
  assert.equal(d.sessionCount, 5);
  assert.equal(d.sessionLengthMin, 90);
  assert.equal(getSetting(d, null, 'feedback.windowHours'), 12);
  assert.equal(getSetting(d, null, 'auto.digest'), 'AskFirst');
  assert.equal(getSetting(d, null, 'cohort.openAt'), null);
  assert.equal(getSetting(d, null, 'cohort.closeAt'), null);
  assert.deepEqual(d.form, { questions: [] });
  assert.equal(d.members, undefined);
  ok(d);
  // the source is not changed
  assert.equal(src.settings.windows['cohort.openAt'], '2026-11-01T03:30:00.000Z');
});

test('setValue: cohort level writes where storageOf says; equal to default is removed', () => {
  let c = base();
  c = L.setValue(c, null, 'feedback.windowHours', 12);
  assert.equal(c.settings.windows['feedback.windowHours'], 12);
  c = L.setValue(c, null, 'auto.publishGroups', 'Automatic');
  assert.equal(c.settings.automations['auto.publishGroups'], 'Automatic');
  c = L.setValue(c, null, 'sessionCount', 8);
  assert.equal(c.sessionCount, 8);
  ok(c);
  c = L.setValue(c, null, 'feedback.windowHours', 6);
  assert.equal(c.settings.windows, undefined);
  assert.throws(() => L.setValue(c, null, 'feedback.windowHours', 5), /not allowed/);
  assert.throws(() => L.setValue(c, null, 'auto.decisionEmails', 'Automatic'), /not allowed/);
  assert.throws(() => L.setValue(c, null, 'groupMax', 7), /not editable/, 'group sizes have no cohort level');
  assert.throws(() => L.setValue(c, null, 'auto.eligibility', 'Automatic'), /not editable/, 'Locked');
  assert.throws(() => L.setValue(c, null, 'session.weeklyEmail', { days: 1, at: '18:00' }), /not editable/, 'no objects in the windows map');
  assert.throws(() => L.setValue(c, null, 'access.endDays', 45), /not editable/, 'org key');
});

test('track overrides: kept when different, dropped when equal to what the track inherits', () => {
  let c = base();
  c = L.setValue(c, 'technical', 'groupMax', 10);
  assert.equal(getSetting(c, 'technical', 'groupMax'), 10);
  assert.deepEqual(L.trackChanges(c, 'technical'), [{ key: 'groupMax', value: 10, inherited: 8 }]);
  c = L.setValue(c, 'technical', 'groupMax', 8);
  assert.equal(c.tracks[0].overrides, undefined);
  c = L.setValue(c, 'technical', 'auto.digest', 'Off');
  assert.equal(getSetting(c, 'technical', 'auto.digest'), 'Off');
  assert.equal(getSetting(c, 'governance', 'auto.digest'), 'Automatic');
  c = L.setValue(c, 'technical', 'auto.digest', undefined);
  assert.equal(c.tracks[0].overrides, undefined);
  assert.throws(() => L.setValue(c, 'technical', 'groupMax', 13), /not allowed/, 'a group holds at most 12');
  assert.throws(() => L.setValue(c, 'technical', 'visitorCap', 3), /not allowed/, 'R1: up to 2 visitors');
  assert.throws(() => L.setValue(c, 'nope', 'groupMax', 7), /no track/);
  ok(c);
});

test('tracks: add with a unique id (max 4), rename, turn off, reorder, remove only in Planning', () => {
  let c = base();
  const r = L.addTrack(c, 'AI Policy Lab');
  assert.equal(r.id, 'ai-policy-lab');
  c = r.cohort;
  assert.equal(c.tracks[2].active, false, 'a new track starts off');
  assert.equal(L.addTrack(c, 'AI Policy Lab').id, 'ai-policy-lab-2');
  assert.equal(L.trackIdFor('2027 Fellows', []), 'fellows');
  assert.equal(L.trackIdFor('!!!', []), 'track');
  c = L.updateTrack(c, 'ai-policy-lab', { name: 'Policy Lab', description: 'Write a brief.', active: true });
  assert.equal(c.tracks[2].name, 'Policy Lab');
  assert.throws(() => L.updateTrack(c, 'ai-policy-lab', { name: ' ' }), /name/);
  c = L.moveTrack(c, 'ai-policy-lab', -1);
  assert.deepEqual(c.tracks.map((t) => t.id), ['technical', 'ai-policy-lab', 'governance']);
  assert.deepEqual(L.moveTrack(c, 'technical', -1).tracks.map((t) => t.id), c.tracks.map((t) => t.id));
  c = L.addTrack(c, 'Four').cohort;
  assert.throws(() => L.addTrack(c, 'Five'), /at most 4/);
  ok(c);
  assert.equal(L.canRemoveTrack(c, 'governance'), true);
  assert.equal(L.canRemoveTrack(c, 'governance', 3), false, 'people in it');
  assert.equal(L.canRemoveTrack({ ...c, status: 'Applications open' }, 'governance'), false);
  assert.throws(() => L.removeTrack({ ...c, status: 'Running' }, 'governance'), /turned off/);
  assert.equal(L.removeTrack(c, 'four').tracks.length, 3);
});

test('checks: G-T1 window after the session, G-T3 reminder before the close, sizes in order, a track on', () => {
  let c = base();
  c = L.setValue(c, null, 'sessionLengthMin', 330);
  const keys = L.problems(c).map((p) => `${p.trackId}:${p.key}`);
  assert.ok(keys.includes('null:feedback.windowHours'), 'a 5.5 hour session with a 6 hour window leaves less than 1 hour');
  assert.ok(keys.includes('technical:feedback.windowHours'), 'tracks inherit it');
  c = L.setValue(c, null, 'feedback.windowHours', 12);
  assert.deepEqual(L.problems(c), []);
  c = L.setValue(c, null, 'feedback.windowHours', 6);
  c = L.setValue(c, null, 'sessionLengthMin', 180);
  // 3 hour session, 6 hour window: 1 and 2 hours after the end fit, 3 lands on the close
  assert.deepEqual(
    L.reminderChoices(c, null).map((x) => [x.value, x.ok]),
    [
      [1, true],
      [2, true],
      [3, false],
      ['off', true],
    ],
  );
  c = L.setValue(c, null, 'feedback.reminderHours', 3);
  assert.ok(L.problems(c).some((p) => p.key === 'feedback.reminderHours'));
  let g = L.setValue(base(), 'governance', 'groupMin', 8);
  assert.ok(L.problems(g).some((p) => p.trackId === 'governance' && p.key === 'groupTarget'));
  g = L.setValue(base(), null, 'sessionCount', 1);
  assert.ok(L.problems(g).some((p) => p.key === 'maxMissed'));
  const off = L.updateTrack(L.updateTrack(base(), 'technical', { active: false }), 'governance', { active: false });
  assert.ok(L.problems(off).some((p) => p.key === 'tracks'));
  assert.ok(L.problems({ ...base(), name: '' }).some((p) => p.key === 'name'));
});

test('changes and the patch: only what changed, tracks and settings whole; G-R1 when running', () => {
  const a = { ...base(), status: 'Running' };
  let b = L.setValue(a, null, 'feedback.windowHours', 12);
  b = L.setValue(b, 'governance', 'auto.digest', 'Off');
  b = L.updateTrack(b, 'technical', { name: 'Technical' });
  const list = L.changes(a, b);
  assert.deepEqual(
    list.map((x) => `${x.trackId}:${x.key}`).sort(),
    ['governance:auto.digest', 'null:feedback.windowHours', 'technical:track.name'].sort(),
  );
  assert.equal(L.needsRunningGuard(b, list), true);
  assert.equal(L.needsRunningGuard({ ...b, status: 'Planning' }, list), false);
  assert.equal(L.needsRunningGuard(b, list.filter((x) => x.key === 'auto.digest')), false);
  const p = L.patchFor(a, b);
  assert.deepEqual(Object.keys(p).sort(), ['settings', 'tracks']);
  ok(p);
  // a removed settings map is written as null, so it really goes
  assert.deepEqual(L.patchFor(b, a).settings, null);
  assert.match(L.describe(list, b), /Feedback form open for/);
  assert.equal(L.changeCount(1), '1 change');
  assert.deepEqual(L.changes(a, L.moveTrack(a, 'governance', -1)).map((x) => x.key), ['track.order']);
});

test('abilities (LOGIC 4.3): admin all; operator by power; closed cohorts read only; create needs all cohorts', () => {
  const c = base();
  const admin = L.abilities({ admin: true }, c);
  assert.ok(admin.create && admin.settings && admin.automations && admin.format && admin.direct);
  const op = L.abilities({ admin: false, powers: ['automations'], allPowers: [] }, c);
  assert.deepEqual([op.create, op.settings, op.automations, op.tracks, op.direct], [false, false, true, false, false]);
  assert.equal(L.abilities({ powers: [], allPowers: ['settings'] }, c).create, true);
  assert.equal(L.abilities({ admin: true }, { ...c, status: 'Closed' }).settings, false);
  assert.equal(L.abilities({ admin: true }, { ...c, status: 'Running' }).format, false);
  assert.equal(L.abilities(null, c).settings, false);
});

test('the catalogue: all 52 automations once, every field a known key, Locked shown, words plain', () => {
  const autos = L.AUTOMATIONS.flatMap((g) => g.rows.map((r) => r.key));
  assert.equal(autos.length, 52);
  assert.equal(new Set(autos).size, 52);
  assert.deepEqual([...autos].sort(), Object.keys(SPECS).filter((k) => k.startsWith('auto.')).sort());
  const v = (k) => getSetting({}, null, k);
  for (const g of L.AUTOMATIONS) for (const r of g.rows) assert.equal(typeof r.when(v), 'string', r.key);
  assert.equal(L.AUTOMATIONS.flatMap((g) => g.rows).filter((r) => isLocked(r.key)).length, 5);
  const fields = [...L.RULES, ...L.WINDOWS].flatMap((g) => g.fields.map((f) => f.key));
  for (const k of [...fields, ...L.GROUP_FIELDS.map((f) => f.key)]) assert.ok(SPECS[k], k);
  for (const k of fields) assert.ok(L.editableAt(k, null) || L.editableAt(k, 'technical'), k);
  assert.equal(L.editableAt('maxMissed', null), false, 'certificate numbers are set per track');
  for (const f of L.GROUP_FIELDS) assert.equal(storageOf(f.key).cohort, null, f.key);
  assert.equal(L.show('auto.digest', 'AskFirst'), 'Ask me first');
  assert.equal(L.show('sessionLengthMin', 90), '1.5 hours');
  assert.equal(L.certificateText(base(), 'technical'), '5 of 6 plus Course reflection');
  assert.deepEqual(L.allowedModes('auto.decisionEmails'), ['AskFirst', 'Off']);
});

test('ids: next number and a free cohort id', () => {
  assert.equal(L.nextNumber([{ name: 'Cohort 1' }, { number: 4, name: 'x' }, { name: 'Spring' }]), 5);
  assert.equal(L.nextNumber([]), 1);
  assert.equal(L.cohortIdFor('Cohort 3', ['cohort-3']), 'cohort-3-2');
});

test('no em or en dash, and no hard-coded date or zone, in the cohort setup files', () => {
  const dir = fileURLToPath(new URL('.', import.meta.url));
  for (const f of ['cohort-setup.logic.js', 'cohort-setup.view.js', 'cohort-setup.data.js', 'cohort-setup.css', 'cohort-setup.astro']) {
    let text;
    try {
      text = readFileSync(dir + f, 'utf8');
    } catch {
      continue;
    }
    assert.doesNotMatch(text, /[—–]/, f);
    assert.doesNotMatch(text, /\b20\d\d-\d\d-\d\d\b/, `${f}: a date`);
    assert.doesNotMatch(text, /Asia\/Kolkata|cohort-2/, `${f}: a zone or cohort id`);
  }
});
