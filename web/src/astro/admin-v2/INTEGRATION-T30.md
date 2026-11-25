# INTEGRATION T30: admin People, Attendance and Sessions, plus the emulator seed

Files (all new):
- `src/astro/admin-v2/people.astro`, `people.client.js`, `people.view.js`, `people.logic.js`, `people.server.js`, `people.css`, `people.mock.js`, `people.seed.js`, `people.fakedb.js`, `people.test.mjs`
- `src/astro/admin-v2/sessions.astro`, `sessions.client.js`, `sessions.view.js`, `sessions.logic.js`, `sessions.server.js`, `sessions.css`, `sessions.test.mjs`
- `firebase/scripts/seed-cohort-v2.mjs`

Tests: `node --test src/astro/admin-v2/people.test.mjs src/astro/admin-v2/sessions.test.mjs` (28 tests, offline, about 4 s).

Approved design: slides 37 (People), 38 (Attendance grid), 39 (One person), 42 (Sessions this week), 43 (One session).

## 1. Pages (`tools/astro-pages.mjs` and `docs/migration/url-inventory.json`)

Add two Astro-only admin pages (noindex, like the other admin v2 pages):

```astro
// src/astro/pages/admin-v2/people.astro
---
import AdminV2 from '../../layouts/AdminV2.astro';
import People from '../../admin-v2/people.astro';
---
<AdminV2 title="People · AI Safety India Admin" page="admin-v2/people.html" active="people" base="../"><People /></AdminV2>

// src/astro/pages/admin-v2/sessions.astro
---
import AdminV2 from '../../layouts/AdminV2.astro';
import Sessions from '../../admin-v2/sessions.astro';
---
<AdminV2 title="Sessions · AI Safety India Admin" page="admin-v2/sessions.html" active="sessions" base="../"><Sessions /></AdminV2>
```

