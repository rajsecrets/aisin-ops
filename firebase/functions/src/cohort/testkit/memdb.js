// An in-memory Firestore for the real-life test kit (task G13). Only what the cohort modules use: doc, collection
// (auto ids), where (==, !=, <, <=, >, >=, in, not-in, array-contains, array-contains-any), orderBy, limit,
// startAfter, count, runTransaction (get, set with merge, update with dotted paths, create, delete; reads after a
// write are refused, a throw rolls everything back), batch, and the FieldValue sentinels (ours or firebase-admin's:
// delete, serverTimestamp, increment, arrayUnion, arrayRemove). Times are kept as Date; a stored Date comes back as a
// Date. Nothing here talks to a network.
//
//   const db = memDb({ seed: { 'cohorts/c1': {...} }, now: () => clock.now() })
//   db.dump()            every document, { path: data }, for review
//   db.data(path)        one document's data (a copy) or undefined
//   db.paths(prefix)     the stored paths under a collection, in write order

const MEM = Symbol('testkit.memDb');

class Sentinel {
  constructor(kind, value) {
    this.kind = kind;
    this.value = value;
  }
}

export const MemFieldValue = Object.freeze({
  delete: () => new Sentinel('delete'),
  serverTimestamp: () => new Sentinel('serverTimestamp'),
  increment: (n) => new Sentinel('increment', n),
  arrayUnion: (...v) => new Sentinel('arrayUnion', v),
  arrayRemove: (...v) => new Sentinel('arrayRemove', v),
});

// firebase-admin's sentinels, recognised by class name so the Admin SDK need not be loaded
function sentinelOf(v) {
  if (v instanceof Sentinel) return v;
  const name = v?.constructor?.name;
  if (!name || typeof v !== 'object') return null;
  if (name === 'DeleteTransform') return new Sentinel('delete');
  if (name === 'ServerTimestampTransform') return new Sentinel('serverTimestamp');
  if (name === 'NumericIncrementTransform') return new Sentinel('increment', v.operand ?? v._operand ?? 0);
  if (name === 'ArrayUnionTransform') return new Sentinel('arrayUnion', v.elements ?? v._elements ?? []);
  if (name === 'ArrayRemoveTransform') return new Sentinel('arrayRemove', v.elements ?? v._elements ?? []);
  return null;
}

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const clone = (v) => structuredClone(v);
const fieldName = (f) => (typeof f === 'string' ? f : String(f));
const DOC_ID = '__name__';

// Firestore Timestamps (from the Admin SDK) are stored as Date so structuredClone keeps them
function normalise(v) {
  if (v === undefined) return undefined;
  if (v instanceof Date) return new Date(v.getTime());
  if (v && typeof v.toDate === 'function' && typeof v.toMillis === 'function') return v.toDate();
  if (Array.isArray(v)) return v.map(normalise);
  if (isPlain(v)) {
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      if (x === undefined) throw new Error(`memDb: undefined value at ${k} (Firestore refuses it)`);
      out[k] = sentinelOf(x) ? x : normalise(x);
    }
    return out;
  }
  return v;
}

const comparable = (v) => (v instanceof Date ? v.getTime() : v);
const eq = (a, b) => {
  const x = comparable(a);
  const y = comparable(b);
  if (x === y) return true;
  if (x && y && typeof x === 'object' && typeof y === 'object') return JSON.stringify(x) === JSON.stringify(y);
  return false;
};
function cmp(a, b) {
  const x = comparable(a);
  const y = comparable(b);
  if (x === y) return 0;
  if (x === undefined || x === null) return -1;
  if (y === undefined || y === null) return 1;
  return x < y ? -1 : 1;
}

function getPath(d, path) {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), d);
}

// apply one value (maybe a sentinel) at a dotted path inside obj
function applyAt(obj, path, value, now) {
  const parts = path.split('.');
  let o = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!isPlain(o[parts[i]])) o[parts[i]] = {};
    o = o[parts[i]];
  }
  const last = parts[parts.length - 1];
  const s = sentinelOf(value);
  if (!s) {
    o[last] = resolveDeep(value, now);
    return;
  }
  if (s.kind === 'delete') delete o[last];
  else if (s.kind === 'serverTimestamp') o[last] = new Date(now());
  else if (s.kind === 'increment') o[last] = (typeof o[last] === 'number' ? o[last] : 0) + s.value;
  else if (s.kind === 'arrayUnion') {
    const cur = Array.isArray(o[last]) ? [...o[last]] : [];
    for (const x of s.value) if (!cur.some((y) => eq(x, y))) cur.push(clone(normalise(x)));
    o[last] = cur;
  } else if (s.kind === 'arrayRemove') {
    o[last] = (Array.isArray(o[last]) ? o[last] : []).filter((y) => !s.value.some((x) => eq(x, y)));
  }
}

