// Writes the instant email and uptime alert templates (HTML and text) from one set of parts, so the eight stay
// identical in structure to each other and to the approved mockups (mockups/v2-features/11-uptime-alerts and
// 16-instant-emails). Run after changing the copy below, then upload: node src/emails/upload-templates.mjs
//
//   node src/emails/make-instant.mjs
//
// Writes: form-received-advising, form-received-volunteer, form-received-project, form-received-org, form-received-contact,
// form-received-hub-join, form-received-group-docs, form-received-uni-group, form-new,
// uptime-site-down, uptime-luma-stale, uptime-back-up (.html and .txt each). The fields each one needs are listed in
// README.md; firebase/functions/src/instant.js and uptime.js fill them.

import { writeFileSync } from 'node:fs';

const SANS = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const SERIF = "'Libre Baskerville',Georgia,'Times New Roman',serif";
const PAD = '&#8199;&#847;'.repeat(60);

const head = (subject, v2 = false) => `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no, url=no">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${subject}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<!--[if !mso]><!--><link href="https://fonts.googleapis.com/css2?family=Libre+Baskerville&amp;display=swap" rel="stylesheet">${v2 ? '<link href="https://api.fontshare.com/v2/css?f[]=satoshi@400,500,700&amp;display=swap" rel="stylesheet">' : ''}<!--<![endif]-->
<style>
body { margin: 0; padding: 0; width: 100% !important; -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
table { border-collapse: collapse; mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
img { border: 0; outline: none; text-decoration: none; -ms-interpolation-mode: bicubic; }
@media screen and (max-width: 600px) {
  .outer-pad { padding: 12px 8px 24px !important; }
  .card-pad { padding: 36px 24px 36px !important; }
  .foot-pad { padding: 20px 24px 8px !important; }
${v2 ? '  .panel-pad { padding: 20px 20px !important; }\n' : ''}  .h1 { font-size: 26px !important; line-height: 34px !important; margin-top: 32px !important; }
  .btn-table { width: 100% !important; }
  .btn-a { display: block !important;${v2 ? ' padding: 16px 20px !important;' : ''} }
}
</style>
<style>
:root { color-scheme: light dark; supported-color-schemes: light dark; }
a[x-apple-data-detectors] { color: inherit !important; text-decoration: none !important; }
@media (prefers-color-scheme: dark) {
  .bg-outer { background: #121110 !important; }
  .bg-card { background: #1C1A17 !important; }
  .bg-box { background: #26231F !important; }
${v2 ? '  .rule { border-color: #3A3631 !important; }\n' : ''}  .t-ink { color: #F5F3EE !important; }
  .t-2 { color: #B4AEA5 !important; }
  .link { color: #F5F3EE !important; }
  .btn-td { background: ${v2 ? '#9B1C2E' : '#F5F3EE'} !important; }
  .btn-a { color: ${v2 ? '#FFFFFF' : '#1C1A17'} !important; }
  .logo-light { display: none !important; }
  .logo-dark { display: block !important; max-height: none !important; overflow: visible !important; }
}
[data-ogsb] .bg-outer { background: #121110 !important; }
[data-ogsb] .bg-card { background: #1C1A17 !important; }
[data-ogsb] .bg-box { background: #26231F !important; }
[data-ogsc] .t-ink { color: #F5F3EE !important; }
[data-ogsc] .t-2 { color: #B4AEA5 !important; }
[data-ogsc] .link { color: #F5F3EE !important; }
[data-ogsb] .btn-td { background: ${v2 ? '#9B1C2E' : '#F5F3EE'} !important; }
[data-ogsc] .btn-a { color: ${v2 ? '#FFFFFF' : '#1C1A17'} !important; }
</style>
</head>`;