Routes `/admin-v2/people` and `/admin-v2/sessions` (shell.js `ROUTE_PREFIX`). Deep links the screens read: `#person-<uid>`, `#track-<trackId>` (People, as Today's ROUTES use), `#session-<sessionId>` (Sessions). The People sheet links to `/admin-v2/groups?cohort=<id>#move-<uid>` and `#next-cohort-<uid>` (T18 / T26 should open those), and the Waitlist tab to `/admin-v2/waitlist?cohort=<id>` (T15).

## 2. `package.json` scripts.test

Add `src/astro/admin-v2/people.test.mjs src/astro/admin-v2/sessions.test.mjs`. They import `shared/schemas/cohort.js` (zod, already in root devDeps) and spawn `firebase/scripts/seed-cohort-v2.mjs` (only its refusals and `--dry-run`; it never connects).

## 3. Callables (`firebase/functions/index.js`)

`people.server.js` and `sessions.server.js` have no imports except their sibling `people.logic.js` / `sessions.logic.js`. Copy the four files into `firebase/functions/src/cohort/` (or bundle them as `tools/bundle-shared.mjs` does) and wrap:

```js
import { getFirestore, FieldPath } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { getSetting } from '../shared/settings.js';
import * as time from '../shared/time.js';
import { personTimeline, sessionTimeline } from './cohort/events.js';     // T02
import { makePeopleApi } from './cohort/people.server.js';
import { makeSessionsApi } from './cohort/sessions.server.js';
// actorFor(auth, cohortId) -> { uid, admin, powers }: reuse decisions.js actorFor (T12), which applies 2-step and accessEndsAt.
// org: { homeZone } from the org settings (never hard-coded).
const deps = () => ({ db: getFirestore(), documentId: () => FieldPath.documentId(), actorFor, getSetting, org, now: () => Date.now(), time, personTimeline, sessionTimeline });
const wrap = (fn) => onCall({ region: 'asia-south1' }, async (req) => {
  try { return await fn({ uid: req.auth?.uid, token: req.auth?.token }, req.data); }
  catch (e) { if (e.code && e.name !== 'FirebaseError') throw new HttpsError(e.code, e.message); throw e; }
});
export const cohortPeopleList   = wrap((a, d) => makePeopleApi(deps()).listPeople(a, d));
export const cohortPersonStory  = wrap((a, d) => makePeopleApi(deps()).personStory(a, d));
export const cohortSessionsWeek = wrap((a, d) => makeSessionsApi(deps()).sessionsWeek(a, d));
export const cohortSessionDetail = wrap((a, d) => makeSessionsApi(deps()).sessionDetail(a, d));
```

The names are in `people.client.js` `CALLABLES`. All four are read only; no event is written.

Actions the screens call, owned by other tasks (names in `CALLABLES`, change there if they differ):
- `correctMark({ cohortId, uid, number, to, reason, version })`: T24 (LOGIC 4.3 "Correct a mark", reason >= 10 chars, `to` in Attended | AttendedElsewhere | Missed | NotHeldForThem; `version` is the mark's, null when none).
- `teamCheckIn({ cohortId, sessionId, result: Held | Moved | NotHeld, note, version })`: T25 (team check-in with a note).
- `moveSession({ cohortId, sessionId, startsAt (UTC ms), reason, version })`: T26.
- `remindFeedback({ cohortId, sessionId })`: not in any task's list; T24 (feedback reminders) is the natural owner. The button hides only if the viewer lacks sessions or attendance, so the callable must exist before release, or remove the button in `sessions.view.js`.

Data read (paths as T23 `feedback.js` PATHS): `cohorts`, `members`, `users`, `groups`, `sessions`, `answers/{sessionId}_{uid}` (only `receivedAt` and `void` leave the server), `attendance/{cohortId}_{uid}_s{k}`, `feedbackWindows/{sessionId}` (T24, optional), `events`.

## 4. Firestore indexes (`firebase/firestore.indexes.json`)

Composite indexes these queries need (single field `==` combos with `__name__` order):
- members: (cohortId ASC, role ASC, __name__ ASC); (cohortId, role, status, __name__); (cohortId, role, trackId, __name__); (cohortId, role, status, trackId, __name__); (cohortId, role, onboarding.slack, __name__); (cohortId, role, onboarding.slack, trackId, __name__). `status in [...]` uses the same as `status ==`.
- sessions: (cohortId ASC, startsAt ASC).
- groups: (cohortId ASC, facilitatorUids CONTAINS) for array-contains and array-contains-any.
- answers: (sessionId ASC, void ASC) for the count().
- users: name ASC (single field, automatic) for the name prefix search.
Notes: "Not on Slack" counts members whose `onboarding.slack` is stored as an explicit null (the seed and T14 write null until done); a missing field is not counted.

## 5. Rules

Nothing. The browser reads none of these collections directly (all through the callables); the existing rules stay as they are.

## 6. Seed script

`firebase/scripts/seed-cohort-v2.mjs` imports `../../src/astro/admin-v2/people.seed.js` (which imports `shared/time.js`), and `firebase-admin` from `firebase/scripts/node_modules` (already there). It refuses unless `FIRESTORE_EMULATOR_HOST` is set and the project starts with `demo-`. Optional: add `"seed:v2": "node seed-cohort-v2.mjs"` to `firebase/scripts/package.json` scripts. Load test: `node seed-cohort-v2.mjs --people 5000` writes about 60,000 documents; one People page reads under 1,000 of them (tested on the in-memory store).

## 7. npm deps and third party

None new. Lucide icon paths inline (ISC, https://lucide.dev), as team.client.js does. mulberry32 seeded random (public domain) in people.seed.js.

## 8. Not wired here (need their owners or the owner's yes)

- Slide 37 "Email selected" and "Add facilitator", slide 42 "Skip a week for all" and "Add session" are drawn (one crimson primary per screen, as the slides) but say "not connected yet" when tapped: no callables exist for them in this release plan. Wire them in `people.client.js` / `sessions.client.js` (`data-soon` buttons) when their owners ship them.
- The Requests tab of slide 38: Requests live in T26's screen.
- People pages 25 at a time (`PAGE_SIZE` in people.client.js, "Show 25 more"); the server allows up to 200.
