// Copy this file to firebase-config.js and paste the web app config from
// Firebase console > Project settings > General > Your apps > Web app > SDK setup and configuration > Config.
//
// These values are not secrets (every visitor's browser sees them). Security comes from
// firestore.rules, Authorised domains and App Check, not from hiding this file.
// Still: never commit service account keys, admin SDK JSON or anything with "private_key" here.

export const firebaseConfig = {
  apiKey: 'PASTE_API_KEY',
  authDomain: 'PASTE_PROJECT_ID.firebaseapp.com',
  projectId: 'PASTE_PROJECT_ID',
  storageBucket: 'PASTE_PROJECT_ID.firebasestorage.app',
  messagingSenderId: 'PASTE_SENDER_ID',
  appId: 'PASTE_APP_ID',
};

// Leave as '(default)' unless the project uses a named Firestore database
// (projects made in Google AI Studio often do; the console shows the name on the Firestore page).
export const firestoreDatabaseId = '(default)';

// App Check (optional, recommended once live). reCAPTCHA Enterprise site key from
// Google Cloud console > Security > reCAPTCHA. Leave empty to keep App Check off.
export const APP_CHECK_SITE_KEY = '';
export const recaptchaEnterpriseSiteKey = APP_CHECK_SITE_KEY;
