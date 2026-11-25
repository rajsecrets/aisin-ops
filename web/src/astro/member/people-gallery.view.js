// People gallery (Community): the markup, pure HTML strings from the kit's parts (faces, tag pills, the peek, the
// right-click menu, toasts). Every value is escaped. No em or en dashes. Design: mockups/m18-people round 2,
// 4 Photo cards and the new profile panel. Protections: docs/build/PEOPLE-PROTECTION-RULES.md.
import { esc } from '../../static/esc.js';
import { faceHtml } from '../ui/face.js';
import { pillHtml } from '../ui/pill.js';
import { DAY_CAP, FIELDS, linkKind, linkText, RULES, shows, trackHue, WHO } from './people-gallery.model.js';

const L = (d, cls = 'pg-ic') => `<svg class="${cls}" viewBox="0 0 20 20" aria-hidden="true" focusable="false">${d}</svg>`;
export const IC = Object.freeze({
  shield: L('<path d="M10 2.8 4.2 5v4.6c0 3.7 2.5 6.6 5.8 7.6 3.3-1 5.8-3.9 5.8-7.6V5z"/>'),
  search: L('<circle cx="9" cy="9" r="5.2"/><path d="m16.5 16.5-3.8-3.8"/>'),
  chev: L('<path d="m6 8 4 4 4-4"/>', 'pg-ic pg-ic-s'),
  pin: L('<path d="M10 17.5s5.2-4.6 5.2-9a5.2 5.2 0 0 0-10.4 0c0 4.4 5.2 9 5.2 9z"/><circle cx="10" cy="8.5" r="1.8"/>', 'pg-ic pg-ic-s'),
  eye: L('<path d="M2.5 10s2.8-5.2 7.5-5.2 7.5 5.2 7.5 5.2-2.8 5.2-7.5 5.2S2.5 10 2.5 10z"/><circle cx="10" cy="10" r="2.2"/>'),
  link: L('<path d="M8.3 11.7a3.2 3.2 0 0 0 4.5 0l2.6-2.6a3.2 3.2 0 0 0-4.5-4.5l-.9.9"/><path d="M11.7 8.3a3.2 3.2 0 0 0-4.5 0l-2.6 2.6a3.2 3.2 0 0 0 4.5 4.5l.9-.9"/>'),
  lock: L('<rect x="5" y="9" width="10" height="7.5" rx="1.8"/><path d="M7.2 9V7a2.8 2.8 0 0 1 5.6 0v2"/>', 'pg-ic pg-ic-s'),
  pause: L('<circle cx="10" cy="10" r="7.2"/><path d="M8.3 7.5v5M11.7 7.5v5"/>'),
  globe: L('<circle cx="10" cy="10" r="7.2"/><path d="M2.8 10h14.4M10 2.8c2 2 3 4.4 3 7.2s-1 5.2-3 7.2c-2-2-3-4.4-3-7.2s1-5.2 3-7.2z"/>'),
  group: L('<circle cx="7.5" cy="7.5" r="2.6"/><path d="M3 16c.5-2.6 2.3-4 4.5-4s4 1.4 4.5 4"/><path d="M12.8 5a2.5 2.5 0 0 1 0 5M14.2 12.2c1.6.5 2.6 1.8 2.9 3.8"/>'),
  x: L('<path d="M5.5 5.5l9 9M14.5 5.5l-9 9"/>'),
});

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const first = (n) => String(n || '').split(' ')[0];

// ---------- the watermark: per viewer, faint, never stored ----------
export function watermarkHtml(stamp, n = 18) {
  return `<div class="pg-wm" aria-hidden="true">${Array.from({ length: n }, () => `<span>${esc(stamp)}</span>`).join('')}</div>`;
}

// ---------- the head, the guard line, the rules ----------
export function headHtml(vm) {
  const meFace = faceHtml({ uid: vm.me.uid, seed: vm.me.seed, photo: vm.me.photo }, { size: 20 });
  return `<header class="pg-head"><div><h1 class="pg-h1" tabindex="-1">Community</h1><p class="pg-sub">Members who chose to be found. Some show to everyone, some only to their own group.</p></div>
    <button type="button" class="pg-btn" data-act="me">${meFace}<span>My profile and privacy</span></button></header>
    <div class="pg-guard" role="note">${IC.shield}<span>Members only. Views are open: people see who looked at them. <b data-left>${esc(vm.left)}</b> of ${DAY_CAP} profile opens left today.</span><button type="button" class="pg-lnk" data-act="rules" aria-expanded="${!!vm.rules}">Community rules</button></div>
    ${vm.rules ? rulesHtml() : ''}`;
}
export const rulesHtml = () => `<section class="pg-rules" aria-label="Community rules"><h2>Community rules for this page</h2><dl>${RULES.map(([a, b]) => `<div><dt>${esc(a)}</dt><dd>${esc(b)}</dd></div>`).join('')}</dl></section>`;

