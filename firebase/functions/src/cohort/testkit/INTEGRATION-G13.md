# INTEGRATION G13: the real-life test kit

## Register
- Test file: add `test/cohort-testkit.test.js` to the `test` script in `firebase/functions/package.json` (in-memory, no emulator needed).
- No exports for `index.js`: the kit is never loaded by deployed functions.
- No new npm dependencies. It uses `firebase-admin` (already there) only for emulator mode and for its FieldValue sentinels.

## How to use
```js
import { createKit, runScenario, exampleScenario } from '../src/cohort/testkit/index.js';
const kit = await createKit({ mode: 'memory', start: '2030-03-01T04:30:00Z' }); // or mode: 'emulator'
await runScenario(kit, exampleScenario());
console.log(kit.report()); await kit.outbox.saveTo('outbox-review');
```
- Emulator mode refuses to start unless `FIRESTORE_EMULATOR_HOST` is local and the project is `demo-aisin`.
- Stepping: `kit.tasks.runNext()`, `kit.tasks.runDue({ until })`, `kit.tasks.runUntilDay(n)`; scenario actions `advance`, `runDue`, `runNext`.

## Wiring choices the coordinator should confirm
- Job shapes differ by module: `jobs.enqueue({key,name,runAt,payload})` (onboarding, checkin), `scheduler.enqueue({key,runAt,data})` (attendance, notplaced, requests, undo), `jobs.schedule({key,at,name,payload})` (waitlist), Cloud Tasks (jobs.js runner). The kit takes all four. Production needs one adapter onto the T04 runner.
- Feedback reads the window at `windows/{id}` (attendance's path) through `paths.window`. Feedback still writes its own marks at `attendance/...` while attendance keeps `marks/...`. Pick one.
- `placement.lateJoiner` calls `notplaced.start({ memberId })`; `slack.invite` calls `addToLogistics`; `waitlist.seatFreed` calls `waitlist.seatFreed`.
- The default email render is a review card. Plug in the T22 renderer with `createKit({ render })`.

## Bugs the example run found (see `kit.problems`)
1. `onboarding.js` writes events without `cohortId` (`offer.confirm`, `member.create`, `email.confirmed`), and the real `eventDoc` refuses them.
2. `calendar.js` writes `calendar.write` with an actor shape `writeEvent` refuses.
`createKit({ strictEvents: true })` turns these into failed steps.
