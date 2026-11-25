# INTEGRATION-T19: the Not placed flow

What the coordinator has to register. T19 touched no shared registry.

## Files

| File | What |
|---|---|
| `firebase/functions/src/cohort/notplaced.js` | `createNotPlaced(deps)`: `start`, `onPickDue`, `pick`, `decide`, `choicesFor`, `callables` |
| `firebase/functions/test/cohort-notplaced.test.js` | 24 unit tests (fake Firestore, scheduler and event writer) |
| `src/astro/member/choose-group.main.html` | The page body (review states `?mock=1&state=choose,waiting,team,placed,none,error`) |
| `src/astro/member/choose-group.script.html` | The page module script; the pure view sits between `view start` and `view end` |
| `src/astro/member/choose-group.css` | Page CSS, loaded after kit, auth and account CSS; brand tokens only |
| `test/cohort-choose-group.test.mjs` | 6 tests of the page view and house rules |

## Tests to add

- `firebase/functions/package.json` `scripts.test`: add `test/cohort-notplaced.test.js`. `scripts.check`: add `node --check src/cohort/notplaced.js`.
- Root `package.json` `npm test` list: add `test/cohort-choose-group.test.mjs`.
- The functions test points `../../shared/logic`, `settings.js` and `time.js` at the repo's `shared/` only while the bundled copy is missing. Run `node tools/bundle-shared.mjs` once so `firebase/functions/shared/` holds `logic/`, `settings.js` and `time.js`; the module imports them from there.

## index.js

```js
import { createNotPlaced, NotPlacedError } from './src/cohort/notplaced.js';
import { writeEvent } from './src/cohort/events.js';
// scheduler: T04's job runner, { enqueue({ key, runAt, data }) }; calendar: T20; slack: T21; offerNextCohort: T26
const np = createNotPlaced({ db, writeEvent, scheduler, calendar, slack, offerNextCohort, actorFor, homeZoneOf });
const wrap = (fn) => async (req) => {
  try { return await fn(req); }
  catch (e) { if (e instanceof NotPlacedError) throw new HttpsError(e.code, e.reason, { reason: e.reason }); throw e; }
};
export const notPlacedChoices = onCall({ enforceAppCheck: ENFORCE_APP_CHECK }, wrap(np.callables.notPlacedChoices));
export const notPlacedPick = onCall({ enforceAppCheck: ENFORCE_APP_CHECK }, wrap(np.callables.notPlacedPick));
export const notPlacedDecide = onCall({ enforceAppCheck: ENFORCE_APP_CHECK }, wrap(np.callables.notPlacedDecide));
```

The HttpsError message must be the short reason (`seat-gone` and so on): the page turns it into plain words.

- Job runner (T04): route `data.job === 'notPlacedPickDue'` to `np.onPickDue(data)`. Keys are `notPlaced_<memberId>:notPlacedPickDue:<version>`; an old key does nothing.
- `actorFor(db, auth, cohortId)` should be T10's helper (returns `{ uid, admin, powers }`). The default reads `staff/{uid}` and the `admin` claim, but not the owner check the rules call `isOwner()`.
- `homeZoneOf(cohort)` should return the org's `homeZone` (LOGIC 1.1 object 1). The default reads `cohort.homeZone`. Nothing here assumes a zone.

## Callers (other tasks)

- T18 publish (E20): for each confirmed participant left out of every group, `np.start({ memberId, reason: 'publish' })`.
- T14 and T15 late joiner (E22, a confirm after the track is published): `np.start({ memberId, reason: 'lateJoiner' })`.
- T13 and T14: when a Not placed person saves new free hours, `np.start({ memberId, reason: 'hoursChanged' })` sends a fresh round.
- T18 Times and groups, "Not placed" list: read `requests/notPlaced_<memberId>` (`payload.pickedGroupId` shows who has picked) and place with `notPlacedDecide { memberId, option: 'place', groupId, overCapacity? }`.
- T08 Needs you: `approvals/notPlaced_<memberId>`, `kind: 'notPlaced'`, `step` one of `choiceEmail`, `noSeat`, `noPick`, `pick`, with `options` (`sendChoices`, `place` + groupId, `approvePick`, `declinePick`, `askMoreHours`, `nextCohort`). Each option is one `notPlacedDecide` call; `notNow` snoozes for `needsYou.snoozeDays`.
- T14 Leave the course and T26 next cohort: when a Not placed person withdraws or moves on, set the request to `Withdrawn`. The pick timer already checks the status and does nothing.
- T24 attendance: `placement.pick` and `placement.team` events, and the request payload, carry `fromSessionNumber` and `notHeldForThem` (R2). The stage 1 member record has no field for it; add `joinedFromSession` to `MEMBER` if T24 wants it on the record.
- T20 calendar: `calendar.addGuest({ key, cohortId, groupId, uid, fromSessionNumber })` after a placement, idempotent by `key`. T21 Slack: `slack.invite({ key, cohortId, groupId, uid })`.

## Emails (T22 templates, outbox rows)

Rows are `outbox/<dedupeKey>` (`templateKey`, `toPersonId`, `zoneUsed`, `testMode` copied from `cohort.testMode`, `status: 'Queued'`, `data`). Swap `defaultQueueMail` for T04's mail queue if it has one. Text in `data` is already written in the recipient's zone with the zone name.

| templateKey | To | data |
|---|---|---|
| `notPlacedChoice` | the person | `choices[]` (`name`, `when`, `first_session`, `fits`), `more`, `pick_by`, `link`, `track_id` |
| `groupAnnounced` | the person | `group_name`, `first_session`, `when`, `first_session_at` (ISO), `from_session`, `late_join` |
| `newGroupMember` | each facilitator | `group_name`, `first_session`, `first_session_at`, `from_session`, `member_uid` |
| `moreHours` | the person | `link` (`/account/confirm?cohort=`) |

## Page

- `src/astro/member/data.ts`: add `'account/choose-group'` to `Member`, with main = `choose-group.main.html` then `choose-group.script.html`, and CSS = account CSS then `choose-group.css`. Title `Choose your group · AI Safety India`, noindex like the other account pages.
- `src/astro/pages/account/choose-group.astro`: `<MemberPage page="account/choose-group" />`.
- `tools/astro-pages.mjs` `NEW_PAGES` and `docs/migration/url-inventory.json`: `/account/choose-group` (private, noindex, not in the sitemap).
- CSP: the page has one inline module script; add its hash where the account pages' hashes live.

## Rules and indexes

- `approvals/{id}`: no block yet in `firebase/firestore.rules`, so it is denied by default. The server writes it. Team reads (admin, or operator with `groups` and `approve`) belong with T08's Needs you rules.
- `outbox/{id}`: server only, denied by default, which is right.
- Composite indexes: `groups (cohortId, trackId)`, `sessions (cohortId, groupId)`.

## Proposed (owner can change)

1. No approved mockup exists for this page. It follows the account pages; please review `?mock=1` before release.
2. The person's own pick has a "Check your choice" screen instead of a 10 second Undo, because LOGIC 2.4 has no Placed back to NotPlaced move. Calendar and Slack run straight after the commit.
3. `auto.assignPick` Off keeps the person's pick on the request for the team to place by hand. Ask me first makes a `pick` Needs you item.
4. A pick that comes after the 3 day Needs you item is still accepted and closes the item.
5. The page lists every group with a seat; the email lists up to 6. A setting `notPlaced.maxChoices` could limit this (not added: `shared/settings.js` is T03's).
6. The team may place someone one seat over capacity (I41) with `overCapacity: true`. A person never can.

## Third party

None.
