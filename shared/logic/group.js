// Group lifecycle (LOGIC 2.6). After publish, changes are switches, moves and placements, never back to Suggested.
import { atOrAfter, before, defineTable } from './machine.js';

const n = (x) => typeof x === 'number' && Number.isFinite(x);

export const guards = {
  // E20: after the confirm deadline; 1 to 2 facilitators; sizes in range or each exception confirmed; everyone free
  // for the full block or confirmed; preview and the typed track name
  canPublish: (c) =>
    before(c.confirmDeadlineAt, c.now) &&
    n(c.facilitatorCount) &&
    c.facilitatorCount >= 1 &&
    c.facilitatorCount <= 2 &&
    (c.sizesInRange === true || c.sizeExceptionsConfirmed === true) &&
    (c.everyoneFree === true || c.clashesConfirmed === true) &&
    c.previewShown === true &&
    typeof c.trackName === 'string' &&
    c.typedTrackName === c.trackName,
  lastSessionDone: (c) => c.lastSessionSettled === true && c.marksFinal === true,
  // a group below groupMin into another of the same track with seats for all, up to groupMax
  canMerge: (c) =>
    c.targetSameTrack === true &&
    n(c.members) &&
    n(c.groupMin) &&
    c.members < c.groupMin &&
    n(c.targetMembers) &&
    n(c.groupMax) &&
    c.targetMembers + c.members <= c.groupMax,
  accessEnded: (c) => atOrAfter(c.now, c.accessEndsAt),
};

export const group = defineTable({
  name: 'group',
  states: ['Suggested', 'Published', 'Running', 'Finished', 'Merged', 'AccessEnded'],
  guards,
  transitions: [
    { from: null, to: 'Suggested', event: 'suggest', who: ['system'] },
    { from: 'Suggested', to: 'Suggested', event: 'edit', who: ['team:groups'] },
    { from: 'Suggested', to: 'Published', event: 'publish', who: ['team:groups+approve'], guard: 'canPublish' },
    { from: 'Published', to: 'Running', event: 'firstInstance', who: ['system'] },
    { from: 'Running', to: 'Finished', event: 'lastSession', who: ['system'], guard: 'lastSessionDone' },
    { from: ['Published', 'Running'], to: 'Merged', event: 'merge', who: ['team:groups+approve'], guard: 'canMerge' },
    { from: ['Finished', 'Merged'], to: 'AccessEnded', event: 'accessEndsAt', who: ['system'], guard: 'accessEnded' },
  ],
});
