# INTEGRATION T25: facilitator check-in

Files (all new):
- `firebase/functions/src/cohort/checkin.js`: `callables`, `jobHandlers`, `jobs`, `onSessionWrite`, `scheduleCheckin`,
  `schedulePlan`, `planCheckIn`, `timesOf`, `CheckinError`, `toHttpsError`, `JOB_NAMES`, `TEMPLATES`, `ATTENDANCE_HOOK`
- `firebase/functions/test/cohort-checkin.test.js` (24 tests, offline, fakes only)
- `src/astro/member/checkin.main.html` (the page body and its module script), `src/astro/member/checkin.css`

## 1. Tests to register
- `firebase/functions/package.json` `scripts.test`: add `test/cohort-checkin.test.js`; `scripts.check`: add
  `node --check src/cohort/checkin.js`.
- The test reads `shared/` from the repo when the bundled copy is missing (same hook as T14's test).

## 2. index.js wiring (functions)
```js
import { onCall, HttpsError } from 'firebase-functions/https';
import { onDocumentUpdated } from 'firebase-functions/firestore';
import { FieldValue } from 'firebase-admin/firestore';
import { callables as checkinCallables, jobHandlers as checkinJobs, onSessionWrite, toHttpsError as checkinError } from './src/cohort/checkin.js';

const checkinDeps = {
  db, now: () => Date.now(), org: { homeZone },          // homeZone from the org record, never hard coded
  writeEvent: (tx, e) => writeEvent(tx, e, { db }),       // T02
  jobs: { enqueue: (j) => runner.schedule(...), cancel: (key) => runner.cancel(...) },   // T04, same adapter as T14
  mail,                                                   // T22 outbox: send({ template, cohortId, uid, zone, data, testMode, dedupeKey, urgent })
  push,                                                   // T29, optional
  approvals,                                              // add(tx, ...) and resolve(tx, { kind, subject, by, reason })
  deleteField: () => FieldValue.delete(),
  actorFor,                                               // T10 (optional; defaults to reading staff/{uid})
  formShare,                                              // T23 or T24: async (session, sessionId) -> { sent, expected }
  nameOf,                                                 // first name of a uid, optional
};
const ck = checkinCallables(checkinDeps);
const wrapCk = (fn) => async (req) => { try { return await fn(req); } catch (e) { throw checkinError(e, HttpsError); } };
export const checkInView = onCall({ region: 'asia-south1', enforceAppCheck: ENFORCE_APP_CHECK, maxInstances: 5 }, wrapCk(ck.checkInView));
export const submitCheckIn = onCall({ region: 'asia-south1', enforceAppCheck: ENFORCE_APP_CHECK, maxInstances: 5 }, wrapCk(ck.submitCheckIn));
export const undoCheckIn = onCall({ region: 'asia-south1', enforceAppCheck: ENFORCE_APP_CHECK, maxInstances: 5 }, wrapCk(ck.undoCheckIn));
// a check-in written straight through the rules (sessionCheckInOk) is applied, or put back when not allowed
export const cohortCheckInWrite = onDocumentUpdated({ region: 'asia-south1', document: 'sessions/{sessionId}' },
  (ev) => onSessionWrite(checkinDeps, { sessionId: ev.params.sessionId, before: ev.data.before.data(), after: ev.data.after.data() }));
```
Job handlers (T04 `runner.register`), one per name in `JOB_NAMES`; `checkinJobs(checkinDeps)` maps name to handler:
| Job | When | Automation |
| --- | --- | --- |
| `checkin.ask` | session end (E27); also moves Scheduled or Live on to Ended | `auto.checkinAsk` |
| `checkin.reminder` | end + `checkin.reminderHours` (E28) | `auto.checkinReminder` |
| `checkin.noCheckin` | window close (E29): Unconfirmed + `noCheckin` approval | `auto.noCheckinFlag` (status change always) |
| `checkin.deadline` | `checkInDeadlineAt`: Unconfirmed to PresumedHeld | rule |
| `checkin.newDateDue` | Not held + `notHeld.newDateDays`: `notHeldNoDate` approval (E35) | `auto.newDateAfterNotHeld` |
| `checkin.notHeldNotice` | Not held + `undo.seconds`: group notice (E30) | rule |
| `checkin.decided` | the team decided: both facilitators told (case 1) | rule |

Each handler is idempotent (version check, a `sent` map per dedupe key in `checkins/{id}`, the outbox `dedupeKey`).

## 3. Who calls what
- **T18 / T20 (publish) and T26 (move, new date, add a session)**: call `scheduleCheckin(checkinDeps, sessionId)` after
  every create or move of a `sessions/{id}` doc. Keys carry the version, so old jobs do nothing after a move.
- **T24**: please register a handler for `attendance.checkinChanged` (`ATTENDANCE_HOOK`), payload
  `{ cohortId, sessionId, from, to, newSessionId?, opensAt?, closesAt? }`. It fires on every status change caused by a
  check-in, the deadline (PresumedHeld) and a Moved instance (open its window from `opensAt` to `closesAt`, void the old
  window's answers and ask those senders again: case 8). Marks, voids, misses and correction emails (E46, E50,
  case 7) stay with T24. T24 should NOT also write Unconfirmed at the window close or PresumedHeld at the deadline:
  `checkin.noCheckin` and `checkin.deadline` do it here.
- **T26**: the page links "Pick a new date" to `/account/requests?kind=newDate&session=<id>`. A new instance of the
  same group and session number created after the Not held settles `checkin.newDateDue`.
- **T28**: the facilitator Today card can reuse `checkInView` (same items) or link to `/account/checkin`.

## 4. Page registration (the coordinator)
- `src/astro/member/data.ts`: add `'account/checkin'` to `Member`, import `checkin.main.html?raw` and `checkin.css?raw`,
  spec `{ title: 'Check-in · AI Safety India', description: 'Tell us after each call whether your session was held, moved or not held.' }`
  (noindex, like the other account pages). `MemberPage.astro` adds the page css for `account/checkin`.
- `src/astro/pages/account/checkin.astro`: `<MemberPage page="account/checkin" />`.
- `tools/astro-pages.mjs` `NEW_PAGES`/`SINGLE_SOURCE` (Astro only, no Python twin); `docs/migration/url-inventory.json`
  `/account/checkin` (private, noindex).
- The script imports `/esc.js` and, optionally, `/cohort/undo.js` (T16 `showUndo`); without it a local toast shows.

## 5. Email templates (T22)
`cohort/checkinAsk` (groupName, number, when, path), `cohort/checkinReminder` (+ changeUntil),
`cohort/notHeldNotice` (groupName, number, when), `cohort/checkinDecided` (groupName, number, when, result, note).
Ask and reminder are urgent (no night wait, LOGIC 3.3 rule 2).

## 6. Firestore
New server-only collection `checkins/{sessionId}` (history of every check-in, the conflict flag, the apply marker).
No rules change: the final deny-all covers it. No new index (queries: `groups` by `facilitatorUids` array-contains,
`sessions` by `groupId in` + `status in`, `sessions` by `substituteUids` array-contains, `sessions` by `groupId`);
the `groupId in` + `status in` pair may ask for a composite index (groupId asc, status asc) on first run.

## 7. Notes for the spec owners
- `shared/logic/session.js` has no row for the co-facilitator conflict (Held, NotHeld or Ended to Unconfirmed, LOGIC
  2.7 last paragraph) nor PresumedHeld to Held; checkin.js handles both outside the table (conflict goes Unconfirmed;
  a Held answer on PresumedHeld keeps PresumedHeld and closes the flag). Suggest adding the rows.
- `sessionDoc` has no `newDateDueAt` (LOGIC object 22): the due time is the `checkin.newDateDue` job instead, and the
  view shows it from `checkins/{id}.notHeldSince` + `notHeld.newDateDays`.
- G-A4 (case 3) is applied as LOGIC says, at check-in time. A check-in at the end of a call often comes before most
  forms are in, so "Only 1 of 8 sent the form" may show often. Owner may prefer to check only after the window closes.

## Third party
None.
