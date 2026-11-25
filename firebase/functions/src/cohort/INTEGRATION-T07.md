# INTEGRATION-T07: public cohort cache

Files of T07: `firebase/functions/src/cohort/public.js`, `server/cohort-public.js`, `test/cohort-public.test.mjs` (15 tests, `node --test test/cohort-public.test.mjs`, all green). No npm dependency, no third party code.

## 1. package.json (npm test)
Add `test/cohort-public.test.mjs` to the explicit test file list.

## 2. firebase/functions/index.js
```js
import { onCohortWritten } from './src/cohort/public.js';

// cohortsPublic/{id}: the public projection of each cohort (src/cohort/public.js); no event, no email
export const cohortPublic = onDocumentWritten({ document: 'cohorts/{cohortId}', maxInstances: 1 },
  (event) => onCohortWritten(getFirestore(), event, { homeZone: ORG_HOME_ZONE }));
```
`ORG_HOME_ZONE`: the org's home zone (LOGIC 0, "Home zone"), read from wherever the org record lands (setup assistant). The code has no default zone on purpose; without one the site shows the cohort name and status words but no dates. A cohort's own `homeZone` field wins.

Backfill once after deploy (today's Cohort 2 has no projection yet): an admin-only callable or script that runs `syncAllPublicCohorts(getFirestore(), { homeZone })` (also removes projections whose cohort is gone). Against the emulator first.

Note: `cohorts/{c}` is changed by status jobs (T04) and admin screens (T09); every write re-runs the trigger, which writes only when a public field changed.

## 3. firebase/firestore.rules
```
    // ---------- cohortsPublic/{cohortId} (2.11, T07) ----------
    // The public projection of a cohort (name, number, format, public status, application window, start, home zone,
    // active tracks), written only by the cohortPublic function (Admin SDK). Anyone may read and list it: the site's
    // server lists it over REST with the public web key (server/cohort-public.js). Nothing private is in it.
    match /cohortsPublic/{cohortId} {
      allow get, list: if true;
      allow write: if false;
    }
```
Rules tests (firebase/test, emulator):
```js
test('cohortsPublic: anyone reads and lists, nobody writes', async () => {
  await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), 'cohortsPublic/cohort-3'), { name: 'Cohort 3', status: 'open' }));
  const anon = env.unauthenticatedContext().firestore();
  await assertSucceeds(getDoc(doc(anon, 'cohortsPublic/cohort-3')));
  await assertSucceeds(getDocs(collection(anon, 'cohortsPublic')));
  await assertFails(setDoc(doc(anon, 'cohortsPublic/x'), { name: 'x' }));
  for (const who of [userCtx, adminCtx, operatorCtx]) {        // the suite's own contexts
    await assertFails(setDoc(doc(who, 'cohortsPublic/cohort-3'), { name: 'Hacked' }));
    await assertFails(deleteDoc(doc(who, 'cohortsPublic/cohort-3')));
  }
});
```

## 4. Server wiring (server/index.js, server/static.js, not T07's files)
- server/index.js, at start next to the Luma cache: `loadCohortCache()` before listen, `startCohorts()` after; `stopCohorts()` on shutdown; `/healthz` gets `cohorts: cohortStatus()`.
- server/static.js `fillPage(rel, html)`: also run `fillCohorts(rel, html)` (sync, never throws, never waits: a refresh runs in the background). The early return on `<!--ssr:` already covers the cohort marks.
- Constants live in server/cohort-public.js (`COHORT_REFRESH_MS` 10 minutes, `COHORT_TIMEOUT_MS`, `COHORT_PAGES`, `COHORT_CACHE` = `.cache/cohorts-public.json`). Move them to server/config.js if preferred. `COHORT_CACHE` and `FIRESTORE_API_BASE` from the environment are for tests only. Check `.cache/` is in .gitignore (it is for luma.json).
- Firestore reads: one list call every 10 minutes per server (at most 4 pages of 50), not per visitor.

## 5. Course pages (T06 owns the copy and the twins)
Wrap the built copy in marks; the built text stays when there is no value:
```html
<!--ssr:cohort-name.technical-->Cohort 2<!--/ssr:cohort-name.technical-->
<!--ssr:cohort-status.governance-->Applications closed<!--/ssr:cohort-status.governance-->
```
Marks: `cohort-name`, `cohort-status`, `cohort-opens`, `cohort-closes`, `cohort-starts`, `cohort-tracks`, each optionally `.<trackId>`. Change the Astro page and its Python twin the same way. Mark text only inside elements (not inside attributes or `<title>`/JSON-LD).

## 6. Owner questions (copy and rules, proposed, not decided)
- Status words: "Applications open until Tue 15 Dec 2026, 11:59 pm IST", "Applications open on Tue 1 Dec 2026", "Applications open soon", "Applications closed", "Under way", "Finished".
- A v2 cohort in Planning shows on the site only once its `openAt` is set; v1 `draft` never shows.
- Which cohort a page shows: the open one, else the next upcoming one, else the latest closed or running one, else the latest finished one.
