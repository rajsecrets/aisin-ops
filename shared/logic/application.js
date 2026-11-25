// Application lifecycle (LOGIC 2.1). Participant and facilitator applications share it; a facilitator's Accepted
// application goes to DecisionSent in the same batch with its own template.
import { atOrAfter, before, defineTable } from './machine.js';

export const guards = {
  // I5 and the cohort: applications open, the track on, no other application for this cohort and role
  canStartDraft: (c) => c.cohortStatus === 'Applications open' && c.trackOn === true && c.hasOtherApplication === false,
  canSubmit: (c) => before(c.now, c.closeAt) && c.requiredAnswered === true && c.consents === true && c.dobInRange === true,
  closePassed: (c) => atOrAfter(c.now, c.closeAt),
  decisionNotSent: (c) => c.decisionSent === false,
  otherKept: (c) => c.otherApplicationKept === true,
  // the reviewer holds review for the track (who), is not the applicant and is not their referrer (proposed)
  reviewerFree: (c) => c.reviewerIsApplicant === false && c.reviewerIsReferrer === false,
  borderline: (c) => typeof c.score === 'number' && c.score === c.borderlineScore && c.secondReadDone === false,
  differentReviewer: (c) => typeof c.reviewerId === 'string' && c.reviewerId !== '' && c.reviewerId !== c.firstReviewerId,
  // Accepted count would not exceed the track's seats, unless the team confirms
  withinSeats: (c) => before(c.acceptedCount, c.seats) || c.overSeatsConfirmed === true,
  // G-B1: preview shown, no unscored application in the track, the sender typed the track name
  batchPreview: (c) =>
    c.previewShown === true && c.unscoredInTrack === 0 && typeof c.trackName === 'string' && c.typedTrackName === c.trackName,
};

const DECIDE = 'team:decide';

export const application = defineTable({
  name: 'application',
  states: [
    'Draft',
    'Submitted',
    'NotSent',
    'Withdrawn',
    'Duplicate',
    'InReview',
    'Scored',
    'SecondRead',
    'Accepted',
    'Waitlisted',
    'Rejected',
    'Interview',
    'DecisionSent',
  ],
  guards,
  transitions: [
    { from: null, to: 'Draft', event: 'save', who: ['self'], guard: 'canStartDraft' },
    { from: 'Draft', to: 'Submitted', event: 'send', who: ['self'], guard: 'canSubmit' },
    { from: 'Draft', to: 'NotSent', event: 'closeAt', who: ['system'], guard: 'closePassed' },
    { from: 'Submitted', to: 'Withdrawn', event: 'withdraw', who: ['self'], guard: 'decisionNotSent' },
    { from: ['Submitted', 'InReview'], to: 'Duplicate', event: 'markDuplicate', who: [DECIDE], guard: 'otherKept' },
    { from: 'Submitted', to: 'InReview', event: 'closeAt', who: ['system'], guard: 'closePassed' },
    { from: 'InReview', to: 'Scored', event: 'review', who: ['team:review'], guard: 'reviewerFree' },
    { from: 'Scored', to: 'SecondRead', event: 'borderline', who: ['system'], guard: 'borderline' },
    { from: 'SecondRead', to: 'Scored', event: 'review', who: ['team:review'], guard: 'differentReviewer' },
    { from: 'Scored', to: 'Accepted', event: 'decide', who: [DECIDE], guard: 'withinSeats' },
    { from: 'Scored', to: ['Waitlisted', 'Rejected', 'Interview'], event: 'decide', who: [DECIDE] },
    { from: 'Interview', to: 'Accepted', event: 'decide', who: [DECIDE], guard: 'withinSeats' },
    { from: 'Interview', to: ['Waitlisted', 'Rejected'], event: 'decide', who: [DECIDE] },
    // E7 is Ask me first or Off, never Automatic: whoever sends holds decide and approve (3.1)
    {
      from: ['Accepted', 'Waitlisted', 'Rejected', 'Interview'],
      to: 'DecisionSent',
      event: 'sendBatch',
      who: ['team:decide+approve'],
      guard: 'batchPreview',
    },
  ],
});
