// Optional. Writes the email templates to Firestore emailTemplates/{name} as { subject, html, text }. sendMail no longer
// needs this: the templates are bundled with the functions code (bundle-templates.mjs, firebase/functions/templates/),
// and a document in emailTemplates only overrides the bundled copy of the same name. Use it to put an edited template
// live without a functions deploy. The subject comes from the <title> of the .html file, so the HTML file stays the
// single source for subject and body.
//
// Run from the repo root:
//   npm i firebase-admin
//   gcloud auth application-default login      (or set GOOGLE_APPLICATION_CREDENTIALS)
//   FIREBASE_PROJECT=your-project-id node src/emails/upload-templates.mjs
// Optional: TEMPLATES_COLLECTION (default emailTemplates), FIRESTORE_DB (default "(default)").

import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { NAMES, readTemplate } from './templates.mjs';

const COLLECTION = process.env.TEMPLATES_COLLECTION || 'emailTemplates';
const app = initializeApp({ credential: applicationDefault(), projectId: process.env.FIREBASE_PROJECT });
const db = process.env.FIRESTORE_DB ? getFirestore(app, process.env.FIRESTORE_DB) : getFirestore(app);

for (const name of NAMES) {
  const { subject, html, text } = readTemplate(name);
  await db.collection(COLLECTION).doc(name).set({ subject, html, text });
  console.log(`${COLLECTION}/${name}  "${subject}"`);
}
