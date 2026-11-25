// Admin > Decisions (task T12): the page controller. Inlined after decisions.view.js in ONE module script, so page(),
// sheet(), toast(), typedOk(), hardBlocks() and errorText() are in scope. D (the page data) is written by the page in
// place of __DATA__ in decisions.body.html: { mock } (the ?mock=1 sample).
//
// Data: LIVE by default through the callables decisionsOverview, previewDecisionBatch, sendDecisionBatch and
// undoDecisionBatch (asia-south1). The cohort is ?cohort=<id> (the AdminV2 cohort switcher sets it).
// Review states (never on the live host): ?mock=1 &state=ready|blocked|held|sent|off|over &sheet=preview &typed=1
//   &gate=signed-out|no-access &w=phone
/* global D */

const Q = new URLSearchParams(location.search);
if (/^((www|apps?)\.)?aisafetyindia\.(org|com)\.?$/i.test(location.hostname)) ['mock', 'state', 'sheet', 'typed', 'gate'].forEach((k) => Q.delete(k));
const MOCK = Q.get('mock') === '1';
const root = document.getElementById('dz');
const layer = document.getElementById('dz-layer');
const toasts = document.getElementById('dz-toasts');
const live = document.getElementById('dz-live');
const UI = { overview: null, open: null, typed: '', overSeatsConfirmed: false, busy: false, error: '', held: null, opener: null };

// ----- the data source -----
function mockApi() {
  const M = JSON.parse(JSON.stringify(D.mock));
  const state = Q.get('state') || 'ready';
  const tr = M.tracks[0];
  if (state === 'blocked') tr.blocks = [{ code: 'unscored', n: 4 }];
  if (state === 'off') { tr.mode = 'off'; tr.blocks = [{ code: 'off', n: 1 }]; }
  if (state === 'over') tr.blocks = [{ code: 'overSeats', n: 2 }];
  if (state === 'sent') { tr.total = 0; tr.counts = M.empty; tr.blocks = [{ code: 'empty', n: 1 }]; tr.lastSent = M.lastSent; }
  if (state === 'held') tr.held = { batchId: 'mock-batch', runAt: Date.now() + 8000, by: { name: 'You' } };
  const wait = (ms = 350) => new Promise((r) => setTimeout(r, ms));
  return {
    async overview() { await wait(); return { cohort: M.cohort, tracks: M.tracks.map(({ people, ...t }) => t), canSend: true }; },
    async preview(trackId) { await wait(); return { ...M.tracks.find((t) => t.track.id === trackId), cohort: M.cohort }; },
    async send(d) {
      await wait(500);
      const t = M.tracks.find((x) => x.track.id === d.trackId);
      const runAt = Date.now() + t.undoSeconds * 1000;
      t.held = { batchId: `mock-${d.trackId}`, runAt };
      setTimeout(() => { if (t.held) { t.lastSent = { ...M.lastSent, total: t.total }; t.held = null; t.total = 0; t.counts = M.empty; t.blocks = [{ code: 'empty', n: 1 }]; } }, t.undoSeconds * 1000 + 1500);
      return { batchId: t.held.batchId, runAt, undoSeconds: t.undoSeconds, total: t.total };
    },
    async undo(batchId) { await wait(250); const t = M.tracks.find((x) => x.held?.batchId === batchId); if (t) t.held = null; return { state: 'Undone' }; },
  };
}

async function liveApi() {
  const fb = await import('./firebase/firebase-auth.js');
  const { app, auth, SDK } = fb;
  const [{ getFunctions, httpsCallable }, A] = await Promise.all([import(`${SDK}/firebase-functions.js`), import(`${SDK}/firebase-auth.js`)]);
  await new Promise((res) => { const off = A.onAuthStateChanged(auth, () => { off(); res(); }); });
  if (!auth.currentUser) throw Object.assign(new Error('signed out'), { gate: 'signed-out' });
  const call = async (name, data) => (await httpsCallable(getFunctions(app, 'asia-south1'), name, { timeout: 60000 })(data)).data;
  const cohortId = Q.get('cohort') || '';
  if (!cohortId) throw Object.assign(new Error('no cohort'), { gate: 'no-cohort' });
  return {
    overview: () => call('decisionsOverview', { cohortId }),
    preview: (trackId) => call('previewDecisionBatch', { cohortId, trackId }),
    send: (d) => call('sendDecisionBatch', { cohortId, ...d }),
    undo: (batchId) => call('undoDecisionBatch', { batchId }),
  };
}

let API;

