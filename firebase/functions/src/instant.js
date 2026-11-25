// Instant emails (feature #16): within a minute of a new application or form submission, a confirmation to the
// person and a short notice to the team (OWNER_EMAIL), both as mail documents for the sendMail function (src/mailer.js).
//
//   applications/{id}  (index.js applicationEmails)  -> mail/app-<id>-received (template 'received')
//                                                       mail/app-<id>-team     (template 'form-new')
//   submissions/{id}   (index.js onSubmissionCreated) -> mail/sub-<id>-received (template 'form-received-<type>')
//                                                       mail/sub-<id>-team     (template 'form-new')
//
// Never twice: fixed ids, created inside a transaction that fails if the document exists (triggers are at least once).
// Privacy: the team notice carries the name, the email, a few short facts and ONE excerpt of at most 200 characters,
// never all answers (copies in mailboxes are hard to delete). Mail documents carry expireAt (30 days, TTL policy).
//
// Abuse (red team B1 to B5, A2, A3, A5, A11; v2.10 Y1 to Y5). Anyone can submit a public form with any address, so:
//   - a confirmation never echoes what the person typed beyond a safe first name (safeFirstName: letters, a hyphen or an
//     apostrophe, at most 40 characters, else 'there'), and never a summary of the message: it says we have it, the
//     reference and what happens next. The advising letter echoes only the track, from a fixed list.
//   - the team notice keeps the content but defused (defang): links and bare domains lose their dots ('evil[.]example'),
//     'http' becomes 'hxxp', invisible characters go. Its subject is the form type only, never the typed name.
//   - caps per India day in mailQuota/{day} (a hash per address or person, never the address): form confirmations 3 per
//     address and CONFIRM_PER_TYPE_DAY per form type; team notices TEAM_PER_TYPE_DAY per form type; application
//     confirmations APP_CONFIRM_PER_PERSON_DAY per person (uid), APP_CONFIRM_PER_COHORT_DAY per person and cohort, and
//     APP_CONFIRM_PER_DAY in all; application team notices APP_TEAM_PER_DAY. So spam on one form type cannot starve
//     another, or applications. The mail sender adds lanes and a priority reserve on top (src/mailer.js, MAIL_LANES).
//   - replyTo on a team notice only when the address is plain after normalisation (replyAddress); else none.
//   - the address key is normalised (capAddress): lower case, RFC 5322 comments and quotes removed, invisible characters
//     removed, the domain NFKC and punycode, +tags dropped, Gmail dots dropped. The rules and the schema also refuse such
//     addresses outright (emailCharsRe, PATTERNS.EMAIL_CHARS); this is the second line.
// Switches: settings/notifications { confirmations: bool, teamNotices: bool }. Missing means on.

import { createHash } from 'node:crypto';
import { domainToASCII } from 'node:url';
import {
  OWNER_EMAIL, adminPage, ACCOUNT_URL, MAIL_DAYS, CONFIRM_PER_ADDRESS_DAY, CONFIRM_PER_TYPE_DAY, TEAM_PER_TYPE_DAY,
  APP_CONFIRM_PER_PERSON_DAY, APP_CONFIRM_PER_COHORT_DAY, APP_CONFIRM_PER_DAY, APP_TEAM_PER_DAY, istDay, istShort,
} from './config.js';
import { teamRecipients } from './owners.js';
import { PATTERNS } from '../shared/schemas/limits.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const toDate = (v) => (v && typeof v.toDate === 'function' ? v.toDate() : v instanceof Date ? v : null);
// Invisible and direction characters: format characters (soft hyphen, zero widths, bidi controls, tag characters, BOM)
// and the fillers and variation selectors that render as nothing.
const INVISIBLE = /[\p{Cf}\u034F\u115F\u1160\u17B4\u17B5\u180B-\u180F\u3164\uFE00-\uFE0F\uFFA0\u{E0100}-\u{E01EF}]/gu;
export const stripInvisible = (s) => String(s ?? '').replace(INVISIBLE, '');
const str = (v, n) => (typeof v === 'string' ? stripInvisible(v).replace(/\s+/g, ' ').trim().slice(0, n) : '');
const EMAIL_RE = new RegExp(PATTERNS.EMAIL);
const EMAIL_CHARS = new RegExp(PATTERNS.EMAIL_CHARS);
// The same two checks as the rules (emailRe and emailCharsRe): a plain address, plain ASCII, no comments.
export const validEmail = (e) => typeof e === 'string' && e.length <= 254 && EMAIL_RE.test(e) && EMAIL_CHARS.test(e);
// The address a team notice may carry as replyTo (A11): only one that is still the same plain address after removing
// invisible characters, NFKC and trimming, and that passes validEmail. Anything else: no replyTo at all.
export function replyAddress(e) {
  if (typeof e !== 'string') return null;
  const n = stripInvisible(e).normalize('NFKC').trim();
  return n === e && validEmail(n) ? n : null;
}

