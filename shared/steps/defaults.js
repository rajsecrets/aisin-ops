// The default steps of a cohort (7 top steps, 50 smaller steps) and of a hackathon (6 top steps, 40 smaller steps).
// Pure data. Written from docs/handover/STEPS.md and the owner's answers of 24 Nov 2026. Plan: docs/build/ADMIN-V3-STEPS-PLAN.md.
//
// One step: { id, top, title, who, when, tool: [..], needs: [ids], auto: [automation keys], page }
//   who     Admin, Operator, Facilitator, Participant, By itself (cohort); the six role names (hackathon)
//   when    plain words, a gap from a date, never a date. The real timers stay in shared/settings.js
//   tool    Docs, Forms, Email, Luma. Slides is an extra the team adds, it is never a default (owner, 24 Nov)
//   needs   ids of steps that give this one something it uses. The Admin warns before a step is removed
//   auto    keys of shared/settings.js that this step switches (Automatic, Ask first or Off). A step with a key "does
//           something"; a step with none is a to-do (a tick and a note)
//   page    the Admin page where it lives (settings, applications, decisions, people, groups, sessions, feedback,
//           certificates) or null when no page does it yet
// A hackathon step also has module (core, apart, speaker, food, partner, online) and a gate flag. A gate warns, it never
// blocks, and an operator or an admin may sign it off (owner, 24 Nov). Hackathon emails stay in Luma, so no step has a key.
// Not here on purpose: any automatic deletion (owner: an admin deletes by hand), a fixed feedback scale (a setting, 1 to
// 10), any default score for a second read (owner: none).

const T = (id, title, who, when, tool, needs, auto, page) => Object.freeze({ id, top: Number(id.split('.')[0]), title, who, when, tool: Object.freeze(tool), needs: Object.freeze(needs), auto: Object.freeze(auto), page });

export const COHORT_TOPS = Object.freeze([
  Object.freeze({ id: 1, name: 'Open applications' }),
  Object.freeze({ id: 2, name: 'Review and decide' }),
  Object.freeze({ id: 3, name: 'Make groups' }),
  Object.freeze({ id: 4, name: 'Run classes' }),
  Object.freeze({ id: 5, name: 'Collect feedback' }),
  Object.freeze({ id: 6, name: 'Give certificates' }),
  Object.freeze({ id: 7, name: 'Follow alumni' }),
]);