// sentinels nested inside a plain value written with set()
function resolveDeep(v, now) {
  const s = sentinelOf(v);
  if (s) {
    const box = {};
    applyAt(box, 'x', v, now);
    return box.x;
  }
  if (Array.isArray(v)) return v.map((x) => resolveDeep(x, now));
  if (isPlain(v)) {
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      const sx = sentinelOf(x);
      if (sx && sx.kind === 'delete') continue;
      out[k] = resolveDeep(x, now);
    }
    return out;
  }
  return v instanceof Date ? new Date(v.getTime()) : v;
}

function mergeInto(target, patch, now) {
  for (const [k, v] of Object.entries(patch)) {
    if (isPlain(v) && !sentinelOf(v)) {
      if (!isPlain(target[k])) target[k] = {};
      mergeInto(target[k], v, now);
    } else applyAt(target, k.includes('.') ? k : k, v, now);
  }
}

function matches(d, id, [f, op, v]) {
  const x = f === DOC_ID ? id : getPath(d, f);
  const idOf = (val) => (f === DOC_ID && typeof val === 'object' && val?.id ? val.id : val);
  switch (op) {
    case '==':
      return eq(x, idOf(v));
    case '!=':
      return x !== undefined && !eq(x, idOf(v));
    case '<':
      return x !== undefined && cmp(x, v) < 0;
    case '<=':
      return x !== undefined && cmp(x, v) <= 0;
    case '>':
      return x !== undefined && cmp(x, v) > 0;
    case '>=':
      return x !== undefined && cmp(x, v) >= 0;
    case 'in':
      return v.map(idOf).some((y) => eq(x, y));
    case 'not-in':
      return x !== undefined && !v.map(idOf).some((y) => eq(x, y));
    case 'array-contains':
      return Array.isArray(x) && x.some((y) => eq(y, v));
    case 'array-contains-any':
      return Array.isArray(x) && x.some((y) => v.some((z) => eq(y, z)));
    default:
      throw new Error(`memDb: where op ${op} is not supported`);
  }
}

export function isMemDb(db) {
  return !!db && db[MEM] === true;
}

