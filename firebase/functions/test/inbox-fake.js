// A fake mailbox for the admin mailbox tests (src/inbox/). It stands in for the IMAP library's client with the few
// methods src/inbox/imap.js uses, all in memory: no network, no real mail server, no real login. Messages are made up.
import { Readable } from 'node:stream';

const leafOf = (type, content, extra = {}) => ({ type, encoding: '7bit', size: Buffer.byteLength(content), parameters: { charset: 'utf-8' }, ...extra });

// One made-up message. text, html, attachments [{ name, type, content }] and inline [{ id, type, content }] decide its
// structure the way real mail is built: alone, multipart/alternative, or multipart/mixed around them.
export function mail({ uid, from = 'Ritu Malhotra <ritu@example.com>', to = ['team@example.org'], cc = [], replyTo = [], subject = 'Hello', date = '2026-11-18T05:00:00Z',
  flags = [], messageId = `<m${uid}@example.com>`, inReplyTo, references = [], text, html, attachments = [], inline = [] }) {
  const addr = (s) => { const m = /^(.*)<(.+)>$/.exec(s); return m ? { name: m[1].trim(), address: m[2].trim() } : { name: '', address: s }; };
  const parts = {};
  const bodies = [];
  if (text != null) bodies.push(['text/plain', text]);
  if (html != null) bodies.push(['text/html', html]);
  const files = [...inline.map((f) => ({ ...f, inline: true })), ...attachments];
  let structure;
  const withPart = (node, part, content) => { parts[part] = Buffer.from(content); return { ...node, part }; };
  const bodyNode = (prefix) => {
    if (bodies.length === 1) return withPart(leafOf(bodies[0][0], bodies[0][1]), prefix || '1', bodies[0][1]);
    return { type: 'multipart/alternative', ...(prefix ? { part: prefix } : {}),
      childNodes: bodies.map(([type, content], i) => withPart(leafOf(type, content), prefix ? `${prefix}.${i + 1}` : `${i + 1}`, content)) };
  };
  if (!files.length) {
    structure = bodyNode('');
    if (bodies.length === 1) { delete structure.part; }   // a single-part message has no part number in its structure
  } else {
    structure = { type: 'multipart/mixed', childNodes: [bodyNode('1'), ...files.map((f, i) => withPart(
      leafOf(f.type, f.content, f.inline ? { id: `<${f.id}>`, disposition: 'inline' } : { disposition: 'attachment', dispositionParameters: { filename: f.name } }),
      `${i + 2}`, f.content))] };
  }
  const refs = references.length ? `References: ${references.join(' ')}\r\n\r\n` : '\r\n';
  return {
    uid, flags: new Set(flags), size: Object.values(parts).reduce((n, b) => n + b.length, 300), internalDate: new Date(date),
    envelope: { date: new Date(date), subject, messageId, ...(inReplyTo ? { inReplyTo } : {}), from: [addr(from)], to: to.map(addr), cc: cc.map(addr), replyTo: replyTo.map(addr) },
    bodyStructure: structure, headers: Buffer.from(refs), parts,
  };
}

const numbers = (range, all, max) => {
  const out = new Set();
  for (const piece of String(range).split(',')) {
    const [a, b] = piece.split(':');
    const lo = a === '*' ? max : Number(a), hi = b === undefined ? lo : b === '*' ? max : Number(b);
    for (const n of all) if (n >= Math.min(lo, hi) && n <= Math.max(lo, hi)) out.add(n);
  }
  return out;
};

