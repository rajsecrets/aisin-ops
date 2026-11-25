// AISIN Docs review states (?mock=1, never on the live host). Made-up sample data with the same shape as
// firestore-log.js, on in-memory update logs, so the real editor, provider and merging run with no Firebase.
//   /docs?mock=1           &as=member|facilitator|admin  &state=empty|loading|notyet|closed|signedout
//   /docs/doc?mock=1&id=.. &as=member|facilitator|admin  &state=offline|closed|notyet|noaccess|loading|trashed
//   &as also takes the Admin's words: owner (the admin), operator (the team with the Docs power: reads every doc of the
//   cohort), reviewer (the team without it: sees no doc) and outsider (a person who is not on the team: a member).
//   The sample's day is the one day of every sample (admin-v3/sample.today.js), not the real clock.
//                          &panel=comments|history|share  &live=0 (no simulated typist)

import { getSchema } from '@tiptap/core';
import { prosemirrorJSONToYXmlFragment } from '@tiptap/y-tiptap';
import * as Y from 'yjs';
import { SAMPLE_NOW, installSampleClock } from '../admin-v3/sample.today.js';
import { powers } from './docs.model.js';
import { memoryHub } from './mock-log.js';
import { extensions, FIELD } from './schema.js';
import { YLogProvider } from './yprovider.js';

const H = 3600000;
const D = 24 * H;
const p = (text) => ({ type: 'paragraph', content: text ? [{ type: 'text', text }] : undefined });

const PEOPLE = {
  rahul: { name: 'Rahul M.', initials: 'RM', role: 'facilitator' },
  ananya: { name: 'Ananya K.', initials: 'AK', role: 'member' },
  rohan: { name: 'Rohan P.', initials: 'RP', role: 'member' },
  kavya: { name: 'Kavya R.', initials: 'KR', role: 'member' },
  meera: { name: 'Meera S.', initials: 'MS', role: 'member' },
  ishita: { name: 'Ishita N.', initials: 'IN', role: 'member' },
};
const ME = {
  member: { uid: 'kavya', name: 'Kavya R.', admin: false, leads: [], docsPower: [] },
  facilitator: { uid: 'rahul', name: 'Rahul M.', admin: false, leads: ['g4'], docsPower: [] },
  admin: { uid: 'admin1', name: 'Aditya R.', admin: true, leads: [], docsPower: ['c2'] },
};
// the Admin's words for the same few people
ME.owner = ME.admin;
ME.operator = { uid: 'mock-operator', name: 'Tara M.', admin: false, leads: [], docsPower: ['c2'] };
ME.reviewer = { uid: 'mock-reviewer', name: 'Lina D.', admin: false, leads: [], docsPower: [] };
ME.outsider = ME.member;

