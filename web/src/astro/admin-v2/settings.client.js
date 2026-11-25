// Admin Settings (task G18, calm pass): the browser part. Mounts the page into <section id="settings-v2">
// (settings.astro), shows the list with one panel over it (the hash: #zone, #emails, #more or #connectors, #c-<id>;
// anything else, such as #team or #log from Today, is the list alone; Done, Esc or the scrim close the panel), and handles the two org forms: each saves in place, then offers Undo.
// Connected services (2.13): Google Calendar and Slack have Connect (the browser goes to Google or Slack and comes
// back to ?connect=<service>&result=<word>), Send a test invite (Google) and Disconnect (asks first); the owner saves
// the two app logins once in App credentials (#c-app). The other services keep the folded "Owner steps" and their
// status from settings/org.connectors.
//   Connect         connectionsStatus, connectGoogleStart, connectSlackStart, disconnectService, sendTestInvite,
//                   saveAppCredentials   functions src/cohort/connect.js (admins; App credentials the owner only)
//
//   Home zone       cohortSetup { op: 'homeZone', homeZone, reason }            admin-api.js (G1), event org.homeZone
//   Team addresses  cohortSetup { op: 'orgSettings', patch: { testTeamEmails }, reason }   PROPOSED for G1 (INTEGRATION-G18.md)
//   Load            orgSettings {} -> { homeZone, adminCount, connectors, settings }       admin-api.js (G1)
//   Demo data       demoDataStatus, loadDemoData, clearDemoData {}   functions src/cohort/demo.js (test site only:
//                   not asked on aisafetyindia.org, and the server refuses on the live project)
//   Mail sender     settings/mailStatus, saveMailSettings, sendTestMail   firebase/firebase-mail.js (the owner only)
//   Reminders       settings/reminders, one batch with an auditLog note   settings-live.js (admins, firestore.rules)
//   Instant emails  settings/notifications, the same way                  settings-live.js
//   (2.12: the old Settings > Email and Reminders, same records, same rules; settings-email.js)
// A switch on a row saves on tap; the reminders save as you change them; each then offers Undo. Recent: the keys
// saved in this browser (localStorage, a convenience only), read once when the page opens so rows never jump.
// Who is asking comes from the admin v2 shell (window.aisinShell / v2:ready, T05); the server checks again.
//
// Review states (localhost and the test host only; dropped on aisafetyindia.org):
//   ?mock=1 &state=full|fresh|problem|loading|error|fail   &as=operator|owner|admin   &demo=0|1 (Demo data not loaded, loaded)
//   &mail=none|connected|error   &rem=off|test|live   &recent=mail,reminders (the Recent group's keys)
//   &conn=none|noapp|google|both|problem (Connected services: nothing, no app saved yet, Google only, both, Google sign-in refused)
//   &connect=google&result=ok (the return from Google or Slack, as the callback sends it)
//   fresh: no home zone, nothing connected. problem: the calendar sign-in expired. fail: every save fails.

import { abilities, buildSettings, isLiveHost, teamEmailsRequest, zoneRequest } from './settings.logic.js';
import {
  MAIL_PW_AGAIN,
  mailCheck,
  mailDirty,
  mailError,
  mailForm,
  mailRequest,
  normMail,
  normNotif,
  normRem,
  noteRecent,
  pwNeeded,
  recentKeys,
  remChange,
  remProblems,
  remRecord,
  rowMatches,
} from './settings-email.js';
import * as V2 from './settings.view.js';
import { PROVIDER_URL, appForm, appRequests, connectError, connectReturn, normConnect, withoutReturn } from './settings-connect.js';
import { announce, keepFocus, liveRegion } from './people.focus.js';
import { emailLive } from './settings-live.js';


// one polite region on <body>, made at mount and never redrawn with the page (a region made at the moment of its
// message is often not read)
function say(_root, text) {
  announce('st-say', text);
}

const zoneList = () => {
  try {
    return typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  } catch {
    return [];
  }
};

// Recent: the settings saved in this browser, newest first (a convenience; empty in a private window)
const RECENT_KEY = 'aisi:v2-settings-recent';
export function recentStore(mock = false) {
  const k = RECENT_KEY + (mock ? ':mock' : '');
  return {
    get() {
      try {
        const v = JSON.parse(localStorage.getItem(k) || '[]');
        return Array.isArray(v) ? v : [];
      } catch {
        return [];
      }
    },
    set(v) {
      try {
        localStorage.setItem(k, JSON.stringify(v));
      } catch {
        /* storage off: Recent stays empty */
      }
    },
  };
}

