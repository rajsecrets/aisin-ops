// Feedback window lifecycle (LOGIC 2.8). One window per instance: opens at startAt, closes startAt + W hours.
import { atOrAfter, before, defineTable, hasReason } from './machine.js';

const DAY = 24 * 60 * 60 * 1000;
// A stretch or a reopen stays within 7 days of the original close (proposed)
export const STRETCH_DAYS = 7;
const HELD = ['Held', 'PresumedHeld'];

export const guards = {
  opens: (c) => atOrAfter(c.now, c.opensAt) && typeof c.instanceState === 'string' && c.instanceState !== 'Cancelled',
  // later than the current close, at most 7 days after the original close
  stretch: (c) => hasReason(c) && before(c.closesAt, c.newClosesAt) && atOrAfter(c.originalClosesAt + STRETCH_DAYS * DAY, c.newClosesAt),
  closes: (c) => atOrAfter(c.now, typeof c.extendedUntil === 'number' ? c.extendedUntil : c.closesAt),
  // once only, with a reason, within 7 days of the original close, before the group's eligibility check
  reopen: (c) =>
    hasReason(c) &&
    c.reopenedBefore === false &&
    c.eligibilityChecked === false &&
    typeof c.originalClosesAt === 'number' &&
    atOrAfter(c.originalClosesAt + STRETCH_DAYS * DAY, c.now),
  // G-A4: the form share check passes or the team confirms
  final: (c) => HELD.includes(c.instanceState) && (c.formShareOk === true || c.teamConfirmed === true),
  instanceNotHeld: (c) => c.instanceState === 'NotHeld',
  instanceHeldAgain: (c) => c.instanceState === 'Held' && hasReason(c),
  instanceCancelled: (c) => c.instanceState === 'Cancelled',
};

export const feedbackWindow = defineTable({
  name: 'feedbackWindow',
  states: ['Pending', 'Open', 'Closed', 'Final', 'Void', 'Cancelled'],
  guards,
  transitions: [
    { from: null, to: 'Pending', event: 'instanceCreated', who: ['system'] },
    { from: 'Pending', to: 'Pending', event: 'instanceMoved', who: ['system'] },
    { from: 'Pending', to: 'Open', event: 'opensAt', who: ['system'], guard: 'opens' },
    { from: 'Open', to: 'Open', event: 'stretch', who: ['team:attendance'], guard: 'stretch' },
    { from: 'Open', to: 'Closed', event: 'closesAt', who: ['system'], guard: 'closes' },
    { from: 'Closed', to: 'Open', event: 'reopen', who: ['team:attendance'], guard: 'reopen' },
    { from: 'Closed', to: 'Final', event: 'held', who: ['system', 'team:attendance'], guard: 'final' },
    { from: ['Open', 'Closed'], to: 'Void', event: 'notHeld', who: ['system'], guard: 'instanceNotHeld' },
    // Not in the LOGIC 2.8 table, but LOGIC 2.7 lets a Held or PresumedHeld check-in change to Not held after the
    // window went Final, and section 6 case 7 undoes every mark it decided (INTEGRATION-T24.md section 5)
    { from: 'Final', to: 'Void', event: 'notHeld', who: ['system'], guard: 'instanceNotHeld', inferred: true },
    { from: 'Void', to: 'Final', event: 'heldAgain', who: ['system'], guard: 'instanceHeldAgain' },
    { from: 'Pending', to: 'Cancelled', event: 'instanceCancelled', who: ['system'], guard: 'instanceCancelled' },
  ],
});
