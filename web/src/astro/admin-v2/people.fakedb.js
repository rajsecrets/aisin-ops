// Admin People and Sessions (task T30): a small in-memory stand-in for the parts of the Firestore Admin SDK that
// people.server.js and sessions.server.js use, so the review states (?mock=1) and node --test run the real server code
// with no Firebase at all. Not a general Firestore: only what those two files call.
//
//   const db = fakeDb([{ path: 'members/c_u', data: {...} }, ...])
//   db.collection(name).where(f, op, v).orderBy(f, dir).startAfter(v).limit(n).select(...).get()
//   db.collection(name).where(...).count().get()  ->  { data: () => ({ count }) }
//   db.doc(path).get() / set(data) / update(patch);  db.getAll(...refs);  db.collection(name).add(data)
//   DOC_ID (pass as deps.documentId()) orders and filters by the document id, as FieldPath.documentId() does.
//   db.reads counts documents read (aggregations count 1 per query), for the load tests.
//
// fakeTimeline(db) is personTimeline / objectTimeline of events.js (T02) over the same store, newest first, paged.
// Ops: array-contains-any, == (a missing field never matches, an explicit null matches null), !=, <, <=, >, >=, in, array-contains.

export const DOC_ID = Object.freeze({ fakeDocumentId: true });

const toCmp = (v) => {
  if (v instanceof Date) return v.getTime();
  if (v && typeof v.toMillis === 'function') return v.toMillis();
  return v;
};

function getPath(data, field) {
  let cur = data;
  for (const k of field.split('.')) {
    if (cur == null || typeof cur !== 'object' || !Object.hasOwn(cur, k)) return { has: false };
    cur = cur[k];
  }
  return { has: true, value: cur };
}

function test(doc, [field, op, value]) {
  const got = field === DOC_ID ? { has: true, value: doc.id } : getPath(doc.data, field);
  if (!got.has) return false;
  const a = toCmp(got.value);
  const b = Array.isArray(value) ? value.map(toCmp) : toCmp(value);
  switch (op) {
    case '==':
      return a === b;
    case '!=':
      return a !== b && a !== null;
    case '<':
      return a < b;
    case '<=':
      return a <= b;
    case '>':
      return a > b;
    case '>=':
      return a >= b;
    case 'in':
      if (b.length > 30) throw new Error("fakeDb: 'in' takes at most 30 values");
      return b.includes(a);
    case 'array-contains-any':
      if (b.length > 30) throw new Error("fakeDb: 'array-contains-any' takes at most 30 values");
      return Array.isArray(got.value) && got.value.map(toCmp).some((x) => b.includes(x));
    case 'array-contains':
      return Array.isArray(got.value) && got.value.map(toCmp).includes(b);
    default:
      throw new Error(`fakeDb: op ${op}`);
  }
}

const clone = (v) => (v === undefined ? undefined : structuredClone(v));

function snap(id, path, data, ref) {
  return { id, ref, exists: data !== undefined, data: () => clone(data), get: (f) => getPath(data || {}, f).value };
}