export const capHtml = () => `<div class="pg-cap" role="status">${IC.pause}<div><b>That is ${DAY_CAP} for today.</b><p>You have opened ${DAY_CAP} profiles and links today. More tomorrow. The limit keeps members safe from copying; it is the same for everyone.</p></div></div>`;

// ---------- the toolbar: count, search, four filter menus ----------
const FILTERS = [['type', 'Profile type'], ['exp', 'Expertise'], ['foc', 'Focus areas'], ['city', 'City']];
export function toolbarHtml(vm) {
  const f = vm.f || {};
  const btns = FILTERS.map(([k, l]) => `<button type="button" class="pg-fb${f[k] ? ' pg-on' : ''}" data-fm="${k}" aria-haspopup="menu" aria-label="${esc(l)}${f[k] ? `: ${esc(f[k])}` : ''}">${esc(f[k] || l)}${IC.chev}</button>`).join('');
  return `<div class="pg-bar"><p class="pg-n"><b>${esc(plural(vm.list.length, 'person', 'people'))}</b><span>who chose everyone, or your group</span></p>
    <label class="pg-q">${IC.search}<input id="pg-q" type="search" placeholder="Search" value="${esc(f.q || '')}" autocomplete="off" aria-label="Search people"></label>
    <div class="pg-fbs">${btns}</div></div>`;
}

// ---------- 4 Photo cards: one fixed photo frame, then the same five labelled rows on every card ----------
const row = (label, inner, pills = false) => `<div class="pg-f"><span class="pg-fl">${esc(label)}</span><div class="pg-fv${pills ? ' pg-pills' : ''}">${inner}</div></div>`;
const notShared = '<span class="pg-ns">Not shared</span>';
const text = (v) => (v ? `<span class="pg-t" title="${esc(v)}">${esc(v)}</span>` : notShared);
const ONE = { color: 'grey' }; // one tonal colour for every Community pill (declutter review); only a course keeps its hue
const pills = (list) => (list && list.length ? list.map((t) => pillHtml(t, ONE)).join('') : notShared);
export const hueOf = (p) => trackHue((p.tracks || [])[0]);

export function cardHtml(p, me) {
  const you = p.uid === me?.uid;
  const lock = !you && p.visibility === 'group' ? `<span class="pg-lock" title="Only ${esc(p.groupName || 'their group')} can see this person">${IC.lock}${esc(p.groupName || 'Group')}</span>` : '';
  return `<article class="pg-card" data-row="${esc(p.uid)}" data-ctx="person" tabindex="0" role="button" aria-label="${esc(p.name)}${p.type ? `, ${esc(p.type)}` : ''}">
    <div class="pg-ph pg-h-${esc(hueOf(p))}">${faceHtml({ uid: p.uid, seed: p.seed, photo: p.photo }, { size: 160 })}${lock}</div>
    <div class="pg-cb"><b class="pg-nm" title="${esc(p.name)}">${esc(p.name)}${you ? '<i class="pg-you">You</i>' : ''}</b>
      ${row('Profile type', p.type ? pillHtml(p.type, ONE) : notShared, true)}
      ${row('Affiliation', text(p.aff))}
      ${row('Location', text(shows(p, 'city') ? p.city : ''))}
      ${row('Expertise', pills(p.exp), true)}
      ${row('Focus areas', pills(p.foc), true)}
    </div>
  </article>`;
}

