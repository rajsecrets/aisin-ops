// Push notifications through Firebase Cloud Messaging (task T29; LOGIC E83 "Push mirror", automation auto.push;
// SPEC 9 step 3 "Allow notifications"). Plain ES module with no imports: the page hands in what it needs.
//
//   import { app, SDK } from '/firebase/firebase-auth.js';
//   import { loadMessaging, pushSupport, enablePush } from '/app/push.js';
//   const why = pushSupport();                       // { ok, reason } before showing the Allow step
//   // inside the tap on "Allow notifications":
//   const messaging = await loadMessaging({ app, SDK });
//   const r = await enablePush({ messaging, registration: await navigator.serviceWorker.ready,
//     vapidKey: firebaseConfig.vapidKey, register: (d) => callFn('registerPushDevice', d) });
//
// The token is taken with OUR service worker's registration (/sw.js), so FCM delivers plain Web Push events to it
// and no FCM code or firebase-messaging-sw.js is needed. The device is recorded only through the server (a callable;
// rules let no client write it). Every push is also an email unless the person chose push only (LOGIC 9.3), so
// saying no here loses nothing. Never call any of this on the emulator or with review states: pass a fake messaging.

const KEY = 'aisin-app-push';
const REFRESH_MS = 7 * 24 * 60 * 60 * 1000;

// Why push can or can not be offered here: reason is one of
// 'ok' | 'no-worker' | 'no-push' | 'ios-home-screen' (iPhone: install first, iOS 16.4 or later) | 'denied' | 'off-here'
export function pushSupport({ win = globalThis.window, standalone, offHere = false } = {}) {
  if (offHere) return { ok: false, reason: 'off-here' };
  const nav = (win && win.navigator) || {};
  if (!('serviceWorker' in nav)) return { ok: false, reason: 'no-worker' };
  const ios = /iPhone|iPad|iPod/.test(nav.userAgent || '') || (/Macintosh/.test(nav.userAgent || '') && (nav.maxTouchPoints || 0) > 1);
  const isStandalone = standalone ?? (nav.standalone === true || !!(win.matchMedia && win.matchMedia('(display-mode: standalone)').matches));
  const has = typeof win.PushManager !== 'undefined' && typeof win.Notification !== 'undefined';
  if (ios && !isStandalone) return { ok: false, reason: 'ios-home-screen' };
  if (!has) return { ok: false, reason: 'no-push' };
  if (win.Notification.permission === 'denied') return { ok: false, reason: 'denied' };
  return { ok: true, reason: 'ok' };
}

// The real FCM client, loaded from Google's CDN at the same SDK version as the rest of the site
export async function loadMessaging({ app, SDK }) {
  const m = await import(`${SDK}/firebase-messaging.js`);
  if (!(await m.isSupported())) return null;
  const messaging = m.getMessaging(app);
  return {
    getToken: (opts) => m.getToken(messaging, opts),
    deleteToken: () => m.deleteToken(messaging),
  };
}

const read = (win) => { try { return JSON.parse(win.localStorage.getItem(KEY) || 'null'); } catch { return null; } };
const write = (win, v) => { try { v ? win.localStorage.setItem(KEY, JSON.stringify(v)) : win.localStorage.removeItem(KEY); } catch { /* private window */ } };

const platformOf = (win) => {
  const ua = (win.navigator && win.navigator.userAgent) || '';
  return /Android/.test(ua) ? 'android' : /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (win.navigator.maxTouchPoints || 0) > 1) ? 'ios' : 'desktop';
};

// Ask (inside a tap), take the token, tell the server. Resolves { ok, reason, token }.
// uid: the signed-in person. The saved token is tied to them, so when someone else signs in on the same phone the
// device is registered again and moves to them (REVIEW-CODE-3 H2). Call refreshPush with the uid on every sign-in.
export async function enablePush({ messaging, registration, vapidKey, register, win = globalThis.window, appVersion = null, ask = true, uid = null } = {}) {
  if (!messaging || typeof messaging.getToken !== 'function') return { ok: false, reason: 'no-push' };
  if (typeof vapidKey !== 'string' || vapidKey.length < 20) return { ok: false, reason: 'no-key' };
  if (typeof register !== 'function') throw new TypeError('register is needed');
  let permission = win.Notification.permission;
  if (permission === 'default' && ask) permission = await win.Notification.requestPermission();
  if (permission !== 'granted') return { ok: false, reason: permission === 'denied' ? 'denied' : 'not-now' };
  let token;
  try { token = await messaging.getToken({ vapidKey, serviceWorkerRegistration: registration }); } catch { return { ok: false, reason: 'token-failed' }; }
  if (!token) return { ok: false, reason: 'token-failed' };
  const last = read(win);
  const who = typeof uid === 'string' && uid ? uid : null;
  if (!last || last.token !== token || (last.uid ?? null) !== who || Date.now() - last.at > REFRESH_MS) {
    const standalone = win.navigator.standalone === true || !!(win.matchMedia && win.matchMedia('(display-mode: standalone)').matches);
    await register({ token, platform: platformOf(win), standalone, appVersion, previous: last && last.token !== token ? last.token : null });
    write(win, { uid: who, token, at: Date.now() });
  }
  return { ok: true, reason: 'ok', token };
}

// On each open when permission is already granted: FCM may have changed the token. Never asks.
export function refreshPush(opts) { return enablePush({ ...opts, ask: false }); }

// Me > Notifications > off on this phone, and on sign-out (firebase/firebase-auth.js signOut). registration: our
// worker's; its push subscription is dropped too, so nothing more reaches this phone (no FCM code needed for that).
export async function disablePush({ messaging, unregister, registration = null, win = globalThis.window } = {}) {
  const last = read(win);
  write(win, null);
  if (last && typeof unregister === 'function') { try { await unregister({ token: last.token }); } catch { /* the server drops dead tokens itself */ } }
  if (messaging && typeof messaging.deleteToken === 'function') { try { await messaging.deleteToken(); } catch { /* offline */ } }
  if (registration && registration.pushManager) { try { const sub = await registration.pushManager.getSubscription(); if (sub) await sub.unsubscribe(); } catch { /* none */ } }
  return { ok: true };
}
