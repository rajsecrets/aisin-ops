// The email templates the sendMail function renders, by name. One list for both ways of getting them there:
//   bundle-templates.mjs  copies them into firebase/functions/templates/ (deployed with the functions; the default)
//   upload-templates.mjs  writes them to Firestore emailTemplates/{name} (optional: a document there overrides the bundle)
// Each template is <name>.html and <name>.txt in this folder; the subject is the <title> of the .html file.

import { readFileSync } from 'node:fs';

export const NAMES = ['received', 'interview-invite', 'accepted', 'waitlist', 'rejected', 'reminder', 'verify-email', 'reset-password',
  // instant emails (#16) and uptime alerts (#11), written by make-instant.mjs
  'form-received-advising', 'form-received-volunteer', 'form-received-project', 'form-received-org', 'form-received-contact',
  'form-received-hub-join', 'form-received-group-docs', 'form-received-uni-group', 'form-new',
  'uptime-site-down', 'uptime-luma-stale', 'uptime-back-up'];

// { subject, html, text } for one template, read from this folder.
export function readTemplate(name) {
  const html = readFileSync(new URL(`./${name}.html`, import.meta.url), 'utf8');
  const text = readFileSync(new URL(`./${name}.txt`, import.meta.url), 'utf8');
  const subject = (html.match(/<title>([\s\S]*?)<\/title>/) || [])[1];
  if (!subject) throw new Error(`${name}.html has no <title>`);
  return { subject, html, text };
}
