// Admin Settings (2.13): the Connect parts of the Google Calendar and Slack panels, and the owner's App credentials
// sheet. Pure string building from settings-connect.js's model; every value goes through esc(), which settings.view.js
// passes in. Styles: settings.css.
//
//   in #c-calendar and #c-slack   Status, Account (or Workspace), Connected (the date), then one action group:
//                                 not connected   Connect Google Calendar / Add to Slack (the one filled button)
//                                 connected       Send a test invite to me (Google), Disconnect (plain)
//                                 Disconnect      asks first: Disconnect (filled) and Cancel
//                                 no app yet      a line saying the owner sets the app up once (the owner: a row to it)
//   #c-app                        App credentials (the owner only): the Google OAuth client and the Slack app, each a
//                                 client id, a write only secret and the redirect address to paste; one filled Save.

const fact = (esc, title, valueHtml) =>
  `<li class="cm-row"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${esc(title)}</span></span>${valueHtml}</span></li>`;
const CHEV =
  '<svg class="cm-chev" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m9 18 6-6-6-6"/></svg>';

/** The facts of a connected service (Status is drawn by the panel). */
export function connectFacts(esc, m, fmt) {
  if (!m?.connected) return '';
  return [
    m.account ? fact(esc, m.accountLabel, `<span class="cm-val st-acc">${esc(m.account)}</span>`) : '',
    m.connectedAt && fmt ? fact(esc, 'Connected', `<span class="cm-val st-acc">${esc(fmt(Date.parse(m.connectedAt)))}</span>`) : '',
  ].join('');
}

/** The action group of one service. ui: { connBusy: 'google:start'|..., connConfirm: 'google'|'slack', connErr: { service, msg } } */
export function connectActs(esc, m, ui = {}) {
  if (!m?.admin) return '';
  const s = m.service;
  const busy = String(ui.connBusy || '');
  const dis = busy ? ' disabled' : '';
  const b = (what, cls, label, extra = '') =>
    `<button type="button" class="cm-btn ${cls}" data-conn="${esc(`${s}:${what}`)}" data-key="conn-${esc(`${s}-${what}`)}"${dis}${busy === `${s}:${what}` ? ' aria-busy="true"' : ''}${extra}>${esc(label)}</button>`;
  const err = ui.connErr?.service === s && ui.connErr.msg ? `<p class="st-err" id="st-cn-e-${esc(s)}" role="alert">${esc(ui.connErr.msg)}</p>` : '';
  const name = s === 'google' ? 'Google' : 'Slack';
  if (!m.connected && !m.appReady) {
    const line = m.owner
      ? `First save the ${name} app under App credentials. It takes two short steps in the ${name === 'Google' ? 'Google Cloud' : 'Slack'} console.`
      : `The owner sets up the ${name} app once. Then any admin can connect it here.`;
    const link = m.owner ? `<ul class="cm-group"><li><a class="cm-row" href="#c-app" data-view="c-app" aria-haspopup="dialog"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">App credentials</span></span>${CHEV}</span></a></li></ul>` : '';
    return `<p class="cm-foot st-note">${esc(line)}</p>${link}`;
  }
  if (ui.connConfirm === s) {
    const q = s === 'google' ? 'Disconnect Google Calendar? New groups get no invites and moved sessions are not updated until someone connects again.' : 'Disconnect Slack? Nobody is added to or removed from channels until someone adds it again.';
    return `${err}<p class="st-ask" id="st-cn-q-${esc(s)}">${esc(q)}</p><div class="cm-acts">${b('disconnect', 'fill', busy === `${s}:disconnect` ? 'Disconnecting' : 'Disconnect', ` aria-describedby="st-cn-q-${esc(s)}"`)}${b('cancel', 'plain', 'Cancel')}</div>`;
  }
  if (!m.connected) {
    const note = s === 'google' ? 'Google opens in this tab. Sign in with the cohort account and allow both permissions.' : 'Slack opens in this tab. Choose the cohort workspace and press Allow.';
    return `${err}<div class="cm-acts">${b('start', 'fill', busy === `${s}:start` ? 'Opening' : m.startLabel)}</div><p class="cm-foot st-note">${esc(note)}</p>`;
  }
  const acts = [m.problem ? b('start', 'fill', busy === `${s}:start` ? 'Opening' : m.startLabel) : '', m.test ? b('test', 'gray', busy === `${s}:test` ? 'Sending' : 'Send a test invite to me') : '', b('ask', 'plain', 'Disconnect')].join('');
  return `${err}<div class="cm-acts">${acts}</div>`;
}

