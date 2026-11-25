// Report a problem, connector 4 (ENGINEERING-CONNECTORS.md 2.4): the two callables behind the app's /report page and
// the admin Inbox. index.js wires them (the REPORT A PROBLEM block); everything they check is here.
//
//   reportProblem  anyone, signed in or not. The request is checked against contract.js; a filled trap or a send under
//                  3 seconds is told { ok: true, ref: null } and nothing is stored. Then, in ONE transaction, the stored
//                  rate limits (rateLimits/report_*: per network address, per IPv6 /56, per member, and the project's
//                  day cap) and the new submissions/{id} of type 'problem'. Limits in Firestore hold across instances.
//                  App Check is wired (index.js) but not enforced; the stored limits are the real guard.
//   reportFixed    staff who work the Inbox (admins and reviewers, as firestore.rules isStaff). Marks a report Done
//                  with its auditLog entry, and when asked emails the person the team's own words, through the instant
//                  email caps (src/instant.js queueMails: CONFIRM_PER_ADDRESS_DAY per address and day). The browser
//                  calls it only after its 10-second Undo has passed.
//
// No address is stored: each limit document is named by an HMAC of the address key (IPv4, or IPv6 by /64; the wide one
// by /56), with a key the caller passes (index.js derives it from an existing secret). Each document is overwritten in
// place and never deleted (the owner's no-automatic-deletion rule). No mail goes out when a report arrives:
// src/instant.js submissionMails knows no 'problem' type, so onSubmissionCreated queues nothing for it.
import { createHmac } from 'node:crypto';
import { LIMITS, emailOk, validateReport } from './contract.js';
import { LOCAL_APP_ORIGINS, SITES, siteForProject } from '../../shared/sites.js';

export class ReportError extends Error {
  constructor(code, message, details) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

const IST_MS = 5.5 * 3600e3;
const istDay = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);
const B32 = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
const DEV_ORIGINS = ['http://localhost:3000', 'http://localhost:4321', 'http://127.0.0.1:4321'];
const originsOf = (row) => row.hosts.map((h) => `https://${h}`);

/**
 * The origins a report may come from, for a Firebase project: kind 'public' is its row's app and every website host,
 * 'app' the app only. A demo- project (the emulators) adds the local dev servers and every row, so tests can use real
 * addresses. Any other project is in no row and gets [] (no origin is allowed).
 */
export function pageOrigins(project, kind = 'public') {
  const row = siteForProject(project);
  if (row) return kind === 'app' ? [row.appOrigin] : [row.appOrigin, ...originsOf(row)];
  if (/^demo-/.test(String(project || ''))) {
    const all = kind === 'app' ? SITES.map((s) => s.appOrigin) : SITES.flatMap((s) => [s.appOrigin, ...originsOf(s)]);
    return [...new Set([...DEV_ORIGINS, ...LOCAL_APP_ORIGINS, ...all])];
  }
  return [];
}

/** The address that reached Google's front end: the LAST X-Forwarded-For entry (src/analytics.js callerIp explains why). */
export function callerAddress(raw) {
  const h = raw?.headers || {};
  const xff = String((typeof raw?.get === 'function' ? raw.get('x-forwarded-for') : h['x-forwarded-for']) || '');
  const last = xff.split(',').map((x) => x.trim()).filter(Boolean).pop();
  return last || raw?.socket?.remoteAddress || raw?.ip || '';
}

// '2001:db8::1' -> ['2001','0db8','0000',...] (8 groups), or null when it is not IPv6
function v6Groups(ip) {
  const s = String(ip).toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (!s.includes(':') || !/^[0-9a-f:.]+$/.test(s)) return null;
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const part = (x) => (x ? x.split(':') : []);
  const [a, b] = [part(halves[0]), part(halves[1] ?? '')];
  const fill = halves.length === 2 ? 8 - a.length - b.length : 0;
  const g = [...a, ...Array(Math.max(0, fill)).fill('0'), ...b];
  if (g.length !== 8 || g.some((x) => !/^[0-9a-f]{1,4}$/.test(x))) return null;
  return g.map((x) => x.padStart(4, '0'));
}