// load() -> { org, me, held, cohort, demo, email }; api: { saveZone(data), saveTeamEmails(data), loadDemo(), clearDemo(),
//   saveMail(body), testMail(), saveReminders(record), saveNotif({ confirmations, teamNotices }) }
// recent: { store: recentStore(), seed?: [keys] } (seed: the review state's keys instead of the stored ones)
// views: the module that draws the page (renderSettings, renderLoading, renderError). The new Admin passes its own
// (admin-v3/settings.view.js), which may also name EXTRA_VIEWS (more panes the hash can open) and set TWO_PANE (the
// list stays usable beside the open pane). Admin v2 uses settings.view.js, which sets neither.
export async function mountSettings(root, { load, api, now = () => Date.now(), recent = { store: recentStore() }, views = V2 }) {
  const { renderSettings, renderLoading, renderError } = views;
  const extraViews = Array.isArray(views.EXTRA_VIEWS) ? views.EXTRA_VIEWS : [];
  let input = null;
  const ui = { zoneList: zoneList(), view: 'main', q: '' };
  ui.recent = recent.seed || recentKeys(recent.store.get(), now());
  const remember = (key) => recent.store.set(noteRecent(recent.store.get(), key, now()));
  const viewOf = () => {
    const h = decodeURIComponent(location.hash.slice(1));
    if (h === 'connectors') return 'more'; // Today's Needs you rows link to #connectors
    if (extraViews.includes(h)) return h;
    return /^(more|zone|emails|demo|mail|reminders|c-[\w-]+)$/.test(h) ? h : 'main';
  };
  // back from Google or Slack: open that service's panel and drop the result words from the address
  const back = connectReturn(location.search);
  if (back) history.replaceState(null, '', `${location.pathname}${withoutReturn(location.search)}#${back.view}`);
  ui.view = viewOf();
  // the list always shows; a panel (zone, emails, services, one service) opens over it, and the list goes inert
  const showView = (focus) => {
    const before = ui.view;
    ui.view = viewOf();
    let on = null;
    for (const sec of root.querySelectorAll('.st-panel[data-v]')) {
      sec.hidden = sec.dataset.v !== ui.view;
      if (!sec.hidden) on = sec;
    }
    if (!on) ui.view = 'main';
    // typed app secrets never outlive their sheet either
    if (before === 'c-app' && ui.view !== 'c-app' && ui.appForm) {
      ui.appForm.googleSecret = '';
      ui.appForm.slackSecret = '';
      for (const k of ['googleSecret', 'slackSecret']) {
        const el = root.querySelector(`#st-ap-${k}`);
        if (el) el.value = '';
      }
    }
    if (before !== ui.view) ui.connConfirm = '';
    // the typed password never outlives its sheet
    if (before === 'mail' && ui.view !== 'mail' && ui.mailForm?.password) {
      ui.mailForm.password = '';
      const pw = root.querySelector('#st-mf-password');
      if (pw) pw.value = '';
    }
    const main = root.querySelector('.st-main');
    if (main) main.inert = ui.view !== 'main' && !views.TWO_PANE;
    const scrim = root.querySelector('.st-scrim');
    if (scrim) scrim.hidden = ui.view === 'main';
    if (!focus) return;
    if (on) {
      const h = on.querySelector('h2.st-ph');
      h?.focus();
    } else {
      // back on the list: the row that opened the panel
      const from = before && before !== 'main' ? (before.startsWith('c-') ? 'more' : before) : null;
      const r = from && root.querySelector(`.st-main a[data-view="${CSS.escape(from)}"]`);
      if (r) r.focus();
      else root.querySelector('.st-main h1')?.focus?.();
    }
  };
  window.addEventListener('hashchange', () => showView(true));
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape' || ui.view === 'main' || !root.isConnected) return;
    ev.preventDefault();
    if (ui.view.startsWith('c-')) location.hash = 'more';
    else {
      history.replaceState(null, '', location.pathname + location.search);
      showView(true);
    }
  });

  // saved in place, then Undo: one toast on <body>, outside the redrawn page
  let undoFn = null;
  let undoTimer = 0;
  const toast = () => {
    let t = document.getElementById('st-undo');
    if (!t) {
      t = document.createElement('div');
      t.id = 'st-undo';
      t.className = 'cm-undo';
      t.hidden = true;
      t.innerHTML = '<span class="st-undo-t"></span><button type="button" class="cm-btn plain" data-undo>Undo</button>';
      t.addEventListener('click', async (ev) => {
        if (!ev.target.closest('[data-undo]') || !undoFn) return;
        const fn = undoFn;
        undoFn = null;
        t.hidden = true;
        await fn();
      });
      document.body.append(t);
    }
    return t;
  };
  const offerUndo = (text, fn) => {
    const t = toast();
    t.querySelector('.st-undo-t').textContent = text;
    t.querySelector('[data-undo]').hidden = !fn;
    undoFn = fn;
    t.hidden = false;
    clearTimeout(undoTimer);
    undoTimer = setTimeout(() => {
      t.hidden = true;
      undoFn = null;
    }, 8000);
  };

  liveRegion('st-say');
  // a redraw keeps the focused field or button (Save turns into Saving and back), else the title
  const draw = () => {
    const vm = buildSettings({ ...input, now: now(), host: location.hostname });
    if (vm.email && !ui.mailForm) resetMailForm();
    ui.mailCanSave = mailCanSave();
    keepFocus(
      root,
      () => {
        root.innerHTML = renderSettings(vm, ui);
        // write only: a typed password goes back into its field, never into the markup
        const pw = root.querySelector('#st-mf-password');
        if (pw && ui.mailForm?.password) pw.value = ui.mailForm.password;
        for (const k of ['googleSecret', 'slackSecret']) {
          const el = root.querySelector(`#st-ap-${k}`);
          if (el && ui.appForm?.[k]) el.value = ui.appForm[k];
        }
      },
      [ui.view && ui.view !== 'main' ? '.st-panel:not([hidden]) h2.st-ph' : '.st-main h1'],
    );
    return vm;
  };

  // ---------- the mail sender (the owner only; the server checks again) ----------
  const mailNow = () => normMail(input?.email?.mail);
  function resetMailForm() {
    const m = mailNow();
    ui.mailForm = mailForm(m);
    ui.mailPw = !m.passwordSaved;
    ui.mailErr = null;
    ui.mailAdv = false;
  }
  function mailCanSave() {
    if (!input?.email?.owner || ui.mailBusy || !ui.mailForm) return false;
    const m = mailNow();
    return mailDirty(m, ui.mailForm) || m.state !== 'connected';
  }
  const mailRefresh = () => {
    ui.mailCanSave = mailCanSave();
    const b = root.querySelector('[data-key="mail-save"]');
    if (b) b.disabled = !ui.mailCanSave;
  };
  const saveMail = async () => {
    const m = mailNow();
    const bad = mailCheck(m, ui.mailForm);
    if (bad) {
      ui.mailErr = bad;
      if (bad.advanced) ui.mailAdv = true;
      draw();
      root.querySelector(`#st-mf-${bad.field}`)?.focus();
      say(root, bad.msg);
      return;
    }
    ui.mailBusy = 'save';
    ui.mailErr = null;
    draw();
    say(root, 'Checking the login with Hostinger');
    let words = '';
    try {
      const r = await api.saveMail(mailRequest(ui.mailForm));
      if (r?.ok) {
        input.email.mail = r.status;
        resetMailForm();
        remember('mail');
        words = `Connected. Email goes out from ${mailNow().user}.`;
      } else {
        ui.mailErr = { field: r?.field || '', msg: r?.error || 'It did not work.' };
        input.email.mail = { ...(input.email.mail || {}), state: 'error', lastError: ui.mailErr.msg, lastErrorAt: new Date(now()).toISOString() };
      }
    } catch (e) {
      console.warn('[SETTINGS] saveMailSettings', e?.code || e);
      ui.mailErr = { field: '', msg: mailError(e) };
    }
    ui.mailBusy = '';
    draw();
    if (words) {
      offerUndo(words, null);
      say(root, words);
    } else say(root, ui.mailErr?.msg || '');
    (ui.mailErr?.field ? root.querySelector(`#st-mf-${ui.mailErr.field}`) : root.querySelector('[data-key="mail-test"]:not([disabled])'))?.focus();
  };
  const testMail = async () => {
    ui.mailBusy = 'test';
    draw();
    say(root, 'Sending a test');
    let words;
    try {
      const r = await api.testMail();
      if (r?.ok) {
        input.email.mail = r.status || input.email.mail;
        words = `Test sent to ${r.to || input.email.myEmail || 'you'}. Check the inbox, and the spam folder once.`;
      } else {
        words = r?.error || 'It did not work.';
        input.email.mail = { ...(input.email.mail || {}), state: 'error', lastError: words, lastErrorAt: new Date(now()).toISOString() };
      }
    } catch (e) {
      console.warn('[SETTINGS] sendTestMail', e?.code || e);
      words = mailError(e);
    }
    ui.mailBusy = '';
    draw();
    offerUndo(words, null);
    say(root, words);
    root.querySelector('[data-key="mail-test"]')?.focus();
  };
  const mailAction = (what) => {
    if (!input?.email?.owner || ui.mailBusy) return;
    if (what === 'test') return testMail();
    if (what === 'change') {
      ui.mailPw = true;
      draw();
      root.querySelector('#st-mf-password')?.focus();
    } else if (what === 'keep') {
      ui.mailPw = false;
      ui.mailForm.password = '';
      if (ui.mailErr?.field === 'password') ui.mailErr = null;
      draw();
      root.querySelector('[data-key="mail-change"]')?.focus();
    }
  };

  // ---------- Connected services: Connect, test invite, Disconnect, App credentials (2.13) ----------
  const cnNow = () => normConnect(input?.connect);
  const connAction = async (key) => {
    const [svc, what] = String(key).split(':');
    if (!['google', 'slack'].includes(svc) || ui.connBusy || !abilities(input?.me, input?.held).connectors || !cnNow()) return;
    ui.connErr = null;
    if (what === 'ask' || what === 'cancel') {
      ui.connConfirm = what === 'ask' ? svc : '';
      draw();
      root.querySelector(`[data-conn="${svc}:${what === 'ask' ? 'cancel' : 'ask'}"]`)?.focus();
      return;
    }
    ui.connBusy = `${svc}:${what}`;
    draw();
    let words = '';
    try {
      if (what === 'start') {
        say(root, svc === 'google' ? 'Opening Google' : 'Opening Slack');
        const r = await api.connectStart(svc);
        if (r?.status) {
          // the sample page connects in place; nothing leaves it
          input.connect = r.status;
          words = svc === 'google' ? 'Google Calendar is connected.' : 'Slack is connected.';
        } else if (typeof r?.url === 'string' && PROVIDER_URL.test(r.url)) {
          location.assign(r.url);
          return;
        } else throw new Error('The sign-in address did not come back. Try again.');
      } else if (what === 'test') {
        const r = await api.testInvite();
        words = `Test invite sent to ${r?.to || 'you'}${r?.meet ? ', with a Meet link' : ''}. It is for tomorrow; you can delete it.`;
      } else if (what === 'disconnect') {
        const r = await api.disconnect(svc);
        input.connect = r?.status || { ...input.connect, [svc]: { connected: false } };
        ui.connConfirm = '';
        words = `${svc === 'google' ? 'Google Calendar' : 'Slack'} disconnected.${r?.revoked === false ? ` Also remove the app in ${svc === 'google' ? 'the Google account settings' : 'the Slack workspace settings'}.` : ''}`;
      }
    } catch (e) {
      console.warn('[SETTINGS] connect', e?.code || e);
      ui.connErr = { service: svc, msg: connectError(e) };
    }
    ui.connBusy = '';
    draw();
    if (words) {
      offerUndo(words, null);
      say(root, words);
    } else if (ui.connErr) say(root, ui.connErr.msg);
    root.querySelector(`.st-panel:not([hidden]) [data-conn^="${svc}:"]:not([disabled])`)?.focus();
  };
  const saveApp = async () => {
    const cn = cnNow();
    if (!cn?.owner || ui.appBusy) return;
    const r = appRequests(cn, ui.appForm);
    if (r.problem || r.same) {
      ui.appErr = r.problem || { field: '', msg: 'Nothing new to save.' };
      draw();
      if (r.problem) root.querySelector(`#st-ap-${r.problem.field}`)?.focus();
      return say(root, ui.appErr.msg);
    }
    ui.appBusy = true;
    ui.appErr = null;
    draw();
    let words = '';
    try {
      for (const q of r.requests) {
        await api.saveApp(q);
        input.connect = { ...input.connect, apps: { ...(input.connect?.apps || {}), [q.service]: { ...(input.connect?.apps?.[q.service] || {}), saved: true, clientId: q.clientId } } };
      }
      ui.appForm = appForm(cnNow());
      remember('more');
      words = `Saved: ${r.requests.map((q) => (q.service === 'google' ? 'Google' : 'Slack')).join(' and ')}. Any admin can connect now.`;
    } catch (e) {
      console.warn('[SETTINGS] app credentials', e?.code || e);
      ui.appErr = { field: '', msg: connectError(e) };
    }
    ui.appBusy = false;
    draw();
    if (words) {
      offerUndo(words, null);
      say(root, words);
    } else say(root, ui.appErr?.msg || '');
    root.querySelector('[data-key="app-save"]')?.focus();
  };

  // ---------- reminders: each change saves after a short pause, then Undo ----------
  let remTimer = 0;
  let remBefore;
  const canOrg = () => abilities(input?.me, input?.held).org && !!input?.email;
  const remEdit = (change) => {
    if (!canOrg()) return;
    if (remBefore === undefined) remBefore = input.email.reminders ?? null;
    input.email.reminders = remChange(normRem(input.email.reminders), change);
    draw();
    clearTimeout(remTimer);
    remTimer = setTimeout(remSave, 600);
  };
  const remPut = async (raw) => {
    await api.saveReminders(remRecord(normRem(raw)));
    input.email.reminders = raw;
    input.email.remErr = false;
  };
  async function remSave() {
    const p = remProblems(normRem(input.email.reminders));
    if (p.window || p.days) return say(root, p.window || p.days); // nothing saves until it is fixed
    const before = remBefore;
    remBefore = undefined;
    try {
      await remPut(input.email.reminders);
    } catch (e) {
      console.warn('[SETTINGS] reminders', e?.code || e);
      input.email.reminders = before;
      draw();
      const t = e?.message || 'The reminders did not save. Try again.';
      offerUndo(t, null);
      return say(root, t);
    }
    remember('reminders');
    draw();
    offerUndo('Reminders saved.', () =>
      undoSave(async () => {
        await remPut(remRecord(normRem(before)));
        draw();
        offerUndo('The reminders are back as they were.', null);
        say(root, 'The reminders are back as they were.');
      }),
    );
    say(root, 'Reminders saved.');
  }

  // ---------- the two instant email switches, on their rows ----------
  const NOTIF_WORDS = { confirmations: 'Confirmation emails', teamNotices: 'Form notices to the team' };
  const setNotif = async (field, on, undoing = false) => {
    if (!canOrg()) return;
    const before = normNotif(input.email.notif);
    input.email.notif = { ...before, [field]: on };
    draw();
    try {
      await api.saveNotif(input.email.notif);
    } catch (e) {
      console.warn('[SETTINGS] notifications', e?.code || e);
      input.email.notif = before;
      draw();
      const t = e?.message || 'That did not save. Try again.';
      offerUndo(t, null);
      return say(root, t);
    }
    remember(field);
    const t = undoing ? 'Back as it was.' : `${NOTIF_WORDS[field]} ${on ? 'on' : 'off'}.`;
    offerUndo(t, undoing ? null : () => undoSave(() => setNotif(field, !on, true)));
    say(root, t);
  };
  const onSwitch = (key, on) => {
    if (key.startsWith('n:')) return setNotif(key.slice(2), on);
    if (['na', 'cs', 'cstart', 'test'].includes(key)) return remEdit({ sw: key, on });
  };

  // search: the rows hide and show in place (the same test as the view's, rowMatches)
  const filterRows = () => {
    let any = false;
    for (const sec of root.querySelectorAll('.st-main [data-group]')) {
      let n = 0;
      for (const li of sec.querySelectorAll('li[data-find]')) {
        const ok = rowMatches(li.dataset.find, ui.q);
        li.hidden = !ok;
        if (ok) n++;
      }
      sec.hidden = !n;
      if (n) any = true;
    }
    const none = root.querySelector('.st-none');
    if (none) {
      none.hidden = any;
      none.textContent = any ? '' : `No setting matches ${ui.q.trim()}.`;
    }
  };


  const refresh = async () => {
    keepFocus(root, () => (root.innerHTML = renderLoading()), ['h1']);
    try {
      input = await load();
      if (input.connect) ui.appForm = appForm(normConnect(input.connect));
      draw();
      if (back) {
        offerUndo(back.text, null);
        say(root, back.text);
      }
    } catch (e) {
      console.warn('[SETTINGS]', e?.code || e);
      keepFocus(root, () => (root.innerHTML = renderError(e?.message === 'signed-out' ? 'Sign in with a verified team account to see Settings.' : undefined)), ['[data-retry]', 'h1']);
    }
  };

  // a part of the page drawn from other data (the new Admin's cohort panes) asks for a redraw when that data changes
  root.addEventListener('st:redraw', () => {
    if (input) draw();
  });

  // the shell may hand over the person after the page loaded
  document.addEventListener('v2:cohort', (e) => {
    if (!input || !e.detail) return;
    input.held = e.detail.powers || input.held;
    input.cohort = e.detail.cohort || input.cohort;
    draw();
  });

  root.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-retry]')) return refresh();
    const d = ev.target.closest('[data-demo]');
    if (d) return demoAction(d.dataset.demo);
    // a switch, or anywhere on its row (the whole row is the target, as in Apple Settings)
    const sw = ev.target.closest('[data-sw]') || ev.target.closest('[data-tog]')?.querySelector('[data-sw]');
    if (sw) {
      if (!sw.disabled) onSwitch(sw.dataset.sw, sw.getAttribute('aria-checked') !== 'true');
      return;
    }
    const st = ev.target.closest('[data-stp]');
    if (st) return st.disabled ? undefined : remEdit({ step: st.dataset.stp, by: Number(st.dataset.d) });
    const dy = ev.target.closest('[data-day]');
    if (dy) return dy.disabled ? undefined : remEdit({ day: Number(dy.dataset.day) });
    const ma = ev.target.closest('[data-mail]');
    if (ma) return mailAction(ma.dataset.mail);
    const cn = ev.target.closest('[data-conn]');
    if (cn) return cn.disabled ? undefined : connAction(cn.dataset.conn);
    const back = ev.target.closest('a[data-view="main"]');
    if (back && location.hash) {
      ev.preventDefault();
      history.replaceState(null, '', location.pathname + location.search);
      showView(true);
    }
  });

  // the saves themselves, shared by Save and Undo
  const saveZone = async (data, words) => {
    await api.saveZone(data);
    remember('zone');
    const before = input.org.homeZone;
    input.org = { ...input.org, homeZone: data.homeZone };
    ui.zoneDraft = undefined;
    draw();
    const back = before ? zoneRequest(before, data.homeZone).data : null;
    offerUndo(words || `Saved. The home zone is ${data.homeZone}.`, back ? () => undoSave(() => saveZone(back, `Back to ${before}.`)) : null);
    say(root, words || `Saved. The home zone is ${data.homeZone}.`);
  };
  const saveEmails = async (data, emails, words) => {
    const before = input.org.settings?.testTeamEmails || [];
    await api.saveTeamEmails(data);
    remember('emails');
    input.org = { ...input.org, settings: { ...(input.org.settings || {}), testTeamEmails: emails } };
    ui.emailsDraft = undefined;
    draw();
    const text = words || `Saved: ${emails.length} ${emails.length === 1 ? 'address' : 'addresses'}.`;
    const back = teamEmailsRequest(before.join(' '), emails);
    offerUndo(text, back.data ? () => undoSave(() => saveEmails(back.data, back.emails, 'The addresses are back as they were.')) : null);
    say(root, text);
  };
  const undoSave = async (fn) => {
    try {
      await fn();
    } catch (e) {
      offerUndo(e?.message || 'That did not undo. Try again.', null);
    }
  };

  // Demo data: load in one tap, remove after a confirm; the row's value follows the server's count
  const demoAction = async (what) => {
    if (ui.busy || !abilities(input?.me, input?.held).org) return;
    ui.demoError = '';
    if (what === 'ask' || what === 'cancel') {
      ui.demoConfirm = what === 'ask';
      draw();
      root.querySelector(what === 'ask' ? '[data-demo="cancel"]' : '[data-demo="ask"]')?.focus();
      return;
    }
    ui.busy = 'demo';
    draw();
    let words;
    try {
      if (what === 'load') {
        const r = await api.loadDemo();
        input.demo = { available: true, loaded: true, people: r?.people ?? 0 };
        words = `Demo data loaded: ${input.demo.people} people in the Demo cohort.`;
      } else {
        await api.clearDemo();
        input.demo = { available: true, loaded: false, people: 0 };
        words = 'Demo data removed.';
      }
      ui.demoConfirm = false;
      remember('demo');
    } catch (e) {
      ui.demoError = e?.message || 'That did not go through. Try again.';
    }
    ui.busy = null;
    draw();
    if (words) {
      offerUndo(words, null);
      say(root, words);
    }
    root.querySelector('.st-panel:not([hidden]) [data-demo]')?.focus();
  };

  root.addEventListener('input', (ev) => {
    const t = ev.target;
    if (t.id === 'st-zone') ui.zoneDraft = t.value;
    if (t.id === 'st-mail') ui.emailsDraft = t.value;
    if (t.id === 'st-q') {
      ui.q = t.value;
      filterRows();
    }
    if (t.dataset?.ap && ui.appForm) {
      ui.appForm[t.dataset.ap] = t.value;
      if (ui.appErr) {
        ui.appErr = null;
        t.removeAttribute('aria-invalid');
        root.querySelector('#st-ap-e')?.remove();
      }
    }
    if (t.dataset?.mf && ui.mailForm) {
      const k = t.dataset.mf;
      ui.mailForm[k] = k === 'port' ? Number(t.value) : t.value;
      const m = mailNow();
      // a new address, host or port: the saved password cannot go with it, so the field asks again
      if (['user', 'host', 'port'].includes(k) && m.passwordSaved && !ui.mailPw && pwNeeded(m, ui.mailForm)) {
        ui.mailPw = true;
        ui.mailForm.password = '';
        ui.mailErr = { field: 'password', msg: MAIL_PW_AGAIN };
        const pos = t.selectionStart;
        draw();
        const el = root.querySelector(`#st-mf-${k}`);
        el?.focus();
        try {
          if (pos != null) el.setSelectionRange(pos, pos);
        } catch {
          /* a select has no caret */
        }
        say(root, MAIL_PW_AGAIN);
        return;
      }
      if (ui.mailErr?.msg && (ui.mailErr.field === k || !ui.mailErr.field)) {
        ui.mailErr = null;
        t.removeAttribute('aria-invalid');
        root.querySelector('#st-mf-e')?.remove();
      }
      mailRefresh();
    }
  });
  root.addEventListener('change', (ev) => {
    const t = ev.target;
    if (t.dataset?.hour) remEdit({ hour: t.dataset.hour, value: Number(t.value) });
    // a reminder's days (the kit stepper on the Admin v3 page: typed, or minus and plus)
    if (t.dataset?.remStep) remEdit({ step: t.dataset.remStep, value: Number(t.value) });
  });
  // Advanced in the mail sheet keeps its state across redraws
  root.addEventListener(
    'toggle',
    (ev) => {
      if (ev.target.classList?.contains('st-adv')) ui.mailAdv = ev.target.open;
    },
    true,
  );


  root.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const form = ev.target.closest('[data-form]');
    if (!form || ui.busy || !abilities(input?.me, input?.held).org) return;
    const kind = form.dataset.form;
    if (kind === 'app') return saveApp();
    if (kind === 'mail') return input?.email?.owner && !ui.mailBusy ? saveMail() : undefined;
    if (kind === 'zone') {
      const r = zoneRequest(String(form.elements.zone.value).trim(), input.org.homeZone);
      ui.zoneError = r.problem || '';
      if (r.problem || r.same) {
        draw();
        say(root, r.same ? 'The home zone is already that.' : r.problem);
        root.querySelector('#st-zone')?.focus();
        return;
      }
      ui.busy = 'zone';
      draw();
      try {
        ui.busy = null;
        await saveZone(r.data);
      } catch (e) {
        ui.zoneError = e?.message || 'That did not save. Try again.';
      }
      ui.busy = null;
      draw();
      root.querySelector('#st-zone')?.focus();
    } else if (kind === 'emails') {
      const before = input.org.settings?.testTeamEmails || [];
      const r = teamEmailsRequest(form.elements.emails.value, before);
      ui.emailsError = r.problem || '';
      if (r.problem || r.same) {
        draw();
        say(root, r.same ? 'No change to the addresses.' : r.problem);
        root.querySelector('#st-mail')?.focus();
        return;
      }
      ui.busy = 'emails';
      draw();
      try {
        ui.busy = null;
        await saveEmails(r.data, r.emails);
      } catch (e) {
        ui.emailsError = e?.message || 'That did not save. Try again.';
      }
      ui.busy = null;
      draw();
      root.querySelector('#st-mail')?.focus();
    }
  });

  return refresh();
}

