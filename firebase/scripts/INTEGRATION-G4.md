# INTEGRATION-G4: the named test cast

## Files (all new, owned by G4)
- `firebase/scripts/cast/people.mjs`: the cast as pure data (team, 6 facilitators, 6 groups, 48 participants, each with a story, a day by day plan and a final state).
- `firebase/scripts/cast/build.mjs`: `buildCast({ firstWeekStart, cohortId = 'cohort-2', otherCohortId = 'cohort-3' })` returns `{ people, docs: [{path, data}], expected: { requests, finals } }`; `renderStories(cast)`. Pure: imports only `shared/time.js`, `shared/settings.js`, `shared/schemas/cohort-limits.js`.
- `firebase/scripts/cast/stories.md`: one line per person, rendered from people.mjs (`node firebase/scripts/seed-cohort-cast.mjs --stories`); a test fails if they drift.
- `firebase/scripts/seed-cohort-cast.mjs`: the seeder. Exports `guard`, `seedCast`, `validateCast`, `nextMonday`.
- `test/cohort-cast.test.mjs`: 18 tests.

## To register (coordinator)
- `package.json` `npm test`: add `test/cohort-cast.test.mjs`.
- Optional script: `"seed:cast": "node firebase/scripts/seed-cohort-cast.mjs"`.
- TEST-BRIEF section 1 says the cast is seeded by `seed-cohort-v2.mjs --cast` (T30). Either T30's `--cast` imports `seedCast` and `buildCast` from these files, or the brief points at `seed-cohort-cast.mjs`. G4 did not touch T30's file.
- No new dependency. firebase-admin comes from `firebase/scripts/package.json` (already there) and is imported only after the guard passes; zod is read from the repo root for the schema check.

## Safety
Writes only when `FIRESTORE_EMULATOR_HOST` is a local address and the project is `demo-aisin` (and `GCLOUD_PROJECT` / `GOOGLE_CLOUD_PROJECT`, if set, agree). The guard runs inside `seedCast` too. Sign-in accounts are made only when `FIREBASE_AUTH_EMULATOR_HOST` is local. The emulator-only password is `CAST_PASSWORD` in people.mjs. Every document is checked against the schemas before the first write.

## What is seeded (day 0, 212 documents)
cohorts (the cast cohort, v2, two tracks, governance overrides, removal Ask me first; plus an empty draft cohort for "Meera has no powers here"), users 57, staff 3 (admin; Meera all 19 powers in the cast cohort only; Kabir sessions and attendance), applications 54, members 50 (43 Placed, 1 NotPlaced, 6 facilitators), groups 6 (Published), sessions 36 (Scheduled), the ranked Technical waitlist (3 entries, as `waitlist.js` writes them), one `cast.seeded` event. Requests are not seeded: `expected.requests` holds the six the run must end with.

## Open points for the owner or the run
- TEST-BRIEF says "at risk after two misses". With the default `maxMissed` 1 (R3) a record is AtRisk after the first final miss and OutOfReach after the second, so the cast follows the setting: Arnav Saxena is at risk after one miss and still earns the certificate; Prateek Jain's two misses lead to removal.
- The application status of the late joiner is `review` (decision held), and staff fields on applications (`reviewedBy`, `reviewedAt`) are left out.
- Final states for facilitators (Certified, Vikram Ended) are proposed; LOGIC 2.5 decides.