// ----- drawing -----
function draw() {
  const a = document.activeElement;
  const key = a && root.contains(a) && a.dataset?.act ? `[data-act="${CSS.escape(a.dataset.act)}"]${a.dataset.track ? `[data-track="${CSS.escape(a.dataset.track)}"]` : ''}` : null;
  root.innerHTML = page(UI.overview, { now: Date.now() });
  if (key) root.querySelector(key)?.focus();
}
function drawSheet() {
  if (!UI.open) { layer.innerHTML = ''; return; }
  const focused = document.activeElement?.id;
  const pos = document.activeElement?.selectionStart;
  layer.innerHTML = sheet(UI.open, UI);
  const el = focused && document.getElementById(focused);
  if (el) { el.focus(); if (pos != null && el.setSelectionRange) el.setSelectionRange(pos, pos); }
}
function drawToast() {
  if (!UI.held) { toasts.innerHTML = ''; return; }
  const left = Math.max(0, Math.ceil((UI.held.runAt - Date.now()) / 1000));
  toasts.innerHTML = toast({ ...UI.held, left });
}
function say(text) { live.textContent = ''; setTimeout(() => { live.textContent = text; }, 30); }
function gate(kind) {
  const words = {
    'signed-out': ['Sign in to see decisions', 'Use your team account.'],
    'no-access': ['You need the Decide places power', 'Ask an admin to give it to you for this cohort.'],
    'no-cohort': ['Pick a cohort first', 'Use the cohort switcher at the top of the sidebar.'],
    error: ['This page did not load', 'Check your connection and reload. Nothing was sent.'],
  }[kind] || ['This page did not load', 'Reload to try again.'];
  root.innerHTML = `<div class="dz-gate"><h1 id="dz-title" tabindex="-1">${esc(words[0])}</h1><p>${esc(words[1])}</p></div>`;
}

async function load() {
  try {
    UI.overview = await API.overview();
    const held = UI.overview.tracks.find((t) => t.held && t.held.runAt > Date.now());
    if (held && !UI.held) UI.held = { batchId: held.held.batchId, runAt: held.held.runAt, total: held.total, trackName: held.track.name };
    draw();
  } catch (e) {
    gate(e?.gate || (e?.code === 'functions/permission-denied' ? 'no-access' : e?.code === 'functions/unauthenticated' ? 'signed-out' : 'error'));
  }
}

// ----- actions -----
async function openSheet(trackId, opener) {
  UI.opener = opener || null;
  UI.typed = ''; UI.overSeatsConfirmed = false; UI.error = ''; UI.busy = false;
  try { UI.open = await API.preview(trackId); } catch (e) { say(errorText(e)); return; }
  if (MOCK && Q.get('typed') === '1') UI.typed = UI.open.track.name;
  drawSheet();
  document.getElementById('dz-sh-h')?.focus();
}
function closeSheet() {
  UI.open = null; drawSheet();
  UI.opener?.focus?.();
}
async function sendNow() {
  const p = UI.open;
  if (!p || UI.busy || !typedOk(UI.typed, p.track) || hardBlocks(p, UI.overSeatsConfirmed).length) return;
  UI.busy = true; UI.error = ''; drawSheet();
  try {
    const r = await API.send({ trackId: p.track.id, typedTrackName: UI.typed, previewKey: p.previewKey, overSeatsConfirmed: UI.overSeatsConfirmed });
    UI.held = { batchId: r.batchId, runAt: r.runAt, total: r.total ?? p.total, trackName: p.track.name };
    UI.open = null; drawSheet();
    say(`Sending ${UI.held.total} decisions for ${p.track.name} in ${r.undoSeconds} seconds. Undo is in the message at the bottom.`);
    await load();
    toasts.querySelector('.dz-undo')?.focus();
  } catch (e) {
    UI.busy = false; UI.error = errorText(e); drawSheet();
  }
}
async function undoNow(batchId) {
  try {
    await API.undo(batchId);
    UI.held = null; drawToast();
    say('Undone. Nothing was sent.');
  } catch (e) {
    say(errorText(e));
  }
  await load();
}

document.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (act === 'open') openSheet(b.dataset.track, b);
  else if (act === 'close') closeSheet();
  else if (act === 'send') sendNow();
  else if (act === 'undo') undoNow(b.dataset.batch);
});
document.addEventListener('input', (ev) => {
  if (ev.target.id === 'dz-typed') { UI.typed = ev.target.value; UI.error = ''; drawSheet(); }
});
document.addEventListener('change', (ev) => {
  if (ev.target.id === 'dz-over') { UI.overSeatsConfirmed = ev.target.checked; drawSheet(); }
});
document.addEventListener('keydown', (ev) => {
  if (!UI.open) return;
  if (ev.key === 'Escape' && !UI.busy) { ev.preventDefault(); closeSheet(); }
  if (ev.key === 'Enter' && ev.target.id === 'dz-typed') { ev.preventDefault(); sendNow(); }
  if (ev.key === 'Tab') { // keep focus inside the sheet
    const f = [...layer.querySelectorAll('button:not([disabled]), input, summary, [tabindex="-1"]')].filter((x) => x.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
    else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
  }
});

// the countdowns: one tick a second while a batch is held (text only, nothing moves, so reduced motion is respected)
setInterval(() => {
  if (!UI.held) return;
  if (Date.now() >= UI.held.runAt) { UI.held = null; drawToast(); load(); return; }
  drawToast();
  if (UI.overview) draw();
}, 1000);

(async () => {
  const g = MOCK ? Q.get('gate') : null;
  if (g) { gate(g); return; }
  try { API = MOCK ? mockApi() : await liveApi(); } catch (e) { gate(e?.gate || 'error'); return; }
  await load();
  if (MOCK && Q.get('sheet') === 'preview' && UI.overview?.tracks?.[0]) openSheet(UI.overview.tracks[0].track.id);
})();
