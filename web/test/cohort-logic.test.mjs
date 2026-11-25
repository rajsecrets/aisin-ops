// The lifecycle tables of LOGIC.md section 2 (shared/logic). The allowed pairs below are copied by hand from LOGIC 2,
// separately from the tables, so a table that drifts from the spec fails here. For every table: the set of pairs
// equals the spec exactly, every other pair (states x states, plus creation) is refused, every row passes with its
// guard satisfied and its actor, and fails with the guard broken or the wrong actor. Each "Impossible" line of LOGIC 2
// is checked by name too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../../shared/logic/index.js';
import { guards as groupGuards } from '../../shared/logic/group.js';
import { actorMatches, canMove, check, defineTable, nextStates } from '../../shared/logic/machine.js';

const H = 60 * 60 * 1000;
const D = 24 * H;
const T0 = Date.UTC(2026, 11, 1, 13, 30);
const GM = { M1: true, M2: true, M3: true, M4: true, M5: true };
const GV = { V1: true, V2: true, V3: true, V4: true, V5: true, V6: true, V7: true };

// "A>B", with "-" for (none). Every pair LOGIC 2 allows, and nothing else.
const p = (s) => s.split(/\s+/).filter(Boolean);
const fan = (froms, to) => froms.map((f) => `${f}>${to}`);
const FAC_RANGE = ['Invited', 'Accepted', 'DetailsComplete', 'Confirmed', 'Assigned', 'Pool', 'Active'];
const SWITCHY = p('Submitted>WaitingForTeam WaitingForTeam>Approved WaitingForTeam>Declined Submitted>Withdrawn WaitingForTeam>Withdrawn Approved>Effective -Submitted');

const SPEC = {
  application: p(`-Draft Draft>Submitted Draft>NotSent Submitted>Withdrawn Submitted>Duplicate InReview>Duplicate
    Submitted>InReview InReview>Scored Scored>SecondRead SecondRead>Scored Scored>Accepted Scored>Waitlisted
    Scored>Rejected Scored>Interview Interview>Accepted Interview>Waitlisted Interview>Rejected Accepted>DecisionSent
    Waitlisted>DecisionSent Rejected>DecisionSent Interview>DecisionSent`),
  offer: p('-Sent Sent>Confirmed Sent>Declined Sent>Expired Sent>Withdrawn'),
  waitlist: p(`-Waiting Waiting>Waiting Waiting>Offered Offered>Joined Offered>Passed Waiting>Closed Waiting>Removed
    Passed>Waiting Closed>RolledOver Passed>RolledOver`),
  participant: [
    ...p(`-Confirmed Confirmed>Placed Confirmed>NotPlaced NotPlaced>Placed NotPlaced>MovedToNext Placed>OnTrack
      OnTrack>AtRisk AtRisk>OnTrack OnTrack>OutOfReach AtRisk>OutOfReach OutOfReach>RemovalPending RemovalPending>Removed
      RemovalPending>OutOfReach OutOfReach>OnTrack OutOfReach>AtRisk RemovalPending>OnTrack RemovalPending>AtRisk
      OnTrack>Eligible AtRisk>Eligible OnTrack>NotCompleted AtRisk>NotCompleted OutOfReach>NotCompleted
      NotCompleted>Eligible Eligible>Certified Eligible>ReflectionLapsed ReflectionLapsed>Eligible Removed>Placed`),
    ...fan(['Placed', 'OnTrack', 'AtRisk', 'OutOfReach'], 'MovedToNext'),
    ...fan(['Confirmed', 'NotPlaced', 'Placed', 'OnTrack', 'AtRisk'], 'Withdrew'),
  ],
  facilitator: [
    ...p(`-Invited Invited>Accepted Accepted>DetailsComplete DetailsComplete>Confirmed Confirmed>Assigned Confirmed>Pool
      Pool>Assigned Assigned>Active Pool>Active Active>Finished Finished>SurveySent SurveySent>Certified`),
    ...fan(FAC_RANGE, 'Ended'),
    ...fan(FAC_RANGE, 'Withdrew'),
    ...fan([...FAC_RANGE, 'Finished', 'SurveySent', 'Certified', 'Ended', 'Withdrew'], 'Past'),
  ],
  group: p(`-Suggested Suggested>Suggested Suggested>Published Published>Running Running>Finished Published>Merged
    Running>Merged Finished>AccessEnded Merged>AccessEnded`),
  session: p('-Open Open>Held Held>Open Open>Dropped Dropped>Open'),
  instance: p(`-Scheduled Scheduled>Scheduled Scheduled>Cancelled Scheduled>Live Live>Ended Ended>Held Ended>NotHeld
    Ended>Unconfirmed Unconfirmed>Held Unconfirmed>NotHeld Unconfirmed>PresumedHeld Held>NotHeld PresumedHeld>NotHeld
    NotHeld>Held Held>Unconfirmed NotHeld>Unconfirmed`),
  feedbackWindow: p(`-Pending Pending>Pending Pending>Open Open>Open Open>Closed Closed>Open Closed>Final Open>Void
    Closed>Void Final>Void Void>Final Pending>Cancelled`),
  oneWeekSwitch: p('-Booked Booked>Cancelled Booked>Done Booked>Lapsed'),
  permanentSwitch: [...SWITCHY, 'Submitted>Approved'],
  trackChange: SWITCHY,
  nextCohort: SWITCHY,
  move: p('-WaitingForTeam WaitingForTeam>Approved WaitingForTeam>Declined WaitingForTeam>Withdrawn'),
  substitute: p(`-Open Open>PartlyCovered Open>Covered PartlyCovered>PartlyCovered PartlyCovered>Covered
    Flagged>PartlyCovered Flagged>Covered Covered>Open Covered>PartlyCovered PartlyCovered>Open Open>Flagged PartlyCovered>Flagged Open>Cancelled PartlyCovered>Cancelled
    Open>Expired PartlyCovered>Expired Flagged>Expired`),
  attendanceClaim: p('-Submitted Submitted>Confirmed Submitted>Declined Submitted>Escalated'),
  reflection: p(`-Open Open>Sent Open>Closed Closed>ReopenedPersonal ReopenedPersonal>Sent ReopenedPersonal>Lapsed
    Lapsed>TeamReopened TeamReopened>Sent TeamReopened>Lapsed`),
  testimonial: p(`-Received Received>Published Received>EditProposed EditProposed>Received Received>Rejected
    Rejected>Received Published>Withdrawn Published>Unpublished`),
  doc: [
    ...p('-Copied Copied>Copied Copied>Started Copied>Live Started>Live Live>AfterSession AfterSession>ReadOnlyForParticipants AccessEnded>Deleted'),
    ...fan(['Copied', 'Started', 'Live', 'AfterSession', 'ReadOnlyForParticipants'], 'AccessEnded'),
  ],
  certificate: [...p('-Issued Issued>Reissued Issued>Revoked Reissued>Revoked Revoked>Issued'), ...fan(['Issued', 'Reissued', 'Revoked'], 'RemovedByHolder')],
  cohort: [
    'Planning>Applications open',
    'Applications open>Reviewing',
    'Reviewing>Onboarding',
    'Onboarding>Running',
    'Running>Closing',
    'Closing>Closed',
    'Closed>Archived',
  ],
};

