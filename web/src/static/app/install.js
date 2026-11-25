// Installing the app (task T29, SPEC 9 "Install"). Android and desktop Chrome or Edge offer Install app through
// beforeinstallprompt (one tap); iPhone and iPad Safari have no such event, so the page shows the two taps (Share,
// then Add to Home Screen). Plain ES module.
//
//   import { watchInstall } from '/app/install.js';
//   import { renderInstallCard } from '/app/ui.js';
//   const inst = watchInstall();
//   inst.onChange((kind) => { if (kind === 'prompt' || kind === 'ios-hint') renderInstallCard(slot, { kind, onInstall: inst.prompt, onLater: inst.later }); });
//
// "Not now" hides the card for 14 days on this browser (localStorage, wrapped in try: private windows throw).

const LATER_KEY = 'aisin-app-install-later';
const LATER_MS = 14 * 24 * 60 * 60 * 1000;

// What the environment allows: 'installed' | 'prompt' | 'ios-hint' | 'unsupported' (or 'later' after Not now)
export function installKind({ standalone = false, ua = '', maxTouchPoints = 0, hasPrompt = false, laterUntil = 0, now = Date.now() } = {}) {
  if (standalone) return 'installed';
  if (laterUntil > now) return 'later';
  if (hasPrompt) return 'prompt';
  if (isIosSafari(ua, maxTouchPoints)) return 'ios-hint';
  return 'unsupported';
}

// Safari on iPhone or iPad (iPadOS says Macintosh but has touch). Chrome, Firefox and Edge on iOS say CriOS,
// FxiOS, EdgiOS: since iOS 16.4 they can add to the Home Screen from Share too, so they get the hint as well.
export function isIosSafari(ua, maxTouchPoints = 0) {
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1);
  return ios && /AppleWebKit/.test(ua) && !/(FBAN|FBAV|Instagram|Line\/|GSA\/)/.test(ua); // in-app browsers can not install
}

const store = (win) => { try { return win.localStorage; } catch { return null; } };

export function watchInstall(win = globalThis.window) {
  let deferred = null;
  let installed = false;
  const listeners = new Set();
  const nav = win.navigator || {};
  const standalone = () => installed || nav.standalone === true || !!(win.matchMedia && win.matchMedia('(display-mode: standalone)').matches);
  const laterUntil = () => { try { return Number(store(win)?.getItem(LATER_KEY)) || 0; } catch { return 0; } };
  const kind = () => installKind({ standalone: standalone(), ua: nav.userAgent || '', maxTouchPoints: nav.maxTouchPoints || 0, hasPrompt: !!deferred, laterUntil: laterUntil() });
  const emit = () => { const k = kind(); for (const fn of listeners) fn(k); };

  win.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; emit(); });
  win.addEventListener('appinstalled', () => { installed = true; deferred = null; emit(); });

  return {
    kind,
    onChange(fn) { listeners.add(fn); fn(kind()); return () => listeners.delete(fn); },
    // must run inside a tap
    async prompt() {
      if (!deferred) return 'unavailable';
      const e = deferred;
      deferred = null;
      await e.prompt();
      const choice = await e.userChoice.catch(() => ({ outcome: 'dismissed' }));
      emit();
      return choice && choice.outcome === 'accepted' ? 'accepted' : 'dismissed';
    },
    later() {
      try { store(win)?.setItem(LATER_KEY, String(Date.now() + LATER_MS)); } catch { /* private window */ }
      emit();
    },
  };
}
