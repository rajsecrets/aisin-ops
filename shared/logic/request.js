// Request lifecycles (LOGIC 2.9), one table per type. Rows marked inferred: true are not written in LOGIC 2.9 but
// follow from its states and side effects (for example a trackChange "always waits for the team", so it must reach
// WaitingForTeam); each is listed in the tests so a change to LOGIC shows up there.
import { atOrAfter, before, defineTable } from './machine.js';

const HOUR = 60 * 60 * 1000;
const n = (x) => typeof x === 'number' && Number.isFinite(x);
const all = (obj, keys) => !!obj && keys.every((k) => obj[k] === true);

export const guards = {
  // oneWeekSwitch: G-V1 to G-V7, worked out by the caller (they need other instances)
  visit: (c) => all(c.gv, ['V1', 'V2', 'V3', 'V4', 'V5', 'V6', 'V7']),
  beforeHostStart: (c) => before(c.now, c.hostStartAt),
  hostFinal: (c) => c.hostWindowState === 'Final',
  hostGone: (c) => c.hostInstanceState === 'NotHeld' || c.hostInstanceState === 'Cancelled',
  // permanentSwitch: same track, target not Finished, a session to come, G-S1 preview shown first
  switchAsk: (c) =>
    c.sameTrack === true && c.targetFinished === false && n(c.sessionsToCome) && c.sessionsToCome > 0 && c.previewShown === true,
  autoWithSpace: (c) => c.seatFree === true && c.mode === 'automatic',
  needsTeam: (c) => c.seatFree === false || c.mode === 'ask',
  // a seat, or up to groupMax + 1 with a warning (review operator G7)
  teamSeat: (c) => c.seatFree === true || (n(c.members) && n(c.groupMax) && c.members <= c.groupMax && c.warningShown === true),
  trackAllows: (c) => c.targetAllowsTrackChange === true,
  // nextCohort Effective needs the receiving cohort's acceptance too (I36)
  receivingAccepts: (c) => c.receivingAccepted === true,
  // move: G-M1 to G-M5 still hold
  moveRules: (c) => all(c.gm, ['M1', 'M2', 'M3', 'M4', 'M5']),
  // substitute: each instance not started, the requester leads it
  subAsk: (c) => c.instancesStarted === 0 && c.requesterLeads === true,
  // a current same-track facilitator, not Past, no overlap, not the requester; a team pick confirms too
  subFits: (c) =>
    c.candidateCurrent === true &&
    c.candidateSameTrack === true &&
    c.candidatePast === false &&
    c.candidateOverlap === false &&
    c.candidateIsRequester === false &&
    c.candidateConfirmed === true,
  // G-M7 (LOGIC 5.7): a move took a substitute's cover away; assignedAfter counts the instances still Assigned
  lostCoverNone: (c) => c.lostCover === true && c.assignedAfter === 0,
  lostCoverSome: (c) => c.lostCover === true && n(c.assignedAfter) && c.assignedAfter > 0,
  subFlag: (c) => atOrAfter(c.now, c.flagAt) && c.uncovered > 0,
  noneStarted: (c) => c.instancesStarted === 0,
  allStarted: (c) => n(c.instancesStarted) && c.instancesStarted === c.instanceCount,
  // attendanceClaim: within claimHours after close, Held or PresumedHeld, at most claimsPerCohort (proposed)
  claim: (c) =>
    atOrAfter(c.claimUntil, c.now) &&
    (c.instanceState === 'Held' || c.instanceState === 'PresumedHeld') &&
    n(c.claimsUsed) &&
    n(c.claimsPerCohort) &&
    c.claimsUsed < c.claimsPerCohort,
  noAnswer48: (c) => n(c.submittedAt) && atOrAfter(c.now, c.submittedAt + 48 * HOUR),
};

const TEAM_DECIDE = 'team:groups+approve';

export const oneWeekSwitch = defineTable({
  name: 'oneWeekSwitch',
  states: ['Booked', 'Done', 'Lapsed', 'Cancelled'],
  guards,
  transitions: [
    { from: null, to: 'Booked', event: 'book', who: ['self'], guard: 'visit' },
    { from: 'Booked', to: 'Cancelled', event: 'cancel', who: ['self'], guard: 'beforeHostStart' },
    { from: 'Booked', to: 'Done', event: 'hostFinal', who: ['system'], guard: 'hostFinal' },
    { from: 'Booked', to: 'Lapsed', event: 'hostGone', who: ['system'], guard: 'hostGone' },
  ],
});

const TEAM_ROWS = [
  { from: 'WaitingForTeam', to: 'Approved', event: 'approve', who: [TEAM_DECIDE], guard: 'teamSeat' },
  { from: 'WaitingForTeam', to: 'Declined', event: 'decline', who: [TEAM_DECIDE] },
  { from: ['Submitted', 'WaitingForTeam'], to: 'Withdrawn', event: 'withdraw', who: ['self'] },
];
const SWITCH_STATES = ['Submitted', 'WaitingForTeam', 'Approved', 'Effective', 'Declined', 'Withdrawn'];