const open = (preview) => `<body class="bg-outer" style="margin:0;padding:0;background:#F5F3EE;">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;opacity:0;color:#F5F3EE;">${preview}${PAD}</div>
<table role="presentation" class="bg-outer" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F5F3EE" style="background:#F5F3EE;">
<tr><td class="outer-pad" align="center" style="padding:40px 16px 40px;">
<!--[if mso]><table role="presentation" width="600" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;margin:0 auto;">
<tr><td class="bg-card card-pad" bgcolor="#FFFFFF" style="background:#FFFFFF;border-radius:20px;padding:48px 56px 52px;">
<a href="https://aisafetyindia.org" style="display:block;text-decoration:none;">
<img class="logo-light" src="https://aisafetyindia.org/logo/horizontal.png" width="161" height="32" alt="AI Safety India" style="display:block;width:161px;height:32px;border:0;">
<!--[if !mso]><!--><div class="logo-dark" style="display:none;max-height:0;overflow:hidden;mso-hide:all;"><img src="https://aisafetyindia.org/emails/img/horizontal-on-dark.png" width="161" height="32" alt="AI Safety India" style="display:block;width:161px;height:32px;border:0;"></div><!--<![endif]-->
</a>
`;

const h1 = (t) => `<h1 class="h1 t-ink" style="margin:40px 0 0;font-family:${SERIF};font-weight:400;font-size:30px;line-height:38px;letter-spacing:-0.01em;color:#1C1A17;">${t}</h1>`;
const p = (t, top = 16) => `<p class="t-ink" style="margin:${top}px 0 0;font-family:${SANS};font-size:17px;line-height:26px;color:#1C1A17;">${t}</p>`;
const small = (t, top = 16) => `<p class="t-2" style="margin:${top}px 0 0;font-family:${SANS};font-size:13px;line-height:20px;color:#6B665E;">${t}</p>`;
const h2 = (t) => `<h2 class="t-ink" style="margin:36px 0 0;font-family:${SERIF};font-weight:400;font-size:20px;line-height:28px;color:#1C1A17;">${t}</h2>`;
const steps = (list) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${list.map(([a, b], i) => {
  const pad = i ? 14 : 16;
  return `<tr><td class="t-ink" valign="top" width="36" style="padding:${pad}px 0 0;font-family:${SERIF};font-size:20px;line-height:26px;color:#1C1A17;">${i + 1}</td><td valign="top" style="padding:${pad}px 0 0;"><p class="t-ink" style="margin:0px 0 0;font-family:${SANS};font-size:17px;line-height:26px;font-weight:600;color:#1C1A17;">${a}</p><p class="t-2" style="margin:2px 0 0;font-family:${SANS};font-size:15px;line-height:22px;color:#6B665E;">${b}</p></td></tr>`;
}).join('')}</table>`;
const boxOpen = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 0;"><tr><td class="bg-box" bgcolor="#F5F3EE" style="background:#F5F3EE;border-radius:14px;padding:20px 24px;">`;
const boxClose = '</td></tr></table>';
const quote = (label, value) => `${boxOpen}<p class="t-2" style="margin:0px 0 0;font-family:${SANS};font-size:15px;line-height:22px;color:#6B665E;">${label}</p><p class="t-ink" style="margin:6px 0 0;font-family:${SANS};font-size:17px;line-height:26px;color:#1C1A17;">${value}</p>${boxClose}`;
// The grey facts box: one row per item of data.facts ({label, value, first}).
const facts = `${boxOpen}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">{{#each facts}}<tr><td class="t-2" valign="top" width="112" style="padding:{{#if first}}0px{{else}}10px{{/if}} 12px 0 0;font-family:${SANS};font-size:15px;line-height:24px;color:#6B665E;">{{label}}</td><td class="t-ink" valign="top" style="padding:{{#if first}}0px{{else}}10px{{/if}} 0 0;font-family:${SANS};font-size:17px;line-height:24px;color:#1C1A17;">{{value}}</td></tr>{{/each}}</table>${boxClose}`;
const button = (label, url, w) => `<table role="presentation" class="btn-table" cellpadding="0" cellspacing="0" border="0" style="margin:32px 0 0;">
<tr><td class="btn-td" align="center" bgcolor="#9B1C2E" style="background:#9B1C2E;border-radius:999px;">
<!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${url}" style="height:48px;v-text-anchor:middle;width:${w}px;" arcsize="50%" stroke="f" fillcolor="#9B1C2E"><w:anchorlock/><center style="color:#FFFFFF;font-family:Arial,sans-serif;font-size:16px;font-weight:bold;">${label}</center></v:roundrect><![endif]-->
<!--[if !mso]><!--><a href="${url}" class="btn-a" style="display:inline-block;padding:14px 28px;font-family:${SANS};font-size:16px;line-height:20px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:999px;mso-hide:all;">${label}</a><!--<![endif]-->
</td></tr></table>`;
const close = (line1, line2) => `
</td></tr>
<tr><td class="foot-pad" style="padding:24px 56px 8px;"><p class="t-2" style="margin:0px 0 0;font-family:${SANS};font-size:13px;line-height:20px;color:#6B665E;">${line1}</p><p class="t-2" style="margin:6px 0 0;font-family:${SANS};font-size:13px;line-height:20px;color:#6B665E;">${line2}</p></td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>
`;
const CONTACT = `Questions? Write to <a href="mailto:contact@aisafetyindia.org" class="link t-2" style="color:#6B665E;text-decoration:underline;">contact@aisafetyindia.org</a>.`;
const textSteps = (list) => list.map(([a, b], i) => `${i + 1}. ${a} ${b}`).join('\n');
const txtFacts = '{{#each facts}}{{{label}}}: {{{value}}}\n{{/each}}';
const strip = (s) => s.replace(/<[^>]+>/g, '');

