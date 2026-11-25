# INTEGRATION-G11: missing rows in the lifecycle tables

G11 touched only `shared/logic/feedback-window.js`, `session.js`, `request.js`, `participant.js` (a comment) and
`test/cohort-logic.test.mjs`. No shared registry changed; the API (`defineTable`, `canMove`, `nextStates`, `check`) is
the same. Nothing to register: `test/cohort-logic.test.mjs` is already in the test list.

## Rows added

| Table | Pair | Event, who, guard | Source |
|---|---|---|---|
| feedbackWindow | Final to Void | `notHeld`, system, `instanceNotHeld` (inferred) | LOGIC 2.7 Held to NotHeld after Final, section 6 case 7; asked in INTEGRATION-T24.md section 5 |
| instance | Ended, Held, NotHeld to Unconfirmed | `checkinConflict`, system, `conflict` (`checkinConflict === true` and now before `checkinDeadlineAt`) | LOGIC 2.7 co-facilitators paragraph, section 6 case 1; asked in INTEGRATION-T25.md section 7 |
| substitute | Covered, PartlyCovered to Open | `lostCover`, system, `lostCoverNone` (`lostCover === true`, `assignedAfter === 0`) (inferred) | LOGIC 5.7 G-M7; asked in INTEGRATION-T26.md |
| substitute | Covered, PartlyCovered to PartlyCovered | `lostCover`, system, `lostCoverSome` (`assignedAfter > 0`) (inferred) | same |

Participant: no row from Placed (or any later state) back to NotPlaced, as LOGIC 2.4 says. A test now names it.

## What callers can now drop (owners of those files)
- T24 `attendance.js`: on a Final window, `check(feedbackWindow, 'Final', 'Void', { actor: SYSTEM, event: 'notHeld', instanceState: 'NotHeld' })` and set `state: 'Void'` instead of the `voidedAfterFinal` flag (T23 and T28 read `state`).
- T25 `checkin.js` line 265: `check(instanceTable, from, 'Unconfirmed', { actor: { system: true }, event: 'checkinConflict', checkinConflict: true, now, checkinDeadlineAt: times.deadlineAt })` (map Live to Ended as today).
- T26 `requests.js` `onSessionMoved`: `check(substitute, r.status, coverStatus(instances), { actor: SYSTEM, event: 'lostCover', lostCover: true, assignedAfter })`. A Flagged request has no lostCover row and keeps Flagged.

## The 7 inferred rows of stage 1B
1. session (none) to Open: settled by the spec (E21 writes `sessionCount` instances at publish).
2. trackChange Submitted to WaitingForTeam: settled ("Always waits for the team").
3. nextCohort (none) to Submitted by self: settled by LOGIC 1.1 object 27; see question 2.
4. nextCohort Submitted to WaitingForTeam: settled (Approved needs an Approval here; E43 is Ask me first).
5. move WaitingForTeam to Declined (sessions + approve): question 3.
6. move WaitingForTeam to Withdrawn (the facilitator): question 3.
7. substitute PartlyCovered or Flagged to PartlyCovered or Covered: settled (R16 several instances; Flagged offers assign).

## Questions for the owner
1. PresumedHeld to Held when the team (or a late facilitator) says Held: LOGIC has no row; T25 keeps PresumedHeld and closes the flag. Add the row?
2. When the team offers a Not placed person the next cohort, the request is still created as the person's (self). OK?
3. A move request: may the team decline it and the facilitator withdraw it (both inferred)?
4. After a co-facilitator conflict, may the two facilitators settle it by agreeing (T25 does), or only the team ("the team's decision is final")?

## Tests
`test/cohort-logic.test.mjs` 120 (was 116), all green. Also green: grouping 25, groups 17, decisions 28, functions attendance 19, checkin 24, import 20, notplaced 24, onboarding 30, requests 27, waitlist 29.

## Third party
None.
