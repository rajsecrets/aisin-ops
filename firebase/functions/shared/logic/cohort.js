// Cohort status (LOGIC 2.14). Status never goes backward. Deleting a cohort (admin, Planning, no applications) is not
// a transition; canDeleteCohort says when it is allowed.
import { atOrAfter, defineTable } from './machine.js';

export const guards = {
  openAt: (c) => atOrAfter(c.now, c.openAt),
  closeAt: (c) => atOrAfter(c.now, c.closeAt),
  firstBatchSent: (c) => c.firstBatchSent === true,
  firstInstanceStarted: (c) => c.firstInstanceStarted === true,
  allGroupsFinished: (c) => c.allGroupsFinished === true,
  closedAt: (c) => atOrAfter(c.now, c.closedAt),
  accessEndsAt: (c) => atOrAfter(c.now, c.accessEndsAt),
};

const S = ['system'];

export const cohort = defineTable({
  name: 'cohort',
  states: ['Planning', 'Applications open', 'Reviewing', 'Onboarding', 'Running', 'Closing', 'Closed', 'Archived'],
  guards,
  transitions: [
    // the applications switch (12 Nov 2026): an admin presses Open or Schedule (cohortSetup op 'applications'); nothing
    // waits for openAt, every reader compares the dates with the clock (shared/logic/applications.js)
    { from: 'Planning', to: 'Applications open', event: 'openApplications', who: ['admin'] },
    { from: 'Applications open', to: 'Reviewing', event: 'closeAt', who: S, guard: 'closeAt' },
    { from: 'Reviewing', to: 'Onboarding', event: 'firstBatch', who: S, guard: 'firstBatchSent' },
    { from: 'Onboarding', to: 'Running', event: 'firstInstance', who: S, guard: 'firstInstanceStarted' },
    { from: 'Running', to: 'Closing', event: 'allFinished', who: S, guard: 'allGroupsFinished' },
    { from: 'Closing', to: 'Closed', event: 'closedAt', who: S, guard: 'closedAt' },
    { from: 'Closed', to: 'Archived', event: 'accessEndsAt', who: S, guard: 'accessEndsAt' },
  ],
});

export const canDeleteCohort = (c) => c.actor?.admin === true && c.status === 'Planning' && c.applications === 0;