const out = {};

// ---------- confirmations: one per form type (16-instant-emails/confirmation-advising) ----------
// v2.10 (red team B2, A2): a confirmation can reach an address nobody verified, so it echoes nothing the person typed but
// a safe first name (instant.js firstName). The old "You wrote" quote ({{summary}}) is gone from the template as well.
const FORMS = {
  volunteer: { subject: 'We have your application to volunteer', head: 'Application received.', what: 'Your application to volunteer is with us.',
    steps: [['We read it.', 'Every application, in our weekly review.'], ['A short work test.', 'A small task like the work itself, if the role needs one.'], ['An interview.', 'A call to meet you and talk about the role.']],
    why: 'you applied to volunteer on aisafetyindia.org' },
  project: { subject: 'We have your project proposal', head: 'Proposal received.', what: 'Your project proposal is with us.',
    steps: [['We read it.', 'Every proposal, in our weekly review.'], ['We have a call.', 'To talk through the question and the help you need.'], ['It goes on the page.', 'If it fits, others can find it and join.']],
    why: 'you proposed a project on aisafetyindia.org' },
  org: { subject: 'We have your organisation', head: 'Organisation received.', what: 'Your organisation is with us.',
    steps: [['We check it.', 'That the details are right, within 7 days.'], ['It goes into the directory.', 'With the kind, city and one line you gave.'], ['We email you when it is live.', 'So you can check how it looks.']],
    why: 'you added an organisation on aisafetyindia.org' },
  contact: { subject: 'We have your message', head: 'Message received.', what: 'Your message is with us.',
    steps: [['We read it.', 'Every message, by a person.'], ['We reply.', 'By email, within 12 hours.'], ['We point you on.', 'To the right event, programme or person.']],
    why: 'you wrote to us on aisafetyindia.org' },
  'hub-join': { subject: 'You are on the list', head: 'Request received.', what: 'Your request to join {{hub_name}} is with us.',
    steps: [['We read it.', 'A hub organiser reads every request.'], ['You get the next invite.', 'For the next session, by email.'], ['You join the reading.', 'Online or in person.']],
    why: 'you asked to join a hub on aisafetyindia.org' },
  'group-docs': { subject: 'Your session docs request', head: 'Request received.', what: 'Your request for the session docs is with us.',
    steps: [['We send the docs.', 'By email, to this address.'], ['You run the sessions.', 'At your pace, with your group.'], ['We are here.', 'Reply to this email with any question.']],
    why: 'you asked for the session docs on aisafetyindia.org' },
  'uni-group': { subject: 'We have your university group application', head: 'Application received.', what: 'Your application to start a university AI safety group is with us.',
    steps: [['We read it.', 'Every application, by a person.'], ['A short call.', 'To talk through your plan.'], ['We start together.', 'Curriculum, mentors and support.']],
    why: 'you applied to start a university group on aisafetyindia.org' },
};
for (const [type, f] of Object.entries(FORMS)) {
  out[`form-received-${type}`] = {
    html: head(f.subject) + '\n' + open('Request {{ref}}. Here is what happens next.')
      + h1(f.head) + p(`Thank you{{name_comma}}. ${f.what}`) + h2('What happens next') + steps(f.steps)
      + p('Want to add something? Reply to this email.', 28) + small('Reference {{ref}}')
      + close(`You’re getting this because ${f.why}.`, CONTACT),
    text: `${f.head}\n\nThank you{{{name_comma}}}. ${f.what}\n\nWhat happens next\n${textSteps(f.steps)}\n\nWant to add something? Reply to this email.\n\nReference {{{ref}}}\n\nYou’re getting this because ${f.why}.\nQuestions? Write to contact@aisafetyindia.org.\n`,
  };
}

