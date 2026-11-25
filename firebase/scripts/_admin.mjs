// Shared setup for the admin scripts. Run on your own machine only, never on the website.
//
// The service account key path comes from an environment variable, never from this code:
//   AISI_SERVICE_ACCOUNT            (preferred)  or
//   GOOGLE_APPLICATION_CREDENTIALS  (the Google standard name)
//
// Keep the key file outside this folder (and outside OneDrive if you can), and delete it from
// Google Cloud (IAM > Service accounts > Keys) when the cycle's admin work is done.

import { readFileSync } from 'node:fs';
import { initializeApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { LIVE_SITE } from '../../shared/sites.js';

const EXPECTED_PROJECT = LIVE_SITE.project;   // the live row of shared/sites.js (aisafetyindia-nov2026 since 11 Nov 2026)

export function init() {
  const keyPath = process.env.AISI_SERVICE_ACCOUNT || process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!keyPath) {
    fail('Set AISI_SERVICE_ACCOUNT to the path of the service account JSON key.\n' +
         '  PowerShell: $env:AISI_SERVICE_ACCOUNT = "C:\\keys\\aisafetyindia-nov2026.json"\n' +
         '  bash:       export AISI_SERVICE_ACCOUNT=~/keys/aisafetyindia-nov2026.json');
  }
  let key;
  try {
    key = JSON.parse(readFileSync(keyPath, 'utf8'));
  } catch (e) {
    fail(`Could not read the service account key at the path in the environment variable: ${e.message}`);
  }
  if (key.project_id !== EXPECTED_PROJECT && process.env.AISI_ALLOW_OTHER_PROJECT !== '1') {
    fail(`This key is for project "${key.project_id}", not "${EXPECTED_PROJECT}". ` +
         'Set AISI_ALLOW_OTHER_PROJECT=1 if that is intended (for example a test project).');
  }
  const app = initializeApp({ credential: cert(key), projectId: key.project_id });
  return { auth: getAuth(app), db: getFirestore(app), projectId: key.project_id };
}

export function fail(msg) {
  console.error(msg);
  process.exit(1);
}

// Parse "--name value" and "--flag" style options.
export function parseArgs(argv) {
  const pos = [];
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) { opt[k] = next; i++; } else { opt[k] = true; }
    } else {
      pos.push(a);
    }
  }
  return { pos, opt };
}
