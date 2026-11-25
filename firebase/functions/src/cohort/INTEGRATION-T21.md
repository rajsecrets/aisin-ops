# INTEGRATION T21: Slack bot

Files: `firebase/functions/src/cohort/slack.js`, `firebase/functions/test/cohort-slack.test.js` (20 tests, offline).

## Register
1. **Functions test list** (`firebase/functions/package.json`, `scripts.test`): add `test/cohort-slack.test.js`. It imports `../../../shared/settings.js` and `../../../shared/schemas/cohort.js` from the repo root (zod from the root `node_modules`), like the other cohort tests until the shared bundle carries them.
2. **Shared bundle** (`tools/bundle-shared.mjs`): `slack.js` imports nothing from `shared/`. The caller passes `getSetting` (shared/settings.js), which must be bundled into `firebase/functions/shared/` for production (the same need as T04 and T16).
3. **Job runner** (`firebase/functions/index.js`, wherever T04's runner is built):
   ```js
   import { createSlackService, slackJobs, httpSlackClient } from './src/cohort/slack.js';
   const slack = createSlackService({
     db, writeEvent: (tx, e) => writeEvent(tx, e, { db }), getSetting,
     slack: httpSlackClient({ getToken: async () => SLACK_BOT_TOKEN.value() }),
     emailOf: async (uid) => (await getAuth().getUser(uid)).email,
   });
   for (const [name, spec] of Object.entries(slackJobs(slack, { db }))) runner.register(name, spec);
   ```
   Jobs: `slackPublish` (groups/{id}, at E20 publish), `slackJoin` (members/{cohortId}_{uid}, data `{ groupId? }`: E12 confirm, facilitator accepts, Not placed pick), `slackLeave` (data `{ groupId }` or `{ everywhere: true, groupIds }`: E48 removal, E43, facilitator ended, Withdrew, case 71), `slackMove` (data `{ fromGroupId, toGroupId }`: E41), `slackPending` (groups/{id}: a daily sweep, or Slack's `team_join` event), `slackAlumni` (E66). Provider `slack` is already in jobs.js `LIMITS`.
4. **Undo (T16)**: removals go through an undo hold first; the executor for kind `slack.remove` is `slack.removeFromGroup(ctx, { group, person: { uid } })`.
5. **Approval kind**: add `slackTask` to the Approval kinds (LOGIC 1.1 object 30) and the Needs you screen (T08). Doc id `slackTask_{subject}`, power `people`, payload holds uids and Slack's error code only.

## Secret and owner setup (no host env vars)
- Secret Manager: `SLACK_BOT_TOKEN` (xoxb, bot token). Declare with `defineSecret('SLACK_BOT_TOKEN')` on the job function.
- Slack app bot scopes: `groups:write`, `groups:read`, `users:read`, `users:read.email`. Owner: hide member emails in the workspace settings (DECISIONS-v3 B6); the bot can not set that.

## Rules
`cohortSlack/{id}` is server only. No rules block is needed if the rules end in a default deny; otherwise add a deny-all block for `cohortSlack` with an attack test that a signed-in member can not read it.

## Third party
None. No new npm dependency (fetch only).
