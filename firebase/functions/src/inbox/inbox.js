// The admin mailbox: real email in the admin's Inbox (docs/build/ADMIN-MAIL-PLAN.md is the plan and the contract).
//
//   adminMail   one callable with an `action`: status, list, read, flags, move, attachment, send, access, setAccess.
//
// It reads the same Hostinger mailbox the mail sender (src/mailer.js) sends from, with the login saved in private/mail.
// Each call that needs the mailbox connects to imap.hostinger.com:993, does its work and closes; nothing stays open
// between calls. The mailbox is the source of truth. Firestore only holds a light cache of headers:
//
//   mailCache/{inbox|sent|archive|trash}  { folder, v, total, unread, syncedAt, more, items: [ up to 300 headers ] }
//   private/mailAccess                    { operators: { <uid>: { read: true, send: bool, by, at } } }: who else may open it
//   rateLimits/mail_u_{uid}               call and send counts per person
//
// firestore.rules deny every browser on all three. No mail body, attachment or password is ever stored by this code.
// Never logged: subjects, addresses, bodies, file names, the password. Only actions, folder keys, counts and codes.
import { createHash, randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import { decryptPassword, transportOptions, validEmail, plainError, reservePriority, MAIL_DAILY_CAP, DEFAULT_FROM_NAME } from '../mailer.js';
import { strongSignIn } from '../signin.js';
import { istDay, istShort } from '../config.js';
import { resolvePublic } from './netguard.js';
import { cleanBody, safePage, textOf, textToHtml, escapeHtml } from './html.js';
import { IMAP_HOST, SMTP_HOST, FOLDER_KEYS, FOLDER_LABELS, imapOptions, findFolders, readFolder, fetchHead, partBytes, setFlags,
  presentUids, openFolder, validityOf, oneLine } from './imap.js';

export class InboxError extends Error {
  constructor(code, reason, message, details = {}) {
    super(message);
    this.code = code;
    this.details = { reason, ...details };
  }
}

export const LIMITS = Object.freeze({
  callsPerMinute: 60, sendsPerHour: 30, sendsPerDay: 100,
  syncEveryMs: 15_000, cached: 300, olderPage: 100, snippetsPerSync: 100,
  readUids: 10, changeUids: 50,
  textChars: 200_000, textBytes: 400_000, htmlBytes: 500_000, inlineBytes: 2 * 1024 * 1024, inlineEach: 1024 * 1024, inlineCall: 4 * 1024 * 1024,
  cacheBytes: 700_000, sentSnippets: 30, subjectChars: 200,
  attachmentBytes: 5 * 1024 * 1024, forwardBytes: 5 * 1024 * 1024,
  replyChars: 20_000, recipients: 10, operators: 20,
});

// What a downloaded attachment may call itself. Everything else, and every HTML, SVG or script file, is a plain download.
const SAFE_TYPES = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'text/plain', 'text/csv',
  'application/zip', 'application/msword', 'application/vnd.ms-excel', 'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/vnd.oasis.opendocument.text',
  'application/vnd.oasis.opendocument.spreadsheet', 'application/vnd.oasis.opendocument.presentation']);
