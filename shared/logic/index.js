// shared/logic: the lifecycle tables of LOGIC.md section 2, one file per object, and the machine that reads them.
// The same tables drive the buttons, the server checks and the tests.

export { application } from './application.js';
export { certificate } from './certificate.js';
export { canDeleteCohort, cohort } from './cohort.js';
export { doc } from './doc.js';
export { facilitator } from './facilitator.js';
export { feedbackWindow } from './feedback-window.js';
export { group } from './group.js';
export { actorMatches, canMove, check, defineTable, nextStates } from './machine.js';
export { offer } from './offer.js';
export { participant } from './participant.js';
export { reflection } from './reflection.js';
export { attendanceClaim, move, nextCohort, oneWeekSwitch, permanentSwitch, requestTables, substitute, trackChange } from './request.js';
export { instance, session } from './session.js';
export { testimonial } from './testimonial.js';
export { waitlist } from './waitlist.js';
