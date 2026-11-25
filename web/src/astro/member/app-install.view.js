// The /app install page's markup (task G8). Pure: values in, HTML out, every value through esc(). Calm pass
// (mockups/cohort-admin/apple-pass-2 DESIGN-LAWS.md, DECLUTTER.md: App install): one sentence, Install as the one filled
// button for this device; Reminders show after install (before it, one tap away); What the app does and the steps for
// the other devices are rows that open in place. The wireframe below was the zen look; the order stays, the boxes go.
//
// WIREFRAME
//   DESKTOP (>= 900): top line "AI Safety India" | "My account"
//     1120 wide, two columns, gap 72:
//     | label THE APP, display title (Baskervville 56), lede     | Reminders: status, one button, the email line
//     | the card for THIS device (install, two taps, installed,  | What the app does: four rows, icon + line
//     |   or not here)                                           |
//     full width under both, a hairline, then How to install: three columns, iPhone and iPad | Android | Computer;
//     the column for this device first and marked "This device"
//   PHONE (< 900): one column: label, title (42), lede, this device's card, Reminders, What the app does, How to
//     install (this device first). Buttons 44 px high, full width.
//
//   install kinds (T29 install.js): prompt | ios-hint | installed | unsupported (and checking, before the script)
//   push states: checking | off | on | busy | denied | ios | signedOut | noKey | unavailable | error

import { esc } from '../../static/esc.js';

const sv = (d, s = 20) => `<svg class="apl-ic" viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`;
// Lucide shapes as drawn in the deck (deck-x-app1.js)
const I = {
  share: '<path d="M8 9H6.5A1.5 1.5 0 0 0 5 10.5v9A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5v-9A1.5 1.5 0 0 0 17.5 9H16"/><path d="M12 14V3M8.5 6.5 12 3l3.5 3.5"/>',
  plus: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8v8M8 12h8"/>',
  bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  cal: '<rect x="4" y="5" width="16" height="15" rx="2.5"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  form: '<rect x="5" y="3.5" width="14" height="17" rx="2.5"/><path d="M9 9h6M9 13h6M9 17h3"/>',
  check: '<path d="M5 12.5 10 17l9-10"/>',
  dots: '<circle cx="12" cy="5.5" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="12" cy="18.5" r="1.2"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16"/><path d="M20 20v-4h-4"/>',
  install: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5"/><path d="M5 19h14"/>',
};

export const TEXT = Object.freeze({
  ctx: 'AI Safety India',
  back: 'My account',
  label: 'The app',
  title: 'Get the app',
  lede: 'The same website, on your home screen. No app store.',
  doesTitle: 'What the app does',
  howTitle: 'How to install',
  thisDevice: 'This device',
  pushTitle: 'Reminders',
  pushWhat: 'Class reminders, the feedback form and time changes, in your time zone.',
  pushEmail: 'Every reminder also comes by email, so you miss nothing if you leave this off.',
});

export const DOES = Object.freeze([
  ['cal', 'Today at a glance', 'Your next class, the Join button, the class doc and the readings.'],
  ['bell', 'Reminders in your time zone', 'Two days before, one hour before, and at the end of the call for the feedback form.'],
  ['form', 'Works offline', 'What you write is kept on the device and sent when you are back online.'],
  ['refresh', 'Updates by itself', 'Never during a live class or while you are typing.'],
]);

export const HOW = Object.freeze({
  ios: {
    title: 'iPhone and iPad',
    browser: 'Safari',
    steps: [`Open this page in Safari.`, `Tap Share ${sv(I.share, 18)} at the bottom of the screen.`, `Tap Add to Home Screen ${sv(I.plus, 18)}, then Add.`],
    note: 'Reminders need iOS 16.4 or later and work once the app is on your Home Screen.',
  },
  android: {
    title: 'Android',
    browser: 'Chrome',
    steps: ['Open this page in Chrome.', 'Tap Install when Chrome offers it.', `Or open the menu ${sv(I.dots, 18)} and tap Install app (on some phones: Add to home screen).`],
    note: 'Then open AI Safety India from your home screen.',
  },
  desktop: {
    title: 'Computer',
    browser: 'Chrome or Edge',
    steps: ['Open this page in Chrome or Edge.', `Click the install icon ${sv(I.install, 18)} at the right of the address bar.`, 'The app opens in its own window. On a Mac with Safari: File, then Add to Dock.'],
    note: 'Reminders show like any other notification on your computer.',
  },
});

// Which of the three columns is this device (same tests as T29 install.js and push.js)
export function deviceOf(ua = '', maxTouchPoints = 0) {
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'desktop';
}