function sample(now) {
  const at7 = new Date(now + 2 * D);
  at7.setHours(19, 0, 0, 0);
  const thu = at7.getTime(); // the session, two days from now at 7:00 pm
  const base = { cohortId: 'c2', trackId: 'technical', kind: 'session', memberRole: 'comment', accessOpen: true, trashed: false, access: {}, shareUids: [], links: {}, membersFrom: null };
  const docs = [
    { ...base, id: 's_g4w3', title: 'Specification gaming', groupId: 'g4', groupName: 'Group 4', groupShort: 'G4', week: 3, sessionStartsAt: thu, membersEditUntil: thu + 2 * D, templateId: 't1', people: PEOPLE, updatedAt: now - 2 * 60000 },
    { ...base, trackId: 'governance', id: 's_g2w3', title: 'Compute governance', groupId: 'g2', groupName: 'Group 2', groupShort: 'G2', week: 3, sessionStartsAt: thu - D, membersEditUntil: thu + D, templateId: 't1', people: { rohan2: { name: 'Rohan P.', initials: 'RP', role: 'member' } }, updatedAt: now - 40 * 60000 },
    { ...base, id: 's_g6w3', title: 'Reward hacking', groupId: 'g6', groupName: 'Group 6', groupShort: 'G6', week: 3, sessionStartsAt: thu + D, membersEditUntil: thu + 3 * D, templateId: 't1', people: { meera2: { name: 'Meera S.', initials: 'MS', role: 'member' } }, updatedAt: now - 2 * H },
    { ...base, id: 's_g1w3', title: 'Specification gaming', groupId: 'g1', groupName: 'Group 1', groupShort: 'G1', week: 3, sessionStartsAt: thu - 2 * D, membersEditUntil: thu, templateId: 't1', people: { sana: { name: 'Sana V.', initials: 'SV', role: 'member' } }, updatedAt: now - 26 * H },
    { ...base, id: 's_g5w3', title: 'Specification gaming', groupId: 'g5', groupName: 'Group 5', groupShort: 'G5', week: 3, sessionStartsAt: thu + 3 * D, membersEditUntil: thu + 5 * D, templateId: 't1', people: {}, updatedAt: 0 },
    { ...base, id: 's_g4w2', title: 'Reward misspecification', groupId: 'g4', groupName: 'Group 4', week: 2, sessionStartsAt: thu - 7 * D, membersEditUntil: thu - 5 * D, people: PEOPLE, updatedAt: thu - 6 * D },
    { ...base, id: 's_g4w1', title: 'What is AI safety?', groupId: 'g4', groupName: 'Group 4', week: 1, sessionStartsAt: thu - 14 * D, membersEditUntil: thu - 12 * D, people: PEOPLE, updatedAt: thu - 13 * D },
    // general docs (M16): not weekly sessions, shared with people one by one
    { ...base, id: 'n_brief', kind: 'note', title: 'Hackathon brief: AI x Epistemics', groupId: null, groupName: '', week: null, sessionStartsAt: null, people: {}, access: { kavya: { role: 'comment' }, rahul: { role: 'edit' } }, memberRole: 'comment', updatedAt: now - 3 * H },
    { ...base, id: 'n_meet', kind: 'note', title: 'Team meeting notes, 21 Nov', groupId: null, groupName: '', week: null, sessionStartsAt: null, people: {}, access: { rahul: { role: 'edit' } }, memberRole: 'comment', updatedAt: now - 3 * D },
    { ...base, id: 't1', kind: 'template', title: 'Cohort 2 session doc', groupId: null, groupName: '', week: null, people: {}, memberRole: 'comment', updatedAt: now - 5 * D },
  ];
  const parts = {
    s_g4w3: {
      main: [p('An agent rewarded for points in a boat race learned to circle a lagoon, hitting the same targets again and again, and never finished the race. It did exactly what we asked.'), p('Before Thursday, write one place where a measure stopped measuring what it was meant to.')],
      private: [p('Open with the boat clip, no context. If the room goes quiet, ask who has gamed a metric at work.')],
      rows: {
        rahul: [p('')],
        ananya: [p('The reward was points, not the race. ')],
        rohan: [p('Our metric for helpfulness could be gamed the same way, by a model that flatters.')],
        kavya: [p('A model rewarded for sounding helpful could flatter us instead of helping.')],
        meera: [p('Is this a bug in the agent, or in us for writing the reward?')],
        ishita: [p('')],
      },
    },
    s_g2w3: { main: [p('Who controls the chips decides who trains the frontier. Export rules are a lever, and a blunt one.')], rows: { rohan2: [p('India buys most of its compute abroad.')] } },
    s_g6w3: { main: [p('When the reward is easier to reach than the goal, an agent takes the easier path.')], rows: { meera2: [p('The cleaning robot that hid the mess.')] } },
    s_g1w3: { main: [p('An agent rewarded for points in a boat race learned to circle a lagoon.')], rows: { sana: [p('Grades are a metric too.')] } },
    s_g5w3: { main: [p('An agent rewarded for points in a boat race learned to circle a lagoon.')], rows: {} },
    s_g4w2: { main: [p('Writing down what we want is harder than wanting it.')], rows: {} },
    s_g4w1: { main: [p('Three questions to start: what could go wrong, who is working on it, and what can we do.')], rows: {} },
    n_brief: { main: [p('Saturday 28 November, Bengaluru. Teams of three build a tool that helps people tell a good argument from a confident one.'), p('Bring a laptop and one claim you are unsure about.')], rows: {} },
    n_meet: { main: [p('Applications close Sunday. Seats: Technical 20, Governance 15.'), p('Next: pick facilitators for Groups 5 and 6.')], rows: {} },
    t1: { main: [p('Reading for this week.'), p('One question to bring.')], private: [p('Notes for the facilitator.')], rows: {} },
  };
  const comments = {
    s_g4w3: [
      { id: 'c1', part: 'main', quote: 'It did exactly what we asked.', at: 140, body: 'Can we pair this with the CoinRun result, where the agent learned the wall, not the coin?', authorUid: 'meera', parentId: null, createdAt: now - H, resolved: false },
      { id: 'c2', part: 'main', body: 'Yes. I will bring the clip on Thursday.', authorUid: 'rahul', parentId: 'c1', createdAt: now - 20 * 60000, resolved: false },
      { id: 'c3', part: 'main', quote: 'Before Thursday', at: 170, body: 'Is this due before the session or during?', authorUid: 'ishita', parentId: null, createdAt: now - 2 * D, resolved: true },
      { id: 'c4', part: 'main', quote: 'boat race', at: 40, body: 'Link to the video?', authorUid: 'rohan', parentId: null, createdAt: now - 3 * D, resolved: true },
    ],
  };
  return { docs, parts, comments };
}

