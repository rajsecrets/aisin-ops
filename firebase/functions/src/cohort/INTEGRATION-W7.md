# INTEGRATION-W7: one path for marks and windows, one power rule, test mode, facts, job specs

W7 edited `feedback.js`, `attendance.js`, `checkin.js`, `requests.js`, `participant.js`, `digest.js`, `groups.js`,
`admin-api.js`, `admin-actions.js`, `src/astro/admin-v2/{people,sessions}.server.js` (with `people.seed.js`,
`people.mock.js`, `people.logic.js` comments), `src/astro/member/cohort-facilitator.server.js`, and their tests. No
shared registry was edited.

## 1. Paths (INTEGRATION-ALL C20)
- Marks: `marks/{cohortId}_{uid}_{k}` only. Windows: `windows/{sessionId}` only. Every module reads these; T23's
  `attendance/` and `feedbackWindows/` are no longer read or written anywhere in these files.
- `feedback.js` writes no mark: after a first answer it calls `deps.onAnswer({ sessionId, uid })`. Wire
  `onAnswer: attendance.onAnswer`.
- `requests.js`: wire `markOf: attendance.markOf`.
- Index: `marks (cohortId, uid)` stays; drop `attendance (cohortId, uid)`.

## 2. Wiring (wire.js)
| Dep | Module | Pass |
|---|---|---|
| `onAnswer` | feedback | `attendance.onAnswer` |
| `markOf` | requests | `attendance.markOf` |
| `onSessionChanged({ sessionId, version })` | requests (moves, new dates) | `attendance.scheduleWindow({ sessionId })` then `checkin.scheduleCheckin(checkinDeps, sessionId)` |
| `onSessionsCreated(ids)` | groups (publish, C32) | the same two calls per id |
| `hooks.windowFinal({ cohortId, sessionId })` | attendance (C22 c) | `digest.scheduleDigest(dgDeps, sessionId)` |
| `handlers` of `createAdminApi` | admin-api | `{ ...attendance.approvalHandlers, ...adminActions.approvalHandlers, ...digestApprovals }` (removal, facilitatorInvite) |
| `actorFor` | all | leave unset: the default is `attendance.js resolveActor` (team.js livePowers: 2-step, accessEndsAt, verified email). Pass `twoStep` only to change the rule |
| `resolveAnchor` | sessions.server.js | optional `waitlist.resolveAnchor` (a local copy of the same rule is used without it) |

## 3. Job specs (T04 `runner.register(name, spec)`, names without dots, C06)
- `attendance.jobSpecs`: attendanceWindowOpen, attendanceWindowClose, attendanceJudge, attendanceMarkFinal,
  attendanceClaimEscalate, attendanceRemoval (the Automatic removal after its undo hold; key from `hooks.holdRemoval`).
- `checkin.jobSpecs(deps)`: checkinAsk, checkinReminder, checkinNoCheckin, checkinDeadline, checkinNewDateDue,
  checkinNotHeldNotice, checkinDecided. `ATTENDANCE_HOOK` is `attendanceCheckinChanged` (register it on
  `attendance.onCheckin({ sessionId })`, C21); it now runs after `undo.seconds` (REVIEW-CODE-2 H4).
- `digest.jobSpecs(deps)`: digestBuild, digestSend. `requests.jobSpecs`: switchEffective, requestAge, subFlag, subExpire.
- A removal hands on `slackLeave` (T21, objectRef `members/{id}`, data `{ groupId }`) and `calendarRemoveSeriesGuest`
  (data `{ groupId, uid, fromAt }`: register it on T20 `removeSeriesGuest`).

## 4. New callables (onCall, asia-south1)
- `feedbackOverview { cohortId, zone? }`, `feedbackHide { answerId, hidden, reason, version }` (feedback.js
  `callables`, G17). Indexes: `answers (cohortId)`, `groups (cohortId)`, `sessions (cohortId)`, `digests (groupId)`.
- `newSessionDate { sessionId, startAt }` (requests.js `callables`, REVIEW-CODE-2 M5).
- `cohortSetup` ops `orgSettings` and `testMode` (admin-api.js, G18); `api.recordConnectors(results, { cohortId })`
  for a connector check job (writes `settings/org.connectors` with merge; a problem opens an admin only
  `connectorProblem` item).

## 5. Emails (G3 facts, not text)
attendance, checkin and requests send instants, counts and zones (`startAt`, `number`, `memberName`,
`nextCohortName` ...), never finished strings or uids. New keys: attendance `removed` (cohort-removed), requests
`sessionNewDate` (cohort-session-moved with `newDate`). Every row's test mode is jobs.js `testModeOn` (missing = on).

## 6. Records added
- `sessions.excusedUids`, `sessions.newDateFor`, `sessions.newDateSessionId`, `sessions.newDateCount`;
  `groups.incomingUids` (seats held for an approved switch until Effective); `members.switchPending`, `members.removedAt`;
  `answers.hiddenFromFacilitator`, `hiddenReason`, `hiddenBy`, `hiddenAt`, `hideVersion`; `windows.state` 'Void' after
  Final (G11 row; `voidedAfterFinal` is gone). Add to the schemas (C11, C33).
- New server only collection `facilitatorInvites/{id}` (a held facilitator add: email and name, read at run time).
  Add it to the rules' deny list.

## 7. Not done here (owners)
- `groups.model.js` should drop `DetailsComplete` from its lead list (groups.js did, REVIEW-CODE-3 L1).
- `requests.main.html` should open the sheet from `kind` and `session` (REVIEW-CODE-2 M5, browser side).
- `notplaced.js` (G19) still has its own `defaultActorFor`; requests.js no longer imports it.

## Tests (all green)
feedback 18, attendance 25, checkin 28, requests 35, participant 15, digest 21, push 17, groups 16, admin-api 28,
admin-actions 25; people 21, sessions 9, cohort-facilitator 30.
