// Certificate lifecycle (LOGIC 2.13, clash X3: issued only by the system).
import { defineTable, hasReason } from './machine.js';

export const KINDS = Object.freeze(['participant', 'facilitator']);

export const guards = {
  // I25: none of that kind for the person and cohort
  noneOfKind: (c) => KINDS.includes(c.kind) && c.existingOfKind === 0,
  holderAsked: (c) => c.holderAsked === true,
  reason: hasReason,
};

export const certificate = defineTable({
  name: 'certificate',
  states: ['Issued', 'Reissued', 'Revoked', 'RemovedByHolder'],
  guards,
  transitions: [
    { from: null, to: 'Issued', event: 'issue', who: ['system'], guard: 'noneOfKind' },
    { from: 'Issued', to: 'Reissued', event: 'correctName', who: ['team:certificates'], guard: 'holderAsked' },
    { from: ['Issued', 'Reissued'], to: 'Revoked', event: 'revoke', who: ['team:certificates+approve'], guard: 'reason' },
    { from: 'Revoked', to: 'Issued', event: 'reinstate', who: ['team:certificates+approve'], guard: 'reason' },
    { from: 'any', to: 'RemovedByHolder', event: 'deletionRequest', who: ['admin'], guard: 'holderAsked' },
  ],
});
