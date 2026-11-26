// AISIN Docs: one part's update log on Firestore, the log interface yprovider.js expects. No imports: the Firestore
// functions (F) and the db are passed in, so the browser uses the gstatic SDK and the emulator test uses the npm one.
// docs/build/DOCS-DATA.md "Parts":
//   main     docs/{id}/parts/main     + /updates      u up to 65,536 bytes
//   row      docs/{id}/rows/{uid}     + /updates      u up to 32,768 bytes
//   private  docPrivate/{id}          + /updates      u up to 32,768 bytes
// Each update goes in one batch with docs/{id}/rate/{me} = {last, n, dayN} (review Y4, N1, N2). The rules keep at least
// 200 ms between my batches in one doc across all its parts, step n by one per batch and name the update uid_n, so a
// batch holds one update; dayN counts my batches today (UTC), at most DAY_CAP. Every part of a doc shares one gate: the
// next batch waits for the last one to be acknowledged plus RATE_MARGIN_MS, and the gate remembers the rate doc (read
// again after a refusal, for another tab of mine). The part document's `state` and `upTo` are server only.

export const RATE_MARGIN_MS = 260;
export const UPDATE_CAPS = Object.freeze({ main: 65536, row: 32768, private: 32768 });
export const DAY_CAP = 3000; // firestore.rules docRateShapeOk (review N2)

/** One gate per doc: the rate doc is per person per doc. */
export function makeGate() {
  return { last: Promise.resolve(), at: 0, rate: undefined, flip: false };
}

const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);
/** The next rate doc after prev ({last ms, n, dayN} or null). flip: guess the other side of UTC midnight. */
export function nextRate(prev, nowMs, flip = false) {
  if (!prev) return { n: 0, dayN: 1 };
  let same = utcDay(prev.last) === utcDay(nowMs);
  if (flip) same = !same;
  return { n: prev.n + 1, dayN: same ? prev.dayN + 1 : 1 };
}
const nearMidnight = (ms) => ms % 86400000 < 300000 || ms % 86400000 > 86100000;

export function partRef(F, db, docId, part, rowUid) {
  if (part === 'private') return F.doc(db, 'docPrivate', docId);
  if (part === 'row') return F.doc(db, 'docs', docId, 'rows', rowUid);
  return F.doc(db, 'docs', docId, 'parts', 'main');
}

/** Every row's plain text in one doc, in one bounded read (the server writes `text` and `upTo` with each snapshot):
 *  [{ uid, text, at }], at most `max` rows. Docs' preview and the member Group page both read rows this way. */
export const ROWS_MAX = 40;
export async function readRows(F, db, docId, max = ROWS_MAX) {
  const n = Math.max(1, Math.min(Number(max) || ROWS_MAX, ROWS_MAX));
  const ms = (t) => (t?.toMillis ? t.toMillis() : typeof t === 'number' ? t : null);
  const snap = await F.getDocs(F.query(F.collection(db, 'docs', docId, 'rows'), F.limit(n)));
  return snap.docs.map((r) => ({ uid: r.id, text: String(r.data().text || ''), at: ms(r.data().upTo) }));
}

export function makePartLog({ F, db, uid, docId, part, rowUid, gate = makeGate(), now = () => Date.now() }) {
  const ref = partRef(F, db, docId, part, rowUid);
  const updates = F.collection(ref, 'updates');
  let upTo = null;
  const ms = (t) => (t?.toMillis ? t.toMillis() : null);
  const tail = () => (upTo ? F.query(updates, F.where('at', '>=', F.Timestamp.fromMillis(upTo - 10000)), F.orderBy('at')) : F.query(updates, F.orderBy('at')));
  const entry = (d) => ({ id: d.id, u: d.data().u.toUint8Array() });
  const ok = (d) => !!d.data().u;
  return {
    async load() {
      const p = await F.getDoc(ref);
      const data = p.exists() ? p.data() : {};
      upTo = ms(data.upTo);
      const list = await F.getDocs(tail());
      return { state: data.state ? data.state.toUint8Array() : null, updates: list.docs.filter(ok).map(entry), text: data.text || '', epoch: data.epoch || 0 };
    },
    // the part document, written by the server only (review N3): epoch (a rebuild), full, pending, notSavedBy
    watch(onInfo) {
      return F.onSnapshot(ref, (s) => {
        const d = s.exists() ? s.data() : {};
        onInfo({ epoch: d.epoch || 0, full: d.full === true, pending: d.pending || 0, notSavedBy: Array.isArray(d.notSavedBy) ? d.notSavedBy : [] });
      }, () => {});
    },
    subscribe(onAdd, onErr) {
      return F.onSnapshot(
        tail(),
        (qs) => {
          const added = qs.docChanges().filter((c) => c.type === 'added' && ok(c.doc)).map((c) => entry(c.doc));
          if (added.length) onAdd(added);
        },
        onErr,
      );
    },
    append(u) {
      const run = async () => {
        const wait = gate.at + RATE_MARGIN_MS - now();
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        const rateRef = F.doc(db, 'docs', docId, 'rate', uid);
        if (gate.rate === undefined) {
          const s = await F.getDoc(rateRef);
          const d = s.exists() ? s.data() : null;
          gate.rate = d && Number.isInteger(d.n) ? { last: ms(d.last) ?? 0, n: d.n, dayN: d.dayN || 0 } : null;
        }
        const t = now();
        const next = nextRate(gate.rate, t, gate.flip);
        if (next.dayN > DAY_CAP) {
          gate.rate = undefined; // read again next time: the day may have turned
          throw Object.assign(new Error('day cap'), { code: 'docs/day-cap' });
        }
        const batch = F.writeBatch(db);
        const newRef = F.doc(updates, `${uid}_${next.n}`);
        batch.set(rateRef, { last: F.serverTimestamp(), n: next.n, dayN: next.dayN });
        batch.set(newRef, { u: F.Bytes.fromUint8Array(u), by: uid, at: F.serverTimestamp(), v: 1 });
        try {
          await batch.commit();
          gate.rate = { last: t, ...next };
          gate.flip = false;
        } catch (e) {
          // another tab of mine moved the counter, or the day turned: read the rate doc again before the next try
          gate.flip = !gate.flip && gate.rate !== null && nearMidnight(t);
          gate.rate = undefined;
          throw e;
        } finally {
          gate.at = now();
        }
        return newRef.id;
      };
      const p = gate.last.then(run, run);
      gate.last = p.catch(() => {});
      return p;
    },
  };
}