// ---------- boot ----------

function fromShell() {
  const s = window.aisinShell;
  if (s?.me) return Promise.resolve(s);
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), 4000);
    document.addEventListener(
      'v2:ready',
      (e) => {
        clearTimeout(t);
        resolve(e.detail || window.aisinShell || null);
      },
      { once: true },
    );
  });
}

async function mockDeps(q) {
  const { mockSettings } = await import('./settings.mock.js');
  const fail = q.get('state') === 'fail';
  const wait = (v) => new Promise((r) => setTimeout(() => r(v), 250));
  const no = () => new Promise((_, j) => setTimeout(() => j(new Error('The save did not go through (sample page: nothing was saved).')), 250));
  const as = q.get('as') || 'owner';
  const sample = mockSettings({ state: q.get('state') || 'full', as, demo: q.get('demo'), mail: q.get('mail'), rem: q.get('rem'), conn: q.get('conn') });
  // Connected services on the sample page: Connect connects in place, nothing leaves the page
  let conn = sample.connect;
  const connected = (svc) =>
    svc === 'google' ? { connected: true, account: 'cohorts@example.org', connectedAt: new Date().toISOString() } : { connected: true, team: 'AISIN Cohorts', connectedAt: new Date().toISOString() };
  const connectStart = async (svc) => {
    await wait();
    conn = { ...conn, [svc]: connected(svc) };
    return { status: structuredClone(conn) };
  };
  const disconnect = async (svc) => {
    await wait();
    conn = { ...conn, [svc]: { connected: false } };
    return { ok: true, revoked: true, status: structuredClone(conn) };
  };
  // the mail sender on the sample page: the password "wrong" fails as Hostinger would; nothing leaves the page
  let mail = sample.email?.mail || {};
  const saveMail = async (b) => {
    await wait();
    if (b.password === 'wrong') return { ok: false, field: 'password', error: 'Hostinger did not accept this email address and password. Check them in hPanel, Emails, and try again.' };
    const { password: _pw, ...rest } = b;
    mail = { ...mail, state: 'connected', ...rest, from: `${b.fromName} <${b.user}>`, passwordSaved: true, verifiedAt: new Date().toISOString(), lastError: null, lastErrorAt: null };
    return { ok: true, status: { ...mail } };
  };
  const testMail = async () => {
    await wait();
    mail = { ...mail, state: 'connected', lastTestAt: new Date().toISOString(), lastError: null, lastErrorAt: null };
    return { ok: true, to: sample.email?.myEmail, status: { ...mail } };
  };
  const seed = q.get('recent');
  return {
    load: async () => structuredClone(sample),
    api: {
      saveZone: fail ? no : wait,
      saveTeamEmails: fail ? no : wait,
      loadDemo: fail ? no : () => wait({ people: 54 }),
      clearDemo: fail ? no : wait,
      saveMail: fail ? no : saveMail,
      testMail: fail ? no : testMail,
      saveReminders: fail ? no : wait,
      saveNotif: fail ? no : wait,
      connectStart: fail ? no : connectStart,
      testInvite: fail ? no : () => wait({ ok: true, to: sample.email?.myEmail || 'you@example.org', meet: true }),
      disconnect: fail ? no : disconnect,
      saveApp: fail ? no : wait,
    },
    recent: { store: recentStore(true), seed: seed ? seed.split(',').map((k) => k.trim()).filter(Boolean).slice(0, 3) : null },
  };
}

