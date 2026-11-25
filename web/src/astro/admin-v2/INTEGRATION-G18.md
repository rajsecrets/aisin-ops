# G18: Settings, test mode switches, later screen: what the coordinator registers

G18 edited no shared file. Owned: `settings.*`, `later.*`, the test mode part of `cohort-setup.*`, this file.

## Files (all in `src/astro/admin-v2/`)
| File | What |
|---|---|
| `settings.logic.js` | Pure: connector catalogue with owner steps (slide 69, BUILD-PLAN owner steps, T20, T21, T29), `connectorStatus`, team address parsing, home zone checks, `abilities` (LOGIC 4.1), the save requests, `buildSettings` |
| `settings.view.js` | HTML strings (`useEscape(esc)`, like `today.view.js`) |
| `settings.client.js` | Browser: mount, the two org forms, review states, live deps |
| `settings.mock.js` | `?mock=1` sample (made-up addresses) |
| `settings.css` | brand.css tokens only, container queries on `#settings-v2` |
| `settings.astro` | Content block for the shell |
| `settings.test.mjs` | 7 tests |
| `later.view.js`, `later.astro`, `later.css` | "Coming in a later release" for Docs and Growth. Static, no browser script |
| `later.test.mjs` | 3 tests |
| `cohort-setup.testmode.js` | Pure: test mode, team addresses, dry run (the fields `jobs.js` reads), who, checks, patch, the off warning |
| `cohort-setup.testmode.test.mjs` | 8 tests (compares with `jobs.js` `testModeOn`, `dryRunOn`, `testModeMessage`) |
| `cohort-setup.view.js`, `.data.js`, `.css`, `.mock.json` | Extended: new "Test mode" tab, `saveTest`, the org read moved to `orgSettings` |

T09's 13 tests stay green. Total for G18: 18 new tests, 31 with T09's, all green:
`node --test src/astro/admin-v2/cohort-setup.test.mjs src/astro/admin-v2/cohort-setup.testmode.test.mjs src/astro/admin-v2/settings.test.mjs src/astro/admin-v2/later.test.mjs`

## 1. Tests
Add to `package.json` `npm test`: `src/astro/admin-v2/settings.test.mjs`, `src/astro/admin-v2/later.test.mjs`, `src/astro/admin-v2/cohort-setup.testmode.test.mjs`. The test mode test imports `firebase/functions/src/cohort/jobs.js` to prove both read the record the same way.

## 2. Pages (Astro only: `tools/astro-pages.mjs` `NEW_PAGES`, and `url-inventory.json` as noindex staff pages)
```astro
--- // src/astro/pages/admin-v2/settings.astro
import AdminV2 from '../../layouts/AdminV2.astro';
import Settings from '../../admin-v2/settings.astro';
---
<AdminV2 title="Settings · AI Safety India Admin" page="admin-v2/settings.html" active="settings" base="../"><Settings /></AdminV2>
```
```astro
--- // src/astro/pages/admin-v2/docs.astro (growth.astro the same with section="growth", active="growth")
import AdminV2 from '../../layouts/AdminV2.astro';
import Later from '../../admin-v2/later.astro';
---
<AdminV2 title="Docs · AI Safety India Admin" page="admin-v2/docs.html" active="docs" base="../"><Later section="docs" /></AdminV2>
```
Settings links to `/admin-v2/settings-team` (T10's suggested page), `/admin-v2/cohort-setup` and `/admin-v2/cohort-setup?sec=test` (`ROUTES` in `settings.logic.js`, one place to change). The later screen links to `/admin-v2/today` and `/admin-v2/settings`.

## 3. Server: real names used (G1, `admin-api.js`)
- Load: `orgSettings {}` -> `{ homeZone, adminCount, connectors, settings }`. Both Settings and cohort setup now read the org this way. T09 read the first `orgs/` doc, the partner organisations directory: fixed in `cohort-setup.data.js` (`orgFrom`).
- Home zone: `cohortSetup { op: 'homeZone', homeZone, reason }` (admin only, event `org.homeZone`).

## 4. Server: PROPOSED for G1 (not in `admin-api.js` yet)
1. `cohortSetup { op: 'orgSettings', patch: { testTeamEmails: [...] }, reason }`. Admin only (org level, LOGIC 4.1). Writes `settings/org.settings.testTeamEmails` (lower case, unique, at most `COHORT_V2.maxTestRecipients`, each at most `COHORT_V2.email.max`), event `org.settings` with before and after, cohortId `allCohorts`. `orgSettings` already returns `settings`, so the read works today. Until the op exists the Settings page says "Saving the team addresses needs the next server update. Nothing changed."
2. `cohortSetup { op: 'testMode', id, patch, reason }`. `save` refuses these fields (not in `CONFIG_FIELDS`), so they need their own op. Patch keys only `testMode`, `testRecipients`, `dryRun` (null deletes). Checks: `automations` in that cohort (or admin); `testMode` going from on to off (`testModeOn` before true, after false) is **admin only** (Go live, LOGIC 4.1, never grantable); not Closed or Archived; `testMode` true, false or `{ all?, 'auto.x'?: bool }`; `testRecipients` valid emails, at most 20, at least one while any test mode is on; `dryRun` keys match `G10_PATTERNS.AUTO_KEY` and are known settings, at most `COHORT_V2.maxDryRun`. Event `testMode.change` (before and after). Until it exists, an admin's save falls back to a direct write of `cohorts/{id}` (rules allow it; no event), an operator's is refused with the server's message.
3. Connector status: nothing writes `settings/org.connectors` yet. Shape the page reads: `{ calendar | email | slack | push: 'connected' | 'needed' | 'problem' | { status, account?, checkedAt?, note? } }`. Suggest a daily check job (T04 cron) per connector (T20 calendar token, mailer, T21 Slack `auth.test`, push key present) that writes it, plus an Approval `connectorProblem` (admin only) when one fails.

## 5. Review states (localhost and the test host only)
- Settings: `/admin-v2/settings?mock=1` plus `&state=full|fresh|problem|loading|error|fail` and `&as=owner|operator`.
- Cohort setup test tab: `/admin-v2/cohort-setup?mock=1&sec=test` (`&cohort=cohort-2` shows a live cohort with a dry run; `&as=operator` cannot turn it off).
- Later: `/admin-v2/docs`, `/admin-v2/growth` (static).

## 6. Not checked
Not seen in a browser: no build, and the preview pane can not screenshot local files. Please look at 1440, 900 and 375 once the pages are built.

## 7. Open points for the owner
- The Docs and Growth wording on the later screen comes from slides 98 to 121. Please confirm it.
- New cohorts start in test mode with no team address. Should "New cohort" copy the Settings team addresses into `testRecipients`? `create` would need to accept the field.

## npm deps, third party
None.
