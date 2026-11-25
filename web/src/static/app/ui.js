// The app's two small pieces of interface (task T29): the "A new version is ready" bar with Restart, and the install
// card (Android: Install; iPhone: the two taps). Plain ES module, no framework, no imports. Text goes in with
// textContent only. Brand tokens only (src/styles/brand.css); the wording follows the approved deck (The app · Install,
// The app · Updates).
//
// Accessibility (WCAG 2.2 AA): neither piece takes focus; each is announced once through a polite live region.
// Buttons are at least 44 pixels high (2.5.8). Nothing moves unless prefers-reduced-motion is no-preference.

export const APP_TEXT = Object.freeze({
  updateReady: 'A new version is ready.',
  updateKept: 'Your draft is kept.',
  restart: 'Update now',
  later: 'Later',
  installTitle: 'Get the app',
  installBody: 'It opens like any other app, works offline and can send you reminders.',
  install: 'Install',
  notNow: 'Not now',
  iosTitle: 'Install on iPhone',
  iosStep1: 'Tap Share',
  iosStep2: 'Add to Home Screen',
  iosNote: 'Reminders work once the app is on your Home Screen.',
  close: 'Close',
});

export const APP_CSS = `
.app-bar{position:fixed;z-index:110;left:50%;bottom:24px;transform:translateX(-50%);display:flex;align-items:center;gap:8px;flex-wrap:wrap;max-width:calc(100vw - 32px);padding:8px 8px 8px 20px;border-radius:14px;background:var(--ink);color:var(--paper);box-shadow:0 12px 32px -10px rgba(20,14,12,.5);font:400 15px/1.4 var(--sans)}
.app-bar .app-msg{flex:1 1 auto;margin-right:8px}
.app-bar .app-msg span{color:var(--on-dark-2)}
.app-bar button{min-height:44px;padding:0 16px;border:0;border-radius:10px;font:500 15px var(--sans);cursor:pointer}
.app-bar .app-go{background:var(--red);color:#fff}
.app-bar .app-go:hover{background:var(--red-hover)}
.app-bar .app-later{background:rgba(255,255,255,.1);color:var(--on-dark)}
.app-bar .app-later:hover{background:rgba(255,255,255,.18)}
.app-bar :focus-visible{outline:2px solid var(--red-on-dark);outline-offset:2px}
.app-card{position:relative;max-width:30rem;margin:16px auto;padding:20px 20px 16px;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--card);color:var(--ink);font:400 16px/1.5 var(--sans)}
.app-card h2{margin:0 44px 6px 0;font:700 20px/1.3 var(--serif)}
.app-card p{margin:0 0 14px;color:var(--ink-2)}
.app-card .app-acts{display:flex;gap:8px;flex-wrap:wrap}
.app-card .app-acts button,.app-card .app-x{min-height:44px;border-radius:var(--r-pill);font:500 15px var(--sans);cursor:pointer}
.app-card .app-go{padding:0 20px;border:0;background:var(--red);color:#fff}
.app-card .app-go:hover{background:var(--red-hover)}
.app-card .app-later{padding:0 18px;border:1px solid var(--line);background:transparent;color:var(--ink)}
.app-card .app-x{position:absolute;top:8px;right:8px;width:44px;border:0;background:none;color:var(--ink-2);font-size:20px;line-height:1}
.app-card ol{list-style:none;margin:0 0 12px;padding:0;display:grid;gap:8px}
.app-card li{display:flex;align-items:center;gap:12px}
.app-card .app-k{display:grid;place-items:center;width:28px;height:28px;border-radius:50%;background:var(--red-soft);color:var(--red);font:600 14px var(--sans)}
.app-card small{display:block;color:var(--ink-3);font-size:14px}
.app-card :focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.app-live{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
@media (max-width:480px){.app-bar{left:16px;right:16px;bottom:88px;transform:none;max-width:none}}
@media (prefers-reduced-motion:no-preference){.app-bar{animation:app-in .26s var(--ease)}@keyframes app-in{from{opacity:0;transform:translate(-50%,12px)}}}
@media (prefers-reduced-motion:no-preference) and (max-width:480px){.app-bar{animation-name:app-in-phone}@keyframes app-in-phone{from{opacity:0;transform:translateY(12px)}}}
`;

