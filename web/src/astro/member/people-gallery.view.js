// People gallery (Community): the markup, pure HTML strings from the kit's parts (faces, tag pills, the peek, the
// right-click menu, toasts). Every value is escaped. No em or en dashes. Design: C1 Face wall (approved 25 Nov 2026,
// mockups/m25-declutter/c1.html): a big face, the name and one quiet line; the rest opens in the profile. Protections: docs/build/PEOPLE-PROTECTION-RULES.md.
import { esc } from '../../static/esc.js';
import { faceHtml } from '../ui/face.js';
import { normaliseLink } from '../ui/link.js';
import { pillHtml } from '../ui/pill.js';
import { DAY_CAP, FIELDS, linkText, myCard, quietLine, RULES, shows, trackHue, viewNamed, WHO } from './people-gallery.model.js';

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

// ---------- the head: the title, then search, Everyone / My group and My profile on one row (C1 Face wall) ----------
export function headHtml(vm) {
  const f = vm.f || {};
  const who = f.who === 'group' ? 'group' : 'all';
  const seg = [['all', 'Everyone'], ['group', 'My group']].map(([k, l]) => `<button type="button" data-seg="${k}" aria-pressed="${who === k}">${esc(l)}</button>`).join('');
  return `<header class="pg-head"><h1 class="pg-h1" tabindex="-1">Community</h1><div class="pg-tools">
    <label class="pg-q">${IC.search}<input id="pg-q" type="search" placeholder="Name, role or city" value="${esc(f.q || '')}" autocomplete="off" aria-label="Search people"></label>
    <span class="pg-segs" role="group" aria-label="Who">${seg}</span>
    <button type="button" class="pg-btn" data-act="me">My profile</button></div></header>`;
}
export const rulesHtml = () => `<section class="pg-rules" aria-label="Community rules"><h3>Community rules</h3><dl>${RULES.map(([a, b]) => `<div><dt>${esc(a)}</dt><dd>${esc(b)}</dd></div>`).join('')}</dl></section>`;

export const capHtml = () => `<div class="pg-cap" role="status">${IC.pause}<div><b>That is ${DAY_CAP} for today.</b><p>You have opened ${DAY_CAP} profiles and links today. More tomorrow. The limit keeps members safe from copying; it is the same for everyone.</p></div></div>`;

// open views, said once on the wall before any open (R4-3)
export const VIEWS_NOTE = 'Opening a profile tells that person you looked, when they can see your profile too.';

// ---------- the face wall: a big face, the name and one quiet line; everything else is in the profile ----------
export function cardHtml(p, me) {
  const you = p.uid === me?.uid;
  const line = quietLine(p);
  const said = you ? 'You' : line;
  return `<article class="pg-card" data-row="${esc(p.uid)}" data-ctx="person" tabindex="0" role="button" aria-label="${esc(p.name)}${said ? `, ${esc(said)}` : ''}">
    ${faceHtml({ uid: p.uid, seed: p.seed, photo: p.photo }, { size: 112 })}
    <b class="pg-nm">${esc(p.name)}</b><span class="pg-ln"${said ? ` title="${esc(you ? line || 'You' : line)}"` : ''}>${esc(said)}</span>
  </article>`;
}

export function galleryHtml(vm) {
  const f = vm.f || {};
  const meHidden = !vm.list.some((p) => p.uid === vm.me.uid) && !f.q && f.who !== 'group';
  const grid = vm.list.length ? vm.list.map((p) => cardHtml(p, vm.me)).join('') : '<p class="pg-none">No one matches. Try a city or a role.</p>';
  return `<div class="pg-wrap">${watermarkHtml(vm.stamp, 24)}${headHtml(vm)}${vm.left <= 0 ? capHtml() : ''}
    <div class="pg-grid" id="pg-grid">${grid}</div>
    ${meHidden ? `<p class="pg-note">${IC.eye}<span>You are hidden from the wall. Change it in My profile.</span></p>` : ''}
    <p class="pg-note" data-views>${IC.eye}<span>${esc(VIEWS_NOTE)}</span></p></div>`;
}

