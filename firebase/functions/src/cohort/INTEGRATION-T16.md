# INTEGRATION T16: undo service

Files (T16 owns the first two; the two tests are new files with T16 names):
- `firebase/functions/src/cohort/undo.js`: `createUndoService`, `callables`, `UNDO`, `UndoError`, `holdIdFor`, `taskKey`
- `src/static/cohort/undo.js`: `showUndo`, `withUndo`, `createUndoController`, `UNDO_TEXT`, `UNDO_CSS`
- `firebase/functions/test/cohort-undo.test.js` (15 tests)
- `test/cohort-undo-toast.test.mjs` (10 tests)

## 1. Tests to register
- `firebase/functions/package.json` `scripts.test`: add `test/cohort-undo.test.js` (offline, no emulator).
  Also `scripts.check`: add `node --check src/cohort/undo.js`.
- Root `package.json` `test` list: add `test/cohort-undo-toast.test.mjs`.
- The functions test imports `../../../shared/settings.js` (the repo copy), as T03's tests do. In `index.js` use the
  bundled copy (below).

## 2. index.js wiring (functions)
```js
import { onCall, HttpsError } from 'firebase-functions/https';
import { onTaskDispatched } from 'firebase-functions/tasks';
import { onSchedule } from 'firebase-functions/scheduler';
import { createUndoService, callables as undoCallables, UndoError } from './src/cohort/undo.js';
import { getSetting } from './shared/settings.js';
import { writeEvent } from './src/cohort/events.js';          // T02
import { scheduler } from './src/cohort/jobs.js';             // T04: { enqueue({ key, runAt, data }), cancel(key) }

const undo = createUndoService({ db, scheduler, writeEvent, getSetting, executors: {
  // one entry per held action, each idempotent on job.jobKey (outbox dedupeKey, calendar request id):
  // 'decision.batch': T12, 'offer.decline' and 'participant.withdraw': T14, 'participant.remove': T24 or T30,
  // 'groups.publish': T18, 'request.cancelSwitch': T26 ...
}});
const undoFns = undoCallables(undo, { isAdminCaller });
const wrap = (fn) => async (req) => {
  try { return await fn(req); }
  catch (e) { if (e instanceof UndoError) throw new HttpsError(e.code, e.message); throw e; }
};
export const cancelUndo = onCall({ region: 'asia-south1', enforceAppCheck: ENFORCE_APP_CHECK, maxInstances: 5 }, wrap(undoFns.cancelUndo));
export const undoStatus = onCall({ region: 'asia-south1', enforceAppCheck: ENFORCE_APP_CHECK, maxInstances: 5 }, wrap(undoFns.undoStatus));
// the delayed task: Cloud Tasks queue 'cohortUndoRun', task name = key (taskKey), scheduleTime = runAt
export const cohortUndoRun = onTaskDispatched({ region: 'asia-south1', retryConfig: { maxAttempts: 5, minBackoffSeconds: 10 }, rateLimits: { maxConcurrentDispatches: 6 } },
  async (req) => { await undo.run({ holdId: req.data?.holdId }); });
// safety net for a lost task or a crashed run
export const cohortUndoSweep = onSchedule({ region: 'asia-south1', schedule: 'every 1 minutes' }, async () => { await undo.sweep(); });
```
If T04's scheduler has another shape, a two-line adapter is enough: `enqueue` must schedule `cohortUndoRun` with
`data` at `runAt` under the name `key`; `cancel(key)` deletes that task (errors are ignored).

Other tasks' callables (T12, T14, T15, T18, T24, T26, T30) do not run the action: they call
`undo.hold({ cohort, trackId, actor: { uid, role }, kind, objectRef, payload, jobKey, automation, reason })` and return
its result (`{ holdId, secondsLeft, seconds, runAt }`) to the browser.

## 3. writeEvent contract assumed (T02)
`writeEvent(tx, { cohortId, type, actor: { uid, role }, object, before, after, reason })`, called inside the
transaction. Types written: `undo.hold`, `undo.cancel`, `undo.start`, `undo.retry`, `undo.run`, `undo.skip`,
`undo.fail` (all match `EVENT_TYPE`); `object` is `undoHolds/<holdId>` (matches `OBJECT_REF`). `cohortId` is passed
because `eventDoc` requires it; drop it if T02 takes it from elsewhere.

## 4. Firestore
New server-only collection `undoHolds/{holdId}` (`holdId` = `u` + 40 hex of sha256(jobKey)). No rules change: the
final `match /{document=**}` denies every browser read and write, and the Admin SDK skips rules. Suggested composite
index: none (the sweep queries `status in [held, running]` only). Optional TTL policy on `doneAt` (30 days).

## 5. Browser
```js
import { withUndo } from '/static/cohort/undo.js';   // the path the build copies src/static/cohort to
await withUndo({
  start: () => callFn('sendDecisionBatch', { cohortId, trackId }),
  cancel: (holdId) => callFn('cancelUndo', { holdId }),
  message: 'Sending 12 decisions',
});
```
The toast styles itself with brand tokens (a constructed stylesheet, so a strict style-src CSP is fine; `<style>`
fallback). T05 may copy `UNDO_CSS` into `src/styles/admin-v2.css` instead; the classes are `.undo-toasts`,
`.undo-toast`, `.undo-msg`, `.undo-count`, `.undo-btn`, `.undo-x`, `.undo-live`. On phones it sits 88 px up, over the
bottom tab bar, with 16 px gutters.

## 6. Behaviour notes for the coordinator
- System actors (`actor.uid === 'system'`) hold 0 seconds: same path and events, no wait (no one can see a toast).
- An automation named on the hold is read again when the hold runs; if it was turned Off meanwhile the action is
  skipped (event `undo.skip`).
- Test mode is read at hold time from `cohort.testMode === true` and passed to the executor as `testMode`. If the
  cohort record keeps test mode elsewhere, pass `isTestMode: (cohort) => ...` to `createUndoService`.
- npm dependencies: none. Third party code: none.
