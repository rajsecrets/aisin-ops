// Participant dashboard (task T27): where the page's records come from. Reads only: the browser never writes here;
// every change (switch, next cohort, leave, claim) is a link to the page and callable that own it.
//
//   loadParticipant(store, { cohortId, browserZone })   -> the input of buildParticipant (cohort-participant.model.js)
//     Reads the person's member record, then the cohort, the group and its sessions, the person's requests, and the
//     extras only the server can give (marks, names, curriculum, docs, make-up groups, reflection, certificate,
//     server time). A piece that fails is left empty and listed in input.problems; only the member lookup is required.
//
//   firestoreStore({ db, fs, uid })      -> the Firestore part of a store (fs is the SDK's firestore module, passed
//     in so this file never imports Firebase and tests run on a fake). Each read is one the COHORT SYSTEM v2 rules
//     allow a participant: members where uid == me, cohorts/{id}, groups/{id} (they are in memberUids), sessions where
//     groupId == theirs, requests where requesterUid == me.
//   callableExtras(call)                 -> the extras part, over the participantDashboard callable (see
//     cohort-participant.INTEGRATION-T27.md for its contract)
//
// The store interface (each may return a value or a promise):
//   viewer() members() cohort(id) group(id) sessions(groupId) requests(cohortId) extras({cohortId, zone})
//   classRows(docId)   optional: this week's rows in the class doc, [{ uid, text, at }] (Group A, one bounded read)

import { MEMBER } from '../../../../shared/schemas/cohort-limits.js';
import { isZone } from '../../../../shared/time.js';
import { ms } from './cohort-participant.model.js';
import { docIdOf, thisWeekClass } from './cohort-participant.group.js';
import { readRows } from '../docs/part-log.js';

async function safe(problems, what, fn, fallback) {
  try {
    const v = await fn();
    return v ?? fallback;
  } catch (e) {
    problems.push({ what, code: e?.code || e?.message || String(e) });
    return fallback;
  }
}

/** The participant record to show: the one asked for, else an open one, else the latest closed one. */
export function pickMember(members, cohortId) {
  const mine = (members || []).filter((m) => m && m.role === 'participant');
  if (cohortId) return mine.find((m) => m.cohortId === cohortId) || null;
  const newest = (a, b) => (ms(b.updatedAt) ?? 0) - (ms(a.updatedAt) ?? 0);
  const open = mine.filter((m) => !MEMBER.closedStatuses.includes(m.status)).sort(newest);
  return open[0] || mine.sort(newest)[0] || null;
}

export async function loadParticipant(store, { cohortId, browserZone } = {}) {
  const problems = [];
  const me = (await safe(problems, 'viewer', () => store.viewer?.(), null)) || {};
  const members = await store.members();
  const member = pickMember(members, cohortId);
  if (!member) return { now: Date.now(), zone: isZone(browserZone) ? browserZone : 'UTC', me, problems };

  // the profile zone wins over the browser's (LOGIC 5.1); the browser's is only a fallback
  const zone = isZone(member.tz) ? member.tz : isZone(browserZone) ? browserZone : 'UTC';
  const [cohort, group, requests, extras] = await Promise.all([
    safe(problems, 'cohort', () => store.cohort(member.cohortId), null),
    member.groupId ? safe(problems, 'group', () => store.group(member.groupId), null) : null,
    safe(problems, 'requests', () => store.requests(member.cohortId), []),
    safe(problems, 'extras', () => store.extras?.({ cohortId: member.cohortId, zone }), {}),
  ]);
  const sessions = group ? await safe(problems, 'sessions', () => store.sessions(group.id), []) : [];
  const x = extras || {};
  const now = ms(x.serverNow) ?? Date.now(); // display only: no check here trusts it (LOGIC 0.1 Now)
  // Group A: the rows of this week's class doc only, in one bounded read, and only for a link to one of our docs
  const week = group ? thisWeekClass(sessions, group.id, now) : null;
  const docId = week && store.classRows ? docIdOf(x.docs?.[week.number]) : '';
  const classRows = docId ? { number: week.number, rows: await safe(problems, 'rows', () => store.classRows(docId), null) } : null;
  return {
    now,
    zone,
    me: { ...me, name: x.me?.name || me.name || '' },
    cohort: cohort ? { id: member.cohortId, ...cohort } : null,
    member,
    group: group ? { id: member.groupId, ...group } : null,
    sessions,
    visits: x.visits || [],
    marks: x.marks || null,
    sent: x.sent || [],
    people: x.people || {},
    curriculum: x.curriculum || [],
    docs: x.docs || {},
    makeUps: x.makeUps || [],
    requests,
    reflection: x.reflection || null,
    certificate: x.certificate || null,
    links: x.links || {},
    publishAt: x.publishAt ?? null,
    pickBy: x.pickBy ?? null,
    classRows,
    problems,
  };
}

const withId = (d) => (d?.exists?.() ? { id: d.id, ...d.data() } : null);

/** The reads the rules allow a participant, over the Firestore web SDK module `fs`. */
export function firestoreStore({ db, fs, uid, name = '' }) {
  const { collection, doc, getDoc, getDocs, query, where } = fs;
  const all = async (q) => (await getDocs(q)).docs.map((d) => ({ id: d.id, ...d.data() }));
  return {
    viewer: () => ({ uid, name }),
    members: () => all(query(collection(db, 'members'), where('uid', '==', uid))),
    cohort: async (id) => withId(await getDoc(doc(db, 'cohorts', id))),
    group: async (id) => withId(await getDoc(doc(db, 'groups', id))),
    sessions: (groupId) => all(query(collection(db, 'sessions'), where('groupId', '==', groupId))),
    requests: (cohortId) => all(query(collection(db, 'requests'), where('requesterUid', '==', uid), where('cohortId', '==', cohortId))),
    // the rows of one class doc, the read Docs' preview makes (the Docs rules: a member reads it once it is open)
    classRows: (docId) => readRows(fs, db, docId),
  };
}

/** The extras, from the participantDashboard callable: call(name, data) resolves to its data. */
export function callableExtras(call) {
  return { extras: ({ cohortId, zone }) => call('participantDashboard', { cohortId, zone }) };
}