// Rows not written in LOGIC 2 but needed by its states (reported to the owner; see the header of request.js)
const INFERRED = {
  session: ['-Open'],
  feedbackWindow: ['Final>Void'],
  trackChange: ['Submitted>WaitingForTeam'],
  nextCohort: ['-Submitted', 'Submitted>WaitingForTeam'],
  move: ['WaitingForTeam>Declined', 'WaitingForTeam>Withdrawn'],
  substitute: ['PartlyCovered>PartlyCovered', 'PartlyCovered>Covered', 'Flagged>PartlyCovered', 'Flagged>Covered', 'Covered>Open', 'Covered>PartlyCovered', 'PartlyCovered>Open'],
};

// The "Impossible" lines of LOGIC 2, by name. [from, to]; '*' means every state.
const IMPOSSIBLE = {
  application: [
    ...['Draft', 'Submitted', 'InReview', 'Scored', 'SecondRead', 'Accepted', 'Waitlisted', 'Rejected', 'Interview'].map((s) => ['DecisionSent', s]),
    ['DecisionSent', 'DecisionSent'],
    ['Draft', 'InReview'],
    ['NotSent', 'Submitted'],
  ],
  offer: [['Expired', 'Confirmed'], ['Declined', 'Confirmed'], ['Withdrawn', 'Confirmed'], ['Confirmed', '*']],
  waitlist: [['Joined', '*'], ['Closed', 'Offered'], ['Offered', 'Closed']],
  participant: [['Removed', 'Certified'], ['*', 'Confirmed'], ['NotCompleted', 'Certified'], ...['Placed', 'OnTrack', 'AtRisk', 'OutOfReach', 'RemovalPending', 'Removed', 'MovedToNext', 'Withdrew'].map((s) => [s, 'NotPlaced'])],
  facilitator: [['Past', '*'], ['Invited', 'Assigned'], ['Invited', 'Active'], ['Invited', 'Pool']],
  group: [['Published', 'Suggested'], ['Running', 'Suggested']],
  instance: [['Live', 'Scheduled'], ['Ended', 'Scheduled'], ['Cancelled', '*'], ['Live', 'Held']],
  feedbackWindow: [['Cancelled', 'Open'], ['Final', 'Open']],
  permanentSwitch: [['Declined', 'Approved'], ['Effective', '*']],
  trackChange: [['Declined', 'Approved'], ['Effective', '*'], ['Submitted', 'Approved']],
  nextCohort: [['Declined', 'Approved'], ['Effective', '*']],
  reflection: [['Sent', '*']],
  testimonial: [['Withdrawn', 'Published']],
  doc: [['Started', 'Copied'], ['Deleted', '*']],
  cohort: [['*', 'Planning'], ['Archived', '*'], ['Running', 'Onboarding'], ['Closed', 'Running']],
};

