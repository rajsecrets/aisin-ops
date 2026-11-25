// The building blocks of every cohort email, in the house style of src/emails (README.md "Design notes"): 600px,
// tables and inline styles, logo, one serif headline, a few short lines, at most one crimson button, a short footer.
// Dark mode follows RULES R30: the button becomes a paper pill with ink text, never crimson on dark.
// Copied from src/emails/make-instant.mjs (same repo, same licence) so the two families look the same; the text face
// is Satoshi (the owner's chosen type) with the system stack behind it, as in form-received-advising.

export const SANS = "'Satoshi',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
export const SERIF = "'Libre Baskerville',Georgia,'Times New Roman',serif";
const PAD = '&#8199;&#847;'.repeat(60);
const INK = '#1C1A17';
const MUTED = '#6B665E';
const PAPER = '#F5F3EE';

export const head = (subject) => `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no, url=no">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>{{#if test}}TEST: {{/if}}${subject}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<!--[if !mso]><!--><link href="https://fonts.googleapis.com/css2?family=Libre+Baskerville&amp;display=swap" rel="stylesheet"><link href="https://api.fontshare.com/v2/css?f[]=satoshi@400,500,700&amp;display=swap" rel="stylesheet"><!--<![endif]-->
<style>
body { margin: 0; padding: 0; width: 100% !important; -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
table { border-collapse: collapse; mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
img { border: 0; outline: none; text-decoration: none; -ms-interpolation-mode: bicubic; }
@media screen and (max-width: 600px) {
  .outer-pad { padding: 12px 8px 24px !important; }
  .card-pad { padding: 36px 24px 36px !important; }
  .foot-pad { padding: 20px 24px 8px !important; }
  .panel-pad { padding: 20px 20px !important; }
  .h1 { font-size: 26px !important; line-height: 34px !important; margin-top: 32px !important; }
  .btn-table { width: 100% !important; }
  .btn-a { display: block !important; }
}
</style>
<style>
:root { color-scheme: light dark; supported-color-schemes: light dark; }
a[x-apple-data-detectors] { color: inherit !important; text-decoration: none !important; }
@media (prefers-color-scheme: dark) {
  .bg-outer { background: #121110 !important; }
  .bg-card { background: #1C1A17 !important; }
  .bg-box { background: #26231F !important; }
  .rule { border-color: #3A3631 !important; }
  .t-ink { color: #F5F3EE !important; }
  .t-2 { color: #B4AEA5 !important; }
  .link { color: #F5F3EE !important; }
  .btn-td { background: #F5F3EE !important; }
  .btn-a { color: #1C1A17 !important; }
  .logo-light { display: none !important; }
  .logo-dark { display: block !important; max-height: none !important; overflow: visible !important; }
}
[data-ogsb] .bg-outer { background: #121110 !important; }
[data-ogsb] .bg-card { background: #1C1A17 !important; }
[data-ogsb] .bg-box { background: #26231F !important; }
[data-ogsc] .t-ink { color: #F5F3EE !important; }
[data-ogsc] .t-2 { color: #B4AEA5 !important; }
[data-ogsc] .link { color: #F5F3EE !important; }
[data-ogsb] .btn-td { background: #F5F3EE !important; }
[data-ogsc] .btn-a { color: #1C1A17 !important; }
</style>
</head>`;

// Test mode (LOGIC 3.3 rule 8): the mail goes to the team only and says so at the top.
const testLine = `{{#if test}}<p class="t-2" style="margin:24px 0 0;font-family:${SANS};font-size:13px;line-height:20px;font-weight:700;letter-spacing:0.02em;color:${MUTED};">TEST: sent to the team only, not to the person.</p>{{/if}}`;

export const open = (preview) => `<body class="bg-outer" style="margin:0;padding:0;background:${PAPER};">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;opacity:0;color:${PAPER};">${preview}${PAD}</div>
<table role="presentation" class="bg-outer" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${PAPER}" style="background:${PAPER};">
<tr><td class="outer-pad" align="center" style="padding:40px 16px 40px;">
<!--[if mso]><table role="presentation" width="600" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;margin:0 auto;">
<tr><td class="bg-card card-pad" bgcolor="#FFFFFF" style="background:#FFFFFF;border-radius:20px;padding:48px 56px 52px;">
<a href="https://aisafetyindia.org" style="display:block;text-decoration:none;">
<img class="logo-light" src="https://aisafetyindia.org/logo/horizontal.png" width="161" height="32" alt="AI Safety India" style="display:block;width:161px;height:32px;border:0;">
<!--[if !mso]><!--><div class="logo-dark" style="display:none;max-height:0;overflow:hidden;mso-hide:all;"><img src="https://aisafetyindia.org/emails/img/horizontal-on-dark.png" width="161" height="32" alt="AI Safety India" style="display:block;width:161px;height:32px;border:0;"></div><!--<![endif]-->
</a>
${testLine}
`;

