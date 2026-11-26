// AISIN Forms: Show it in the room, the screen at work (docs/build/PHONE-PLAN.md section 10). The Forms home opens it from
// a form's menu (right click, long press, swipe). It covers the page as a full screen dialog: the page behind is inert,
// the tab bar and the Now strip hide, the screen is kept awake where the browser allows. Done, Esc and the phone's Back
// close it, and focus goes back to the row.
//
// The count: the form's own answerCount, one document read every ROOM_POLL_MS while the screen is open and visible
// (api.answerCount). Never a listener on the answers: a room of 500 costs the same as a room of 5.
//
//   const close = openRoom({ api, form, back: rowElement })

import { qrCodeSvg } from '../ui/qr.js';
import { showToast } from '../ui/toast.js';
import { ROOM_POLL_MS, countWords, keepRecent, recentLine, roomHtml, roomLink } from './room.view.js';
import '../ui/room.css';

const SAMPLE_TICK_MS = 2600; // the sample's count moves every 2.6 seconds; read it as often so the room sees each one

export function openRoom({ api, form, back = null, doc = document, win = window }) {
  const link = roomLink(form.id, win.location.href, win.location.origin);
  const code = link ? qrCodeSvg(link, { label: `Code that opens ${form.title || 'the form'}` }) : '';
  let n = Number.isFinite(form.answerCount) ? form.answerCount : 0;
  let seen = [{ t: Date.now(), n }];
  const box = doc.createElement('div');
  box.innerHTML = roomHtml({ form, link, code, count: n });
  const el = box.firstElementChild;
  const quiet = [...doc.body.children].filter((c) => !c.inert && c.id !== 'pt-toast');
  for (const c of quiet) c.inert = true;
  doc.body.append(el);
  doc.documentElement.classList.add('pt-room-on');
  el.querySelector('[data-room="close"]').focus({ preventScroll: true });

  // the phone's Back closes it: one history step of its own
  win.history.pushState({ ptRoom: true }, '', '#room');

  const nEl = el.querySelector('[data-room-n]');
  const wEl = el.querySelector('[data-room-w]');
  const rEl = el.querySelector('[data-room-r]');
  const draw = () => {
    nEl.textContent = String(n);
    wEl.textContent = countWords(n, form);
    rEl.textContent = recentLine(seen, Date.now());
  };
  let busy = false;
  const tick = async () => {
    if (busy || doc.hidden) return;
    busy = true;
    try {
      const v = await api.answerCount(form.id);
      if (Number.isFinite(v) && v >= 0) {
        n = v;
        seen = keepRecent([...seen, { t: Date.now(), n }], Date.now());
        draw();
      }
    } catch {
      // offline for a moment: the last count stays; the next read tries again
    } finally {
      busy = false;
    }
  };
  const timer = win.setInterval(tick, api.mock ? SAMPLE_TICK_MS : ROOM_POLL_MS);
  tick();

  // the screen stays awake while the room scans (Screen Wake Lock, where the browser has it)
  let lock = null;
  const wake = () => {
    if (doc.hidden || !win.navigator.wakeLock?.request) return;
    win.navigator.wakeLock.request('screen').then((l) => { lock = l; }, () => {});
  };
  const onVis = () => { if (!doc.hidden) { wake(); tick(); } };
  doc.addEventListener('visibilitychange', onVis);
  wake();

  async function share() {
    if (typeof win.navigator.share === 'function') {
      try {
        await win.navigator.share({ title: form.title || 'Form', url: link });
        return;
      } catch (e) {
        if (e?.name === 'AbortError') return; // closed the share sheet
      }
    }
    try {
      await win.navigator.clipboard.writeText(link);
      showToast('Link copied');
    } catch {
      showToast('Could not copy. The link is under the code.');
    }
  }

  let open = true;
  function close(fromHistory = false) {
    if (!open) return;
    open = false;
    win.clearInterval(timer);
    doc.removeEventListener('visibilitychange', onVis);
    doc.removeEventListener('keydown', onKey, true);
    win.removeEventListener('popstate', onPop);
    lock?.release?.().catch(() => {});
    el.remove();
    for (const c of quiet) c.inert = false;
    doc.documentElement.classList.remove('pt-room-on');
    if (!fromHistory && win.location.hash === '#room') win.history.back();
    back?.focus?.({ preventScroll: true });
  }
  const onPop = () => { if (win.location.hash !== '#room') close(true); };
  const onKey = (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  win.addEventListener('popstate', onPop);
  doc.addEventListener('keydown', onKey, true);
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-room]');
    if (b?.dataset.room === 'close') close();
    if (b?.dataset.room === 'share') share();
  });
  return close;
}
