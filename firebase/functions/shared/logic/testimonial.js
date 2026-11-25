// Testimonial lifecycle (LOGIC 2.11, R17: publishing is Ask me first by default, a setting can make it automatic).
import { defineTable, hasReason } from './machine.js';

export const guards = {
  // the consent tick, and a photo only with its own tick
  consent: (c) => c.consent === true && (c.hasPhoto !== true || c.photoConsent === true),
  autoPublish: (c) => c.mode === 'automatic',
  reason: hasReason,
};

export const testimonial = defineTable({
  name: 'testimonial',
  states: ['Received', 'EditProposed', 'Published', 'Rejected', 'Withdrawn', 'Unpublished'],
  guards,
  transitions: [
    { from: null, to: 'Received', event: 'reflectionSent', who: ['system'], guard: 'consent' },
    { from: 'Received', to: 'Published', event: 'publish', who: ['team:testimonials+approve'] },
    { from: 'Received', to: 'Published', event: 'publish', who: ['system'], guard: 'autoPublish' },
    { from: 'Received', to: 'EditProposed', event: 'shorten', who: ['team:testimonials'] },
    { from: 'EditProposed', to: 'Received', event: 'answer', who: ['self'] },
    { from: 'Received', to: 'Rejected', event: 'reject', who: ['team:testimonials'] },
    { from: 'Rejected', to: 'Received', event: 'reconsider', who: ['team:testimonials'], guard: 'reason' },
    { from: 'Published', to: 'Withdrawn', event: 'withdraw', who: ['self'] },
    { from: 'Published', to: 'Unpublished', event: 'takeDown', who: ['team:testimonials'] },
  ],
});
