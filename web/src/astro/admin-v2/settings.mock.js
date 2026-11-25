// Admin Settings (task G18): the ?mock=1 sample. Made-up people and addresses; nothing here is real.
// mockSettings({ state: 'full' | 'fresh' | 'problem' | 'fail', as: 'owner' | 'admin' | 'operator', demo: '0' | '1',
//   mail: 'none' | 'connected' | 'error', rem: 'off' | 'test' | 'live', conn: 'none' | 'noapp' | 'google' | 'both' | 'problem' })
//   -> the input of buildSettings
// as=admin is an admin who is not the owner: the mail sender reads only.

const OWNER = { uid: 'mock-admin', name: 'Asha Rao', email: 'asha@example.org', role: 'admin', allCohorts: true };
const ADMIN = { uid: 'mock-admin-2', name: 'Ravi S.', email: 'ravi@example.org', role: 'admin', allCohorts: true };
const OPERATOR = { uid: 'mock-op', name: 'Neha K.', role: 'operator', powers: { 'cohort-mock': ['settings', 'automations'] } };
const HOUR = 60 * 60 * 1000;

// Connected services (settings-connect.js), as connectionsStatus answers an admin; null for an operator
export function mockConnect({ state = 'full', as = 'owner', now = Date.now(), conn = null } = {}) {
  if (as === 'operator') return null;
  const c = conn || (state === 'fresh' ? 'noapp' : state === 'problem' ? 'problem' : 'google');
  const at = new Date(now - 26 * HOUR).toISOString();
  const apps = c === 'noapp' ? { google: { saved: false }, slack: { saved: false } } : { google: { saved: true }, slack: { saved: true } };
  const owner = as === 'owner';
  if (owner && c !== 'noapp') {
    apps.google.clientId = '123456789012-abcdefghijklmnop.apps.googleusercontent.com';
    apps.slack.clientId = '1234567890.1234567890';
  }
  const google = ['google', 'both', 'problem'].includes(c) ? { connected: true, account: 'cohorts@example.org', connectedAt: at, ...(c === 'problem' ? { problem: 'signin' } : {}) } : { connected: false };
  const slack = c === 'both' ? { connected: true, team: 'AISIN Cohorts', connectedAt: at } : { connected: false };
  const fn = 'https://asia-south1-aisafetyindia-nov2026.cloudfunctions.net';
  return { owner, google, slack, apps, ...(owner ? { redirects: { google: `${fn}/connectGoogleCallback`, slack: `${fn}/connectSlackCallback` } } : {}) };
}

// the mail sender, reminders and instant email switches (settings-email.js), as the client loads them
export function mockEmail({ state = 'full', as = 'owner', now = Date.now(), mail = null, rem = null } = {}) {
  if (as === 'operator') return null;
  const at = (h) => new Date(now - h * HOUR).toISOString();
  const m = mail || (state === 'fresh' ? 'none' : 'connected');
  const box = { user: 'team@example.org', fromName: 'AI Safety India', host: 'smtp.hostinger.com', port: 465, replyTo: 'hello@example.org' };
  const status =
    m === 'connected'
      ? { state: 'connected', ...box, from: `${box.fromName} <${box.user}>`, passwordSaved: true, verifiedAt: at(26), lastTestAt: at(1.2) }
      : m === 'error'
        ? { state: 'error', ...box, from: `${box.fromName} <${box.user}>`, passwordSaved: true, verifiedAt: at(26), lastTestAt: at(24), lastError: 'Hostinger did not accept this email address and password. Check them in hPanel, Emails, and try again.', lastErrorAt: at(0.2) }
        : { state: 'none' };
  const r = rem || (state === 'fresh' ? 'off' : 'test');
  const reminders =
    r === 'off'
      ? null
      : { notApplied: { enabled: true, afterDays: 2, beforeCloseDays: 3 }, closingSoon: { enabled: true, started: true, daysBefore: [7, 0] }, window: { startHour: 10, endHour: 18 }, minGapDays: 3, testMode: r !== 'live' };
  return { mail: status, reminders, notif: state === 'fresh' ? null : { confirmations: true, teamNotices: false }, owner: as === 'owner', myEmail: (as === 'admin' ? ADMIN : OWNER).email };
}

export function mockSettings({ state = 'full', as = 'owner', now = Date.now(), demo = null, mail = null, rem = null, conn = null } = {}) {
  const me = as === 'operator' ? OPERATOR : as === 'admin' ? ADMIN : OWNER;
  const email = mockEmail({ state, as, now, mail, rem });
  const connect = mockConnect({ state, as, now, conn });
  const held = as === 'operator' ? OPERATOR.powers['cohort-mock'] : [];
  const cohort = { id: 'cohort-mock', name: 'Cohort 3' };
  // Demo data (the test site only): not loaded, or loaded with the made-up cast
  const d = { available: true, loaded: demo === '1', people: demo === '1' ? 54 : 0 };
  if (state === 'fresh') return { org: { homeZone: null, connectors: {}, settings: {} }, me, held, cohort, demo: d, email, connect };
  const org = {
    homeZone: 'Asia/Kolkata',
    adminCount: 2,
    connectors: {
      calendar: { status: state === 'problem' ? 'problem' : 'connected', account: 'cohorts@example.org', checkedAt: now - 2 * HOUR, ...(state === 'problem' ? { note: 'The Google sign-in expired. Sign in again with the cohort account.' } : {}) },
      email: { status: 'connected', account: 'cohorts@example.org', checkedAt: now - 2 * HOUR },
      slack: 'needed',
      push: 'needed',
    },
    settings: { testTeamEmails: ['asha@example.org', 'neha@example.org'] },
  };
  return { org, me, held, cohort, demo: d, email, connect };
}
