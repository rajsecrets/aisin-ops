// Copies the email templates into firebase/functions/templates/, so they are deployed with the functions code and
// sendMail needs no emailTemplates documents in Firestore (a document there still overrides the bundled copy).
//   templates/<name>.html, templates/<name>.txt  the files as they are here (src/emails and src/emails/cohort)
//   templates/subjects.json                      { name: subject } from each <title>, the same subject upload-templates.mjs sets
// The cohort builder (src/emails/cohort/data.mjs, data-g3.mjs, templates.mjs) is copied by tools/bundle-shared.mjs into
// firebase/functions/shared/emails/, where cohort/wire.js imports it; this script bundles only the templates.
// Run after changing a template (the functions predeploy in firebase/firebase.json also runs it):
//   node src/emails/bundle-templates.mjs           write the bundle
//   node src/emails/bundle-templates.mjs --check   exit 1 if the bundle is not what this would write
// The bundle is committed, so a deploy from any checkout has it.

import { mkdirSync, readFileSync, writeFileSync, readdirSync, rmSync, existsSync, statSync } from 'node:fs';
import { NAMES, readTemplate } from './templates.mjs';
import { COHORT_NAMES, readCohortTemplate } from './cohort/templates.mjs';

const OUT = new URL('../../../firebase/functions/templates/', import.meta.url);
const want = new Map();
const subjects = {};
const add = (name, t) => {
  if (subjects[name] !== undefined) throw new Error(`template name used twice: ${name}`);
  want.set(`${name}.html`, t.html);
  want.set(`${name}.txt`, t.text);
  subjects[name] = t.subject;
};
for (const name of NAMES) add(name, readTemplate(name));
for (const name of COHORT_NAMES) add(name, readCohortTemplate(name));
want.set('subjects.json', JSON.stringify(subjects, null, 2) + '\n');
const total = NAMES.length + COHORT_NAMES.length;

// every file under OUT (a folder left there from an earlier bundle shows as "cohort/x" and is removed)
const walk = (dir, pre = '') =>
  existsSync(dir)
    ? readdirSync(dir).flatMap((f) => (statSync(new URL(f, dir)).isDirectory() ? walk(new URL(`${f}/`, dir), `${pre}${f}/`) : [`${pre}${f}`]))
    : [];
const have = walk(OUT);
const stale = have.filter((f) => !want.has(f));
const differ = [...want].filter(([f, body]) => !have.includes(f) || readFileSync(new URL(f, OUT), 'utf8') !== body).map(([f]) => f);

if (process.argv.includes('--check')) {
  if (stale.length || differ.length) {
    console.error(`firebase/functions/templates is out of date (${[...differ, ...stale].join(', ')}). Run: node src/emails/bundle-templates.mjs`);
    process.exit(1);
  }
  console.log(`firebase/functions/templates: ${total} templates (${COHORT_NAMES.length} cohort), up to date`);
} else {
  mkdirSync(OUT, { recursive: true });
  for (const f of stale) rmSync(new URL(f, OUT));
  for (const f of differ) writeFileSync(new URL(f, OUT), want.get(f));
  console.log(`firebase/functions/templates: ${total} templates (${COHORT_NAMES.length} cohort) (${differ.length} written, ${stale.length} removed)`);
}
