// npm test   The bundled email templates (templates/, copied from src/emails by src/emails/bundle-templates.mjs).
// sendMail uses the bundled copy when Firestore has no emailTemplates/{name}; a document there overrides it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { encryptPassword, processMail, bundledTemplate, bundledNames, findTemplate, renderMail } from '../src/mailer.js';
import { NAMES as SITE } from '../../../web/src/emails/templates.mjs';
import { COHORT_NAMES } from '../../../web/src/emails/cohort/templates.mjs';
const NAMES = [...SITE, ...COHORT_NAMES];
import { fakeDb, fakeSmtp, quiet } from './fake.js';

const KEY = 'k'.repeat(43);
const NOW = new Date('2026-10-20T05:30:00Z');
const CFG = { user: 'team@example.org', host: 'smtp.hostinger.com', port: 465, secure: true, fromName: 'AI Safety India', replyTo: '' };
const connected = (extra = {}) => ({ 'private/mail': { ...CFG, password: encryptPassword('pw-1', KEY, CFG.user) }, ...extra });
const deps = (smtp) => ({ secret: KEY, createTransport: smtp.createTransport, now: NOW, logger: quiet });
const appMail = { to: 'asha@example.com', kind: 'app-received', createdBy: 'function:applicationEmails', createdAt: NOW,
  template: { name: 'received', data: { first_name: 'Asha', name_comma: ', Asha', track: 'AI Governance', cohort: 'Cohort 2', decision_date: 'Friday 20 November', action_url: 'https://aisafetyindia.org/account' } } };
const src = (f) => new URL(f, import.meta.url);

test('the bundle is exactly what bundle-templates.mjs writes from src/emails', () => {
  const script = fileURLToPath(src('../../../web/src/emails/bundle-templates.mjs'));
  execFileSync(process.execPath, [script, '--check'], { stdio: 'pipe' });
  assert.deepEqual(bundledNames().sort(), [...NAMES].sort());
  const files = readdirSync(src('../templates/')).sort();
  assert.deepEqual(files, [...NAMES.flatMap((n) => [`${n}.html`, `${n}.txt`]), 'subjects.json'].sort());
});

test('a bundled template renders when Firestore has no emailTemplates document', async () => {
  const db = fakeDb(connected({ 'mail/a1': appMail })), smtp = fakeSmtp();
  const r = await processMail(db, 'a1', deps(smtp));
  assert.equal(r.state, 'SUCCESS');
  const m = smtp.sent[0];
  assert.equal(m.subject, 'We have your application');
  assert.ok(m.html.includes('Asha') && m.html.includes('Cohort 2'));
  assert.ok(m.text.includes('Asha'));
  assert.ok(!m.html.includes('{{'), 'every field filled');
});

test('a Firestore emailTemplates document overrides the bundled copy', async () => {
  const override = { subject: 'Edited: hello {{first_name}}', html: '<p>Edited for {{first_name}}</p>', text: 'Edited for {{{first_name}}}' };
  const db = fakeDb(connected({ 'emailTemplates/received': override, 'mail/a1': appMail })), smtp = fakeSmtp();
  assert.equal((await processMail(db, 'a1', deps(smtp))).state, 'SUCCESS');
  assert.equal(smtp.sent[0].subject, 'Edited: hello Asha');
  assert.equal(smtp.sent[0].html, '<p>Edited for Asha</p>');
  assert.equal(smtp.sent[0].text, 'Edited for Asha');
  assert.deepEqual(await findTemplate(db, 'received'), override);
  assert.equal((await findTemplate(fakeDb(), 'received')).subject, 'We have your application');
});

test('unknown or odd names find no bundled template', async () => {
  for (const n of ['nope', '../package', 'received.html', '__proto__', 'constructor', '', null]) assert.equal(bundledTemplate(n), null, String(n));
  assert.equal(await findTemplate(fakeDb(), 'nope'), null);
});

