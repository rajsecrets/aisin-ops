# INTEGRATION-T28: facilitator dashboard (/account/facilitator)

## Files (T28 owns)
- `src/astro/member/cohort-facilitator.server.js`: `buildView` (pure view), `buildDigest` (pure, for the digest job),
  `facilitatorCallables(deps)` with the callable `facilitatorDashboard`, `toHttpsError`.
- `src/astro/member/cohort-facilitator.main.html`, `cohort-facilitator.css`, `cohort-facilitator.ts`: the page.
- `src/astro/member/cohort-facilitator.test.mjs`: the tests (`node --test src/astro/member/cohort-facilitator.test.mjs`).

## 1. The function
Copy `cohort-facilitator.server.js` to `firebase/functions/src/cohort/facilitator-dashboard.js` and change its three
shared imports from `../../../shared/` to `../../shared/` (the only lines that differ). Run `node tools/bundle-shared.mjs`.
Better long term: keep one copy in the functions folder and have the test import it from there.

`firebase/functions/index.js`:
```js
import { facilitatorCallables, toHttpsError as fdError } from './src/cohort/facilitator-dashboard.js';
const fd = facilitatorCallables({ db: getFirestore(), now: () => Date.now(), org: { homeZone } /* , links, guideUrl */ });
export const facilitatorDashboard = onCall({ region: 'asia-south1', memory: '256MiB', maxInstances: 2, enforceAppCheck: ENFORCE_APP_CHECK },
  async (req) => { try { return await fd.facilitatorDashboard(req); } catch (e) { throw fdError(e, HttpsError); } });
```
It only reads. No events are written (no state changes). No rules change: the browser reads nothing directly.

Firestore indexes it needs (composite): `members (uid, role)`, `groups (cohortId, facilitatorUids array-contains)`,
`sessions (cohortId, substituteUids array-contains)`, `answers (sessionId, void)`, `attendance (cohortId, uid in)`.
Single field: `sessions.groupId`, `digests.groupId`.

## 2. Tests to register
- `package.json` `scripts.test`: add `src/astro/member/cohort-facilitator.test.mjs` (or move it to `test/` and fix the
  two relative paths at its top).
- Functions `scripts.check`: `node --check src/cohort/facilitator-dashboard.js`.

## 3. The page
- `src/astro/member/data.ts`: add `'account/facilitator'` to `Member`, and in SPECS
  `'account/facilitator': () => ({ ...facilitatorSpec() })` with `import { facilitatorCss, facilitatorSpec } from './cohort-facilitator';`.
- `src/astro/views/MemberPage.astro`: for `account/facilitator` use `own = accountCss + facilitatorCss`.
- New page `src/astro/pages/account/facilitator.astro`:
  ```astro
  ---
  import MemberPage from '../../views/MemberPage.astro';
  ---
  <MemberPage page="account/facilitator" />
  ```
- `tools/astro-pages.mjs`: `account/facilitator` in `NEW_PAGES` (Astro only, no Python twin).
- `docs/migration/url-inventory.json`: `/account/facilitator` (noindex, private, like `/account/settings`).
- Review states: `?mock=1&state=dashboard|calm|lowshare|empty|pool|ended|not|signin|error`.

## 4. What it expects from other tasks
| From | What | Where in T28 |
|---|---|---|
| T25 | callable `checkIn { sessionId, result: 'Held' }`, errors with `details.code` `too-early`, `too-late`, `not-yours`, `already`; page `/account/checkin?session=<id>&result=Moved\|NotHeld` | `held()` in the page script, `LINKS.checkin` |
| T26 | `/account/requests?kind=substitute\|move&session=<id>` | `LINKS.substitute`, `LINKS.move` |
| T24 | `feedbackWindows/{sessionId}` `{ opensAt, closesAt, extendedUntil }` (derived from the settings when absent); marks at `attendance/{c}_{uid}_s{k}` `{ cohortId, uid, number, value, final }` | `timesOf`, marks query |
| T23 | `answers/{sessionId}_{uid}` with `sessionId`, `void`; `visits/{sessionId}_{uid}` with `state` | counts |
| Digest job (E53, owner to assign) | `digests/{groupId}_{weekKey}` `{ cohortId, groupId, sessionIds, sessionNumbers, state: Waiting\|RolledOver\|Sent\|Skipped, answerCount, scores: { value, facilitation }, quotes, themes?, sentAt }`. Build it with `buildDigest(answers, { minAnswers })` so page and email agree. A rolled over week must list its sessionIds again in the digest that finally covers them | X20 reveal, digest column |
| T01 | `/cohort/avatar.js` `avatarImg`, `upgradeAvatars` | header face |
| Docs (later stage) | session `docId` and the doc page; set `deps.links.doc` | Session doc button |
| Curriculum | facilitator guide per week: pass `deps.guideUrl(cohort, trackId, k)` or store `session.guideUrl` | guide button |

## 5. Decisions taken from the spec (please check)
- X20 is enforced on the server: a column shows counts only until the window closes AND a digest covering that
  session is Sent or Skipped. Rolled over sessions stay hidden until the digest that covers them. With the digest Off,
  names show at the next `digest.day` / `digest.hour` (facilitator zone) after the window closed.
- At risk shows for `AtRisk`, `OutOfReach` and `RemovalPending` member states.
- Only regular facilitators see the digest (E53); substitutes see their covered session in Next and Check-in only.
- Quotes come from `worked`, `better`, `other`; `docs` (team only) is never quoted; quotes are sorted, not in
  arrival order; a comment the team hid is left out without a count (F28).

## Third party
None. npm dependencies: none.