export const permanentSwitch = defineTable({
  name: 'permanentSwitch',
  states: SWITCH_STATES,
  guards,
  transitions: [
    { from: null, to: 'Submitted', event: 'ask', who: ['self'], guard: 'switchAsk' },
    { from: 'Submitted', to: 'Approved', event: 'seatCheck', who: ['system'], guard: 'autoWithSpace' },
    { from: 'Submitted', to: 'WaitingForTeam', event: 'seatCheck', who: ['system'], guard: 'needsTeam' },
    ...TEAM_ROWS,
    { from: 'Approved', to: 'Effective', event: 'nextInstance', who: ['system'] },
  ],
});

export const trackChange = defineTable({
  name: 'trackChange',
  states: SWITCH_STATES,
  guards,
  transitions: [
    { from: null, to: 'Submitted', event: 'ask', who: ['self'], guard: 'trackAllows' },
    // settled by the spec: LOGIC 2.9 "Always waits for the team", and Approved is reached only from WaitingForTeam
    { from: 'Submitted', to: 'WaitingForTeam', event: 'queue', who: ['system'], inferred: true },
    ...TEAM_ROWS,
    { from: 'Approved', to: 'Effective', event: 'nextInstance', who: ['system'] },
  ],
});

export const nextCohort = defineTable({
  name: 'nextCohort',
  states: SWITCH_STATES,
  guards,
  transitions: [
    // settled by the spec: LOGIC 1.1 object 27 says the participant makes it; a team offer (LOGIC 2.4 NotPlaced to
    // MovedToNext) is still the person's request, written when they accept (owner question 2 in INTEGRATION-G11.md)
    { from: null, to: 'Submitted', event: 'ask', who: ['self'], inferred: true },
    // settled by the spec: Approved needs "Approval in this cohort" (2.9) and E43 is Ask me first, so it always waits
    { from: 'Submitted', to: 'WaitingForTeam', event: 'queue', who: ['system'], inferred: true },
    ...TEAM_ROWS,
    { from: 'Approved', to: 'Effective', event: 'receivingAccepts', who: ['system'], guard: 'receivingAccepts' },
  ],
});

export const move = defineTable({
  name: 'move',
  states: ['WaitingForTeam', 'Approved', 'Declined', 'Withdrawn'],
  guards,
  transitions: [
    { from: null, to: 'WaitingForTeam', event: 'ask', who: ['facilitator'], guard: 'moveRules' },
    { from: 'WaitingForTeam', to: 'Approved', event: 'approve', who: ['team:sessions+approve'], guard: 'moveRules' },
    // owner question 3 (INTEGRATION-G11.md): LOGIC 2.9 lists Declined and Withdrawn for a move but no row reaches
    // them; these mirror the switch rows with the move's own powers (sessions and approve) and its requester
    { from: 'WaitingForTeam', to: 'Declined', event: 'decline', who: ['team:sessions+approve'], inferred: true },
    { from: 'WaitingForTeam', to: 'Withdrawn', event: 'withdraw', who: ['facilitator'], inferred: true },
  ],
});

export const substitute = defineTable({
  name: 'substitute',
  states: ['Open', 'PartlyCovered', 'Covered', 'Flagged', 'Cancelled', 'Expired'],
  guards,
  transitions: [
    { from: null, to: 'Open', event: 'ask', who: ['facilitator'], guard: 'subAsk' },
    { from: 'Open', to: ['PartlyCovered', 'Covered'], event: 'assign', who: ['facilitator', 'team:sessions'], guard: 'subFits' },
    // settled by the spec: a request may cover several instances (R16), so PartlyCovered fills up one by one, and the
    // Flagged Needs you item offers "assign" (2.9)
    {
      from: ['PartlyCovered', 'Flagged'],
      to: ['PartlyCovered', 'Covered'],
      event: 'assign',
      who: ['facilitator', 'team:sessions'],
      guard: 'subFits',
      inferred: true,
    },
    // G-M7 (LOGIC 5.7, 5.8): a substitute not free after a session move loses the assignment and the request reopens;
    // a new flag timer follows (INTEGRATION-T26.md). Not a row of 2.9, so inferred
    { from: ['Covered', 'PartlyCovered'], to: 'Open', event: 'lostCover', who: ['system'], guard: 'lostCoverNone', inferred: true },
    {
      from: ['Covered', 'PartlyCovered'],
      to: 'PartlyCovered',
      event: 'lostCover',
      who: ['system'],
      guard: 'lostCoverSome',
      inferred: true,
    },
    { from: ['Open', 'PartlyCovered'], to: 'Flagged', event: 'flagAt', who: ['system'], guard: 'subFlag' },
    { from: ['Open', 'PartlyCovered'], to: 'Cancelled', event: 'cancel', who: ['facilitator'], guard: 'noneStarted' },
    { from: ['Open', 'PartlyCovered', 'Flagged'], to: 'Expired', event: 'allStarted', who: ['system'], guard: 'allStarted' },
  ],
});

export const attendanceClaim = defineTable({
  name: 'attendanceClaim',
  states: ['Submitted', 'Confirmed', 'Declined', 'Escalated'],
  guards,
  transitions: [
    { from: null, to: 'Submitted', event: 'claim', who: ['self'], guard: 'claim' },
    { from: 'Submitted', to: ['Confirmed', 'Declined'], event: 'answer', who: ['facilitator'] },
    { from: 'Submitted', to: 'Escalated', event: 'noAnswer', who: ['system'], guard: 'noAnswer48' },
  ],
});

export const requestTables = Object.freeze({ oneWeekSwitch, permanentSwitch, trackChange, nextCohort, move, substitute, attendanceClaim });
