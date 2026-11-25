# INTEGRATION T20: Google Calendar and Meet

## Files
- `firebase/functions/src/cohort/calendar.js` (service, real fetch clients, pure helpers)
- `firebase/functions/test/cohort-calendar.test.js` (24 tests, offline)
- `firebase/functions/test/cohort-calendar-fake.js` (fake Calendar and Meet clients, test helper, not a test file)

## Register
- `firebase/functions/package.json` `scripts.test`: add `test/cohort-calendar.test.js` (offline, no emulator).
- `firebase/functions/package.json` `scripts.check`: add `node --check src/cohort/calendar.js`.
- npm dependencies: none. The real clients use Node 22 `fetch` and `node:crypto`.
- `firebase/functions/index.js`: nothing exported by T20. The callers (publish in T18 or T12, moves and requests in T26, removals, substitutes, attendance) run these through the T04 job runner.

## Wiring (for the coordinator or the job runner)
```js
import { createCalendarService, httpCalendarClient, httpMeetClient, classifyFailure } from './cohort/calendar.js';
import { writeEvent } from './cohort/events.js'; // T02
const svc = createCalendarService({
  db, writeEvent, calendarId: AISIN_CALENDAR_ID,
  calendar: httpCalendarClient({ getAccessToken }),
  meet: httpMeetClient({ getAccessToken }),
});
```
- `writeEvent(tx, { type, actor, object, before, after, reason })` is injected (T02 did not exist when this was written). Event types used: `calendar.write`, `calendar.cohost`. `calendar.fail` (E72) is for the job runner.
- `ctx` on every call: `{ actor, reason, testMode, teamEmails, dryRun }`, filled by the T04 runner. Test mode invites only `teamEmails`; dry run calls Google not at all and writes nothing, and returns `plan`.
- Job keys: the runner should key calendar jobs `calendar:<op>:<sessionId or groupId>:<version>` (LOGIC E21: instance id + version). The service is idempotent on its own as well: fixed event ids (409 read back), one conference request id per event, version check on moves, attendee checks before every patch.
- When retries run out, `classifyFailure(err)` gives `googleSignIn` (raise the googleSignIn Approval), `retry` (keep queued; after 24 hours raise calendarFailed, E72) or `calendarFailed`.
- Return of `publishSeries` maps onto `group.calendar` in `shared/schemas/cohort.js`: `calendarId`, `eventId`, `meetLink`, `cohost` (`added`, `fallback`, `pending`). The per-session Google instance ids live in `cohortCalendar/{groupId}` because `sessionDoc` is strict and has no field for them.
- A substitute's co-host is kept while they cover another session still to come; the caller removes them with `removeInstanceGuest` after each covered instance ends (or before, if the cover is cancelled).
- `teamEdits({ groupId, ours, editors })` is the read side of calendar sync (E36). The Calendar API does not say who edited an event: `editors` (Google event id to email) has to come from the Workspace calendar audit log (Admin SDK Reports API). Open item for review operator G15.

## Firestore
- New collection `cohortCalendar/{groupId}`, server only (Admin SDK). The current rules deny it by default; no rules block needed. If the coordinator prefers an explicit block: `match /cohortCalendar/{id} { allow read, write: if false; }`, test: a signed-in admin and a member both fail to read and write.
- Holds no guest emails, only uids.

## Owner setup (before real use, BUILD-PLAN owner steps 1 and 5)
- Calendar API and Meet REST API on in `aisafetyindia-nov2026`; the AISIN account signs in once; refresh token in Secret Manager (name for the coordinator to choose, for example `GOOGLE_CAL_REFRESH`). Scopes: `https://www.googleapis.com/auth/calendar.events`, `https://www.googleapis.com/auth/meetings.space.created`.
- The co-host call uses Meet `v2beta` `spaces.members` (Developer Preview). Test once on the test site with one outside Gmail facilitator: expect `cohost: fallback` and accessType TRUSTED.

## Third party
- None. No code borrowed.
