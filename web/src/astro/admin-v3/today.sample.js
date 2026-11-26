// The new Admin (v3), Today, sample mode only (?mock=1, never on the live host). Today's sample (admin-v2/today.mock.js)
// was written with its own ids ("cohort-2", class "d-2", group "grp-d"); the sidebar, Classes and People samples use
// "mock-cohort-2", "mock-cohort-2-g004-s2" and so on. A link from Today therefore opened "That class is not in this
// cohort". This file gives Today's sample the other samples' ids, and points the two approvals that are about a person
// at that person's page (the sample People list has the people), so every link on Today lands on its item.
// Nothing here runs on the live site: the live ids are the same on every page.

const LETTERS = 'abcdef';
const group = (l) => `mock-cohort-2-g00${LETTERS.indexOf(l) + 1}`;

import { isLiveHost } from '../../../../shared/sites.js';
import { waitShell } from '../admin-v2/inbox.kit.js';

/** One string with the other samples' ids. */
export function sampleId(s) {
  return String(s)
    .replace(/\bcohort-(\d)(?!\d)/g, 'mock-cohort-$1')
    .replace(/\bgrp-([a-f])\b(?!-)/g, (_, l) => group(l))
    .replace(/(^|\/)([a-f])-(\d)$/, (_, pre, l, n) => `${pre}${group(l)}-s${n}`);
}

/** Every id in the sample, in values and in keys. */
export function alignIds(x) {
  if (typeof x === 'string') return sampleId(x);
  if (x instanceof Date || x == null || typeof x !== 'object') return x;
  if (Array.isArray(x)) return x.map(alignIds);
  return Object.fromEntries(Object.entries(x).map(([k, v]) => [sampleId(k), alignIds(v)]));
}

/** The sample input of Today with the ids of the other samples, and a link to the person for each person approval. */
export async function sampleInput(mockInput, opts, peopleSample, wants = () => true) {
  const input = alignIds(mockInput(opts));
  for (const [cohortId, d] of Object.entries(input.data || {})) {
    if (!wants(cohortId)) continue; // a cohort the person holds no power in: nothing of it is shown, so nothing is looked up
    for (const a of d.approvals || []) {
      const cls = /^sessions\/(.+)$/.exec(a.subjectRef || '');
      if (cls) {
        a.href = `/admin-v2/sessions?cohort=${encodeURIComponent(cohortId)}#session-${cls[1]}`;
        continue;
      }
      const m = /^members\/[^_]+_(.+)$/.exec(a.subjectRef || '');
      if (!m) continue;
      const first = String(input.people?.[m[1]]?.name || '').split(' ')[0];
      const uid = first ? await peopleSample(cohortId, first) : null;
      if (uid) a.href = `/admin-v2/people?cohort=${encodeURIComponent(cohortId)}${a.kind === 'attendanceClaim' ? '&correct=1' : ''}#person-${uid}`;
    }
  }
  return input;
}

/**
 * The sample's viewer is the frame's person, so Today shows only what that person's powers cover (the page's own rules,
 * admin-v2/today.model.js, do the cutting: a task needs the power and the cohort). An admin keeps the sample's admin.
 */
export function viewerFromShell(input, me) {
  if (!me || me.role === 'admin') return input;
  return { ...input, viewer: { ...input.viewer, uid: me.uid, name: me.name, role: me.role, powers: me.powers || {} }, eventsReadable: true };
}

/**
 * Review state &state=next (sample only): no class is going on, so Home shows the next class. The class in progress is
 * marked held, as if it had ended and been checked in.
 */
export function withoutLive(input) {
  for (const d of Object.values(input.data || {})) {
    for (const s of d.sessions || []) if (s.status === 'Live') Object.assign(s, { status: 'Held', checkIn: { result: 'Held', by: 'system', at: input.now } });
  }
  return input;
}

/**
 * A reviewer's applications left to read in the sample: the Applications sample's own queue (the same count its page
 * shows), for each cohort the person holds the Review power in. [] for anyone without it.
 */
export async function sampleReads(me) {
  const ids = Object.entries(me?.powers || {})
    .filter(([, p]) => Array.isArray(p) && p.includes('review'))
    .map(([id]) => id);
  if (!ids.length || me?.role === 'admin') return [];
  try {
    const [{ mockApi }, A] = await Promise.all([import('../admin-v2/applications.client.js'), import('./applications.view.js')]);
    const api = await mockApi({ state: '' }, { me });
    const open = Object.entries(api.cohorts || {}).find(([, c]) => c.status === 'open')?.[0] || 'all';
    const q = A.queueOf(api.apps, { q: '', cohort: open, track: '', status: '', sort: 'new' }, api.me, A.NO_FILTER);
    return ids.map((cohortId) => ({ cohortId, left: q.todo.length, done: q.done, all: q.all }));
  } catch {
    return [];
  }
}

/**
 * Starts the page. Sample mode (?mock=1, not on the live host, and not the loading or error states) mounts Today with
 * the aligned sample; everything else is admin v2's boot, unchanged.
 */
export async function bootToday({ esc, views, boot }) {
  const live = isLiveHost(location.hostname);
  const q = live ? new URLSearchParams() : new URLSearchParams(location.search);
  const state = q.get('state');
  if (q.get('mock') !== '1' || state === 'loading' || state === 'error') return boot({ esc, views });
  const root = document.getElementById('today');
  if (!root) return null;
  // who is looking: the frame's person. When the frame's gate is up (not on the team) nothing is built or read.
  const shell = await waitShell();
  const me = (window.aisinShell || shell)?.me;
  if (me?.role !== 'admin' && me?.role !== 'operator') return null;
  const [{ mountToday }, { mockInput }] = await Promise.all([import('../admin-v2/today.client.js'), import('../admin-v2/today.mock.js')]);
  views.useEscape(esc);
  const opts = { as: q.get('as') || 'admin', zone: q.get('tz') || 'home', state: state === 'new-org' ? 'empty' : state === 'next' ? 'full' : state || 'full' };
  const reads = await sampleReads(me);
  // the People sample (about 41 KB) is read only when an approval is about a person, the first time one is looked up
  let people = null;
  const peopleSample = async (cohortId, first) => {
    try {
      people ||= (await import('../admin-v2/people.mock.js')).mockBackend({ as: 'owner' });
      const r = await people.listPeople({ cohortId, tab: 'participants', filter: null, trackId: null, view: 'checklist', q: first, cursor: null, limit: 25 });
      return r.items.find((p) => String(p.name).startsWith(first))?.uid || null;
    } catch {
      return null;
    }
  };
  try {
    const wants = (id) => me.role === 'admin' || !!(me.powers?.[id]?.length || me.powers?.['*']?.length);
    const load = async () => {
      const input = viewerFromShell(await sampleInput(mockInput, opts, peopleSample, wants), me);
      if (state === 'next') withoutLive(input);
      return { ...input, reads };
    };
    await mountToday(root, { load, api: { snooze: () => new Promise((r) => setTimeout(r, 40)) }, views });
  } catch (e) {
    console.warn('[TODAY] sample', e?.code || e);
    root.innerHTML = views.renderError();
  }
  return null;
}
