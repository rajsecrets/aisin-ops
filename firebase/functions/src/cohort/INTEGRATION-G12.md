# INTEGRATION G12: the nameless weekly feedback digest (E53, automation 42 `auto.digest`)

## Files (G12 owns)
- `firebase/functions/src/cohort/digest.js`: `planDigest`, `gather`, `compose`, `dueTimes`, `emailFacts` (pure); `scheduleDigest(deps, sessionId)`; `jobs.build`, `jobs.send`; callables `digestPreview`, `digestList`, `digestApprove`, `digestSkip`; `jobHandlers(deps)`, `callables(deps)`, `approvalHandlers(deps)`, `toHttpsError`.
- `firebase/functions/test/cohort-digest.test.js`: 19 tests, offline fakes (`node --test test/cohort-digest.test.js`).

## Depends on (must exist before deploy)
1. **T28 copy**: `digest.js` imports `./facilitator-dashboard.js` (`buildDigest`, `FD`, `ms`, `nextWeekdayAt`, `firstName`). Make that copy as INTEGRATION-T28.md section 1 says. The digest is NOT forked: page and email both come from `buildDigest`. Until the copy exists the test maps the import to `src/astro/member/cohort-facilitator.server.js`.
2. `node tools/bundle-shared.mjs` (settings.js, time.js under `firebase/functions/shared/`).

## Register
- `firebase/functions/package.json` `scripts.test`: add `test/cohort-digest.test.js`. `scripts.check`: `node --check src/cohort/digest.js`.
- `firebase/functions/index.js`:
```js
import { callables as digestCallables, jobHandlers as digestJobs, approvalHandlers as digestApprovals, scheduleDigest, toHttpsError as dgError } from './src/cohort/digest.js';
const dgDeps = { db, now: () => Date.now(), writeEvent, org: { homeZone }, jobs: /* checkin.js style adapter onto runner.schedule */, mail: /* T04 mail helper */, approvals /* admin-api.js approvals */ };
const dg = digestCallables(dgDeps);
for (const name of ['digestPreview', 'digestList', 'digestApprove', 'digestSkip'])
  exports[name] = onCall({ region: 'asia-south1', enforceAppCheck: ENFORCE_APP_CHECK }, async (req) => { try { return await dg[name](req); } catch (e) { throw dgError(e, HttpsError); } });
```
- T04 runner: `r.register('digestBuild', { run: (ctx) => digestJobs(dgDeps).digestBuild(ctx.data) })` and `digestSend` with `provider: 'email'`. Register **without** `automation`: digest.js reads `auto.digest` itself (Ask me first makes its own `digest` item; the runner's own approval would duplicate it). Dry run (`cohort.dryRun['auto.digest']`) is also handled inside.
- admin-api.js: pass `handlers: { ...digestApprovals(dgDeps) }` and add `digest: { power: 'feedback', act: 'screen' }` to `KINDS`.
- Call `scheduleDigest(dgDeps, sessionId)` when a session is created or moved (T20/T26) and when T24 sets a window Final. The job key dedupes repeat calls.

## Template (G3 / T22)
Sends `template: 'cohort/feedbackDigest'` (resolves to `cohort-feedback-digest`). Facts passed in `data`: `zone, now, testMode, firstName, cohortName, trackName, groupName, sessionNumbers, weeksLabel, weeksLabelLower, answers, valueAvg, runAvg, prepLine, worked[], better[], other[], minAnswers, actionPath`. Needed from G3: a `B['cohort-feedback-digest']` builder in `src/emails/cohort/data.mjs` mapping these to the template fields; optionally an `other` list ("Anything else") in the template.

## Firestore
- `digests/{groupId}_{weekKey}` server only (default deny; T28's callable reads it). States: `RolledOver, ToApprove, Ready, Sent, Skipped, Covered`. T28 should treat `Covered` like a rolled over record that was dealt with (it already hides it from "waiting").
- Indexes: single field `digests.groupId`, `digests.cohortId`; `answers.sessionId`; `sessions.groupId`.
- Events: `digest.build`, `digest.skip`, `digest.approve`, `digest.sent`, `digest.covered`, `email.digest` (counts and states only, never answer text).

## Decisions taken (owner to check)
- Weekly key is the digest date in the group's zone; each regular facilitator gets it at `digest.hour` on that date in their own zone. Substitutes never get it.
- Ask me first: built at the digest hour, sent when approved. Turning the digest Off after a build skips the unsent one.
- A visitor's answer counts in the host group's digest. Hidden comments are left out with no count (team preview shows the count).
- Nothing writes `hiddenFromFacilitator` yet: the admin Feedback screen needs a "Hide from facilitator" callable (owner to assign).

## Third party
None. npm dependencies: none.
