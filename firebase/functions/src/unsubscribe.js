// The unsubscribe page behind every reminder's unsubscribe_url.
//
//   GET  ?u=<uid>&d=<day>&t=<token>  a calm page with one button: "Stop reminder emails"
//   POST u, d, t (form or query)     writes optouts/{uid} { optOut: true, at, via: 'link' } and, only if the profile exists,
//                                    users/{uid}.emailOptOut = true; says so, with the way back
//   POST u, d, t, action=resume      [v2.10 Y9, red team B8] only with a FRESH link (src/token.js: a v2 link issued at most
//                                    180 days ago): writes optouts/{uid} { optOut: false, via: 'link-resume' } and, if the
//                                    profile exists, emailOptOut = false. An older link, or a v1 link (no d), writes nothing
//                                    and says to sign in and turn reminders back on in Account, Settings.
//
// Why (v2.10, red team B8): anyone who sees an old reminder (a forwarded mail, a shared inbox, a mail archive) holds its link.
// Stopping is always safe, so every valid link can stop reminders forever. Starting them again needs either the person signed
// in (the account page's switch, users/{uid}.emailOptOut) or a link from the last 180 days. The link never creates a profile
// (B8): a uid with no users/{uid} only gets optouts/{uid}, which the reminder run reads and the rules let no browser write (B6).
//
// The GET only asks. Mail scanners (Outlook Safe Links, company filters) open every link in an email,
// so a GET that unsubscribed would quietly unsubscribe people who never clicked. A mail app's one-click
// unsubscribe (RFC 8058) sends a POST, which works here directly.

import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import { verifyLink } from './token.js';
import { APP, SITE } from './config.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function page({ title, body, form, status = 200 }) {
  return {
    status,
    html: `<!doctype html>
<html lang="en-IN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)} | AI Safety India</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Libre+Baskerville&display=swap">
<style>
  :root { --paper:#F5F3EE; --card:#FFFFFF; --line:#E3DED5; --ink:#1C1A17; --ink-2:#5E5850; --red:#9B1C2E; --red-hover:#7E1725; }
  @media (prefers-color-scheme: dark) { :root { --paper:#121110; --card:#1C1A17; --line:#2E2A25; --ink:#F5F3EE; --ink-2:#B4AEA5; } }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--paper); color:var(--ink);
         font:17px/26px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
  main { max-width:520px; margin:12vh auto 48px; padding:0 16px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:16px; padding:40px 32px; }
  .logo { display:block; height:28px; width:auto; margin-bottom:32px; }
  @media (prefers-color-scheme: dark) { .logo { content:url("${SITE}/emails/img/horizontal-on-dark.png"); } }
  h1 { font-family:"Libre Baskerville", Georgia, "Times New Roman", serif; font-weight:400; font-size:26px; line-height:34px; margin:0 0 16px; }
  p { margin:0 0 16px; color:var(--ink-2); }
  form { margin:24px 0 0; }
  button { font:inherit; font-weight:600; border:0; border-radius:999px; padding:12px 24px; cursor:pointer;
           background:var(--red); color:#fff; min-height:44px; }
  button:hover { background:var(--red-hover); }
  button:focus-visible { outline:3px solid var(--red); outline-offset:3px; }
  @media (prefers-color-scheme: dark) { button, button:hover { background:var(--ink); color:var(--paper); } }
  .quiet { background:none; color:var(--ink); text-decoration:underline; padding:12px 0; }
  .quiet:hover { background:none; }
  a { color:var(--ink); }
</style>
</head>
<body>
<main>
  <div class="card">
    <img class="logo" src="${SITE}/logo/horizontal.png" alt="AI Safety India">
    <h1>${esc(title)}</h1>
    ${body}
    ${form || ''}
  </div>
</main>
</body>
</html>`,
  };
}

const hidden = (u, t, d) => `<input type="hidden" name="u" value="${esc(u)}">`
  + (d ? `<input type="hidden" name="d" value="${esc(d)}">` : '') + `<input type="hidden" name="t" value="${esc(t)}">`;