// For every guard: a context that passes and one that fails, keyed table.guard.
const OK = 'reason given';
const GUARDS = {
  'application.canStartDraft': [{ cohortStatus: 'Applications open', trackOn: true, hasOtherApplication: false }, { cohortStatus: 'Applications open', trackOn: true, hasOtherApplication: true }],
  'application.canSubmit': [{ now: T0, closeAt: T0 + H, requiredAnswered: true, consents: true, dobInRange: true }, { now: T0, closeAt: T0, requiredAnswered: true, consents: true, dobInRange: true }],
  'application.closePassed': [{ now: T0, closeAt: T0 }, { now: T0, closeAt: T0 + 1 }],
  'application.decisionNotSent': [{ decisionSent: false }, { decisionSent: true }],
  'application.otherKept': [{ otherApplicationKept: true }, {}],
  'application.reviewerFree': [{ reviewerIsApplicant: false, reviewerIsReferrer: false }, { reviewerIsApplicant: false, reviewerIsReferrer: true }],
  'application.borderline': [{ score: 3, borderlineScore: 3, secondReadDone: false }, { score: 3, borderlineScore: 3, secondReadDone: true }],
  'application.differentReviewer': [{ reviewerId: 'b', firstReviewerId: 'a' }, { reviewerId: 'a', firstReviewerId: 'a' }],
  'application.withinSeats': [{ acceptedCount: 9, seats: 10 }, { acceptedCount: 10, seats: 10 }],
  'application.batchPreview': [{ previewShown: true, unscoredInTrack: 0, trackName: 'AI Governance', typedTrackName: 'AI Governance' }, { previewShown: true, unscoredInTrack: 1, trackName: 'AI Governance', typedTrackName: 'AI Governance' }],
  'offer.canSend': [{ kind: 'waitlist', now: T0, lastOfferAt: T0 + D, seatFree: true }, { kind: 'waitlist', now: T0, lastOfferAt: T0, seatFree: true }],
  'offer.canConfirm': [{ now: T0, expiresAt: T0 + H, isFacilitatorInCohort: false }, { now: T0, expiresAt: T0 + H, isFacilitatorInCohort: true }],
  'offer.beforeExpiry': [{ now: T0, expiresAt: T0 + 1 }, { now: T0, expiresAt: T0 }],
  'offer.expired': [{ now: T0, expiresAt: T0 }, { now: T0, expiresAt: T0 + 1 }],
  'offer.reason': [{ reason: OK }, { reason: '   ' }],
  'waitlist.canOffer': [{ isLowestRank: true, seatFree: true, now: T0, lastOfferAt: T0 + D, mode: 'automatic' }, { isLowestRank: true, seatFree: true, now: T0, lastOfferAt: T0 + D, mode: 'off' }],
  'waitlist.lastOfferPassed': [{ now: T0, lastOfferAt: T0 }, { now: T0, lastOfferAt: T0 + 1 }],
  'waitlist.putBack': [{ now: T0, lastOfferAt: T0 + 1, reason: OK }, { now: T0, lastOfferAt: T0 + 1 }],
  'waitlist.receivingCohort': [{ actorInReceivingCohort: true }, { actorInReceivingCohort: false }],
  'participant.publishSeat': [{ sameTrack: true, seatFree: true }, { sameTrack: true, seatFree: false }],
  'participant.seatFree': [{ seatFree: true }, { seatFree: false }],
  'participant.missesAtMax': [{ finalMisses: 1, maxMissed: 1 }, { finalMisses: 0, maxMissed: 1 }],
  'participant.missesBelowMax': [{ finalMisses: 0, maxMissed: 1 }, { finalMisses: 1, maxMissed: 1 }],
  'participant.outOfReach': [{ finalMisses: 2, maxMissed: 1, sessionsToCome: 1 }, { finalMisses: 2, maxMissed: 1, sessionsToCome: 0 }],
  'participant.eligible': [{ finalMisses: 1, maxMissed: 1 }, { finalMisses: 2, maxMissed: 1 }],
  'participant.notEligible': [{ finalMisses: 2, maxMissed: 1 }, { finalMisses: 1, maxMissed: 1 }],
  'participant.receivingAccepts': [{ receivingAccepted: true }, { receivingAccepted: false }],
  'participant.removalPreviewed': [{ previewShown: true }, {}],
  'participant.autoRemoval': [{ mode: 'automatic' }, { mode: 'ask' }],
  'participant.secondScreen': [{ confirmedTwice: true }, {}],
  'participant.reflectionDone': [{ reflectionSent: true }, { reflectionSent: false, reflectionRequired: true }],
  'participant.undoRemoval': [{ sessionsToCome: 2, cohortOpen: true }, { sessionsToCome: 0, cohortOpen: true }],
  'facilitator.canInvite': [{ domainChecked: true, isParticipantInCohort: false }, { domainChecked: true, isParticipantInCohort: true }],
  'facilitator.sameEmail': [{ signedInEmail: 'Nisha@Example.org ', invitedEmail: 'nisha@example.org' }, { signedInEmail: 'other@example.org', invitedEmail: 'nisha@example.org' }],
  'facilitator.beforeDeadline': [{ now: T0, facilitatorConfirmDeadlineAt: T0 + 1 }, { now: T0, facilitatorConfirmDeadlineAt: T0 }],
  'facilitator.canAssign': [{ sameTrack: true, groupCount: 2, maxGroups: 2, overlap: false }, { sameTrack: true, groupCount: 3, maxGroups: 2, overlap: false }],
  'facilitator.sameTrack': [{ sameTrack: true }, { sameTrack: false }],
  'facilitator.futureCovered': [{ uncoveredFutureInstances: 0 }, { uncoveredFutureInstances: 2, teamAcceptsFlags: false }],
  'facilitator.accessEnded': [{ now: T0, accessEndsAt: T0 }, { now: T0, accessEndsAt: T0 + 1 }],
  'group.canPublish': [
    { now: T0, confirmDeadlineAt: T0 - 1, facilitatorCount: 2, sizesInRange: true, everyoneFree: true, previewShown: true, trackName: 'X', typedTrackName: 'X' },
    { now: T0, confirmDeadlineAt: T0 - 1, facilitatorCount: 3, sizesInRange: true, everyoneFree: true, previewShown: true, trackName: 'X', typedTrackName: 'X' },
  ],
  'group.lastSessionDone': [{ lastSessionSettled: true, marksFinal: true }, { lastSessionSettled: true, marksFinal: false }],
  'group.canMerge': [{ targetSameTrack: true, members: 4, groupMin: 6, targetMembers: 4, groupMax: 8 }, { targetSameTrack: true, members: 4, groupMin: 6, targetMembers: 5, groupMax: 8 }],
  'group.accessEnded': [{ now: T0, accessEndsAt: T0 }, { now: T0 - 1, accessEndsAt: T0 }],
  'session.reason': [{ reason: OK }, {}],
  'session.notHeldNoDate': [{ lastInstanceNotHeld: true, hasNewDate: false }, { lastInstanceNotHeld: true, hasNewDate: true }],
  'instance.schedule': [{ gm: GM }, { gm: { ...GM, M3: false } }],
  'instance.move': [{ now: T0, startAt: T0 + D, gm: GM }, { now: T0 + D, startAt: T0 + D, gm: GM }],
  'instance.started': [{ now: T0, startAt: T0 }, { now: T0 - 1, startAt: T0 }],
  'instance.ended': [{ now: T0, endAt: T0 }, { now: T0 - 1, endAt: T0 }],
  'instance.checkinOpen': [{ now: T0 - 15 * 60000, endAt: T0 }, { now: T0 - 16 * 60000, endAt: T0 }],
  'instance.noCheckin': [{ now: T0, closesAt: T0, checkedIn: false }, { now: T0, closesAt: T0, checkedIn: true }],
  'instance.beforeCheckinDeadline': [{ now: T0, checkinDeadlineAt: T0 + 1 }, { now: T0, checkinDeadlineAt: T0 }],
  'instance.checkinDeadlinePassed': [{ now: T0, checkinDeadlineAt: T0 }, { now: T0, checkinDeadlineAt: T0 + 1 }],
  'instance.teamReason': [{ reason: OK }, { reason: '' }],
  'request.lostCoverNone': [{ lostCover: true, assignedAfter: 0 }, { lostCover: true, assignedAfter: 1 }],
  'request.lostCoverSome': [{ lostCover: true, assignedAfter: 2 }, { lostCover: true, assignedAfter: 0 }],
  'instance.conflict': [{ checkinConflict: true, now: T0, checkinDeadlineAt: T0 + 1 }, { checkinConflict: true, now: T0, checkinDeadlineAt: T0 }],
  'instance.teamBeforeEligibility': [{ reason: OK, eligibilityChecked: false }, { reason: OK, eligibilityChecked: true }],
  'feedbackWindow.opens': [{ now: T0, opensAt: T0, instanceState: 'Live' }, { now: T0, opensAt: T0, instanceState: 'Cancelled' }],
  'feedbackWindow.stretch': [{ reason: OK, closesAt: T0, originalClosesAt: T0, newClosesAt: T0 + 7 * D }, { reason: OK, closesAt: T0, originalClosesAt: T0, newClosesAt: T0 + 7 * D + 1 }],
  'feedbackWindow.closes': [{ now: T0, closesAt: T0 - 1, extendedUntil: T0 }, { now: T0, closesAt: T0 - 1, extendedUntil: T0 + 1 }],
  'feedbackWindow.reopen': [{ reason: OK, reopenedBefore: false, eligibilityChecked: false, originalClosesAt: T0, now: T0 + 7 * D }, { reason: OK, reopenedBefore: true, eligibilityChecked: false, originalClosesAt: T0, now: T0 + D }],
  'feedbackWindow.final': [{ instanceState: 'PresumedHeld', formShareOk: true }, { instanceState: 'Held', formShareOk: false, teamConfirmed: false }],
  'feedbackWindow.instanceNotHeld': [{ instanceState: 'NotHeld' }, { instanceState: 'Held' }],
  'feedbackWindow.instanceHeldAgain': [{ instanceState: 'Held', reason: OK }, { instanceState: 'Held' }],
  'feedbackWindow.instanceCancelled': [{ instanceState: 'Cancelled' }, { instanceState: 'Scheduled' }],
  'request.visit': [{ gv: GV }, { gv: { ...GV, V2: false } }],
  'request.beforeHostStart': [{ now: T0, hostStartAt: T0 + 1 }, { now: T0, hostStartAt: T0 }],
  'request.hostFinal': [{ hostWindowState: 'Final' }, { hostWindowState: 'Closed' }],
  'request.hostGone': [{ hostInstanceState: 'Cancelled' }, { hostInstanceState: 'Held' }],
  'request.switchAsk': [{ sameTrack: true, targetFinished: false, sessionsToCome: 2, previewShown: true }, { sameTrack: false, targetFinished: false, sessionsToCome: 2, previewShown: true }],
  'request.autoWithSpace': [{ seatFree: true, mode: 'automatic' }, { seatFree: true, mode: 'ask' }],
  'request.needsTeam': [{ seatFree: false, mode: 'automatic' }, { seatFree: true, mode: 'automatic' }],
  'request.teamSeat': [{ seatFree: false, members: 8, groupMax: 8, warningShown: true }, { seatFree: false, members: 9, groupMax: 8, warningShown: true }],
  'request.trackAllows': [{ targetAllowsTrackChange: true }, { targetAllowsTrackChange: false }],
  'request.receivingAccepts': [{ receivingAccepted: true }, {}],
  'request.moveRules': [{ gm: GM }, { gm: { ...GM, M1: false } }],
  'request.subAsk': [{ instancesStarted: 0, requesterLeads: true }, { instancesStarted: 1, requesterLeads: true }],
  'request.subFits': [
    { candidateCurrent: true, candidateSameTrack: true, candidatePast: false, candidateOverlap: false, candidateIsRequester: false, candidateConfirmed: true },
    { candidateCurrent: true, candidateSameTrack: true, candidatePast: true, candidateOverlap: false, candidateIsRequester: false, candidateConfirmed: true },
  ],
  'request.subFlag': [{ now: T0, flagAt: T0, uncovered: 1 }, { now: T0, flagAt: T0, uncovered: 0 }],
  'request.noneStarted': [{ instancesStarted: 0 }, { instancesStarted: 1 }],
  'request.allStarted': [{ instancesStarted: 2, instanceCount: 2 }, { instancesStarted: 1, instanceCount: 2 }],
  'request.claim': [{ now: T0, claimUntil: T0, instanceState: 'Held', claimsUsed: 1, claimsPerCohort: 2 }, { now: T0, claimUntil: T0, instanceState: 'Held', claimsUsed: 2, claimsPerCohort: 2 }],
  'request.noAnswer48': [{ now: T0 + 48 * H, submittedAt: T0 }, { now: T0 + 48 * H - 1, submittedAt: T0 }],
  'reflection.eligible': [{ personEligible: true }, { personEligible: false }],
  'reflection.send': [{ personEligible: true, now: T0, closesAt: T0 + 1 }, { personEligible: true, now: T0, closesAt: T0 }],
  'reflection.timeUp': [{ now: T0, closesAt: T0 }, { now: T0, closesAt: T0 + 1 }],
  'reflection.reopenDay': [{ personEligible: true, now: T0, reopenAt: T0 }, { personEligible: false, now: T0, reopenAt: T0 }],
  'reflection.teamReopen': [{ personEligible: true, reason: OK }, { personEligible: true }],
  'testimonial.consent': [{ consent: true, hasPhoto: true, photoConsent: true }, { consent: true, hasPhoto: true, photoConsent: false }],
  'testimonial.autoPublish': [{ mode: 'automatic' }, { mode: 'ask' }],
  'testimonial.reason': [{ reason: OK }, {}],
  'doc.nobodyWrote': [{ hasWrites: false }, { hasWrites: true }],
  'doc.readOnlyDue': [{ instanceHeld: true, now: T0, readOnlyAt: T0 }, { instanceHeld: false, now: T0, readOnlyAt: T0 }],
  'doc.accessEnded': [{ now: T0, accessEndsAt: T0 }, { now: T0, accessEndsAt: T0 + 1 }],
  'certificate.noneOfKind': [{ kind: 'participant', existingOfKind: 0 }, { kind: 'participant', existingOfKind: 1 }],
  'certificate.holderAsked': [{ holderAsked: true }, { holderAsked: false }],
  'certificate.reason': [{ reason: OK }, {}],
  'cohort.openAt': [{ now: T0, openAt: T0 }, { now: T0, openAt: T0 + 1 }],
  'cohort.closeAt': [{ now: T0, closeAt: T0 }, { now: T0, closeAt: T0 + 1 }],
  'cohort.firstBatchSent': [{ firstBatchSent: true }, {}],
  'cohort.firstInstanceStarted': [{ firstInstanceStarted: true }, {}],
  'cohort.allGroupsFinished': [{ allGroupsFinished: true }, { allGroupsFinished: false }],
  'cohort.closedAt': [{ now: T0, closedAt: T0 }, { now: T0, closedAt: T0 + 1 }],
  'cohort.accessEndsAt': [{ now: T0, accessEndsAt: T0 }, { now: T0, accessEndsAt: T0 + 1 }],
};

