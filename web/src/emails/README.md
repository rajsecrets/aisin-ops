# Transactional emails

Sixteen emails in one structure: logo, one serif headline, a few short lines, one crimson button, a two-line footer. Open `index.html` on the local server to see every template in a desktop and a phone frame, light or dark, with sample data.

## Files

| Template | Subject | Sent when | Fields |
|---|---|---|---|
| `received` | We have your application | An application is created (status `received`) | first_name, track, cohort, decision_date, action_url |
| `interview-invite` | Pick a time to talk | A reviewer asks for a call (status `under review`) | first_name, track, cohort, action_url (booking page) |
| `accepted` | You’re in: {{track}}, {{cohort}} | Status moves to `accepted` | first_name, track, cohort, start_date, confirm_by, action_url |
| `waitlist` | You’re on the waitlist for {{track}} | Status moves to `waitlisted` | first_name, track, cohort, start_date, action_url |
| `rejected` | Your application for {{track}} | Status moves to `declined` | first_name, track, cohort, action_url (career advising) |
| `reminder` | {{subject}}, else {{title}} | Scheduled: an event tomorrow or a deadline; the application reminders (`functions/src/plan.js` reminderData, which sets subject for every kind) | subject, title, when, where (optional), note, action_label, action_url, unsubscribe_url |
| `verify-email` | Verify your email | Sign up with email and password | first_name, action_url |
| `reset-password` | Reset your password | Forgot password | action_url |
| `form-received-advising` | Your advising request. Book a time. | A career advising form is sent (`submissions`, #16). v2: a letter from Aditya with the booking link (aditya-raj.com/meet) | first_name, ref, track (fixed list), any_sent (v2.10: nothing typed is echoed) |
| `form-received-volunteer` | We have your application to volunteer | A volunteer form is sent | first_name (safe first name only), type_label, ref (v2.10: no summary echo) |
| `form-received-project` | We have your project proposal | A project proposal is sent | as above |
| `form-received-org` | We have your organisation | An organisation is added | as above |
| `form-received-contact` | We have your message | The contact form is sent (/contact) | as above |
| `form-received-hub-join` | You are on the list | A hub join form is sent (NITA, Delhi) | as above, plus hub_name |
| `form-received-group-docs` | Your session docs request | The run-a-group session docs form is sent | as above |
| `form-received-uni-group` | We have your university group application | The university groups 2026 form is sent | as above |
| `form-new` | New {{type_label}} (v2.10: never the typed name) | Any new submission or application, to the team (OWNER_EMAIL) | type_label, headline, name, first_name, received_at, facts, excerpt_label, excerpt, action_label, action_url, full_in, preview |
| `uptime-site-down` | Site down: {{site}} | Two failed uptime checks in a row; a reminder every 6 hours (#11) | site, since, lead, facts, status_url, preview |
| `uptime-luma-stale` | Events feed stale: Luma | healthz reports a Luma refresh older than 2 hours | site, lead, facts, status_url, preview |
| `uptime-back-up` | Back up: {{subject_what}} | The first good check after an incident | site, subject_what, title, lead, facts, status_url, preview |

The last eight are written by `make-instant.mjs` from one set of parts (run `node src/emails/make-instant.mjs` after changing their copy) and filled by `firebase/functions/src/instant.js` and `uptime.js`. `facts` is a list of `{label, value, first}` shown as the grey box (`{{#each facts}}`). The Cloud Functions write their own mail documents (fixed ids, so never twice, and `expireAt` 30 days out for a TTL policy); the browser never does.

Each template has a `.html` and a `.txt`. Also here:

- `index.html`: the preview gallery.
- `templates.mjs`: the list of template names, and the reader both scripts below use.
- `bundle-templates.mjs`: copies every template and its subject into `firebase/functions/templates/`, which is deployed with the functions. Run it after any change and commit the result (`--check` says whether the bundle is up to date; a functions test fails when it is not).
- `upload-templates.mjs`: optional. Writes them to Firestore (`emailTemplates`), where a document overrides the bundled copy of the same name.
- `firebase-auth/*.console.html`: short versions to paste into the Firebase Auth console.
- `img/horizontal-on-dark.png`: the logo in on-dark #F8EFEC, for mail apps in dark mode.

### Before the first send

1. Host the two logo images at the URLs the templates use:
   - `https://aisafetyindia.org/logo/horizontal.png` (the kit file `logo/horizontal.png`)
   - `https://aisafetyindia.org/emails/img/horizontal-on-dark.png`
2. The rejected email links to `https://aisafetyindia.org/events`. Change it if the events page lives elsewhere.
3. Pass dates as finished strings in Indian English order: `Monday 12 January 2027`, `Thursday 23 October, 6:30 pm`.

## Design notes

- 600px wide, tables and inline styles, so Gmail, Outlook (Windows and web) and Apple Mail all lay it out the same.
- Headings: `'Libre Baskerville', Georgia, 'Times New Roman', serif`, weight 400. Apple Mail and iOS Mail load Libre Baskerville from Google Fonts; Gmail and Outlook show Georgia. Both were checked in the gallery ("Headline font" switch).
- Body: `-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif`, 17/26.
- Crimson #9B1C2E is used for the one button and nothing else (the logo is the logo).
- Dark mode (Apple Mail, iOS Mail, Outlook for Mac, Outlook.com): background ink, text paper, and the button turns into a paper pill with ink text. Crimson is not a button colour on dark (RULES R30). The logo swaps to the on-dark version.
- Gmail apps in dark mode ignore these rules and invert colours on their own. The layout holds; the logo stays crimson there.
- Outlook for Windows draws the button with VML (rounded, full size clickable) and shows the card with square corners. That is expected.
- Every email has hidden preview text (the line under the subject in the inbox).
- The CSS is in two style blocks on purpose: Gmail keeps the first (mobile rules) even if it rejects anything in the second (dark mode).

## 1. Sending: our own sender and the owner's Hostinger mailbox

The `sendMail` Cloud Function (`firebase/functions/src/mailer.js`) sends every new document in `mail` through the owner's Hostinger business mailbox (SMTP, `smtp.hostinger.com`, port 465 SSL) with nodemailer. It replaces the Trigger Email extension and reads the same document shape. Set it up in **Admin > Settings > Email**: the sending address and its password, Save (the login is checked first), then **Send a test to me**. The password is stored encrypted (`MAIL_KEY` in Secret Manager) in `private/mail`, which no browser can read. Deploy steps: `firebase/functions/BLAZE.md`, section 4.2.

The templates are bundled with the functions code, so nothing has to be uploaded. After changing a template, rebuild the bundle and commit it (the functions predeploy runs the same script):

```bash
node src/emails/bundle-templates.mjs
```

`sendMail` looks for `emailTemplates/{name}` in Firestore first and uses the bundled copy when there is none. So uploading is optional: do it only to change a template live without a functions deploy (it needs gcloud application-default credentials):

```bash
npm i firebase-admin
FIREBASE_PROJECT=your-project-id node src/emails/upload-templates.mjs
```

This writes `emailTemplates/{name}` with `{ subject, html, text }`, which then wins over the bundle until the document is deleted. The sender renders all three with Handlebars, as the extension did: `html` escapes `{{field}}`; `subject` and `text` are plain text, so they are filled in as written.

### The mail document

To send, write one document to `mail`. Name the template and pass the data:

```js
{
  to: ['asha@example.com'],
  template: {
    name: 'accepted',
    data: {
      first_name: 'Asha',
      track: 'Technical AI Safety',
      cohort: 'Cohort 2',
      start_date: 'Monday 12 January 2027',
      confirm_by: 'Friday 5 December',
      action_url: 'https://aisafetyindia.org/applications'
    }
  }
}
```

A reminder for an event, and one for a deadline (leave `where` out and its row disappears):

```js
{ to: ['asha@example.com'], template: { name: 'reminder', data: {
    title: 'Reading group tomorrow.', when: 'Thursday 23 October, 6:30 pm', where: 'Delhi',
    note: 'This week: cameras, consent and AI.', action_label: 'View event',
    action_url: 'https://aisafetyindia.org/events', unsubscribe_url: 'https://aisafetyindia.org/unsubscribe?u=...' } } }

{ to: ['asha@example.com'], template: { name: 'reminder', data: {
    title: 'Applications close on Friday.', when: 'Friday 31 October, 11:59 pm IST',
    note: 'Finish your application for Technical AI Safety, Cohort 2 before then.',
    action_label: 'Finish your application', action_url: 'https://aisafetyindia.org/applications',
    unsubscribe_url: 'https://aisafetyindia.org/unsubscribe?u=...' } } }
```

The sender adds a `delivery` field to each `mail` document: `state` (`PROCESSING`, then `SUCCESS` or `ERROR`; `RETRY` while it waits for the daily limit of 900 or for email to be set up; `SKIPPED` when a switch in Settings is off or reminders are in test mode), `attempts`, `endTime` and `error` in plain words. Check it there when a mail does not arrive. `to` may be one address or a list of up to ten; `from` is always the saved mailbox, and `replyTo` on the document wins over the saved reply-to.

### Sending on status change

Write `mail` documents from a Cloud Function, never from the browser. The site’s `firestore.rules` already denies all client access to `mail` and `emailTemplates` through the final catch-all rule; keep it that way, or anyone signed in could send mail as you.

```js
// functions/index.js
import { onDocumentCreated, onDocumentUpdated } from 'firebase-functions/v2/firestore';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
initializeApp();
const db = getFirestore();

const TEMPLATE = { accepted: 'accepted', waitlisted: 'waitlist', declined: 'rejected' };

async function send(app, name, extra = {}) {
  const cohort = (await db.doc(`cohorts/${app.cohortId}`).get()).data() || {};
  await db.collection('mail').add({
    to: [app.email],
    template: { name, data: {
      first_name: app.firstName, track: cohort.trackName, cohort: cohort.name,
      start_date: cohort.startDateText, action_url: 'https://aisafetyindia.org/applications', ...extra } }
  });
}

export const applicationReceived = onDocumentCreated('applications/{id}', e =>
  send(e.data.data(), 'received', { decision_date: '...' }));

export const applicationStatus = onDocumentUpdated('applications/{id}', e => {
  const before = e.data.before.data(), after = e.data.after.data();
  if (before.status === after.status || !TEMPLATE[after.status]) return;
  return send(after, TEMPLATE[after.status],
    after.status === 'declined' ? { action_url: 'https://aisafetyindia.org/career-advising' } : {});
});
```

Field names on the application and cohort documents above (`email`, `firstName`, `trackName`, `startDateText`) are placeholders: match them to the real schema. The interview invite has no status of its own, so send it from the admin view with `template.name: 'interview-invite'` and the booking link as `action_url`.

### Handlebars notes

- `{{field}}` escapes HTML. That is right for the `.html` files.
- The `.txt` files use `{{{field}}}` (three braces) so a name like O’Brien or a link with `&` comes through as written, not as `&#x27;` or `&amp;`.
- `{{#if where}} ... {{/if}}` hides the Where row in the reminder.
- Keep the field names in `snake_case`, as the templates use them.

## 2. Firebase Auth emails (verify email, reset password)

The site calls `sendEmailVerification` and `sendPasswordResetEmail` (`firebase/firebase-auth.js`, lines 120 and 128). Those mails come from Firebase Auth itself, not our sender, so `verify-email.html` and `reset-password.html` do not reach them on their own. Two ways to brand them:

### Route A: paste into the console (quick, limited)

Firebase console > Authentication > Templates.

| Template | Sender name | Subject | Message |
|---|---|---|---|
| Email address verification | AI Safety India | Verify your email | paste `firebase-auth/verify-email.console.html` |
| Password reset | AI Safety India | Reset your password | paste `firebase-auth/reset-password.console.html` |

Limits of the console editor:

- The message is a fragment, not a page: no `<html>`, `<head>` or `<style>`, so no dark mode, no mobile rules, no web font. The pasted files use only `<p>` and `<a>` with inline styles, and read fine if a style is dropped.
- No logo. Images are not reliable there; the sender name carries the brand.
- Placeholders are `%LINK%`, `%EMAIL%`, `%DISPLAY_NAME%`, `%APP_NAME%`. Do not use `{{double_braces}}` here.
- If the console shows a message body as not editable (Firebase locks some templates against spam), only the sender name, subject and reply-to can change. Use Route B for that email.
- Set **Reply-to** to `contact@aisafetyindia.org`. To send from `@aisafetyindia.org` instead of `@<project>.firebaseapp.com`, use **Customise domain** and add the DNS records it asks for.
- Optional: **Customise action URL** to a page on aisafetyindia.org so the link does not open a firebaseapp.com page.

### Route B: send the full templates (recommended)

Generate the link with the Admin SDK and queue it in `mail` for our sender, so these two match the other six exactly:

```js
// functions/index.js
import { onCall } from 'firebase-functions/v2/https';
import { getAuth } from 'firebase-admin/auth';

const settings = { url: 'https://aisafetyindia.org/signin.html' };

export const sendVerifyEmail = onCall(async req => {
  const user = await getAuth().getUser(req.auth.uid);
  const link = await getAuth().generateEmailVerificationLink(user.email, settings);
  await db.collection('mail').add({ to: [user.email], template: { name: 'verify-email',
    data: { first_name: (user.displayName || '').split(' ')[0] || 'Hello', action_url: link } } });
});

export const sendResetEmail = onCall(async req => {
  const email = String(req.data?.email || '').trim();
  try {
    const link = await getAuth().generatePasswordResetLink(email, settings);
    await db.collection('mail').add({ to: [email], template: { name: 'reset-password', data: { action_url: link } } });
  } catch (e) { /* unknown address: say nothing, so the page cannot be used to test which emails have accounts */ }
  return { ok: true };
});
```

Then in `firebase/firebase-auth.js` call these two functions instead of `sendEmailVerification` and `sendPasswordResetEmail`. Add App Check or a rate limit to `sendResetEmail`, since anyone can call it.

## Testing before launch

Send each template to real inboxes and check light and dark:

- Gmail on the web, Gmail on iOS and Android
- Outlook for Windows, Outlook on the web
- Apple Mail on Mac and iPhone

Check that the button opens the right page, the preview text reads well, the plain text version (View source or a text-only client) has the full link, and the footer email address opens a new mail.