export function galleryHtml(vm) {
  const meHidden = !vm.list.some((p) => p.uid === vm.me.uid) && !vm.f?.q && !Object.values(vm.f || {}).some(Boolean);
  const grid = vm.list.length ? vm.list.map((p) => cardHtml(p, vm.me)).join('') : '<p class="pg-none">Nobody matches. Try fewer filters.</p>';
  return `<div class="pg-wrap">${watermarkHtml(vm.stamp, 24)}${headHtml(vm)}${vm.left <= 0 ? capHtml() : ''}${toolbarHtml(vm)}
    <div class="pg-grid" id="pg-grid">${grid}</div>
    ${meHidden ? `<p class="pg-note">${IC.eye}<span>You are hidden from the gallery. Change it in My profile and privacy.</span></p>` : ''}
    <div class="pg-open">${IC.eye}<p><b>Views are open both ways.</b> When you open someone's profile, they see your name and face in "Who viewed your profile". When someone opens yours, you see them too. Nobody browses in secret.</p></div></div>`;
}

// ---------- the profile panel (in the kit's peek) ----------
export function profileHtml(p, vm) {
  const you = p.uid === vm.me.uid;
  const shown = vm.revealed?.has(p.uid);
  const sec = (label, body) => (body ? `<section class="pv-s"><h3>${esc(label)}</h3>${body}</section>` : '');
  const plist = (list, opt) => (list && list.length ? `<div class="pv-pills">${list.map((t) => pillHtml(t, opt?.(t))).join('')}</div>` : '');
  const kind = linkKind(p.link || '');
  const act = you
    ? '<p class="pv-hint">This is how members see you. Change it in My profile and privacy.</p>'
    : !p.link
      ? '<p class="pv-hint">No link shared yet.</p>'
      : shown
        ? `<a class="pg-btn pg-main pv-cta pv-shown" href="${esc(p.link)}" target="_blank" rel="noopener noreferrer nofollow" referrerpolicy="no-referrer" draggable="false">${IC.link}<span>${esc(linkText(p.link))}</span></a><p class="pv-hint">Shown to you and logged. ${esc(vm.left)} of ${DAY_CAP} left today.</p>`
        : `<button type="button" class="pg-btn pg-main pv-cta" data-act="reveal" data-id="${esc(p.uid)}"${vm.left <= 0 ? ' disabled' : ''}>${IC.link}<span>Connect on ${esc(kind)}</span></button><p class="pv-hint">${esc(vm.left)} of ${DAY_CAP} left today. ${esc(first(p.name))} sees who opened their link.</p>`;
  const viewed = Number(p.views) || 0;
  const views = you
    ? `<p class="pv-views">${IC.eye}<span>Viewed by ${esc(plural(vm.viewers?.length || 0, 'member', 'members'))} this month</span></p>`
    : `<p class="pv-views">${IC.eye}<span>Viewed by ${esc(plural(viewed, 'member', 'members'))} this month. Your view shows to ${esc(first(p.name))}.</span></p>`;
  const projects = (p.projects || []).length ? `<ul class="pv-proj">${p.projects.map(([t, m]) => `<li><b>${esc(t)}</b><span>${esc(m)}</span></li>`).join('')}</ul>` : '';
  const line = [shows(p, 'role') ? p.role : '', p.aff].filter(Boolean).map(esc).join(', ');
  return `<div class="pv" data-id="${esc(p.uid)}">${watermarkHtml(vm.stamp, 14)}
    <div class="pv-ph pg-ph pg-h-${esc(hueOf(p))}">${faceHtml({ uid: p.uid, seed: p.seed, photo: p.photo }, { size: 150 })}</div>
    <div class="pv-id"><h2 id="pv-h">${esc(p.name)}</h2>${line ? `<p>${line}</p>` : ''}
      <div class="pv-meta">${shows(p, 'city') && p.city ? `<span class="pv-city">${IC.pin}${esc(p.city)}</span>` : ''}${p.type ? pillHtml(p.type, ONE) : ''}</div></div>
    <div class="pv-act">${act}</div>
    ${views}
    ${sec('About', shows(p, 'bio') && p.bio ? `<p class="pv-bio">${esc(p.bio)}</p>` : '')}
    ${sec('Tracks', plist(p.tracks, (t) => ({ color: trackHue(t) })))}
    ${sec('Expertise', plist(p.exp, () => ONE))}
    ${sec('Focus areas', plist(p.foc, () => ONE))}
    ${sec('Open to', shows(p, 'open') ? plist(p.open, () => ONE) : '')}
    ${sec('With us', shows(p, 'cohort') ? `<p class="pv-line">${[p.cohort, p.groupName, p.hub].filter(Boolean).map(esc).join(', ')}</p>` : '')}
    ${sec('Projects', projects)}
    <p class="pv-foot">Members only, never exported. Viewed by ${esc(vm.stamp)}.</p>
  </div>`;
}

