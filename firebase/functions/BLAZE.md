# Going live on the Blaze plan

Everything here is for the project **aisafetyindia-nov2026**. Nothing has been deployed yet. Follow the sections in order; each one is done once. Commands run in a terminal from the `firebase` folder (the one with `firebase.json`), unless a step says otherwise. `gcloud` is the Google Cloud CLI; if you do not have it, every `gcloud` step can also be pasted into **Cloud Shell** (the `>_` button at the top right of console.cloud.google.com), which has it ready.

Expected bill: **USD 0.00 to 0.10 a month** (section 3).

## 1. Switch the project to Blaze

1. Open console.firebase.google.com and click **aisafetyindia-nov2026**.
2. Bottom left, next to "Spark", click **Upgrade**. (Or: the gear icon > **Usage and billing** > **Details & settings** > **Modify plan**.)
3. Choose **Blaze (pay as you go)** > **Select plan**.
4. Pick the Cloud Billing account (or **Create a Cloud Billing account**, add a card, and come back).
5. If Firebase offers a budget, set **1** (USD) and continue. Then click **Purchase** / **Link**.

Blaze keeps every Spark free allowance. You only pay for use above them.

## 2. Set a USD 1 budget alert

A budget only sends emails. It never stops anything; section 7 is how to stop things.

1. Open console.cloud.google.com/billing and click the billing account linked above.
2. Left menu: **Budgets & alerts** > **Create budget**.
3. **Name**: `AISIN USD 1`. **Projects**: only `aisafetyindia-nov2026`. **Services**: all. Leave credits ticked. **Next**.
4. **Budget type**: Specified amount. **Target amount**: `1` (if the account is billed in rupees, enter `90`). **Next**.
5. **Thresholds**: set three rows, all "Actual": **50%**, **90%**, **100%**.
6. Tick **Email alerts to billing admins and users**. **Finish**.

## 3. What it should cost each month