// ---------- career advising, v2: a short letter from Aditya with the booking link (16-instant-emails/confirmation-advising-v2) ----------
// Fields: first_name, track (only from the form's fixed list, instant.js), any_sent, ref. v2.10 (red team B2, A2): the
// address is not verified, so background and help are no longer echoed; the template has no place for them any more.
// The booking link is fixed. No link to a full request: the answers are not shown in an account page.
const BOOK = 'https://aditya-raj.com/meet';
const SANS2 = `'Satoshi',${SANS}`;
const p2 = (t, top) => `<p class="t-ink" style="margin:${top}px 0 0;font-family:${SANS2};font-size:17px;line-height:26px;color:#1C1A17;">${t}</p>`;
const sentLabel = (t, top) => `<p class="t-2" style="margin:${top}px 0 0;font-family:${SANS2};font-size:13px;line-height:18px;font-weight:600;letter-spacing:0.02em;color:#6B665E;">${t}</p>`;
const sentValue = (t) => `<p class="t-ink" style="margin:4px 0 0;font-family:${SANS2};font-size:16px;line-height:24px;color:#1C1A17;word-break:break-word;">${t}</p>`;
const SENT = [['Track', 'track']];
const foot2 = (t, top) => `<p class="t-2" style="margin:${top}px 0 0;font-family:${SANS2};font-size:13px;line-height:20px;color:#6B665E;">${t}</p>`;
out['form-received-advising'] = {
  html: head('Your advising request. Book a time.', true) + '\n' + open('Thanks{{name_comma}}. Here is the link to book your 30-minute call.')
    + h1('Hi {{first_name}}, let&#8217;s find a time.')
    + p2('I got your advising request. Thanks for the detail: it helps me prep before we talk. The next step is yours. Pick a slot that suits you.', 16)
    + `
<table role="presentation" class="btn-table" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 0;">
<tr><td class="btn-td" align="center" bgcolor="#9B1C2E" style="background:#9B1C2E;border-radius:999px;">
<!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${BOOK}" style="height:52px;v-text-anchor:middle;width:288px;" arcsize="50%" stroke="f" fillcolor="#9B1C2E"><w:anchorlock/><center style="color:#FFFFFF;font-family:Arial,sans-serif;font-size:16px;font-weight:bold;">Book your 30-minute call</center></v:roundrect><![endif]-->
<!--[if !mso]><!--><a class="btn-a" href="${BOOK}" target="_blank" style="display:inline-block;padding:15px 32px;font-family:${SANS2};font-size:16px;line-height:22px;font-weight:700;color:#FFFFFF;text-decoration:none;border-radius:999px;text-align:center;">Book your 30-minute call</a><!--<![endif]-->
</td></tr>
</table>
<p class="t-2" style="margin:14px 0 0;font-family:${SANS2};font-size:13px;line-height:20px;color:#6B665E;word-break:break-word;">Button not working? Open <a href="${BOOK}" class="link t-2" style="color:#6B665E;text-decoration:underline;">aditya-raj.com/meet</a></p>
{{#if any_sent}}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:36px 0 0;">
<tr><td class="bg-box panel-pad" bgcolor="#F5F3EE" style="background:#F5F3EE;border-radius:14px;padding:24px 28px;">
<p class="t-ink" style="margin:0;font-family:${SERIF};font-size:18px;line-height:26px;color:#1C1A17;">Here is what you sent</p>
${SENT.map(([l, k], i) => `{{#if ${k}}}${sentLabel(l, i ? 16 : 18)}${sentValue(`{{${k}}}`)}{{/if}}`).join('\n')}
</td></tr>
</table>{{/if}}
<p class="t-ink" style="margin:36px 0 0;font-family:${SERIF};font-size:20px;line-height:28px;color:#1C1A17;">Before the call</p>
${p2('The call is 30 minutes. Bring the one decision you are most stuck on. I will have read your request before we meet, so we can start there.', 10)}
${p2('Want to add something first? Just reply to this email.', 14)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:32px 0 0;">
<tr><td class="rule" style="border-top:1px solid #E6E2DA;padding:24px 0 0;">
<p class="t-ink" style="margin:0;font-family:${SANS2};font-size:17px;line-height:26px;color:#1C1A17;">Talk soon,</p>
<p class="t-ink" style="margin:6px 0 0;font-family:${SERIF};font-size:18px;line-height:26px;color:#1C1A17;">Aditya Raj</p>
<p class="t-2" style="margin:2px 0 0;font-family:${SANS2};font-size:15px;line-height:22px;color:#6B665E;">Founder and Programme Director, AI Safety India &middot; <a href="https://aisafetyindia.org" class="link t-2" style="color:#6B665E;text-decoration:underline;">aisafetyindia.org</a></p>
</td></tr>
</table>
</td></tr>
<tr><td class="foot-pad" style="padding:24px 56px 8px;">
${foot2('You&#8217;re getting this because you asked for career advising on aisafetyindia.org.', 0)}
${foot2(CONTACT, 6)}
${foot2('Reference {{ref}}', 6)}
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>
`,
  text: `Hi {{{first_name}}}, let's find a time.\n\nI got your advising request. Thanks for the detail: it helps me prep before we talk. The next step is yours. Pick a slot that suits you.\n\nBook your 30-minute call:\n${BOOK}\n\n{{#if any_sent}}HERE IS WHAT YOU SENT\n\n${SENT.map(([l, k]) => `{{#if ${k}}}${l}\n{{{${k}}}}\n\n{{/if}}`).join('')}{{/if}}BEFORE THE CALL\n\nThe call is 30 minutes. Bring the one decision you are most stuck on. I will have read your request before we meet, so we can start there.\n\nWant to add something first? Just reply to this email.\n\nTalk soon,\nAditya Raj\nFounder, AI Safety India\nhttps://aisafetyindia.org\n\n--\nYou're getting this because you asked for career advising on aisafetyindia.org.\nQuestions? Write to contact@aisafetyindia.org.\nReference {{{ref}}}\n`,
};

// ---------- the team notice (16-instant-emails/team-notification) ----------
out['form-new'] = {
  html: head('New {{type_label}}') + '\n' + open('{{preview}} Reply to this email to answer {{first_name}}.')
    + h1('{{headline}}') + p('From {{name}}, received {{received_at}}.') + facts
    + `{{#if excerpt}}${quote('{{excerpt_label}}', '{{excerpt}}')}{{/if}}`
    + button('{{action_label}}', '{{action_url}}', 200)
    + close('Reply to this email to answer {{first_name}} directly. Full answers stay in {{full_in}}.', 'Sent to the team inbox because form notices are on in Admin, Settings.'),
  text: `{{{headline}}}\n\nFrom {{{name}}}, received {{{received_at}}}.\n\n${txtFacts}\n{{#if excerpt}}{{{excerpt_label}}}\n"{{{excerpt}}}"\n\n{{/if}}{{{action_label}}}: {{{action_url}}}\n\nReply to this email to answer {{{first_name}}} directly. Full answers stay in {{{full_in}}}.\nSent to the team inbox because form notices are on in Admin, Settings.\n`,
};

// ---------- uptime alerts (11-uptime-alerts) ----------
const ALERT_FOOT = ['One email per incident. A reminder comes every 6 hours while it lasts.', 'Sent to the site owner by the uptime check in Firebase.'];
const downSteps = [['Hostinger hPanel.', 'Is the Node.js app running? Restart it.'], ['The last deploy.', 'Did a release go out just before {{since}}?']];
out['uptime-site-down'] = {
  html: head('Site down: {{site}}') + '\n' + open('{{preview}}') + h1('The site is down.') + p('{{lead}}') + facts
    + h2('Where to look first') + steps(downSteps) + button('Open Status', '{{status_url}}', 180) + close(...ALERT_FOOT),
  text: `The site is down.\n\n{{{lead}}}\n\n${txtFacts}\nWhere to look first\n${textSteps(downSteps).replace('{{since}}', '{{{since}}}')}\n\nOpen Status: {{{status_url}}}\n\n${ALERT_FOOT.join('\n')}\n`,
};
const lumaSteps = [['Luma.', 'Is luma.com/aisafetyindia loading?'], ['The server log.', 'Look for /api/luma-events errors in hPanel.']];
out['uptime-luma-stale'] = {
  html: head('Events feed stale: Luma') + '\n' + open('{{preview}}') + h1('The events feed is stale.') + p('{{lead}}') + facts
    + h2('Where to look first') + steps(lumaSteps) + button('Open Status', '{{status_url}}', 180) + close(...ALERT_FOOT),
  text: `The events feed is stale.\n\n{{{lead}}}\n\n${txtFacts}\nWhere to look first\n${textSteps(lumaSteps)}\n\nOpen Status: {{{status_url}}}\n\n${ALERT_FOOT.join('\n')}\n`,
};
const UP_FOOT = ['The incident is saved in Admin, Status, for 12 months.', 'Sent to the site owner by the uptime check in Firebase.'];
out['uptime-back-up'] = {
  html: head('Back up: {{subject_what}}') + '\n' + open('{{preview}}') + h1('{{title}}') + p('{{lead}}') + facts
    + button('Open Status', '{{status_url}}', 180) + close(...UP_FOOT),
  text: `{{{title}}}\n\n{{{lead}}}\n\n${txtFacts}\nOpen Status: {{{status_url}}}\n\n${UP_FOOT.join('\n')}\n`,
};

const DASHES = new RegExp('[' + String.fromCharCode(0x2013, 0x2014) + ']');
for (const [name, t] of Object.entries(out)) {
  for (const s of [t.html, t.text]) if (DASHES.test(s)) throw new Error(`${name}: en or em dash`);
  writeFileSync(new URL(`./${name}.html`, import.meta.url), t.html);
  writeFileSync(new URL(`./${name}.txt`, import.meta.url), t.text);
  console.log(name, strip(t.html.match(/<title>(.*?)<\/title>/)[1]));
}