const REQUEST_TABLES = new Set(Object.keys(L.requestTables));
const guardKey = (table, g) => `${REQUEST_TABLES.has(table.name) ? 'request' : table.name}.${g}`;

const TABLES = {
  application: L.application,
  offer: L.offer,
  waitlist: L.waitlist,
  participant: L.participant,
  facilitator: L.facilitator,
  group: L.group,
  session: L.session,
  instance: L.instance,
  feedbackWindow: L.feedbackWindow,
  ...L.requestTables,
  reflection: L.reflection,
  testimonial: L.testimonial,
  doc: L.doc,
  certificate: L.certificate,
  cohort: L.cohort,
};

const pairKey = (t) => `${t.from === null ? '-' : `${t.from}>`}${t.to}`;
// an actor that matches one who token
const actorFor = (token) => {
  if (token === 'system') return { system: true };
  if (token === 'self') return { self: true };
  if (token === 'facilitator') return { facilitator: true };
  if (token === 'admin') return { admin: true };
  return { powers: token.slice('team:'.length).split('+') };
};
// someone who is everyone at once, for "no context can make this happen"
const GOD = { system: true, self: true, facilitator: true, admin: true, powers: ['review', 'decide', 'people', 'groups', 'sessions', 'attendance', 'approve', 'certificates', 'testimonials', 'docs'] };
const everything = () => Object.assign({}, ...Object.values(GUARDS).map(([ok]) => ok));