export const h1 = (t) => `<h1 class="h1 t-ink" style="margin:40px 0 0;font-family:${SERIF};font-weight:400;font-size:30px;line-height:38px;letter-spacing:-0.01em;color:${INK};">${t}</h1>`;
export const h2 = (t, top = 36) => `<h2 class="t-ink" style="margin:${top}px 0 0;font-family:${SERIF};font-weight:400;font-size:20px;line-height:28px;color:${INK};">${t}</h2>`;
export const p = (t, top = 16) => `<p class="t-ink" style="margin:${top}px 0 0;font-family:${SANS};font-size:17px;line-height:26px;color:${INK};">${t}</p>`;
export const strong = (t) => `<strong style="font-weight:700;">${t}</strong>`;
export const small = (t, top = 24) => `<p class="t-2" style="margin:${top}px 0 0;font-family:${SANS};font-size:15px;line-height:22px;color:${MUTED};">${t}</p>`;
export const link = (label, url) => `<a href="${url}" class="link t-ink" style="color:${INK};text-decoration:underline;">${label}</a>`;

const boxOpen = (top = 28) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:${top}px 0 0;"><tr><td class="bg-box panel-pad" bgcolor="${PAPER}" style="background:${PAPER};border-radius:14px;padding:20px 24px;">`;
const boxClose = '</td></tr></table>';

// The grey facts box: [label, value] rows. A row whose value is a {{field}} that may be empty: pass [label, value, field].
export const facts = (rows) => `${boxOpen()}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows.map(([label, value, when], i) => {
  const row = `<tr><td class="t-2" valign="top" width="112" style="padding:${i ? 10 : 0}px 12px 0 0;font-family:${SANS};font-size:15px;line-height:24px;color:${MUTED};">${label}</td><td class="t-ink" valign="top" style="padding:${i ? 10 : 0}px 0 0;font-family:${SANS};font-size:17px;line-height:24px;color:${INK};">${value}</td></tr>`;
  return when ? `{{#if ${when}}}${row}{{/if}}` : row;
}).join('')}</table>${boxClose}`;

// A box with a small serif title and lines under it (the weekly email's "Before the session").
export const panel = (title, lines) => `${boxOpen(24)}<p class="t-ink" style="margin:0;font-family:${SERIF};font-size:18px;line-height:26px;color:${INK};">${title}</p>${lines.map((l) => `<p class="t-ink" style="margin:8px 0 0;font-family:${SANS};font-size:16px;line-height:24px;color:${INK};">${l}</p>`).join('')}${boxClose}`;

// A list of groups from data[key] ({ name, who, when, url }): the not placed choice and the make-up sessions.
export const groupList = (key, linkLabel) => `${boxOpen(24)}{{#each ${key}}}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"{{#unless @first}} style="margin:16px 0 0;"{{/unless}}><tr><td{{#unless @first}} class="rule" style="border-top:1px solid #E6E2DA;padding:16px 0 0;"{{/unless}}>
<p class="t-ink" style="margin:0;font-family:${SANS};font-size:17px;line-height:24px;font-weight:700;color:${INK};">{{name}}</p>
<p class="t-ink" style="margin:4px 0 0;font-family:${SANS};font-size:16px;line-height:24px;color:${INK};">{{when}}</p>
{{#if who}}<p class="t-2" style="margin:2px 0 0;font-family:${SANS};font-size:15px;line-height:22px;color:${MUTED};">With {{who}}</p>{{/if}}
<p style="margin:8px 0 0;font-family:${SANS};font-size:15px;line-height:22px;"><a href="{{url}}" class="link t-ink" style="color:${INK};text-decoration:underline;font-weight:700;">${linkLabel}</a></p>
</td></tr></table>{{/each}}${boxClose}`;

// A box of short quoted lines from data[key] (a list of strings): the comments in the feedback digest (G3).
export const list = (key) => `${boxOpen(16)}{{#each ${key}}}<p class="t-ink" style="margin:{{#if @first}}0{{else}}12px{{/if}} 0 0;font-family:${SANS};font-size:16px;line-height:24px;color:${INK};">{{this}}</p>{{/each}}${boxClose}`;

export const button = (label, url, w) => `<table role="presentation" class="btn-table" cellpadding="0" cellspacing="0" border="0" style="margin:32px 0 0;">
<tr><td class="btn-td" align="center" bgcolor="#9B1C2E" style="background:#9B1C2E;border-radius:999px;">
<!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${url}" style="height:48px;v-text-anchor:middle;width:${w}px;" arcsize="50%" stroke="f" fillcolor="#9B1C2E"><w:anchorlock/><center style="color:#FFFFFF;font-family:Arial,sans-serif;font-size:16px;font-weight:bold;">${label}</center></v:roundrect><![endif]-->
<!--[if !mso]><!--><a href="${url}" class="btn-a" style="display:inline-block;padding:14px 28px;font-family:${SANS};font-size:16px;line-height:20px;font-weight:700;color:#FFFFFF;text-decoration:none;border-radius:999px;mso-hide:all;">${label}</a><!--<![endif]-->
</td></tr></table>
<p class="t-2" style="margin:12px 0 0;font-family:${SANS};font-size:13px;line-height:20px;color:${MUTED};word-break:break-all;">Button not working? Open <a href="${url}" class="link t-2" style="color:${MUTED};text-decoration:underline;">${url}</a></p>`;

// Footer lines, each plain HTML (may hold {{#if}} blocks).
export const close = (lines) => `
</td></tr>
<tr><td class="foot-pad" style="padding:24px 56px 8px;">${lines.map((l, i) => `<p class="t-2" style="margin:${i ? 6 : 0}px 0 0;font-family:${SANS};font-size:13px;line-height:20px;color:${MUTED};">${l}</p>`).join('')}</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>
`;
