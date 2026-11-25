# INTEGRATION-T14: onboarding (confirm page, welcome and nudges, Decline my place, Leave the course)

## Files (T14 owns)
- `firebase/functions/src/cohort/onboarding.js`: the logic, the callables and the job handlers, all through `deps`.
- `firebase/functions/test/cohort-onboarding.test.js`: 30 tests, fakes only (`node --test`).
- `src/astro/member/confirm.main.html`, `confirm.css`, `confirm.ts`: the /account/confirm page.

## 1. Shared copy for the functions
`onboarding.js` imports `../../shared/logic/index.js`, `../../shared/time.js` and `../../shared/settings.js`. Run
`node tools/bundle-shared.mjs` so `firebase/functions/shared/` holds them (it copies all of `shared/`). Until then the
test reads them from the repo's `shared/` through a test-only resolve hook.

## 2. Tests to register
- `firebase/functions/package.json` `scripts.test`: add `test/cohort-onboarding.test.js`.
- `scripts.check`: add `node --check src/cohort/onboarding.js`.

## 3. Callables (firebase/functions/index.js)
```js
import { callables as onboardingCallables, jobs as onboardingJobs, scheduleNudges, toHttpsError } from './src/cohort/onboarding.js';
const ob = onboardingCallables(cohortDeps); // cohortDeps: see section 4
const wrapOb = (fn) => onCall({ region: 'asia-south1', memory: '256MiB', maxInstances: 2, enforceAppCheck: ENFORCE_APP_CHECK },
  async (req) => { try { return await fn(req); } catch (e) { throw toHttpsError(e, HttpsError); } });
export const confirmView = wrapOb(ob.confirmView);
export const confirmPlace = wrapOb(ob.confirmPlace);
export const saveFreeHours = wrapOb(ob.saveFreeHours);
export const declinePlace = wrapOb(ob.declinePlace);
export const leaveCourse = wrapOb(ob.leaveCourse);
export const undoOnboarding = wrapOb(ob.undoOnboarding);
```

## 4. deps (one object shared by the cohort functions)
| Key | From | Used for |
|---|---|---|
| `db` | Admin SDK `getFirestore()` | as it is (doc, runTransaction, collection) |
| `now` | `() => Date.now()` | server time |
| `writeEvent(tx, {type, actor, object, before, after, reason})` | T02 events.js | every state change |
| `jobs.enqueue({key, name, runAt, payload})` | T04 jobs.js | idempotent by key; test mode and dry run live there |
| `undo.hold({key, seconds, uid, job, payload})` -> `{undoId, until}`, `undo.cancel({undoId, uid})` -> bool | T16 undo.js | the 10 second hold; when it ends, T16 runs `job` with `payload` |
| `mail.send({template, cohortId, uid, zone, data, testMode})` | T22 templates through T04 | `testMode: true` must send to the team only |
| `approvals.add(tx, {kind, cohortId, subject, payload, powerNeeded})` | Needs you (T08) | Ask me first |
| `org.homeZone` | the org record | never hard-coded |
| `anchor(cohort, key)` (optional) | the anchor resolver | default: `cohort.anchors[key]`, then `cohort.<lastPart>` (`publishAt`, `lastOfferAt`) |
| `groupsPublished(cohortId, trackId)` (optional) | T18 | default: a query on `groups` |
| `hooks.onConfirmed(tx, offer)` (optional) | T15 | waitlist entry Offered to Joined in the same transaction |
| `stamp(ms)` (optional) | `Timestamp.fromMillis` | default `new Date(ms)` |

## 5. Job names the runner must route
- Handled here (`onboardingJobs`): `onboarding.nudge` -> `jobs.nudge`, `onboarding.welcome` -> `jobs.welcome`,
  `onboarding.declineCommit` -> `jobs.declineCommit`, `onboarding.leaveCommit` -> `jobs.leaveCommit`. Each takes `(deps, payload)`.
- Enqueued here, handled elsewhere: `slack.invite`, `slack.remove` (T21), `calendar.removeGuest` (T20),
  `waitlist.seatFreed {cohortId, trackId, reason}` (T15: checks `waitlist.lastOfferAt` and its own mode),
  `placement.lateJoiner {cohortId, uid, trackId}` (T19, E22).
- T12 calls `scheduleNudges(deps, offerId)` right after each decision offer is Sent (E11).

## 6. Stored shape this needs from T12 and T15
`offers/{offerId}`: `{ cohortId, uid, trackId, kind: 'decision' | 'waitlist' | 'rollover', state: 'Sent' | 'Confirmed' |
'Declined' | 'Expired' | 'Withdrawn', sentAt, expiresAt, version, zone? }`. Server only: rules `allow read, write: if false`
(the page reads it through `confirmView`, so no rules change is needed for T14). T14 adds `confirmedAt`, `declinedAt`, `updatedAt`.
Cohort fields read: `name`, `tracks`, `settings`, `publishAt`, `lastOfferAt` (or `anchors`), `testMode`, `slackJoinUrl`.

## 7. Email templates (T22)
`cohort/confirmed` (E12a: `cohortName, trackName, groupsOn, slackUrl, hoursPath`), `cohort/nudge` and `cohort/lastCall`
(E11: `cohortName, deadline, confirmPath`). All times arrive already written in the recipient's zone.

## 8. The page
- `src/astro/member/data.ts`: add `'account/confirm'` to `Member`, and in SPECS
  `'account/confirm': () => ({ ...confirmSpec() })` with `import { confirmCss, confirmSpec } from './confirm';`.
- `src/astro/views/MemberPage.astro`: for `account/confirm` use `own = accountCss + confirmCss`.
- New page `src/astro/pages/account/confirm.astro`:
  ```astro
  ---
  import MemberPage from '../../views/MemberPage.astro';
  ---
  <MemberPage page="account/confirm" />
  ```
- `tools/astro-pages.mjs`: `account/confirm` in `NEW_PAGES` (Astro only, no Python twin).
- `docs/migration/url-inventory.json`: `/account/confirm` (noindex, private, like `/account/settings`).
- The page loads `/cohort/free-hours.js` (T13) and expects `mountFreeHours(el, { zone, sessionMinutes, slots,
  onChange(slots, summary) })` returning `{ destroy() }`, where `summary` is `[{ text, minutes, tooShort }]`. If T13
  exports another name, change the two lines in `mountGrid()`. It uses T16's `/cohort/undo.js` `showUndo({ message,
  seconds, onUndo })` when present, else its own small toast.
- Review states: `?mock=1&state=confirm | signin | wrong | ended | decline | declined | confirmed | leave | left | facilitator | error`.
- Needs a mockup check against slide 19 before release (house rule).

## Proposed (owner can change)
- Confirm is refused when no marked block is as long as one session (`no-usable-block`).
- Ask me first on `auto.confirmNudges` makes one Approval per nudge with kind `confirmNudges` (LOGIC 3.2 has no kind for it).
- Leave the course sets `groupId: null` and takes the person out of `groups/{id}.memberUids`.

## Third party
None.
