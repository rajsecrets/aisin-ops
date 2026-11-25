# INTEGRATION T04: job runner

## Files
- `firebase/functions/src/cohort/jobs.js` (the runner, helpers, Firebase bindings)
- `firebase/functions/test/cohort-jobs.test.js` (35 tests, offline: in-memory Firestore, fake queue, fake event writer)

## Register
- `firebase/functions/package.json` `scripts.test`: add `test/cohort-jobs.test.js` (offline, no emulator).
- `firebase/functions/package.json` `scripts.check`: add `node --check src/cohort/jobs.js`.
- npm dependencies: none. Cloud Tasks goes through `firebase-admin/functions` (`getFunctions().taskQueue()`) and `firebase-functions/tasks` (`onTaskDispatched`), both already installed.
- `tools/bundle-shared.mjs` must run first: `defaultRunner()` imports `../../shared/settings.js`, and `events.js` (T02) imports `../../shared/schemas/cohort*.js`. Today `firebase/functions/shared/` has neither, so `defaultRunner()` and `events.js` can not load until the copy is refreshed. The test imports the repo's `shared/settings.js` directly, so it passes now.
- `firebase/functions/index.js`: one task function for every job, plus scheduler functions as tasks need them:
```js
import { defaultRunner, taskFunction, scheduleFunction } from './src/cohort/jobs.js';
let runnerP;
const getRunner = () => (runnerP ??= defaultRunner().then((r) => { registerCohortJobs(r); return r; }));
export const cohortJobs = await taskFunction(getRunner);   // the queue name defaultRunner uses ('cohortJobs')
// example sweep: export const cohortNightly = await scheduleFunction(getRunner, 'nightlyCheck', { everyMinutes: 1440 }, fn);
```
  `registerCohortJobs(r)` is a coordinator file that calls `r.register(job, spec)` for each task's handlers (T15, T19, T20, T21, T23, T24, T25 and the rest). Top level await is fine in an ES module; if the coordinator prefers sync exports, wrap with `onTaskDispatched` directly and call `(await getRunner()).dispatch(req.data)`.

## How a task uses it
```js
runner.register('feedbackOpen', {
  automation: 'auto.feedbackOpen',            // mode read at fire time; omit for a rule (always runs)
  provider: 'email',                          // optional rate limit: email, calendar, meet, slack, push (LIMITS)
  approval: { kind: 'removal', power: 'people' }, // Ask me first: the Approval kind and the power with approve
  plan: async (ctx) => ({ ... }),             // dry run and the Approval preview; must not write
  run: async (ctx) => { ... },                // the work; idempotent on ctx.key
  onGiveUp: async (ctx, err) => { ... },      // after retries end (E72: raise calendarFailed or googleSignIn)
  maxAttempts: 10, maxAgeMs: 24 * 3600e3, backoff: { baseMs, maxMs }, version: async (ctx) => n,
});
await runner.schedule({ job: 'feedbackOpen', objectRef: 'sessions/s1', version: 2, cohortId, trackId, runAt, data });
```
- Keys come from T02 `keys.js` (`jobKey(objectId, job, version)`, `taskName(key)`); the object's `version` field (0 when absent) is checked when the job fires (I42).
- `ctx`: `key, job, objectRef, objectId, version, cohortId, trackId, data, cohort, mode, testMode, teamEmails, dryRun, approval, actor, reason, attempt, now, db, writeEvent(tx, input), message(msg)`. `ctx.message()` sends to the team only, marked TEST, while test mode is on; it throws rather than fall back to the real person. T20 calendar `ctx` fields are all there.
- Throw `RetryLater` (with `retryAfterMs`) for a quota or a busy service, `PermanentError` to stop. HTTP 429 and 5xx, gRPC 4/8/10/13/14, Google `rateLimitExceeded`, Slack `ratelimited` and network resets retry by themselves.
- `runner.approve(approvalId, { uid, role, power })` runs an Ask me first item. The callable that calls it (T08 Needs you) checks `approve` plus `powerNeeded` first; the runner does not check powers.
- `runner.dryRun(input)` returns `{ mode, testMode, would: 'run' | 'ask' | 'skip', reason, plan }` and writes nothing.
- `runner.cron(name, { everyMinutes }, fn)` runs `fn` once per period however often Cloud Scheduler fires.
- T16 undo expects `scheduler.enqueue({ key, runAt, data })` and `cancel(key)`: register an `undoRun` job and map those two calls onto `runner.schedule` and `runner.cancel` (a two line adapter, as T16's notes say).

## Cohort record fields read (please add to `shared/schemas/cohort.js` `cohortConfig`, it is passthrough today)
- `testMode`: `true | false | { all?: boolean, 'auto.<name>'?: boolean }`. Absent means ON (BUILD-PLAN: everything starts in test mode until the team switches it on).
- `testRecipients`: list of team emails that test mode sends to (or pass `teamEmails(cohort)` in deps).
- `dryRun`: `{ 'auto.<name>': true }` makes that automation's timers record their plan and act on nothing.
- Modes come through `getSetting` (T03); both the old `automatic/ask/off` and the schema's `Automatic/AskFirst/Off` are read.

## Firestore
- New server only collections (Admin SDK): `jobs/{taskName}` (the ledger), `jobRate/{provider}_{windowMs}_{n}` (rate counters), and `approvals/{kind}_{subject}` (LOGIC object 30). Default deny covers them; an explicit block if wanted: `match /jobs/{id} { allow read, write: if false; }` and the same for `jobRate`. `approvals` needs a read rule for team members with `approve` (T08 owns that screen), not written by T04.
- TTL policies to turn on: `jobRate.expireAt`. Optional: a TTL on old `jobs` entries (not set by the runner).
- Events written (through T02 `writeEvent`, keyed so a retry never logs twice): `approval.create`, `approval.update`, `approval.done`, `job.fail`.

## Google Cloud setup (owner, before real use)
- The Cloud Tasks API on in `aisafetyindia-nov2026`; the queue is made on deploy of `cohortJobs` (asia-south1).
- Cloud Tasks schedules at most 30 days ahead: later jobs hop (re-queue themselves) until their time.

## Third party
None.
