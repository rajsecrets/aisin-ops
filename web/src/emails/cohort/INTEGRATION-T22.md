# T22 integration: cohort email templates

Everything lives in `src/emails/cohort/`. Nothing outside it was edited.

## Files
- `make-cohort.mjs`: the copy and the generator. `node src/emails/cohort/make-cohort.mjs` writes the 17 `<name>.html` and `<name>.txt`; `--check` exits 1 when they are stale. Exports `buildAll`, `T`, `FIELDS`.
- `parts.mjs`: house style parts (copied from `src/emails/make-instant.mjs`; Satoshi text face; paper pill button on dark, RULES R30; TEST line).
- `templates.mjs`: `COHORT_NAMES`, `readCohortTemplate(name)` (same shape as `readTemplate`), `templateName(x)` (maps `cohort/lastCall`, `cohort/confirmed`, `cohort/atRisk`, `cohort/welcome` and the like to the flat names).
- `data.mjs`: `makeCohortMail(time)` returns `{ build(name, facts) }` plus `sessionWhen`, `rangeText`, `weeklyText`, `minutesText`. `build` turns instants and zones into finished strings in the recipient's zone (and the group's zone when it differs) through `shared/time.js`, and checks links (site path or https only).
- `cohort-emails.test.mjs`: 14 tests.

## To register (coordinator)
1. Test: add `src/emails/cohort/cohort-emails.test.mjs` to `npm test` in `package.json`. It loads Handlebars from `firebase/functions/node_modules` (already a functions dependency), so it needs the functions packages installed, as the functions tests do.
2. Bundle: in `src/emails/bundle-templates.mjs`, also bundle `COHORT_NAMES` with `readCohortTemplate` from `./cohort/templates.mjs` (flat names, so `firebase/functions/templates/cohort-*.html|txt` and `subjects.json`). Re-run it and commit the bundle. Optional: add them to `upload-templates.mjs` too.
3. Functions: copy `src/emails/cohort/data.mjs` and `templates.mjs` into the functions bundle next to `shared/time.js` (extend `tools/bundle-shared.mjs`), or import them from there. `templates.mjs` reads files only in `readCohortTemplate`; the functions need only `templateName`.
4. The T04 mail helper (`deps.mail.send({ template, cohortId, uid, zone, data, testMode })`) should call `build(template, { ...facts, zone, testMode, firstName, cohortName, trackName })` and write `{ to, template: { name, data } }` to `mail`. Night rule, dedupe key, caps and test mode routing stay in T04.

## Caller changes needed
- T14 `onboarding.js` passes `data: { cohortName, deadline (already formatted), confirmPath }`. It should pass facts instead: `{ firstName, cohortName, trackName, confirmDeadlineAt (the instant), confirmPath }` for `cohort/nudge` and `cohort/lastCall`, and `{ firstName, cohortName, trackName, publishAt, slackUrl, hoursPath }` for `cohort/confirmed`. The names resolve as they are.

## Templates and their facts (all also need zone, cohortName, trackName; firstName optional; testMode, origin, now optional)
| Name | Event | Facts |
|---|---|---|
| cohort-accepted | E7 Accepted (the welcome, X17) | confirmDeadlineAt, confirmPath; publishAt, firstWeekStart, homeZone optional |
| cohort-confirmed | E12a You are confirmed (`auto.welcome`) | hoursPath; publishAt, slackUrl optional |
| cohort-nudge, cohort-last-call | E11 | confirmDeadlineAt, confirmPath |
| cohort-offer, cohort-offer-reminder | E14, E14a | expiresAt, confirmPath |
| cohort-group | E20a Your group | groupName, facilitators [first names], firstStartAt, sessionMinutes, groupZone, groupPath; slackUrl optional |
| cohort-not-placed | E23 | groups [{ name, facilitators, startAt, sessionMinutes, groupZone, pickPath }], pickBy, choosePath, hoursPath |
| cohort-weekly | E37 (intensive: evening before) | number, week?, intensive?, startAt, sessionMinutes, groupZone, groupName, facilitators, joinUrl, readingsPath, readingsCount?, readingsMinutes?, docPath, windowHours, switchPath? |
| cohort-session-reminder | E38 | number, startAt, sessionMinutes, groupZone, groupName, joinUrl, minutesBefore (`session.reminderMinutes`) |
| cohort-feedback-reminder | E52 | number, startAt, windowHours, formPath |
| cohort-missed (alias atRisk) | E46, with the at risk line | number, misses (including this one), maxMissed, sessionsForThem, claimPath; makeups [{ name, facilitators, startAt, sessionMinutes, groupZone, path }] and markFinalAt optional |
| cohort-removed | E48 | misses, sessionsForThem, reapplyPath; nextCohortName, nextPath optional |
| cohort-reflection | E55 | closesAt, reflectionPath |
| cohort-reflection-reopen | E56 | reopenedUntil, reflectionPath |
| cohort-certificate | E58 | certificatePath; alumniUrl, facilitatePath optional |
| cohort-did-not-complete | E59 | attended, sessionsForThem, maxMissed; nextCohortName, nextPath optional |