export const safeType = (t) => (SAFE_TYPES.has(String(t || '').toLowerCase()) ? String(t).toLowerCase() : 'application/octet-stream');
// No path, no control characters, and no direction marks (they can make "gpj.exe" read as "exe.jpg").
const MARKS = new RegExp('[' + '\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069' + ']', 'g');
export const safeName = (n) => oneLine(String(n ?? '').replace(MARKS, '').replace(/[\\/:*?"<>|]+/g, '_'), 120).replace(/^\.+/, '') || 'attachment';

const ACTIONS = ['status', 'list', 'read', 'flags', 'move', 'attachment', 'send', 'access', 'setAccess'];
const WITH_SENT = ['inbox', 'archive'];   // folders whose conversations also show the team's own replies from Sent
const MOVES = { inbox: ['archive', 'trash'], archive: ['inbox', 'trash'], trash: ['inbox'], sent: ['trash'] };
const CACHE = (key) => `mailCache/${key}`;
const ACCESS = 'private/mailAccess';
const toDate = (v) => (v && typeof v.toDate === 'function' ? v.toDate() : v instanceof Date ? v : v ? new Date(v) : null);
const iso = (v) => { const d = toDate(v); return d && Number.isFinite(d.getTime()) ? d.toISOString() : null; };
const hash8 = (s) => createHash('sha256').update(String(s)).digest('hex').slice(0, 8);
const bad = (field) => new InboxError('invalid-argument', 'BAD_REQUEST', 'That request is not complete. Reload the page and try again.', { field });
const uidOk = (u) => Number.isInteger(u) && u > 0 && u < 4294967296;

// The default way to build a raw email: nodemailer writes it into a buffer instead of sending it.
const defaultCompose = async (opts) => (await nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' }).sendMail(opts)).message;

// ---------- conversations ----------

// Groups cached headers into conversations by their message ids (Message-ID, In-Reply-To, References), inside one
// folder. sent: the cached headers of the Sent folder; a sent message that belongs to one of these conversations (the
// team's own reply) is counted in it and named in sentUids, so the reader can show it in place. A sent message that
// belongs to none of them is left out. Returns the list rows of the contract, newest conversation first.
// Two messages are one conversation only when they share a message id AND the same subject (Re: and Fwd: aside). An
// email that names the ids of other conversations, or reuses one, can not pull them together or sit on top of them.
const topic = (subject) => { let t = String(subject || '').toLowerCase(); for (let i = 0; i < 10; i++) { const m = /^\s*(?:re|fwd?|fw)\s*:/.exec(t); if (!m) break; t = t.slice(m[0].length); } return t.replace(/\s+/g, ' ').trim().slice(0, 200); };
export function threadsOf(items, sent = []) {
  const parent = new Map();
  const find = (x) => { let r = x; while (parent.get(r) !== r) r = parent.get(r); let c = x; while (parent.get(c) !== r) { const n = parent.get(c); parent.set(c, r); c = n; } return r; };
  const add = (x) => { if (!parent.has(x)) parent.set(x, x); };
  const join = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); };
  for (const it of items) {
    const self = `u${it.uid}`;
    add(self);
    for (const id of [it.m, ...(it.r || [])]) if (id) { const k = `i${id}|${topic(it.subject)}`; add(k); join(self, k); }
  }
  for (const it of sent) {
    const self = `s${it.uid}`;
    add(self);
    for (const id of [it.m, ...(it.r || [])]) if (id) { const k = `i${id}|${topic(it.subject)}`; add(k); join(self, k); }
  }
  const groups = new Map(), replies = new Map();
  for (const it of items) {
    const root = find(`u${it.uid}`);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(it);
  }
  for (const it of sent) {
    const root = find(`s${it.uid}`);
    if (!groups.has(root)) continue;
    if (!replies.has(root)) replies.set(root, []);
    replies.get(root).push(it);
  }
  const threads = [];
  for (const [root, list] of groups) {
    const ours = (replies.get(root) || []).sort((a, b) => (b.date - a.date) || (b.uid - a.uid)).slice(0, 50);
    list.sort((a, b) => (b.date - a.date) || (b.uid - a.uid));
    const newest = list[0], oldest = list[list.length - 1];
    const names = [];
    for (const it of list) { const n = it.from?.name || it.from?.address || ''; if (n && !names.includes(n) && names.length < 4) names.push(n); }
    threads.push({
      id: `t_${hash8(oldest.m || `uid:${oldest.uid}`)}`,
      subject: newest.subject || '', from: newest.from || { name: '', address: '' }, people: names,
      date: new Date(newest.date || 0).toISOString(), snippet: newest.snippet || '',
      unread: list.some((it) => !it.seen), flagged: list.some((it) => it.flagged), answered: newest.answered === true,
      hasAttachment: list.some((it) => it.att), count: list.length + ours.length, uids: list.map((it) => it.uid),
      sentUids: ours.map((it) => it.uid),
    });
  }
  return threads.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.uids[0] - a.uids[0]));
}

// ---------- the reply and the forward ----------

const rePrefix = (subject, mode) => {
  const s = oneLine(subject, 250);
  if (mode === 'forward') return /^(fwd?|fw):/i.test(s) ? s : `Fwd: ${s}`;
  return /^re:/i.test(s) ? s : `Re: ${s}`;
};
const who = (p) => (p?.name ? `${p.name} <${p.address}>` : p?.address || '');

// Who a reply goes to: the original Reply-To, else From; reply all adds the original To and Cc, without our own address.
export function replyRecipients(head, mode, self) {
  const me = String(self || '').toLowerCase();
  const uniq = (list) => [...new Set(list.map((a) => String(a?.address || '').toLowerCase()).filter((a) => a && a !== me && validEmail(a)))];
  const to = uniq(head.replyTo.length ? head.replyTo : [head.from]);
  if (mode !== 'replyAll') return { to, cc: [] };
  const cc = uniq([...head.to, ...head.cc]).filter((a) => !to.includes(a));
  return { to, cc };
}

// The text and HTML of the outgoing email: what was typed, then the original below it.
export function outgoingBody({ mode, text, head, origText, origHtml }) {
  const when = head.date ? istShort(new Date(head.date)) : '';
  const typed = String(text).replace(/\r\n?/g, '\n');
  const quoteText = String(origText || '').slice(0, 100_000);
  const lead = mode === 'forward'
    ? ['---------- Forwarded message ----------', `From: ${who(head.from)}`, when ? `Date: ${when}` : '', `Subject: ${head.subject}`, head.to.length ? `To: ${head.to.map(who).join(', ')}` : ''].filter(Boolean)
    : [`On ${when}, ${who(head.from)} wrote:`];
  const plain = mode === 'forward'
    ? `${typed}\n\n${lead.join('\n')}\n\n${quoteText}`
    : `${typed}\n\n${lead[0]}\n${quoteText.split('\n').map((l) => `> ${l}`).join('\n')}`;
  const quoted = origHtml || textToHtml(quoteText);
  const html = `<div>${textToHtml(typed)}</div><br><div>${lead.map(escapeHtml).join('<br>')}</div>`
    + `<blockquote type="cite" style="margin:8px 0 0;padding-left:12px;border-left:2px solid #cccccc">${quoted}</blockquote>`;
  return { text: plain, html };
}

// ---------- the callable ----------

