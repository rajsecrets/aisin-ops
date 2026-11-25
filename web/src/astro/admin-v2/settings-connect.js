// Admin Settings (2.13): Connected services with a Connect button. The pure part: no DOM, no Firebase.
// settings.client.js feeds it, settings.view.js and settings-connect.view.js draw it, settings.test.mjs tests it.
//
// The server (firebase/functions/src/cohort/connect.js) answers connectionsStatus with:
//   { owner, google: { connected, account?, connectedAt?, problem? }, slack: { connected, team?, connectedAt? },
//     apps: { google: { saved, clientId? }, slack: { saved, clientId? } }, redirects?: { google, slack } (owner only) }
// It never sends a token or a client secret. Connect sends the browser to Google or Slack; the provider sends it back
// to /admin-v2/settings?connect=<google|slack>&result=<word>#c-<calendar|slack>.

export const SERVICE_OF = Object.freeze({ calendar: 'google', slack: 'slack' });
export const VIEW_OF = Object.freeze({ google: 'c-calendar', slack: 'c-slack' });
export const APP_VIEW = 'c-app';
export const NAME = Object.freeze({ google: 'Google Calendar', slack: 'Slack' });
// where Connect may send the browser: the two providers' sign-in pages, nothing else
export const PROVIDER_URL = /^https:\/\/(accounts\.google\.com\/o\/oauth2\/v2\/auth|slack\.com\/oauth\/v2\/authorize)\?/;
export const GOOGLE_CLIENT_RE = /^[0-9]{6,30}-[a-z0-9]{10,64}\.apps\.googleusercontent\.com$/;
export const SLACK_CLIENT_RE = /^[0-9]{6,20}\.[0-9]{6,20}$/;
const SECRET_RE = /^[\x21-\x7e]{8,200}$/;

const str = (v, n = 254) => (typeof v === 'string' ? v.slice(0, n) : '');
const iso = (v) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null);

/** The callable's answer to one safe shape; null stays null (Settings then shows the org record as before). */
export function normConnect(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const g = raw.google || {};
  const s = raw.slack || {};
  const app = (a) => ({ saved: a?.saved === true, clientId: str(a?.clientId, 120) });
  return {
    owner: raw.owner === true,
    google: { connected: g.connected === true, account: str(g.account) || null, connectedAt: iso(g.connectedAt), problem: g.problem === 'signin' },
    slack: { connected: s.connected === true, team: str(s.team, 100) || null, connectedAt: iso(s.connectedAt) },
    apps: { google: app(raw.apps?.google), slack: app(raw.apps?.slack) },
    redirects: raw.redirects && typeof raw.redirects === 'object' ? { google: str(raw.redirects.google, 300), slack: str(raw.redirects.slack, 300) } : null,
  };
}

/** One connector's status from the connection: 'connected' | 'problem' | null (null: not connected). */
export function connectedStatus(cn, id) {
  const svc = SERVICE_OF[id];
  if (!cn || !svc) return undefined;
  const c = cn[svc];
  if (!c.connected) return null;
  return c.problem ? 'problem' : 'connected';
}

/** What the service panel shows about Connect, for calendar and slack only. */
export function connectModel(cn, id, { admin = false } = {}) {
  const svc = SERVICE_OF[id];
  if (!cn || !svc) return null;
  const c = cn[svc];
  return {
    service: svc,
    connected: c.connected,
    problem: c.connected && c.problem === true,
    account: svc === 'google' ? c.account : c.team,
    accountLabel: svc === 'google' ? 'Account' : 'Workspace',
    connectedAt: c.connectedAt,
    appReady: cn.apps[svc].saved,
    owner: cn.owner,
    admin,
    startLabel: svc === 'google' ? (c.connected ? 'Connect again' : 'Connect Google Calendar') : c.connected ? 'Add to Slack again' : 'Add to Slack',
    test: svc === 'google',
  };
}

/** The value on the service row: "Connected as cohorts@..." or the workspace name. */
export const connectedText = (m) => (m?.connected && m.account ? (m.service === 'google' ? `Connected as ${m.account}` : `Connected to ${m.account}`) : '');