// ---------- the profile (in the kit's peek; a bottom sheet on a phone) ----------
export function profileHtml(p, vm) {
  const you = p.uid === vm.me.uid;
  const shown = vm.revealed?.has(p.uid);
  const row = (label, body) => (body ? `<div class="pv-r"><dt>${esc(label)}</dt><dd>${body}</dd></div>` : '');
  const words = (list) => (list && list.length ? esc(list.join(', ')) : '');
  const tracks = (p.tracks || []).length ? `<span class="pv-pills">${p.tracks.map((t) => pillHtml(t, { color: trackHue(t) })).join('')}</span>` : '';
  const where = shows(p, 'cohort') ? [p.cohort, p.groupName, p.hub].filter(Boolean).map(esc).join(', ') : '';
  const projects = (p.projects || []).length ? `<ul class="pv-proj">${p.projects.map(([t, m]) => `<li><span>${esc(t)}</span><small>${esc(m)}</small></li>`).join('')}</ul>` : '';
  // the link is checked again where it is drawn (R4-4): a link that fails draws no href at all
  const href = p.link ? normaliseLink(p.link) : { ok: false, url: '' };
  const link = you
    ? ''
    : !p.link && !p.hasLink
      ? '<span class="pv-q">Not shared</span>'
      : shown && p.link
        ? href.ok
          ? `<a class="pv-link" href="${esc(href.url)}" target="_blank" rel="noopener noreferrer nofollow" referrerpolicy="no-referrer" draggable="false">${IC.link}<span title="${esc(linkText(href.url))}">${esc(linkText(href.url))}</span></a><small class="pv-q">Shown to you and logged. ${esc(vm.left)} of ${DAY_CAP} left today.</small>`
          : '<span class="pv-q">This link does not look right, so it is not shown.</span>'
        : `<button type="button" class="pv-reveal" data-act="reveal" data-id="${esc(p.uid)}"${vm.left <= 0 ? ' disabled' : ''}>${IC.link}<span>Show their link</span></button><small class="pv-q">${esc(vm.left)} of ${DAY_CAP} left today.</small>`;
  const line = [shows(p, 'role') ? p.role : '', shows(p, 'city') ? p.city : ''].filter(Boolean).map(esc).join(', ');
  const group = !you && p.visibility === 'group' ? `<p class="pv-q">Only ${esc(p.groupName || 'their group')} sees this profile</p>` : '';
  const seen = you
    ? `<p class="pv-seen">${IC.eye}<span>This is how members see you. Viewed by ${esc(plural(vm.viewers?.length || 0, 'member', 'members'))} this month.</span></p>`
    // the same test the page uses to write the view row (R4-2), so the line never says more than is true (R4-3)
    : viewNamed(myCard(vm), p)
      ? `<p class="pv-seen">${IC.eye}<span>${esc(first(p.name))} sees that you opened this.</span></p>`
      : `<p class="pv-seen">${IC.eye}<span>Your open is counted, your name is not shown.</span></p>`;
  return `<div class="pv" data-id="${esc(p.uid)}">${watermarkHtml(vm.stamp, 14)}
    <div class="pv-id">${faceHtml({ uid: p.uid, seed: p.seed, photo: p.photo }, { size: 96 })}<h2 id="pv-h">${esc(p.name)}</h2>${line ? `<p>${line}</p>` : ''}${group}</div>
    ${shows(p, 'bio') && p.bio ? `<p class="pv-bio">${esc(p.bio)}</p>` : ''}
    <dl class="pv-dl">
      ${row('Open to', shows(p, 'open') ? words(p.open) : '')}
      ${row('Track', tracks)}
      ${row('Profile type', p.type ? esc(p.type) : '')}
      ${row('Affiliation', p.aff ? esc(p.aff) : '')}
      ${row('Expertise', words(p.exp))}
      ${row('Focus areas', words(p.foc))}
      ${row('Where', where)}
      ${row('Projects', projects)}
      ${row('Link', link)}
    </dl>
    ${seen}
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
    </div></div>${rulesHtml()}</div>`;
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
