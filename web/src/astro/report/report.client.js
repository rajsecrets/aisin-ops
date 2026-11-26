// Report a problem (/report): the browser side. The sheet is in the page already (report.view.js); this script fills
// "What is sent", knows who is signed in, and sends with the reportProblem callable (App Check limited use tokens when
// App Check is on; a member's ID token is added by the SDK). States, as approved: write, sending, thank you, error
// (Try again and Email us instead), offline (kept on this device in localStorage and sent by itself when the
// connection returns). Nothing typed is ever put into the page as markup.
//
// Review states (?mock=1, never on the live host; nothing is sent): &state=thanks | error | offline | busy | member
import { isLiveHost } from '../../../../shared/sites.js';
import { COPY, buildRequest, errorKind, mailtoHref, pageFrom, timeLine } from './report.logic.js';
import { bannerHtml, sentRows, thanksLine } from './report.view.js';
import { siteOrigin } from '../../static/site-links.js';

const PENDING = 'aisin-report-pending';
const $ = (id) => document.getElementById(id);
const Q = new URLSearchParams(location.search);
const LIVE = isLiveHost(location.hostname);
const MOCK = !LIVE && Q.get('mock') === '1';
const STATE = MOCK ? Q.get('state') || '' : '';

const store = {
  get() { try { return JSON.parse(localStorage.getItem(PENDING) || 'null'); } catch { return null; } },
  set(v) { try { localStorage.setItem(PENDING, JSON.stringify(v)); } catch { /* private mode: the words stay on screen */ } },
  clear() { try { localStorage.removeItem(PENDING); } catch { /* nothing kept */ } },
};

async function liveSender() {
  const fb = await import(/* @vite-ignore */ '/firebase/firebase-auth.js');
  const user = await fb.AUTH.ready().catch(() => null);
  return {
    user,
    async send(data) {
      const F = await import(/* @vite-ignore */ `${fb.SDK}/firebase-functions.js`);
      const call = F.httpsCallable(F.getFunctions(fb.app, 'asia-south1'), 'reportProblem', { limitedUseAppCheckTokens: true, timeout: 20000 });
      return (await call(data)).data;
    },
  };
}
function mockSender() {
  const user = STATE === 'member' || STATE === 'thanks' ? { uid: 'm', name: 'Ananya Krishnan', email: 'ananya.k@example.com' } : null;
  return {
    user,
    async send() {
      await new Promise((r) => setTimeout(r, 700));
      if (STATE === 'error' || STATE === 'busy') throw { code: STATE === 'busy' ? 'functions/resource-exhausted' : 'functions/internal' };
      return { ok: true, ref: 'PRB-4K7Q' };
    },
  };
}