// ---------- the consent card: at cohort start and at cohort end ----------
const WHO_IC = { everyone: IC.globe, group: IC.group, nobody: IC.lock };
export function consentHtml(moment, vm, pick) {
  const cohort = vm.me.cohortName || 'Your cohort';
  const intro = moment === 'end'
    ? { k: `${cohort} is done. Your certificate is ready`, h: 'Keep your profile visible?', p: 'The cohort is over, but the community stays. Choose who can still find you, so people can keep connecting with you after the cohort.' }
    : { k: `${cohort} is starting`, h: 'Who can see your profile?', p: 'Before your first class: choose who in the community can find you. People use the gallery to find a mentor, a collaborator or a teammate. You can change this any time.' };
  const opts = WHO.map(([k, t, d]) => `<button type="button" role="radio" class="cs-o" data-pick="${k}" aria-checked="${pick === k}">${WHO_IC[k]}<span><b>${esc(t)}</b><small>${esc(k === 'group' && vm.me.groupName ? `Only the people in ${vm.me.groupName} can see you.` : d)}</small></span></button>`).join('');
  return `<div class="pg-dlg pg-consent" role="dialog" aria-modal="true" aria-labelledby="cs-h">
    <header><span class="cs-k">${esc(intro.k)}</span><button type="button" class="pg-x" data-act="shut" aria-label="Close">${IC.x}</button></header>
    <h2 id="cs-h">${esc(intro.h)}</h2><p class="pg-why">${esc(intro.p)}</p>
    <div class="cs-cols"><div class="cs-opts" role="radiogroup" aria-label="Who can see your profile">${opts}</div>
      <div><h3>How members will see you</h3><div class="cs-prev" data-prev>${previewHtml(vm, pick)}</div><p class="pv-hint">Views are open: whoever opens your profile shows up in your "Who viewed your profile".</p></div></div>
    <div class="pg-dlg-f"><button type="button" class="pg-btn" data-act="shut">Decide later</button><button type="button" class="pg-btn pg-main" data-act="consent-save" data-moment="${esc(moment)}">Save my choice</button></div></div>`;
}
export function previewHtml(vm, pick) {
  if (pick === 'nobody' || !vm.mine) return `<p class="pg-note">${IC.eye}<span>Hidden. Members do not see you.</span></p>`;
  return cardHtml({ ...vm.mine, visibility: pick || vm.mine.visibility }, vm.me);
}

// ---------- My profile and privacy ----------
export function sheetHtml(vm) {
  const m = vm.mine || {};
  const who = vm.my?.who || 'nobody';
  const sw = (k, label) => `<label class="pg-sw"><span>${esc(label)}</span><input type="checkbox" data-field="${esc(k)}"${shows(m, k) ? ' checked' : ''}><i aria-hidden="true"></i></label>`;
  const people = (list) => (list || []).map(([uid, n, d, seed]) => `<li>${faceHtml({ uid, seed }, { size: 24 })}<span>${esc(n)}</span><time>${esc(d)}</time></li>`).join('');
  const hidden = who === 'nobody' || vm.my?.paused;
  return `<div class="pg-dlg pg-sheet" role="dialog" aria-modal="true" aria-labelledby="sh-h">
    <header><h2 id="sh-h">My profile and privacy</h2><button type="button" class="pg-x" data-act="shut" aria-label="Close">${IC.x}</button></header>
    <p class="pg-why">You choose what members see, so people can find a mentor or a collaborator. Your email is never shown. You can pause or hide at any time, and it takes effect at once.</p>
    <div class="sh-cols"><div>
      <h3>Who can see me</h3>
      <div class="pg-seg" role="radiogroup" aria-label="Who can see me">${WHO.map(([k, t]) => `<button type="button" role="radio" data-who="${k}" aria-checked="${who === k}">${esc(t)}</button>`).join('')}</div>
      <h3>What they see</h3><div class="pg-sws">${FIELDS.map(([k, l]) => sw(k, l)).join('')}</div>
      <h3>The link people use</h3>
      <input class="pg-in" id="pg-link" type="url" maxlength="200" value="${esc(linkText(m.link || ''))}" aria-label="The link people use to connect" autocomplete="url" placeholder="linkedin.com/in/your-name">
      <p class="pv-hint">LinkedIn or any page you choose. Only shown when a member clicks, and logged.</p>
      <label class="pg-sw pg-sw-pause"><span>Pause my profile</span><input type="checkbox" data-pause${vm.my?.paused ? ' checked' : ''}><i aria-hidden="true"></i></label>
    </div><div>
      <h3>How members see you</h3><div class="cs-prev" data-prev>${hidden ? `<p class="pg-note">${IC.eye}<span>Hidden. Members do not see you now.</span></p>` : cardHtml({ ...m, visibility: who }, vm.me)}</div>
      <h3>Who viewed your profile this month</h3><ul class="pg-vw">${people(vm.viewers) || '<li class="pg-ns">Nobody yet</li>'}</ul>
      <h3>Who opened your link this month</h3><ul class="pg-vw">${people(vm.linkOpens) || '<li class="pg-ns">Nobody yet</li>'}</ul>
      <p class="pv-hint">If something feels wrong, Maithili can help: report it and she will look within a day.</p>
    </div></div></div>`;
}

