# INTEGRATION T27: participant dashboard (Today, Course, Group, Me)

What the coordinator registers. T27 edited no shared registry and nothing outside `src/astro/member/cohort-participant.*`.

## Files
- `cohort-participant.astro` (component), `.model.js` (pure view model), `.view.js` (pure markup), `.data.js` (reads), `.client.js` (browser), `.mock.js` (review states), `.css` (brand tokens only).
- `cohort-participant.test.mjs`: 15 tests, all green with `node --test src/astro/member/cohort-participant.test.mjs`.

## 1. Tests
Root `package.json` test list: add `src/astro/member/cohort-participant.test.mjs` (or move it to `test/cohort-participant.test.mjs` and change its imports to `../src/astro/member/...`).

## 2. Page (Astro only; add to `tools/astro-pages.mjs` NEW_PAGES and `docs/migration/url-inventory.json`)
Proposed address `/account/course` (noindex, signed in), `src/astro/pages/account/course.astro`:
```astro
---
import InfoLayout from '../../layouts/InfoLayout.astro';
import Participant from '../../member/cohort-participant.astro';
---
<InfoLayout page="account/course.html" base="../" title="Your course · AI Safety India" description="Your AI Safety India course: the next session, your certificate, every week, your group and the changes you can make." share={'<meta name="robots" content="noindex, nofollow">'}><Participant /></InfoLayout>
```
Adapt the props to what `MemberPage`/`InfoLayout` take for the other account pages (account header, share block). T29's app should open on this page (onboarding ends on Today). The cohort comes from `?cohort=<id>` or the person's open participant record.

## 3. Runtime files it loads (absolute paths, not bundled)
`/firebase/firebase-auth.js` (exports `app`, `auth`, `db`, `SDK`, `EMULATOR`), `${SDK}/firebase-firestore.js`, `${SDK}/firebase-functions.js`, `/cohort/avatar.js` (T01, for the Notionists upgrade; the bundled copy only draws the initials fallback). CSP: nothing new (same origin, gstatic already allowed, no inline style; the progress bar width is set through CSSOM).

## 4. Callable needed: `participantDashboard` (asia-south1). Not written by T27 (no functions path owned)
Suggested owner: T24 (attendance) with T26, or the coordinator. Input `{cohortId, zone}`; caller must hold `members/{cohortId}_{uid}` as a participant. Output (every field optional; the page says less, never something wrong):
```
{ serverNow, me: {name},
  marks: [{number, value: Attended|AttendedElsewhere|Missed|NotHeldForThem|OpenNow|PendingCheckin|NotYet, final, makeUpCloseAt, hostGroupName, hostStartsAt}],
  sent: [sessionId],                      // answers received while the window is open
  people: {uid: {name}},                  // the group's facilitators and members only (first names are shown)
  curriculum: [{number, title, readingsHref?, readings: [{title, href, minutes}]}],
  docs: {number: href},                   // the session doc of each week (2.16+); absent hides the links
  makeUps: [{sessionId, groupId, groupName, startsAt, facilitatorNames, seatsLeft}],  // same track, same session number, this make-up period (LOGIC 5.5)
  visits: [{sessionId, number, groupName, startsAt, durationMin, meetLink, facilitatorNames}],  // Booked one-week switches
  reflection: {href, closesAt}, certificate: {href, number}, publishAt, pickBy,
  links: {slack, claim: false to hide "I was on the call"} }
```
Times are UTC instants (ms or ISO with Z); the page writes them in the zone. Until it exists the page still shows the moment, the weeks, the group (faces without names) and Me from Firestore alone, with a "Some parts did not load" note.

## 5. Firestore reads it makes (rules already allow them; please add rules tests)
- `members` where `uid == me` (rule: `resource.data.uid == request.auth.uid`).
- `cohorts/{id}`, `groups/{groupId}` (they are in `memberUids`).
- `sessions` where `groupId == theirs` (rule `inGroup(resource.data.groupId)`): add a test that this list query passes for a member and fails for another user.
- `requests` where `requesterUid == me` and `cohortId == id`.
The browser never writes on this page.

## 6. Links to other tasks' pages (one place: `ROUTES` in `cohort-participant.model.js`)
`/account/confirm?cohort=` (T14: free hours, zone, Leave), `/account/feedback?session=` (T23), `/account/requests?cohort=&kind=switchWeek|switchGroup|defer|claim&session=&group=&id=` (T26; `claim` is the attendance claim, "I was on the call"), `/account/choose-group?cohort=` (T19), `/account/settings`. Change them there if those tasks chose other addresses.

## 7. Notes for the owner
- Follows slides 53, 54, 76 and 80, with the review fixes: "Session doc, Your row" (G8), "I was on the call" (G3), visitor seats wording (G13), open requests on Me (G16), Cannot make it is a button (G17), both clocks for people outside the group's zone (G18), Time zone and Change my group on Me (G30), the day written when a time passes midnight (G34).
- Notification switches on Me are a link to account settings, not toggles, until T29 owns push preferences.
- Review states: `?mock=1&state=before|live|open|sent|missed|atrisk|outofreach|confirmed|notplaced|reflection|certified|left|none&zone=Asia/Karachi#today|#course|#group|#me`. Checked in a browser at 1440 and 390 against the slides; needs the owner's look and the axe and 360/768/1440 review once the page is registered.

## Third party, npm
None.