export function fakeDb(docs = []) {
  const store = new Map();
  let auto = 0;
  const db = { reads: 0 };
  for (const d of docs) store.set(d.path, clone(d.data));

  const docRef = (path) => {
    const parts = path.split('/');
    const ref = {
      id: parts[parts.length - 1],
      path,
      async get() {
        db.reads += 1;
        return snap(ref.id, path, store.get(path), ref);
      },
      async set(data, opts) {
        store.set(path, opts?.merge ? { ...(store.get(path) || {}), ...clone(data) } : clone(data));
      },
      async update(patch) {
        if (!store.has(path)) throw Object.assign(new Error('not found'), { code: 5 });
        const next = store.get(path);
        for (const [k, v] of Object.entries(patch)) {
          const keys = k.split('.');
          let cur = next;
          for (const p of keys.slice(0, -1)) cur = cur[p] ??= {};
          cur[keys[keys.length - 1]] = clone(v);
        }
      },
      async delete() {
        store.delete(path);
      },
    };
    return ref;
  };

  function query(coll, filters = [], order = [], after = null, max = null) {
    const rows = () => {
      let out = [];
      for (const [path, data] of store) {
        const i = path.lastIndexOf('/');
        if (path.slice(0, i) !== coll) continue;
        const d = { id: path.slice(i + 1), path, data };
        if (filters.every((f) => test(d, f))) out.push(d);
      }
      const keyOf = (d, f) => (f === DOC_ID ? d.id : toCmp(getPath(d.data, f).value));
      const ord = order.length ? order : [[DOC_ID, 'asc']];
      out.sort((x, y) => {
        for (const [f, dir] of ord) {
          const a = keyOf(x, f);
          const b = keyOf(y, f);
          if (a === b) continue;
          const r = a < b ? -1 : 1;
          return dir === 'desc' ? -r : r;
        }
        return x.id < y.id ? -1 : x.id > y.id ? 1 : 0;
      });
      if (after) {
        const [f, dir] = ord[0];
        const v = toCmp(after[0]);
        out = out.filter((d) => {
          const k = keyOf(d, f);
          if (k === v && after.length > 1) return dir === 'desc' ? d.id < after[1] : d.id > after[1];
          return dir === 'desc' ? k < v : k > v;
        });
      }
      return max == null ? out : out.slice(0, max);
    };
    return {
      where: (f, op, v) => query(coll, [...filters, [f, op, v]], order, after, max),
      orderBy: (f, dir = 'asc') => query(coll, filters, [...order, [f, dir]], after, max),
      startAfter: (...v) => query(coll, filters, order, v, max),
      limit: (n) => query(coll, filters, order, after, n),
      select: () => query(coll, filters, order, after, max),
      count: () => ({
        async get() {
          db.reads += 1;
          const n = rows().length;
          return { data: () => ({ count: n }) };
        },
      }),
      async get() {
        const r = rows();
        db.reads += r.length || 1;
        const list = r.map((d) => snap(d.id, d.path, d.data, docRef(d.path)));
        return { docs: list, size: list.length, empty: !list.length };
      },
      doc: (id) => docRef(`${coll}/${id ?? `auto${String(++auto).padStart(6, '0')}`}`),
      async add(data) {
        const ref = docRef(`${coll}/auto${String(++auto).padStart(6, '0')}`);
        await ref.set(data);
        return ref;
      },
    };
  }

  db.collection = (name) => query(name);
  db.doc = (path) => docRef(path);
  db.getAll = async (...refs) => {
    db.reads += refs.length;
    return refs.map((r) => snap(r.id, r.path, store.get(r.path), r));
  };
  db.dump = () => [...store].map(([path, data]) => ({ path, data: clone(data) }));
  return db;
}

// events.js (T02) objectTimeline / personTimeline / sessionTimeline, over the fake store: entries whose objectRef is one
// of the refs (or, with ownActions, whose actorUid is the person), newest first, ties by id, paged with { at, id }.
export function fakeTimeline(db) {
  const page = async (match, { limit = 50, cursor = null } = {}) => {
    const n = Math.min(Math.max(limit, 1), 200);
    const all = db
      .dump()
      .filter((d) => d.path.startsWith('events/') && match(d.data))
      .map((d) => ({ id: d.path.slice(7), ...d.data, at: toCmp(d.data.at) }))
      .sort((x, y) => y.at - x.at || (x.id < y.id ? 1 : -1))
      .filter((e) => !cursor || e.at < cursor.at || (e.at === cursor.at && e.id < cursor.id));
    db.reads += Math.min(all.length, n) || 1;
    const items = all.slice(0, n);
    const last = items[items.length - 1];
    return { items, next: all.length > n && last ? { at: last.at, id: last.id } : null };
  };
  return {
    objectTimeline: (_db, objects, opts) => {
      const refs = new Set([].concat(objects));
      return page((e) => refs.has(e.objectRef), opts);
    },
    personTimeline: (_db, { uid, cohortIds = [], objects = [], ownActions = false, ...opts }) => {
      const refs = new Set([...cohortIds.map((c) => `members/${c}_${uid}`), ...objects]);
      const keep = new Set(cohortIds);
      return page((e) => refs.has(e.objectRef) || (ownActions && e.actorUid === uid && (!keep.size || keep.has(e.cohortId))), opts);
    },
    sessionTimeline: (_db, { sessionId, objects = [], ...opts }) => {
      const refs = new Set([`sessions/${sessionId}`, ...objects]);
      return page((e) => refs.has(e.objectRef), opts);
    },
  };
}
