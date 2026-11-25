// Course reflection lifecycle (LOGIC 2.10, R8, R9). ctx.closesAt is the close that applies in the current state:
// closesAt while Open, reopenedUntil while ReopenedPersonal, the team's new close while TeamReopened.
import { atOrAfter, before, defineTable, hasReason } from './machine.js';

// Eligible is checked on every open and every send
const eligible = (c) => c.personEligible === true;

export const guards = {
  eligible,
  send: (c) => eligible(c) && before(c.now, c.closesAt),
  timeUp: (c) => atOrAfter(c.now, c.closesAt),
  // E56: day 15, not sent, still eligible
  reopenDay: (c) => eligible(c) && atOrAfter(c.now, c.reopenAt),
  teamReopen: (c) => eligible(c) && hasReason(c),
};

export const reflection = defineTable({
  name: 'reflection',
  states: ['Open', 'Sent', 'Closed', 'ReopenedPersonal', 'Lapsed', 'TeamReopened'],
  guards,
  transitions: [
    { from: null, to: 'Open', event: 'eligibilityPassed', who: ['system'], guard: 'eligible' },
    { from: 'Open', to: 'Sent', event: 'send', who: ['self'], guard: 'send' },
    { from: 'Open', to: 'Closed', event: 'closesAt', who: ['system'], guard: 'timeUp' },
    { from: 'Closed', to: 'ReopenedPersonal', event: 'reopenDay', who: ['system'], guard: 'reopenDay' },
    { from: 'ReopenedPersonal', to: 'Sent', event: 'send', who: ['self'], guard: 'send' },
    { from: 'ReopenedPersonal', to: 'Lapsed', event: 'reopenedUntil', who: ['system'], guard: 'timeUp' },
    { from: 'Lapsed', to: 'TeamReopened', event: 'teamReopen', who: ['team:certificates'], guard: 'teamReopen' },
    { from: 'TeamReopened', to: 'Sent', event: 'send', who: ['self'], guard: 'send' },
    { from: 'TeamReopened', to: 'Lapsed', event: 'teamCloseAt', who: ['system'], guard: 'timeUp' },
  ],
});
