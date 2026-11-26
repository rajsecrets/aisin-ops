// Admin Settings (admin v2, task G18): the pure part. The org record (settings/org: home zone, the team's test mode
// addresses, connector status), the connector catalogue with the owner steps, who may change what, and the view
// model the page draws. No DOM, no Firebase: settings.client.js feeds it, settings.test.mjs tests it.
//
// Approved design: mockups/cohort-admin slide 69 (What the admin connects), slide 84 (the setup assistant: org, connect
// Google, connect email, test run), BUILD-PLAN owner steps 1, 2 and 5, LOGIC 1.1 object 1 (the org) and 4.1 (connectors,
// org level settings and Go live are admin only, never grantable).
//
// The record as orgSettings (admin-api.js, G1) returns it:
//   { homeZone: 'Area/City' | null, adminCount, connectors: { calendar, email, slack, push }, settings?: { testTeamEmails } }
// A connector value is a word ('connected' | 'needed' | 'problem') or { status, account?, checkedAt?, note? }.

import { isLiveHost as onLiveHost } from '../../../../shared/sites.js';
import { COHORT_V2 } from '../../../../shared/schemas/cohort-limits.js';
import { formatDateTime, isZone, zoneAbbr } from '../../../../shared/time.js';
import { buildEmail } from './settings-email.js';
import { connectModel, connectedStatus, normConnect } from './settings-connect.js';

export const ROUTES = Object.freeze({
  team: '/admin-v2/team', // T10 (the page is /admin-v2/team, the shell's hrefFor('team'))
  cohortSetup: '/admin-v2/cohorts', // T09 (the page is /admin-v2/cohorts)
  testMode: '/admin-v2/cohorts?sec=test',
  section: (sec) => `/admin-v2/cohorts?sec=${encodeURIComponent(sec)}`,
  today: '/admin-v2/today',
});

// ---------- connectors (slide 69) ----------

const S = (text, code = null) => Object.freeze({ text, code });
export const CONNECTORS = Object.freeze([
  Object.freeze({
    id: 'calendar',
    name: 'Google Calendar and Meet',
    what: 'On publish, each group gets its repeating event. Google adds the Meet link and every member as a hidden guest, and sends the invites.',
    required: true,
    steps: [
      S('Once, the owner: turn on the Google Calendar API and the Google Meet API, make the OAuth client and save it under App credentials (docs/cohort/SETUP.md).'),
      S('Press Connect Google Calendar and sign in with the organisation Google account that will own the cohort calendar.'),
      S('Send a test invite to yourself and check that it arrives with a Meet link.'),
      S('Try once with an ordinary Gmail address, to see whether Google lets an outside facilitator be a co-host.'),
    ],
  }),
  Object.freeze({
    id: 'email',
    name: 'Email',
    what: 'Our own address sends every cohort email, set up against spam, with backups if it fails.',
    required: true,
    steps: [
      S('Keep the cohorts mailbox on our own domain.'),
      S('Check that SPF, DKIM and DMARC pass for the domain.'),
      S('Keep the sending key in Google Secret Manager.', 'MAIL_KEY'),
      S('Send one test to a Gmail and an Outlook address before Go live.'),
    ],
  }),
  Object.freeze({
    id: 'slack',
    name: 'Slack',
    what: 'One private channel per group plus one for logistics. Member emails stay hidden.',
    required: false,
    steps: [
      S('Once, the owner: create the Slack app and save its client id and secret under App credentials (docs/cohort/SETUP.md).'),
      S('Press Add to Slack and allow it in the workspace. It asks for groups:write, groups:read, users:read and users:read.email.'),
      S('In the Slack workspace settings, hide member email addresses. The bot cannot do this.'),
    ],
  }),
  Object.freeze({
    id: 'push',
    name: 'Phone notifications',
    what: 'The installed app can show a notice when a form opens or a session moves. Phone notices stay off until this step is done.',
    required: false,
    steps: [
      S('In the Firebase console, open Cloud Messaging and create the Web Push certificate.'),
      S('Put its public key in the site config as vapidKey. It is public, like the rest of that file.', 'vapidKey'),
      S('Open the app on a phone and allow notifications once to check it.'),
    ],
  }),
]);
export const CONNECTOR_IDS = Object.freeze(CONNECTORS.map((c) => c.id));

const CONNECTED = new Set(['connected', 'ok', 'on', 'ready', 'live', 'true']);
const PROBLEM = new Set(['problem', 'error', 'failed', 'broken', 'expired', 'revoked']);

