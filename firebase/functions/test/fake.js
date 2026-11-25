// Test doubles for src/mailer.js, offline: a small in-memory Firestore (only what mailer.js uses) and a fake SMTP
// transport that records what would have been sent. No network, no emulator.

const clone = (v) => structuredClone(v);
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);
function merge(a, b) {
  const out = isObj(a) ? clone(a) : {};
  for (const [k, v] of Object.entries(b)) out[k] = isObj(v) && isObj(out[k]) ? merge(out[k], v) : clone(v);
  return out;
}
const pick = (d, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), d);

export function fakeDb(seed = {}) {
  const store = new Map(Object.entries(seed).map(([k, v]) => [k, clone(v)]));
  const snap = (path) => {
    const has = store.has(path), d = has ? clone(store.get(path)) : undefined;
    return { exists: has, id: path.split('/').pop(), data: () => d, get: (f) => (d ? pick(d, f) : undefined) };
  };
  const write = (path, data, opts) => store.set(path, opts && opts.merge && store.has(path) ? merge(store.get(path), data) : clone(data));
  const ref = (path) => ({
    path, id: path.split('/').pop(),
    get: async () => snap(path),
    set: async (data, opts) => write(path, data, opts),
    create: async (data) => { if (store.has(path)) { const e = new Error('exists'); e.code = 6; throw e; } write(path, data); },
  });
  const query = (coll, filters = [], lim = Infinity) => ({
    where: (f, op, v) => query(coll, [...filters, [f, op, v]], lim),
    limit: (n) => query(coll, filters, n),
    get: async () => {
      const docs = [...store.keys()].filter((k) => k.startsWith(coll + '/') && k.split('/').length === coll.split('/').length + 1)
        .filter((k) => filters.every(([f, op, v]) => { const x = pick(store.get(k), f); return op === 'in' ? v.includes(x) : x === v; }))
        .slice(0, lim).map(snap);
      return { docs, size: docs.length, empty: !docs.length };
    },
  });
  const db = {
    store,
    doc: ref,
    collection: (c) => ({ doc: (id) => ref(`${c}/${id}`), ...query(c) }),
    // Transactions run once here (there is only one caller); reads after a write are refused, as in Firestore.
    async runTransaction(fn) {
      const writes = [];
      const tx = {
        get: async (r) => { if (writes.length) throw new Error('read after write in a transaction'); return snap(r.path); },
        set: (r, data, opts) => { writes.push([r.path, data, opts]); },
      };
      const out = await fn(tx);
      for (const [p, d, o] of writes) write(p, d, o);
      return out;
    },
    data: (path) => (store.has(path) ? clone(store.get(path)) : undefined),
  };
  return db;
}

// createTransport stand-in. behaviour: { verify: Error?, send: Error? }. sent: every message, as nodemailer got it.
export function fakeSmtp(behaviour = {}) {
  const sent = [], opened = [];
  const createTransport = (options) => {
    opened.push(options);
    return {
      verify: async () => { if (behaviour.verify) throw behaviour.verify; return true; },
      sendMail: async (m) => { if (behaviour.send) throw behaviour.send; sent.push(m); return { messageId: `<m${sent.length}@test>`, accepted: [].concat(m.to), rejected: [] }; },
      close: () => {},
    };
  };
  return { createTransport, sent, opened };
}

export const smtpError = (code, responseCode, message = 'smtp said no') => Object.assign(new Error(message), { code, responseCode });
export const quiet = { info() {}, warn() {}, error() {} };
