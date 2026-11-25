# INTEGRATION T15: ranked waitlist and automatic offers in week 1

## Files (all new)
- `firebase/functions/src/cohort/waitlist.js`: the service `createWaitlist(deps)`, the pure helpers, `buildView`, `wire()`
- `firebase/functions/test/cohort-waitlist.test.js`: 29 tests, offline (own small Firestore fake), `node --test`
- `src/astro/admin-v2/waitlist.astro`, `waitlist.js`, `waitlist.css`, `waitlist.mock.json`, `waitlist.mock.gen.mjs`: the admin screen

## Register
1. **Shared bundle**: `waitlist.js` imports `../../shared/logic/index.js`, `../../shared/settings.js`, `../../shared/time.js`, `../../shared/schemas/cohort-limits.js`. Run `node tools/bundle-shared.mjs` so `firebase/functions/shared/` has them. (The test redirects those imports to the repo `shared/` with a resolve hook, so it runs before the bundle.)
2. **Functions test**: add `test/cohort-waitlist.test.js` to the `test` script in `firebase/functions/package.json`, and `node --check src/cohort/waitlist.js` to `check`.
3. **index.js**:
   ```js
   import { onCall, HttpsError } from 'firebase-functions/v2/https';
   import { createWaitlist, wire as wireWaitlist } from './src/cohort/waitlist.js';
   const waitlist = createWaitlist({ db: getFirestore(), writeEvent, jobs, notify, people, actorFor, homeZone, links });
   export const { cohortWaitlistList, cohortWaitlistReorder, cohortWaitlistRemove, cohortWaitlistPutBack,
     cohortWaitlistWithdraw, cohortWaitlistApprove, cohortOfferOpen, cohortOfferDecline } = wireWaitlist({ onCall, HttpsError }, waitlist);
   ```
   deps: `writeEvent` from T02 `events.js` (called as `writeEvent(tx, { type, actor, object, before, after, reason })`, actor is `'system'` or `{ uid, role }`); `jobs` from T04 (`schedule({ key, at, name, payload })`, `cancel(key)`); `notify` from T04 and T22 (one email, plus push when `push`, unique `dedupeKey`, test mode applied there); `people.get(uid)` gives `{ name, email, tz }` (users/{uid}); `actorFor` from T10 (else the built-in one reads `staff/{uid}`); `homeZone` from `orgs/{orgId}.homeZone` (cohort.homeZone wins); `links.offer(id)` (suggest `/account/confirm?offer=<id>`, T14) and `links.nextCohort(cohort)`.
4. **Job handlers** for T04's runner: `waitlist.handlers` maps `waitlist.expire`, `waitlist.remind`, `waitlist.release`, `waitlist.close`, `waitlist.sweep` to functions taking the job payload. Run `waitlist.sweep({ cohortId })` hourly per running cohort, and `waitlist.scheduleCohort({ cohortId })` when a cohort's dates or settings change (T09).
5. **Hooks for other tasks**:
   - T12 (decision batch): `addEntriesTx(tx, { cohortId, trackId, items, maxRank, existingIds })` inside its transaction, or `addEntries(...)` after it. Items in the team's rank order; entry id = application id.
   - T14 (confirm): `const commit = await waitlist.prepareJoined(tx, offer)` with its reads, `commit()` after its writes, then `waitlist.afterJoined(offer)`. Decline after the Undo: `waitlist.declineOffer({ offerId }, auth)` (or `endOffer({ offerId, to: 'Declined', actor: { self: true } })`). Leave the course: `waitlist.seatFreed({ cohortId, trackId, freedBy })`. `cohortOfferOpen` returns the offer card in the person's zone, or "This link belongs to someone else..." (I34).
   - T24 (removal): `seatFreed(...)` too.
6. **Page**: `src/astro/pages/admin-v2/waitlist.astro`: `<AdminV2 title="Waitlist · AI Safety India Admin" page="admin-v2/waitlist.html" active="people" base="../"><Waitlist /></AdminV2>` (import `../../admin-v2/waitlist.astro`), plus its entry in `tools/astro-pages.mjs` and the URL inventory. Or a Waitlist tab inside T30's People screen: mount the same component there. `waitlist.js` imports `../../static/esc.js` and `./waitlist.mock.json` (Vite bundles both) and loads callables through `/firebase/firebase-auth.js` like `team.client.js`.
7. **Templates for T22**: `cohort.offer`, `cohort.offerReminder` (data `reminder`, `last`), `cohort.offerWithdrawn`, `cohort.waitlistClosed` (data `nextCohortLink`). Each gets `name`, `cohortName`, `trackName`, `deadline` (`{ at, iso, date, text }` in the recipient's zone with the zone name) and `link`.

## Firestore (server writes only; rules for T-rules owner, with tests)
- `waitlists/{cohortId}_{trackId}` `{ cohortId, trackId, releasedAt, pausedAt, closedAt, sanityOverride }` and `.../entries/{applicationId}` `{ applicationId, personId, cohortId, trackId, rank, state, offeredCount, lastOfferId, closedAt }`: read for admin or `people` in the cohort; no browser writes.
- `offers/{id}` `{ personId, cohortId, trackId, kind, entryId, applicationId, sentAt, expiresAt, reminderAts, remindersSent, state, freedBy, endedAt, reason }`: the person reads their own (`personId == auth.uid`), admin or `people` reads all; no browser writes.
- `approvals/{id}` new kinds **(proposed, not in LOGIC 1.1 list)**: `waitlistOffer` (Ask me first for auto.waitlistOffer / PassOn, id `waitlistOffer:<c>:<t>`), `waitlistClose` (Ask me first for auto.waitlistClose); `lowConfirmRate` is in LOGIC.
- Queries use equality only (`cohortId`, `trackId`): no composite index needed.

## Assumptions to confirm (owner or coordinator)
- Seats in a track = `track.overrides.seats` (or `track.seats`) when set, else the number of decision offers made in the track. Taken = open participant records + offers still Sent + Expired decision offers until the release.
- A decline before `waitlist.firstOfferAt` offers the place at once (SPEC "right away on decline").
- Reminders stop only when `auto.waitlistOffer` is Off. Bounce limit of G-W3 is 10 percent, fixed (LOGIC E13 gives no setting); `bounced: true` on a decision offer is set by the mail sender.
- Rollover (Closed or Passed to RolledOver into the next cohort) is not built here.

## Third party
None. No new npm dependency.

## Not checked
The screen was checked in headless Chromium on a stand-alone page (desktop 1440 and phone 375, all six review states, keyboard reorder, no horizontal scroll, no console errors), not inside the AdminV2 shell or an Astro build.
