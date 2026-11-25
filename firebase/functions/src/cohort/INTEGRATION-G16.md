# INTEGRATION G16: participantDashboard callable (for T27)

Files (G16 owns all three):
- `firebase/functions/src/cohort/participant.js`: `createParticipantDashboard`, `DashboardError`, `toHttpsError`, `ROUTES`, `MARK_VALUES`, pure helpers (`safeHref`, `shortName`, `firstName`, `curriculumOf`)
- `firebase/functions/test/cohort-participant.test.js` (offline, fakes only)
- this file

No npm dependency. No third party code. Read only: no events, jobs or emails (nothing changes state).

## 1. Tests to register
- `firebase/functions/package.json` `scripts.test`: add `test/cohort-participant.test.js`. `scripts.check`: add `node --check src/cohort/participant.js`.
- The test reads `shared/` through the same resolve hook as T24's test, and imports T27's `src/astro/member/cohort-participant.model.js` and `.data.js` to prove the page reads the output as it is.

## 2. index.js wiring (functions)
```js
import { createParticipantDashboard, toHttpsError as dashboardError } from './src/cohort/participant.js';
const participantDash = createParticipantDashboard({
  db,
  homeZoneOf: async (cohort) => cohort?.homeZone ?? ORG_HOME_ZONE, // the org record, never in code
  slackLinkOf: async ({ cohort, group }) => '',                   // T21: https link to the group channel, or ''
});
export const participantDashboard = onCall({ region: 'asia-south1', enforceAppCheck: ENFORCE_APP_CHECK, maxInstances: 20 }, async (req) => {
  try { return await participantDash.callables.participantDashboard(req); } catch (e) { throw dashboardError(e, HttpsError); }
});
```

## 3. Contract (matches T27 section 4 field for field)
Input `{ cohortId, zone }`. Refuses: `unauthenticated`, `invalid-argument` (cohort id), `permission-denied` (no `members/{cohortId}_{uid}` with that uid and role participant). Output: `serverNow, zone, me {name}, marks, sent, people, curriculum, docs, makeUps, visits, links {slack?, claim: false?}`, plus `reflection`, `certificate`, `publishAt`, `pickBy` only when they apply. Every time is a UTC ISO instant; `zone` is the one the page should write them in (member tz, else the browser's, else the home zone).

Privacy: `people` holds only the caller's group (members as first names, facilitators as "Priya S."), keyed by uid, `name` only. No email is ever read into the output. Per person queries are always filtered on the caller (`uid`, `requesterUid`, `personId`); team records (corrections, approvals) are never read; a correction already shows in its mark.

## 4. Stored shapes it reads (coordinator: line these up)
- T24 `marks/{c}_{uid}_{k}` and `windows/{sessionId}`; T23's `attendance/{c}_{uid}_s{k}` and `feedbackWindows/{id}` are read as fallbacks, since T23 and T24 chose different paths (T24 wins per number). Please settle one path.
- T23 `answers/{sessionId}_{uid}` (not `void`): `sent` while the window (extendedUntil wins) is open.
- T26 `requests` kind `switchWeek` status `Booked`, `payload.hostSessionId`, with the caller in the host's `visitorUids`; T24 `requests/claim_{sessionId}_{uid}` hides "I was on the call".
- Make-ups: same cohort, number and track, group `Published` or `Running`, `Scheduled`, after now, inside T24 `makeUpPeriod` (home zone week, or the day for intensive), seats = `min(visitorCap, SESSION.maxVisitors) - visitorUids` as T26 G-V2.
- Curriculum: `cohort.tracks[].weeks` inline (the shapes T23 reads), else `cohorts/{c}/tracks/{t}/weeks/{n}` `{ title, readings [{title, url or href, minutes}], readingsHref }`.
- Proposed fields with no owner yet: `sessions/{id}.docHref` (session doc, 2.16+), `reflections/{memberId}` `{ state, closesAt, reopenedUntil, teamReopenedUntil }` (LOGIC 39), `certificates/{number}` `{ personId, cohortId, kind, status }` (LOGIC 38), `cohorts/{id}.publishAt`, `requests/notPlaced_{memberId}.payload.pickDueAt` (T19).
- Links: only `https:` or a site path are passed; anything else is dropped.

## 5. Indexes
`marks (cohortId, uid)`, `attendance (cohortId, uid)`, `requests (requesterUid, cohortId)`, `certificates (personId, cohortId)`, `sessions (cohortId, number)`; `sessions (groupId)` is single field.

## 6. Routes (in `ROUTES`, change in one place)
Reflection page `/account/reflection?cohort=` (no owner yet, proposed); certificate `/certificate/<number>` (server route).