## Notes
- "At risk" has no email of its own (LOGIC 2.4: the missed email already went); the missed email shows the at risk line when misses equal `maxMissed`.
- Not included, no task asked: decision Waitlist and Not this time (existing `waitlist` and `rejected` templates), waitlist closed and the other R10 short notices, facilitator emails (check-in, substitutes, digest, facilitator certificate).
- Copy uses "about 2 minutes" for confirming and the feedback form, taken from the deck; owner to confirm.

## Third party
None. No new dependencies.

## G3 additions

Task G3 (gap filler) extended this system; nothing outside `src/emails/cohort/` was edited. 33 more templates (50 in all), same parts, same rules.

### Files
- `make-cohort.mjs`: the G3 templates and their `FIELDS` (two blocks marked G3), `B.list` for short lines.
- `parts.mjs`: `list(key)`, a box of short lines (digest comments; escaped in HTML).
- `data-g3.mjs` (new): `makeG3Builders(helpers)`, the builders of the new templates. `data.mjs` merges them in.
- `templates.mjs`: the new names in `COHORT_NAMES`, aliases for every name other tasks already send, `aliasFacts(x)` (facts an alias implies, such as `role: 'facilitator'`). `templateName` now also takes `cohort.offer` style names.
- `data.mjs`: `build` merges `aliasFacts` under the caller's facts (an `undefined` fact never overrides).
- `cohort-emails.test.mjs`: 26 tests (was 14).

### To register (coordinator)
- Same as above. Step 3 now copies `data-g3.mjs` too (data.mjs imports it).
- Bundle the 33 new names: `COHORT_NAMES` already lists them.