export const INSTALL_KINDS = Object.freeze(['checking', 'prompt', 'ios-hint', 'installed', 'unsupported']);
export const PUSH_STATES = Object.freeze(['checking', 'off', 'on', 'busy', 'denied', 'ios', 'signedOut', 'noKey', 'unavailable', 'error']);

// The review states (?mock=1&state=<name>): an install kind, a push state and the device the columns put first
export const STATES = Object.freeze({
  prompt: { install: 'prompt', push: 'off', device: 'android' },
  ios: { install: 'ios-hint', push: 'ios', device: 'ios' },
  installed: { install: 'installed', push: 'on', device: 'android' },
  'installed-off': { install: 'installed', push: 'off', device: 'ios' },
  desktop: { install: 'prompt', push: 'off', device: 'desktop' },
  unsupported: { install: 'unsupported', push: 'unavailable', device: 'desktop' },
  denied: { install: 'installed', push: 'denied', device: 'android' },
  'signed-out': { install: 'prompt', push: 'signedOut', device: 'android' },
  'no-key': { install: 'installed', push: 'noKey', device: 'android' },
  busy: { install: 'installed', push: 'busy', device: 'android' },
  error: { install: 'installed', push: 'error', device: 'android' },
});

const btn = (cls, act, label, o = {}) =>
  `<button type="button" class="apl-btn ${cls}" data-act="${esc(act)}"${o.disabled ? ' disabled aria-disabled="true"' : ''}>${label}</button>`;

// The card for this device
export function installCard(kind, { copied = false } = {}) {
  if (kind === 'checking') {
    return `<section class="apl-card" aria-labelledby="apl-card-h"><h2 id="apl-card-h" class="apl-h2">Install on this device</h2>
<p class="apl-p">Checking what this browser can do. The steps for every device are below.</p></section>`;
  }
  if (kind === 'prompt') {
    return `<section class="apl-card" aria-labelledby="apl-card-h"><h2 id="apl-card-h" class="apl-h2">Install on this device</h2>
<p class="apl-p">One tap, no app store. You can remove it like any other app.</p>
<div class="apl-acts">${btn('apl-go', 'install', `${sv(I.install, 18)}<span>Install</span>`)}</div></section>`;
  }
  if (kind === 'ios-hint') {
    return `<section class="apl-card" aria-labelledby="apl-card-h"><h2 id="apl-card-h" class="apl-h2">Install on iPhone</h2>
<ol class="apl-two">
<li><span class="apl-n">1</span><span>Tap Share ${sv(I.share, 18)}</span></li>
<li><span class="apl-n">2</span><span>Add to Home Screen ${sv(I.plus, 18)}</span></li>
</ol>
<p class="apl-small">Then open AI Safety India from your Home Screen. Reminders work from there.</p></section>`;
  }
  if (kind === 'installed') {
    return `<section class="apl-card" aria-labelledby="apl-card-h"><h2 id="apl-card-h" class="apl-h2"><span class="apl-ok">${sv(I.check, 20)}</span>The app is on this device</h2>
<p class="apl-p">Open it from your home screen (Home Screen on iPhone), or from here.</p>
<div class="apl-acts"><a class="apl-btn apl-go" href="/account?source=app">Open the app</a></div></section>`;
  }
  return `<section class="apl-card" aria-labelledby="apl-card-h"><h2 id="apl-card-h" class="apl-h2">This browser cannot install the app</h2>
<p class="apl-p">Open this page in Chrome or Edge on a computer or an Android phone, or in Safari on iPhone.</p>
<div class="apl-acts">${btn('apl-2', 'copy', 'Copy the link')}</div>
<p class="apl-small" role="status">${copied ? 'Link copied.' : ''}</p></section>`;
}

const PUSH = {
  checking: { status: 'Checking this device' },
  off: { status: 'Off on this device', act: ['push-on', 'Turn on'] },
  on: { status: 'On for this device', act: ['push-off', 'Turn off'], ok: true },
  busy: { status: 'Turning on', act: ['push-on', 'Turning on', true] },
  denied: { status: 'Blocked in this browser', note: 'Allow notifications for this site in your browser settings, then come back here.' },
  ios: { status: 'Install the app first', note: 'On iPhone and iPad, reminders work once the app is on your Home Screen (iOS 16.4 or later).' },
  signedOut: { status: 'Sign in first', link: ['/signin?next=%2Fapp', 'Sign in'] },
  noKey: { status: 'Not switched on yet', note: 'Reminders in the app are not ready yet. They all come by email for now.' },
  unavailable: { status: 'Not available in this browser', note: 'Install the app, or open this page in Chrome, Edge or Safari.' },
  error: { status: 'We could not turn them on', note: 'Check your connection and try again.', act: ['push-on', 'Try again'] },
};

