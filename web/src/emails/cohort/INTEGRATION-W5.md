# W5 integration: cohort emails bundled, previewed and checked

## What changed
- `src/emails/bundle-templates.mjs` now bundles the 51 cohort templates (`COHORT_NAMES`) beside the 20 site ones into `firebase/functions/templates/` (71 names in `subjects.json`). The builder (`data.mjs`, `data-g3.mjs`, `templates.mjs`) is NOT copied here: `tools/bundle-shared.mjs` copies it to `firebase/functions/shared/emails/`, where `cohort/wire.js` imports it.
- New `cohort-team-note` (G21 "Email selected", key `teamNote`): facts `subject` (3 to 120), `body` (plain text, blank line = paragraph, line breaks kept), `firstName`; escaped, no links added, dashes turned into plain words, TEST marking as every template. 51 templates now.
- Copy: every COPY-REVIEW.md email item ("Session N" everywhere, also the digest label and switch lines; "feedback summary"; place and space; visit; attendance; buttons "Confirm or say no", "Say yes or no", "See my certificate", "Write my Course reflection"; "Apply again" in did not complete; track before cohort). Subjects of "Your group" and "Your new group" carry only the reader's time (were over 100 characters). Plain text keeps blank lines around if blocks; panel titles no longer show `&#8217;`.
- `samples.mjs` (sample facts, shared by the test and the preview), `make-preview.mjs` (writes `preview.js`), `src/emails/index.html` (Emails: Site and forms / Cohort, reader zone India / London; `index.html#cohort` opens the cohort set; works from file://).
- Tests: `cohort-emails.test.mjs` 27 (was 26), all green.

## To do (coordinator)
1. Run `node tools/bundle-shared.mjs`: `firebase/functions/shared/emails/` is stale (data.mjs, data-g3.mjs, templates.mjs changed).
2. `firebase/functions/test/templates.test.js` expects the bundle to hold only `NAMES`: change both asserts in the first test to `[...NAMES, ...COHORT_NAMES]` (import from `../../../src/emails/cohort/templates.mjs`). The rules test compares `bundledTemplates()` in `firestore.rules` with `NAMES`; cohort mail is written by the functions (Admin SDK), so keep the rules list as it is and leave that assert on `NAMES`.
3. Regenerating: `node src/emails/cohort/make-cohort.mjs && node src/emails/cohort/make-preview.mjs && node src/emails/bundle-templates.mjs` (each has `--check`).

## Names
Every template name in `firebase/functions/src/cohort/*.js` resolves (49 names, 0 unresolved). Never sent by any function yet: cohort-weekly, cohort-session-reminder, cohort-removed, cohort-reflection, cohort-reflection-reopen, cohort-certificate, cohort-did-not-complete, cohort-facilitator-groups, cohort-facilitator-weekly, cohort-pick-new-date.

## Third party
None.