test('every lifecycle of LOGIC 2 has a table (14 objects; requests are 7 tables)', () => {
  assert.deepEqual(Object.keys(TABLES).sort(), Object.keys(SPEC).sort());
  for (const [name, table] of Object.entries(TABLES)) {
    assert.equal(table.name, name);
    assert.ok(Object.isFrozen(table) && Object.isFrozen(table.transitions) && Object.isFrozen(table.states), name);
    for (const t of table.transitions) assert.ok(Object.isFrozen(t) && Object.isFrozen(t.who), `${name} row frozen`);
  }
});

for (const [name, table] of Object.entries(TABLES)) {
  test(`${name}: the allowed pairs are exactly LOGIC 2`, () => {
    const have = new Set(table.transitions.map(pairKey));
    const want = new Set(SPEC[name]);
    assert.deepEqual([...have].filter((k) => !want.has(k)).sort(), [], 'in the table, not in LOGIC');
    assert.deepEqual([...want].filter((k) => !have.has(k)).sort(), [], 'in LOGIC, not in the table');
  });

  test(`${name}: every pair not listed is refused, whoever asks and whatever the context`, () => {
    const want = new Set(SPEC[name]);
    const ctx = { ...everything(), actor: GOD };
    let refused = 0;
    for (const from of [null, ...table.states]) {
      for (const to of table.states) {
        const key = from === null ? `-${to}` : `${from}>${to}`;
        if (want.has(key)) continue;
        assert.equal(check(table, from, to, ctx).reason, 'not-allowed', key);
        assert.equal(canMove(table, from, to, ctx), false, key);
        refused++;
      }
    }
    assert.ok(refused > 0);
  });

  test(`${name}: every row passes with its guard and actor, and fails without them`, () => {
    for (const t of table.transitions) {
      const label = `${pairKey(t)} (${t.event})`;
      const [ok, bad] = t.guard ? GUARDS[guardKey(table, t.guard)] || [] : [{}, null];
      assert.ok(ok, `${label}: no fixture for guard ${t.guard}`);
      for (const token of t.who) {
        assert.equal(canMove(table, t.from, t.to, { ...ok, event: t.event, actor: actorFor(token) }), true, `${label} as ${token}`);
      }
      assert.equal(canMove(table, t.from, t.to, { ...ok, event: t.event }), false, `${label}: no actor`);
      assert.equal(canMove(table, t.from, t.to, { ...ok, event: t.event, actor: {} }), false, `${label}: nobody`);
      if (bad) {
        const only = table.transitions.filter((r) => r.from === t.from && r.to === t.to && r.event === t.event);
        if (only.length === 1) {
          assert.equal(check(table, t.from, t.to, { ...bad, event: t.event, actor: actorFor(t.who[0]) }).reason, `guard:${t.guard}`, label);
        }
      }
    }
  });

  test(`${name}: every guard has a passing and a failing context`, () => {
    for (const [g, fn] of Object.entries(table.guards)) {
      const used = table.transitions.some((t) => t.guard === g);
      if (!used) continue;
      const fx = GUARDS[guardKey(table, g)];
      assert.ok(fx, `fixture for ${guardKey(table, g)}`);
      assert.equal(fn(fx[0]), true, `${g} ok`);
      assert.equal(fn(fx[1]), false, `${g} bad`);
      assert.equal(fn({}), false, `${g} empty context fails closed`);
    }
  });

  test(`${name}: inferred rows are exactly the ones reported`, () => {
    const have = [...new Set(table.transitions.filter((t) => t.inferred).map(pairKey))].sort();
    assert.deepEqual(have, [...(INFERRED[name] || [])].sort());
  });
}