export const COHORT_STEPS = Object.freeze([
  // 1 Open applications
  T('1.1', 'Set up the cohort: dates, tracks, apply questions, who may do what', 'Admin', 'Before applications open', ['Forms'], [], [], 'settings'),
  T('1.2', 'Make the class notes for each track and week', 'Admin', 'Before groups are published', ['Docs'], ['1.1'], [], null),
  T('1.3', 'Apply page opens', 'By itself', 'On the open date, 9 am', ['Forms'], ['1.1'], ['auto.applyOpen'], 'applications'),
  T('1.4', 'People apply', 'Participant', 'While the page is open', ['Forms'], ['1.3'], ['auto.draftReminder', 'auto.lastDayReminder'], 'applications'),
  T('1.5', 'Apply page closes', 'By itself', 'On the close date, midnight', ['Forms'], ['1.3'], ['auto.applyClose'], 'applications'),
  // 2 Review and decide
  T('2.1', 'Share applications out to readers', 'By itself', 'Right after closing', [], ['1.5'], ['auto.reviewShare'], 'applications'),
  T('2.2', 'Read and score each application, 1 to 5 with a note', 'Admin', 'Up to 2 days after closing', [], ['2.1'], [], 'applications'),
  T('2.3', 'Interview the close calls', 'Participant', '1 to 3 days after closing', [], ['2.2'], [], 'applications'),
  T('2.4', 'Decide track by track: Accept, Waitlist, Reject or Interview. Rank the waitlist', 'Admin', 'Before decision day', [], ['2.2', '2.3'], [], 'decisions'),
  T('2.5', 'Send the decisions', 'Admin', 'On decision day, 4 days after closing', ['Email'], ['2.4'], ['auto.decisionEmails'], 'decisions'),
  T('2.6', 'Confirm the place by marking free hours', 'Participant', 'By the confirm deadline, 4 days after decision day', ['Forms', 'Email'], ['2.5'], ['auto.welcome', 'auto.confirmNudges', 'auto.slack'], 'people'),
  T('2.7', 'Offer free places to the waitlist', 'By itself', 'Right away when someone declines, otherwise the day after the confirm deadline', ['Email'], ['2.4', '2.6'], ['auto.waitlistOffer', 'auto.waitlistPassOn'], 'people'),
  T('2.8', 'Close the waitlist', 'By itself', 'Last day of the first class week', ['Email'], ['2.7'], ['auto.waitlistClose'], 'people'),
  // 3 Make groups
  T('3.1', 'Add facilitators and their free hours', 'Operator', 'Any time before groups are published', ['Email'], ['1.1'], ['auto.facilitatorDetails'], 'people'),
  T('3.2', 'Facilitator training and a practice class', 'By itself', 'Before the first class week', ['Email'], ['3.1'], ['auto.facilitatorTraining'], null),
  T('3.3', 'Suggest times and groups', 'By itself', 'After the confirm deadline, kept up to date', [], ['2.6', '3.1'], ['auto.suggestGroups'], 'groups'),
  T('3.4', 'Check and adjust the suggestion', 'Admin', 'Before groups are published', [], ['3.3'], [], 'groups'),
  T('3.5', 'Publish the groups', 'Admin', '3 days after the confirm deadline', ['Email'], ['3.4'], ['auto.publishGroups', 'auto.calendarSync'], 'groups'),
  T('3.6', 'Place the people who fit no group', 'Participant', 'On publish. The team steps in after 3 days', ['Email'], ['3.5'], ['auto.notPlacedChoice', 'auto.assignPick'], 'groups'),
  // 4 Run classes
  T('4.1', 'Weekly class email', 'By itself', '2 days before each class', ['Email'], ['3.5'], ['auto.weeklyEmail'], 'sessions'),
  T('4.2', 'Write your row in the class notes', 'Participant', 'Before the class', ['Docs'], ['3.5'], [], null),
  T('4.3', 'Reminder with the Join button', 'By itself', '1 hour before each class', ['Email'], ['3.5'], ['auto.sessionReminder'], 'sessions'),
  T('4.4', 'Lead the class from the class notes', 'Facilitator', 'At class time', ['Docs'], ['4.1'], ['auto.liveNow'], 'sessions'),
  T('4.5', 'Check in after the class: Held, Moved or Not held', 'Facilitator', 'Right after the class', [], ['4.4'], ['auto.checkinAsk', 'auto.checkinReminder', 'auto.noCheckinFlag'], 'sessions'),
  T('4.6', 'Move, skip or add a class, or assign a substitute', 'Operator', 'Any time before the class', [], ['3.5'], ['auto.skipAdd', 'auto.substituteRequest', 'auto.substituteAdded', 'auto.noSubstituteFlag'], 'sessions'),
  T('4.7', 'Set a new date after Not held', 'Facilitator', 'Within 2 days after Not held', [], ['4.5'], ['auto.newDateAfterNotHeld'], 'sessions'),
  T('4.8', 'Class notes become read only for participants', 'By itself', '7 days after each class', ['Docs'], ['4.4'], [], null),
  T('4.9', 'Switch group, for one week or for good', 'Participant', 'Any time', ['Email'], ['3.5'], ['auto.switchOneWeek', 'auto.switchWithSpace', 'auto.switchNeedsLook'], 'people'),
  // 5 Collect feedback
  T('5.1', 'Feedback form opens', 'By itself', 'When the class starts', ['Forms'], ['4.4'], ['auto.feedbackOpen'], 'feedback'),
  T('5.2', 'Send the feedback form', 'Participant', 'While the form is open', ['Forms'], ['5.1'], [], 'feedback'),
  T('5.3', 'Remind people who have not sent it', 'By itself', '2 hours after the class ends', ['Email'], ['5.1'], ['auto.feedbackReminder'], 'feedback'),
  T('5.4', 'Close the form and fix attendance', 'By itself', '6 hours after the class starts', ['Email'], ['5.2'], ['auto.attendanceMark', 'auto.missedEmail'], 'people'),
  T('5.5', 'Remove someone whose certificate is out of reach', 'Admin', 'Right after the second missed held class', ['Email'], ['5.4'], ['auto.removeOutOfReach'], 'today'),
  T('5.6', 'Correct an attendance mark, always with a reason', 'Admin', 'Any time', [], ['5.4'], [], 'people'),
  T('5.7', 'Hide a comment from the facilitator, with a reason', 'Admin', 'Before Sunday 10 am', [], ['5.4'], [], 'feedback'),
  T('5.8', 'Send the weekly summary without names to facilitators', 'By itself', 'Sunday 10 am in the facilitator\'s time zone', ['Email'], ['5.4'], ['auto.digest'], 'feedback'),
  // 6 Give certificates
  T('6.1', 'Check who is eligible', 'By itself', 'When a group\'s last feedback form closes', [], ['5.4'], ['auto.eligibility'], 'certificates'),
  T('6.2', 'Send the Course reflection', 'By itself', 'Right after the check, at 9 am their time', ['Forms'], ['6.1'], ['auto.reflection'], 'certificates'),
  T('6.3', 'Reopen the reflection with a personal link', 'By itself', 'On day 15 after it opened', ['Email'], ['6.2'], ['auto.reflectionReopen'], 'certificates'),
  T('6.4', 'Give the certificate', 'By itself', 'As soon as the reflection is sent', ['Email'], ['6.2'], ['auto.certificate', 'auto.alumniChannel'], 'certificates'),
  T('6.5', 'Tell people who did not complete', 'Admin', 'Right after the check', ['Email'], ['6.1'], ['auto.didNotComplete'], 'certificates'),
  T('6.6', 'Publish testimonials and photos on the website', 'Admin', 'As they arrive', [], ['6.2'], ['auto.publishTestimonial'], null),
  T('6.7', 'Facilitators rate participants, send their own survey and get their certificate', 'Facilitator', 'After their last group\'s last class', ['Forms', 'Email'], ['5.4'], ['auto.facilitatorRatings', 'auto.facilitatorCertificates'], 'certificates'),
  // 7 Follow alumni
  T('7.1', 'Invite facilitators for the next cohort', 'Admin', 'After the ratings are in', ['Email'], ['6.7'], ['auto.inviteToFacilitate'], null),
  T('7.2', 'Offer next cohort places', 'Admin', 'When the next cohort opens', ['Email'], ['5.5', '6.5', '2.8'], ['auto.moveNextCohort'], null),
  T('7.3', 'Check in 6 months after the cohort', 'By itself', '6 months after the cohort closes', ['Forms', 'Email'], ['6.4'], [], null),
  T('7.4', 'Check in 12 months after the cohort', 'By itself', '12 months after the cohort closes', ['Forms', 'Email'], ['6.4'], [], null),
  T('7.5', 'Access to the cohort ends', 'By itself', '30 days after the cohort closes', ['Email'], ['6.4'], [], null),
  T('7.6', 'Keep each person\'s record. Delete it by hand when you choose', 'Admin', 'Any time', [], ['7.5'], [], null),
  T('7.7', 'One page of numbers for funders', 'Admin', 'After the cohort closes', [], ['6.1', '5.4', '7.3', '7.4'], [], null),
]);

