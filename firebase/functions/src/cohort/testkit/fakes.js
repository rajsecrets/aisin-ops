// The recording fakes of the real-life run (task G13): push, Slack, the Ask me first list and the undo holds.
// Google Calendar and Meet reuse T20's fake (test/cohort-calendar-fake.js); the Slack workspace is T21's fake from
// test/cohort-slack.test.js, lifted here unchanged in behaviour so the kit can use it (that test keeps its own copy).

import { SlackError } from '../slack.js';

export { fakeGoogle } from '../../../test/cohort-calendar-fake.js';

// Push (T29 through Firebase Cloud Messaging). Both shapes the modules use land here:
//   checkin   push.send({ uid, title, body, path, dedupeKey, testMode })
//   feedback  notify.send({ uid, kind, cohortId, data })
export function fakePush({ clock } = {}) {
  const sent = [];
  const seen = new Set();
  const send = async (m) => {
    if (m?.dedupeKey && seen.has(m.dedupeKey)) return { duplicate: true };
    if (m?.dedupeKey) seen.add(m.dedupeKey);
    sent.push({ n: sent.length + 1, at: clock ? clock.now() : Date.now(), ...structuredClone(m ?? {}) });
    return { sent: true };
  };
  return { send, sent, to: (uid) => sent.filter((p) => p.uid === uid), clear: () => (sent.length = 0) };
}

// T21's fake Slack workspace: users by email, private channels, and errors to throw per method (a list, in order).
export function fakeSlack({ users = {}, fail = {}, autoJoin = true } = {}) {
  const ws = { users: { ...users }, channels: new Map(), calls: [] };
  let nextUser = 1;
  const maybeFail = (method) => {
    const q = fail[method];
    if (q && q.length) {
      const e = q.shift();
      if (e) throw e;
    }
  };
  ws.join = (email) => {
    const k = String(email).toLowerCase();
    ws.users[k] ??= `SU${nextUser++}`;
    return ws.users[k];
  };
  ws.client = {
    async createChannel({ name, isPrivate }) {
      ws.calls.push(['create', name]);
      maybeFail('create');
      if ([...ws.channels.values()].some((c) => c.name === name)) throw new SlackError('name_taken', { method: 'conversations.create' });
      const id = `C${ws.channels.size + 1}`;
      ws.channels.set(id, { id, name, isPrivate, members: new Set() });
      return { id, name };
    },
    async findChannel({ name }) {
      ws.calls.push(['find', name]);
      const c = [...ws.channels.values()].find((x) => x.name === name);
      return c ? { id: c.id, name: c.name } : null;
    },
    async lookupByEmail({ email }) {
      ws.calls.push(['lookup']);
      maybeFail('lookup');
      const k = String(email).toLowerCase();
      // autoJoin: everyone is already in the workspace (the run can turn it off to test "pending")
      const id = ws.users[k] ?? (autoJoin ? ws.join(k) : undefined);
      if (!id) throw new SlackError('users_not_found', { method: 'users.lookupByEmail' });
      return { id };
    },
    async invite({ channel, user }) {
      ws.calls.push(['invite', channel, user]);
      maybeFail('invite');
      const c = ws.channels.get(channel);
      if (!c) throw new SlackError('channel_not_found', { method: 'conversations.invite' });
      if (c.members.has(user)) throw new SlackError('already_in_channel', { method: 'conversations.invite' });
      c.members.add(user);
      return {};
    },
    async kick({ channel, user }) {
      ws.calls.push(['kick', channel, user]);
      maybeFail('kick');
      const c = ws.channels.get(channel);
      if (!c?.members.has(user)) throw new SlackError('not_in_channel', { method: 'conversations.kick' });
      c.members.delete(user);
      return {};
    },
  };
  ws.count = (kind) => ws.calls.filter((c) => c[0] === kind).length;
  ws.channel = (name) => [...ws.channels.values()].find((c) => c.name === name) || null;
  ws.membersOf = (name) => [...(ws.channel(name)?.members ?? [])];
  return ws;
}

// The Ask me first list (LOGIC 1.1 object 30) as the modules call it: add(tx, item), resolve(tx, { kind, subject })
export function fakeApprovals({ db, clock }) {
  const log = [];
  const idOf = (kind, subject) => `${kind}_${String(subject).replace(/[^A-Za-z0-9_-]/g, '-')}`.slice(0, 400);
  return {
    log,
    async add(tx, a) {
      const id = idOf(a.kind, a.subject);
      tx.set(db.collection('approvals').doc(id), { ...structuredClone(a), state: 'Waiting', createdAt: clock.stamp() }, { merge: true });
      log.push({ op: 'add', id, at: clock.now(), ...structuredClone(a) });
      return { id };
    },
    async resolve(tx, r) {
      const id = idOf(r.kind, r.subject);
      tx.set(db.collection('approvals').doc(id), { state: 'Done', resolvedBy: r.by ?? null, reason: r.reason ?? null, doneAt: clock.stamp() }, { merge: true });
      log.push({ op: 'resolve', id, at: clock.now(), ...structuredClone(r) });
    },
    waiting: () => log.filter((x) => x.op === 'add' && !log.some((y) => y.op === 'resolve' && y.id === x.id)),
  };
}

// The 10 second undo in T16's shape (undo.js createUndoService): hold({ cohort, actor, kind, objectRef, payload, jobKey,
// seconds? }) -> { holdId, runAt, seconds }; cancel({ holdId, caller }) -> { ok }. The hold is a task on the kit queue
// named by its kind, so the kit routes it to the module's executor (onboarding.undoExecutors); cancel takes it off.
export function fakeUndo({ tasks, clock, seconds: defaultSeconds = 10 }) {
  const holds = new Map();
  let n = 0;
  return {
    holds,
    // the first G13 shape (hold({ key, job, uid }) -> { undoId, until }; cancel({ undoId, uid }) -> boolean) still works
    async hold({ cohort, actor, kind, objectRef, payload, jobKey, seconds = defaultSeconds, key, job, uid } = {}) {
      const name = kind ?? job;
      const base = jobKey ?? key ?? `${name}:${objectRef}:${++n}`;
      const holdId = `undo_${String(base).replace(/[^A-Za-z0-9_:-]/g, '-')}`;
      const runAt = clock.now() + seconds * 1000;
      tasks.add({ key: `undo:${holdId}`, name, runAt, payload });
      holds.set(holdId, { uid: actor?.uid ?? uid ?? null, cohortId: cohort?.id ?? null, runAt, until: runAt, kind: name, objectRef });
      return { holdId, runAt, seconds, undoId: holdId, until: runAt };
    },
    async cancel({ holdId, caller, undoId, uid } = {}) {
      const id = holdId ?? undoId;
      const who = caller?.uid ?? uid;
      const h = holds.get(id);
      const ok = !!h && !(who && h.uid && who !== h.uid) && clock.now() < h.runAt && !!tasks.cancel(`undo:${id}`, 'undone');
      return holdId === undefined && undoId !== undefined ? ok : { ok };
    },
  };
}