/** { a, w }: the per-address key (IPv4, or the IPv6 /64) and the wide key (the IPv6 /56, null for IPv4). */
export function addressKeys(ip) {
  const s = String(ip || '').trim();
  const mapped = /^(?:::ffff:)(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(s);
  if (mapped) return { a: mapped[1], w: null };
  const g = v6Groups(s);
  if (!g) return { a: s || 'unknown', w: null };
  return { a: `${g.slice(0, 4).join(':')}::/64`, w: `${g.slice(0, 3).join(':')}:${g[3].slice(0, 2)}00::/56` };
}

const tokenOf = (auth) => auth?.token || {};
const str = (v, n) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');

/**
 * deps: db, FieldValue, key() (the HMAC key), origins (pageOrigins of this project), isAdminCaller(auth),
 * queueMails(db, mails, opts) (src/instant.js), Timestamp, now() (ms), logger.
 */
export function makeReport({ db, FieldValue, Timestamp, key, origins = [], isAdminCaller, queueMails, now = () => Date.now(), logger = console }) {
  const hash = (kind, v) => createHmac('sha256', key()).update(`${kind}:${v}`).digest('hex').slice(0, 32);

  // one limit document: { day, dayCount, winStart, winCount } -> the counts after this call, or a refusal
  const bump = (d, t, day, win, perDay) => {
    const inWin = d && typeof d.winStart === 'number' && t - d.winStart < LIMITS.windowMs;
    const winCount = inWin ? d.winCount || 0 : 0;
    const dayCount = d && d.day === day ? d.dayCount || 0 : 0;
    if ((win && winCount >= win) || dayCount >= perDay) return null;
    return { day, dayCount: dayCount + 1, winStart: inWin ? d.winStart : t, winCount: winCount + 1 };
  };

  async function reportProblem(req) {
    const v = validateReport(req.data, { origins });
    if (!v.ok) throw new ReportError('invalid-argument', 'invalid', { field: v.field });
    const appCheck = req.app ? 'verified' : 'missing';
    if (v.trap) {
      logger.info('report trapped', { appCheck });
      return { ok: true, ref: null };
    }
    const auth = req.auth?.uid ? req.auth : null;
    const keys = addressKeys(callerAddress(req.rawRequest));
    const refs = {
      a: db.doc(`rateLimits/report_a_${hash('a', keys.a)}`),
      w: keys.w ? db.doc(`rateLimits/report_w_${hash('w', keys.w)}`) : null,
      u: auth ? db.doc(`rateLimits/report_u_${auth.uid}`) : null,
      g: db.doc('rateLimits/report_global'),
    };
    const sub = db.collection('submissions').doc();
    const ref = `PRB-${[...createHmac('sha256', 'prb').update(sub.id).digest()].slice(0, 4).map((b) => B32[b % B32.length]).join('')}`;
    const t = now();
    const day = istDay(t);
    const tk = tokenOf(auth);
    const email = auth ? (tk.email_verified === true && emailOk(tk.email) ? tk.email : '') : v.value.email;
    const c = v.value.context || { page: '', device: '', browser: '', viewport: '' };
    await db.runTransaction(async (tx) => {
      const [a, w, u, g] = await Promise.all([refs.a, refs.w, refs.u, refs.g].map((r) => (r ? tx.get(r).then((s) => s.data() || null) : null)));
      const na = bump(a, t, day, LIMITS.perAddressWindow, LIMITS.perAddressDay);
      const nw = refs.w ? bump(w, t, day, LIMITS.perAddressWindow * LIMITS.wideFactor, LIMITS.perAddressDay * LIMITS.wideFactor) : true;
      const nu = refs.u ? bump(u, t, day, 0, LIMITS.perMemberDay) : true;
      if (!na || !nw || !nu) throw new ReportError('resource-exhausted', 'slow-down');
      const gCount = g && g.day === day ? g.count || 0 : 0;
      if (gCount >= LIMITS.globalDay) throw new ReportError('unavailable', 'closed-today');
      tx.set(refs.a, na);
      if (refs.w) tx.set(refs.w, nw);
      if (refs.u) tx.set(refs.u, nu);
      tx.set(refs.g, { day, count: gCount + 1 });
      tx.create(sub, {
        type: 'problem', status: 'new', name: auth ? str(tk.name, 100) : '', email,
        answers: { text: v.value.text, page: c.page, device: c.device, browser: c.browser, viewport: c.viewport },
        page: c.page, ref, ...(auth ? { uid: auth.uid } : {}),
        consents: { privacy: true, at: FieldValue.serverTimestamp() }, createdAt: FieldValue.serverTimestamp(),
      });
    });
    logger.info('report stored', { ref, member: !!auth, appCheck });
    return { ok: true, ref };
  }

  // admins (isAdminCaller), and reviewers as firestore.rules isReviewer: a verified email and the claim or staff role
  async function isStaff(auth) {
    if (!auth?.uid || tokenOf(auth).email_verified !== true) return false;
    if (await isAdminCaller(auth)) return true;
    if (tokenOf(auth).reviewer === true) return true;
    const s = await db.doc(`staff/${auth.uid}`).get();
    return s.exists && s.get('role') === 'reviewer';
  }

  async function reportFixed(req) {
    const auth = req.auth;
    if (!auth?.uid) throw new ReportError('unauthenticated', 'Sign in first.');
    if (!(await isStaff(auth))) throw new ReportError('permission-denied', 'Only the team can mark a report fixed.');
    const d = req.data || {};
    if (typeof d.id !== 'string' || !/^[A-Za-z0-9]{20}$/.test(d.id)) throw new ReportError('invalid-argument', 'invalid', { field: 'id' });
    if (typeof d.email !== 'boolean') throw new ReportError('invalid-argument', 'invalid', { field: 'email' });
    const message = typeof d.message === 'string' ? d.message.replace(/\r\n?/g, '\n').trim() : '';
    if (message.length > LIMITS.text || (d.email && !message)) throw new ReportError('invalid-argument', 'invalid', { field: 'message' });
    const subRef = db.doc(`submissions/${d.id}`);
    const audit = db.collection('auditLog').doc();
    const s = await db.runTransaction(async (tx) => {
      const snap = await tx.get(subRef);
      if (!snap.exists || snap.get('type') !== 'problem') throw new ReportError('not-found', 'No such report.');
      tx.update(subRef, { status: 'done', updatedAt: FieldValue.serverTimestamp(), lastAuditId: audit.id });
      tx.set(audit, { actor: auth.uid, action: 'submission', subId: d.id, to: 'done', note: d.email ? 'fixed, emailed' : 'fixed', at: FieldValue.serverTimestamp() });
      return snap.data();
    });
    let emailed = false;
    let reason = null;
    if (d.email) {
      if (!emailOk(s.email)) reason = 'no email address';
      else {
        const r = await queueMails(db, [{
          id: `sub-${d.id}-fixed`, kind: 'confirmation', lane: 'problem', quota: true, addr: s.email,
          doc: { to: s.email, message: { subject: `About your problem report ${s.ref || ''}`.trim(), text: message }, subId: d.id, kind: 'report-fixed' },
        }], { FieldValue, Timestamp, now: new Date(now()), by: `uid:${auth.uid}` });
        emailed = r.queued.length === 1;
        reason = r.skipped[0]?.reason || null;
      }
    }
    logger.info('report fixed', { subId: d.id, by: auth.uid, emailed, reason });
    return { ok: true, emailed, reason };
  }

  return { reportProblem, reportFixed };
}
