// Today's sample uses the same ids as the Classes and People samples, so every link on Today lands on its item
// (the walk report: "Could not open: That class is not in this cohort", and Correct a mark landing on nothing).
import assert from 'node:assert/strict';
import test from 'node:test';
import { mockBackend } from '../admin-v2/people.mock.js';
import { mockInput } from '../admin-v2/today.mock.js';
import { buildToday } from '../admin-v2/today.model.js';
import { alignIds, sampleId, sampleInput } from './today.sample.js';
import { v3Href } from './today.view.js';

test('sample ids: cohorts, groups and classes get the ids of the other samples', () => {
  assert.equal(sampleId('cohort-2'), 'mock-cohort-2');
  assert.equal(sampleId('members/cohort-2_arjun'), 'members/mock-cohort-2_arjun');
  assert.equal(sampleId('grp-d'), 'mock-cohort-2-g004');
  assert.equal(sampleId('grp-d-p3'), 'grp-d-p3', 'a member id that starts with a group id is not a group id');
  assert.equal(sampleId('d-2'), 'mock-cohort-2-g004-s2');
  assert.equal(sampleId('sessions/f-3'), 'sessions/mock-cohort-2-g006-s3');
  assert.equal(sampleId('Session 2 ended'), 'Session 2 ended');
  assert.deepEqual(alignIds({ 'cohort-3': { id: 'cohort-3', when: new Date(0), xs: ['a-1', 'x'] } })['mock-cohort-3'].xs, ['mock-cohort-2-g001-s1', 'x']);
});

test('every link on Today opens its item in the Classes and People samples', async () => {
  const people = mockBackend({ as: 'owner' });
  const find = async (cohortId, first) => (await people.listPeople({ cohortId, tab: 'participants', filter: null, trackId: null, view: 'checklist', q: first, cursor: null, limit: 25 })).items.find((p) => p.name.startsWith(first))?.uid || null;
  const input = await sampleInput(mockInput, { as: 'admin', zone: 'home', state: 'full' }, find);
  const vm = buildToday(input);
  const links = [...vm.needs.items, ...vm.sessions.rows].map((x) => v3Href(x.href));
  assert.ok(links.length >= 10);
  let sessions = 0;
  let persons = 0;
  for (const href of links) {
    assert.ok(href, 'a link');
    const u = new URL(href, 'http://x');
    const cohortId = u.searchParams.get('cohort');
    assert.equal(cohortId, 'mock-cohort-2', href);
    assert.doesNotMatch(u.hash, /approval-/, `${href} names an approval, which no page opens`);
    const s = /^#session-(.+)$/.exec(u.hash);
    if (s) {
      sessions += 1;
      assert.equal(u.pathname, '/admin-v3/sessions');
      const d = await people.sessionDetail({ cohortId, sessionId: s[1] });
      assert.ok(d.session, href);
    }
    const p = /^#person-(.+)$/.exec(u.hash);
    if (p) {
      persons += 1;
      assert.equal(u.pathname, '/admin-v3/people');
      const story = await people.personStory({ cohortId, uid: p[1] });
      assert.ok(story.person.name, href);
    }
  }
  assert.ok(sessions >= 8 && persons === 2, `${sessions} class links, ${persons} person links`);
  // the one that was "Correct a mark" opens the sheet; the removal opens the person only
  const hrefs = links.filter((h) => h.includes('#person-'));
  assert.equal(hrefs.filter((h) => h.includes('correct=1')).length, 1);
});

test('&state=next (sample only): the class in progress is held, so Home shows the next class', async () => {
  const { withoutLive } = await import('./today.sample.js');
  const vm = buildToday(withoutLive(mockInput({ as: 'admin', zone: 'home', state: 'full' })));
  assert.equal(vm.sessions.rows.some((r) => r.live), false);
  assert.ok(vm.sessions.rows.some((r) => r.start > vm.now), 'a class is still to come');
});