export async function boot(root) {
  // light and dark follow the system (brand.css dark tokens are opted into with data-theme)
  try {
    const dark = matchMedia('(prefers-color-scheme: dark)');
    const set = () => { document.documentElement.dataset.theme = dark.matches ? 'dark' : 'light'; };
    set();
    dark.addEventListener('change', set);
  } catch { /* old browser: light */ }

  const openedAt = Date.now();
  const form = $('rp-form'), text = $('rp-text'), email = $('rp-email'), trap = $('rp-website'), sw = $('rp-sw'), disc = $('rp-disc'),
    sent = $('rp-sent'), send = $('rp-send'), mail = $('rp-mail'), banner = $('rp-banner'), err = $('rp-err');
  const page = pageFrom(location.search, document.referrer, location.origin);
  let who = null;
  let sender = null;
  let busy = false;

  const details = () => sw.getAttribute('aria-checked') === 'true';
  const fillSent = () => {
    const d = buildRequest({ details: true, page, ua: navigator.userAgent, width: innerWidth, height: innerHeight });
    sent.innerHTML = sentRows({ page: page.replace(/^https?:\/\//, ''), device: [d.context.device, d.context.viewport.replace('x', ' by ')].filter(Boolean).join(', '),
      browser: d.context.browser, you: who ? who.name || who.email || 'Signed in' : 'Not signed in', time: timeLine(new Date()) });
  };
  const ready = () => send.setAttribute('aria-disabled', String(!text.value.trim() || busy));
  const showBanner = (kind) => {
    if (!kind) { banner.hidden = true; banner.innerHTML = ''; mail.hidden = true; return; }
    const [, , tone] = kind === 'offline' ? [0, 0, 'warn'] : [0, 0, 'bad'];
    banner.className = `rp-banner${tone === 'warn' ? ' warn' : ''}`;
    banner.innerHTML = bannerHtml(kind);
    banner.hidden = false;
    mail.hidden = kind === 'offline';
    mail.href = mailtoHref(text.value, page);
    send.textContent = kind === 'offline' ? COPY.sendOffline : COPY.tryAgain;
  };
  const leave = () => {
    const from = Q.get('from') || '';
    if (/^\/(?![/\\])/.test(from)) return location.assign(from);
    if (document.referrer && history.length > 1) return history.back();
    location.assign(who ? '/account' : siteOrigin());
  };
  const thanks = () => {
    store.clear();
    $('rp-tl').textContent = thanksLine(!!who, who?.email || '');
    $('rp-write').hidden = true;
    $('rp-thanks').hidden = false;
    $('rp-tt').focus();
  };

  async function submit(keptData = null) {
    if (busy) return;
    err.textContent = '';
    if (!text.value.trim()) { text.focus(); err.textContent = 'Write what happened first.'; return; }
    if (!who && email.value.trim() && !email.checkValidity()) { email.focus(); err.textContent = 'Check the email address, or leave it empty.'; return; }
    const data = keptData || buildRequest({ text: text.value, email: email.value, website: trap.value, openedMs: Date.now() - openedAt, details: details(), page,
      ua: navigator.userAgent, width: innerWidth, height: innerHeight, signedIn: !!who });
    if (!navigator.onLine || STATE === 'offline') {
      store.set({ data, at: Date.now() });
      showBanner('offline');
      return;
    }
    busy = true;
    form.classList.add('busy');
    send.innerHTML = `<span class="rp-spin" aria-hidden="true"></span>${COPY.sending}`;
    send.setAttribute('aria-disabled', 'true');
    try {
      if (!sender) throw { code: 'not-ready' };
      await sender.send(data);
      thanks();
    } catch (e) {
      store.clear();
      showBanner(errorKind(e?.code));
    } finally {
      busy = false;
      form.classList.remove('busy');
      if (send.querySelector('.rp-spin')) send.textContent = COPY.send;
      ready();
    }
  }

  // the parts that work before we know who is here
  text.addEventListener('input', () => { ready(); if (!banner.hidden) mail.href = mailtoHref(text.value, page); });
  form.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
  sw.addEventListener('click', () => {
    const on = !details();
    sw.setAttribute('aria-checked', String(on));
    sw.closest('.rp-group').classList.toggle('off', !on);
  });
  disc.addEventListener('click', () => {
    const open = disc.getAttribute('aria-expanded') !== 'true';
    disc.setAttribute('aria-expanded', String(open));
    sent.hidden = !open;
  });
  root.addEventListener('click', (e) => { if (e.target.closest('[data-act="close"]')) leave(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !busy) leave(); });
  window.addEventListener('online', () => { if (store.get() && !busy) { showBanner(null); submit(); } });

  fillSent();
  ready();
  text.focus({ preventScroll: true });

  try {
    sender = MOCK ? mockSender() : await liveSender();
  } catch {
    sender = null; // the SDK did not load (offline): the words wait, and the error state offers email
  }
  who = sender?.user || null;
  $('rp-email-row').hidden = !!who;
  fillSent();
  // words kept from an offline try: back in the box, and sent now if we are online
  const kept = store.get();
  if (kept?.data?.text && !text.value) {
    text.value = kept.data.text;
    ready();
    if (navigator.onLine && !MOCK) submit(kept.data);
    else showBanner('offline');
  }
  if (STATE === 'thanks') thanks();
  if (STATE === 'offline' || STATE === 'error' || STATE === 'busy') {
    text.value = 'The Join session button does nothing on my phone.';
    ready();
    if (STATE !== 'offline') showBanner(STATE === 'busy' ? 'busy' : 'error');
    else showBanner('offline');
  }
}