### Templates, the names that reach them, and their facts (plus zone, cohortName, trackName as usual)
| Template | Names already used by other tasks | Facts |
|---|---|---|
| cohort-facilitator-welcome | `cohort-decision-facilitator-accepted` (T12), `facilitatorInvite` | accountPath; publishAt, slackUrl optional |
| cohort-facilitator-groups | (E20, none yet) | groups [{ name, startAt (first), sessionMinutes, groupZone, members?, coFacilitators?, path }], dashboardPath |
| cohort-facilitator-weekly | (E37 for facilitators, none yet) | number, startAt, sessionMinutes, groupZone, groupName, joinUrl, docPath, checkinPath, windowHours; readingsPath, members, visitors, coFacilitators, substitutePath, intensive optional |
| cohort-facilitator-new-member | `newGroupMember` (T19) | memberName (first name), fromSession, firstStartAt, sessionMinutes, groupZone, groupName, groupPath |
| cohort-facilitator-member-change | `switchWeekFacilitators` (oneWeek), `switchFacilitators` (T26) | direction visiting, away, joining or leaving; memberName, groupName, number, startAt; otherGroupName, sessionMinutes, groupZone, groupPath optional |
| cohort-checkin-ask, cohort-checkin-reminder | `cohort/checkinAsk`, `cohort/checkinReminder` (T25) | number, startAt, groupName, checkinPath; sessionMinutes, groupZone; changeUntil (ask), closesAt (reminder) optional |
| cohort-checkin-decided | `cohort/checkinDecided` (T25) | number, startAt, groupName, result (Held, PresumedHeld, NotHeld, Moved), checkinPath; note optional |
| cohort-pick-new-date | `newDateDue` (E34) | number, startAt, groupName, newDateDueAt, pickPath |
| cohort-feedback-digest | `cohort/feedbackDigest` (G12 digest.js), `digest` | exactly G12's `emailFacts`: groupName, sessionNumbers, weeksLabel, answers, minAnswers (refused below it), valueAvg, runAvg (text or number, 0 to 10), prepLine, worked[], better[], other[] ("Anything else"), actionPath. Also takes weeks, prepMinutes, digestPath. Never names or uids. |
| cohort-substitute-request | `substituteAsk`, `substituteCoAsk` (alone, T26) | groupName, requesterName, sessions [{ number, startAt, path? }], sessionMinutes, groupZone, answerPath; answerBy, alone optional |
| cohort-substitute-added | `substituteLeads` (T26), `whoLeads` | number, startAt, groupName, substituteName; facilitators, sessionMinutes, groupZone optional |
| cohort-substitute-lost | `substituteLost` (T26) | number, startAt, groupName |
| cohort-claim-ask | `attendanceClaimAsk` (T24) | memberName, number, startAt, groupName, answerBy, claimPath |
| cohort-session-moved | `sessionTimeChanged` (T26), `sessionNewDate` (newDate) | number, startAt (new), groupName, groupPath; fromStartAt, sessionMinutes, groupZone, switchPath optional |
| cohort-not-held | `cohort/notHeldNotice` (T25) | number, startAt, groupName, groupPath |
| cohort-session-cancelled | `sessionSkipped`, `sessionDropped` | kind skipped or dropped, number, startAt, groupName; newStartAt (skipped) optional |
| cohort-make-up-offer | `makeUpOffer` (T26) | number, startAt (new), groupName, choosePath; makeups [as cohort-missed] optional |
| cohort-mark-corrected | `markCorrected` (T24) | number, startAt, to (Attended, AttendedElsewhere, Missed, NotHeldForThem), coursePath; reason, misses, sessionsForThem, maxMissed optional |
| cohort-missed-correction | `missedSessionCorrection` (T24) | number, startAt; coursePath optional |
| cohort-request-declined | `requestDeclined` (T26), `attendanceClaimDeclined` (kind claim, T24) | kind (switch, permanentSwitch, oneWeekSwitch, trackChange, nextCohort, claim, move); number, note, requestsPath optional |
| cohort-switch-asked | `switchAsked` (T26) | kind switch, permanentSwitch, trackChange or nextCohort |
| cohort-switch-week-booked | `switchWeekBooked` (T26) | number, startAt, sessionMinutes, groupZone, groupName (host), joinUrl, docPath, windowHours; ownGroupName, requestsPath optional |
| cohort-switch-week-cancelled | `switchWeekCancelled` (T26) | number, startAt; ownGroupName, sessionMinutes, groupZone optional |
| cohort-visit-lapsed | `switchWeekLapsed`, `visitCancelledByMove` (moved) (T26) | number, startAt, hostGroupName, switchPath |
| cohort-switch-done | `switchDone` (T26) | groupName, facilitators, firstStartAt, sessionMinutes, groupZone, groupPath; fromSession, notHeldForThem [numbers], trackChange, slackUrl optional |
| cohort-next-cohort-kept | `nextCohortKept` (T26) | nextCohortName; nextPath optional |
| cohort-waitlist-closed | `cohort.waitlistClosed` (T15) | nextCohortName, nextPath (or nextCohortLink) optional |
| cohort-offer-withdrawn | `cohort.offerWithdrawn` (T15) | none |
| cohort-more-hours | `moreHours` (T19) | hoursPath (or link) |
| cohort-decision-waitlisted, -rejected, -interview | `cohort-decision-*` and `cohort-decision-facilitator-*` (role facilitator) (T12) | waitlisted: lastOfferAt, replyHours optional (participants only); rejected: nextCohortName, readingPath, eventsPath optional; interview: bookingUrl (https), callMinutes, bookBy optional |
| (existing) cohort-accepted, -missed, -group, -not-placed, -offer, -offer-reminder | `cohort-decision-accepted`, `missedSession`, `groupAnnounced`, `notPlacedChoice`, `cohort.offer`, `cohort.offerReminder` | as in the table above |

### "Your group" (E20a): one template, three callers
`cohort-group`, reached as `groupAnnounced` (T19, G7) or `cohort-group`. It takes G7 groups.js facts as they are (T22's: groupName, facilitators, firstStartAt as ISO, sessionMinutes, groupZone, groupPath) and T19 notplaced.js rows as they are (group_name, first_session_at, from_session; `when` and `first_session` are ignored, since the template writes the time in the recipient's zone itself). Facilitators, the length and the late join line ("You join from week 3") are optional; without a length the time is the start only; without a link it is `/account/group` (G7 `GROUP_PATH`). Better still, T19 sends the G7 facts too, so its email names the facilitator and the end time. Facilitators get their groups from `cohort-facilitator-groups` (G7 note: there was no facilitator template).

### Caller changes needed
Every caller sends facts (instants, zones, first names, paths), not finished strings, as T22 asked of T14: T12 `decisions.js` (`confirmDeadlineAt` not `deadline`), T15 `waitlist.js` (`expiresAt` not `deadline`), T19 `notplaced.js`, T24 `attendance.js` (`startAt` and `number` not `session_time`, `session_number`), T25 `checkin.js` (`startAt` not `when`), T26 `requests.js` (`memberName` instead of `member_uid`, `nextCohortName` instead of `to_cohort_id`). A missing fact throws, so a stale caller fails in its first test.

### Not done (no spec or no caller yet)
Facilitator end survey, ratings, facilitator certificate (E60 to E62), testimonial published, access warning, powers changed, decision correction, Monday team email.
