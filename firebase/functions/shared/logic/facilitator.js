// Facilitator record lifecycle (LOGIC 2.5, R13: a Past facilitator is never a substitute).
import { atOrAfter, before, defineTable } from './machine.js';

const ACTIVE_RANGE = ['Invited', 'Accepted', 'DetailsComplete', 'Confirmed', 'Assigned', 'Pool', 'Active'];
const low = (s) => (typeof s === 'string' ? s.trim().toLowerCase() : '');

export const guards = {
  // G-F1 domain typo check done, and not a participant in this cohort (I7)
  canInvite: (c) => c.domainChecked === true && c.isParticipantInCohort === false,
  // I35: the signed-in email equals the invited email
  sameEmail: (c) => low(c.signedInEmail) !== '' && low(c.signedInEmail) === low(c.invitedEmail),
  beforeDeadline: (c) => before(c.now, c.facilitatorConfirmDeadlineAt),
  // same track; groups <= maxGroups; no overlap with their other groups (I8)
  canAssign: (c) =>
    c.sameTrack === true &&
    typeof c.groupCount === 'number' &&
    typeof c.maxGroups === 'number' &&
    c.groupCount <= c.maxGroups &&
    c.overlap === false,
  sameTrack: (c) => c.sameTrack === true,
  // each future instance they lead has another facilitator, or the team accepts a flag on each
  futureCovered: (c) => c.uncoveredFutureInstances === 0 || c.teamAcceptsFlags === true,
  accessEnded: (c) => atOrAfter(c.now, c.accessEndsAt),
};

export const facilitator = defineTable({
  name: 'facilitator',
  states: [
    'Invited',
    'Accepted',
    'DetailsComplete',
    'Confirmed',
    'Assigned',
    'Pool',
    'Active',
    'Finished',
    'SurveySent',
    'Certified',
    'Ended',
    'Withdrew',
    'Past',
  ],
  guards,
  transitions: [
    { from: null, to: 'Invited', event: 'invite', who: ['system', 'team:people'], guard: 'canInvite' },
    { from: 'Invited', to: 'Accepted', event: 'accept', who: ['self'], guard: 'sameEmail' },
    { from: 'Accepted', to: 'DetailsComplete', event: 'details', who: ['self'] },
    { from: 'DetailsComplete', to: 'Confirmed', event: 'freeHours', who: ['self'], guard: 'beforeDeadline' },
    { from: 'Confirmed', to: 'Assigned', event: 'publish', who: ['system'], guard: 'canAssign' },
    { from: 'Confirmed', to: 'Pool', event: 'publish', who: ['system', 'team:people'], guard: 'sameTrack' },
    { from: 'Pool', to: 'Assigned', event: 'giveGroup', who: ['team:groups', 'team:sessions'], guard: 'canAssign' },
    { from: ['Assigned', 'Pool'], to: 'Active', event: 'firstInstance', who: ['system'] },
    { from: 'Active', to: 'Finished', event: 'lastWindowClosed', who: ['system'] },
    { from: 'Finished', to: 'SurveySent', event: 'sendSurvey', who: ['self'] },
    { from: 'SurveySent', to: 'Certified', event: 'certificateIssued', who: ['system'] },
    { from: ACTIVE_RANGE, to: 'Ended', event: 'endPlace', who: ['team:people'], guard: 'futureCovered' },
    { from: ACTIVE_RANGE, to: 'Withdrew', event: 'leave', who: ['self'] },
    { from: 'any', to: 'Past', event: 'accessEndsAt', who: ['system'], guard: 'accessEnded' },
  ],
});
