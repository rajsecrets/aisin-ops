# INTEGRATION T24: attendance engine

Files (T24 owns both):
- `firebase/functions/src/cohort/attendance.js`: `createAttendance`, `MARK`, `JOBS`, `TEMPLATES`, `CLAIM_PATH`, pure helpers (`makeUpPeriod`, `expectedSenders`, `formShareOk`, `makeUpCloseAt`, `markFinalAt`, `settleTarget`, `finalMisses`), `AttendanceError`
- `firebase/functions/test/cohort-attendance.test.js` (19 tests, offline, fakes only)

No npm dependency. No third party code.

## 1. Tests to register
- `firebase/functions/package.json` `scripts.test`: add `test/cohort-attendance.test.js`. `scripts.check`: add `node --check src/cohort/attendance.js`.
- The test validates every event with the real `buildEvent` of `events.js` (T02), and reads `shared/` through the same resolve hook as T14's test.

## 2. index.js wiring (functions)
```js
import { createAttendance, AttendanceError, JOBS as ATT_JOBS } from './src/cohort/attendance.js';
import { getSetting } from './shared/settings.js';
import { writeEvent } from './src/cohort/events.js';     // T02
const attendance = createAttendance({
  db, writeEvent, getSetting,
  scheduler,                                             // T04: { enqueue({ key, runAt, data }) }; data.job names the handler
  hooks: {
    holdRemoval: ({ cohortId, memberId, key }) => undo.hold({ kind: 'participant.remove', objectRef: `members/${memberId}`, jobKey: key, automation: 'auto.removeOutOfReach', ... }), // T16
    rerunEligibility: ({ cohortId, memberId }) => { /* E54b, owner of the eligibility check */ },
  },
});
// timers: register each handler on the T04 runner by data.job
for (const [job, run] of Object.entries(attendance.handlers)) runner.register(job, { run: (ctx) => run({ key: ctx.key, data: ctx.data }) });
// callables (wrap AttendanceError -> HttpsError(e.code, e.reason))
attendanceCorrect, attendanceClaim, attendanceClaimAnswer, attendanceClaimDecide,
attendanceWindowStretch, attendanceWindowReopen, attendanceConfirmHeld  = onCall(..., attendance.callables[name])
```
Job names: `attendanceWindowOpen`, `attendanceWindowClose`, `attendanceJudge`, `attendanceMarkFinal`, `attendanceClaimEscalate`. Keys follow `keys.js` jobKey (`{sessionId}:windowOpen:{version}`, `{markId}:markFinal:{markVersion}`, `{claimId}:claimEscalate:{version}`); a stretch or reopen adds `{sessionId}-c{n}` close and judge keys.

## 3. Calls other tasks make
- T18 (publish), T20, T25 (Moved creates an instance), T26 (moves): `attendance.scheduleWindow({ sessionId })` after creating, moving or cancelling an instance.
- T23: after it saved an accepted answer (G-A1 to G-A3 checked there) at `answers/{sessionId}_{uid}` `{ uid, sessionId, receivedAt, void? }`: `attendance.onAnswer({ sessionId, uid })`. T23 should read `windows/{sessionId}` for the window state and close (`extendedUntil` wins over `closesAt`).
- T25: after every check-in change (Held, NotHeld, Moved, PresumedHeld at `checkInDeadlineAt`, a team change): `attendance.onCheckin({ sessionId })`. T25 keeps E27 to E29 (ask, reminder, Unconfirmed, `noCheckin` flag) and the Unconfirmed to PresumedHeld move.
- T27 (Course page, `CLAIM_PATH` = `/account/course`): shows marks and the "I was on the call" button (callable `attendanceClaim`). T28: the claim tap (`attendanceClaimAnswer`). T30 and T08: corrections, window stretch/reopen, Confirm held, and the Needs you kinds below.

## 4. Firestore (rules and schemas, for the coordinator)
New collections, all written only by the server:
- `windows/{sessionId}`: team with `attendance` or `sessions` may read; the group's members and facilitators may read (state and times only).
- `marks/{cohortId}_{uid}_{k}`: the person reads their own (`resource.data.uid == request.auth.uid`); team with `attendance` reads. Fields: cohortId, uid, memberId, number, value, final, sessionId, creditedSessionId, source, missJudgedAt, markFinalAt, missedEmailAt, version.
- `corrections/{id}`: team with `attendance` reads.
- Index: `marks (cohortId asc, uid asc)`; `marks (sessionId asc)` is single field (automatic). `requests (cohortId, requesterUid, kind)`. `sessions (cohortId, number)`, `sessions (groupId)`.
Schema changes asked of the owner of `shared/schemas/cohort-limits.js`:
- `REQUEST.kinds` add `attendanceClaim`; `REQUEST.statuses.attendanceClaim = ['Submitted', 'Confirmed', 'Declined', 'Escalated']`; `REQUEST.power.attendanceClaim = 'attendance'`. Claim id `claim_{sessionId}_{uid}`, `requesterUid` = the person, payload `{ sessionId, groupId, number, submittedAt }`.
Approvals written (`approvals/{kind}_{subject}`): `removal_{memberId}` (power people), `lowFormShare_{sessionId}`, `attendanceClaim_{claimId}`, `missedEmail_{markId}` (Ask me first on auto.missedEmail), all with power `attendance` except removal.

## 5. Gap in shared/logic for its owner
`shared/logic/feedback-window.js` has no Final to Void row, but LOGIC 2.7 lets a Held check-in change to Not held after the window went Final. The engine undoes the marks anyway and sets `voidedAfterFinal: true` on the window. Suggest adding `{ from: 'Final', to: 'Void', event: 'notHeld', who: ['system'], guard: 'instanceNotHeld' }`.
Also: the attendanceClaim table has no Escalated row for the team's decision; `decideClaim` keeps status Escalated and records `decidedBy`.

## 6. Email templates (T22)
`missedSession` (session_number, session_time, provisional, make_up_until, make_ups[{ when }], claim_until, claim_path, max_missed), `markCorrected` (session_number, from, to), `missedSessionCorrection` (session_number, session_time), `attendanceClaimAsk` (to facilitators: claim_id, member_uid, session_number, session_time, answer_by), `attendanceClaimDeclined` (session_number). All times are already written in the recipient's zone with the zone name. Rows go to `outbox/{dedupeKey}` with `testMode` from the cohort and a send time after the night rule.

## 7. Decisions taken (proposed, owner can change)
- A miss is judged at window close (E46); a G-A3 queued answer that arrives later still turns the miss into Attended through `onAnswer`.
- After close but before the check-in, marks show Pending check-in; a Held instance's marks stay Open now until the judge runs at close.