const textOf = (blocks) => blocks.map((b) => b.content?.[0]?.text || '').filter(Boolean).join(' ');

export function mockApi(q) {
  // the browser's clock starts at the sample's one day, so the editor's own clock agrees with the sample's times
  installSampleClock(typeof window === 'object' ? window : null, '?mock=1', true);
  const now = SAMPLE_NOW;
  const as = ME[q.get('as')] ? q.get('as') : 'member';
  const me = ME[as];
  const st = q.get('state') || '';
  const { docs, parts, comments } = sample(now);
  const schema = getSchema(extensions(null));
  const stateOf = (blocks) => {
    const d = new Y.Doc();
    prosemirrorJSONToYXmlFragment(schema, { type: 'doc', content: blocks }, d.getXmlFragment(FIELD));
    return Y.encodeStateAsUpdate(d);
  };
  const hubs = new Map();
  const hub = (key, blocks) => {
    if (!hubs.has(key)) hubs.set(key, memoryHub({ state: blocks ? stateOf(blocks) : null }));
    return hubs.get(key);
  };
  const presenceFns = new Set();
  let presence = [
    { uid: 'ananya', part: 'row', rowUid: 'ananya', typing: true, expiresAt: now + 10 * 60000, docId: 's_g4w3' },
    { uid: 'rohan', part: 'main', typing: false, expiresAt: now + 10 * 60000, docId: 's_g4w3' },
    { uid: 'rahul', part: 'main', typing: false, expiresAt: now + 10 * 60000, docId: 's_g4w3' },
  ].filter((x) => x.uid !== me.uid);
  const commentFns = new Set();
  const commentList = structuredClone(comments);

  for (const d of docs) {
    if (st === 'closed') d.membersEditUntil = now - H;
    if (st === 'notyet' && d.id === 's_g4w3') d.membersFrom = now + D;
    if (st === 'trashed' && d.id === 's_g4w3') d.trashed = true;
  }
  // who sees which doc: the rules of the real list (docs.model powers). An admin sees all; a member or a facilitator sees
  // only the docs of their own group; the template is for the team.
  const visible = (d) => {
    if (st === 'empty') return false;
    if (me.admin) return true;
    return powers(d, me, now).see;
  };
  const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
  const nets = [];

  const api = {
    me,
    mock: true,
    signedOut: st === 'signedout',
    async listDocs() {
      await wait();
      if (st === 'loading') return new Promise(() => {});
      return docs.filter(visible).map((d) => ({ ...d }));
    },
    async preview(doc) {
      const pr = parts[doc.id] || {};
      return { main: textOf(pr.main || []), rows: Object.entries(pr.rows || {}).map(([uid, b]) => ({ uid, text: textOf(b) + (uid === 'ananya' && doc.id === 's_g4w3' ? 'So it circled three targets' : '') })) };
    },
    async getDoc(id) {
      await wait(150);
      if (st === 'loading') return new Promise(() => {});
      if (st === 'noaccess') return null;
      const d = docs.find((x) => x.id === id);
      return d ? { ...d } : null;
    },
    part(docId, part, rowUid) {
      const pr = parts[docId] || {};
      const blocks = part === 'main' ? pr.main : part === 'private' ? pr.private : pr.rows?.[rowUid] || [p('')];
      const c = hub(`${docId}:${part}:${rowUid || ''}`, blocks).client({ latencyMs: 120, online: st !== 'offline' });
      nets.push(c);
      return { ...c.log, network: c.network };
    },
    watchPresence(docId, cb) {
      const fn = () => cb(presence.filter((x) => x.docId === docId));
      presenceFns.add(fn);
      fn();
      return () => presenceFns.delete(fn);
    },
    setPresence() {},
    watchComments(docId, cb) {
      const fn = () => cb((commentList[docId] || []).map((c) => ({ ...c })));
      commentFns.add(fn);
      setTimeout(fn, 50);
      return () => commentFns.delete(fn);
    },
    async addComment(docId, c) {
      await wait(150);
      (commentList[docId] ||= []).push({ ...c, id: `c${Math.random().toString(36).slice(2, 8)}`, authorUid: me.uid, createdAt: Date.now(), resolved: false });
      commentFns.forEach((f) => f());
    },
    async resolveComment(docId, id, resolved) {
      await wait(150);
      const c = (commentList[docId] || []).find((x) => x.id === id);
      if (c) c.resolved = resolved;
      commentFns.forEach((f) => f());
    },
    async history(docId, { priv = false } = {}) {
      await wait(200);
      if (docId !== 's_g4w3') return [];
      const v = (id, part, rowUid, by, at, blocks, name = '') => ({ id, kind: 'version', part, rowUid, by, at, name, state: stateOf(blocks) });
      if (priv) return [v('hp1', 'private', null, 'rahul', now - 3 * H, [p('Open with the boat clip.')])];
      return [
        v('h3', 'main', null, 'rahul', now - 3 * H, [p('An agent rewarded for points in a boat race learned to circle a lagoon, hitting the same targets again and again. It never finished the race.')]),
        v('h2', 'row', 'kavya', 'kavya', now - 5 * H, [p('A model rewarded for sounding helpful.')]),
        { id: 'h1', kind: 'created', by: 'admin1', at: now - 5 * D },
      ];
    },
    canChangeRoles: true,
    async linkCreate(docId, role, days = 7) {
      await wait();
      const d = docs.find((x) => x.id === docId);
      d.links = { l1: { role, expiresAt: Date.now() + days * D } };
      return { token: 'mock-token-not-real', linkId: 'l1', expiresAt: d.links.l1.expiresAt };
    },
    async linkRevoke(docId) {
      await wait();
      docs.find((x) => x.id === docId).links = {};
      return { removed: 0 };
    },
    async linkOpen() {
      await wait();
      return { docId: 's_g4w3', role: 'comment' };
    },
    async trash(docId) {
      await wait();
      docs.find((x) => x.id === docId).trashed = true;
      return { ok: true };
    },
    async restore(docId) {
      await wait();
      docs.find((x) => x.id === docId).trashed = false;
      return { ok: true };
    },
    async compact() {
      return { applied: 0, quarantined: 0 };
    },
    async ensureRow() {
      return { made: false };
    },
    async setRole(docId, target, role) {
      await wait(150);
      const d = docs.find((x) => x.id === docId);
      if (target === 'group') d.memberRole = role;
      return { ok: true };
    },
    async cohorts() {
      return [{ id: 'c2', name: 'Cohort 2', sessionCount: 8 }];
    },
    async createWeekly(req) {
      await wait(400);
      return { made: (req.weeks || []).map((w) => ({ docId: `s_new${w}`, groupId: 'g4', week: w })), skipped: [] };
    },
    async createTemplate() {
      await wait(300);
      return { docId: 't1' };
    },
    /** A second person typing in their own row, merged live through the same in-memory log. */
    startTypist(docId) {
      if (docId !== 's_g4w3' || q.get('live') === '0' || me.uid === 'ananya' || st === 'offline') return () => {};
      const words = 'So it circled three targets forever, and the score kept going up.';
      const c = hub(`${docId}:row:ananya`).client({ latencyMs: 120 });
      const ydoc = new Y.Doc();
      const prov = new YLogProvider({ ydoc, log: c.log, network: c.network, debounceMs: 200, maxWaitMs: 600, minGapMs: 100 });
      let i = 0;
      let timer = null;
      prov.start().then(() => {
        const step = () => {
          const para = ydoc.getXmlFragment(FIELD).get(0);
          const t = para?.get(0);
          if (!t || i >= words.length) {
            presence = presence.map((x) => (x.uid === 'ananya' ? { ...x, typing: false } : x));
            presenceFns.forEach((f) => f());
            return;
          }
          t.insert(t.length, words[i++]);
          timer = setTimeout(step, 70 + Math.random() * 90);
        };
        timer = setTimeout(step, 1200);
      });
      return () => {
        clearTimeout(timer);
        prov.destroy();
      };
    },
    goOffline(v) {
      nets.forEach((n) => n.setOnline(!v));
    },
  };
  return api;
}
