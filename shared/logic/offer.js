// Offer lifecycle (LOGIC 2.2). Kinds: decision, waitlist, rollover. The link only identifies the offer; acting on it
// needs the offer's person signed in (I34), which is the 'self' actor here.
import { atOrAfter, before, defineTable, hasReason } from './machine.js';

export const KINDS = Object.freeze(['decision', 'waitlist', 'rollover']);

export const guards = {
  // waitlist kind: now < waitlist.lastOfferAt and a seat free in the track (I19)
  canSend: (c) => KINDS.includes(c.kind) && (c.kind !== 'waitlist' || (before(c.now, c.lastOfferAt) && c.seatFree === true)),
  canConfirm: (c) => before(c.now, c.expiresAt) && c.isFacilitatorInCohort === false,
  beforeExpiry: (c) => before(c.now, c.expiresAt),
  expired: (c) => atOrAfter(c.now, c.expiresAt),
  reason: hasReason,
};

export const offer = defineTable({
  name: 'offer',
  states: ['Sent', 'Confirmed', 'Declined', 'Expired', 'Withdrawn'],
  guards,
  transitions: [
    { from: null, to: 'Sent', event: 'send', who: ['system'], guard: 'canSend' },
    { from: 'Sent', to: 'Confirmed', event: 'confirm', who: ['self'], guard: 'canConfirm' },
    { from: 'Sent', to: 'Declined', event: 'decline', who: ['self'], guard: 'beforeExpiry' },
    { from: 'Sent', to: 'Expired', event: 'expiresAt', who: ['system'], guard: 'expired' },
    { from: 'Sent', to: 'Withdrawn', event: 'withdraw', who: ['team:people'], guard: 'reason' },
  ],
});
