// The new Admin (v3), Settings: runs the "Pages" group (settings.prefs.js). It puts the group at the end of the
// Settings list after every draw (admin v2's client redraws the list), and opens each sheet in a <dialog> of its own,
// so the v2 client's hash sheets are never touched. Sample mode keeps everything in memory.
import * as P from './settings.prefs.js';
import * as V from './settings.voice.js';

const memory = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
};

/**
 * root: the Settings section. opts: { esc, mock, toast(text, undo), store (one storage shared with the page's tiles),
 * group (false: the tiles show these settings, so no "Pages" group is put on the page; the sheets still open from any
 * .pf-open), onChange() (after any save or Undo here, so the page draws again) }.
 * Returns { place } so the page can call it after a draw; it also watches the root itself.
 */
export function mountPrefs(root, { esc, mock = false, toast = () => {}, store: given = null, group = true, onChange = () => {} } = {}) {
  if (!root || typeof esc !== 'function') return null;
  const store = given || (mock ? memory() : globalThis.localStorage);
  const cohort = () => globalThis.aisinShell?.cohort || null;
  const live = !mock; // sample mode never reaches the server
  const failed = (e, undo) => {
    undo();
    place();
    toast(e?.code === 'not-admin' ? 'Only an admin can change the seats.' : e?.message ? `Not saved. ${e.message}` : 'Not saved. Try again.');
  };
  const state = () => {
    const c = cohort();
    const seats = P.loadPref('seats', store);
    return {
      cohortName: c?.name || '',
      cohortId: c?.id || 'default',
      seatsAll: seats,
      seats: P.seatsFor(seats, c?.id || 'default'),
      replies: P.loadPref('replies', store),
      sending: P.loadPref('sending', store),
      docsTheme: P.loadPref('docsTheme', store),
      voice: P.loadPref('voice', store),
    };
  };

  // ---------- the group on the list ----------
  let host = null;
  const place = () => {
    if (!group) return onChange();
    const main = root.querySelector('.st-main');
    if (!main) return;
    if (!host) {
      host = document.createElement('div');
      host.className = 'pf-host';
    }
    host.innerHTML = P.groupHtml(esc, state());
    if (host.parentElement !== main || main.lastElementChild !== host) main.appendChild(host);
  };

  // ---------- the sheets ----------
  const dlg = document.createElement('dialog');
  dlg.className = 'pf-sheet';
  dlg.setAttribute('aria-labelledby', 'pf-sheet-h');
  document.body.appendChild(dlg);
  let which = '';
  let draft = {};
  let opener = null;
  const draw = () => {
    dlg.innerHTML = P.sheetHtml(esc, which, state(), draft);
    const h = dlg.querySelector('.st-ph');
    if (h) h.id = 'pf-sheet-h';
  };
  const open = (w, d = {}, from = null) => {
    which = w;
    draft = d;
    if (from) opener = from;
    draw();
    if (!dlg.open) dlg.showModal();
    (dlg.querySelector('input, textarea, select') || dlg.querySelector('.st-ph'))?.focus();
  };
  const close = () => {
    if (dlg.open) dlg.close();
    which = '';
    draft = {};
    place();
    opener?.isConnected && opener.focus();
  };
  dlg.addEventListener('close', () => {
    which = '';
    draft = {};
  });
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) return close(); // the dimmed area outside the sheet
    const b = e.target.closest('button');
    if (!b) return;
    const s = state();
    if (b.dataset.pfEdit !== undefined) {
      const r = s.replies.find((x) => x.id === b.dataset.pfEdit);
      return open('reply', { reply: r ? { ...r } : { id: '', title: '', text: '' } });
    }
    const act = b.dataset.pfAct;
    if (act === 'close') return which === 'reply' ? open('replies') : close();
    if (act === 'save-seats') {
      const next = {};
      for (const t of P.TRACKS) next[t] = Number(dlg.querySelector(`[data-pf-seat="${t}"]`)?.value);
      const bad = P.TRACKS.find((t) => !Number.isInteger(next[t]) || next[t] < 1 || next[t] > P.SEATS_MAX);
      if (bad) return open('seats', { seats: next, problem: `${bad} seats is a whole number from 1 to ${P.SEATS_MAX}.` });
      const was = s.seatsAll;
      const before = P.seatsFor(was, s.cohortId);
      P.savePref('seats', { ...was, [s.cohortId]: next }, store);
      close();
      const back = () => P.savePref('seats', was, store);
      if (live) P.pushSeats(cohort(), before, next).catch((e) => failed(e, back));
      toast(`Seats saved: Technical ${next.Technical}, Governance ${next.Governance}`, () => {
        back();
        place();
        if (live) P.pushSeats(cohort(), next, before).catch((e) => failed(e, () => P.savePref('seats', { ...was, [s.cohortId]: next }, store)));
      });
      return;
    }
    if (act === 'save-reply') {
      const d = { id: draft.reply?.id || '', title: dlg.querySelector('#pf-r-title')?.value || '', text: dlg.querySelector('#pf-r-text')?.value || '' };
      const problem = P.replyProblem(d, s.replies);
      if (problem) return open('reply', { reply: d, problem });
      const id = d.id || `r${Date.now().toString(36)}`;
      const list = d.id ? s.replies.map((r) => (r.id === d.id ? { id, title: d.title.trim(), text: d.text.trim() } : r)) : [...s.replies, { id, title: d.title.trim(), text: d.text.trim() }];
      const was = s.replies;
      P.savePref('replies', list, store);
      if (live) P.pushReplies(was, list).catch((e) => failed(e, () => P.savePref('replies', was, store)));
      place();
      open('replies');
      return;
    }
    if (act === 'remove-reply') {
      const was = s.replies;
      const left = was.filter((r) => r.id !== draft.reply?.id);
      P.savePref('replies', left, store);
      if (live) P.pushReplies(was, left).catch((e) => failed(e, () => P.savePref('replies', was, store)));
      place();
      open('replies');
      toast('Reply removed', () => {
        P.savePref('replies', was, store);
        if (live) P.pushReplies(left, was).catch((e) => failed(e, () => P.savePref('replies', left, store)));
        if (which === 'replies') draw();
        place();
      });
      return;
    }
    if (act === 'save-voice') {
      const d = {
        mode: dlg.querySelector('input[name="pf-v-mode"]:checked')?.value || 'persona',
        name: dlg.querySelector('#pf-v-name')?.value || '',
        gender: dlg.querySelector('#pf-v-gender')?.value || 'female',
        ownName: dlg.querySelector('#pf-v-own')?.value || '',
        org: dlg.querySelector('#pf-v-org')?.value || '',
        booking: dlg.querySelector('#pf-v-book')?.value || '',
      };
      const problem = V.voiceProblem(d);
      if (problem) return open('voice', { voice: d, problem });
      const was = P.loadPref('voice', store);
      const v = P.savePref('voice', { ...was, ...d }, store);
      close();
      place();
      toast(`Messages are signed: ${P.voiceSign(v)}`, () => {
        P.savePref('voice', was, store);
        place();
      });
      return;
    }
    if (act === 'save-sending') {
      const d = {
        fromName: dlg.querySelector('#pf-e-from')?.value || '',
        replyTo: dlg.querySelector('#pf-e-reply')?.value || '',
        quietFrom: Number(dlg.querySelector('#pf-e-qf')?.value),
        quietTo: Number(dlg.querySelector('#pf-e-qt')?.value),
        dailyLimit: Number(dlg.querySelector('#pf-e-lim')?.value),
      };
      const problem = P.sendingProblem(d);
      if (problem) return open('sending', { sending: d, problem });
      P.savePref('sending', d, store);
      close();
      toast('Form emails saved');
    }
  });

  // ---------- the list's own controls ----------
  root.addEventListener('click', (e) => {
    const o = e.target.closest('.pf-open');
    if (o) {
      e.preventDefault();
      return open(o.dataset.pf, {}, o);
    }
    const t = e.target.closest('[data-pf-theme]');
    if (t) {
      const was = P.loadPref('docsTheme', store);
      const v = P.savePref('docsTheme', t.dataset.pfTheme, store);
      place();
      if (v !== was)
        toast(`Docs page: ${v === 'white' ? 'White' : 'Cream'}`, () => {
          P.savePref('docsTheme', was, store);
          place();
        });
    }
  });
  // arrow keys move between the two theme choices, as a radio group does
  root.addEventListener('keydown', (e) => {
    const t = e.target.closest?.('[data-pf-theme]');
    if (!t || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const next = P.THEMES[(P.THEMES.indexOf(t.dataset.pfTheme) + 1) % P.THEMES.length];
    root.querySelector(`[data-pf-theme="${next}"]`)?.click();
    root.querySelector(`[data-pf-theme="${next}"]`)?.focus();
  });

  if (group)
    new MutationObserver(() => {
      const main = root.querySelector('.st-main');
      if (main && (!host || main.lastElementChild !== host)) place();
    }).observe(root, { childList: true, subtree: true });
  const pull = () => (live ? P.pullFromServer(cohort(), store).then(place, () => {}) : null);
  document.addEventListener('v2:cohort', () => {
    place();
    pull();
  });
  if (group) place();
  pull();
  return { place };
}
