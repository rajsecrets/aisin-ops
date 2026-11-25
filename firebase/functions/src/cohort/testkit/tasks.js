// A Cloud Tasks stand-in you can step (task G13). Every timer of every cohort module lands in one queue, whichever
// of the four shapes the module was written against:
//
//   tasks.cloudTasks   { enqueue(payload, { id, scheduleTime }), delete(id) }   jobs.js createJobRunner deps.queue
//   tasks.jobs         { enqueue({ key, name, runAt, payload }), cancel(key) }  onboarding.js, checkin.js deps.jobs
//   tasks.scheduler    { enqueue({ key, runAt, data: { job } }), cancel(key) }  attendance, notplaced, requests, undo
//   tasks.waitlistJobs { schedule({ key, at, name, payload }), cancel(key) }    waitlist.js deps.jobs
//
// One key is one task: a second enqueue of a queued key does nothing (Cloud Tasks would refuse the name; the
// cloudTasks shape throws "already exists" like the real one, so the runner's dedupe path runs too).
//
// Stepping (the clock moves to each task's time before it runs, never backwards):
//   tasks.handle(name, fn)         fn(task) runs a task of that name; task = { key, name, runAt, payload, data }
//   tasks.useRunner(runner)        cloudTasks-shaped tasks go to runner.dispatch(payload) (the real T04 path)
//   tasks.next()                   the earliest queued task, or null
//   tasks.runNext()                advance to the next job and run it; returns the task (with status) or null
//   tasks.runDue({ until })        run every task due at or before `until` (default now), in time order, including
//                                  the ones those tasks queue; then the clock rests at `until`
//   tasks.runUntilDay(n)           runDue({ until: clock.day(n) })
//   tasks.list(filter?)            every task ever queued, with status queued|done|failed|cancelled|unhandled
//   tasks.pending(), tasks.unhandled(), tasks.byName(name)
// A task with no handler is marked unhandled and kept for review (strict: true throws instead). A handler that
// throws marks the task failed and the error goes up (throwOnError: false keeps going and records it).

import { toMs } from './clock.js';

const FINAL = new Set(['done', 'failed', 'cancelled', 'unhandled']);

export class TaskQueueError extends Error {
  constructor(message, task) {
    super(message);
    this.name = 'TaskQueueError';
    this.task = task;
  }
}

export function createTaskQueue({ clock, strict = false, throwOnError = true, maxSteps = 20000, afterTask = null } = {}) {
  if (!clock || typeof clock.now !== 'function') throw new TypeError('createTaskQueue needs the kit clock');
  const all = [];
  const byKey = new Map();
  const handlers = new Map();
  let runner = null;
  let seq = 0;
  const hooks = afterTask ? [afterTask] : [];

  function add({ key, name, runAt, payload, shape }) {
    if (typeof key !== 'string' || !key) throw new TypeError('task: key is required');
    const prev = byKey.get(key);
    if (prev && prev.status === 'queued') return { task: prev, created: false };
    const at = toMs(runAt) ?? clock.now();
    const task = {
      seq: ++seq,
      key,
      name: name || payload?.job || 'unnamed',
      runAt: at,
      payload: payload ?? null,
      data: payload ?? null,
      shape,
      status: 'queued',
      enqueuedAt: clock.now(),
      ranAt: null,
      result: undefined,
      error: null,
    };
    all.push(task);
    byKey.set(key, task);
    return { task, created: true };
  }

  function cancel(key, reason = 'cancelled') {
    const t = byKey.get(key);
    if (!t || t.status !== 'queued') return false;
    t.status = 'cancelled';
    t.result = { reason };
    return true;
  }

  const cloudTasks = {
    async enqueue(payload, { id, scheduleTime } = {}) {
      const key = id || `cloud-${seq + 1}`;
      const { created } = add({ key, name: payload?.job, runAt: scheduleTime, payload, shape: 'cloudTasks' });
      if (!created) throw Object.assign(new Error(`task-already-exists: ${key}`), { code: 'functions/task-already-exists' });
    },
    async delete(id) {
      if (!cancel(id, 'deleted')) throw Object.assign(new Error(`not found: ${id}`), { code: 'functions/not-found' });
    },
  };
  const jobs = {
    async enqueue({ key, name, runAt, payload }) {
      return add({ key, name, runAt, payload, shape: 'jobs' }).created;
    },
    async cancel(key) {
      return cancel(typeof key === 'string' ? key : key?.key);
    },
  };
  const scheduler = {
    async enqueue({ key, runAt, data }) {
      return add({ key, name: data?.job, runAt, payload: data, shape: 'scheduler' }).created;
    },
    async cancel(key) {
      return cancel(typeof key === 'string' ? key : key?.key);
    },
  };
  const waitlistJobs = {
    async schedule({ key, at, runAt, name, payload }) {
      return add({ key, name, runAt: at ?? runAt, payload, shape: 'waitlist' }).created;
    },
    async cancel(key) {
      return cancel(typeof key === 'string' ? key : key?.key);
    },
  };

  const queued = () => all.filter((t) => t.status === 'queued');
  const order = (a, b) => a.runAt - b.runAt || a.seq - b.seq;
  const next = () => queued().sort(order)[0] || null;

  async function run(task) {
    if (task.runAt > clock.now()) clock.set(task.runAt);
    task.ranAt = clock.now();
    const fn = handlers.get(task.name);
    try {
      if (fn) task.result = await fn(task);
      else if (task.shape === 'cloudTasks' && runner) task.result = await runner.dispatch(task.payload);
      else {
        task.status = 'unhandled';
        if (strict) throw new TaskQueueError(`no handler for task ${task.name} (${task.key})`, task);
        for (const h of hooks) await h(task);
        return task;
      }
      task.status = 'done';
    } catch (e) {
      if (task.status !== 'unhandled') task.status = 'failed';
      task.error = e;
      for (const h of hooks) await h(task);
      if (throwOnError || task.status === 'unhandled') throw e;
      return task;
    }
    for (const h of hooks) await h(task);
    return task;
  }

  async function runNext() {
    const t = next();
    return t ? run(t) : null;
  }

  async function runDue({ until } = {}) {
    const end = toMs(until) ?? clock.now();
    const ran = [];
    for (let i = 0; ; i++) {
      if (i >= maxSteps) throw new TaskQueueError(`runDue: more than ${maxSteps} tasks, a loop?`);
      const t = next();
      if (!t || t.runAt > end) break;
      ran.push(await run(t));
    }
    if (end > clock.now()) clock.set(end);
    return ran;
  }

  return {
    cloudTasks,
    jobs,
    scheduler,
    waitlistJobs,
    add: (t) => add({ shape: 'direct', ...t }).task,
    cancel,
    handle(name, fn) {
      if (typeof fn !== 'function') throw new TypeError(`handle(${name}): fn is required`);
      handlers.set(name, fn);
      return this;
    },
    handles: (name) => handlers.has(name),
    useRunner(r) {
      if (!r || typeof r.dispatch !== 'function') throw new TypeError('useRunner needs a jobs.js runner');
      runner = r;
      return this;
    },
    afterEach(fn) {
      hooks.push(fn);
    },
    next,
    runNext,
    runDue,
    runUntilDay: (n) => runDue({ until: clock.day(n) }),
    list: (filter) => (filter ? all.filter(filter) : [...all]),
    pending: () => queued().sort(order),
    unhandled: () => all.filter((t) => t.status === 'unhandled'),
    byName: (name) => all.filter((t) => t.name === name),
    get: (key) => byKey.get(key) || null,
    isFinal: (t) => FINAL.has(t.status),
  };
}