test('the "Impossible" lines of LOGIC 2 are refused', () => {
  const ctx = { ...everything(), actor: GOD };
  for (const [name, pairs] of Object.entries(IMPOSSIBLE)) {
    const table = TABLES[name];
    for (const [from, to] of pairs) {
      const froms = from === '*' ? table.states : [from];
      const tos = to === '*' ? table.states : [to];
      for (const f of froms) for (const t of tos) assert.equal(canMove(table, f, t, ctx), false, `${name}: ${f} to ${t}`);
    }
  }
});

test('application: the borderline second read, the seat limit and the batch preview', () => {
  const app = L.application;
  const review = { actor: { powers: ['review'] }, reviewerIsApplicant: false, reviewerIsReferrer: false };
  assert.ok(canMove(app, 'InReview', 'Scored', review));
  assert.equal(canMove(app, 'InReview', 'Scored', { ...review, reviewerIsApplicant: true }), false);
  assert.equal(canMove(app, 'InReview', 'Scored', { ...review, actor: { powers: ['decide'] } }), false);
  const decide = { actor: { powers: ['decide'] } };
  assert.equal(canMove(app, 'Scored', 'Accepted', { ...decide, acceptedCount: 30, seats: 30 }), false);
  assert.ok(canMove(app, 'Scored', 'Accepted', { ...decide, acceptedCount: 30, seats: 30, overSeatsConfirmed: true }));
  assert.ok(canMove(app, 'Scored', 'Rejected', decide));
  const batch = { previewShown: true, unscoredInTrack: 0, trackName: 'AI Governance', typedTrackName: 'AI Governance' };
  assert.equal(canMove(app, 'Accepted', 'DecisionSent', { ...batch, actor: { powers: ['decide'] } }), false, 'decide alone is not enough');
  assert.ok(canMove(app, 'Accepted', 'DecisionSent', { ...batch, actor: { powers: ['decide', 'approve'] } }));
  assert.ok(canMove(app, 'Accepted', 'DecisionSent', { ...batch, actor: { admin: true } }));
  assert.equal(canMove(app, 'Accepted', 'DecisionSent', { ...batch, typedTrackName: 'AI governance', actor: { admin: true } }), false);
});

test('offer and waitlist: deadlines are instants, lastOfferAt stops new offers', () => {
  const ctx = { actor: { self: true }, now: T0, expiresAt: T0 + 1, isFacilitatorInCohort: false };
  assert.ok(canMove(L.offer, 'Sent', 'Confirmed', ctx));
  assert.equal(canMove(L.offer, 'Sent', 'Confirmed', { ...ctx, now: T0 + 1 }), false);
  assert.equal(canMove(L.offer, 'Sent', 'Expired', { ...ctx, actor: { system: true } }), false);
  assert.ok(canMove(L.offer, 'Sent', 'Expired', { ...ctx, now: T0 + 1, actor: { system: true } }));
  assert.ok(canMove(L.offer, null, 'Sent', { kind: 'decision', actor: { system: true } }), 'decision offers have no lastOfferAt');
  assert.equal(canMove(L.offer, null, 'Sent', { kind: 'nope', actor: { system: true } }), false);
  const w = { isLowestRank: true, seatFree: true, now: T0, lastOfferAt: T0 + 1, mode: 'ask', actor: { powers: ['decide', 'approve'] } };
  assert.ok(canMove(L.waitlist, 'Waiting', 'Offered', w));
  assert.equal(canMove(L.waitlist, 'Waiting', 'Offered', { ...w, now: T0 + 1 }), false);
  assert.equal(canMove(L.waitlist, 'Waiting', 'Offered', { ...w, isLowestRank: false }), false);
});

test('participant: provisional misses never move; final misses do', () => {
  const sys = { actor: { system: true }, maxMissed: 1 };
  assert.deepEqual(nextStates(L.participant, 'OnTrack', { ...sys, finalMisses: 0, sessionsToCome: 3 }), ['Eligible']);
  assert.deepEqual(nextStates(L.participant, 'OnTrack', { ...sys, finalMisses: 1, sessionsToCome: 3 }), ['AtRisk', 'Eligible']);
  assert.deepEqual(nextStates(L.participant, 'OnTrack', { ...sys, finalMisses: 2, sessionsToCome: 3 }), ['OutOfReach', 'NotCompleted']);
  // no session to come: wait for the eligibility check
  assert.deepEqual(nextStates(L.participant, 'AtRisk', { ...sys, finalMisses: 2, sessionsToCome: 0 }), ['NotCompleted']);
  assert.equal(canMove(L.participant, 'Removed', 'Certified', { actor: GOD }), false);
});

