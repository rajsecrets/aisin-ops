# INTEGRATION T10: operator powers (Settings > Team)

## Files
- `firebase/functions/src/cohort/team.js`: `makeTeam(deps)` with `listOperators`, `setOperatorPowers`, `removeOperator`; pure helpers exported for tests.
- `firebase/functions/test/cohort-team.test.js`: 14 tests, offline (in-memory Firestore with transactions, fake Auth, fake writeEvent).
- `src/astro/admin-v2/team.astro` (component), `team.client.js` (browser), `team.logic.js` (pure), `team.css`, `team.mock.js` (`?mock=1`), `team.logic.test.mjs` (7 tests).

## Register
1. `firebase/functions/package.json` `test` script: add `test/cohort-team.test.js`. `check` script: add `node --check src/cohort/team.js`.
2. Root `package.json` `npm test`: add `src/astro/admin-v2/team.logic.test.mjs`.
3. Run `node tools/bundle-shared.mjs` first: team.js imports `../../shared/schemas/cohort-limits.js` and `cohort.js` (the copy does not hold the 2.11 cohort files yet). I ran the functions test against a scratch copy with shared/ in place: 14 of 14 pass.
4. `firebase/functions/index.js`:
```js
import { makeTeam, TeamError } from './src/cohort/team.js';
import { writeEvent } from './src/cohort/events.js';          // T02
const team = makeTeam({ db: getFirestore(), auth: getAuth(), writeEvent, isAdmin: (a) => isAdminCaller(a), logger });
const teamCall = (fn) => onCall({ timeoutSeconds: 30, maxInstances: 2, enforceAppCheck: ENFORCE_APP_CHECK }, async (req) => {
  try { return await fn(req.auth, req.data); }
  catch (e) { if (e instanceof TeamError) throw new HttpsError(e.code, e.message, { reason: e.reason, problems: e.problems }); throw e; }
});
export const listOperators = teamCall(team.listOperators);
export const setOperatorPowers = teamCall(team.setOperatorPowers);
export const removeOperator = teamCall(team.removeOperator);
```
   `writeEvent` is called as `writeEvent(tx, {type, cohortId, actor: {uid, role, power?}, object: 'staff/<uid>', before, after, reason})` after every read. Types: `operator.added`, `operator.powersChanged`, `operator.removed`. A change to the `'*'` scope is logged with `cohortId: 'allCohorts'`. Adjust to T02's final shape if it differs.
5. Page: add `src/astro/pages/admin-v2/settings-team.astro` (or the shell's route) rendering `<AdminV2 ...><Team cohortId={...} homeZone="Asia/Kolkata" /></AdminV2>` with `import Team from '../../admin-v2/team.astro'`, and list it in `tools/astro-pages.mjs` (`NEW_PAGES`, Astro only) and `docs/migration/url-inventory.json` if it gets a public URL. The cohort switcher (T05) should send `window.dispatchEvent(new CustomEvent('aisin:cohort', {detail: {id}}))`.
6. Firestore: new server-only collection `powerGrants/{uid}~{scope}~{power}` (who granted each pair). No rule needed: the catch-all denies browsers, the Admin SDK skips rules. Query used: `powerGrants where uid in [...]` (single field, no composite index). `staff where role == 'operator'` (single field).

## npm deps
None. Third party: four Lucide icon paths inlined in `team.client.js` (ISC, https://lucide.dev, noted in the file); swap for T01's `icons-lucide` when it lands.

## Decisions to confirm with the owner
- 2-step: a Firebase second factor, a `passkey` claim, or a Google sign-in (`TRUST_GOOGLE_SIGN_IN_AS_TWO_STEP = true`, LOGIC X4 "Google 2-step"). A Google sign-in does not prove 2-step from the token; set it false to require a real second factor.
- The person must already have an account with a verified email; there is no pending operator invite yet (the v1 `invites` path only knows admin and reviewer).
- Someone who is staff as admin or reviewer can not also be an operator (one `staff/{uid}` doc per person). Reviewers moving to the Review power need a migration step.
- "All cohorts" without the future tick is stored per cohort (open cohorts only); for an operator it means the cohorts they cover with both powers. With the tick it is `'*'`.
- Presets: Reviewer (review, this cohort), Cohort operator (13 powers, this cohort, no settings, export, testimonials, growth, invite or audit), Full operator (all 19, all cohorts).