// deps: db, isAdminCaller(auth), isOwner(auth) (the mail owner test of src/mailer.js), secret() (MAIL_KEY),
// createImap(options) (the IMAP library's client), createTransport (nodemailer's), and for tests: lookup, compose, now.
export function makeInbox({ db, isAdminCaller, isOwner, secret, createImap, createTransport, lookup, compose = defaultCompose,
  logger = console, now = () => Date.now(), operatorsOn = true }) {

  // ----- who is asking -----

  // { read, send, grant }. Owners and admins: everything (grant: the owner only, with a recent strong sign-in).
  // An operator: only when the owner has put them on the list in private/mailAccess.
  async function accessOf(auth) {
    if (await isAdminCaller(auth)) return { read: true, send: true, grant: await isOwner(auth) };
    if (!operatorsOn || auth.token?.email_verified !== true || !strongSignIn(auth)) return { read: false, send: false, grant: false };
    const [staff, acc] = await Promise.all([db.doc(`staff/${auth.uid}`).get(), db.doc(ACCESS).get()]);
    if (!staff.exists || staff.get('role') !== 'operator') return { read: false, send: false, grant: false };
    const mine = acc.exists ? (acc.data().operators || {})[auth.uid] : null;
    return { read: mine?.read === true, send: mine?.read === true && mine?.send === true, grant: false };
  }

  // ----- limits, kept in Firestore so they hold across instances -----

  async function countCall(uid, isSend) {
    const t = now();
    const minute = Math.floor(t / 60_000), hour = Math.floor(t / 3_600_000), day = istDay(new Date(t));
    const ref = db.doc(`rateLimits/mail_u_${String(uid).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 128)}`);
    const r = await db.runTransaction(async (tx) => {
      const cur = (await tx.get(ref)).data() || {};
      const calls = cur.minute === minute ? cur.calls || 0 : 0;
      const hourSends = cur.hour === hour ? cur.hourSends || 0 : 0;
      const daySends = cur.day === day ? cur.daySends || 0 : 0;
      if (calls + 1 > LIMITS.callsPerMinute) return { slow: 60 - Math.floor((t % 60_000) / 1000) };
      if (isSend && hourSends + 1 > LIMITS.sendsPerHour) return { slow: 3600 - Math.floor((t % 3_600_000) / 1000) };
      if (isSend && daySends + 1 > LIMITS.sendsPerDay) return { daily: true };
      tx.set(ref, { minute, calls: calls + 1, hour, hourSends: hourSends + (isSend ? 1 : 0), day, daySends: daySends + (isSend ? 1 : 0), updatedAt: new Date(t) });
      return {};
    }, { maxAttempts: 10 });
    if (r.slow) throw new InboxError('resource-exhausted', 'SLOW_DOWN', 'Too many requests. Wait a moment and try again.', { retryAfter: r.slow });
    if (r.daily) throw new InboxError('resource-exhausted', 'DAILY_LIMIT', 'You have reached today\'s limit for emails sent from the Inbox.');
  }

  // ----- the saved login -----

  // { cfg, password } or the reason it cannot be used: NOT_SET_UP, NOT_HOSTINGER, NEEDS_PASSWORD.
  async function loadLogin() {
    const snap = await db.doc('private/mail').get();
    if (!snap.exists) return { reason: 'NOT_SET_UP' };
    const cfg = snap.data();
    // The saved password only ever goes to the server it was saved and checked for (mailer.js F1), so reading is on
    // only for Hostinger's own sending server, whose reading server is fixed in imap.js.
    if (String(cfg.host || '').toLowerCase() !== SMTP_HOST) return { reason: 'NOT_HOSTINGER', cfg };
    try { return { cfg, password: decryptPassword(cfg.password, secret(), cfg.user) }; }
    catch (e) { return { reason: 'NEEDS_PASSWORD', cfg, code: String(e?.code || '') }; }
  }
  const REASONS = {
    NOT_SET_UP: 'Email is not set up yet. Save the address and password in Settings first.',
    NOT_HOSTINGER: 'Reading mail works only with Hostinger\'s own mail server. The saved server is a different one.',
    NEEDS_PASSWORD: 'The saved mailbox password cannot be used. Save it again in Settings.',
  };
  async function login() {
    const l = await loadLogin();
    if (l.reason) throw new InboxError('failed-precondition', l.reason, REASONS[l.reason]);
    return l;
  }

  // ----- one connection per call -----

  function imapFail(e) {
    if (e instanceof InboxError) return e;
    const code = String(e?.code || ''), text = String(e?.responseText || e?.message || '');
    if (e?.authenticationFailed === true || code === 'AUTHENTICATIONFAILED' || /authentication failed|invalid credentials|login failed/i.test(text)) {
      return new InboxError('failed-precondition', 'NEEDS_PASSWORD', REASONS.NEEDS_PASSWORD);
    }
    if (code === 'EBLOCKED') return new InboxError('unavailable', 'MAIL_DOWN', 'The mail server address could not be checked. Try again later.');
    if (['EDNS', 'ETIMEDOUT', 'ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EHOSTUNREACH', 'EAI_AGAIN', 'CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'UPGRADE_TIMEOUT',
      'NoConnection', 'EConnectionClosed', 'ETIMEOUT', 'ESOCKET', 'EPIPE'].includes(code) || /timeout|closed|unavailable/i.test(text)) {
      return new InboxError('unavailable', 'MAIL_DOWN', 'The mail server did not answer. Try again in a moment.');
    }
    return new InboxError('internal', 'ERROR', 'The mailbox could not be read. Try again.', { imap: oneLine(code, 40) || null });
  }

  async function withMailbox(fn) {
    const { cfg, password } = await login();
    let client = null;
    try {
      const pin = await resolvePublic(IMAP_HOST, lookup);
      client = await createImap(imapOptions(pin, cfg.user, password));
      if (client && typeof client.on === 'function') client.on('error', () => {});   // a late socket error never crashes the function
      await client.connect();
      const folders = await findFolders(client);
      return await fn(client, folders, cfg, password);
    } catch (e) {
      throw imapFail(e);
    } finally {
      if (client) {
        try { await client.logout(); } catch { try { client.close(); } catch { /* already closed */ } }
      }
    }
  }

  // The real folder for a key, opened, with the screen's validity number checked. Returns the lock to release.
  async function open(client, folders, key, v) {
    const path = folders[key];
    if (!path) throw new InboxError('not-found', 'GONE', `This mailbox has no ${FOLDER_LABELS[key]} folder yet.`);
    const lock = await openFolder(client, path);
    if (v != null && validityOf(client) !== v) {
      lock.release();
      throw new InboxError('failed-precondition', 'STALE', 'The mailbox changed. Reload the list.');
    }
    return lock;
  }

  // ----- the cache -----

  async function readCache(key) {
    const s = await db.doc(CACHE(key)).get();
    return s.exists ? s.data() : null;
  }
  // Applies a change to a folder's cached headers after a flag change or a move (best effort: the mailbox is the truth).
  async function patchCache(key, v, fn) {
    try {
      const c = await readCache(key);
      if (!c || c.v !== v || !Array.isArray(c.items)) return;
      const items = fn(c.items.map((it) => ({ ...it })));
      await db.doc(CACHE(key)).set({ ...c, items, total: Math.max(0, (c.total || 0) - (c.items.length - items.length)), unread: Math.max(0, (c.unread || 0) + items.filter((it) => !it.seen).length - c.items.filter((it) => !it.seen).length) });
    } catch { /* the next sync puts it right */ }
  }
  // Writes a folder's cache, kept well under Firestore's 1 MiB a document whatever the mail holds (long subjects and
  // names in 3-byte letters could pass it): first the "to" lists go, then the oldest headers. A failed write never
  // fails the list: the answer already holds what was read, and the next sync writes again.
  async function saveCache(key, c) {
    const size = (items) => Buffer.byteLength(JSON.stringify(items));
    let items = c.items, more = c.more;
    if (size(items) > LIMITS.cacheBytes) items = items.map((it) => ({ ...it, to: [] }));
    while (items.length > 1 && size(items) > LIMITS.cacheBytes) { items = items.slice(0, Math.ceil(items.length * 0.8)); more = true; }
    try { await db.doc(CACHE(key)).set({ ...c, items, more }); } catch { logger.warn('admin mail cache not saved', { folder: key }); }
  }
  // sentCache: the Sent folder's cache, for the folders whose conversations show the team's own replies (WITH_SENT).
  const listAnswer = (key, c, fresh, sentCache = null) => ({
    ok: true, folder: key, v: c?.v || 0, fresh, total: c?.total || 0, unread: c?.unread || 0, syncedAt: iso(c?.syncedAt),
    nextBefore: c && c.more && c.items?.length ? Math.min(...c.items.map((it) => it.uid)) : null,
    sentV: sentCache?.v || 0,
    threads: threadsOf(c?.items || [], sentCache?.v ? sentCache.items || [] : []),
  });

  // ----- the actions -----

  async function status(access) {
    const l = await loadLogin();
    const caches = await Promise.all(FOLDER_KEYS.map(readCache));
    return {
      ok: true, connected: !l.reason, reason: l.reason || null, address: l.cfg?.user || '',
      can: { read: access.read, send: access.send, grant: access.grant },
      folders: FOLDER_KEYS.map((key, i) => ({ key, label: FOLDER_LABELS[key], total: caches[i]?.total || 0, unread: caches[i]?.unread || 0, syncedAt: iso(caches[i]?.syncedAt) })),
    };
  }

  async function list(d) {
    const key = d.folder;
    const before = d.before == null ? null : d.before;
    if (before != null && !uidOk(before)) throw bad('before');
    if (d.mode !== 'cache' && d.mode !== 'sync') throw bad('mode');
    if (before == null) {
      const withSent = WITH_SENT.includes(key);
      const [cached, sentCached] = await Promise.all([readCache(key), withSent ? readCache('sent') : null]);
      const age = cached?.syncedAt ? now() - toDate(cached.syncedAt).getTime() : Infinity;
      if (d.mode === 'cache' || (age < LIMITS.syncEveryMs && cached?.dirty !== true)) return listAnswer(key, cached, false, sentCached);
      return withMailbox(async (client, folders) => {
        const path = folders[key];
        if (!path) {
          const empty = { folder: key, v: 0, total: 0, unread: 0, syncedAt: new Date(now()), more: false, items: [] };
          await saveCache(key, empty);
          return listAnswer(key, empty, true);
        }
        const known = new Map((cached?.items || []).filter((it) => it.snippet != null).map((it) => [it.uid, it.snippet]));
        const r = await readFolder(client, path, { limit: LIMITS.cached, known, knownV: cached?.v || 0, snippets: LIMITS.snippetsPerSync });
        const fresh = { folder: key, v: r.v, total: r.total, unread: r.unread, syncedAt: new Date(now()), more: r.more, items: r.items };
        await saveCache(key, fresh);
        // The team's own replies: the Sent folder is read in the same connection, so a conversation can show them.
        let sentFresh = sentCached;
        if (withSent && folders.sent) {
          try {
            const sk = new Map((sentCached?.items || []).filter((it) => it.snippet != null).map((it) => [it.uid, it.snippet]));
            const sr = await readFolder(client, folders.sent, { limit: LIMITS.cached, known: sk, knownV: sentCached?.v || 0, snippets: LIMITS.sentSnippets });
            sentFresh = { folder: 'sent', v: sr.v, total: sr.total, unread: sr.unread, syncedAt: new Date(now()), more: sr.more, items: sr.items };
            await saveCache('sent', sentFresh);
          } catch { sentFresh = sentCached; }   // the list itself is read; the replies come with the next sync
        }
        return listAnswer(key, fresh, true, sentFresh);
      });
    }
    return withMailbox(async (client, folders) => {
      const path = folders[key];
      if (!path) return { ...listAnswer(key, null, true), nextBefore: null };
      const r = await readFolder(client, path, { limit: LIMITS.olderPage, before, snippets: LIMITS.olderPage });
      return { ok: true, folder: key, v: r.v, fresh: true, total: r.total, unread: r.unread, syncedAt: new Date(now()).toISOString(),
        nextBefore: r.more && r.items.length ? Math.min(...r.items.map((it) => it.uid)) : null, threads: threadsOf(r.items) };
    });
  }

  // One message for the reader: the text, the cleaned HTML page, and the list of attachments.
  // budget: { left } bytes of embedded pictures still allowed in this call, shared by every message of one read.
  async function messageOf(client, uid, images, budget = { left: LIMITS.inlineBytes }) {
    const head = await fetchHead(client, uid);
    if (!head) return null;
    const { parts } = head;
    let text = '', html = null, htmlTooLarge = false, blockedImages = 0, rawHtml = null;
    if (parts.text) {
      const t = await partBytes(client, uid, parts.text.part, LIMITS.textBytes, { truncate: true });
      if (t?.buffer) text = t.buffer.toString('utf8');
    }
    if (parts.html) {
      const h = await partBytes(client, uid, parts.html.part, LIMITS.htmlBytes, { truncate: !parts.text });
      if (h?.buffer && !h.over) rawHtml = h.buffer.toString('utf8');
      else { htmlTooLarge = true; if (h?.buffer && !text) text = textOf(h.buffer.toString('utf8'), LIMITS.textChars); }
    }
    if (rawHtml != null) {
      const inline = new Map();
      if (/cid:/i.test(rawHtml)) {
        let used = 0;
        for (const p of parts.inline.slice(0, 20)) {
          if (!p.id || p.size > LIMITS.inlineEach * 1.4 || used >= LIMITS.inlineBytes || budget.left <= 0) continue;
          const b = await partBytes(client, uid, p.part, Math.min(LIMITS.inlineEach, LIMITS.inlineBytes - used, budget.left));
          if (!b?.buffer) continue;
          used += b.buffer.length;
          budget.left -= b.buffer.length;
          inline.set(p.id, `data:${p.type === 'image/jpg' ? 'image/jpeg' : p.type};base64,${b.buffer.toString('base64')}`);
        }
      }
      const page = safePage(rawHtml, { images, inline });
      if (page) { html = page.html; blockedImages = page.blocked; } else htmlTooLarge = true;
      if (!text) text = textOf(rawHtml, LIMITS.textChars);
    }
    return {
      head, rawHtml,
      message: {
        uid: head.uid, messageId: head.messageId, subject: head.subject, from: head.from, to: head.to, cc: head.cc, replyTo: head.replyTo,
        date: new Date(head.date || 0).toISOString(), flags: head.flags,
        text: text.slice(0, LIMITS.textChars), html, htmlTooLarge, blockedImages,
        attachments: parts.attachments.slice(0, 50).map((p) => ({ part: p.part, name: safeName(p.name), type: safeType(p.type), size: p.size, inline: false })),
      },
    };
  }

  async function read(d) {
    const uids = d.uids;
    if (!Array.isArray(uids) || !uids.length || uids.length > LIMITS.readUids || !uids.every(uidOk)) throw bad('uids');
    const images = d.images === true, markRead = d.markRead !== false;
    return withMailbox(async (client, folders) => {
      const lock = await open(client, folders, d.folder, d.v);
      try {
        const messages = [];
        const budget = { left: LIMITS.inlineCall };
        for (const uid of [...new Set(uids)]) {
          const m = await messageOf(client, uid, images, budget);
          if (m) messages.push(m.message);
        }
        if (!messages.length) throw new InboxError('not-found', 'GONE', 'That message is not in this folder any more. Reload the list.');
        const unseen = messages.filter((m) => !m.flags.seen).map((m) => m.uid);
        if (markRead && unseen.length) {
          await setFlags(client, unseen, { seen: true });
          for (const m of messages) m.flags.seen = true;
          await patchCache(d.folder, d.v, (items) => items.map((it) => (unseen.includes(it.uid) ? { ...it, seen: true } : it)));
        }
        return { ok: true, folder: d.folder, messages };
      } finally { lock.release(); }
    });
  }

  const changeUids = (d) => {
    if (!Array.isArray(d.uids) || !d.uids.length || d.uids.length > LIMITS.changeUids || !d.uids.every(uidOk)) throw bad('uids');
    return [...new Set(d.uids)];
  };

  async function flags(d) {
    const uids = changeUids(d);
    const set = d.set;
    if (!set || typeof set !== 'object' || Array.isArray(set)) throw bad('set');
    const seen = typeof set.seen === 'boolean' ? set.seen : undefined, flagged = typeof set.flagged === 'boolean' ? set.flagged : undefined;
    if (seen === undefined && flagged === undefined) throw bad('set');
    return withMailbox(async (client, folders) => {
      const lock = await open(client, folders, d.folder, d.v);
      try {
        const there = await presentUids(client, uids);
        if (!there.length) throw new InboxError('not-found', 'GONE', 'That message is not in this folder any more. Reload the list.');
        await setFlags(client, there, { seen, flagged });
        await patchCache(d.folder, d.v, (items) => items.map((it) => (there.includes(it.uid)
          ? { ...it, ...(seen === undefined ? {} : { seen }), ...(flagged === undefined ? {} : { flagged }) } : it)));
        return { ok: true, changed: there.length };
      } finally { lock.release(); }
    });
  }

  async function move(d, auth) {
    const uids = changeUids(d);
    if (d.folder === 'trash' && d.to === 'trash') throw new InboxError('failed-precondition', 'NO_HARD_DELETE', 'Mail in Trash is not deleted for good from here.');
    if (!(MOVES[d.folder] || []).includes(d.to)) throw bad('to');
    return withMailbox(async (client, folders) => {
      // Without the server's own MOVE the library copies, marks deleted and expunges, which can remove other mail marked
      // deleted for good. This code never deletes for good, so such a server gets no move at all.
      const caps = client.capabilities;
      if (!(caps && typeof caps.has === 'function' && caps.has('MOVE'))) throw new InboxError('failed-precondition', 'NO_MOVE', 'This mail server cannot move mail safely. Use Hostinger webmail for this.');
      let dest = folders[d.to];
      if (!dest && d.to === 'archive') {
        // "Mark done" needs somewhere to go: the first time, an Archive folder is made in the mailbox.
        const made = await client.mailboxCreate('Archive');
        dest = made?.path || 'Archive';
      }
      if (!dest) throw new InboxError('not-found', 'GONE', `This mailbox has no ${FOLDER_LABELS[d.to]} folder.`);
      const lock = await open(client, folders, d.folder, d.v);
      let there;
      try {
        there = await presentUids(client, uids);
        if (!there.length) throw new InboxError('not-found', 'GONE', 'That message is not in this folder any more. Reload the list.');
        const r = await client.messageMove(there.join(','), dest, { uid: true });
        if (r === false) throw new InboxError('internal', 'ERROR', 'The mail server did not move the message. Try again.');
      } finally { lock.release(); }
      await patchCache(d.folder, d.v, (items) => items.filter((it) => !there.includes(it.uid)));
      if (d.to === 'trash') await audit(auth, `inbox mail moved to Trash: ${there.length} from ${d.folder}`);
      return { ok: true, moved: there.length };
    });
  }

  async function attachment(d) {
    if (!uidOk(d.uid)) throw bad('uid');
    if (typeof d.part !== 'string' || !/^[0-9]{1,3}(\.[0-9]{1,3}){0,9}$/.test(d.part)) throw bad('part');
    return withMailbox(async (client, folders) => {
      const lock = await open(client, folders, d.folder, d.v);
      try {
        const head = await fetchHead(client, d.uid);
        const node = head?.parts.attachments.find((p) => p.part === d.part);
        if (!node) throw new InboxError('not-found', 'GONE', 'That attachment is not there any more. Reload the message.');
        const tooLarge = () => new InboxError('out-of-range', 'TOO_LARGE', 'This attachment is too large to open here. Open it in Hostinger webmail.');
        if (node.size > LIMITS.attachmentBytes * 1.4) throw tooLarge();
        const b = await partBytes(client, d.uid, node.part, LIMITS.attachmentBytes);
        if (!b) throw new InboxError('not-found', 'GONE', 'That attachment is not there any more. Reload the message.');
        if (b.over) throw tooLarge();
        return { ok: true, name: safeName(node.name), type: safeType(node.type), size: b.buffer.length, base64: b.buffer.toString('base64') };
      } finally { lock.release(); }
    });
  }

  async function audit(auth, note) {
    try { await db.collection('auditLog').doc().set({ actor: String(auth?.uid || 'unknown').slice(0, 128), action: 'email', note: oneLine(note, 300), at: new Date(now()), by: 'function:inbox' }); }
    catch { /* the audit entry never blocks the answer */ }
  }

  const addressList = (v, field) => {
    if (v == null) return null;
    if (!Array.isArray(v) || v.length > LIMITS.recipients) throw bad(field);
    const out = [...new Set(v.map((a) => (typeof a === 'string' ? a.trim().toLowerCase() : '')))];
    if (!out.every(validEmail)) throw bad(field);
    return out;
  };

  async function send(d, auth) {
    if (!['reply', 'replyAll', 'forward', 'new'].includes(d.mode)) throw bad('mode');
    const fresh = d.mode === 'new';   // a new email: nothing is answered or forwarded, so no folder, uid or original
    if (!fresh && !uidOk(d.uid)) throw bad('uid');
    const subject = fresh && typeof d.subject === 'string' ? oneLine(d.subject, LIMITS.subjectChars + 1) : '';
    if (fresh && (!subject || subject.length > LIMITS.subjectChars)) throw bad('subject');
    if (typeof d.text !== 'string' || !d.text.trim() || d.text.length > LIMITS.replyChars) throw bad('text');
    const askedTo = addressList(d.to, 'to'), askedCc = addressList(d.cc, 'cc');
    if ((d.mode === 'forward' || fresh) && !(askedTo && askedTo.length)) throw bad('to');
    // One id per press of Send, made by the screen. The same id is never sent twice, so a press that timed out in the
    // browser after the mail server took the email cannot send it again.
    if (typeof d.requestId !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(d.requestId)) throw bad('requestId');
    const once = db.doc(`rateLimits/mail_s_${createHash('sha256').update(`${auth.uid}:${d.requestId}`).digest('hex').slice(0, 40)}`);
    const withFiles = d.mode === 'forward' && d.includeAttachments !== false;

    return withMailbox(async (client, folders, cfg, password) => {
      // 1. The original, read from the mailbox (never taken from the browser).
      let m = null, files = [];
      const lock = fresh ? null : await open(client, folders, d.folder, d.v);
      if (lock) try {
        m = await messageOf(client, d.uid, d.mode === 'forward');
        if (!m) throw new InboxError('not-found', 'GONE', 'That message is not in this folder any more. Reload the list.');
        if (withFiles) {
          const all = [...m.head.parts.attachments, ...(m.rawHtml && /cid:/i.test(m.rawHtml) ? m.head.parts.inline : [])];
          let used = 0;
          const tooLarge = () => new InboxError('out-of-range', 'TOO_LARGE', 'The attachments are too large to forward from here. Forward it from Hostinger webmail, or send without them.');
          if (all.reduce((n, p) => n + p.size, 0) > LIMITS.forwardBytes * 1.4 || all.length > 20) throw tooLarge();
          for (const p of all) {
            const b = await partBytes(client, d.uid, p.part, LIMITS.forwardBytes - used);
            if (!b || b.over) throw tooLarge();
            used += b.buffer.length;
            files.push({ filename: safeName(p.name || (p.id ? `image-${files.length + 1}` : '')), content: b.buffer, contentType: p.type || 'application/octet-stream',
              ...(p.id && m.head.parts.inline.includes(p) ? { cid: p.id, contentDisposition: 'inline' } : {}) });
          }
        }
      } finally { lock.release(); }
      const head = m ? m.head : null;

      // 2. Who it goes to.
      const auto = d.mode === 'forward' || fresh ? { to: [], cc: [] } : replyRecipients(head, d.mode, cfg.user);
      const to = askedTo || auto.to, cc = (askedCc || auto.cc).filter((a) => !to.includes(a));
      if (!to.length) throw bad('to');
      if (to.length + cc.length > LIMITS.recipients) throw bad('to');

      // 3. The email. Headers are built by nodemailer from single-line values; the quoted original is cleaned HTML.
      const cids = new Map(files.filter((f) => f.cid).map((f) => [f.cid, `cid:${f.cid}`]));
      const cleaned = m && m.rawHtml ? cleanBody(m.rawHtml, { images: d.mode === 'forward', inline: cids }) : null;
      const typed = String(d.text).replace(/\r\n?/g, '\n');
      const body = fresh ? { text: typed, html: `<div>${textToHtml(typed)}</div>` }
        : outgoingBody({ mode: d.mode, text: d.text, head, origText: m.message.text, origHtml: cleaned ? cleaned.body : null });
      const domain = String(cfg.user).split('@')[1] || 'localhost';
      const messageId = `<${randomUUID()}@${domain}>`;
      const threading = (d.mode === 'reply' || d.mode === 'replyAll') && head.messageId
        ? { inReplyTo: head.messageId, references: [...head.references.filter((r) => r !== head.messageId), head.messageId].slice(-30) } : {};
      const raw = await compose({
        from: { name: cfg.fromName || DEFAULT_FROM_NAME, address: cfg.user }, to, ...(cc.length ? { cc } : {}),
        ...(cfg.replyTo ? { replyTo: cfg.replyTo } : {}),
        subject: fresh ? subject : rePrefix(head.subject, d.mode), messageId, date: new Date(now()), ...threading,
        text: body.text, html: body.html, attachments: files, disableFileAccess: true, disableUrlAccess: true,
      });

      // 4. Today's cap (as priority mail, like decisions and replies), then out through the same login as every other mail.
      const n = to.length + cc.length;
      const first = await db.runTransaction(async (tx) => {
        const s = await tx.get(once);
        if (s.exists && s.get('state') !== 'failed') return false;
        tx.set(once, { state: 'sending', at: new Date(now()) });
        return true;
      }, { maxAttempts: 10 });
      if (!first) throw new InboxError('already-exists', 'ALREADY_SENT', 'This email was already sent. Reload the list to see it.');
      if (!(await reservePriority(db, n, { now: new Date(now()), cap: MAIL_DAILY_CAP }))) {
        await once.set({ state: 'failed', at: new Date(now()) });
        throw new InboxError('resource-exhausted', 'DAILY_LIMIT', `Today's limit of ${MAIL_DAILY_CAP} emails is reached. Try again tomorrow.`);
      }
      const t = createTransport(transportOptions(cfg, password));
      try {
        await t.sendMail({ envelope: { from: cfg.user, to: [...to, ...cc] }, raw });
      } catch (e) {
        // Only a sure refusal lets the same press go again. A timeout or a dropped connection can come after the server
        // took the email, so that press stays used and the person is told to look in Sent first.
        const refused = Number(e?.responseCode) >= 400 || ['EAUTH', 'EENVELOPE', 'EDNS', 'ECONNREFUSED', 'ENOTFOUND'].includes(String(e?.code || ''));
        if (refused) await once.set({ state: 'failed', at: new Date(now()) });
        else {
          await audit(auth, `inbox ${d.mode} may have been sent (${oneLine(e?.code || 'error', 40)})${fresh ? '' : `, ${d.folder} uid ${d.uid}`}`);
          throw new InboxError('unavailable', 'MAYBE_SENT', 'The connection dropped while sending. The email may have gone out: look in Sent before you send it again.');
        }
        await audit(auth, `inbox ${d.mode} not sent (${oneLine(e?.code || e?.responseCode || 'error', 40)})${fresh ? '' : `, ${d.folder} uid ${d.uid}`}`);
        throw new InboxError('unavailable', 'MAIL_DOWN', plainError(e));
      } finally { try { t.close(); } catch { /* nothing to close */ } }

      // 5. The copy in Sent and the mark on the original. The email is out: a failure here is reported, never resent.
      let savedToSent = false;
      try {
        if (folders.sent) { await client.append(folders.sent, raw, ['\\Seen'], new Date(now())); savedToSent = true; }
      } catch { savedToSent = false; }
      if (!fresh) try {
        const mark = await open(client, folders, d.folder, null);
        try { await client.messageFlagsAdd(String(d.uid), [d.mode === 'forward' ? '$Forwarded' : '\\Answered'], { uid: true }); } finally { mark.release(); }
        if (d.mode !== 'forward') await patchCache(d.folder, d.v, (items) => items.map((it) => (it.uid === d.uid ? { ...it, answered: true } : it)));
      } catch { /* a mark only */ }
      await once.set({ state: 'sent', at: new Date(now()) });
      // the next sync is not held back by the 15 second rule, so the email just sent shows in its conversation at once
      for (const key of [...WITH_SENT, 'sent']) {
        try { const c = await readCache(key); if (c) await db.doc(CACHE(key)).set({ ...c, dirty: true }); } catch { /* the next sync puts it right */ }
      }
      const outside = [...to, ...cc].filter((a) => a.split('@')[1] !== domain).length;
      await audit(auth, `inbox ${fresh ? 'new email' : `${d.mode} of ${d.folder} uid ${d.uid}`} sent: ${n} recipient${n === 1 ? '' : 's'} (${outside} outside ${domain}), ${files.length} attachment${files.length === 1 ? '' : 's'}${savedToSent ? '' : ', copy not saved to Sent'}`);
      return { ok: true, messageId, savedToSent };
    });
  }

  // Who else may open the mailbox: the owner's list of operators.
  async function access() {
    const [ops, acc] = await Promise.all([db.collection('staff').where('role', '==', 'operator').limit(200).get(), db.doc(ACCESS).get()]);
    const granted = acc.exists ? acc.data().operators || {} : {};
    return {
      ok: true,
      operators: ops.docs.map((s) => ({ uid: s.id, name: oneLine(s.get('name'), 100), email: oneLine(s.get('email'), 254),
        read: granted[s.id]?.read === true, send: granted[s.id]?.read === true && granted[s.id]?.send === true })),
    };
  }
  async function setAccess(d, auth) {
    if (typeof d.uid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(d.uid)) throw bad('uid');
    if (typeof d.read !== 'boolean' || typeof d.send !== 'boolean') throw bad('read');
    const staff = await db.doc(`staff/${d.uid}`).get();
    if (!staff.exists || staff.get('role') !== 'operator') throw new InboxError('not-found', 'GONE', 'That person is not an operator on the team.');
    const ref = db.doc(ACCESS);
    await db.runTransaction(async (tx) => {
      const cur = (await tx.get(ref)).data() || {};
      const operators = { ...(cur.operators || {}) };
      if (d.read) operators[d.uid] = { read: true, send: d.send, by: auth.uid, at: new Date(now()) };
      else delete operators[d.uid];
      if (Object.keys(operators).length > LIMITS.operators) throw new InboxError('resource-exhausted', 'SLOW_DOWN', `At most ${LIMITS.operators} operators can open the mailbox.`);
      tx.set(ref, { operators, updatedAt: new Date(now()), updatedBy: auth.uid });
    }, { maxAttempts: 10 });
    try { await db.collection('auditLog').doc().set({ actor: auth.uid, action: 'settings', note: `mailbox access for operator ${d.uid}: ${d.read ? (d.send ? 'read and send' : 'read') : 'removed'}`, at: new Date(now()), by: 'function:inbox' }); } catch { /* never blocks */ }
    return access();
  }

  // ----- the one entry point -----

  async function adminMail(req) {
    const auth = req?.auth;
    if (!auth?.uid) throw new InboxError('unauthenticated', 'SIGN_IN', 'Sign in first.');
    const d = req.data && typeof req.data === 'object' && !Array.isArray(req.data) ? req.data : {};
    const action = d.action;
    if (typeof action !== 'string' || !ACTIONS.includes(action)) throw bad('action');
    const acc = await accessOf(auth);
    const denied = () => new InboxError('permission-denied', 'NOT_ALLOWED', 'You do not have access to the mailbox.');
    if (!acc.read) throw denied();
    if (action === 'send' && !acc.send) throw denied();
    if ((action === 'access' || action === 'setAccess') && !acc.grant) throw new InboxError('permission-denied', 'NOT_ALLOWED', 'Only the owner, signed in within the last 12 hours, can change who opens the mailbox.');
    if (['list', 'read', 'flags', 'move', 'attachment', 'send'].includes(action) && !(action === 'send' && d.mode === 'new')) {
      if (!FOLDER_KEYS.includes(d.folder)) throw bad('folder');
      if (action !== 'list' && !(Number.isInteger(d.v) && d.v > 0)) throw bad('v');
    }
    await countCall(auth.uid, action === 'send');
    const started = now();
    let outcome = 'ok';
    try {
      switch (action) {
        case 'status': return await status(acc);
        case 'list': return await list(d);
        case 'read': return await read(d);
        case 'flags': return await flags(d);
        case 'move': return await move(d, auth);
        case 'attachment': return await attachment(d);
        case 'send': return await send(d, auth);
        case 'access': return await access();
        default: return await setAccess(d, auth);
      }
    } catch (e) {
      outcome = e instanceof InboxError ? e.details.reason : 'ERROR';
      throw e;
    } finally {
      logger.info('admin mail', { action, folder: FOLDER_KEYS.includes(d.folder) ? d.folder : null, outcome, ms: now() - started });
    }
  }

  return { adminMail, accessOf };
}
