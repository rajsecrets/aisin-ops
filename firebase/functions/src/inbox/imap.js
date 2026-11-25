// The IMAP side of the admin mailbox (docs/build/ADMIN-MAIL-PLAN.md). Every function here works on a client that the
// caller opened for this one call and closes right after it: nothing is kept between calls. The client is the IMAP
// library's (imapflow) or, in tests, a fake with the same few methods. Nothing here logs, and nothing here knows about
// Firestore or about who is asking.
import { createHash } from 'node:crypto';
import { textOf } from './html.js';

// The only server this code reads mail from, and the only sending server whose saved login it will use for that.
export const IMAP_HOST = 'imap.hostinger.com';
export const IMAP_PORT = 993;
export const SMTP_HOST = 'smtp.hostinger.com';

export const FOLDER_KEYS = Object.freeze(['inbox', 'sent', 'archive', 'trash']);
export const FOLDER_LABELS = Object.freeze({ inbox: 'Inbox', sent: 'Sent', archive: 'Archive', trash: 'Trash' });
const ROLES = {
  sent: { use: '\\Sent', names: /^(sent|sent items|sent messages|sent mail)$/i },
  archive: { use: '\\Archive', names: /^(archive|archives)$/i },
  trash: { use: '\\Trash', names: /^(trash|deleted items|deleted messages|bin)$/i },
};

export const oneLine = (s, n) => String(s ?? '').replace(new RegExp('[' + '\\x00-\\x1f\\x7f\\u2028\\u2029' + ']+', 'g'), ' ').trim().slice(0, n);
const short = (id) => createHash('sha256').update(String(id)).digest('hex').slice(0, 12);
const person = (a) => ({ name: oneLine(a?.name, 100), address: oneLine(a?.address, 254).toLowerCase() });
const people = (list, max) => (Array.isArray(list) ? list : []).filter((a) => a && a.address).slice(0, max).map(person);
const dateMs = (v) => { const t = v instanceof Date ? v.getTime() : Date.parse(v); return Number.isFinite(t) ? t : 0; };
// The sender writes the Date header; the server stamps the arrival. A date after the arrival is cut to it, so an email
// dated in the future can not sit on top of the list.
const sentAt = (headerDate, arrived) => { const a = dateMs(headerDate), b = dateMs(arrived); return a && b ? Math.min(a, b) : a || b; };

