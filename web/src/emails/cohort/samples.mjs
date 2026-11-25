// Sample facts for every cohort email: one set per template, as a caller would pass them to data.mjs build(). Used by
// cohort-emails.test.mjs and make-preview.mjs (the preview page and the screenshots). Made-up people, and instants
// built from parts so no date sits in a template.

export const IST = 'Asia/Kolkata';
export const PKT = 'Asia/Karachi';
export const LON = 'Europe/London';
// A Tuesday session at 7:00 pm IST (13:30 UTC), two hours long; built from parts so no date sits in a template
export const START = Date.UTC(2026, 11, 1, 13, 30);
export const H = 3600000;
export const base = { firstName: 'Ananya', cohortName: 'Cohort X', trackName: 'Technical AI Safety', now: START };
export const group = { name: 'Group B', facilitators: ['Rahul'], startAt: START + 2 * 86400000, sessionMinutes: 120, groupZone: IST };

// One sample of facts per template
export const SAMPLES = {
  'cohort-accepted': { confirmDeadlineAt: START - 10 * 86400000, confirmPath: '/account/confirm?offer=o1', publishAt: START - 7 * 86400000, firstWeekStart: START - 2 * 86400000, homeZone: IST },
  'cohort-confirmed': { publishAt: START - 7 * 86400000, slackUrl: 'https://join.slack.com/t/x/shared_invite/abc', hoursPath: '/account/confirm?cohort=c1' },
  'cohort-nudge': { confirmDeadlineAt: START, confirmPath: '/account/confirm?offer=o1' },
  'cohort-last-call': { confirmDeadlineAt: START, confirmPath: '/account/confirm?offer=o1' },
  'cohort-offer': { expiresAt: START + 48 * H, confirmPath: '/account/confirm?offer=o2' },
  'cohort-offer-reminder': { expiresAt: START + 48 * H, confirmPath: '/account/confirm?offer=o2' },
  'cohort-group': { groupName: 'Group A', facilitators: ['Priya', 'Nisha'], firstStartAt: START, sessionMinutes: 120, groupZone: IST, groupPath: '/account/group', slackUrl: 'https://aisafetyindia.slack.com/archives/C1' },
  'cohort-not-placed': { groups: [{ ...group, pickPath: '/account/choose-group?g=b' }, { ...group, name: 'Group C', pickPath: '/account/choose-group?g=c' }], pickBy: START + 3 * 86400000, choosePath: '/account/choose-group', hoursPath: '/account/confirm?cohort=c1' },
  'cohort-weekly': { number: 3, startAt: START, sessionMinutes: 120, groupZone: IST, groupName: 'Group A', facilitators: ['Priya'], joinUrl: 'https://meet.google.com/abc-defg-hij', readingsPath: '/account/course?week=3', readingsCount: 4, readingsMinutes: 50, docPath: '/account/doc?s=g1s3', windowHours: 6, switchPath: '/account/requests?switch=week' },
  'cohort-session-reminder': { number: 3, startAt: START, sessionMinutes: 120, groupZone: IST, groupName: 'Group A', joinUrl: 'https://meet.google.com/abc-defg-hij', minutesBefore: 60 },
  'cohort-feedback-reminder': { facilitators: ['Priya'], number: 3, startAt: START, windowHours: 6, formPath: '/account/feedback?i=i3' },
  'cohort-missed': { facilitators: ['Priya'], number: 2, misses: 1, maxMissed: 1, sessionsForThem: 6, makeups: [{ ...group, path: '/account/requests?visit=b' }], markFinalAt: START + 4 * 86400000, claimPath: '/account/course?claim=i2' },
  'cohort-removed': { misses: 2, sessionsForThem: 6, nextCohortName: 'Cohort Y', nextPath: '/account/requests?next=1', reapplyPath: '/apply' },
  'cohort-reflection': { closesAt: START + 14 * 86400000, reflectionPath: '/account/reflection' },
  'cohort-reflection-reopen': { reopenedUntil: START + 22 * 86400000, reflectionPath: '/account/reflection?k=personal' },
  'cohort-certificate': { certificatePath: '/certificate/abc123', alumniUrl: 'https://aisafetyindia.slack.com/archives/C2', facilitatePath: '/apply' },
  'cohort-did-not-complete': { attended: 4, sessionsForThem: 6, maxMissed: 1, nextCohortName: 'Cohort Y', nextPath: '/account/requests?next=1' },
  // G3 additions
  'cohort-facilitator-welcome': { accountPath: '/account', publishAt: START - 7 * 86400000, slackUrl: 'https://join.slack.com/t/x/shared_invite/abc' },
  'cohort-facilitator-groups': { groups: [{ name: 'Group A', startAt: START, sessionMinutes: 120, groupZone: IST, members: 8, coFacilitators: ['Nisha'], path: '/account/group?g=a' }, { name: 'Group D', startAt: START + 86400000, sessionMinutes: 120, groupZone: IST, members: 1, path: '/account/group?g=d' }], dashboardPath: '/account/facilitator' },
  'cohort-facilitator-weekly': { number: 3, startAt: START, sessionMinutes: 120, groupZone: IST, groupName: 'Group A', members: 8, visitors: 1, coFacilitators: ['Nisha'], joinUrl: 'https://meet.google.com/abc-defg-hij', docPath: '/account/doc?s=g1s3', readingsPath: '/account/course?week=3', checkinPath: '/account/checkin?s=s3', windowHours: 6, substitutePath: '/account/requests?sub=s3' },
  'cohort-facilitator-new-member': { memberName: 'Meera', fromSession: 3, firstStartAt: START, sessionMinutes: 120, groupZone: IST, groupName: 'Group A', groupPath: '/account/group?g=a' },
  'cohort-checkin-ask': { number: 3, startAt: START, sessionMinutes: 120, groupZone: IST, groupName: 'Group A', checkinPath: '/account/checkin?s=s3', changeUntil: START + 48 * H },
  'cohort-checkin-reminder': { number: 3, startAt: START, sessionMinutes: 120, groupZone: IST, groupName: 'Group A', checkinPath: '/account/checkin?s=s3', closesAt: START + 6 * H },
  'cohort-checkin-decided': { number: 3, startAt: START, sessionMinutes: 120, groupName: 'Group A', result: 'NotHeld', note: 'Two check-ins disagreed, and the call log shows no meeting.', checkinPath: '/account/checkin?s=s3' },
  'cohort-pick-new-date': { number: 3, startAt: START, sessionMinutes: 120, groupName: 'Group A', newDateDueAt: START + 46 * H, pickPath: '/account/requests?move=s3' },
  'cohort-feedback-digest': { groupName: 'Group A', weeks: [4, 3], answers: 6, minAnswers: 4, valueAvg: 8.43, runAvg: 9, prepMinutes: 44.6, worked: ['The breakout on threat models.', '  '], better: ['More time for questions <b>please</b>'], digestPath: '/account/facilitator?digest=a' },
  'cohort-substitute-request': { groupName: 'Group A', requesterName: 'Priya', sessionMinutes: 120, groupZone: IST, sessions: [{ number: 3, startAt: START }, { number: 4, startAt: START + 7 * 86400000, path: '/account/requests?sub=r1&s=4' }], answerPath: '/account/requests?sub=r1', answerBy: START - 24 * H },
  'cohort-substitute-added': { number: 3, startAt: START, sessionMinutes: 120, groupZone: IST, groupName: 'Group A', substituteName: 'Rahul', facilitators: ['Priya'] },
  'cohort-claim-ask': { memberName: 'Meera', number: 2, startAt: START, sessionMinutes: 120, groupName: 'Group A', answerBy: START + 30 * H, claimPath: '/account/facilitator?claim=c1' },
  'cohort-session-moved': { number: 3, startAt: START + 86400000, fromStartAt: START, sessionMinutes: 120, groupZone: IST, groupName: 'Group A', groupPath: '/account/group', switchPath: '/account/requests?switch=week' },
  'cohort-not-held': { facilitators: ['Priya', 'Nisha'], number: 3, startAt: START, sessionMinutes: 120, groupZone: IST, groupName: 'Group A', groupPath: '/account/group' },
  'cohort-session-cancelled': { kind: 'skipped', number: 3, startAt: START, sessionMinutes: 120, groupZone: IST, groupName: 'Group A', newStartAt: START + 28 * 86400000 },
  'cohort-mark-corrected': { number: 2, startAt: START, to: 'Attended', reason: 'Priya confirmed you were on the call.', misses: 0, sessionsForThem: 3, maxMissed: 1, coursePath: '/account/course' },
  'cohort-missed-correction': { number: 2, startAt: START, coursePath: '/account/course' },
  'cohort-request-declined': { kind: 'trackChange', note: 'The Governance groups are full this cohort.', requestsPath: '/account/requests' },
  'cohort-visit-lapsed': { number: 3, startAt: START, sessionMinutes: 120, groupZone: IST, hostGroupName: 'Group C', switchPath: '/account/requests?switch=week' },
  'cohort-waitlist-closed': { nextCohortName: 'Cohort Y', nextPath: '/apply' },
  'cohort-offer-withdrawn': {},
  'cohort-more-hours': { hoursPath: '/account/confirm?cohort=c1' },
  'cohort-decision-waitlisted': { lastOfferAt: START + 6 * 86400000, replyHours: 48 },
  'cohort-decision-rejected': { nextCohortName: 'Cohort Y', readingPath: '/resources/ai-safety-career-guide-india', eventsPath: '/events' },
  'cohort-decision-interview': { bookingUrl: 'https://calendar.app.google/abc', callMinutes: 15, bookBy: START - 20 * 86400000 },
  // G3 for T26
  'cohort-switch-week-booked': { number: 3, startAt: START + 86400000, sessionMinutes: 120, groupZone: IST, groupName: 'Group C', ownGroupName: 'Group A', joinUrl: 'https://meet.google.com/abc-defg-hij', docPath: '/account/doc?s=g3s3', windowHours: 24, requestsPath: '/account/requests' },
  'cohort-switch-week-cancelled': { number: 3, startAt: START, sessionMinutes: 120, groupZone: IST, ownGroupName: 'Group A' },
  'cohort-switch-asked': { kind: 'trackChange' },
  'cohort-switch-done': { groupName: 'Group E', facilitators: ['Arjun'], firstStartAt: START + 2 * 86400000, sessionMinutes: 120, groupZone: IST, fromSession: 4, notHeldForThem: [3], trackChange: true, slackUrl: 'https://aisafetyindia.slack.com/archives/C3', groupPath: '/account/group' },
  'cohort-facilitator-member-change': { direction: 'visiting', oneWeek: true, memberName: 'Meera', groupName: 'Group C', otherGroupName: 'Group A', number: 3, startAt: START, sessionMinutes: 120, groupZone: IST, groupPath: '/account/group?g=c' },
  'cohort-next-cohort-kept': { nextCohortName: 'Cohort Y', nextPath: '/account/requests?next=1' },
  'cohort-make-up-offer': { number: 3, startAt: START + 86400000, sessionMinutes: 120, groupZone: IST, groupName: 'Group A', makeups: [{ ...group, path: '/account/requests?visit=b' }], choosePath: '/account/requests?view=week' },
  'cohort-team-note': { subject: 'Change of reading for Session 4', body: 'Hello all,\n\nThe second reading for Session 4 has moved. The new link is on your course page.\n\nSee you on the call.\nThe AI Safety India team' },
  'cohort-substitute-lost': { number: 3, startAt: START + 86400000, sessionMinutes: 120, groupZone: IST, groupName: 'Group A' },
};
