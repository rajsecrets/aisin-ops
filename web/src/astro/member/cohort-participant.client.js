// Participant dashboard (task T27): the browser side. Vanilla module, bundled by Astro from cohort-participant.astro.
// Reads only (cohort-participant.data.js); renders with cohort-participant.view.js; never writes.
//
// Which cohort: data-cohort on #cp-root, else ?cohort=<id>, else the person's open participant record.
// Which tab: the hash (#today, #course, #group, #me), else ?tab=, else Today. Tabs switch at once (no motion).
// LIVE: signs in through /firebase/firebase-auth.js (same SDK and app as the account pages), reads Firestore with the
//   rules' participant reads and calls participantDashboard (asia-south1) for marks, names and the rest.
// Review states (off on aisafetyindia.org): ?mock=1&state=<cohort-participant.mock.js STATES>&zone=<IANA zone>.

import { buildParticipant } from './cohort-participant.model.js';
import { callableExtras, firestoreStore, loadParticipant } from './cohort-participant.data.js';
import { sampleInput } from './cohort-participant.mock.js';
import { render, renderMessage } from './cohort-participant.view.js';

const LIVE_HOST = /^((www|app)\.)?aisafetyindia\.(org|com)\.?$/i;
const TAB_IDS = ['today', 'course', 'group', 'me'];

function browserZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function tabFromUrl(q) {
  const h = location.hash.replace(/^#/, '');
  if (TAB_IDS.includes(h)) return h;
  // a week link (#course-3) opens the Course tab
  if (/^course-\d+$/.test(h)) return 'course';
  const t = q.get('tab');
  return TAB_IDS.includes(t) ? t : 'today';
}

function showTab(root, tab, focus) {
  const shell = root.querySelector('.cp-shell');
  if (!shell) return;
  shell.dataset.active = tab;
  for (const p of root.querySelectorAll('.cp-panel')) p.hidden = p.dataset.tab !== tab;
  for (const a of root.querySelectorAll('[data-tab-link]')) {
    if (a.dataset.tabLink === tab) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  const h = root.querySelector(`.cp-panel[data-tab="${tab}"] h1`);
  if (focus && h) h.focus({ preventScroll: true });
  const week = /^#course-\d+$/.test(location.hash) && root.querySelector(location.hash);
  if (week) {
    const d = week.querySelector('details');
    if (d) d.open = true;
    week.scrollIntoView({ block: 'center' });
  }
  else if (focus) window.scrollTo(0, 0);
}

async function upgrade(root) {
  // the runtime copy, so the face library loads from /vendor/ beside it (avatar.js resolves it from its own URL)
  try {
    const A = await import(/* @vite-ignore */ '/cohort/avatar.js');
    await A.upgradeAvatars(root);
  } catch {
    /* the initials stay */
  }
}

let liveCall = null; // the callable helper, once signed in (the claim button uses it)

const CLAIM_SAY = {
  ok: 'Thank you. We asked your facilitator to confirm.',
  fail: 'That did not send. Please try again.',
};

// show(data): the last known data for this person and cohort, painted before the fresh read finishes (cohort/cache.js:
// one person per tab, wiped on sign-out; a failed refresh keeps what is on screen)
async function liveInput(cohortId, zone, show) {
  const A = await import(/* @vite-ignore */ '/firebase/firebase-auth.js');
  const user = await new Promise((res) => {
    const off = A.auth.onAuthStateChanged((u) => {
      off();
      res(u);
    });
  });
  if (!user) return { signin: true };
  const sdk = Promise.all([import(/* @vite-ignore */ `${A.SDK}/firebase-firestore.js`), import(/* @vite-ignore */ `${A.SDK}/firebase-functions.js`)]);
  sdk.catch(() => {});
  const fetcher = async () => {
    const [fs, { getFunctions, httpsCallable, connectFunctionsEmulator }] = await sdk;
    const fns = getFunctions(A.app, 'asia-south1');
    if (A.EMULATOR) connectFunctionsEmulator(fns, location.hostname, 5001);
    const call = async (name, data) => (await httpsCallable(fns, name, { timeout: 30000 })(data)).data;
    liveCall = call;
    const store = { ...firestoreStore({ db: A.db, fs, uid: user.uid, name: user.displayName || '' }), ...callableExtras(call) };
    return loadParticipant(store, { cohortId, browserZone: zone });
  };
  let C = null;
  try {
    C = await import(/* @vite-ignore */ '/cohort/cache.js');
  } catch {
    /* no cache: the page waits as before */
  }
  if (!C) return fetcher();
  return C.paint(`course:${cohortId || '-'}:${zone}`, user.uid, fetcher, (d, { stale }) => stale && show?.(d));
}

export async function start(root) {
  if (!root) return;
  const q = new URLSearchParams(location.search);
  const mock = !LIVE_HOST.test(location.hostname) && q.get('mock') === '1';
  const cohortId = root.dataset.cohort || q.get('cohort') || '';
  const zone = browserZone();
  root.innerHTML = renderMessage('loading');

  const draw = (input) => {
    const vm = buildParticipant(input);
    root.innerHTML = render(vm, tabFromUrl(q));
    const bar = root.querySelector('.cp-bar i');
    if (bar) bar.style.width = `${Number(bar.dataset.share) || 0}%`;
    showTab(root, tabFromUrl(q), false);
    upgrade(root);
  };
  let input;
  let stale = null;
  try {
    input = mock
      ? sampleInput(q.get('state') || 'before', { zone: q.get('zone') || 'Asia/Kolkata' })
      : await liveInput(cohortId, zone, (d) => {
          // the last known course, with the clock of now (the old one would say a finished session is live)
          if (!d || d.signin) return;
          stale = JSON.stringify(d);
          try {
            draw({ ...d, now: Date.now() });
          } catch {
            stale = null;
          }
        });
  } catch (e) {
    console.warn('[DASHBOARD]', e?.code || e?.message || e);
    root.innerHTML = renderMessage('error');
    return;
  }
  if (input?.signin) {
    root.innerHTML = renderMessage('signin');
    const a = root.querySelector('#cp-signin');
    if (a) a.href = `/signin?next=${encodeURIComponent(location.pathname + location.search)}`;
    return;
  }

  // nothing changed since the last known course: leave the page as it is (no redraw, no flicker)
  if (stale === null || JSON.stringify(input) !== stale) draw(input);

  root.addEventListener('click', async (e) => {
    const cl = e.target.closest?.('[data-claim]');
    if (cl && root.contains(cl)) {
      const say = root.querySelector('.cp-claim-say');
      cl.disabled = true;
      try {
        if (!mock) {
          if (!liveCall) throw new Error('signed-out');
          await liveCall('attendanceClaim', { sessionId: cl.dataset.claim });
        }
        if (say) say.textContent = CLAIM_SAY.ok;
        cl.hidden = true;
      } catch (err) {
        console.warn('[DASHBOARD] claim', err?.code || err?.message || err);
        if (say) say.textContent = CLAIM_SAY.fail;
        cl.disabled = false;
      }
      return;
    }
    // the Before you join sheet (a native dialog: Esc and the focus trap come with it)
    const op = e.target.closest?.('[data-sheet]');
    if (op && root.contains(op)) {
      root.querySelector(`#${op.dataset.sheet}`)?.showModal();
      return;
    }
    const dlg = e.target.closest?.('dialog');
    if (dlg && (e.target === dlg || e.target.closest('[data-close]'))) {
      dlg.close();
      return;
    }
    if (dlg && e.target.closest('a')) dlg.close();
    const a = e.target.closest?.('a[href^="#"]');
    if (!a || !root.contains(a)) return;
    const id = a.getAttribute('href').slice(1);
    const tab = TAB_IDS.includes(id) ? id : /^course-\d+$/.test(id) ? 'course' : null;
    if (!tab) return;
    e.preventDefault();
    history.pushState(null, '', `#${id}`);
    showTab(root, tab, true);
  });
  window.addEventListener('popstate', () => showTab(root, tabFromUrl(new URLSearchParams(location.search)), true));
}

start(document.getElementById('cp-root'));