// What the library needs to connect to the one checked address, with the certificate checked against the name.
export function imapOptions(pin, user, pass) {
  return {
    host: pin.address, port: IMAP_PORT, secure: true, servername: pin.servername,
    tls: { servername: pin.servername, rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    auth: { user, pass }, logger: false, emitLogs: false, disableAutoIdle: true,
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
    maxLiteralSize: 8 * 1024 * 1024, maxResponseSize: 16 * 1024 * 1024,
  };
}

// The four folders by their role: the server's own marks first (\Sent, \Trash, \Archive), then the usual names.
// A missing one is null. { inbox, sent, archive, trash } of mailbox paths.
export async function findFolders(client) {
  const list = (await client.list()) || [];
  const out = { inbox: 'INBOX', sent: null, archive: null, trash: null };
  for (const [key, role] of Object.entries(ROLES)) {
    const marked = list.find((f) => f.specialUse === role.use);
    // By name only at the top level or right under INBOX: a folder the team made deeper down ("Clients/Trash") is not it.
    const top = (f) => { const seg = String(f.path || '').split(f.delimiter || /[./]/); return seg.length === 1 || (seg.length === 2 && seg[0].toUpperCase() === 'INBOX'); };
    const named = marked || list.find((f) => top(f) && role.names.test(String(f.name || '')));
    out[key] = named ? named.path : null;
  }
  return out;
}

// ---------- the parts of one message ----------

const lower = (s) => String(s || '').toLowerCase();
const fileName = (node) => node?.dispositionParameters?.filename || node?.parameters?.name || '';

// { text, html, attachments, inline } out of a body structure. text and html are the first readable text parts;
// inline are pictures the HTML points at (they carry a content id); everything else is an attachment. An attached
// email (message/rfc822) is one attachment, never opened here.
export function partsOf(structure) {
  const out = { text: null, html: null, attachments: [], inline: [] };
  let seen = 0;
  const walk = (node, depth) => {
    if (!node || depth > 20 || ++seen > 200) return;
    const type = lower(node.type);
    if (Array.isArray(node.childNodes) && node.childNodes.length && type !== 'message/rfc822') {
      for (const c of node.childNodes) walk(c, depth + 1);
      return;
    }
    const part = node.part || '1';
    const disp = lower(node.disposition);
    const leaf = { part, type, size: Number(node.size) || 0, name: fileName(node), id: oneLine(node.id, 300).replace(/^<|>$/g, '').toLowerCase(),
      encoding: lower(node.encoding), charset: lower(node.parameters?.charset) };
    if (disp !== 'attachment' && !leaf.name && type === 'text/plain' && !out.text) out.text = leaf;
    else if (disp !== 'attachment' && !leaf.name && type === 'text/html' && !out.html) out.html = leaf;
    else if (disp !== 'attachment' && leaf.id && /^image\/(png|jpeg|jpg|gif|webp)$/.test(type)) out.inline.push(leaf);
    else out.attachments.push(leaf);
  };
  walk(structure, 0);
  return out;
}

// The last message ids of a References header (raw header bytes as the library gives them).
export function referencesOf(headers, max = 30) {
  const text = Buffer.isBuffer(headers) ? headers.toString('latin1') : String(headers || '');
  const at = text.toLowerCase().indexOf('references:');
  if (at < 0) return [];
  const ids = [];
  let i = at + 11;
  while (i < text.length && ids.length < 200) {
    const open = text.indexOf('<', i);
    if (open < 0) break;
    const close = text.indexOf('>', open);
    if (close < 0) break;
    const id = text.slice(open, close + 1);
    if (id.length <= 300 && !/\s/.test(id)) ids.push(id);
    i = close + 1;
  }
  return ids.slice(-max);
}

// One cached header (mailCache items). Ids are kept as short hashes: the list only needs them to group conversations.
export function headerOf(msg) {
  const env = msg.envelope || {};
  const parts = partsOf(msg.bodyStructure);
  const flags = msg.flags instanceof Set ? msg.flags : new Set(msg.flags || []);
  const refs = referencesOf(msg.headers, 10).map(short);
  return {
    uid: Number(msg.uid),
    m: env.messageId ? short(oneLine(env.messageId, 300)) : '',
    r: [...new Set([...(env.inReplyTo ? [short(oneLine(env.inReplyTo, 300))] : []), ...refs])],
    subject: oneLine(env.subject, 200),
    from: person((env.from || [])[0]),
    to: people(env.to, 5),
    date: sentAt(env.date, msg.internalDate),
    seen: flags.has('\\Seen'), flagged: flags.has('\\Flagged'), answered: flags.has('\\Answered'),
    size: Number(msg.size) || 0,
    att: parts.attachments.length > 0,
    snippet: null,
  };
}

const HEAD_QUERY = { uid: true, flags: true, envelope: true, size: true, internalDate: true, bodyStructure: true, headers: ['references'] };

// ---------- decoding a few bytes of a text part (for the list's first line) ----------

function unQp(buf) {
  const s = buf.toString('latin1').replace(/=\r?\n/g, '');
  const out = Buffer.alloc(s.length);
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '=' && /^[0-9a-f]{2}$/i.test(s.slice(i + 1, i + 3))) { out[n++] = parseInt(s.slice(i + 1, i + 3), 16); i += 2; } else out[n++] = s.charCodeAt(i) & 255;
  }
  return out.subarray(0, n);
}
export function decodeBytes(buf, encoding, charset) {
  let bytes = buf;
  if (encoding === 'base64') {
    const b = buf.toString('latin1').replace(/[^A-Za-z0-9+/]/g, '');
    bytes = Buffer.from(b.slice(0, b.length - (b.length % 4)), 'base64');
  } else if (encoding === 'quoted-printable') bytes = unQp(buf);
  let text;
  try { text = new TextDecoder(charset || 'utf-8').decode(bytes); } catch { text = new TextDecoder('utf-8').decode(bytes); }
  return text.replace(/\ufffd+$/, '');
}

// The first line or two of a message for the list: quoted history and signature marks are left out.
export function snippetOf(text) {
  const lines = String(text || '').split(/\r?\n/).slice(0, 40);
  const keep = [];
  for (const l of lines) {
    const t = l.trim();
    if (!t || t.startsWith('>')) continue;
    if (/^(On .{5,120} wrote:|-{2,} ?Original Message|-{6,} ?Forwarded message)/i.test(t) || t === '--') break;
    keep.push(t);
    if (keep.join(' ').length > 200) break;
  }
  return oneLine(keep.join(' ').replace(/\s+/g, ' '), 160);
}

