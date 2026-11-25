# INTEGRATION T26: requests (switches, track change, next cohort, moves, substitutes)

Files (all new):
- `firebase/functions/src/cohort/requests.js`: `createRequests`, `RequestError`, pure helpers (`visitGuards`,
  `switchMapping`, `moveGuards`, `whoIsFree`, `makeUpPeriod`, `liveInstance`, `upcomingOf`), names (`KINDS`,
  `TEMPLATES`, `JOBS`, `UNDO_KINDS`, `APPROVAL`, `AUTO`, `PAGE_PATH`)
- `firebase/functions/test/cohort-requests.test.js` (27 tests, offline, fakes only)
- `src/astro/member/requests.main.html`, `requests.css`, `requests.ts` (page spec), `requests.test.mjs` (7 tests)

Reuses: `shared/logic` request tables and `participant` (canMove before every change), `shared/settings.js`,
`shared/time.js`, `keys.js`, and from neighbours `notplaced.js` (`defaultActorFor`, `fitsHours`, `ms`, `seatCount`,
`seatsLeft`) and `waitlist.js` (`resolveAnchor`). No new npm dependency. No third party code.

## 1. Tests to register
- `firebase/functions/package.json` `scripts.test`: add `test/cohort-requests.test.js`; `scripts.check`: add
  `node --check src/cohort/requests.js`. The test reads `../../../shared/` through the same resolve hook as T14.
- Root `package.json` `test` list: add `src/astro/member/requests.test.mjs` (or move it to `test/` if the list only
  takes that folder; it reads its files relative to itself).

## 2. index.js wiring (functions)
```js
import { createRequests, RequestError } from './src/cohort/requests.js';
const requests = createRequests({
  db, writeEvent, scheduler,                   // T02, T04 ({ enqueue({ key, runAt, data }) })
  homeZoneOf: async () => org.homeZone,        // the org's home zone (never written in code)
  actorFor: teamActorFor,                       // T10's helper: (db, auth, cohortId) => { uid, admin, powers } | null
  markOf: attendance.markOf,                    // T24: (tx, { cohortId, uid, number }) => { value, final, finalAt } | null
                                                //      default reads attendance/{cohortId}_{uid}_s{k} (T23's shape)
  undo,                                         // T16: undo.hold(...)
  calendar: calendarAdapter, slack: slackAdapter, // section 5
  placeInNextCohort: waitlist.rollover,         // T15, optional: (tx, { fromCohortId, toCohortId, uid, trackId, requestId, at })
});
const wrap = (fn) => async (req) => {
  try { return await fn(req); }
  catch (e) { if (e instanceof RequestError) throw new HttpsError(e.code, e.reason, { reason: e.reason, ...e.details }); throw e; }
};
const opts = { region: 'asia-south1', enforceAppCheck: ENFORCE_APP_CHECK, maxInstances: 5 };
for (const name of ['requestsView', 'switchPreview', 'bookWeekSwitch', 'cancelWeekSwitch', 'askGroupSwitch',
  'askTrackChange', 'askNextCohort', 'withdrawRequest', 'decideRequest', 'acceptRollover', 'moveOptions',
  'moveSession', 'askSubstitute', 'substituteCoAnswer', 'acceptSubstitute', 'assignSubstitute', 'cancelSubstitute'])
  exports[name] = onCall(opts, wrap(requests.callables[name]));   // or one export line each
```
- Undo (T16): add `...requests.executors` to `createUndoService({ executors })`. Kinds: `request.cancelSwitch`
  (Booked to Cancelled) and `session.move` (E31). Both re-check everything when they run; a stale version does nothing.
- Job runner (T04): register jobs `switchEffective`, `requestAge`, `subFlag`, `subExpire`, each
  `run: (ctx) => requests.onTimer(ctx.data)`. Keys are `{requestId}:{job}:{version}`; old versions do nothing.
- T19: pass `offerNextCohort: requests.offerNextCohort` to `createNotPlaced`.
- T24: call `requests.onHostFinal({ hostSessionId })` when a host window goes Final, and
  `requests.onHostGone({ hostSessionId })` when a host instance is NotHeld or Cancelled. T24 sets the mark
  AttendedElsewhere and the visit state Attended.
- Any move made elsewhere (E36 calendar sync, T25 check-in Moved, team skips): call
  `requests.onSessionMoved({ sessionId })` after the commit (G-M7 and 5.8 rule 4).
- The page's undo button calls T16's `cancelUndo({ holdId })`.

## 3. Schema and rules (shared/schemas/cohort-limits.js, cohort.js, firestore.rules: not mine to edit)
- `REQUEST.kinds`: add `move` with `statuses.move = ['WaitingForTeam', 'Approved', 'Declined', 'Withdrawn']` and
  `power.move = 'sessions'` (LOGIC 2.9 has the move request; stage 1 left it out). Until then requestDoc refuses it.
- `memberDoc` (strict) needs the fields this writes and T23 reads: `groupJoinedAt` (stamp, the switch cutover),
  `notHeldForThem` (int list, LOGIC 5.5 mapping), and reads `firstName` if present (the facilitator first name in
  emails; absent is fine).
