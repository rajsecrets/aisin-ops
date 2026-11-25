# INTEGRATION T11: Import Cohort 2

What the coordinator registers. T11 edited no shared registry.

## Files
- `firebase/functions/src/cohort/import.js`: `previewImport`, `runImport`, `makeImportCallables`, the pure `buildPlan` and helpers.
- `firebase/functions/test/cohort-import.test.js`: 20 tests (fake Firestore, fake writeEvent).
- `src/astro/admin-v2/import.astro` (component), `import.view.js`, `import.client.js`, `import.css`, `import.mock.json`.
- `test/cohort-import-view.test.mjs`: 9 tests of the screen markup.

## 1. Bundle shared/
`import.js` imports `../../shared/logic/index.js`, `../../shared/schemas/cohort-limits.js` and `../../shared/schemas/cohort.js`. The bundled copy in `firebase/functions/shared/` does not hold them yet: run `node tools/bundle-shared.mjs` (it copies all of `shared/`). The functions test has a resolve hook that falls back to the repo's `shared/` only while the bundled file is missing.

## 2. Tests
- `firebase/functions/package.json` `scripts.test`: add `test/cohort-import.test.js`; `scripts.check`: add `node --check src/cohort/import.js`.
- Root `package.json` test list: add `test/cohort-import-view.test.mjs`.

## 3. Callables in `firebase/functions/index.js`
```js
import { makeImportCallables } from './src/cohort/import.js';
import { writeEvent } from './src/cohort/events.js'; // T02
const importFns = () => makeImportCallables({
  db: getFirestore(),
  writeEvent,
  isAdmin: (auth) => isAdminCaller(auth),            // the existing admin check (src/reminders.js)
  getStaff: async (uid) => { const s = await getFirestore().doc(`staff/${uid}`).get(); return s.exists ? s.data() : null; },
});
const asHttps = (fn) => async (req) => {
  try { return await fn(req); }
  catch (e) { if (e.code) throw new HttpsError(e.code, e.message); throw e; }
};
export const previewImport = onCall({ timeoutSeconds: 120, maxInstances: 1, memory: '512MiB', enforceAppCheck: ENFORCE_APP_CHECK }, asHttps((req) => importFns().previewImport(req)));
export const runImport = onCall({ timeoutSeconds: 540, maxInstances: 1, memory: '512MiB', enforceAppCheck: ENFORCE_APP_CHECK }, asHttps((req) => importFns().runImport(req)));
```
Check that `isAdminCaller` takes `req.auth` (adapt if it takes the request). 512MiB because a preview of 5,000 applications is held in memory once.

### writeEvent contract assumed (T02, please match or adapt here)
`writeEvent(tx, { cohortId, type, actor: { uid, role: 'admin' | 'operator', powers? }, object: 'collection/id', before: null, after: {...}, reason })`, synchronous `tx.set` inside the caller's transaction. Types used: `member.imported`, `waitlist.imported`, `cohort.imported`; objects `members/{id}`, `waitlist/{id}`, `cohorts/{id}`. All match `V2_PATTERNS.EVENT_TYPE` and `OBJECT_REF`.

## 4. Page (Astro only, add to `tools/astro-pages.mjs` NEW_PAGES and `docs/migration/url-inventory.json`)
`src/astro/pages/admin-v2/import.astro` (or wherever T05 puts admin v2 pages):
```astro
---
import AdminV2 from '../../layouts/AdminV2.astro';
import Import from '../../admin-v2/import.astro';
---
<AdminV2 title="Import · AI Safety India Admin" active="cohorts"><Import /></AdminV2>
```
The cohort id comes from `data-cohort` (the `cohortId` prop) or, as the static build cannot know it, from `?cohort=<id>`; the shell's cohort switcher should link to `import.html?cohort=<id>`. The client loads `/firebase/firebase-auth.js` at runtime (absolute path) and the Functions SDK from gstatic. Review states: `?mock=1&state=problems|ready|done|changed|busy|empty|loading&filter=...&confirm=1`.

## 5. Firestore rules (proposed block with tests, for the coordinator to place in the v2 section)
Two new server-only collections, written only by the Admin SDK:
- `waitlist/{cohortId}_{uid}` `{cohortId, trackId, uid, applicationId, rank, state, lastOfferId, createdAt, updatedAt}`. Flat like `members` (LOGIC 1.1 #17 has `waitlists/{c}_{t}/entries/{id}`). **T15 owns the waitlist: please adopt this shape or tell T11 the one to write.**
- `cohortImports/{cohortId}` the run record and lock `{state Running|Done|Failed, jobKey, digest, by, startedAt, finishedAt, counts, error?}`.
```
match /waitlist/{entryId} {
  allow read: if signedIn() && (resource.data.uid == request.auth.uid || hasPower(resource.data.cohortId, 'people'));
  allow write: if false;
}
match /cohortImports/{cohortId} {
  allow read: if hasPower(cohortId, 'people');
  allow write: if false;
}
```
Tests to add in `firebase/test/cohort-v2.rules.test.mjs`: the person reads their own entry; an operator with `people` in the cohort reads any; another signed-in user, an operator with `people` in another cohort, and anyone writing (admins included) are refused. Until then the default deny keeps both server only, which the import needs; no rule change is required for the import itself.

## 6. Decisions marked proposed (owner to confirm)
- Who may import: an admin, or an operator with both `people` and `decide` in that cohort, verified email.
- Imported accepted participants start at `Confirmed` with `onboarding.freeHours: null` (they had their v1 offer; T14's confirm page and nudges ask for free hours). Accepted facilitators start at `Invited`. Waitlisted participants become `Waiting`, ranked per track by average review score, then earliest application; the admin can reorder in the preview.
- Not imported: undecided (received, review, shortlisted, interview), rejected, withdrawn, waitlisted facilitators, unknown statuses. Blocking until answered: no account, no matching track, a bad track choice, one person with two importable applications, a bad waitlist order.
- No email at all; v1 applications are not changed.
- The screen has no approved mockup in the deck; it follows the admin v2 deck look and needs the owner's look before release.

## Third party, npm
None.
