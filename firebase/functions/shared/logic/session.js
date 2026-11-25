// Session (number k of a group) and instance (one scheduled occurrence) lifecycles (LOGIC 2.7, guards G-M in 5.7).
import { atOrAfter, before, defineTable, hasReason } from './machine.js';

const MIN = 60 * 1000;
// A check-in opens at endAt minus 15 minutes (LOGIC 2.7 impossible list, proposed)
export const CHECKIN_EARLY_MINUTES = 15;

// G-M1 to G-M5 are worked out by the caller (they need other instances); the context carries each answer.
// G-M6 makes a move request instead (request.js); G-M7 and G-M8 are side effects, not refusals.
const gm = (c) => !!c.gm && ['M1', 'M2', 'M3', 'M4', 'M5'].every((k) => c.gm[k] === true);

export const sessionGuards = {
  reason: hasReason,
  // E35: dropped only after a Not held with no new date
  notHeldNoDate: (c) => c.lastInstanceNotHeld === true && c.hasNewDate === false,
};

export const session = defineTable({
  name: 'session',
  states: ['Open', 'Held', 'Dropped'],
  guards: sessionGuards,
  transitions: [
    // LOGIC 2.7 has no creation row for a session; sessions 1 to sessionCount are made Open when groups publish.
    // Settled by the spec: E21 writes sessionCount instances at publish, and each instance belongs to session k
    { from: null, to: 'Open', event: 'publish', who: ['system'], inferred: true },
    { from: 'Open', to: 'Held', event: 'instanceHeld', who: ['system'] },
    { from: 'Held', to: 'Open', event: 'checkinNotHeld', who: ['team:sessions'], guard: 'reason' },
    { from: 'Open', to: 'Dropped', event: 'drop', who: ['team:sessions'], guard: 'notHeldNoDate' },
    { from: 'Dropped', to: 'Open', event: 'newDate', who: ['team:sessions'] },
  ],
});

export const instanceGuards = {
  schedule: gm,
  // a move only before the current start, with the G-M rules
  move: (c) => before(c.now, c.startAt) && gm(c),
  started: (c) => atOrAfter(c.now, c.startAt),
  ended: (c) => atOrAfter(c.now, c.endAt),
  checkinOpen: (c) => typeof c.endAt === 'number' && atOrAfter(c.now, c.endAt - CHECKIN_EARLY_MINUTES * MIN),
  // E29: the window closed with no check-in
  noCheckin: (c) => atOrAfter(c.now, c.closesAt) && c.checkedIn === false,
  beforeCheckinDeadline: (c) => before(c.now, c.checkinDeadlineAt),
  checkinDeadlinePassed: (c) => atOrAfter(c.now, c.checkinDeadlineAt),
  teamReason: hasReason,
  // LOGIC 2.7 co-facilitators paragraph and section 6 case 1: two facilitators gave different results before the
  // check-in deadline; the server sees it and the instance waits for the team (checkinConflict Approval)
  conflict: (c) => c.checkinConflict === true && before(c.now, c.checkinDeadlineAt),
  // the team may change a Held or PresumedHeld check-in any time before the group's eligibility check
  teamBeforeEligibility: (c) => hasReason(c) && c.eligibilityChecked === false,
};

const FAC = ['facilitator'];
const TEAM = ['team:sessions'];

export const instance = defineTable({
  name: 'instance',
  states: ['Scheduled', 'Live', 'Ended', 'Held', 'PresumedHeld', 'NotHeld', 'Unconfirmed', 'Cancelled'],
  guards: instanceGuards,
  transitions: [
    { from: null, to: 'Scheduled', event: 'create', who: ['system', 'facilitator', 'team:sessions'], guard: 'schedule' },
    { from: 'Scheduled', to: 'Scheduled', event: 'move', who: ['system', 'facilitator', 'team:sessions'], guard: 'move' },
    { from: 'Scheduled', to: 'Cancelled', event: 'skip', who: ['system', 'team:sessions'] },
    { from: 'Scheduled', to: 'Live', event: 'startAt', who: ['system'], guard: 'started' },
    { from: 'Live', to: 'Ended', event: 'endAt', who: ['system'], guard: 'ended' },
    { from: 'Ended', to: ['Held', 'NotHeld'], event: 'checkin', who: [...FAC, ...TEAM], guard: 'checkinOpen' },
    { from: 'Ended', to: 'Unconfirmed', event: 'windowClosed', who: ['system'], guard: 'noCheckin' },
    { from: 'Unconfirmed', to: ['Held', 'NotHeld'], event: 'checkin', who: FAC, guard: 'beforeCheckinDeadline' },
    { from: 'Unconfirmed', to: ['Held', 'NotHeld'], event: 'checkin', who: TEAM, guard: 'teamReason' },
    { from: ['Ended', 'Held', 'NotHeld'], to: 'Unconfirmed', event: 'checkinConflict', who: ['system'], guard: 'conflict' },
    { from: 'Unconfirmed', to: 'PresumedHeld', event: 'checkinDeadlineAt', who: ['system'], guard: 'checkinDeadlinePassed' },
    { from: ['Held', 'PresumedHeld'], to: 'NotHeld', event: 'change', who: FAC, guard: 'beforeCheckinDeadline' },
    { from: ['Held', 'PresumedHeld'], to: 'NotHeld', event: 'change', who: TEAM, guard: 'teamBeforeEligibility' },
    { from: 'NotHeld', to: 'Held', event: 'change', who: FAC, guard: 'beforeCheckinDeadline' },
    { from: 'NotHeld', to: 'Held', event: 'change', who: TEAM, guard: 'teamBeforeEligibility' },
  ],
});
