# INTEGRATION-G17: Admin Feedback screen

What the coordinator registers for gap filler G17 (the Feedback section of the admin v2 shell; slide 49, with slides 11 and 43). G17 edited no shared file.

## Files (all in `src/astro/admin-v2/`)

| File | What |
|---|---|
| `feedback.astro` | Page body component: `<div id="feedback">` plus a Vite processed `<script>` that calls `boot({ esc })`. Imports `feedback.css` |
| `feedback.model.js` | Pure view model `buildFeedback(input)`, `lowOf`, `settingsPatch`, `access`. Imports `shared/time.js`, `shared/settings.js` |
| `feedback.view.js` | HTML strings (`renderFeedback`, `renderPreview`, `renderLoading`, `renderError`); esc comes in through `useEscape(esc)` |
| `feedback.data.js` | `loadFeedback(api, { cohortId, zone })` and `callableApi(call)` over `httpsCallable` |
| `feedback.client.js` | Browser entry: mount, shell events, refresh each minute while visible, taps, preview sheet, review states |
| `feedback.mock.js` | DATA.md sample (Tue 1 Dec 2026, 9:40 pm IST, week 3 of Cohort 2) for `?mock=1` |
| `feedback.css` | Styles, brand.css tokens only, container queries on `#feedback` (desktop, tablet at 1100, phone at 720) |
| `feedback.test.mjs` | 24 tests: `node --test src/astro/admin-v2/feedback.test.mjs` |

## 1. Test file

Add to `package.json` `"test"`: `src/astro/admin-v2/feedback.test.mjs`

## 2. Page

New Astro only page (add to `tools/astro-pages.mjs` `NEW_PAGES` and `docs/migration/url-inventory.json` as a noindex staff page `/admin-v2/feedback`):

```astro
---
// src/astro/pages/admin-v2/feedback.astro
import AdminV2 from '../../layouts/AdminV2.astro';
import Feedback from '../../admin-v2/feedback.astro';
---
<AdminV2 title="Feedback · AI Safety India Admin" page="admin-v2/feedback.html" active="feedback" base="../"><Feedback /></AdminV2>
```

The shell already links `feedback` to `/admin-v2/feedback`. The screen reads `v2:ready`, `v2:zone`, `v2:cohort` and `window.aisinShell` (cohort id, zone, powers).

## 3. Callables the screen calls

Existing, used by their real names:

| Name | Owner | Used for |
|---|---|---|
| `digestList` `{ cohortId }` | G12 `digest.js` | The summaries list (only asked when the viewer has Feedback) |
| `digestPreview` `{ digestId }` | G12 | Preview sheet: what the facilitator will read, and who it goes to |
| `digestApprove` `{ digestId }` | G12 | Approve (needs Feedback and Approve) |
| `digestSkip` `{ digestId, reason }` | G12 | Skip, with a required reason |
| `cohortSetup` `{ op: 'save', id, patch: { settings }, version, reason }` | G1 `admin-api.js` | Summary mode (`auto.digest`, needs Automations), `digest.cadence`, `digest.day`, `digest.minAnswers` (need Settings) |

NEW, nobody owns them yet (owner to assign; both server only, asia-south1, default deny stays on the collections):

### `feedbackOverview` `{ cohortId, zone? }`

Returns the input of `buildFeedback` for one cohort:

```
{ now, homeZone, zone,
  viewer: { uid, role: 'admin'|'operator', powers: [this cohort], leads: [groupIds the viewer facilitates] },
  cohort: { id, name, status, tracks [{ id, name }], settings, settingsVersion },
  groups: [{ id, name, trackId, facilitatorUids }],
  sessions: [{ id, groupId, number, startsAt, status, window: { state, closesAt }, expected, sent,
               scores: { value, facilitation } | null }],
  answers: [{ answerId, sessionId, uid?, name?, values: { worked, better, other, docs }, private?, hidden,
              hiddenReason?, version }],
  people: { uid: { name } } }
```

Rules it must keep (the model strips the same way, as a second lock):
- Caller is an admin or an operator with any of `feedback`, `reports`, `attendance` in the cohort (shell `NAV` powers).
- `expected` = expected senders of the instance (LOGIC 5.5, booked visitors included); `sent` = answers not void. Counts for every allowed caller.
- `scores` (averages of `value` and `facilitation`, 1 to 10, T23 `FEEDBACK.scale`) and `answers` only with `feedback` or `reports`.
- `uid`, `name` and `private` (from `feedbackPrivate/{answerId}`) only with `feedback` (or admin) and never for a group in `viewer.leads` (R12, LOGIC case 18, I26). `reports` only: no uid, no name, no private.
- Only answers with some words in them; void answers left out. Free text never goes into events.
- Index: `answers (cohortId, sessionId)`, `sessions (cohortId, number)`.

### `feedbackHide` `{ answerId, hidden: true|false, reason, version }`

Sets `answers/{answerId}.hiddenFromFacilitator` (and `hiddenReason`, `hiddenBy`, `hiddenAt`), which `digest.js compose` and T28 `buildDigest` already read.
- Caller: admin, or `feedback` in the answer's cohort, and not a facilitator of that answer's group (LOGIC 4.3 "Hide a comment from the facilitator").
- Reason required when hiding (at most 500 characters); kept for the team only.
- Refused with `failed-precondition` when the digest covering that session is `Sent` or `Skipped` ("Before the digest").
- `version` mismatch returns `{ stale: true }`; on success bumps `version` and returns `{ ok: true, version }`.
- One event per change through T02 `writeEvent`: type `answer.hide` / `answer.show`, object `answers/{answerId}`, before and after `{ hidden }` only, the reason in `reason` (never the comment text).

## 4. Review states

`/admin-v2/feedback?mock=1` plus the shell's `&as=owner|operator`, and the screen's own `&fbas=facilitating|reports`, `&state=ask|low|off|none|empty|loading|error`, `&preview=<digestId>` (for example `grp-e_2026-11-29`). The shell's `&w=phone` frames it at 375.

## 5. Open points for the owner

- Low response flag: proposed under half of the expected senders once the form closes, or under `digest.minAnswers`. `LOW_SHARE = 0.5` is a constant in `feedback.model.js`; it could become a setting (`feedback.lowShare`).
- The screen shows the cohort level digest settings; track overrides (Governance may differ) are edited on the Cohort setup screen.
- Approve goes straight through (it does not send at once; the summary goes at the set hour). If the owner wants the 10 second undo (T16) here too, wire `src/static/cohort/undo.js` around `digestApprove`.
- "Told the team privately" notes sit first on the page (UI watch). An action on them ("Mark handled", or a reply link) needs a contact field or a new callable; not built.
- UI watch asked for amber "waiting" and neutral "Hidden" chips; slide 49 (approved) shows them crimson, so the build follows the slide. Owner to choose.
- Buttons are 44 px on phones and touch screens and 32 px on desktop, as on Today (T08). The UI watch asked for 44 px everywhere; owner to choose.
- Slide 49 shows the old 1 to 5 scale; the screen uses 1 to 10, as T23's form asks.

## npm deps

None.

## Third party

None. The lock icon is a hand drawn 2 path SVG.