const SETTINGS_URL = `${APP}/account/settings`;   // this project's team app (shared/sites.js appOrigin)
const help = '<p>Questions? Write to <a href="mailto:contact@aisafetyindia.org">contact@aisafetyindia.org</a>.</p>';

export async function handleUnsubscribe(req, res, secret, { db = null, now = new Date() } = {}) {
  res.set({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'X-Robots-Tag': 'noindex',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; "
      + `font-src https://fonts.gstatic.com; img-src ${SITE}; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
  });

  if (!['GET', 'POST', 'HEAD'].includes(req.method)) {
    res.set('Allow', 'GET, POST').status(405).send('');
    return;
  }

  const body = (req.body && typeof req.body === 'object') ? req.body : {};
  // strings only: a repeated parameter (?t=a&t=b) arrives as a list and is refused, never joined or guessed at
  const str = (v) => (typeof v === 'string' ? v : '');
  const u = str(body.u) || str(req.query?.u);
  const t = str(body.t) || str(req.query?.t);
  const d = str(body.d) || str(req.query?.d);
  // a d that is there but is not one plain string (a list) is refused, never treated as a v1 link
  const dBad = (body.d !== undefined && typeof body.d !== 'string') || (req.query?.d !== undefined && typeof req.query.d !== 'string');

  let ok = false, fresh = false;
  try { if (!dBad) ({ ok, fresh } = verifyLink(u, t, d, secret, now)); } catch (e) { logger.error('unsubscribe secret problem', e.message); }
  if (!ok) {
    const p = page({
      status: 400,
      title: 'This link did not work',
      body: '<p>It may have been copied only in part. Open the link from the email again, or write to us and we will stop the reminders for you.</p>' + help,
    });
    res.status(p.status).send(p.html);
    return;
  }

  if (req.method !== 'POST') {
    const p = page({
      title: 'Stop reminder emails?',
      body: '<p>We send a few reminders while applications are open. You will still get emails about an application you have sent, such as a decision.</p>',
      form: `<form method="post">${hidden(u, t, d)}<button type="submit">Stop reminder emails</button></form>`,
    });
    res.status(p.status).send(p.html);
    return;
  }

  const store = db || getFirestore();
  const resume = (str(body.action) || str(req.query?.action)) === 'resume';
  if (resume && !fresh) {
    const p = page({
      status: 403,
      title: 'Turn reminders back on',
      body: `<p>This link is too old to turn reminders back on. Sign in and open <a href="${SETTINGS_URL}">Account, Settings</a>, then switch reminder emails back on.</p>` + help,
    });
    res.status(p.status).send(p.html);
    return;
  }
  await store.doc(`optouts/${u}`).set({ optOut: !resume, at: FieldValue.serverTimestamp(), via: resume ? 'link-resume' : 'link' });
  // the profile too, so the account page shows it; never created (a missing profile gets no reminders anyway)
  try { await store.doc(`users/${u}`).update({ emailOptOut: !resume, emailOptOutAt: FieldValue.serverTimestamp() }); }
  catch (e) { if (e.code !== 5 /* NOT_FOUND */) throw e; }

  const back = fresh
    ? `<form method="post">${hidden(u, t, d)}<input type="hidden" name="action" value="resume">`
      + '<button class="quiet" type="submit">Changed your mind? Turn reminders back on</button></form>'
    : '';
  const p = resume
    ? page({
      title: 'Reminders are back on',
      body: '<p>We will send the occasional reminder again while applications are open.</p>' + help,
    })
    : page({
      title: 'You will not get reminders from us',
      body: '<p>That is done. You will still get emails about an application you have sent, such as a decision.</p>'
        + (fresh ? '' : `<p>Changed your mind? Sign in and turn reminders back on in <a href="${SETTINGS_URL}">Account, Settings</a>.</p>`) + help,
      form: back,
    });
  res.status(p.status).send(p.html);
}
