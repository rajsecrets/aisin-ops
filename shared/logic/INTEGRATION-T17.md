# T17 integration: grouping algorithm

Files: `shared/logic/grouping.js` (pure, imports only `shared/settings.js` and `shared/time.js`), `test/cohort-grouping.test.mjs` (25 tests, `node --test test/cohort-grouping.test.mjs`).

## To register (coordinator)
1. `package.json` `test` script: add `test/cohort-grouping.test.mjs`.
2. `shared/logic/index.js` (not owned by T17): optionally add
   `export * as grouping from './grouping.js';`
   T18 and the suggestion job can also import `shared/logic/grouping.js` directly.
3. If `shared/` is bundled into `firebase/functions/shared/` for the suggestion job (E19), include `shared/logic/grouping.js`, `shared/time.js` and `shared/settings.js`.

No npm dependencies. No rules, routes, pages or templates.

## Contract notes for T18, T19 and the E19 job
- `prepareTrack({ trackId, firstWeekStart, homeZone, groupZone?, sessionCount, sessionMinutes, people, existingGroups? })` once per track, then `heatMap`, `bestTimes`, `suggestGroups`, `checkGroup`, `notPlacedOptions` on the result. `trackSizes(cohort, trackId)` reads the sizes through `getSetting` (session length key `sessionLengthMin`).
- people: `{ id, role, trackId, zone, slots, maxGroups?, unavailableDates? }`; `slots` are the member's `availability` slot ids, `zone` their `tz`. A person without a zone is never guessed (reason `noZone`).
- Group schedule `weekday` is read as the index in `WEEKDAYS` of `shared/time.js` (0 = Monday). The schema only says 0 to 6; please confirm this with T18 and T20.
- Suggestions fill to `groupTarget`; seats up to `groupMax` are left for the Not placed flow. Not placed reasons: `noZone`, `noHours`, `tooShort`, `noTimeFits`, `noGroupFits`, `seatAvailable`.

## Third party
None. bluedotimpact/cohort-scheduling-extension has no licence (GitHub API: `license: null`), so no code or text was taken from it.
