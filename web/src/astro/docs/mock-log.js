// An in-memory update log with the same interface as firestore-log.js, for the provider tests and the ?mock=1 review
// states. One hub stands for one part's log on the server; each client gets a view with its own network switch, so a
// test can take one client offline, write in both, reconnect, and check that the two Y.Docs end up the same.

export function memoryHub({ state = null } = {}) {
  const entries = []; // [{ id, u }]
  const views = new Set();
  let n = 0;
  const hub = {
    entries,
    state,
    get size() {
      return entries.length;
    },
    client({ online = true, latencyMs = 0, refuse = null } = {}) {
      let up = online;
      const netFns = new Set();
      let deliver = null;
      let delivered = 0;
      const wait = () => (latencyMs ? new Promise((r) => setTimeout(r, latencyMs)) : Promise.resolve());
      const view = {
        push() {
          if (!deliver || !up || delivered >= entries.length) return;
          const list = entries.slice(delivered);
          delivered = entries.length;
          deliver(list);
        },
      };
      views.add(view);
      const network = {
        online: () => up,
        onChange(fn) {
          netFns.add(fn);
          return () => netFns.delete(fn);
        },
      };
      const log = {
        async load() {
          await wait();
          delivered = entries.length;
          return { state: hub.state, updates: entries.slice() };
        },
        subscribe(onAdd) {
          deliver = onAdd;
          view.push();
          return () => {
            deliver = null;
          };
        },
        async append(u) {
          await wait();
          if (!up) throw Object.assign(new Error('offline'), { code: 'unavailable' });
          if (refuse) throw Object.assign(new Error('refused'), { code: refuse });
          const id = `u${++n}`;
          entries.push({ id, u });
          for (const v of views) queueMicrotask(() => v.push());
          return id;
        },
      };
      return {
        log,
        network,
        setOnline(v) {
          up = v;
          for (const fn of netFns) fn();
          if (v) view.push();
        },
        setRefuse(code) {
          refuse = code;
        },
      };
    },
  };
  return hub;
}

/** A Map-backed stand-in for localStorage. */
export function memoryStore() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
}