// ---------- hackathon ----------
const H = (id, top, title, who, when, needs, module = 'core', extra = {}) => Object.freeze({ id, top, title, who, when, tool: Object.freeze(extra.luma ? ['Luma'] : []), needs: Object.freeze(needs), auto: Object.freeze([]), page: null, module, gate: extra.gate === true });

export const HACKATHON_TOPS = Object.freeze([
  Object.freeze({ id: 1, name: 'Plan' }),
  Object.freeze({ id: 2, name: 'Book the venue' }),
  Object.freeze({ id: 3, name: 'Launch and fill' }),
  Object.freeze({ id: 4, name: 'Run the day' }),
  Object.freeze({ id: 5, name: 'Submissions' }),
  Object.freeze({ id: 6, name: 'Close and report' }),
]);

export const HACKATHON_ROLES = Object.freeze(['Program lead', 'Event owner', 'On-site lead', 'Comms', 'Ops', 'Online host']);
export const HACKATHON_MODULES = Object.freeze(['apart', 'speaker', 'food', 'partner', 'online']);

export const HACKATHON_STEPS = Object.freeze([
  H('H1', 1, 'Pick the sprint, city and date. Check the deadline in IST', 'Program lead', '5 weeks before the event day', []),
  H('H2', 1, 'Name the event owner and the on-site lead', 'Program lead', '5 weeks before', ['H1']),
  H('H3', 1, 'Choose the event type and the extras', 'Event owner', '5 weeks before', ['H2']),
  H('H4', 1, 'Check for clashes: same city and weekend, same owner in one week', 'Program lead', '5 weeks before', ['H1', 'H2']),
  H('H5', 1, 'Gate Go: owner named, on-site lead available, at least 4 weeks to the event day, no clash', 'Program lead', '5 weeks before', ['H1', 'H2', 'H3', 'H4'], 'core', { gate: true }),
  H('H6', 2, 'Register the hub on the Apart page', 'Event owner', '4 weeks before', ['H5'], 'apart'),
  H('H7', 2, 'Make a placeholder Luma page', 'Comms', '4 weeks before', ['H5'], 'core', { luma: true }),
  H('H8', 2, 'Book the venue at a flat day rate, in writing', 'Ops', '4 weeks before', ['H5']),
  H('H9', 2, 'Confirm Wi-Fi, AV, power, hours and floor', 'Ops', '4 weeks before', ['H8']),
  H('H10', 2, 'Ask Apart or the partner what they cover', 'Program lead', '4 weeks before', ['H5'], 'apart'),
  H('H11', 2, 'Book the speaker', 'Event owner', '4 weeks before', ['H5'], 'speaker'),
  H('H12', 2, 'Confirm the co-host and their logo', 'Event owner', '4 weeks before', ['H5'], 'partner'),
  H('H13', 2, 'Gate Booked: venue and price confirmed in writing, date fixed. Promotion starts only now', 'Event owner', '3 weeks before', ['H8', 'H9'], 'core', { gate: true }),
  H('H14', 3, 'Full Luma page: schedule, approval on, sign-up questions', 'Comms', '3 weeks before', ['H13', 'H7'], 'core', { luma: true }),
  H('H15', 3, 'Posters for Luma, LinkedIn and WhatsApp, with a QR code', 'Comms', '3 weeks before', ['H14']),
  H('H16', 3, 'LinkedIn, WhatsApp and Instagram posts', 'Comms', '3 weeks before', ['H14']),
  H('H17', 3, 'Speaker poster and post', 'Comms', '2 weeks before', ['H11'], 'speaker'),
  H('H18', 3, 'Second push: reminder posts, partner reshares', 'Comms', '10 days before', ['H16']),
  H('H19', 3, 'Approve guests and nudge them to sign up on Apart', 'Event owner', '1 week before', ['H14'], 'core', { luma: true }),
  H('H20', 3, 'Food order and headcount', 'Ops', '5 days before', ['H19'], 'food'),
  H('H21', 3, 'Confirm the roles for the day', 'Event owner', '5 days before', ['H2']),
  H('H22', 3, 'TV screens PDF, presentation form and live checklist', 'Comms', '3 days before', ['H21']),
  H('H23', 3, 'Brief the online host', 'Event owner', '3 days before', ['H21'], 'online'),
  H('H24', 3, 'Gate Ready: venue confirmed, roles confirmed, final blast written, assets tested, compute credits ready', 'Event owner', '2 days before', ['H9', 'H21', 'H22'], 'core', { gate: true }),
  H('H25', 4, 'Morning blast: venue, floor, map pin, start time', 'Comms', '8:00 am on the day', ['H24'], 'core', { luma: true }),
  H('H26', 4, 'Setup and tech check', 'Ops', '9:00 am on the day', ['H24']),
  H('H27', 4, 'Check-in and Apart sign-up check', 'On-site lead', '9:45 am on the day', ['H26']),
  H('H28', 4, 'Speaker talk', 'On-site lead', '10:10 am on the day', ['H27'], 'speaker'),
  H('H29', 4, 'Briefing, team formation and build', 'On-site lead', '11:00 am on the day', ['H27']),
  H('H30', 4, 'Lunch', 'Ops', '1:00 pm on the day', ['H20'], 'food'),
  H('H31', 4, 'Submission push: every team uploads a first PDF', 'On-site lead', '3:00 pm on the day', ['H29']),
  H('H32', 4, 'Team shares, photos and survey', 'On-site lead', '3:30 pm on the day', ['H31']),
  H('H33', 4, 'Online session', 'Online host', 'Evening of the day', ['H23'], 'online'),
  H('H34', 5, 'Submit today blast and survey', 'Comms', 'The day after, 10:00 am', ['H32'], 'core', { luma: true }),
  H('H35', 5, 'Message every team lead', 'On-site lead', 'The day after', ['H31']),
  H('H36', 5, '2-hour reminder', 'Comms', 'The day after, 3:30 pm', ['H34'], 'core', { luma: true }),
  H('H37', 6, 'Check the venue bill against check-ins, then pay', 'Ops', '2 days after the event day', ['H27', 'H8']),
  H('H38', 6, 'Report to Apart: photos and 3 lines', 'Event owner', '3 days after', ['H32', 'H27'], 'apart'),
  H('H39', 6, 'Photo album, thank-yous and LinkedIn recap', 'Comms', '3 days after', ['H32']),
  H('H40', 6, 'Log the numbers and 3 lessons into the library', 'Event owner', '3 days after', ['H27', 'H36']),
]);

export const DEFAULT_STEPS = Object.freeze({
  cohort: Object.freeze({ tops: COHORT_TOPS, steps: COHORT_STEPS }),
  hackathon: Object.freeze({ tops: HACKATHON_TOPS, steps: HACKATHON_STEPS }),
});
