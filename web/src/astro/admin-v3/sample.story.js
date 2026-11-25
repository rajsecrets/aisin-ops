// The one small story of Cohort 2 in the samples (?mock=1, review mode only). Before this file each page's sample had its
// own numbers for the same things: Applications said 342, Decisions said "30 of 36", Impact said 49 accepted, People said 42
// participants. Now every sample that names one of these things reads it here, so the numbers agree.
//
// The story: Cohort 2 took 342 applications. 49 were accepted: 42 participants and 7 facilitators, the 49 people of the
// People page. 23 went on the waitlist, the other 270 were declined, and every one of them got their letter. All 49
// started (week 3 of 6 now), and the 42 participants are placed in groups A to F. Nobody has finished yet, so "finished", the certificates and the 6 and 12 month
// answers are "Not known yet" (Impact's honesty rule: a number nobody has is never made up).
//
// Cohort 3 is the cohort still taking applications (its numbers are the sidebar's: 64 so far). Its groups, letters and
// certificates have not happened yet, so the "Publish groups" and "Send letters" steps are shown on it, not on Cohort 2.

export const COHORT2 = Object.freeze({
  id: 'mock-cohort-2',
  applied: 342,
  accepted: 49,
  waitlisted: 23,
  declined: 342 - 49 - 23,
  decided: 342,
  participants: 42,
  facilitators: 7,
  started: 49,
  finished: null,
  week: 3,
  weeks: 6,
  groups: 6,
  groupNames: Object.freeze(['A', 'B', 'C', 'D', 'E', 'F']),
});

export const COHORT3 = Object.freeze({ id: 'mock-cohort-3', applied: 64, running: false });

/** is this the cohort whose sample is the running one (by id, or by its status words)? */
export const isRunning = (cohort) => !!cohort && (cohort.id === COHORT2.id || /^(running|closing)$/i.test(String(cohort.status || '')));