- New server only collections (the final deny-all rule covers them, no rules change): `visits/{ownSessionId}_{uid}`
  (T23 already reads it), `rollovers/{toCohortId}_{uid}` (only when T15's hook is not wired), and the
  `approvals/{kind}_{requestId}` items (kinds switchNeedsLook, trackChange, nextCohort, rollover, moveRequest,
  noSubstitute, substituteAdded).
- Rules read of `requests/{id}` by the requester already exists for the stage 1 kinds; add `move` there too.
- Composite indexes: requests (cohortId, requesterUid), requests (cohortId, kind), sessions (cohortId, groupId),
  sessions (cohortId, substituteUids array-contains), groups (cohortId, trackId), groups (cohortId, facilitatorUids
  array-contains), members (cohortId, role), visits (cohortId, ownSessionId).

## 4. Email templates for T22 (outbox templateKey, recipient's zone in `zoneUsed`, data fields)
`switchWeekBooked` (group_name, session_number, when, form_until, session_id, own_group_name),
`switchWeekFacilitators` (member_uid, session_number, direction visiting|away, other_group, when),
`switchWeekCancelled`, `switchWeekLapsed` (session_number, link), `switchAsked` (group_name, track_change |
next_cohort: "The team will look at it. You can write to us"), `switchDone` (group_name, facilitator_first_name,
first_session, from_session, not_held, track_change), `switchFacilitators` (member_uid, direction joining|leaving,
first_session), `requestDeclined` (kind, note: R10 one short notice), `nextCohortKept` (to_cohort_id),
`sessionTimeChanged` (session_number, group_name, from, to; urgent inside 24 hours), `makeUpOffer` (session_number,
link), `visitCancelledByMove` (session_number, link), `substituteCoAsk` and `substituteAsk` (group_name, sessions
[{session_number, when}], pool, team_pick, link), `substituteLeads` (session_number, first_name, when),
`substituteLost` (session_number, when). Every row carries `testMode` from the cohort and `urgent` for the night rule.

## 5. Calendar and Slack adapters (T20, T21)
Called after the commit with `{ key, cohortId, groupId, sessionId?, uid, ... }`; the adapter looks up the guest's
email and calls T20 (or queues it through T04 with the same key):
`calendar.addInstanceGuest({ sessionId, uid, role })`, `removeInstanceGuest({ sessionId, uid })`,
`addSeriesGuest({ uid, fromAt, role })`, `removeSeriesGuest({ uid, fromAt })`,
`moveInstance({ sessionId, version, startAt, durationMin })`, `addCohost({ sessionId, uid, regular: false })`;
`slack.move({ uid, fromGroupId, toGroupId })`, `slack.remove({ groupId, uid })`. A failure is logged, never undoes
the change.

## 6. The page (/account/requests)
- `src/astro/member/data.ts`: Member `'account/requests'` with `requestsSpec()` and `requestsCss` from
  `requests.ts` (as T14 did for confirm). Page file `src/astro/pages/account/requests.astro`:
  `<MemberPage page="account/requests" />`. `tools/astro-pages.mjs` NEW_PAGES (Astro only, no Python twin),
  `docs/migration/url-inventory.json` a new entry `/account/requests` (noindex like the other account pages).
- Links into it: `?cohort=<id>` (home), `&view=week|switch|next`, `&request=<id>` (substitute asks). Review states:
  `?mock=1&state=home|switch|track|next|done|fac|move|sub|notPlaced|signin|none|error`.
- Not yet checked in a browser at 360, 768 and 1440 or with axe: do that against slides 47 and 78 after the build.

## 7. Decisions made here (proposed; the owner can change them)
- A permanent switch takes the seat and swaps the calendar from the new group's next session as soon as it is
  approved; the request turns Effective at that session's start (timer). Seat checks stay in the transaction.
- Off for auto.switchNeedsLook (or switchWithSpace) leaves the request WaitingForTeam with no Needs you item; the team
  sees it in its requests list. Never a flat no (B4).
- allowTrackChangeIn is read for the TARGET track (LOGIC 2.9) and lists the tracks people may change in from; the target's own id means from any track.
- Free hours: a person with no saved hours counts as not free (a move then goes to the team); a substitute with no
  saved hours is not held back by hours, only by clashes.
- G-M7: a substitute who loses a cover after a move sets the request back to Open or PartlyCovered and a new flag
  timer is armed. `shared/logic/request.js` has no Covered to Open row; this write is outside the table on purpose
  (LOGIC 5.7 G-M7). Suggest adding that row as inferred.
- The team (sessions + approve) may move a session to a time not everyone is free for with `confirmNotFree`; members
  not free are excused (NotHeldForThem) and get a make-up offer. The excused uids are in the move request payload
  `excused` (E31b) and in the undo hold payload; T24 needs one place to read them for a direct team move (suggest an
  `excusedUids` field on the session, which SESSION.keys does not have yet). A facilitator
  always gets a move request instead.
