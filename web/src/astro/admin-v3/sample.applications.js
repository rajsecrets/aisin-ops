// The applicants of each sample cohort (?mock=1, review mode only). The old Admin's sample (admin/admin.mock.json) has two
// cohorts of its own ids, "cohort-2" (342 applicants) and "cohort-1"; the sidebar's cohorts are "mock-cohort-2" and
// "mock-cohort-3", so every sidebar cohort fell back to the sample's open one and Cohort 3 showed Cohort 2's applicants
// (audit 25 Nov, U59). This gives the sample the sidebar's ids and Cohort 3 its own applicants:
//   Cohort 1   the old sample's Cohort 1 (closed)
//   Cohort 2   the old sample's 342 (sample.story.js: 342 applied), its applications closed
//   Cohort 3   its own 64 (sample.story.js), sent since applications opened on Fri 20 Nov, none reviewed or decided yet
// Pure: returns new lists and leaves the ones it was given alone.
import { COHORT2, COHORT3 } from './sample.story.js';
import { SAMPLE_NOW } from './sample.today.js';

const IDS = { 'cohort-1': 'mock-cohort-1', 'cohort-2': COHORT2.id };
const HOUR = 3600000;

/** apps: hydrated sample applications; cohorts: { id: { name, startDate, status } }. Returns { apps, cohorts }. */
export function sampleCohortApps(apps, cohorts) {
  const moved = apps.map((a) => ({ ...a, cohort: IDS[a.cohort] || a.cohort }));
  const pool = moved.filter((a) => a.cohort === COHORT2.id);
  // new people, not copies: each takes one applicant's first name and another's surname, never a name already used
  const taken = new Set(moved.map((a) => `${a.f} ${a.l}`));
  const c3 = pool.slice(0, COHORT3.applied).map((a, i) => {
    const f = a.f;
    let k = i * 7 + 13;
    while (taken.has(`${f} ${pool[k % pool.length].l}`)) k += 1;
    const l = pool[k % pool.length].l;
    taken.add(`${f} ${l}`);
    const slug = `${f}.${l}`.toLowerCase().replace(/[^a-z.]/g, '');
    return {
      ...a,
      id: `c3_${a.id}`,
      uid: `c3_${a.uid}`,
      f,
      l,
      name: `${f} ${l}`,
      email: `${slug}@example.com`,
      link: `https://example.com/in/${`${f}-${l}`.toLowerCase()}`,
      cohort: COHORT3.id,
      status: 'received',
      score: null,
      R: {},
      emailedAt: null,
      at: new Date(SAMPLE_NOW - (i * 4 + 1) * HOUR), // the newest an hour ago, the first on Fri 20 Nov
    };
  });
  const old = cohorts || {};
  return {
    apps: [...moved, ...c3],
    cohorts: {
      'mock-cohort-1': { ...old['cohort-1'], name: 'Cohort 1', status: 'closed' },
      [COHORT2.id]: { ...old['cohort-2'], name: 'Cohort 2', status: 'closed', startDate: '16 November 2026' },
      [COHORT3.id]: { name: 'Cohort 3', startDate: '', status: 'open' },
    },
  };
}