| Service | Free each month | Our use | Cost |
|---|---|---|---|
| Cloud Functions (2nd gen, runs on Cloud Run) | 2 million requests, 180,000 vCPU seconds, 360,000 GiB seconds | at most about 53,000 runs: 8,640 uptime checks, up to 43,200 analytics batches (one a minute), 720 hourly reminder checks, 30 backups, a few hundred unsubscribes, answer checks, instant emails and admin clicks | 0 |
| Cloud Scheduler | 3 jobs per billing account | 3 jobs (list below) | 0 |
| Firestore reads | 50,000 a day | about 3,000 a day for analytics batches and uptime checks, plus under 1,000 on most days; about 4,000 on a reminder day at 2,000 users; the nightly backup reads each document once (5,000 documents = 5,000 reads) | 0 |
| Firestore writes | 20,000 a day | 4 per live reminder, at most 300 reminders a day = 1,200; analytics at most 1,440 (one per batch); uptime 288; instant emails 3 per application or form | 0 |
| Firestore storage | 1 GiB | a few MB | 0 |
| Cloud Storage (backups, asia-south1) | none in this region | 30 nightly copies of a few MB, about USD 0.02 per GB | under 0.01 |
| Secret Manager | 6 secret versions, 10,000 reads | 2 secrets (UNSUBSCRIBE_SECRET, MAIL_KEY), read when a function starts | 0 |
| Artifact Registry (function images) | 0.5 GB | about 2 images per function after the cleanup rule (section 4.4) | 0 to 0.05 |
| Cloud Build (each deploy) | 2,500 build minutes | about 10 minutes a deploy | 0 |
| Cloud Logging | 50 GiB | a few MB | 0 |
| Email (the owner's Hostinger business mailbox, already paid for with the hosting) | about 1,000 emails a day | the sender stops at 900 a day (`MAIL_DAILY_CAP` in src/mailer.js) and sends the rest the next day; reminders at most 200 of those | 0 |

**The functions** (index.js):

| Function | Trigger | What it does |
|---|---|---|
| `reminders` | schedule | Reminder emails (pages/REMINDERS.md) |
| `sendTestReminder`, `runRemindersNow` | callable, admins | Reminder test and run now |
| `unsubscribe` | HTTPS, public | The page behind every reminder's unsubscribe link |
| `validateAnswers` | new `applications/{id}` | Trims answers the rules cannot check |
| `firestoreBackup` | schedule | Nightly export; also stamps `status/current.lastBackupAt` |
| `ingestHits` | HTTPS, open (no key) | Cookie-free page view counts from the Node server into `analyticsDaily/{day}` (`analyticsTest/{day}` for test hosts) (#9). Guards: POST JSON under 64 KB, the batch shape and caps, 120 batches an hour per caller IP (in memory, never stored), 200,000 hits a day, unknown paths counted as `(other)` |
| `uptimeCheck` | schedule | `/healthz` on each site in `src/config.js` UPTIME_TARGETS and the Luma feed's age; alert emails, `status/current`, `incidents/{id}` (#11) |
| `applicationEmails` | new `applications/{id}` | Confirmation to the applicant (`received`) and a notice to the team (`form-new`) (#16) |
| `onSubmissionCreated` | new `submissions/{id}` | Confirmation (`form-received-<type>`) and team notice for the public forms (#16) |
| `sendMail` | new `mail/{id}` | Sends it through the Hostinger mailbox (nodemailer, `src/mailer.js`) and writes `delivery` back as the Trigger Email extension did. Once per document, 900 a day, honours `settings/notifications` and reminder test mode |
| `saveMailSettings`, `sendTestMail` | callable, admins and the owner | Settings > Email: check the login and save it (password encrypted with `MAIL_KEY` into `private/mail`); a test email to yourself |

Alerts and team notices go to `OWNER_EMAIL` in `functions/src/config.js` (one constant).

**The scheduled jobs** (exactly 3, the free number; a 4th costs USD 0.10 a month and `test/config.test.js` fails):

1. `reminders`: `0 * * * *` (on the hour, every hour, India time). It reads one settings document and stops unless it is inside the send window and has work to do. The same run then sends any mail left waiting (`RETRY`: over yesterday's cap, or queued before email was set up), one query when there is none.
2. `firestoreBackup`: `30 2 * * *` (02:30 every night, India time).
3. `uptimeCheck`: `*/5 * * * *` (every 5 minutes, India time). Down after 2 failed checks in a row; one email per incident, a reminder every 6 hours, one "Back up" email.

The mail sender and the instant emails are triggered by new documents, not by a schedule, so they add no job.

**The cost guard in the code** (index.js, checked by `test/config.test.js`): every function is in asia-south1, uses 256 MiB of memory, scales to zero when idle (`minInstances: 0`, so nothing runs and nothing is billed between calls) and can run at most 1 or 2 copies at once (`maxInstances`), so a flood of requests cannot run up a bill. The reminder sender has a hard daily ceiling of 300 emails, whatever `.env` says.

## 4. One-time setup

### 4.1 The unsubscribe secret

Every reminder carries a signed unsubscribe link. Without this secret the reminder run sends nothing and logs an error.

```
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
firebase functions:secrets:set UNSUBSCRIBE_SECRET --project aisafetyindia-nov2026
```

Paste the long value from the first line when the second one asks. Do not save it in any file. Changing it later breaks every unsubscribe link already sent.

### 4.2 The mail path: our own sender and the Hostinger mailbox

The functions and the admin page only write documents to the `mail` collection. Our `sendMail` function sends them through the owner's Hostinger business mailbox. There is no extension to install and nothing to set on the web host.

1. The encryption key for the saved mailbox password (do this before the first deploy; the functions will not deploy without it):

   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   firebase functions:secrets:set MAIL_KEY --project aisafetyindia-nov2026
   ```

   Paste the long value from the first line when the second one asks. Do not save it in any file. If it is ever changed, enter the mailbox password again in Settings > Email.
2. Nothing to upload for the email templates: they are bundled with the functions code (`firebase/functions/templates/`, copied from `src/emails/` by `node src/emails/bundle-templates.mjs`, which the functions predeploy also runs), and `sendMail` uses them when Firestore has no `emailTemplates/{name}`. Uploading with `src/emails/upload-templates.mjs` is optional: a document in `emailTemplates` overrides the bundled copy of the same name, so a template can be changed without a deploy (that script needs gcloud application-default credentials).
3. After the deploy (section 5): **Admin > Settings > Email: enter the address and password, Save, Send a test to me.** Save checks the login with Hostinger first; the status turns to Connected, and the test email arrives in your own inbox. Mail queued before this waits and goes out within the hour.
4. **SPF and DKIM in hPanel.** Hostinger usually sets both up automatically for its own mail (hPanel > Emails > the domain > DNS settings, or Email authentication: both should show as active). If the domain's DNS is not on Hostinger's nameservers, copy the SPF (`include:_spf.mail.hostinger.com`) and DKIM (`hostingermail._domainkey`) records hPanel shows into that DNS. Add a DMARC record too (ADMIN.md, section 3).

### 4.3 The backup bucket (with the 30 day rule)

First check where the database lives; the bucket must be in the same place:

```
gcloud firestore databases describe --database="(default)" --project=aisafetyindia-nov2026 --format="value(locationId)"
```

If that says `asia-south1`, run these. (Otherwise replace `asia-south1` in the first command with what it said.)

```
gcloud storage buckets create gs://aisafetyindia-nov2026-backups --project=aisafetyindia-nov2026 --location=asia-south1 --uniform-bucket-level-access --public-access-prevention --soft-delete-duration=0
```

Make a file `lifecycle.json` with this one line:

```
{"rule": [{"action": {"type": "Delete"}, "condition": {"age": 30}}]}
```

then:

```
gcloud storage buckets update gs://aisafetyindia-nov2026-backups --lifecycle-file=lifecycle.json
gcloud storage buckets describe gs://aisafetyindia-nov2026-backups --format="default(lifecycle_config)"
```

The last line should show the Delete rule with age 30. Backups older than 30 days are then deleted by Google automatically. You can delete `lifecycle.json` afterwards. (`--soft-delete-duration=0` stops Google keeping deleted backups for a further 7 days, which would be billed.)

Then let the backup function start exports and let Firestore write into the bucket. Find the project number first:

```
gcloud projects describe aisafetyindia-nov2026 --format="value(projectNumber)"
```

and use it in place of `NUMBER` below:

```
gcloud projects add-iam-policy-binding aisafetyindia-nov2026 --member=serviceAccount:NUMBER-compute@developer.gserviceaccount.com --role=roles/datastore.importExportAdmin
gcloud storage buckets add-iam-policy-binding gs://aisafetyindia-nov2026-backups --member=serviceAccount:NUMBER-compute@developer.gserviceaccount.com --role=roles/storage.admin
gcloud storage buckets add-iam-policy-binding gs://aisafetyindia-nov2026-backups --member=serviceAccount:service-NUMBER@gcp-sa-firestore.iam.gserviceaccount.com --role=roles/storage.admin
```

(If the last command says the account does not exist, run `gcloud beta services identity create --service=firestore.googleapis.com --project=aisafetyindia-nov2026` and try again.)

### 4.4 Artifact Registry cleanup (keep the last 2 images)

Every deploy stores a container image per function. Without a rule they pile up past the free 0.5 GB. Do this right after the first deploy (the repository `gcf-artifacts` appears then). Make a file `cleanup.json`:

```
[
  {"name": "keep-last-2", "action": {"type": "Keep"}, "mostRecentVersions": {"keepCount": 2}},
  {"name": "delete-older", "action": {"type": "Delete"}, "condition": {"tagState": "any", "olderThan": "1d"}}
]
```

then run:

```
gcloud artifacts repositories set-cleanup-policies gcf-artifacts --project=aisafetyindia-nov2026 --location=asia-south1 --policy=cleanup.json --no-dry-run
```

This keeps the 2 newest images of each function (so you can roll back once) and deletes the rest. If `firebase deploy` asks how many days to keep images, you can answer No; this rule already handles it.

### 4.5 Old reminder logs (90 days)

```
gcloud firestore fields ttls update expireAt --collection-group=reminderLog --enable-ttl --project=aisafetyindia-nov2026
gcloud firestore fields ttls update expireAt --collection-group=reminderRuns --enable-ttl --project=aisafetyindia-nov2026
```

### 4.6 Analytics needs no setup (#9)

`ingestHits` takes no key, because the web host holds no environment variables or secrets. The server posts `{ts, test, hits: [{path, ref, utmSource, utmMedium, utmCampaign, device, count}]}` (and `{path, luma, count}` for a Luma button click) as JSON; the shape and the guards are at the top of `src/analytics.js`. Abuse can at worst inflate the site's own counts, within the daily ceiling.

### 4.7 Old mail, incidents and quotas (TTL)

```
gcloud firestore fields ttls update expireAt --collection-group=mail --enable-ttl --project=aisafetyindia-nov2026
gcloud firestore fields ttls update expireAt --collection-group=incidents --enable-ttl --project=aisafetyindia-nov2026
gcloud firestore fields ttls update expireAt --collection-group=mailQuota --enable-ttl --project=aisafetyindia-nov2026
gcloud firestore fields ttls update expireAt --collection-group=mailCounters --enable-ttl --project=aisafetyindia-nov2026
```

Mail documents expire after 30 days (the sender adds `expireAt` to any that lack it), incidents after 12 months, quota and daily send counters after 2 days.

### 4.8 Templates and the index for "Emails today"

The eight instant and uptime templates are in the bundle with the others, so there is nothing to upload (`upload-templates.mjs` stays optional, for overrides). Deploy `firestore.indexes.json` (`firebase deploy --only firestore:indexes`): the uptime check counts today's mail by `delivery.state` and `createdAt`.

## 5. Deploy

Check first, on your computer (the emulators use the fake project `demo-aisin`, never the real one):

```
cd functions
npm ci
npm test
cd ..
firebase emulators:exec --only firestore,auth --project demo-aisin "npm --prefix functions test"
```

Both should end with `fail 0`. Then deploy the rules (pages/REMINDERS.md) and the functions:

```
firebase deploy --only functions --project aisafetyindia-nov2026
```

The first time, the CLI switches on Cloud Functions, Cloud Run, Cloud Build, Cloud Scheduler, Eventarc, Artifact Registry and Secret Manager. That can take a few minutes. Then do section 4.4.

**First run safety.** Reminders start in test mode (`testMode` missing counts as on): they write what they would send to `reminderLog` and send nothing. In the admin page, keep test mode on, press **Run now**, read the log for two or three days, press **Send a test to me** to see the real email, and only then turn test mode off. Live, at most 200 reminders go out a day (`REMINDER_DAILY_CAP` in `functions/.env`, never above 300), nobody gets the same reminder twice, and every email has a working unsubscribe link.

## 6. Check it is working

- Logs for everything: `firebase functions:log --project aisafetyindia-nov2026`
- One function: `firebase functions:log --only reminders --project aisafetyindia-nov2026` (or `firestoreBackup`, `unsubscribe`, `uptimeCheck`, `ingestHits`, `applicationEmails`, `onSubmissionCreated`, `sendMail`, `saveMailSettings`, `sendTestMail`)
- Email: Admin > Settings > Email shows Connected, the last test and the last error. Each `mail/{id}` has `delivery.state` (`SUCCESS`, `ERROR` with the reason, `RETRY`, `SKIPPED`).
- Uptime and analytics: admin.html, Site > Status and Insights > Analytics.
- In the browser: console.cloud.google.com > **Cloud Run** > click the function > **Logs**. Errors also show under **Error Reporting**.
- Reminders: the admin page shows `reminderRuns` (counts and skip reasons per day) and `reminderLog` (each email).
- Backups: the morning after deploy, `gcloud storage ls gs://aisafetyindia-nov2026-backups/firestore/` should list a folder per night. `gcloud firestore operations list --project=aisafetyindia-nov2026` shows each export and whether it finished.
- To restore a backup (this overwrites documents with the same ids, so ask first): `gcloud firestore import gs://aisafetyindia-nov2026-backups/firestore/FOLDER --project=aisafetyindia-nov2026`

## 7. Turn reminders off

From gentlest to strongest:

1. **Admin page**: switch both reminders off (or switch test mode back on). The hourly job then reads one document and stops. Takes effect at the next hour.
2. **Pause the schedule**: console.cloud.google.com > **Cloud Scheduler** > `firebase-schedule-reminders-asia-south1` > **Pause**. Or:
   `gcloud scheduler jobs pause firebase-schedule-reminders-asia-south1 --location=asia-south1 --project=aisafetyindia-nov2026`
   (**Resume** undoes it. A later deploy may resume it, so prefer option 1 for a long stop.)
3. **Remove the functions**: `firebase functions:delete reminders runRemindersNow --region asia-south1 --project aisafetyindia-nov2026`. Deploying again brings them back.

To stop every email at once, including decisions: `firebase functions:delete sendMail --region asia-south1 --project aisafetyindia-nov2026`. Mail queued meanwhile stays in `mail` with no `delivery` and is not sent (deploying again does not send it either; re-create those documents if they must go). Or, gentler, change the mailbox password in hPanel: every send then fails as ERROR and Settings > Email shows the error until the new password is saved there. The backups are paused the same way as step 2, with the job `firebase-schedule-firestoreBackup-asia-south1`, and the uptime check with `firebase-schedule-uptimeCheck-asia-south1`. Instant emails can be switched off in admin Settings > Email (`settings/notifications`).
