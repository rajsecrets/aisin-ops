# INTEGRATION-FX5: fixes from the whole-cohort simulation (test/sim-cohort)

Files changed: `wire.js`, `requests.js`, `notplaced.js`, `checkin.js`, `attendance.js`, `decisions.js`, `INTEGRATION-T26.md`; tests in `firebase/functions/test/cohort-{wire,requests,notplaced,attendance,decisions}.test.js`; `test/sim-cohort/` (shim removed, stories aligned with LOGIC).

For the coordinator
1. `firebase/functions/package.json` test list: add `test/cohort-wire.test.js`, `test/cohort-decisions.test.js` (and FX6's `test/cohort-weekly.test.js`). They are not in the list today.
2. `firebase/scripts/cast/build.mjs` line 73: `allowTrackChangeIn` belongs on the TARGET track (LOGIC 2.9). Move it to Governance as `['technical']`. The sim seed does this itself until then.
3. `createCohortWiring` takes an optional `queue` (default Cloud Tasks `cohortJobs`); index.js needs no change.
4. Nothing new to export from index.js: weekly.js runs through the runner, the session triggers and the uptime sweep (`cohortWeekly` cron).
5. Sessions get a new field `movedFromSessionId` (server written, checkin.js Moved instance).
