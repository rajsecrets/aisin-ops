# INTEGRATION G21: admin People and Sessions actions

Files (all new): `firebase/functions/src/cohort/admin-actions.js`, `firebase/functions/test/cohort-admin-actions.test.js`, this file.

Tests: `cd firebase/functions && node --test test/cohort-admin-actions.test.js` (23 tests, offline: test kit memDb, strict writeEvent, fake runner, calendar, attendance, undo). Add the file to the functions test list.

## 1. Callables (`firebase/functions/index.js`)

```js
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { createAdminActions } from './src/cohort/admin-actions.js';
// runner: the T04 default runner; calendar: the T20 service; attendance: the T24 service; rq: the T26 service; undo: T16
const aa = createAdminActions({ db: getFirestore(), isAdmin: (a) => isAdminCaller(a), authAdmin: getAuth(), runner, calendar, attendance, onSessionMoved: rq.onSessionMoved, undo, logger });
const wrap = (fn) => onCall({ region: 'asia-south1' }, async (req) => {
  try { return await fn(req); }
  catch (e) { if (e.name === 'AdminActionError') throw new HttpsError(e.code, e.message, { reason: e.reason, problems: e.problems }); throw e; }
});
export const remindFeedback       = wrap(aa.callables.remindFeedback);
export const cohortEmailSelected  = wrap(aa.callables.cohortEmailSelected);
export const cohortAddFacilitator = wrap(aa.callables.cohortAddFacilitator);
export const cohortSkipWeek       = wrap(aa.callables.cohortSkipWeek);
export const cohortAddSession     = wrap(aa.callables.cohortAddSession);
for (const [name, spec] of Object.entries(aa.jobs)) runner.register(name, spec);   // adminSkipFollowUp, adminAddFollowUp
// T16: add aa.executors to createUndoService({ executors }) (kinds adminActions.remindFeedback, .emailSelected, .addFacilitator, .skipWeek, .addSession)
```
If `undo` is passed, every action returns `{ state: 'held', holdId, seconds }` first; the screens must show T16's Undo toast for that state. Without `undo` they run at once.

## 2. Payloads (for T30 `people.client.js` / `sessions.client.js`; add to `CALLABLES` and replace the `data-soon` buttons)

| Button | Callable | Data | Power | Result |
|---|---|---|---|---|
| Remind the N left | `remindFeedback` (name T30 already uses) | `{ cohortId, sessionId }` | sessions or attendance | `{ state: sent, already, nobody, sent, left, expected }`; refused `windowClosed` |
| Email selected | `cohortEmailSelected` | `{ cohortId, uids (1 to 100), subject (3 to 120), body (10 to 4000, plain text), requestId (8 to 64 of A-Za-z0-9_-, made once per compose) }` | emails | `{ state: sent or already, sent, skipped (opted out or bounced) }`; refused `notInCohort` with `problems` |
| Add facilitator | `cohortAddFacilitator` | `{ cohortId, email, name, trackId, confirmSpelling? }` | people | `{ state: checkSpelling, suggestion }` (ask "did you mean", resend with `confirmSpelling: true`), `added` with `invite: queued, waiting or off`, or `already` |
| Skip a week for all | `cohortSkipWeek` | `{ cohortId, weekOf: 'YYYY-MM-DD' (any home zone date in the week), groupId?, trackId?, reason?, preview? }` | sessions | preview: `{ groups: [{ sessions: [{ from, to }] }], problems }`; done: `{ groups: [{ groupId, state: skipped, already or changed }] }`; refused `cannotSkip` (problems: started, pastAccessEnd, clash, facilitatorClash) |
| Add session | `cohortAddSession` | `{ cohortId, groupId, number (the group's last number + 1), startsAt (UTC ms), reason?, preview? }` | sessions | `{ state: added or already, sessionId }`; refused `badNumber`, `badStart`, `clash`, `pastAccessEnd`, `tooManySessions` |

## 3. Decisions taken here (owner can change)
- Skip a week = shift (LOGIC E32 "count stays, the series grows one week"): every Scheduled session of the group from that week on moves 7 days later in the group's zone (DST safe, `addDaysInZone`), version + 1, `movedFrom`, `checkInDeadlineAt` recomputed. A week where any chosen session already started is refused. One transaction per group; marker `sessionSkips/{cohortId}_{groupId}_{monday}` makes it idempotent.
- `auto.skipAdd` governs the follow-up (calendar and the R10 notice) through the T04 job: Automatic runs, Ask me first makes one approval per group (kind `skipAdd`, power `sessions`), Off leaves the calendar to the team. Windows always follow (`auto.feedbackOpen` is Locked).
- Remind by hand is a team action, so `auto.feedbackReminder` Off does not block it. One manual reminder per person per instance version.
- Test mode: `jobs.js testModeOn` (ON when the cohort never set it) is copied into every outbox row; the jobs pass `ctx.testMode` to the calendar.

## 4. Hooks needed from other owners
- **T22** (`src/emails/cohort/`): a NEW template `cohort-team-note` (template key `teamNote`; facts `subject`, `body` plain text, `firstName`, house style, no links added). `facilitatorInvite` already maps to `cohort-facilitator-welcome`; it gets `accountPath`, `name`, `invitedEmail`. `feedbackReminder` gets `number, startAt, closesAt, windowHours, groupName, groupZone, formPath, byTeam`. `sessionSkipped` gets `kind, number, startAt, newStartAt, groupName, groupZone, sessionMinutes`.
- **Outbox sender (T04 mail helper)**: the facilitator invite row has `toEmail` and no `toPersonId` when the person has no account yet; send to that address (test mode still to the team).
- **T14 / facilitator acceptance**: for an invite with `personId: null` (`facilitators/{cohortId}_e<hash>`), on acceptance with the exact invited email (I35) set `personId` and create `members/{cohortId}_{uid}` role facilitator. With a known verified account this module already makes the member record (status Invited).
- **Approvals (G1 admin-api handlers)**: kind `facilitatorInvite` approve should write the stored `payload.mail` as the outbox row (create, dedupe by `key`). Kind `skipAdd` is a T04 job approval (`runner.approve`).
- **T24 / eligibility (E54)**: after Add session a group has more sessions than the track's `sessionCount`; count the group's own non-cancelled sessions (`groupDoc` is strict, so no per-group count field was written).
- **T30**: reads `feedbackWindows/{id}`; T24 and the schema use `windows/{id}`. This module reads `windows/{id}`. One of the two should change.
- **Rules**: none for the browser. New server-only collections `teamEmails/{cohortId}_{requestId}` and `sessionSkips/{id}`: the catch-all deny covers them; no index beyond `facilitators (cohortId, invitedEmail)` and `groups (cohortId, facilitatorUids CONTAINS)` (T30 already asks for the second).

## 5. npm deps and third party
None.