// one connector's status from the org record: 'connected' | 'problem' | 'needed' (required) | 'optional'
export function connectorStatus(org, id) {
  const raw = org?.connectors?.[id];
  const v = raw && typeof raw === 'object' ? raw.status : raw;
  const word = v === true ? 'connected' : String(v ?? '').toLowerCase();
  if (CONNECTED.has(word)) return 'connected';
  if (PROBLEM.has(word)) return 'problem';
  const spec = CONNECTORS.find((c) => c.id === id);
  return spec?.required === false ? 'optional' : 'needed';
}

export const STATUS_CHIP = Object.freeze({
  connected: { tone: 'ok', text: 'Connected' },
  problem: { tone: 'warn', text: 'Needs a look' },
  needed: { tone: 'red', text: 'Needed' },
  optional: { tone: 'plain', text: 'Not connected, optional' },
});

// ---------- test mode team addresses ----------

const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
export const MAX_TEAM_EMAILS = COHORT_V2.maxTestRecipients;

// Text from the box (commas, spaces or new lines) to a clean list: lower case, no repeats, in order.
export function parseEmails(text) {
  const parts = String(text ?? '')
    .split(/[\s,;]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  const emails = [];
  const bad = [];
  for (const p of parts) {
    const e = p.toLowerCase();
    if (e.length > COHORT_V2.email.max || !EMAIL.test(e)) bad.push(p);
    else if (!emails.includes(e)) emails.push(e);
  }
  const problems = [];
  if (bad.length) problems.push(`Not an email address: ${bad.slice(0, 3).join(', ')}${bad.length > 3 ? ' and more' : ''}.`);
  if (emails.length > MAX_TEAM_EMAILS) problems.push(`At most ${MAX_TEAM_EMAILS} addresses.`);
  return { emails, bad, problems };
}

export const teamEmailsOf = (org) => (Array.isArray(org?.settings?.testTeamEmails) ? org.settings.testTeamEmails.filter((e) => typeof e === 'string') : []);

// ---------- home zone ----------

export function zoneProblem(zone) {
  if (!zone) return 'Choose the home zone.';
  if (!isZone(zone)) return 'That is not a time zone name. Use the Area/City form, for example Europe/London.';
  return null;
}

export const zoneLabel = (zone, now) => (zone && isZone(zone) ? `${zoneAbbr(now, zone)}, ${zone}` : 'Not set yet');

// ---------- who may change what (LOGIC 4.1) ----------
// me: the shell's person { role: 'admin' | 'operator', powers? }, held: the powers in the open cohort (shell powersFor)
export function abilities(me, held = []) {
  const admin = me?.role === 'admin';
  const team = admin || me?.role === 'operator';
  return {
    see: team,
    org: admin, // home zone and the team's test addresses are org level settings
    connectors: admin, // connect or disconnect accounts: admin only, never grantable
    team: admin || held.includes('inviteOperators'),
    cohortSettings: admin || held.includes('settings') || held.includes('automations'),
  };
}

// ---------- the saves (callables; see INTEGRATION-G18.md) ----------

// what goes to the server for each form; the client sends it through api.saveZone / api.saveTeamEmails
export function zoneRequest(zone, before) {
  const p = zoneProblem(zone);
  if (p) return { problem: p };
  if (zone === before) return { same: true };
  return { data: { op: 'homeZone', homeZone: zone, reason: before ? `Home time zone from ${before} to ${zone}` : `Home time zone set to ${zone}` } };
}

export function teamEmailsRequest(text, before = []) {
  const r = parseEmails(text);
  if (r.problems.length) return { problem: r.problems.join(' ') };
  if (JSON.stringify(r.emails) === JSON.stringify(before)) return { same: true, emails: r.emails };
  return { emails: r.emails, data: { op: 'orgSettings', patch: { testTeamEmails: r.emails }, reason: 'Test mode team addresses changed' } };
}

// ---------- demo data (the TEST site only; firebase/functions/src/cohort/demo.js) ----------

// the live site's host names: the Demo data row never shows there (the server refuses on the live project too)
export const LIVE_HOST = { test: (h) => onLiveHost(h) }; // the live hosts: the one list in shared/sites.js
export const isLiveHost = (host) => LIVE_HOST.test(String(host ?? ''));

// demo: what demoDataStatus returned ({ available, loaded, people }) or null. Shown to an admin off the live site only.
export function demoState(demo, { admin = false, host = '' } = {}) {
  if (!admin || isLiveHost(host) || !demo || demo.available !== true) return null;
  const people = Number.isInteger(demo.people) && demo.people > 0 ? demo.people : 0;
  const loaded = demo.loaded === true;
  return {
    loaded,
    people,
    value: loaded ? `Loaded, ${people} ${people === 1 ? 'person' : 'people'}` : 'Not loaded',
    text: loaded
      ? 'Takes out every demo record and leaves the real records as they are.'
      : 'Adds a made-up Demo cohort in week 3, with its people, sessions, requests and Needs you items, so you can try every screen; no email, Slack or calendar call is made.',
  };
}

// ---------- the view model ----------

// email: { mail, mailErr, reminders, remErr, notif, owner, myEmail } (settings-email.js buildEmail), for an admin only
// connect: what connectionsStatus returned (settings-connect.js), for an admin; with it, Google Calendar and Slack take
// their status and account from the stored connection instead of the org record
export function buildSettings({ org = {}, me = null, held = [], now = Date.now(), cohort = null, demo = null, host = '', email = null, connect = null } = {}) {
  const a = abilities(me, held);
  const zone = org.homeZone && isZone(org.homeZone) ? org.homeZone : null;
  const cn = a.connectors ? normConnect(connect) : null;
  const connectors = CONNECTORS.map((c) => {
    const live = connectedStatus(cn, c.id);
    const status = live === undefined ? connectorStatus(org, c.id) : live || (c.required ? 'needed' : 'optional');
    const raw = org.connectors?.[c.id];
    const conn = connectModel(cn, c.id, { admin: a.connectors });
    const info = conn ? { account: conn.account, checkedAt: conn.connectedAt ? Date.parse(conn.connectedAt) : null, note: conn.problem ? 'The Google sign-in expired or was removed. Press Connect again with the cohort account.' : null } : raw && typeof raw === 'object' ? raw : {};
    const checked = info.checkedAt != null && zone ? `${conn ? 'Connected' : 'Checked'} ${formatDateTime(info.checkedAt, zone)}` : null;
    return {
      id: c.id,
      name: c.name,
      what: c.what,
      status,
      chip: STATUS_CHIP[status],
      account: typeof info.account === 'string' ? info.account : null,
      note: typeof info.note === 'string' ? info.note : null,
      checked,
      steps: c.steps,
      connect: conn,
      // the steps stay folded once it works; open when it is needed or failing
      open: a.connectors && (status === 'needed' || status === 'problem'),
    };
  });
  const needed = connectors.filter((c) => c.status === 'needed' || c.status === 'problem').length;
  const emails = teamEmailsOf(org);
  return {
    can: a,
    zone,
    zoneText: zoneLabel(zone, now),
    zoneHint: zone ? 'Team screens, new cohort dates and the Monday email use it. A date already set keeps its moment.' : 'Nothing that needs a date can be set until the home zone is chosen.',
    emails,
    emailsText: emails.join('\n'),
    emailsHint: emails.length
      ? `While a cohort is in test mode, its emails go only to these ${emails.length === 1 ? 'address' : `${emails.length} addresses`}, marked TEST.`
      : 'No address yet. A cohort in test mode with no address sends nothing at all.',
    connectors,
    connect: cn,
    demo: demoState(demo, { admin: a.org, host }),
    // the mail sender, reminders and the instant email switches (admins only, as firestore.rules settings/{doc})
    email: buildEmail(email, { admin: a.org }),
    // a time the person reads: in the home zone when set, else in UTC with its name
    when: (ms) => (Number.isFinite(ms) ? (zone ? formatDateTime(ms, zone) : `${formatDateTime(ms, 'UTC')} UTC`) : ''),
    zoneShort: (tz) => (isZone(tz) ? zoneAbbr(now, tz) : tz),
    neededText: needed ? `${needed} ${needed === 1 ? 'connector needs' : 'connectors need'} you` : 'Everything needed is connected',
    links: [
      a.team && { href: ROUTES.team, title: 'Team', text: 'Operators and the powers each one holds, per cohort.' },
      a.cohortSettings && { href: ROUTES.cohortSetup, title: 'Cohort settings', text: 'Tracks, rules, windows and automations for each cohort.' },
      a.cohortSettings && { href: ROUTES.testMode, title: 'Test mode and dry runs', text: cohort?.name ? `Who gets the emails while ${cohort.name} is in test mode.` : 'Who gets the emails while a cohort is in test mode.' },
    ].filter(Boolean),
    // the calm pass (DECLUTTER.md "Settings"): one row per cohort area, each opening its page in Cohort settings
    areas: a.cohortSettings
      ? [
          { href: ROUTES.section('tracks'), title: 'Tracks', text: 'Each track with its groups and certificate' },
          { href: ROUTES.section('rules'), title: 'Rules', text: 'The numbers, for all tracks or one track' },
          { href: ROUTES.section('windows'), title: 'Windows', text: 'Every window, deadline and reminder' },
          { href: ROUTES.section('automations'), title: 'Automations', text: 'What runs by itself and what asks first' },
        ]
      : [],
  };
}
