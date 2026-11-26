// /account/feedback?session=<id> (task T23): the browser side of the weekly feedback form. Vanilla module, bundled by
// Astro from feedback.astro. Draws with feedback.view.js; the server (feedbackView, sendFeedback in
// firebase/functions/src/cohort/feedback.js) decides who may send, the window, the attendance mark and every time
// shown (already in the person's zone). The browser never writes to Firestore.
//
// Offline (G-A3, case 26): every server reply measures the device clock offset (feedback.queue.js). A Send that can not
// reach the server is queued on the device with the time it was written, shown as "Not sent yet", and sent again when
// the browser is back online or the page opens again. What the person types is kept as a draft until it is sent.
//
// Review states (never on the live host): ?mock=1 &state=open|sent|edit|done|visitor|queued|notYet|closed|void|
//   cancelled|facilitator|away|notExpected|signedOut|error|loading &fail=offline|closed (the next Send). Sample data
//   from feedback.mock.json.

import { isLiveHost } from '../../../../shared/sites.js';
import { createQueue, flush, isOffline, measureOffset } from './feedback.queue.js';
import { done, failed, loading, missingLink, page, signedOut } from './feedback.view.js';

const LIVE_HOST = { test: (h) => isLiveHost(h) }; // the live hosts: the one list in shared/sites.js

const newClientId = () => {
  try {
    return crypto.randomUUID().replace(/-/g, '');
  } catch {
    return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  }
};

function storage() {
  try {
    const s = window.localStorage;
    s.setItem('aisin.probe', '1');
    s.removeItem('aisin.probe');
    return s;
  } catch {
    const m = new Map();
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  }
}

// ---------- the two data sources, one interface ----------