export function pushBlock(state) {
  const s = PUSH[state] || PUSH.off;
  const act = s.act ? `<div class="apl-acts">${btn(state === 'on' ? 'apl-2' : 'apl-go', s.act[0], s.act[1], { disabled: s.act[2] })}</div>` : '';
  const link = s.link ? `<div class="apl-acts"><a class="apl-btn apl-go" href="${esc(s.link[0])}">${esc(s.link[1])}</a></div>` : '';
  return `<section class="apl-push" aria-labelledby="apl-push-h" data-push="${esc(state)}">
<h2 id="apl-push-h" class="apl-h2">${sv(I.bell, 20)}${esc(TEXT.pushTitle)}</h2>
<p class="apl-p">${esc(TEXT.pushWhat)}</p>
<p class="apl-status${s.ok ? ' is-on' : ''}" role="status" aria-live="polite">${s.ok ? sv(I.check, 18) : ''}${esc(s.status)}</p>
${s.note ? `<p class="apl-small">${esc(s.note)}</p>` : ''}${act}${link}
<p class="apl-small">${esc(TEXT.pushEmail)}</p></section>`;
}

const CHEV = sv('<path d="m9 18 6-6-6-6"/>', 16);
// a row that opens its part in place (a disclosure button, so what is closed is not on the page at all)
const more = (cls, id, title, sub, body, open = false) =>
  `<div class="apl-more ${cls}"><button type="button" class="apl-row" data-more aria-expanded="${open}" aria-controls="${id}-b"><span class="apl-rt"><b id="${id}">${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</span><span class="apl-chev" aria-hidden="true">${CHEV}</span></button><div class="apl-body" id="${id}-b"${open ? '' : ' hidden'}>${body}</div></div>`;

function doesBlock() {
  return `<section class="apl-does" aria-labelledby="apl-does-h"><h2 id="apl-does-h" class="apl-k2 vh">${esc(TEXT.doesTitle)}</h2><ul class="apl-list">
${DOES.map(([ic, b, s]) => `<li><span class="apl-li-ic">${sv(I[ic], 20)}</span><div><b>${esc(b)}</b><span>${esc(s)}</span></div></li>`).join('\n')}
</ul></section>`;
}

// steps carry the icons above, written here (no outside text), so they are not escaped
function howBlock(device) {
  const order = [device, ...['ios', 'android', 'desktop'].filter((d) => d !== device)];
  return `<section class="apl-how" aria-labelledby="apl-how-h"><h2 id="apl-how-h" class="apl-k2 vh">${esc(TEXT.howTitle)}</h2><div class="apl-cols">
${order
  .map((d) => {
    const h = HOW[d];
    const mine = d === device ? `<span class="apl-mine">${esc(TEXT.thisDevice)}</span>` : '';
    return `<article class="apl-col${d === device ? ' is-mine' : ''}" data-device="${d}"><h3 class="apl-h3">${esc(h.title)}${mine}</h3><p class="apl-browser">${esc(h.browser)}</p>
<ol class="apl-steps">${h.steps.map((s, i) => `<li><span class="apl-n">${i + 1}</span><span>${s}</span></li>`).join('')}</ol>
<p class="apl-small">${esc(h.note)}</p></article>`;
  })
  .join('\n')}
</div></section>`;
}

export function page({ install = 'prompt', push = 'off', device = 'desktop', copied = false } = {}) {
  const kind = INSTALL_KINDS.includes(install) ? install : 'unsupported';
  const dev = HOW[device] ? device : 'desktop';
  const p = PUSH_STATES.includes(push) ? push : 'off';
  // reminders: one tap away, with their state as the row's value (law 6); the toggle works once installed
  const after = false;
  const status = (PUSH[p] || PUSH.off).status;
  return `<header class="apl-top"><span class="apl-ctx">${esc(TEXT.ctx)}</span><a class="apl-back" href="/account">${esc(TEXT.back)}</a></header>
<main class="apl-page" id="main">
<div class="apl-col-a">
<p class="apl-k apl-label">${esc(TEXT.label)}</p>
<h1 class="apl-h" tabindex="-1">${esc(TEXT.title)}</h1>
<p class="apl-lede">${esc(TEXT.lede)}</p>
<div class="apl-slot" data-install="${kind}">${installCard(kind, { copied })}</div>
</div>
<div class="apl-col-b">
<div class="apl-group">
${more('apl-m-push', 'apl-m-push-t', TEXT.pushTitle, status, pushBlock(p), after)}
${more('apl-m-does', 'apl-m-does-t', TEXT.doesTitle, 'Today, reminders, offline, updates', doesBlock())}
${more('apl-m-how', 'apl-m-how-t', TEXT.howTitle, `${HOW[dev].title} first, then the others`, howBlock(dev))}
</div>
</div>
</main>`;
}