/** The owner's App credentials sheet. cn: normConnect's model; ui: { view, appForm, appErr: { field, msg }, appBusy }; h: { esc, bar, shown } */
export function appSheet(cn, ui, h) {
  if (!cn?.owner) return '';
  const { esc } = h;
  const f = ui.appForm || { googleId: cn.apps.google.clientId, googleSecret: '', slackId: cn.apps.slack.clientId, slackSecret: '' };
  const e = ui.appErr || { field: '', msg: '' };
  const busy = !!ui.appBusy;
  const dis = busy ? ' disabled' : '';
  const inv = (k) => (e.field === k ? ' aria-invalid="true" aria-describedby="st-ap-e"' : '');
  const field = (k, label, attrs) => `<label class="cm-field"><span>${esc(label)}</span><input id="st-ap-${k}" data-ap="${k}" value="${esc(f[k])}"${attrs}${inv(k)}${dis}></label>`;
  // write only: the typed secret is never put in the markup (settings.client.js puts it back in the field)
  const secret = (k, label, saved) =>
    `<label class="cm-field"><span>${esc(label)}</span><input id="st-ap-${k}" data-ap="${k}" type="password" autocomplete="new-password" spellcheck="false" maxlength="200" placeholder="${saved ? 'Saved. Type a new one to replace it' : ''}"${inv(k)}${dis}></label>`;
  const redirect = (u) => (u ? `<p class="cm-foot st-note">Redirect address to paste: <code class="st-code">${esc(u)}</code></p>` : '');
  const saved = (x) => `<span class="cm-val">${x.saved ? 'Saved' : 'Not saved'}</span>`;
  const err = e.msg ? `<p class="st-err" id="st-ap-e" role="alert">${esc(e.msg)}</p>` : '';
  return `<section class="st-view st-panel" data-v="c-app" role="dialog" aria-modal="true" aria-labelledby="st-ap-t"${h.shown(ui, 'c-app')}>
  ${h.bar('more')}
  <div class="st-pb"><h2 class="st-ph" id="st-ap-t" tabindex="-1">App credentials</h2>
  <p class="cm-lead">Once, by the owner: the Google sign-in client and the Slack app. After this any admin connects with one button. The secrets are stored encrypted and never shown again. docs/cohort/SETUP.md has the steps.</p>
  <form class="st-form" data-form="app" novalidate>
    <h3 class="st-cap" id="st-ap-g">Google</h3>
    <ul class="cm-group" aria-labelledby="st-ap-g">${fact(esc, 'Status', saved(cn.apps.google))}</ul>
    ${field('googleId', 'Client id', ' spellcheck="false" autocomplete="off" maxlength="120" placeholder="123-abc.apps.googleusercontent.com"')}
    ${secret('googleSecret', 'Client secret', cn.apps.google.saved)}
    ${redirect(cn.redirects?.google)}
    <h3 class="st-cap" id="st-ap-s">Slack</h3>
    <ul class="cm-group" aria-labelledby="st-ap-s">${fact(esc, 'Status', saved(cn.apps.slack))}</ul>
    ${field('slackId', 'Client id', ' spellcheck="false" autocomplete="off" maxlength="60" inputmode="decimal" placeholder="1234567890.1234567890"')}
    ${secret('slackSecret', 'Client secret', cn.apps.slack.saved)}
    ${redirect(cn.redirects?.slack)}
    ${err}
    <div class="cm-acts"><button type="submit" class="cm-btn fill" data-key="app-save"${dis}${busy ? ' aria-busy="true"' : ''}>${busy ? 'Saving' : 'Save'}</button></div>
  </form></div>
</section>`;
}

/** The row in Connected services that opens App credentials (the owner only). */
export function appRowValue(cn) {
  const n = (cn.apps.google.saved ? 1 : 0) + (cn.apps.slack.saved ? 1 : 0);
  return `${n} of 2 saved`;
}
