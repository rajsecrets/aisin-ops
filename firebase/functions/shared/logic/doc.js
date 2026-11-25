// Doc lifecycle, one group and one session (LOGIC 2.12).
import { atOrAfter, defineTable } from './machine.js';

export const guards = {
  // a template push replaces a doc only while nobody wrote in it
  nobodyWrote: (c) => c.hasWrites === false,
  // Held instance startAt + docs.participantEditDays
  readOnlyDue: (c) => c.instanceHeld === true && atOrAfter(c.now, c.readOnlyAt),
  accessEnded: (c) => atOrAfter(c.now, c.accessEndsAt),
};

export const doc = defineTable({
  name: 'doc',
  states: ['Copied', 'Started', 'Live', 'AfterSession', 'ReadOnlyForParticipants', 'AccessEnded', 'Deleted'],
  guards,
  transitions: [
    { from: null, to: 'Copied', event: 'publish', who: ['system'] },
    { from: 'Copied', to: 'Copied', event: 'templatePush', who: ['system', 'team:docs'], guard: 'nobodyWrote' },
    { from: 'Copied', to: 'Started', event: 'firstChange', who: ['system'] },
    { from: ['Copied', 'Started'], to: 'Live', event: 'instanceLive', who: ['system'] },
    { from: 'Live', to: 'AfterSession', event: 'instanceEnded', who: ['system'] },
    { from: 'AfterSession', to: 'ReadOnlyForParticipants', event: 'readOnlyAt', who: ['system'], guard: 'readOnlyDue' },
    // "any" in LOGIC: every live state; a Deleted doc never comes back
    { from: 'any', except: ['Deleted'], to: 'AccessEnded', event: 'accessEndsAt', who: ['system'], guard: 'accessEnded' },
    // app 0.1: no deletion on a timer (owner's rule: nothing is deleted or expired automatically; an admin keeps or
    // deletes by hand). Was: AccessEnded > Deleted by the system when retention ran out.
    { from: 'AccessEnded', to: 'Deleted', event: 'adminDelete', who: ['admin'] },
  ],
});