// boxes: { INBOX: { messages: [...], uidValidity?, specialUse? }, Sent: {...}, ... }
// behaviour: { connect: Error, move: false, append: Error } to make a step fail.
export function fakeImap(boxes, behaviour = {}) {
  for (const [path, b] of Object.entries(boxes)) { b.path = path; b.uidValidity ??= 7001; b.messages ??= []; b.uidNext ??= Math.max(0, ...b.messages.map((m) => m.uid)) + 1; }
  const st = { boxes, options: [], connects: 0, logouts: 0, locks: 0, commands: [], appended: [], created: [] };
  const client = {
    mailbox: null,
    capabilities: new Map(behaviour.noMove ? [['IMAP4rev1', true]] : [['IMAP4rev1', true], ['MOVE', true], ['UIDPLUS', true]]),
    on() {},
    async connect() { if (behaviour.connect) throw behaviour.connect; st.connects++; },
    async logout() { st.logouts++; },
    close() { st.logouts++; },
    async list() { return Object.values(boxes).map((b) => ({ path: b.path, name: b.path.split(/[./]/).pop(), specialUse: b.specialUse, flags: new Set() })); },
    async mailboxCreate(path) { boxes[path] = { path, uidValidity: 7100, uidNext: 1, messages: [] }; st.created.push(path); return { path, created: true }; },
    async getMailboxLock(path) {
      const b = boxes[path];
      if (!b) throw Object.assign(new Error('no such mailbox'), { code: 'NONEXISTENT' });
      client.mailbox = { path, uidValidity: BigInt(b.uidValidity), uidNext: b.uidNext, exists: b.messages.length };
      st.locks++;
      let open = true;
      return { release() { if (open) { open = false; st.locks--; } } };
    },
    box() { return boxes[client.mailbox.path]; },
    pick(range, byUid) {
      const list = client.box().messages;
      if (byUid) { const want = numbers(range, list.map((m) => m.uid), Math.max(0, ...list.map((m) => m.uid))); return list.filter((m) => want.has(m.uid)); }
      const want = numbers(range, list.map((_, i) => i + 1), list.length);
      return list.filter((_, i) => want.has(i + 1));
    },
    async search(query) {
      const list = client.box().messages;
      if (query.seen === false) return list.filter((m) => !m.flags.has('\\Seen')).map((m) => m.uid);
      if (query.uid) return client.pick(query.uid, true).map((m) => m.uid);
      return list.map((m) => m.uid);
    },
    async* fetch(range, query, opts = {}) {
      st.commands.push(['fetch', String(range), Object.keys(query).join(',')]);
      for (const m of client.pick(range, opts.uid === true)) {
        const out = { uid: m.uid, seq: client.box().messages.indexOf(m) + 1 };
        if (query.flags) out.flags = new Set(m.flags);
        if (query.envelope) out.envelope = m.envelope;
        if (query.bodyStructure) out.bodyStructure = m.bodyStructure;
        if (query.size) out.size = m.size;
        if (query.internalDate) out.internalDate = m.internalDate;
        if (query.headers) out.headers = m.headers;
        if (query.bodyParts) out.bodyParts = new Map(query.bodyParts.map((p) => [p.key, (m.parts[p.key] || Buffer.alloc(0)).subarray(p.start || 0, (p.start || 0) + (p.maxLength || Infinity))]));
        yield out;
      }
    },
    async fetchOne(range, query, opts) { for await (const m of client.fetch(range, query, opts)) return m; return false; },
    async download(range, part, opts = {}) {
      st.commands.push(['download', String(range), part]);
      const m = client.pick(range, opts.uid === true)[0];
      const buf = m && m.parts[part];
      if (!buf) return { meta: {}, content: null };
      const cut = opts.maxBytes ? buf.subarray(0, opts.maxBytes) : buf;
      return { meta: { expectedSize: buf.length }, content: Readable.from([cut.subarray(0, Math.ceil(cut.length / 2)), cut.subarray(Math.ceil(cut.length / 2))]) };
    },
    async messageFlagsAdd(range, flags, opts) { st.commands.push(['add', String(range), flags.join(' ')]); for (const m of client.pick(range, opts?.uid === true)) for (const f of flags) m.flags.add(f); return true; },
    async messageFlagsRemove(range, flags, opts) { st.commands.push(['remove', String(range), flags.join(' ')]); for (const m of client.pick(range, opts?.uid === true)) for (const f of flags) m.flags.delete(f); return true; },
    async messageMove(range, dest, opts) {
      st.commands.push(['move', String(range), dest]);
      if (behaviour.move === false) return false;
      const from = client.box(), to = boxes[dest];
      if (!to) throw Object.assign(new Error('no such mailbox'), { code: 'TRYCREATE' });
      const moving = client.pick(range, opts?.uid === true);
      from.messages = from.messages.filter((m) => !moving.includes(m));
      for (const m of moving) to.messages.push({ ...m, uid: to.uidNext++ });
      return { path: from.path, destination: dest };
    },
    async append(path, content, flags, idate) {
      if (behaviour.append) throw behaviour.append;
      st.appended.push({ path, raw: Buffer.from(content).toString('utf8'), flags, idate });
      return { destination: path };
    },
  };
  const createImap = (options) => { st.options.push(options); return client; };
  return { createImap, client, state: st };
}
