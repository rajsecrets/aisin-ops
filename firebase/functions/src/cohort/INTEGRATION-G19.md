# INTEGRATION-G19: the REVIEW-CODE.md fixes (cohort backend 2.11)

G19 fixed the code review findings in the files it was given. This lists what other owners or the coordinator must
change, because the fix touches a file G19 may not edit.

## 1. Tests to register (`firebase/functions/package.json` `scripts.test`)
- New: `test/cohort-decisions.test.js` (T12 had no test file).
- New helper (not a test, do not list): `test/cohort-strict-events.js`, a writeEvent fake that runs the real
  `events.js` `buildEvent` and insists on `{ db }`.
- Changed and green: cohort-onboarding, -undo, -waitlist, -notplaced, -import, -calendar, -slack, -team, -jobs, -events.
- `scripts.check`: add `node --check src/cohort/decisions.js` if it is not there.

## 2. writeEvent (H7, C08)
- Every module G19 owns now calls `deps.writeEvent(tx, input, { db })`, so the raw `events.js` `writeEvent` works as
  the dep. `events.js` also exports `writeEventWith(db)` for wiring that wants a bound one.
- Not G19's: `feedback.js` (W7) calls `deps.writeEvent(tx, input)` with two arguments (lines ~472, 505, 518). Pass the
  bound writer to it, or add `{ db: deps.db }` there.

## 3. Test mode (H1, C10)
- onboarding, decisions, notplaced and undo read `testModeOn(cohort, automation)` from `jobs.js` (absent means ON).
- Not G19's: `feedback.js` line ~529 `notify: !cohort.testMode` pushes to the real person when the field is absent.
  Use `!testModeOn(cohort, null)`.

## 4. Operator powers (H6, C1, C2, C3, L3)
- One helper: `team.js` `livePowers({ staff, auth, cohort, cohortId, now })` (2-step through `defaultTwoStep`, and
  `accessEndsAt`). Used by the defaults in `waitlist.js`, `notplaced.js` (also needs a verified email now, and refuses
  an operator placing themselves: `conflict`) and `import.js` (fails closed with no cohort record). `decisions.js`
  `resolveActor` uses `defaultTwoStep` too.
- L3 (owner item O3): `TRUST_GOOGLE_SIGN_IN_AS_TWO_STEP` stays `true` until the owner decides. Every module reads it
  through `defaultTwoStep`, so one switch changes them all.
- Not G19's (RULES-ATTACK C1): `checkin.js` and `digest.js` local actor defaults, and `requests.js` (it imports
  notplaced's `defaultActorFor`, which is now correct). Pass `wire.js`'s actor or use `livePowers`.

## 5. Undo (H4, M7, C04)
- `onboarding.js` now calls the real T16 service: `undo.hold({ cohort, trackId, actor, kind, objectRef, payload,
  jobKey })` outside its transaction and `undo.cancel({ holdId, caller })`. Its callables keep their names;
  `declinePlace` and `leaveCourse` return `{ undoId: holdId, until, seconds }`.
- Register the executors: `createUndoService({ executors: { ...onboarding.undoExecutors(cohortDeps), ... } })`
  (kinds `onboarding.declineCommit`, `onboarding.leaveCommit`). The `undoForOnboarding` adapter in INTEGRATION-ALL 3.3
  is no longer needed: pass the T16 service as `undo`.
- `undo.js` makes a fresh hold (`jobKey#2`, `#3` ...) when the last one for the same key was cancelled, skipped or
  failed; a done hold is still reused.

## 6. Job names and shapes (M6, C05, C06, C07)
- Names without dots, as T04 requires:
  - onboarding: `onboardingNudge`, `onboardingWelcome` (handlers `onboarding.jobs.nudge`, `.welcome`, each
    `(deps, payload)`); it enqueues `slackJoin`, `slackLeave` (T21 `slackJobs`), `waitlistSeatFreed` (T15),
    `notPlacedLateJoiner` (T19: `notplaced.start({ memberId: `${cohortId}_${uid}`, reason: 'lateJoiner' })`),
    `calendarRemoveGuest` (T20: no job spec exists yet; the coordinator wraps `calendar.removeSeriesGuest`).
    `onboarding.JOB` lists them.
  - waitlist `handlers`: `waitlistExpire`, `waitlistRemind`, `waitlistRelease`, `waitlistClose`, `waitlistSweep`, and
    the new `waitlistSeatFreed`.
  - decisions: `decisionsRun` (`decisions.RUN_JOB`).
