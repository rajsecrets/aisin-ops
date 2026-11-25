// Participant record lifecycle (LOGIC 2.4). misses counts final Missed marks only (5.5); provisional misses never
// move this record, so every guard below reads finalMisses.
import { defineTable } from './machine.js';

const n = (x) => typeof x === 'number' && Number.isFinite(x);
const misses = (c) => n(c.finalMisses) && n(c.maxMissed);

export const guards = {
  publishSeat: (c) => c.sameTrack === true && c.seatFree === true,
  seatFree: (c) => c.seatFree === true,
  missesAtMax: (c) => misses(c) && c.finalMisses === c.maxMissed,
  missesBelowMax: (c) => misses(c) && c.finalMisses < c.maxMissed,
  outOfReach: (c) => misses(c) && c.finalMisses > c.maxMissed && n(c.sessionsToCome) && c.sessionsToCome > 0,
  eligible: (c) => misses(c) && c.finalMisses <= c.maxMissed,
  notEligible: (c) => misses(c) && c.finalMisses > c.maxMissed,
  // I36: the receiving cohort accepts the place
  receivingAccepts: (c) => c.receivingAccepted === true,
  removalPreviewed: (c) => c.previewShown === true,
  autoRemoval: (c) => c.mode === 'automatic',
  secondScreen: (c) => c.confirmedTwice === true,
  // reflection sent while open or reopened, or the track does not require one
  reflectionDone: (c) => c.reflectionSent === true || c.reflectionRequired === false,
  undoRemoval: (c) => n(c.sessionsToCome) && c.sessionsToCome > 0 && c.cohortOpen === true,
};

const S = 'system';

export const participant = defineTable({
  name: 'participant',
  states: [
    'Confirmed',
    'NotPlaced',
    'Placed',
    'OnTrack',
    'AtRisk',
    'OutOfReach',
    'RemovalPending',
    'Removed',
    'MovedToNext',
    'Withdrew',
    'Eligible',
    'Certified',
    'ReflectionLapsed',
    'NotCompleted',
  ],
  guards,
  transitions: [
    { from: null, to: 'Confirmed', event: 'offerConfirmed', who: [S] },
    { from: 'Confirmed', to: 'Placed', event: 'publish', who: [S], guard: 'publishSeat' },
    { from: 'Confirmed', to: 'NotPlaced', event: 'publish', who: [S] },
    // One way only: LOGIC 2.4 has no row from Placed (or later) back to NotPlaced, so a pick is final (T19 relies on it)
    { from: 'NotPlaced', to: 'Placed', event: 'pick', who: ['self', 'team:groups'], guard: 'seatFree' },
    { from: 'NotPlaced', to: 'MovedToNext', event: 'nextCohort', who: ['team:groups'], guard: 'receivingAccepts' },
    { from: 'Placed', to: 'OnTrack', event: 'firstInstance', who: [S] },
    { from: 'OnTrack', to: 'AtRisk', event: 'missFinal', who: [S], guard: 'missesAtMax' },
    { from: 'AtRisk', to: 'OnTrack', event: 'correction', who: [S], guard: 'missesBelowMax' },
    { from: ['OnTrack', 'AtRisk'], to: 'OutOfReach', event: 'missFinal', who: [S], guard: 'outOfReach' },
    { from: 'OutOfReach', to: 'RemovalPending', event: 'approvalWaiting', who: [S] },
    { from: 'RemovalPending', to: 'Removed', event: 'approve', who: ['team:people+approve'], guard: 'removalPreviewed' },
    { from: 'RemovalPending', to: 'Removed', event: 'approve', who: [S], guard: 'autoRemoval' },
    { from: 'RemovalPending', to: 'OutOfReach', event: 'notNow', who: ['team:people+approve'] },
    { from: ['OutOfReach', 'RemovalPending'], to: 'OnTrack', event: 'correction', who: [S], guard: 'missesBelowMax' },
    { from: ['OutOfReach', 'RemovalPending'], to: 'AtRisk', event: 'correction', who: [S], guard: 'missesAtMax' },
    {
      from: ['Placed', 'OnTrack', 'AtRisk', 'OutOfReach'],
      to: 'MovedToNext',
      event: 'nextCohortEffective',
      who: [S],
      guard: 'receivingAccepts',
    },
    {
      from: ['Confirmed', 'NotPlaced', 'Placed', 'OnTrack', 'AtRisk'],
      to: 'Withdrew',
      event: 'leave',
      who: ['self'],
      guard: 'secondScreen',
    },
    { from: ['OnTrack', 'AtRisk'], to: 'Eligible', event: 'eligibilityCheck', who: [S], guard: 'eligible' },
    { from: ['OnTrack', 'AtRisk', 'OutOfReach'], to: 'NotCompleted', event: 'eligibilityCheck', who: [S], guard: 'notEligible' },
    { from: 'NotCompleted', to: 'Eligible', event: 'eligibilityRerun', who: [S], guard: 'eligible' },
    { from: 'Eligible', to: 'Certified', event: 'reflectionSent', who: [S], guard: 'reflectionDone' },
    { from: 'Eligible', to: 'ReflectionLapsed', event: 'reopenedClosed', who: [S] },
    { from: 'ReflectionLapsed', to: 'Eligible', event: 'teamReopen', who: ['team:certificates'] },
    { from: 'Removed', to: 'Placed', event: 'undoRemoval', who: ['team:people'], guard: 'undoRemoval' },
  ],
});