// ---------- the return from Google or Slack ----------

const RESULT = Object.freeze({
  ok: (n) => `${n} is connected.`,
  cancelled: (n) => `${n} was not connected: the sign-in was cancelled.`,
  state: () => 'That sign-in link did not come from this page, or it was used already. Press Connect again.',
  expired: () => 'That sign-in took longer than 10 minutes. Press Connect again.',
  denied: () => 'Only an admin can connect a service.',
  scopes: (n) => `${n} was not connected: every permission it asks for is needed. Press Connect again and allow them all.`,
  offline: () => 'Google did not give a lasting sign-in. Press Connect again; if it repeats, remove the app at myaccount.google.com, Security, Third-party access, first.',
  refused: (n) => `${n} refused the sign-in. Press Connect again.`,
  app: () => 'The app credentials are missing. The owner saves them under App credentials.',
  nokey: () => 'The server is missing its MAIL_KEY secret, so nothing was stored. Tell the owner (docs/cohort/SETUP.md).',
  error: () => 'The connection did not finish. Try again in a few minutes.',
});

/** ?connect=google&result=ok to { service, ok, text }, or null when the address has no such words. */
export function connectReturn(search) {
  const q = new URLSearchParams(String(search || ''));
  const svc = q.get('connect');
  if (svc !== 'google' && svc !== 'slack') return null;
  const r = q.get('result');
  const fn = Object.hasOwn(RESULT, r) ? RESULT[r] : RESULT.error;
  return { service: svc, ok: r === 'ok', view: VIEW_OF[svc], text: fn(NAME[svc]) };
}

/** The address without connect and result, keeping the rest and the hash. */
export function withoutReturn(search) {
  const q = new URLSearchParams(String(search || ''));
  q.delete('connect');
  q.delete('result');
  const s = q.toString();
  return s ? `?${s}` : '';
}

/** A callable's error in plain words. */
export function connectError(e) {
  const c = e?.code;
  if (c === 'functions/not-found' || c === 'functions/unavailable') return 'Connecting needs the next server update. Nothing changed.';
  if (c === 'functions/permission-denied') return e?.message || 'Only an admin connects or disconnects services.';
  if (typeof e?.message === 'string' && e.message && !/^[a-z-]+$/.test(e.message)) return e.message;
  return 'That did not go through. Try again.';
}

// ---------- App credentials (the owner only) ----------

/** The form's starting values; secrets are write only and never filled in. */
export const appForm = (cn) => ({ googleId: cn?.apps.google.clientId || '', googleSecret: '', slackId: cn?.apps.slack.clientId || '', slackSecret: '' });

/**
 * What saveAppCredentials gets, one request per service that changed: { requests: [{ service, clientId, clientSecret? }] }
 * or { problem: { field, msg } } or { same: true }.
 */
export function appRequests(cn, f) {
  const out = [];
  const pairs = [
    ['google', 'googleId', 'googleSecret', GOOGLE_CLIENT_RE, 'The Google client id ends in .apps.googleusercontent.com.'],
    ['slack', 'slackId', 'slackSecret', SLACK_CLIENT_RE, 'The Slack client id is two numbers with a dot between them.'],
  ];
  for (const [svc, idK, secK, re, bad] of pairs) {
    const id = String(f?.[idK] ?? '').trim();
    const sec = String(f?.[secK] ?? '').trim();
    const before = cn?.apps[svc] || { saved: false, clientId: '' };
    if (!id && !sec) continue;
    if (!re.test(id)) return { problem: { field: idK, msg: bad } };
    if (sec && !SECRET_RE.test(sec)) return { problem: { field: secK, msg: 'The client secret is 8 to 200 characters with no spaces.' } };
    const sameId = before.saved && before.clientId === id;
    if (!sec && !sameId) return { problem: { field: secK, msg: 'Enter the client secret too.' } };
    if (!sec && sameId) continue;
    out.push({ service: svc, clientId: id, clientSecret: sec });
  }
  return out.length ? { requests: out } : { same: true };
}