// ---------- the soft check, the paused screen, the appeal, the report ----------
export const checkHtml = () => `<div class="pg-dlg pg-small" role="dialog" aria-modal="true" aria-labelledby="ck-h"><h2 id="ck-h">A quick check</h2>
  <p class="pg-why">This browser is opening profiles in a way that looks automated. Please confirm you are here. If a bot or AI agent is using this browser, access to Community will be paused.</p>
  <label class="pg-ck"><input type="checkbox" id="pg-ck"><span>I am a person, looking people up to connect</span></label>
  <div class="pg-dlg-f"><button type="button" class="pg-btn pg-main" data-act="pass">Continue</button></div></div>`;

export function pausedHtml(why) {
  return `<div class="pg-paused" role="alert"><span class="pz-i">${IC.pause}</span><h1 class="pg-h1" tabindex="-1">We paused access to Community</h1>
    <p>${esc(why)} That looks like a bot or an AI agent, so access to Community is paused for this browser. The rest of AI Safety India still works.</p>
    <dl><div><dt>What happened</dt><dd>The page saw automated use. The team has been told.</dd></div><div><dt>Your data</dt><dd>Nothing here can be exported. Every profile opened today carries your member mark.</dd></div><div><dt>If this was a mistake</dt><dd>Write to Maithili. A person reads it and turns access back on, usually within a day.</dd></div></dl>
    <button type="button" class="pg-btn pg-main" data-act="appeal">Write to Maithili</button></div>`;
}
export const appealHtml = () => `<div class="pg-dlg pg-small" role="dialog" aria-modal="true" aria-labelledby="ap-h"><header><h2 id="ap-h">Write to Maithili</h2><button type="button" class="pg-x" data-act="shut" aria-label="Close">${IC.x}</button></header>
  <p class="pg-why">Tell her what you were doing. A person reads every message and turns access back on if it was a mistake.</p>
  <label class="pg-ta"><span>Your message</span><textarea id="pg-ap" rows="4" maxlength="1000" placeholder="For example: I was looking for governance mentors for our Pune reading group."></textarea></label>
  <div class="pg-dlg-f"><button type="button" class="pg-btn" data-act="shut">Cancel</button><button type="button" class="pg-btn pg-main" data-act="appeal-send">Send</button></div></div>`;
export const REPORT_WHY = Object.freeze(['Not a real person', 'Copying or scraping profiles', 'Spam or selling', 'Made me uncomfortable', 'Something else']);
export const reportHtml = (p) => `<div class="pg-dlg pg-small" role="dialog" aria-modal="true" aria-labelledby="rp-h"><header><h2 id="rp-h">Report ${esc(p.name)}</h2><button type="button" class="pg-x" data-act="shut" aria-label="Close">${IC.x}</button></header>
  <div class="pg-rp" role="radiogroup" aria-label="Why">${REPORT_WHY.map((r, i) => `<label><input type="radio" name="pg-rp" value="${esc(r)}"${i ? '' : ' checked'}><span>${esc(r)}</span></label>`).join('')}</div>
  <div class="pg-dlg-f"><button type="button" class="pg-btn" data-act="shut">Cancel</button><button type="button" class="pg-btn pg-main" data-act="report-send" data-id="${esc(p.uid)}">Send report</button></div></div>`;

export const messageHtml = (title, body) => `<div class="pg-msg"><h1 class="pg-h1" tabindex="-1">${esc(title)}</h1><p>${esc(body)}</p></div>`;