// ---------- text from the public ----------

// Anything that a mail app could turn into a link or a call: a scheme, www., a word.word domain, a phone-like number run.
const SCHEME = /\S*(https?:\/\/|www\.|[a-z][a-z0-9+.-]*:\/\/)\S*/gi;
const DOMAIN = /\S*[\p{L}\p{N}-]+(\.|\[\.\]|\(\.\)|\s\[dot\]\s)[\p{L}]{2,}\S*/giu;
const NUMBERS = /\+?\d[\d\s().-]{5,}\d/g;
// Text that goes back to an address nobody has verified: no markup, no links, no domains, no numbers worth calling.
// (v2.10: confirmations no longer echo any free text; this stays for anything that ever needs a short safe echo.)
export function safeText(v, n) {
  const s = str(v, 2000).replace(/[<>]/g, '').replace(SCHEME, '[link]').replace(DOMAIN, '[link]').replace(NUMBERS, '[number]');
  if (s.length <= n) return s;
  return s.slice(0, n - 3).replace(/\s+\S*$/, '') + '...';
}
// Text for the team: readable, but no live links (A11). Dots in anything that looks like a domain become '[.]', schemes
// become hxxp, '@' in a handle stays (the team needs addresses). Markup brackets go; invisible characters go.
export function defang(v, n) {
  let s = str(v, 2000).replace(/[<>]/g, '')
    .replace(/\bhttp(s?):\/\//gi, 'hxxp$1://')
    .replace(/\bwww\./gi, 'www[.]')
    .replace(/\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b/g, '$1[.]$2[.]$3[.]$4')
    .replace(/([\p{L}\p{N}-])\.(?=[\p{L}\p{N}-]*\p{L})/gu, '$1[.]');
  if (s.length > n) s = s.slice(0, n - 3).replace(/\s+\S*$/, '') + '...';
  return s;
}
// The only part of a name echoed to an unverified address: the first word, if it is a plain name. Letters (any script),
// with at most two hyphens or apostrophes inside, at most 40 characters. Anything else (digits, dots, a domain, a colon,
// 'Google' looks fine but 'Refund-desk-at-paypa1' does not): 'there'.
const NAME_RE = /^[\p{L}\p{M}]+(?:['\u2019-][\p{L}\p{M}]+){0,2}$/u;
export function firstName(name) {
  const f = str(typeof name === 'string' ? name.normalize('NFKC') : '', 100).split(' ')[0];
  return f && f.length <= 40 && NAME_RE.test(f) ? f : 'there';
}
export { firstName as safeFirstName };
// ', Asha' for "Thank you, Asha.", or '' so an unsafe name reads "Thank you." rather than "Thank you, there."
export const nameComma = (name) => { const f = firstName(name); return f === 'there' ? '' : `, ${f}`; };
// The full name, for the team only: defused, never 'Someone' (the team needs to know who wrote).
export function fullName(name) {
  return defang(name, 100) || 'Someone';
}

// 'ADV-4K7Q' from a document id, when the form did not send its own reference.
const B32 = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
export function refFor(prefix, id) {
  const h = createHash('sha256').update(String(id)).digest();
  return `${prefix}-${[0, 1, 2, 3].map((i) => B32[h[i] % B32.length]).join('')}`;
}
// The per-address cap key (THREAT_MODEL.md F3, red team B1): one mailbox, however the address is written.
//   invisible characters removed (soft hyphens, zero widths, bidi controls, tags) and the whole address NFKC
//   RFC 5322 comments '(...)' removed (nested too) and quotes removed: nodemailer drops both and sends to the same box
//   lower case; the domain to punycode (domainToASCII), its trailing dots dropped
//   a +tag in the local part dropped for every domain; for gmail.com and googlemail.com (one domain) the dots too
// Only the key is normalised: the confirmation goes to the address as stored (which the rules now keep plain).
const GMAIL = new Set(['gmail.com', 'googlemail.com']);
export function capAddress(email) {
  let s = stripInvisible(String(email ?? '')).normalize('NFKC').trim();
  for (let i = 0; i < 10 && /\([^()]*\)/.test(s); i++) s = s.replace(/\([^()]*\)/g, '');
  s = s.replace(/["\s]/g, '').toLowerCase();
  const at = s.lastIndexOf('@');
  if (at < 1) return s;
  let local = s.slice(0, at), domain = s.slice(at + 1).replace(/\.+$/, '');
  domain = domainToASCII(domain) || domain;
  const plus = local.indexOf('+');
  if (plus > 0) local = local.slice(0, plus);
  if (GMAIL.has(domain)) { domain = 'gmail.com'; local = local.replace(/\./g, '') || local; }
  return `${local}@${domain}`;
}
export const addrKey = (email) => createHash('sha256').update(capAddress(email)).digest('hex').slice(0, 16);
const uidKey = (uid) => createHash('sha256').update(`uid:${String(uid ?? '')}`).digest('hex').slice(0, 16);
const cohortKey = (uid, cohort) => createHash('sha256').update(`uc:${String(uid ?? '')}:${String(cohort ?? '')}`).digest('hex').slice(0, 16);

// ---------- form types: what the emails say per type ----------
// facts: [label, answers key]; excerpt: the one answer the team sees (defused). Confirmations echo nothing typed.
const TRACKS = { Technical: 'Technical AI safety', Governance: 'AI governance', 'Not sure yet': 'Not sure yet' };
const APP_TRACKS = ['Technical AI Safety', 'AI Governance', 'Not sure yet'];   // apply.py, the form's options
const HUB_NAMES = { nita: 'AI Safety NITA', delhi: 'the Delhi AI Alignment and Safety Collective', bengaluru: 'AI Safety India Bengaluru' };
export const TYPES = {
  advising:  { prefix: 'ADV', label: 'advising request', template: 'form-received-advising',
               facts: [['Based in', 'basedIn'], ['Stage', 'stage'], ['Side', 'side']], excerpt: ['Where are you stuck?', 'stuck'],
               // v2 letter with the booking link. v2.10: only the track, from the fixed list, is echoed; never their words
               letter: (a) => { const track = TRACKS[str(a.side, 50)] || ''; return { track, any_sent: !!track }; } },
  volunteer: { prefix: 'VOL', label: 'volunteer application', template: 'form-received-volunteer',
               facts: [['City', 'city'], ['Role', 'role'], ['Hours a week', 'hours']], excerpt: ['Background', 'background'] },
  project:   { prefix: 'PRJ', label: 'project proposal', template: 'form-received-project',
               facts: [['Title', 'title'], ['Kind', 'kind'], ['Affiliation', 'affiliation']], excerpt: ['The question', 'question'] },
  org:       { prefix: 'ORG', label: 'organisation', template: 'form-received-org',
               facts: [['Organisation', 'orgName'], ['Kind', 'kind'], ['City', 'city']], excerpt: ['In one line', 'oneLine'] },
  // the last four Airtable forms, now ours (src/pages/forms.py)
  contact:      { prefix: 'CON', label: 'contact message', template: 'form-received-contact',
                  facts: [['Role', 'role'], ['Wants to', 'topic']], excerpt: ['What brought them here', 'message'] },
  'hub-join':   { prefix: 'HUB', label: 'hub join request', template: 'form-received-hub-join',
                  facts: [['Hub', 'hub'], ['From', 'affiliation'], ['Role', 'stage'], ['Looking for', 'looking']], excerpt: ['Why AI safety?', 'why'],
                  letter: (a) => ({ hub_name: HUB_NAMES[str(a.hub, 20)] || 'the hub' }) },
  'group-docs': { prefix: 'DOC', label: 'session docs request', template: 'form-received-group-docs',
                  facts: [['Group', 'group'], ['City', 'city'], ['Docs', 'docs']], excerpt: ['Session docs', 'docs'] },
  'uni-group':  { prefix: 'UNI', label: 'university group application', template: 'form-received-uni-group',
                  facts: [['University', 'university'], ['City', 'city']], excerpt: ['The plan', 'plan'] },
};

const factRows = (pairs) => pairs.filter(([, v]) => v).map(([label, value], i) => ({ label, value, first: i === 0 }));
const expire = (now, Timestamp) => Timestamp.fromMillis(now.getTime() + MAIL_DAYS * DAY_MS);

// ---------- the two pure builders ----------

// applications/{id} -> [{ id, kind, lane, quota, doc }]
// team: where the team notice goes (src/owners.js teamRecipients; OWNER_EMAIL while OWNER_FROM_STAFF is false).
export function applicationMails(id, a, cohort = {}, now = new Date(), team = OWNER_EMAIL) {
  const out = [];
  if (!a || typeof a !== 'object') return out;
  const at = toDate(a.submittedAt) || now;
  const typedTrack = str(a.trackInterest, 100);
  const track = APP_TRACKS.includes(typedTrack) ? typedTrack : 'the programme';   // only a value of the form, never free text
  const cohortName = str(cohort.name, 100) || str(a.cohortId, 100);
  const closes = toDate(cohort.closesAt);
  const decision = str(cohort.decisionDate, 60)
    || (closes ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long' })
      .format(new Date(closes.getTime() + 14 * DAY_MS)).replace(',', '') : 'the date on the programme page');
  const ref = refFor('APP', id);
  if (validEmail(a.email)) {
    out.push({ id: `app-${id}-received`, kind: 'confirmation', lane: 'application', quota: true, uid: a.userId, cohort: a.cohortId, doc: {
      to: a.email,
      template: { name: 'received', data: { first_name: firstName(a.name), name_comma: nameComma(a.name), track, cohort: cohortName, decision_date: decision, action_url: ACCOUNT_URL } },
      appId: id, kind: 'app-received' } });
  }
  out.push({ id: `app-${id}-team`, kind: 'team', lane: 'application', quota: true, doc: {
    to: team, ...(replyAddress(a.email) ? { replyTo: replyAddress(a.email) } : {}),
    template: { name: 'form-new', data: {
      type_label: 'application', headline: 'New application.', name: fullName(a.name), first_name: firstName(a.name),
      received_at: istShort(at), ref,
      facts: factRows([['Email', validEmail(a.email) ? a.email : ''], ['Based in', defang(a.location, 80)], ['Stage', defang(a.careerStage, 60)],
        ['Track', defang(typedTrack, 100) || track], ['Applying as', defang(a.applyingAs, 40)], ['Reference', ref]]),
      excerpt_label: 'Why now?', excerpt: defang(a.whyNow, 200),
      action_label: 'Open in Admin', full_in: 'Admin', action_url: adminPage('applications'),
      preview: [defang(a.careerStage, 60), track].filter(Boolean).join(', ') + '.',
    } },
    appId: id, kind: 'app-team' } });
  return out;
}

// submissions/{id} -> [{ id, kind, lane, quota, doc }]
export function submissionMails(id, s, now = new Date(), team = OWNER_EMAIL) {
  const T = s && TYPES[s.type];
  if (!T) return [];
  const ans = s.answers && typeof s.answers === 'object' ? s.answers : {};
  const at = toDate(s.createdAt) || now;
  const ref = typeof s.ref === 'string' && new RegExp(`^${T.prefix}-[A-Z0-9]{4}$`).test(s.ref) ? s.ref : refFor(T.prefix, id);
  const out = [];
  if (validEmail(s.email)) {
    // "We received your message", the reference and the next steps (the template); nothing they typed but a safe first name
    out.push({ id: `sub-${id}-received`, kind: 'confirmation', lane: s.type, quota: true, addr: s.email, doc: {
      to: s.email,
      template: { name: T.template, data: { first_name: firstName(s.name), name_comma: nameComma(s.name), type_label: T.label, ref, ...(T.letter ? T.letter(ans) : {}) } },
      kind: `form-received-${s.type}` } });
  }
  out.push({ id: `sub-${id}-team`, kind: 'team', lane: s.type, quota: true, doc: {
    to: team, ...(replyAddress(s.email) ? { replyTo: replyAddress(s.email) } : {}),
    template: { name: 'form-new', data: {
      type_label: T.label, headline: `New ${T.label}.`, name: fullName(s.name), first_name: firstName(s.name), received_at: istShort(at), ref,
      facts: factRows([['Email', validEmail(s.email) ? s.email : ''], ...T.facts.map(([l, k]) => [l, defang(ans[k], 80)]), ['Reference', ref]]),
      excerpt_label: T.excerpt[0], excerpt: defang(ans[T.excerpt[1]], 200),
      action_label: 'Open in Inbox', full_in: 'the Inbox', action_url: `${adminPage('inbox')}#f/${s.type}`,
      preview: T.facts.map(([, k]) => defang(ans[k], 40)).filter(Boolean).slice(0, 2).join(', ') + '.',
    } },
    kind: `form-new-${s.type}` } });
  return out;
}

// ---------- queueing ----------

export async function loadSwitches(db) {
  const d = (await db.doc('settings/notifications').get()).data() || {};
  return { confirmations: d.confirmations !== false, teamNotices: d.teamNotices !== false };
}

// The caps for one mail, from today's mailQuota document q. Returns [reason | null, the counter updates].
//   q.byType[<form type>|'application'] = { confirmations, team }; q.byAddr[hash] (forms); q.byUid[hash] and
//   q.byCohort[hash of uid and cohort] (applications)
export function capCheck(m, q) {
  const lane = m.lane || 'other';
  const t = ((q.byType || {})[lane]) || {};
  const app = lane === 'application';
  if (m.kind === 'team') {
    const cap = app ? APP_TEAM_PER_DAY : TEAM_PER_TYPE_DAY;
    if ((t.team || 0) >= cap) return [`team notice cap of ${cap} for ${lane} reached`, null];
    return [null, { byType: { [lane]: { team: 1 } } }];
  }
  if (m.kind === 'confirmation') {
    const cap = app ? APP_CONFIRM_PER_DAY : CONFIRM_PER_TYPE_DAY;
    if ((t.confirmations || 0) >= cap) return [`confirmation cap of ${cap} for ${lane} reached`, null];
    if (app) {
      const k = uidKey(m.uid), c = cohortKey(m.uid, m.cohort);
      if (((q.byUid || {})[k] || 0) >= APP_CONFIRM_PER_PERSON_DAY) return [`more than ${APP_CONFIRM_PER_PERSON_DAY} application confirmations to one person today`, null];
      if (((q.byCohort || {})[c] || 0) >= APP_CONFIRM_PER_COHORT_DAY) return [`more than ${APP_CONFIRM_PER_COHORT_DAY} application confirmations to one person for one cohort today`, null];
      return [null, { byType: { [lane]: { confirmations: 1 } }, byUid: { [k]: 1 }, byCohort: { [c]: 1 } }];
    }
    const k = addrKey(m.addr);
    if (((q.byAddr || {})[k] || 0) >= CONFIRM_PER_ADDRESS_DAY) return [`more than ${CONFIRM_PER_ADDRESS_DAY} confirmations to one address today`, null];
    return [null, { byType: { [lane]: { confirmations: 1 } }, byAddr: { [k]: 1 } }];
  }
  return [null, {}];
}
// { byType: { contact: { team: 1 } } } -> the same shape with FieldValue.increment(n) leaves
const increments = (o, FieldValue) => Object.fromEntries(Object.entries(o).map(([k, v]) =>
  [k, v && typeof v === 'object' ? increments(v, FieldValue) : FieldValue.increment(v)]));

// Writes each mail once. Returns { queued: [ids], skipped: [{id, reason}] }.
export async function queueMails(db, mails, { FieldValue, Timestamp, now = new Date(), by }) {
  const sw = await loadSwitches(db);
  const day = istDay(now);
  const qref = db.doc(`mailQuota/${day}`);
  const queued = [], skipped = [];
  for (const m of mails) {
    if (m.kind === 'team' && !sw.teamNotices) { skipped.push({ id: m.id, reason: 'team notices are off' }); continue; }
    if (m.kind === 'confirmation' && !sw.confirmations) { skipped.push({ id: m.id, reason: 'confirmations are off' }); continue; }
    const mref = db.collection('mail').doc(m.id);
    const r = await db.runTransaction(async (tx) => {
      const [mail, quota] = await Promise.all([tx.get(mref), m.quota ? tx.get(qref) : null]);
      if (mail.exists) return 'already queued';
      let upd = {};
      if (m.quota) {
        const [reason, u] = capCheck(m, (quota && quota.data()) || {});
        if (reason) return reason;
        upd = u;
      }
      if (Object.keys(upd).length) tx.set(qref, { ...increments(upd, FieldValue), date: day, expireAt: Timestamp.fromMillis(now.getTime() + 2 * DAY_MS) }, { merge: true });
      tx.create(mref, { ...m.doc, createdBy: by, createdAt: FieldValue.serverTimestamp(), expireAt: expire(now, Timestamp) });
      return 'queued';
    });
    if (r === 'queued') queued.push(m.id); else skipped.push({ id: m.id, reason: r });
  }
  return { queued, skipped };
}

export async function onNewApplication(db, id, { FieldValue, Timestamp, now = new Date() }) {
  const snap = await db.collection('applications').doc(id).get();
  if (!snap.exists) return { queued: [], skipped: [{ id, reason: 'application gone' }] };
  const a = snap.data();
  const c = a.cohortId ? (await db.collection('cohorts').doc(String(a.cohortId)).get()).data() : null;
  return queueMails(db, applicationMails(id, a, c || {}, now, await teamRecipients(db)), { FieldValue, Timestamp, now, by: 'function:applicationEmails' });
}

export async function onNewSubmission(db, id, { FieldValue, Timestamp, now = new Date() }) {
  const snap = await db.collection('submissions').doc(id).get();
  if (!snap.exists) return { queued: [], skipped: [{ id, reason: 'submission gone' }] };
  return queueMails(db, submissionMails(id, snap.data(), now, await teamRecipients(db)), { FieldValue, Timestamp, now, by: 'function:onSubmissionCreated' });
}
