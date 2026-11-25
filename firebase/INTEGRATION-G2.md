# G2 Live data for the admin shell v2: what the coordinator registers

## Files (all new)
- `firebase/firebase-cohort-shell.js`: the live source the layout `src/astro/layouts/AdminV2.astro` imports (`shellSource()` -> `{ load(), badges(cohortId), signOut() }`, the shape of "THE SOURCE" in `src/astro/admin-v2/shell.js`), plus `call(name, data, { timeout })`, the shared callable helper (asia-south1, plain error words, codes `not-deployed | offline | signed-out | no-power`), and `whenShell()`. Firebase loads lazily from `./firebase-auth.js` and `./firebase-team.js`, so node loads the file with fakes.
- `test/cohort-shell-live.test.mjs`: 18 tests (pure parts, the source over a fake store, the Firestore store and `call` over fake SDK modules, agreement with `shell.js` `powersFor`, `navFor` and `cohortLine`).
- `firebase/INTEGRATION-G2.md`: this file.

## 1. Tests
Add `test/cohort-shell-live.test.mjs` to the `npm test` list in `package.json`.

## 2. Published files
| Served at | From | Note |
| --- | --- | --- |
| `firebase/firebase-cohort-shell.js` | `firebase/firebase-cohort-shell.js` | Already copied by `tools/build.py` (every `firebase/firebase-*.js`); nothing to add |
| `shared/schemas/cohort-limits.js` | `shared/schemas/cohort-limits.js` | The module imports `../shared/schemas/cohort-limits.js`; already on T05's list |

The layout loads it as `${base}firebase/firebase-cohort-shell.js` (`/firebase/firebase-cohort-shell.js` from `/admin-v2/<key>`). No new route, no CSP change (gstatic and the functions origin are already allowed).

## 3. For page authors (optional migration)
`import { call, whenShell } from '/firebase/firebase-cohort-shell.js'` replaces the copies of the callable boilerplate in `decisions.client.js`, `groups.api.js`, `import.client.js`, `team.client.js`, `today.client.js`, `waitlist.js` and `cohort-setup.data.js`. Those files belong to their tasks; nothing has been changed in them.

## 4. What it reads (all allowed by the current rules; a refused read only drops its count)
- `whoAmI()` (firebase-team.js), `staff/{uid}` for operators (powers and `tz`), `cohorts` (all), `settings/org` (admins only, for `homeZone` and `name`).
- Counts (`getCountFromServer`): `applications` by cohort (admins, for "Applications open · 64 in"), `members` by cohort and role participant (people or groups), `sessions` with status `Unconfirmed` (sessions or attendance), `requests` with status `Submitted | WaitingForTeam` (groups), `approvals` with state `Waiting` (approve), `members` mine with role facilitator (the "Your groups" link).
- Operators see a cohort only while `accessEndsAt` has not passed (rules `teamOpen`) and a grant names it or `*`.

## 5. Open points for the owner or other tasks
- **Home zone record.** LOGIC 1.1 puts it on `orgs/{orgId}`, but `orgs/` is already the public Organisations directory. This module reads `settings/org.homeZone` (as T08 does), then a cohort's `homeZone`, then `DEFAULT_HOME_ZONE` (`Asia/Kolkata`, LOGIC "Home zone"). Operators cannot read `settings/`, so they get the fallback. T09's `cohort-setup.data.js` reads the first `orgs` document, which is a directory entry: worth aligning on one place.
- **Approvals have no rules block**, so the Waiting count is refused for everyone today. Today's badge then adds up the waiting requests and the sessions without a check-in. A rules block for `approvals` (team with `approve`) makes it exact with no change here.
- **Requests count for operators:** the rules decide a request by its `kind`, which the count query does not filter, so for operators the count is refused (admins get it). A small server callable for counts (or `kind in [...]` plus a rules test) would fix it.
- **Admins and cohorts:** only the owners (whoAmI `source: 'owner'`) carry `allCohorts` and read as "Owner"; other admins get `cohortIds` = every cohort, since the rules give all admins every cohort until `roleGrants` exist.

## npm deps
None.

## Third party
None.