test('instance: a check-in opens 15 minutes before the end; facilitator late check-in until the deadline, team any time with a reason', () => {
  const fac = { actor: { facilitator: true }, endAt: T0 };
  assert.equal(canMove(L.instance, 'Ended', 'Held', { ...fac, now: T0 - 16 * 60000 }), false);
  assert.ok(canMove(L.instance, 'Ended', 'Held', { ...fac, now: T0 }));
  const late = { now: T0 + 30 * H, checkinDeadlineAt: T0 + 30 * H };
  assert.equal(canMove(L.instance, 'Unconfirmed', 'Held', { ...late, actor: { facilitator: true } }), false);
  assert.equal(canMove(L.instance, 'Unconfirmed', 'Held', { ...late, actor: { powers: ['sessions'] } }), false, 'team needs a reason');
  assert.ok(canMove(L.instance, 'Unconfirmed', 'Held', { ...late, reason: 'Called the facilitator', actor: { powers: ['sessions'] } }));
  assert.deepEqual(nextStates(L.instance, 'Cancelled', { actor: GOD, ...everything() }), []);
});

test('instance: two facilitators who disagree before the deadline send it to Unconfirmed for the team (LOGIC 2.7, case 1)', () => {
  const sys = { actor: { system: true }, event: 'checkinConflict', now: T0, checkinDeadlineAt: T0 + H };
  for (const from of ['Ended', 'Held', 'NotHeld']) {
    assert.ok(canMove(L.instance, from, 'Unconfirmed', { ...sys, checkinConflict: true }), from);
    assert.equal(canMove(L.instance, from, 'Unconfirmed', { ...sys, checkinConflict: false }), false, `${from}: no conflict`);
    assert.equal(canMove(L.instance, from, 'Unconfirmed', { ...sys, checkinConflict: true, now: T0 + H }), false, `${from}: after the deadline`);
    assert.equal(canMove(L.instance, from, 'Unconfirmed', { ...sys, checkinConflict: true, actor: { facilitator: true } }), false, `${from}: only the server`);
  }
  assert.equal(canMove(L.instance, 'PresumedHeld', 'Unconfirmed', { ...sys, checkinConflict: true, actor: GOD }), false);
  // the window-close row still works beside it
  assert.ok(canMove(L.instance, 'Ended', 'Unconfirmed', { actor: { system: true }, event: 'windowClosed', now: T0, closesAt: T0, checkedIn: false }));
  // the team decides with a reason
  assert.ok(canMove(L.instance, 'Unconfirmed', 'NotHeld', { actor: { powers: ['sessions'] }, reason: OK }));
});

test('feedback window: a Final window goes Void when the check-in changes to Not held (LOGIC 2.7, case 7)', () => {
  const sys = { actor: { system: true }, event: 'notHeld' };
  assert.ok(canMove(L.feedbackWindow, 'Final', 'Void', { ...sys, instanceState: 'NotHeld' }));
  assert.equal(canMove(L.feedbackWindow, 'Final', 'Void', { ...sys, instanceState: 'Held' }), false);
  assert.equal(canMove(L.feedbackWindow, 'Final', 'Void', { ...sys, instanceState: 'NotHeld', actor: { powers: ['attendance'] } }), false, 'the server, after the instance changed');
  assert.deepEqual(nextStates(L.feedbackWindow, 'Final', { ...sys, instanceState: 'NotHeld' }), ['Void']);
  assert.ok(canMove(L.feedbackWindow, 'Void', 'Final', { ...sys, event: 'heldAgain', instanceState: 'Held', reason: OK }), 'and back when it changes to Held again');
});

test('substitute: a cover lost after a session move reopens the request (G-M7)', () => {
  const sys = { actor: { system: true }, event: 'lostCover', lostCover: true };
  assert.deepEqual(nextStates(L.substitute, 'Covered', { ...sys, assignedAfter: 0 }), ['Open']);
  assert.deepEqual(nextStates(L.substitute, 'Covered', { ...sys, assignedAfter: 1 }), ['PartlyCovered']);
  assert.ok(canMove(L.substitute, 'PartlyCovered', 'Open', { ...sys, assignedAfter: 0 }));
  assert.ok(canMove(L.substitute, 'PartlyCovered', 'PartlyCovered', { ...sys, assignedAfter: 1 }));
  assert.equal(canMove(L.substitute, 'Covered', 'Open', { ...sys, lostCover: false, assignedAfter: 0 }), false);
  assert.equal(canMove(L.substitute, 'Covered', 'Open', { ...sys, assignedAfter: 0, actor: { facilitator: true } }), false, 'only the server');
});

test('participant: no way back from Placed (or later) to NotPlaced', () => {
  for (const from of L.participant.states) {
    const ok = canMove(L.participant, from, 'NotPlaced', { actor: GOD, ...everything() });
    assert.equal(ok, from === 'Confirmed', from);
  }
});

test('feedback window: a stretch stays within 7 days of the original close', () => {
  const ctx = { actor: { powers: ['attendance'] }, reason: OK, closesAt: T0, originalClosesAt: T0 };
  assert.ok(canMove(L.feedbackWindow, 'Open', 'Open', { ...ctx, newClosesAt: T0 + D }));
  assert.equal(canMove(L.feedbackWindow, 'Open', 'Open', { ...ctx, newClosesAt: T0 }), false, 'not earlier or equal');
  assert.equal(canMove(L.feedbackWindow, 'Open', 'Open', { ...ctx, newClosesAt: T0 + 8 * D }), false);
});

