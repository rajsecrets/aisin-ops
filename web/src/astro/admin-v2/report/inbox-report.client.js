// Report a problem in the admin Inbox: Mark fixed (the browser side). inbox.client.js calls openFixed() for the
// 'fixed' action of a problem report. The report moves to Done at once, with Undo for 10 seconds; only after that does
// the reportFixed callable run (status, audit entry and, when the switch is on, the email). Undo within the 10 seconds
// sends nothing. Under ?mock=1 nothing is written anywhere.
import { esc } from '../inbox.kit.js';
import { renderFixed } from './inbox-report.view.js';

export const UNDO_MS = 10000;

// the review state's sample reports (?mock=1): a member's and a visitor's, as subFrom builds them. The visitor's holds
// markup and a javascript: page only for the security review (&state=hostile) and the tests, never the owner's demo.
export function mockReports(now, subFrom, { hostile = true } = {}) {
  const at = (h) => new Date(+now - h * 36e5);
  return [
    subFrom('mockPrb1AAAAAAAAAAAA', { type: 'problem', status: 'new', name: 'Ananya Krishnan', email: 'ananya.k@example.com', ref: 'PRB-4K7Q', createdAt: at(2),
      answers: { text: 'The Join session button does nothing on my phone. It worked last week. I tried twice, then joined from my laptop.', page: 'https://app.aisafetyindia.org/account/course', device: 'iPhone, iOS 18', browser: 'Safari 18', viewport: '390x844' },
      consents: { privacy: true, at: at(2) } }),
    subFrom('mockPrb2AAAAAAAAAAAA', { type: 'problem', status: 'new', name: '', email: '', ref: 'PRB-9M2X', createdAt: at(9),
      answers: hostile ? { text: 'Events page shows no times. <img src=x onerror=alert(1)>', page: 'javascript:alert(1)', device: 'Windows', browser: 'Chrome 131', viewport: '1440x900' } : { text: 'Events page shows no times.', page: 'https://aisafetyindia.org/events', device: 'Windows', browser: 'Chrome 131', viewport: '1440x900' },
      consents: { privacy: true, at: at(9) } }),
  ];
}

async function liveFix(data) {
  const fb = await import(/* @vite-ignore */ '/firebase/firebase-auth.js');
  const F = await import(/* @vite-ignore */ `${fb.SDK}/firebase-functions.js`);
  return (await F.httpsCallable(F.getFunctions(fb.app, 'asia-south1'), 'reportFixed', { timeout: 30000 })(data)).data;
}

// the saved-in-place toast with Undo, held for the full 10 seconds the email waits
function undoToast(text, onUndo) {
  let t = document.getElementById('kit-toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'kit-toast';
    t.className = 'cm-undo';
    t.setAttribute('role', 'status');
    document.body.appendChild(t);
  }
  t.innerHTML = `<span>${esc(text)}</span><button type="button" class="cm-btn plain" data-undo>Undo</button>`;
  t.hidden = false;
  clearTimeout(t._k);
  t.querySelector('[data-undo]').addEventListener('click', () => {
    t.hidden = true;
    onUndo();
  });
  t._k = setTimeout(() => { t.hidden = true; }, UNDO_MS);
}

/**
 * deps: { swap(html, onAct) -> sheet, draw(), refresh(), toast(text), mock, fix?(data) }
 * swap and toast are inbox.client.js's own; fix defaults to the reportFixed callable.
 */
export function openFixed(s, deps) {
  const fix = deps.fix || (deps.mock ? async () => ({ ok: true, emailed: !!s.email }) : liveFix);
  let on = !!s.email;
  const s2 = deps.swap(renderFixed(s, on), (act, b, sheet) => {
    if (act === 'toggle') {
      on = !on;
      b.setAttribute('aria-checked', String(on));
      const f = sheet.el.querySelector('label[for="rp-fx-m"]');
      if (f) f.hidden = !on;
      return;
    }
    if (act !== 'confirm-fixed') return;
    const message = sheet.el.querySelector('#rp-fx-m')?.value.trim() || '';
    if (on && !message) return deps.toast('Write the message first, or switch the email off.');
    const was = s.status;
    sheet.close();
    s.status = 'done';
    deps.draw();
    deps.refresh();
    let undone = false;
    const timer = setTimeout(async () => {
      if (undone) return;
      try {
        const r = await fix({ id: s.id, email: on, message: on ? message : '' });
        if (on && !r?.emailed) deps.toast(`Marked fixed. The email was not sent${r?.reason ? ` (${r.reason})` : ''}.`);
      } catch (e) {
        s.status = was;
        deps.draw();
        deps.refresh();
        deps.toast(`Not saved (${e?.code || 'error'}).`);
      }
    }, UNDO_MS);
    undoToast(on ? 'Marked fixed. The email goes in 10 seconds.' : 'Marked fixed.', () => {
      undone = true;
      clearTimeout(timer);
      s.status = was;
      deps.draw();
      deps.refresh();
    });
  });
  return s2;
}