test('every bundled template renders, with a subject and both bodies', () => {
  for (const name of NAMES) {
    const t = bundledTemplate(name);
    assert.ok(t && t.subject && t.html && t.text, name);
    const data = {};
    for (const m of `${t.subject}${t.html}${t.text}`.matchAll(/\{\{\{?\s*([a-z_]+)\s*\}/g)) data[m[1]] = `x-${m[1]}`;
    const out = renderMail({ template: { name, data } }, t);
    assert.ok(out.subject && out.html && out.text, name);
  }
});

// Every template name the code can put in a mail document.
function referencedNames() {
  const names = new Set();
  const read = (p) => readFileSync(src(p), 'utf8');
  for (const f of ['../src/instant.js', '../src/uptime.js']) {
    const s = read(f);
    for (const m of s.matchAll(/template:\s*'([a-z0-9-]+)'/g)) names.add(m[1]);
    for (const m of s.matchAll(/template:\s*\{\s*name:\s*'([a-z0-9-]+)'/g)) names.add(m[1]);
    for (const m of s.matchAll(/\bname\s*=\s*'([a-z0-9-]+)'/g)) names.add(m[1]);
  }
  const rem = read('../src/reminders.js').match(/defineString\('REMINDER_TEMPLATE',\s*\{\s*default:\s*'([a-z0-9-]+)'/);
  assert.ok(rem, 'the reminder template default is found');
  names.add(rem[1]);
  // The admin page queues decision emails by these names (firebase/firebase-admin-db.js queueEmails).
  for (const n of ['received', 'interview-invite', 'accepted', 'waitlist', 'rejected']) names.add(n);
  return [...names];
}

test('every template name the code references is in the bundle', () => {
  const names = referencedNames();
  assert.ok(names.length >= 15, `found ${names.length} names`);
  for (const n of ['form-new', 'form-received-org', 'uptime-site-down', 'uptime-back-up', 'uptime-luma-stale', 'reminder']) assert.ok(names.includes(n), n);
  const have = bundledNames();
  for (const n of names) assert.ok(have.includes(n), `${n} is referenced but not bundled`);
});

test('the rules accept a template mail for every bundled site name, never a cohort one', () => {
  const rules = readFileSync(src('../../firestore.rules'), 'utf8');
  const m = rules.match(/function bundledTemplates\(\)\s*\{\s*return\s*\[([^\]]*)\]/);
  assert.ok(m, 'firestore.rules has bundledTemplates()');
  const list = [...m[1].matchAll(/'([a-z0-9-]+)'/g)].map((x) => x[1]).sort();
  // Only the site templates are client-queueable. Cohort templates are queued by functions (Admin SDK, rules do not
  // apply), so they stay out of bundledTemplates() and a browser cannot send them.
  assert.deepEqual(list, [...SITE].sort());
  for (const n of COHORT_NAMES) assert.ok(!list.includes(n), `${n} is server only`);
});

// THREAT_MODEL.md F18 (red team): an admin-written template cannot put applicant data into the email html unescaped.
test('a Firestore template using {{{x}}} or {{&x}} in html still escapes the data; text stays plain', async () => {
  const evil = '<img src=x onerror=alert(1)><a href="javascript:alert(1)">x</a>';
  const override = { subject: 'Hi {{{first_name}}}', html: '<p>{{{first_name}}} {{& first_name}} {{~{first_name}~}}</p>', text: 'Hi {{{first_name}}}' };
  const mail = { ...appMail, template: { name: 'received', data: { first_name: evil } } };
  const db = fakeDb(connected({ 'emailTemplates/received': override, 'mail/a2': mail })), smtp = fakeSmtp();
  assert.equal((await processMail(db, 'a2', deps(smtp))).state, 'SUCCESS');
  assert.ok(!smtp.sent[0].html.includes('<img') && !smtp.sent[0].html.includes('<a href'), smtp.sent[0].html);
  assert.ok(smtp.sent[0].html.includes('&lt;img'));
  assert.equal(smtp.sent[0].text, `Hi ${evil}`, 'the plain text part is not HTML');
});