const NOT_DEPLOYED = new Set(['functions/not-found', 'functions/unavailable']);
async function liveDeps(root) {
  const authMod = await import(/* @vite-ignore */ root.dataset.auth || '/firebase/firebase-auth.js');
  const fns = await import(/* @vite-ignore */ `${authMod.SDK}/firebase-functions.js`);
  const functions = fns.getFunctions(authMod.app, root.dataset.region || 'asia-south1');
  const live = emailLive({ authMod, dir: (root.dataset.auth || '/firebase/firebase-auth.js').replace(/[^/]*$/, '') });
  const call = async (name, data, what) => {
    try {
      return (await fns.httpsCallable(functions, name)(data)).data;
    } catch (e) {
      if (NOT_DEPLOYED.has(e?.code)) throw new Error(`${what} needs the ${name} function on the server, which is not deployed yet.`);
      // an op the server does not know yet comes back as a bad request
      if (e?.details?.reason === 'badRequest' && data?.op === 'orgSettings') throw new Error('Saving the team addresses needs the next server update. Nothing changed.');
      throw new Error(e?.message || 'That did not save. Try again.');
    }
  };
  // the connect callables keep their error code, so connectError can say it in plain words
  const connCall = async (name, data) => (await fns.httpsCallable(functions, name)(data)).data;
  return {
    async load() {
      const shell = await fromShell();
      if (!shell?.me) throw new Error('signed-out');
      const org = await call('orgSettings', {}, 'Loading the settings');
      // Demo data is asked for only off the live site, and only by an admin; a failure hides the row
      let demo = null;
      if (!isLiveHost(location.hostname) && shell.me?.role === 'admin') demo = await call('demoDataStatus', {}, 'Demo data').catch(() => null);
      // the mail sender, reminders and instant emails: admins only (firestore.rules settings/{doc}); each part may fail alone
      const email = shell.me?.role === 'admin' ? await live.load(shell.me) : null;
      // Connected services (2.13): admins only; a failure (not deployed yet) keeps the org record's status
      const connect = shell.me?.role === 'admin' ? await connCall('connectionsStatus', {}).catch(() => null) : null;
      return { org: org || {}, me: shell.me, held: shell.powers || [], cohort: shell.cohort || null, demo, email, connect };
    },
    api: {
      saveZone: (data) => call('cohortSetup', data, 'Saving the home zone'),
      saveTeamEmails: (data) => call('cohortSetup', data, 'Saving the addresses'),
      loadDemo: () => call('loadDemoData', {}, 'Loading demo data'),
      clearDemo: () => call('clearDemoData', {}, 'Removing demo data'),
      saveMail: (b) => live.saveMail(b),
      testMail: () => live.testMail(),
      saveReminders: (rec) => live.saveReminders(rec),
      saveNotif: (n) => live.saveNotif(n),
      connectStart: (svc) => connCall(svc === 'google' ? 'connectGoogleStart' : 'connectSlackStart', {}),
      testInvite: () => connCall('sendTestInvite', {}),
      disconnect: async (svc) => {
        const r = await connCall('disconnectService', { service: svc });
        return { ...r, status: await connCall('connectionsStatus', {}).catch(() => null) };
      },
      saveApp: (q) => connCall('saveAppCredentials', q),
    },
  };
}

/**
 * The page calls boot({ esc }) with esc() from src/static/esc.js.
 * @param {{ esc?: (s: unknown) => string, root?: HTMLElement | null }} [options]
 */
export async function boot({ esc, root = document.getElementById('settings-v2'), views = V2 } = {}) {
  if (!root) return;
  V2.useEscape(esc);
  if (views !== V2) views.useEscape(esc);
  const { renderLoading, renderError } = views;
  const q = new URLSearchParams(location.search);
  const mock = q.get('mock') === '1' && !isLiveHost(location.hostname);
  if (mock && q.get('state') === 'loading') {
    keepFocus(root, () => (root.innerHTML = renderLoading()), ['h1']);
    return;
  }
  if (mock && q.get('state') === 'error') {
    root.innerHTML = renderError();
    return;
  }
  try {
    await mountSettings(root, { ...(mock ? await mockDeps(q) : await liveDeps(root)), views });
  } catch (e) {
    console.warn('[SETTINGS] boot', e?.code || e);
    root.innerHTML = renderError();
  }
}