export function memDb({ seed = {}, now = () => Date.now() } = {}) {
  const store = new Map();
  let auto = 0;
  for (const [k, v] of Object.entries(seed)) store.set(k, resolveDeep(normalise(v), now));

  const segs = (path) => String(path).split('/').filter(Boolean);
  const checkDocPath = (path) => {
    if (segs(path).length % 2 !== 0 || !segs(path).length) throw new Error(`memDb: not a document path: ${path}`);
    return segs(path).join('/');
  };

  const snap = (path) => {
    const has = store.has(path);
    const d = has ? clone(store.get(path)) : undefined;
    return {
      exists: has,
      id: path.split('/').pop(),
      ref: docRef(path),
      data: () => (has ? clone(d) : undefined),
      get: (f) => (has ? clone(getPath(d, fieldName(f))) : undefined),
    };
  };

  function write(path, data, opts) {
    const v = normalise(data);
    if (opts?.merge && store.has(path)) {
      const cur = clone(store.get(path));
      mergeInto(cur, v, now);
      store.set(path, cur);
    } else store.set(path, resolveDeep(v, now));
  }
  function update(path, patch) {
    if (!store.has(path)) throw Object.assign(new Error(`memDb: no document to update: ${path}`), { code: 5 });
    const cur = clone(store.get(path));
    for (const [k, v] of Object.entries(normalise(patch))) applyAt(cur, k, v, now);
    store.set(path, cur);
  }
  function create(path, data) {
    if (store.has(path)) throw Object.assign(new Error(`memDb: already exists: ${path}`), { code: 6 });
    store.set(path, resolveDeep(normalise(data), now));
  }

  function docRef(path) {
    const p = checkDocPath(path);
    const parts = segs(p);
    return {
      [MEM]: true,
      path: p,
      id: parts[parts.length - 1],
      parent: { id: parts[parts.length - 2], path: parts.slice(0, -1).join('/') },
      collection: (c) => collRef(`${p}/${c}`),
      get: async () => snap(p),
      set: async (d, o) => write(p, d, o),
      update: async (d) => update(p, d),
      create: async (d) => create(p, d),
      delete: async () => {
        store.delete(p);
      },
      isEqual: (o) => o?.path === p,
    };
  }

  function runQuery(coll, q) {
    const depth = segs(coll).length + 1;
    let docs = [...store.keys()].filter((k) => k.startsWith(`${coll}/`) && segs(k).length === depth);
    docs = docs.filter((k) => q.filters.every((f) => matches(store.get(k), k.split('/').pop(), f)));
    if (q.order.length) {
      docs.sort((a, b) => {
        for (const [f, dir] of q.order) {
          const x = f === DOC_ID ? a.split('/').pop() : getPath(store.get(a), f);
          const y = f === DOC_ID ? b.split('/').pop() : getPath(store.get(b), f);
          const c = cmp(x, y);
          if (c) return dir === 'desc' ? -c : c;
        }
        return 0;
      });
      // Firestore leaves out documents that do not have the ordered field
      docs = docs.filter((k) => q.order.every(([f]) => f === DOC_ID || getPath(store.get(k), f) !== undefined));
    }
    if (q.after) {
      const i = docs.indexOf(q.after);
      if (i >= 0) docs = docs.slice(i + 1);
    }
    if (Number.isFinite(q.limit)) docs = docs.slice(0, q.limit);
    const list = docs.map(snap);
    return { docs: list, size: list.length, empty: list.length === 0, forEach: (fn) => list.forEach(fn) };
  }

  function query(coll, q = { filters: [], order: [], limit: Infinity, after: null }) {
    const next = (patch) => query(coll, { ...q, ...patch });
    return {
      [MEM]: true,
      _query: true,
      path: coll,
      where: (f, op, v) => next({ filters: [...q.filters, [fieldName(f), op, v]] }),
      orderBy: (f, dir = 'asc') => next({ order: [...q.order, [fieldName(f), dir]] }),
      limit: (n) => next({ limit: n }),
      startAfter: (s) => {
        if (s && typeof s === 'object' && s.ref?.path) return next({ after: s.ref.path });
        throw new Error('memDb: startAfter takes a document snapshot here');
      },
      count: () => ({ get: async () => ({ data: () => ({ count: runQuery(coll, { ...q, limit: Infinity }).size }) }) }),
      get: async () => runQuery(coll, q),
    };
  }

  function collRef(path) {
    const p = segs(path).join('/');
    if (segs(p).length % 2 !== 1) throw new Error(`memDb: not a collection path: ${path}`);
    return {
      ...query(p),
      id: p.split('/').pop(),
      doc: (id) => docRef(`${p}/${id ?? `auto${String(++auto).padStart(6, '0')}`}`),
      add: async (d) => {
        const r = docRef(`${p}/auto${String(++auto).padStart(6, '0')}`);
        create(r.path, d);
        return r;
      },
    };
  }

  function snapshotStore() {
    return new Map([...store].map(([k, v]) => [k, clone(v)]));
  }
  function restore(backup) {
    store.clear();
    for (const [k, v] of backup) store.set(k, v);
  }

  let txSeq = 0;
  const db = {
    [MEM]: true,
    kind: 'memory',
    FieldValue: MemFieldValue,
    doc: (path) => docRef(path),
    collection: (c) => collRef(c),
    async runTransaction(fn) {
      txSeq += 1;
      const backup = snapshotStore();
      let wrote = false;
      const w = (f) => (...a) => {
        wrote = true;
        f(...a);
        return tx;
      };
      const tx = {
        get: async (r) => {
          if (wrote) throw new Error('memDb: read after write in a transaction (Firestore refuses it)');
          if (Array.isArray(r)) return r.map((x) => snap(x.path));
          return r._query ? r.get() : snap(r.path);
        },
        getAll: async (...refs) => {
          if (wrote) throw new Error('memDb: read after write in a transaction (Firestore refuses it)');
          return refs.map((x) => snap(x.path));
        },
        set: w((r, d, o) => write(r.path, d, o)),
        update: w((r, d) => update(r.path, d)),
        create: w((r, d) => create(r.path, d)),
        delete: w((r) => store.delete(r.path)),
      };
      try {
        return await fn(tx);
      } catch (e) {
        restore(backup);
        throw e;
      }
    },
    batch() {
      const ops = [];
      const b = {
        set: (r, d, o) => (ops.push(() => write(r.path, d, o)), b),
        update: (r, d) => (ops.push(() => update(r.path, d)), b),
        create: (r, d) => (ops.push(() => create(r.path, d)), b),
        delete: (r) => (ops.push(() => store.delete(r.path)), b),
        commit: async () => {
          const backup = snapshotStore();
          try {
            for (const op of ops) op();
          } catch (e) {
            restore(backup);
            throw e;
          }
        },
      };
      return b;
    },
    async getAll(...refs) {
      return refs.map((r) => snap(r.path));
    },
    data: (path) => (store.has(path) ? clone(store.get(path)) : undefined),
    paths: (coll) => [...store.keys()].filter((k) => k.startsWith(`${coll}/`) && segs(k).length === segs(coll).length + 1),
    dump: () => Object.fromEntries([...store].map(([k, v]) => [k, clone(v)])),
    get transactions() {
      return txSeq;
    },
  };
  return db;
}