// Fills item.snippet for up to `max` items that have none yet. One small FETCH per distinct part number.
async function fillSnippets(client, items, structures, max) {
  const groups = new Map();
  let n = 0;
  for (const it of items) {
    if (it.snippet != null || n >= max) continue;
    const parts = partsOf(structures.get(it.uid));
    const node = parts.text || parts.html;
    if (!node) { it.snippet = ''; continue; }
    n++;
    const key = `${node.part}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ it, node });
  }
  for (const [part, list] of groups) {
    const byUid = new Map(list.map((x) => [x.it.uid, x]));
    for await (const msg of client.fetch([...byUid.keys()].join(','), { uid: true, bodyParts: [{ key: part, start: 0, maxLength: 1500 }] }, { uid: true })) {
      const x = byUid.get(Number(msg.uid));
      if (!x) continue;
      const buf = msg.bodyParts instanceof Map ? [...msg.bodyParts.values()][0] : null;
      const raw = buf ? decodeBytes(Buffer.from(buf), x.node.encoding, x.node.charset) : '';
      x.it.snippet = snippetOf(x.node.type === 'text/html' ? textOf(raw, 2000) : raw);
    }
    for (const x of list) if (x.it.snippet == null) x.it.snippet = '';
  }
}

// ---------- reading a folder ----------

// The newest `limit` messages of a folder, or the `limit` before a uid ("Load older").
// known: Map of uid to a snippet already cached (for the validity number knownV), so only new mail costs a body read.
// Returns { v, total, unread, items (newest first), more }.
export async function readFolder(client, path, { limit = 300, before = null, known = new Map(), knownV = 0, snippets = 100 } = {}) {
  const lock = await client.getMailboxLock(path);
  try {
    const box = client.mailbox || {};
    const v = Number(box.uidValidity) || 0;
    const total = Number(box.exists) || 0;
    if (!total) return { v, total: 0, unread: 0, items: [], more: false };
    const unseen = await client.search({ seen: false }, { uid: true });
    const unread = Array.isArray(unseen) ? unseen.length : 0;
    let range, more;
    if (before) {
      const all = ((await client.search({ uid: `1:${Math.max(1, before - 1)}` }, { uid: true })) || []).filter((u) => u < before).sort((a, b) => a - b);
      const page = all.slice(-limit);
      if (!page.length) return { v, total, unread, items: [], more: false };
      range = page.join(',');
      more = all.length > page.length;
    } else {
      range = `${Math.max(1, total - limit + 1)}:*`;
      more = total > limit;
    }
    const items = [], structures = new Map();
    for await (const msg of client.fetch(range, HEAD_QUERY, { uid: Boolean(before) })) {
      const it = headerOf(msg);
      if (!it.uid) continue;
      if (knownV === v && known.has(it.uid)) it.snippet = known.get(it.uid);   // a rebuilt mailbox gives uids new meanings
      structures.set(it.uid, msg.bodyStructure);
      items.push(it);
    }
    items.sort((a, b) => b.uid - a.uid);
    await fillSnippets(client, items, structures, snippets);
    return { v, total, unread, items, more };
  } finally { lock.release(); }
}

// ---------- one message ----------

// A part as bytes, at most maxBytes. Over the limit: { over: true }, or the first maxBytes when truncate is set.
export async function partBytes(client, uid, part, maxBytes, { truncate = false } = {}) {
  const d = await client.download(String(uid), part, { uid: true, maxBytes: maxBytes + 1 });
  if (!d || !d.content) return null;
  const chunks = [];
  let n = 0, over = false;
  for await (const c of d.content) {
    const chunk = Buffer.isBuffer(c) ? c : Buffer.from(c);
    if (n + chunk.length > maxBytes) { over = true; if (truncate) chunks.push(chunk.subarray(0, maxBytes - n)); break; }
    chunks.push(chunk);
    n += chunk.length;
  }
  if (over && typeof d.content.destroy === 'function') d.content.destroy();
  if (over && !truncate) return { over: true };
  return { buffer: Buffer.concat(chunks), meta: d.meta || {}, over };
}

// The envelope, flags and structure of one message by uid, or null when it is not in the open folder.
export async function fetchHead(client, uid) {
  const msg = await client.fetchOne(String(uid), HEAD_QUERY, { uid: true });
  if (!msg) return null;
  const env = msg.envelope || {};
  const flags = msg.flags instanceof Set ? msg.flags : new Set(msg.flags || []);
  return {
    uid: Number(msg.uid),
    messageId: oneLine(env.messageId, 300),
    references: referencesOf(msg.headers, 30),
    subject: oneLine(env.subject, 300),
    from: person((env.from || [])[0]),
    to: people(env.to, 30), cc: people(env.cc, 30), replyTo: people(env.replyTo, 5),
    date: sentAt(env.date, msg.internalDate),
    flags: { seen: flags.has('\\Seen'), flagged: flags.has('\\Flagged'), answered: flags.has('\\Answered') },
    size: Number(msg.size) || 0,
    parts: partsOf(msg.bodyStructure),
  };
}

export const openFolder = (client, path) => client.getMailboxLock(path);
export const validityOf = (client) => Number(client.mailbox?.uidValidity) || 0;

export async function setFlags(client, uids, { seen, flagged }) {
  const range = uids.join(',');
  if (seen === true) await client.messageFlagsAdd(range, ['\\Seen'], { uid: true });
  if (seen === false) await client.messageFlagsRemove(range, ['\\Seen'], { uid: true });
  if (flagged === true) await client.messageFlagsAdd(range, ['\\Flagged'], { uid: true });
  if (flagged === false) await client.messageFlagsRemove(range, ['\\Flagged'], { uid: true });
}

// Which of these uids are in the open folder right now.
export async function presentUids(client, uids) {
  const found = (await client.search({ uid: uids.join(',') }, { uid: true })) || [];
  const set = new Set(found.map(Number));
  return uids.filter((u) => set.has(u));
}