export function ensureStyles(doc = globalThis.document) {
  if (!doc || doc.getElementById('app-css')) return;
  const s = doc.createElement('style');
  s.id = 'app-css';
  s.textContent = APP_CSS;
  doc.head.appendChild(s);
}

function announce(doc, text) {
  let live = doc.getElementById('app-live');
  if (!live) {
    live = doc.createElement('div');
    live.id = 'app-live';
    live.className = 'app-live';
    live.setAttribute('role', 'status');
    live.setAttribute('aria-live', 'polite');
    doc.body.appendChild(live);
  }
  live.textContent = '';
  live.textContent = text;
}

const el = (doc, tag, cls, text) => {
  const e = doc.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

const button = (doc, cls, text, onClick) => {
  const b = el(doc, 'button', cls, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
};

// The must-have update: asks once. onRestart may be async (save drafts first); the bar stays until it settles.
export function showUpdateBar({ doc = globalThis.document, onRestart, onLater } = {}) {
  ensureStyles(doc);
  const old = doc.getElementById('app-bar');
  if (old) old.remove();
  const bar = el(doc, 'div', 'app-bar');
  bar.id = 'app-bar';
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', APP_TEXT.updateReady);
  const msg = el(doc, 'p', 'app-msg', `${APP_TEXT.updateReady} `);
  msg.style.margin = '0';
  msg.appendChild(el(doc, 'span', null, APP_TEXT.updateKept));
  const close = () => bar.remove();
  const go = button(doc, 'app-go', APP_TEXT.restart, async () => {
    go.disabled = true;
    try { await onRestart?.(); } finally { go.disabled = false; }
  });
  const later = button(doc, 'app-later', APP_TEXT.later, () => { close(); onLater?.(); });
  bar.append(msg, go, later);
  doc.body.appendChild(bar);
  announce(doc, `${APP_TEXT.updateReady} ${APP_TEXT.updateKept}`);
  return { el: bar, close };
}

// The install card for a page (the /app page or the banner on aisafetyindia.org). kind: 'prompt' (Android and
// desktop Chrome or Edge) or 'ios-hint'. Returns null for any other kind.
export function renderInstallCard(host, { kind, onInstall, onLater, doc = host && host.ownerDocument } = {}) {
  if (!host || (kind !== 'prompt' && kind !== 'ios-hint')) return null;
  ensureStyles(doc);
  const card = el(doc, 'section', 'app-card');
  const title = kind === 'prompt' ? APP_TEXT.installTitle : APP_TEXT.iosTitle;
  const h = el(doc, 'h2', null, title);
  h.id = 'app-card-title';
  card.setAttribute('aria-labelledby', h.id);
  const close = () => { card.remove(); onLater?.(); };
  card.appendChild(h);
  if (kind === 'prompt') {
    card.appendChild(el(doc, 'p', null, APP_TEXT.installBody));
    const acts = el(doc, 'div', 'app-acts');
    acts.append(button(doc, 'app-go', APP_TEXT.install, () => onInstall?.()), button(doc, 'app-later', APP_TEXT.notNow, close));
    card.appendChild(acts);
  } else {
    const ol = el(doc, 'ol');
    [APP_TEXT.iosStep1, APP_TEXT.iosStep2].forEach((t, i) => {
      const li = el(doc, 'li');
      li.append(el(doc, 'span', 'app-k', String(i + 1)), el(doc, 'span', null, t));
      ol.appendChild(li);
    });
    card.append(ol, el(doc, 'small', null, APP_TEXT.iosNote));
    const x = button(doc, 'app-x', '×', close);
    x.setAttribute('aria-label', APP_TEXT.close);
    card.appendChild(x);
  }
  host.appendChild(card);
  return { el: card, close: () => card.remove() };
}