- Shapes: not unified. Each module keeps its own `jobs` interface and `wire.js`'s adapter (INTEGRATION-ALL C05) maps
  them to `runner.schedule`:
  - onboarding `jobs.enqueue({ key, name, runAt, payload })`; waitlist `jobs.schedule({ key, at, name, payload })`;
    decisions `schedule({ key, runAt, task, payload })`; notplaced and undo `scheduler.enqueue({ key, runAt, data })`;
    slack already exports T04 specs. Moving them to `{ job, objectRef, version, cohortId, trackId, runAt, data }`
    needs a version on the object: `memberDoc` is strict and has no `version`, so a member-keyed job would always be
    version 0. That needs a schema field first (G10), then each module.

## 7. Email facts and the outbox (C16, C17, G3 "Caller changes")
- onboarding nudge and welcome: an outbox row `outbox/{dedupeKey}` created in the same transaction as the event
  (M3), facts only: `confirmDeadlineAt`, `confirmPath` (nudge, last call); `publishAt`, `slackUrl`, `hoursPath`
  (confirmed). Optional dep `queueMail(tx, row)` (the testkit's `outbox.queueMail` fits).
- decisions: no longer writes `mail/`; an outbox row `outbox/dec_<hash>` with the template name and facts
  (`firstName`, `cohortName`, `trackName`, `confirmDeadlineAt`, `confirmPath`, `accountPath`, `bookingUrl`, `role`),
  `toPersonId` and `toEmail`. The outbox drain (INTEGRATION-ALL C17) must send it.
- waitlist: `notify` data carries `expiresAt` (ISO) and `confirmPath`, not the `deadline` object.
- notplaced: `notPlacedChoice` carries `groups [{ name, facilitators: [], startAt, sessionMinutes, groupZone,
  pickPath }]`, `pickBy`, `choosePath`, `hoursPath`; `groupAnnounced` and `newGroupMember` carry `groupName,
  firstStartAt, fromSession, sessionMinutes, groupZone, groupPath`. Missing: facilitator first names and the member's
  `memberName`; notplaced has no name lookup. Add a `nameOf(uid)` dep, or let the outbox drain fill names from `users/`.

## 8. The testkit (G13, `src/cohort/testkit/`, not G19's): 1 test fails until these change
- `index.js` line ~184: route onboarding by `onboarding.JOB`:
  `tasks.handle(onboarding.JOB.nudge, (t) => onboarding.jobs.nudge(deps, t.payload));` and the same for `welcome`.
- `index.js`: `tasks.handle(onboarding.JOB.lateJoiner, (t) => notplaced.start({ memberId: ..., reason: 'lateJoiner' }))`;
  drop the `'waitlist.seatFreed'` line (`waitlist.handlers.waitlistSeatFreed` is registered by the loop).
- `fakes.js` `fakeUndo`: the T16 shape (`hold({ cohort, actor, kind, objectRef, payload, jobKey })` -> `{ holdId,
  runAt, seconds }`, `cancel({ holdId, caller })` -> `{ ok }`), or use the real `createUndoService` with
  `onboarding.undoExecutors(deps)`.
- `scenario.js` line 66 writes offers with `uid`; T12's shape is `personId` (onboarding still reads `uid` as a
  fallback, so this works today).

## 9. Records and rules
- `import.js` writes T15's shape at `waitlists/{c}_{t}/entries/{applicationId}` (checked with `waitlistEntryDoc`) and the
  list record `waitlists/{c}_{t}` (`waitlistListDoc`). Drop T11's `waitlist/` rules block; nothing writes `waitlist/`.
- `decisions.js` waitlist entries now match `waitlistEntryDoc` exactly (no `batchId`, `version`; `offeredCount: 0`).
- Event object refs for waitlist entries: `waitlistEntries/{c}_{t}_{applicationId}`; waitlist approvals are
  `approvals/{kind}_{c}_{t}` (was `kind:c:t`, which events.js refused).
- `waitlist.wire()` no longer exports `cohortOfferDecline` (L4). Remove it from `index.js` if registered.

## 10. Not done
- M2: the `If-Match` etag on Calendar PATCH. The commit now checks the version in its transaction and puts Google back
  on the newer time when a stale move lost the race; an etag would also stop the stale PATCH itself.