test('requests: a permanent switch with space is automatic, without space it waits; a Past facilitator never substitutes', () => {
  const sys = { actor: { system: true } };
  assert.deepEqual(nextStates(L.permanentSwitch, 'Submitted', { ...sys, seatFree: true, mode: 'automatic' }), ['Approved']);
  assert.deepEqual(nextStates(L.permanentSwitch, 'Submitted', { ...sys, seatFree: false, mode: 'automatic' }), ['WaitingForTeam']);
  assert.deepEqual(nextStates(L.permanentSwitch, 'Submitted', { ...sys, seatFree: true, mode: 'ask' }), ['WaitingForTeam']);
  const team = { actor: { powers: ['groups'] }, seatFree: true };
  assert.equal(canMove(L.permanentSwitch, 'WaitingForTeam', 'Approved', team), false, 'groups alone cannot approve');
  assert.ok(canMove(L.permanentSwitch, 'WaitingForTeam', 'Approved', { ...team, actor: { powers: ['groups', 'approve'] } }));
  const sub = { ...GUARDS['request.subFits'][0], actor: { facilitator: true } };
  assert.ok(canMove(L.substitute, 'Open', 'Covered', sub));
  assert.equal(canMove(L.substitute, 'Open', 'Covered', { ...sub, candidatePast: true }), false, 'R13');
  assert.equal(canMove(L.oneWeekSwitch, null, 'Booked', { actor: { self: true }, gv: { ...GV, V5: false } }), false);
});

test('certificate: issued only by the system; revoke needs certificates and approve; removal by an admin', () => {
  assert.equal(canMove(L.certificate, null, 'Issued', { kind: 'participant', existingOfKind: 0, actor: { admin: true } }), false);
  assert.equal(canMove(L.certificate, 'Issued', 'Revoked', { reason: OK, actor: { powers: ['certificates'] } }), false);
  assert.ok(canMove(L.certificate, 'Issued', 'Revoked', { reason: OK, actor: { powers: ['certificates', 'approve'] } }));
  assert.equal(canMove(L.certificate, 'Issued', 'RemovedByHolder', { holderAsked: true, actor: { powers: ['certificates', 'approve'] } }), false);
  assert.ok(canMove(L.certificate, 'Revoked', 'RemovedByHolder', { holderAsked: true, actor: { admin: true } }));
});

test('cohort: status only goes forward; delete only while Planning with no applications', () => {
  const states = L.cohort.states;
  const ctx = { ...everything(), actor: GOD };
  for (let i = 0; i < states.length; i++) {
    for (let j = 0; j < states.length; j++) if (j !== i + 1) assert.equal(canMove(L.cohort, states[i], states[j], ctx), false, `${states[i]} to ${states[j]}`);
  }
  assert.ok(L.canDeleteCohort({ actor: { admin: true }, status: 'Planning', applications: 0 }));
  assert.equal(L.canDeleteCohort({ actor: { admin: true }, status: 'Planning', applications: 1 }), false);
  assert.equal(L.canDeleteCohort({ actor: { powers: ['settings'] }, status: 'Planning', applications: 0 }), false);
});

test('machine: actors, events, a throwing guard and bad definitions', () => {
  assert.ok(actorMatches(['team:groups+approve'], { admin: true }), 'an admin holds every power');
  assert.equal(actorMatches(['team:groups+approve'], { powers: ['groups'] }), false);
  assert.equal(actorMatches(['admin'], { powers: ['groups', 'approve'] }), false);
  assert.equal(actorMatches(['self'], null), false);
  assert.equal(actorMatches(['nonsense'], GOD), false);
  const ctx = { actor: { system: true }, now: T0, expiresAt: T0 };
  assert.equal(check(L.offer, 'Sent', 'Expired', { ...ctx, event: 'decline' }).reason, 'wrong-event');
  assert.equal(check(L.offer, 'Sent', 'Expired', { ...ctx, actor: { self: true } }).reason, 'not-permitted');
  const t = defineTable({ name: 't', states: ['A', 'B'], transitions: [{ from: 'A', to: 'B', event: 'go', who: ['system'], guard: 'boom' }], guards: { boom: () => { throw new Error('x'); } } });
  assert.equal(canMove(t, 'A', 'B', { actor: { system: true } }), false, 'a throwing guard refuses');
  assert.throws(() => defineTable({ name: 'x', states: ['A'], transitions: [{ from: 'A', to: 'Z', event: 'e', who: ['system'] }] }), /unknown target/);
  assert.throws(() => defineTable({ name: 'x', states: ['A', 'B'], transitions: [{ from: 'A', to: 'B', event: 'e', who: ['system'], guard: 'nope' }] }), /unknown guard/);
  assert.throws(() => defineTable({ name: 'x', states: ['A', 'B'], transitions: [{ from: 'A', to: 'B', event: 'e', who: [] }] }), /no who/);
  assert.throws(() => L.offer.transitions.push({}), TypeError);
});

test('group.canPublish: dropping any single condition lets a bad case through, so each one is pinned', () => {
  const ok = { now: 1000, confirmDeadlineAt: 999, facilitatorCount: 1, sizesInRange: true, everyoneFree: true, previewShown: true, trackName: 'X', typedTrackName: 'X' };
  assert.equal(groupGuards.canPublish(ok), true);
  const bad = [
    { confirmDeadlineAt: 1000 },
    { confirmDeadlineAt: 1001 },
    { confirmDeadlineAt: undefined },
    { facilitatorCount: 0 },
    { facilitatorCount: 3 },
    { facilitatorCount: undefined },
    { facilitatorCount: Number.NaN },
    { sizesInRange: false, sizeExceptionsConfirmed: false },
    { everyoneFree: false, clashesConfirmed: false },
    { previewShown: false },
    { previewShown: 'yes' },
    { trackName: undefined, typedTrackName: undefined },
    { typedTrackName: 'x' },
  ];
  for (const b of bad) assert.equal(groupGuards.canPublish({ ...ok, ...b }), false, JSON.stringify(b));
  assert.equal(groupGuards.canPublish({ ...ok, facilitatorCount: 2 }), true);
  assert.equal(groupGuards.canPublish({ ...ok, sizesInRange: false, sizeExceptionsConfirmed: true }), true);
  assert.equal(groupGuards.canPublish({ ...ok, everyoneFree: false, clashesConfirmed: true }), true);
});
