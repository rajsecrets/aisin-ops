// The new Admin (v3), Impact: the sample source for ?mock=1 (nothing is read from or sent to Firebase). The numbers are
// the approved mockup's (mockups/impact/impact.src.html DATA), fictional. Cohort 1 finished, with its 6 month answers
// and no 12 month answers yet; Cohort 2 is running, so its last step and its alumni numbers do not exist yet.
// The same three calls as the live source (impact.view.js lists them), so the page cannot tell them apart.
//
// Review states: &state=loading (never answers), &state=empty (no cohort), &state=error (the source fails),
// &state=more (six more hackathons, to look at the fold past six rows).

import { COHORT2 } from './sample.story.js';

export const SAMPLE = Object.freeze({
  cohorts: [
    { id: 'c1', name: 'Cohort 1', year: 2026, running: false, applied: 64, accepted: 30, started: 28, finished: 24 },
    { id: 'c2', name: 'Cohort 2', year: 2026, running: true, week: COHORT2.week, weeks: COHORT2.weeks, applied: COHORT2.applied, accepted: COHORT2.accepted, started: COHORT2.started, finished: COHORT2.finished },
  ],
  hackathons: [
    { id: 'h1', name: 'AI x Epistemics', place: 'Bengaluru', year: 2026, cohort: 'c1', held: true, came: 41, teams: 11, projects: 9 },
    { id: 'h2', name: 'Agent Attribution', place: 'Delhi', year: 2026, cohort: 'c2', held: false },
  ],
  alumni: {
    c1: { m6: { asked: 24, answered: 21, split: [9, 7, 5] }, m12: null },
    c2: null,
  },
});

const MORE = Object.freeze([
  { id: 'h3', name: 'Evals Weekend', place: 'Pune', year: 2026, cohort: 'c1', held: true, came: 33, teams: 8, projects: 7 },
  { id: 'h4', name: 'Interpretability Sprint', place: 'Chennai', year: 2026, cohort: 'c1', held: true, came: 27, teams: 7, projects: 6 },
  { id: 'h5', name: 'Policy Jam', place: 'Mumbai', year: 2026, cohort: 'c1', held: true, came: 22, teams: 6, projects: 5 },
  { id: 'h6', name: 'Red Team Day', place: 'Hyderabad', year: 2026, cohort: 'c2', held: true, came: 19, teams: 5, projects: 4 },
  { id: 'h7', name: 'Safety Case Lab', place: 'Kolkata', year: 2026, cohort: 'c2', held: false },
]);
const clone = (x) => JSON.parse(JSON.stringify(x));

export function mockSource(review = {}) {
  const state = review.state || '';
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const gate = async () => {
    if (state === 'loading') return new Promise(() => {});
    await wait(120);
    if (state === 'error') throw Object.assign(new Error('unavailable'), { code: 'unavailable' });
  };
  return {
    mock: true,
    async cohorts() {
      await gate();
      return state === 'empty' ? [] : clone(SAMPLE.cohorts);
    },
    async hackathons() {
      await gate();
      if (state === 'empty') return [];
      return state === 'more' ? clone([...SAMPLE.hackathons, ...MORE]) : clone(SAMPLE.hackathons);
    },
    async alumni() {
      await gate();
      return state === 'empty' ? {} : clone(SAMPLE.alumni);
    },
  };
}
