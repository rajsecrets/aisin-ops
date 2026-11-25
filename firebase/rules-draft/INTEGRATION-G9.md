# INTEGRATION G9: the extra cohort v2 rules (every collection the stage 2 to 4 tasks asked for)

## Files
- `firebase/rules-draft/cohort-extra.rules`: one block, reads only, every write denied (admins included).
- `firebase/test/cohort-v2-extra.rules.test.mjs`: 64 tests (49 plus one per server only collection, 15).

## 1. firebase/firestore.rules
Paste the whole of `cohort-extra.rules` just above
`    // ================================== end COHORT SYSTEM v2 ==================================`.
It uses the stage 1A helpers (`isOperator`, `opPowers`, `hasPower`, `hasAnyPower`, `leadsGroup`, `inGroup`), so it must sit
after them. It adds a second `match /requests/{requestId}` and `match /settings/{settingsDoc}`: Firestore ORs matches on
one path, so the stage 1A and settings blocks stay as they are.

The test file splices the draft in by itself while `firestore.rules` has no `COHORT SYSTEM v2 EXTRA` line, so it runs
before and after the paste.

## 2. firebase/test/package.json
Add `cohort-v2-extra.rules.test.mjs` to the `test` script, after `cohort-v2.rules.test.mjs`.

## 3. What each collection gets
| Collection | Asked by | Read | Write |
| --- | --- | --- | --- |
| `cohortsPublic/{c}` | T07 | anyone, signed out too (get, list) | none |
| `approvals/{id}` | T04, T08, T12, T15, T19, T24, G2 | admins (all, cohort or not); operator with `approve` AND every power in `powerNeeded` (string or list) in that cohort; no `powerNeeded` = admins only | none |
| `requests` (list only) | G2 | adds: operator with `groups` or `sessions` lists that cohort's requests (badge count) | none |
| `settings/org` | T08, T09, G2 | adds: any operator, get only | admins (unchanged) |
| `cohortStats/{c}` | T08 | admins, operators with `people` or `groups` | none |
| `windows/{sessionId}` | T24 | admins, `attendance` or `sessions`, the group's facilitators and members | none |
| `marks/{id}` | T24 | the person, admins, `attendance` | none |
| `corrections/{id}` | T24 | admins, `attendance` | none |
| `waitlists/{c}_{t}` + `entries/{id}` | T15, T12 | admins, `people` or `decide`; never the person (rank) | none |
| `waitlist/{c}_{uid}` (flat) | T11 | as `waitlists` | none |
| `offers/{id}` | T12, T15 | the person (`personId`), admins, `people` or `decide` | none |
| `facilitators/{c}_{uid}` | T12 | the person, admins, `people` (holds `invitedEmail`) | none |
| `decisionBatches`, `decisionLocks` | T12 | admins, `decide` | none |
| `cohortImports/{c}` | T11 | admins, `people` | none |
| server only: `jobs`, `jobRate`, `undoHolds`, `powerGrants`, `cohortCalendar`, `cohortSlack`, `outbox`, `answers`, `feedbackPrivate`, `attendance`, `feedbackWindows`, `visits`, `checkins`, `digests`, `pushDevices` | T04, T10, T16, T19, T20, T21, T23, T25, T28, T29 | nobody | nobody |

Every operator read also needs a verified email and the cohort still open to the team (`teamOpen`, `accessEndsAt`).

## 4. Watch on the first emulator run
- `approvals` operator count: the test `operator counts` expects a query with `cohortId ==`, `powerNeeded ==` and
  `state ==` to pass, the rules engine reading `powerNeeded` from the equality filter. If the emulator refuses it, drop
  that one `ok` line and serve the operator count from `cohortStats` or a callable; the get rules are unaffected.
- The existing `cohort-v2.rules.test.mjs` test "unknown v2 collections stay closed" reads `approvals/x` as an admin. It
  stays green: every read here is keyed on `resource.data`, so a missing document is refused, admins included.

## 5. For the owner and the task owners (proposed, not decided)
- Requests count: an operator with only `sessions` can now list the cohort's switch requests, and one with only
  `groups` the substitute requests (uids and payload, no contact details). The alternative is a count callable.
- `settings/org` is readable by every operator, so it must never hold a secret (secrets stay in `private/`).
- T11 writes a flat `waitlist/{c}_{uid}` and asked that the person reads their own entry; T15 and T12 write
  `waitlists/{c}_{t}/entries` and say the rank is never shown. The draft follows T15 (team only) for both shapes. T11
  should move to `waitlists/`, then the `waitlist` match can go.
- T23 reads `feedbackWindows/{sessionId}` and writes marks to `attendance/`; T24 writes `windows/` and `marks/`. One name
  each is needed. Both pairs are covered here (T24's names readable, T23's server only).
- T09 reads the home zone from the first `orgs` document, which is the public Organisations directory. G2 and T08 use
  `settings/org`; T09 should read that.
- T29 push tokens: `pushDevices/{id}` is the proposed path for `registerPushDevice`; server only.
- `checkins` and `digests` stay server only as T25 and T28 asked; their screens are served by functions.
