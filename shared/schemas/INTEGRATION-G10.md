# INTEGRATION G10: schema asks from the build agents

Files: `shared/schemas/cohort.js`, `shared/schemas/cohort-limits.js`, `firebase/test/cohort-limits.test.mjs`, `test/cohort-schema-extra.test.mjs` (new).

## 1. Register
- `package.json` `npm test`: add `test/cohort-schema-extra.test.mjs`.
- Run `node tools/bundle-shared.mjs` so `firebase/functions/shared/` gets the new `cohort.js` and `cohort-limits.js`.

## 2. What was added (all existing shapes still pass; every new field is optional)
| Ask | Where |
| --- | --- |
| T04 `testMode`, `testRecipients`, `dryRun` | `cohortConfig` (absent testMode = on) |
| T09 `format`, `number`, `duplicatedFrom`, `createdBy`; day-time objects and lists in `settings.windows`; cohort level of the track numbers | `cohortConfig`, `settingsDoc`, new `trackDefaults` map |
| T08 `firstWeekStart`, T15 `homeZone` | `cohortConfig` |
| T24 kind `attendanceClaim`, T26 kind `move` | `REQUEST.kinds`, `statuses`, `power` |
| T25 `newDateDueAt` | `sessionDoc` (and `checkinLogDoc`) |
| T26 `groupJoinedAt`, `notHeldForThem`; G7 `maxGroups`, `unavailableDates` | `memberDoc` |
| G7 `version` | `groupDoc` |
| New server only records | `waitlistListDoc`, `waitlistEntryDoc`, `windowDoc`, `markDoc`, `correctionDoc`, `checkinLogDoc`, `digestDoc`, `approvalDoc`, `pushDeviceDoc` |

## 3. Owner of `shared/settings.js` (T03)
`getSetting` should read `cohort.trackDefaults[key]` between the track override and the default for the track numbers (`groupMin`, `groupTarget`, `groupMax`, `visitorCap`, `facilitatorsPerGroup`, `maxMissed`, `reflectionRequired`, `projectRequired`), and `storageOf` should report `cohort: 'trackDefaults'` for them.

## 4. Changes other tasks must make
- **Waitlist, one shape (T15's, LOGIC 1.1 #17):** `waitlists/{cohortId}_{trackId}/entries/{applicationId}` with `{ applicationId, personId, cohortId, trackId, rank, state, offeredCount, lastOfferId, closedAt?, createdAt, updatedAt }`. **T11** `import.js` must write there (use `waitlistEntryPath`), rename `uid` to `personId`, add `offeredCount: 0`, and use the application id as the entry id. T15 keeps its code.
- **Window and mark names differ:** T24 writes `windows/{sessionId}` and `marks/{cohortId}_{uid}_{k}`; T23 reads `feedbackWindows/` and writes `attendance/`. The schemas follow T24 (the engine). T23 should switch its `PATHS` defaults to `windows` and stop writing marks itself (T24's `onAnswer` makes them), or the coordinator picks one.
- T25 may now store `newDateDueAt` on the session instead of deriving it.

## 5. Rules for the coordinator (`firebase/firestore.rules` and `next-owner-rules/`)
- `requestPower()`: add `'move': 'sessions', 'attendanceClaim': 'attendance'`. Until then operators cannot read those two kinds (the requester and admins can). `firebase/test/cohort-limits.test.mjs` lists them in `RULES_PENDING_KINDS` and checks them as soon as the rules name them; then empty that list.
- New server only collections, no browser write. Proposed reads (with tests in `cohort-v2.rules.test.mjs`):
```
match /windows/{id}     { allow read: if hasAnyPower(resource.data.cohortId, ['attendance', 'sessions']); allow write: if false; }
match /marks/{id}       { allow read: if signedIn() && (resource.data.uid == request.auth.uid || hasPower(resource.data.cohortId, 'attendance')); allow write: if false; }
match /corrections/{id} { allow read: if hasPower(resource.data.cohortId, 'attendance'); allow write: if false; }
match /digests/{id}     { allow read: if hasPower(resource.data.cohortId, 'feedback'); allow write: if false; }
match /approvals/{id}   { allow read: if isAdmin() || (hasPower(resource.data.cohortId, 'approve') && hasPower(resource.data.cohortId, resource.data.powerNeeded)); allow write: if false; }
match /checkins/{id}    { allow read, write: if false; }
match /pushDevices/{id} { allow read, write: if false; }
```
  (A facilitator reads digests and windows through the server's views, T28 and T23.) Tests: no client writes any; a person reads only their own mark; an operator without the power reads none.

## 6. Not added (needs an owner decision)
- `trackDoc` fields for curriculum, facilitators or a switch rule: the rules check track keys exactly, so these need a rules change; curriculum belongs in `tracks/{t}/weeks/{n}` (LOGIC 1.1 #8).
- `offers/`, `groupTracks/`, `visits/`, `answers/`, `outbox/` shapes: not asked of G10.

## Third party, npm
None.
