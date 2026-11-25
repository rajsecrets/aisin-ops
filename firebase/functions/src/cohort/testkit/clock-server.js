// The fast clock hook of the real-life run (task W9; test/e2e-cohort/config.mjs CLOCK_URL). A tiny HTTP server on
// 127.0.0.1 that the browser run POSTs { now: <ms> } to at every clock move. Each move:
//   1. stores { now, wall } at _testkit/clock in the emulator Firestore (emulator.js turns it back into now())
//   2. fires every due job of the T04 ledger (jobs/{id}, status Scheduled, runAt <= now) through the functions
//      emulator's task function (default cohortJobs), the same path Cloud Tasks takes in production
// GET  /         { now, iso, moves, dispatched, problems }   the state, for the harness report
// GET  /mail     the mail/{id} outbox, newest last            GET /calls   the fakes' calls (_testkit_calls)
//
// Dev only: refuses to start unless FIRESTORE_EMULATOR_HOST (and every other emulator host) is local and the project
// is demo-aisin (guard.js), and it listens on the loopback address only.

import { createServer } from 'node:http';
import { assertSafeEnv, DEMO_PROJECT } from './guard.js';
import { CLOCK_DOC, CALLS } from './emulator.js';

const LOCAL_URL = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\]):\d{1,5}$/;

export async function startClockServer({ port = 8790, env = process.env, functionsUrl = env.E2E_FUNCTIONS_EMU || 'http://127.0.0.1:5001', region = 'asia-south1', jobsFunction = 'cohortJobs', log = () => {} } = {}) {
  assertSafeEnv({ mode: 'emulator', env, projectId: DEMO_PROJECT });
  if (!LOCAL_URL.test(functionsUrl)) throw new Error(`Refusing: functions emulator "${functionsUrl}" is not local`);
  const [{ initializeApp, getApps }, { getFirestore, Timestamp }] = await Promise.all([import('firebase-admin/app'), import('firebase-admin/firestore')]);
  const app = getApps().find((a) => a.name === 'aisin-clock') || initializeApp({ projectId: DEMO_PROJECT }, 'aisin-clock');
  const db = getFirestore(app);
  const taskUrl = `${functionsUrl}/${DEMO_PROJECT}/${region}/${jobsFunction}`;

  const state = { now: null, moves: 0, dispatched: 0, problems: [], notWired: false };
  const problem = (p) => {
    if (state.problems.length < 200) state.problems.push(p);
    log(`clock problem: ${p}`);
  };

  async function fireDue(now) {
    let snap;
    try {
      snap = await db.collection('jobs').where('status', '==', 'Scheduled').where('runAt', '<=', Timestamp.fromMillis(now)).get();
    } catch (e) {
      problem(`jobs query failed: ${e.message}`);
      return 0;
    }
    let n = 0;
    // oldest first; on the same instant a window opens and closes before anything judges it (attendance.js arms the
    // close and the judge for one time, and a judge that finds the window still open waits for nothing)
    const rank = (j) => (/Open$/.test(j) ? 0 : /Close$/.test(j) ? 1 : /Judge$/.test(j) ? 3 : 2);
    const at = (d) => d.data().runAt?.toMillis?.() ?? 0;
    const due = [...snap.docs].sort((x, y) => at(x) - at(y) || rank(x.data().job) - rank(y.data().job));
    for (const d of due) {
      const j = d.data();
      const payload = { job: j.job, objectRef: j.objectRef, version: j.version, cohortId: j.cohortId, trackId: j.trackId ?? null, data: j.data ?? null, runAt: j.runAt?.toMillis?.() ?? now, hop: 0 };
      try {
        const r = await fetch(taskUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ data: payload }) });
        if (r.status === 404) {
          if (!state.notWired) problem(`${taskUrl} is 404: the ${jobsFunction} task function is not exported in firebase/functions/index.js`);
          state.notWired = true;
          return n;
        }
        if (!r.ok) problem(`job ${j.job} ${d.id}: ${r.status} ${(await r.text()).slice(0, 200)}`);
        else n++;
      } catch (e) {
        problem(`job ${j.job} ${d.id}: ${e.message}`);
      }
    }
    return n;
  }

  async function move(now) {
    await db.doc(CLOCK_DOC).set({ now, wall: Date.now(), iso: new Date(now).toISOString() });
    state.now = now;
    state.moves++;
    // a job may queue the next one for the same instant: a few rounds, never forever
    let total = 0;
    for (let round = 0; round < 5; round++) {
      const n = await fireDue(now);
      total += n;
      if (!n) break;
    }
    state.dispatched += total;
    return total;
  }

  const send = (res, code, body) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const list = async (coll, order) => (await db.collection(coll).orderBy(order).limit(500).get()).docs.map((d) => ({ id: d.id, ...d.data() }));

  const server = createServer(async (req, res) => {
    try {
      const path = new URL(req.url, 'http://x').pathname;
      if (req.method === 'POST') {
        let raw = '';
        for await (const c of req) raw += c;
        const body = raw ? JSON.parse(raw) : {};
        const now = typeof body.now === 'number' ? body.now : Date.parse(body.now);
        if (!Number.isFinite(now)) return send(res, 400, { error: 'body must be { now: <ms or ISO> }' });
        const fired = await move(now);
        return send(res, 200, { now, iso: new Date(now).toISOString(), fired, notWired: state.notWired });
      }
      if (path === '/mail') return send(res, 200, await list('mail', 'createdAt').catch(async () => (await db.collection('mail').get()).docs.map((d) => ({ id: d.id, ...d.data() }))));
      if (path === '/calls') return send(res, 200, await list(CALLS, 'at').catch(() => []));
      return send(res, 200, { ...state, iso: state.now ? new Date(state.now).toISOString() : null });
    } catch (e) {
      problem(`request failed: ${e.message}`);
      return send(res, 500, { error: e.message });
    }
  });
  await new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', ok);
  });
  const url = `http://127.0.0.1:${server.address().port}`;
  log(`clock hook on ${url}, jobs through ${taskUrl}`);
  return { url, state, move, close: () => new Promise((ok) => server.close(() => ok())) };
}
