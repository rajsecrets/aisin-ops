// Waitlist entry lifecycle (LOGIC 2.3, B9). An Offered entry keeps its offer after waitlist.lastOfferAt and is never
// Closed while its offer is Sent (there is no Offered to Closed row).
import { atOrAfter, before, defineTable, hasReason } from './machine.js';

export const guards = {
  // the lowest rank in Waiting, a seat free, before lastOfferAt, auto.waitlistOffer not Off
  canOffer: (c) =>
    c.isLowestRank === true && c.seatFree === true && before(c.now, c.lastOfferAt) && (c.mode === 'automatic' || c.mode === 'ask'),
  lastOfferPassed: (c) => atOrAfter(c.now, c.lastOfferAt),
  putBack: (c) => before(c.now, c.lastOfferAt) && hasReason(c),
  // I36: decided in the receiving cohort
  receivingCohort: (c) => c.actorInReceivingCohort === true,
};

export const waitlist = defineTable({
  name: 'waitlist',
  states: ['Waiting', 'Offered', 'Joined', 'Passed', 'Closed', 'Removed', 'RolledOver'],
  guards,
  transitions: [
    { from: null, to: 'Waiting', event: 'decisionSent', who: ['system'] },
    { from: 'Waiting', to: 'Waiting', event: 'reorder', who: ['team:people'] },
    // Automatic: the server; Ask me first: the Approval is decided by someone with decide and approve (3.1 row 9)
    { from: 'Waiting', to: 'Offered', event: 'seatFree', who: ['system', 'team:decide+approve'], guard: 'canOffer' },
    { from: 'Offered', to: 'Joined', event: 'offerConfirmed', who: ['system'] },
    { from: 'Offered', to: 'Passed', event: 'offerEnded', who: ['system'] },
    { from: 'Waiting', to: 'Closed', event: 'lastOfferAt', who: ['system'], guard: 'lastOfferPassed' },
    { from: 'Waiting', to: 'Removed', event: 'remove', who: ['team:people'] },
    { from: 'Passed', to: 'Waiting', event: 'putBack', who: ['team:people'], guard: 'putBack' },
    { from: ['Closed', 'Passed'], to: 'RolledOver', event: 'rollover', who: ['team:people+approve'], guard: 'receivingCohort' },
  ],
});