function liveApi(queue) {
  let call = null;
  let authMod = null;
  const auth = async () => (authMod ||= await import(/* @vite-ignore */ '/firebase/firebase-auth.js'));
  const fn = async (name, data) => {
    const fb = await auth();
    if (!call) {
      const { getFunctions, httpsCallable } = await import(/* @vite-ignore */ `${fb.SDK}/firebase-functions.js`);
      const f = getFunctions(fb.app, 'asia-south1');
      call = (n, d) => httpsCallable(f, n, { timeout: 30000 })(d).then((r) => r.data);
    }
    const sentAt = Date.now();
    try {
      const r = await call(name, data);
      queue.saveClock(measureOffset({ sentAt, receivedAt: Date.now(), serverNow: r?.serverNow }));
      return r;
    } catch (e) {
      const code = String(e?.code || '').replace(/^functions\//, '');
      throw Object.assign(new Error(e?.message || 'Something went wrong. Try again.'), { code, details: e?.details });
    }
  };
  return {
    signedIn: async () => {
      const fb = await auth();
      return new Promise((res) => {
        const off = fb.auth.onAuthStateChanged((u) => {
          off();
          res(!!u);
        });
      });
    },
    view: (req) => fn('feedbackView', req),
    send: (req) => fn('sendFeedback', req),
  };
}

function mockApi(q, data) {
  const wait = () => new Promise((r) => setTimeout(r, 200));
  const st = q.get('state') || 'open';
  let failNext = q.get('fail');
  const base = { ...data.view, serverNow: Date.now() };
  const views = {
    open: base,
    edit: { ...base, state: 'sent', answer: data.answer },
    sent: { ...base, state: 'sent', answer: data.answer },
    done: { ...base, state: 'sent', answer: data.answer },
    visitor: { ...base, ...data.visitor },
  };
  return {
    signedIn: async () => st !== 'signedOut',
    async view() {
      await wait();
      if (st === 'error') throw Object.assign(new Error('We could not find this class. Open the form from your weekly email or the app.'), { code: 'not-found' });
      if (st === 'loading') return new Promise(() => {});
      return structuredClone(views[st] || { ...base, state: st, answer: st === 'closed' ? data.answer : null, hostSessionId: 'mock-host' });
    },
    async send(req) {
      await wait();
      if (failNext === 'offline') {
        failNext = null;
        throw Object.assign(new Error('offline'), { code: 'unavailable' });
      }
      if (failNext === 'closed') {
        failNext = null;
        throw Object.assign(new Error('This form has closed.'), { code: 'failed-precondition', details: { code: 'closed' } });
      }
      const v = views[st] || base;
      return { status: v.answer ? 'edited' : 'sent', markedPresent: true, asVisitor: !!v.asVisitor, closesText: v.closesText, serverNow: Date.now(), clientId: req.clientId };
    },
  };
}

// ---------- the screen ----------

export function start(root) {
  const q = new URLSearchParams(location.search);
  const mock = !LIVE_HOST.test(location.hostname) && q.get('mock') === '1';
  const sessionId = q.get('session') || (mock ? 'mock-session' : '');
  const queue = createQueue(storage());
  let zone = 'UTC';
  try {
    zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {}
  const mockData = (() => {
    try {
      return JSON.parse(document.getElementById('fbk-data')?.textContent || '{}');
    } catch {
      return {};
    }
  })();
  const api = mock ? mockApi(q, mockData) : liveApi(queue);
  // the sample stays on the links it draws ("Later", "Check in"), so they never drop into the sign-in gate
  if (mock) {
    const keep = () => root.querySelectorAll('a[href^="/"]').forEach((a) => {
      const u = new URL(a.getAttribute('href'), location.href);
      if (u.searchParams.get('mock') !== '1') { u.searchParams.set('mock', '1'); a.setAttribute('href', u.pathname + u.search + u.hash); }
    });
    new MutationObserver(keep).observe(root, { childList: true, subtree: true });
  }
  const S = { v: null, ui: { values: {}, private: '', privateOpen: false, errors: [], busy: false, result: null, queued: false, message: '', editing: false } };

  const draw = (focus) => {
    root.innerHTML = S.v ? page(S.v, S.ui) : loading();
    root.dataset.state = S.ui.queued ? 'queued' : S.ui.result && !S.ui.editing ? 'done' : S.v?.state || 'loading';
    if (focus) root.querySelector(focus)?.focus();
  };
  const show = (html, state) => {
    root.innerHTML = html;
    root.dataset.state = state;
    root.querySelector('h1')?.focus();
  };

  const saveDraft = () => {
    if (S.v && !S.ui.result) queue.saveDraft(sessionId, { values: S.ui.values, private: S.ui.private });
  };

  // read the form into ui state (names q-<id>)
  const collect = () => {
    const f = root.querySelector('form');
    if (!f || !S.v) return;
    for (const qn of S.v.form.questions) {
      const els = f.elements[`q-${qn.id}`];
      if (!els) continue;
      if (qn.kind === 'text') S.ui.values[qn.id] = els.value;
      else {
        const picked = [...(els.length !== undefined ? els : [els])].find((e) => e.checked);
        if (picked) S.ui.values[qn.id] = qn.kind === 'scale' ? Number(picked.value) : picked.value;
        else delete S.ui.values[qn.id];
      }
    }
    const p = f.elements['q-private'];
    if (p) S.ui.private = p.value;
  };

  const answersOut = () => {
    const out = {};
    for (const qn of S.v.form.questions) {
      const val = S.ui.values[qn.id];
      if (val !== undefined && val !== '') out[qn.id] = val;
    }
    return out;
  };

  const sent = (r) => {
    queue.clearDraft(sessionId);
    queue.remove(sessionId);
    S.ui = { ...S.ui, busy: false, queued: false, editing: false, result: r, message: '' };
    S.v.state = 'sent';
    S.v.answer = { values: { ...S.ui.values }, private: S.ui.private, credit: r.markedPresent === true };
    draw('#fbk-done-h');
  };

  async function submit() {
    collect();
    const missing = S.v.form.questions.filter((qn) => qn.required && S.ui.values[qn.id] === undefined).map((qn) => qn.id);
    if (missing.length) {
      S.ui.errors = missing;
      S.ui.message = '';
      draw(`[data-q="${missing[0]}"] input`);
      return;
    }
    S.ui.errors = [];
    S.ui.busy = true;
    S.ui.message = '';
    draw();
    // one clientId per answer the person meant to send: a retry or the queue never counts twice
    const item = { sessionId, answers: answersOut(), private: S.ui.private || '', clientId: newClientId() };
    try {
      sent(await api.send({ ...item, zone }));
    } catch (e) {
      if (isOffline(e)) {
        queue.enqueue(sessionId, item);
        S.ui = { ...S.ui, busy: false, queued: true };
        draw('#fbk-done-h');
        return;
      }
      S.ui.busy = false;
      S.ui.message = e.message || 'Something went wrong. Try again.';
      draw('.fbk-msg');
    }
  }

  async function retryQueued() {
    const r = await flush(queue, (req) => api.send({ ...req, zone }));
    const mine = r.sent.find((x) => x.sessionId === sessionId);
    const refused = r.refused.find((x) => x.sessionId === sessionId);
    if (mine) sent(mine.result);
    else if (refused && S.v) {
      // kept as a draft: the person still has their words
      S.ui = { ...S.ui, queued: false, message: refused.message || 'This form has closed.' };
      S.v.state = refused.code === 'closed' ? 'closed' : S.v.state;
      draw();
    }
  }

  root.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!S.ui.busy) submit();
  });
  root.addEventListener('change', (e) => {
    if (e.target.matches('input[type="radio"]')) {
      collect();
      S.ui.errors = S.ui.errors.filter((id) => S.ui.values[id] === undefined);
      saveDraft();
      const blk = e.target.closest('.fbk-blk.is-error');
      if (blk && !S.ui.errors.includes(blk.dataset.q)) {
        blk.classList.remove('is-error');
        blk.querySelector('.fbk-err')?.remove();
      }
    }
  });
  // a chip tapped again clears it (the answer is optional)
  root.addEventListener('click', (e) => {
    const chip = e.target.closest('.fbk-chip input');
    if (chip && chip.dataset.was === '1') {
      chip.checked = false;
      chip.dataset.was = '';
      collect();
      saveDraft();
    } else if (chip) {
      for (const c of root.querySelectorAll(`input[name="${chip.name}"]`)) c.dataset.was = '';
      chip.dataset.was = '1';
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'more') {
      collect();
      S.ui.more = true;
      draw('.fbk-ta');
    } else if (act === 'private') {
      collect();
      S.ui.privateOpen = true;
      draw('#q-private');
    } else if (act === 'edit') {
      S.ui.editing = true;
      S.ui.result = null;
      draw('.fbk-h');
    } else if (act === 'retry') retryQueued();
  });
  let t = 0;
  root.addEventListener('input', (e) => {
    if (!e.target.matches('textarea')) return;
    clearTimeout(t);
    t = setTimeout(() => {
      collect();
      saveDraft();
    }, 400);
  });
  window.addEventListener('online', () => {
    if (queue.items().length) retryQueued();
  });

  async function boot() {
    draw();
    if (!sessionId) return show(missingLink(), 'missing');
    try {
      if (!(await api.signedIn())) return show(signedOut(`/signin?next=${encodeURIComponent(location.pathname + location.search)}`), 'signedOut');
      // something queued from before: send it first, so the view the server returns already holds it
      if (queue.get(sessionId) && navigator.onLine !== false) await flush(queue, (req) => api.send({ ...req, zone })).catch(() => {});
      const v = await api.view({ sessionId, zone });
      S.v = v;
      if (v.answer) {
        S.ui.values = { ...v.answer.values };
        S.ui.private = v.answer.private || '';
        S.ui.privateOpen = !!S.ui.private;
      }
      const d = queue.draft(sessionId);
      if (d && v.state === 'open') {
        S.ui.values = { ...S.ui.values, ...d.values };
        S.ui.private = d.private || S.ui.private;
        S.ui.privateOpen = !!S.ui.private;
      }
      const qi = queue.get(sessionId);
      if (qi) {
        S.ui.values = { ...qi.answers };
        S.ui.private = qi.private || '';
        S.ui.queued = true;
      }
      if (mock) {
        const st = q.get('state');
        if (st === 'edit') S.ui.editing = true;
        if (st === 'queued') S.ui.queued = true;
        if (st === 'done') {
          root.innerHTML = done(v, { ...S.ui, result: { markedPresent: true, closesText: v.closesText } });
          root.dataset.state = 'done';
          return;
        }
      }
      draw('h1');
    } catch (e) {
      if (isOffline(e) && queue.get(sessionId)) {
        // offline with something queued: show "Not sent yet" from what the device kept
        return show(failed('You are offline. Your answers are saved on this device and send when you are back online.'), 'offline');
      }
      show(failed(e.message), 'error');
    }
  }
  boot();
  return { queue };
}

const root = document.getElementById('fbk-root');
if (root) start(root);
