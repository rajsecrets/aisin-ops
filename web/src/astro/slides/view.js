// AISIN Slides, the screens as HTML (approved round 3, mockups/m15-slides). Pure strings: every piece of text people
// typed goes through esc. Numbers that place things (a bar's length, a word's spot, a theme's colours) are written as
// data-* and set through the CSSOM by paint() in the client, because the page's policy refuses style attributes.
//
//   (the Slides home, the deck wall, is wall.js)
//   stageHtml(slide, sum, o)        one slide as the room sees it; mode 'stage' | 'thumb' | 'canvas'
//   editorHtml(deck, sel)           slides strip, the slide, the inspector
//   goLiveHtml(deck, o)             the go live sheet
//   presenterHtml(deck, i, sum, o)  now, next, timer, notes, the room's numbers and moderation
//   phoneHtml(st)                   the phone join page

import { esc } from '../../static/esc.js';
import { toHtml } from '../ui/richtext.js';
import { pillHtml } from '../ui/pill.js';
import { dateHtml, timeHtml } from '../ui/datepick.js';
import { stepperHtml } from '../ui/stepper.js';
import { icon } from '../forms/ui.js';
import { CLAIM_GROUPS, HAS_OPTIONS, KINDS, LIMITS, THEMES, TRACKS, codeWords } from './model.js';
import { GRID, clusters, curve, leaderboard, pct, placeOf, scaleMean, teamBoard, topWords, total, visibleClaims, visibleQs, wallGroups } from './tally.js';

// where people join: this site's own join page (a short host such as live.aisafetyindia.org is a later DNS step)
export const joinAt = (loc = globalThis.location) => (loc ? `${loc.host}/slides/join` : 'slides/join');
const fmt = (n) => Number(n || 0).toLocaleString('en-IN');
const cap = (t) => String(t).charAt(0).toUpperCase() + String(t).slice(1);
const pill = (text, hue) => pillHtml(text, { color: hue });
export const trackPill = (track) => (TRACKS[track] ? `<span class="pt-tag sl-track sl-track-${esc(track)}" title="${esc(TRACKS[track].name)}">${esc(TRACKS[track].short)}</span>` : '');
const SV = {
  live: '<circle cx="12" cy="12" r="2.4"/><path d="M7.8 16.2a6 6 0 0 1 0-8.4M16.2 7.8a6 6 0 0 1 0 8.4M5 19a10 10 0 0 1 0-14M19 5a10 10 0 0 1 0 14"/>',
  screen: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  clap: '<path d="M7 9.5 4.8 7.3a1.3 1.3 0 0 1 1.9-1.8l3.6 3.6M8.5 7.2 6.9 5.6a1.3 1.3 0 0 1 1.8-1.8l4.4 4.4c1.6 1.6 1.6 4.3 0 5.9l-.7.7a4.8 4.8 0 0 1-6.8 0L3.4 12.6A1.3 1.3 0 0 1 5.2 10.8l1.5 1.5"/>',
  heart: '<path d="M12 19.5S4 14.8 4 9.3A4 4 0 0 1 12 7.5a4 4 0 0 1 8 1.8c0 5.5-8 10.2-8 10.2z"/>',
  idea: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.3 1.2 2.2h4.8c.1-.9.5-1.6 1.2-2.2A6 6 0 0 0 12 3Z"/>',
  play: '<path d="M8 5.5v13l10-6.5z"/>',
  prev: '<path d="M14.5 5.5 8 12l6.5 6.5"/>',
  grip: '<circle cx="9" cy="6" r="1.2"/><circle cx="15" cy="6" r="1.2"/><circle cx="9" cy="12" r="1.2"/><circle cx="15" cy="12" r="1.2"/><circle cx="9" cy="18" r="1.2"/><circle cx="15" cy="18" r="1.2"/>',
};
export const svg = (name, cls = 'fx-ic') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${SV[name] || ''}</svg>`;
export const REACTIONS = Object.freeze([['clap', 'Applause'], ['heart', 'Love it'], ['idea', 'Good point']]);

// ---------- the plain states (the deck wall itself is wall.js) ----------
export const offHtml = (text) => `<main class="fx-main"><div class="fx-empty sl-empty"><h1 tabindex="-1" data-focus>Slides</h1><p>${esc(text)}</p></div></main>`;
export const signInHtml = (next) => `<main class="fx-main"><div class="fx-empty sl-empty"><h1 tabindex="-1" data-focus>Sign in to open Slides</h1><a class="fx-btn is-main" href="${esc(next)}">Sign in</a></div></main>`;

// ---------- one slide as the room sees it ----------
// a thumbnail cuts the question after two lines on purpose (the strip's button names the whole slide)
const head = (s, thumb) => `<p class="sl-eb">${esc(KINDS[s.type].name)}</p><h2 class="sl-q"${thumb ? ' data-ellipsis' : ''}>${esc(s.title)}</h2>`;
const bars = (s, sum, { small = false, correct = null, mine = null } = {}) => {
  const t = total(sum.votes);
  return `<ol class="sl-bars${small ? ' small' : ''}">${s.options.map((o, i) => `<li${i === correct ? ' data-ok="1"' : ''}${i === mine ? ' data-mine="1"' : ''}><span class="sl-fill" data-p="${pct(sum.votes[i], t)}"></span><span class="sl-olab">${esc(o)}${i === correct ? '<i class="sl-okw">Right answer</i>' : ''}</span><b>${pct(sum.votes[i], t)}%</b>${small ? '' : `<small>${fmt(sum.votes[i])}</small>`}</li>`).join('')}</ol>`;
};
/** words of the cloud in a 1000 by 330 box: no overlaps; a word keeps its spot between redraws while it still fits */
export function layoutCloud(top, place = new Map()) {
  const VW = 1000, VH = 330;
  const mx = top.length ? top[0][1] : 1;
  const placed = [], out = [];
  for (const [w, c] of top) {
    const size = Math.round(18 + 46 * Math.sqrt(c / mx));
    const wd = size * 0.56 * w.length + 12, ht = size * 1.2;
    const fits = (x, y) => x - wd / 2 >= 0 && x + wd / 2 <= VW && y - ht / 2 >= 0 && y + ht / 2 <= VH && placed.every((b) => x + wd / 2 < b[0] || x - wd / 2 > b[2] || y + ht / 2 < b[1] || y - ht / 2 > b[3]);
    let pos = place.get(w);
    if (!pos || !fits(pos.x, pos.y)) {
      pos = null;
      for (let a = 0, r = 0; r < 520; a += 0.32, r += 0.9) { const x = VW / 2 + r * Math.cos(a) * 1.9, y = VH / 2 + r * Math.sin(a) * 0.62; if (fits(x, y)) { pos = { x, y }; break; } }
    }
    if (!pos) continue;
    place.set(w, pos);
    placed.push([pos.x - wd / 2, pos.y - ht / 2, pos.x + wd / 2, pos.y + ht / 2]);
    out.push({ w, c, size, x: (pos.x / VW) * 100, y: (pos.y / VH) * 100, o: 0.55 + 0.45 * (c / mx) });
  }
  return out;
}
const MAP_LABEL = { india: 'Official map of India goes here (Survey of India boundary)', world: 'Official world map goes here (India as per Survey of India)' };

/**
 * o: { mode, here (people in the room), code, hubs, team (quiz by hub), named (Q and A names), place (cloud spots),
 *      timeUp (quiz), sim (a run is on) }
 */
export function stageHtml(s, sum, o = {}) {
  const mode = o.mode || 'stage';
  const thumb = mode === 'thumb';
  const live = mode === 'stage';
  let mid = '';
  const hidden = live && !sum.show && !['qa', 'quiet', 'takeaway'].includes(s.type);
  if (hidden) mid = `<div class="sl-hidden"><b>${fmt(sum.n)}</b><span>answers in. Results stay hidden until the facilitator shows them.</span></div>`;
  else if (s.type === 'poll') mid = bars(s, sum, { small: thumb });
  else if (s.type === 'quiz') {
    if (live && !o.timeUp) mid = `<div class="sl-hidden"><b>${fmt(sum.n)}</b><span>answered. The answer shows when time is up.</span></div>`;
    else if (!live) mid = bars(s, sum, { small: thumb, correct: thumb ? null : s.correct });
    else mid = quizBoard(s, sum, o);
  } else if (s.type === 'scale') {
    const mx = Math.max(1, ...sum.scale);
    mid = `<div class="sl-hist">${sum.scale.map((v, i) => `<span data-h="${Math.max(2, Math.round((v / mx) * 100))}"><i></i><b>${i + 1}</b></span>`).join('')}</div>${thumb ? '' : `<div class="sl-ends"><span>${esc(s.lo)}</span>${sum.n ? `<b class="sl-mean">Average ${scaleMean(sum.scale).toFixed(1)}</b>` : ''}<span>${esc(s.hi)}</span></div>`}`;
  } else if (s.type === 'cloud') {
    const top = topWords(sum, thumb ? 8 : 28);
    const items = layoutCloud(top, o.place || new Map()).map((w) => `<span class="sl-w" data-x="${w.x.toFixed(2)}" data-y="${w.y.toFixed(2)}" data-fs="${w.size}" data-o="${w.o.toFixed(2)}" data-word="${esc(w.w)}" data-ctx="word">${esc(w.w)}</span>`).join('');
    mid = top.length || !live
      ? `<div class="sl-cloud" role="img" aria-label="Word cloud, top words: ${esc(top.slice(0, 5).map(([w, c]) => `${w} ${c}`).join(', ') || 'none yet')}">${items}</div>${thumb ? '' : `<p class="sl-top">${top.length ? `Top words: ${top.slice(0, 5).map(([w, c]) => `<b>${esc(w)}</b> ${fmt(c)}`).join(', ')}` : 'Words appear here as people send them.'}</p>`}`
      : '<p class="sl-wait">Words appear here as people send them.</p>';
  } else if (s.type === 'qa') {
    const list = visibleQs(sum).filter((q) => !q.done).slice(0, thumb ? 2 : 5);
    mid = `<ol class="sl-qa">${list.map((q) => `<li data-q="${esc(q.id)}" data-ctx="question"${q.pin ? ' data-pin="1"' : ''}><b>${fmt(q.votes)}</b><span>${esc(cap(q.text))}${q.merged.length && !thumb ? `<small>${fmt(q.merged.length + 1)} people asked this</small>` : ''}</span>${thumb ? '' : `<em>${o.named && q.name ? `${esc(q.name)}, ${esc(q.hub)}` : esc(q.hub)}</em>`}</li>`).join('') || '<li class="sl-wt">Questions appear here as people ask.</li>'}</ol>`;
  } else if (s.type === 'map') {
    const cl = clusters(sum.cells);
    mid = `<div class="sl-map" role="img" aria-label="Map, ${fmt(sum.pins.length || total([...sum.cells.values()]))} pins in ${cl.length} places"><span class="sl-maph">${thumb ? '' : esc(MAP_LABEL[s.which] || MAP_LABEL.india)}</span>${cl.map((c) => `<i class="sl-cl" data-x="${(c.x * 100).toFixed(2)}" data-y="${(c.y * 100).toFixed(2)}" data-r="${c.r}">${c.c > 4 && !thumb ? fmt(c.c) : ''}</i>`).join('')}</div>${thumb ? '' : `<p class="sl-top"><b>${fmt(total([...sum.cells.values()]))}</b> pins in ${cl.length} places.</p>`}`;
  } else if (s.type === 'spectrum' || s.type === 'shift') {
    const shift = s.type === 'shift';
    const nb = total(shift ? sum.after : []);
    const b0 = curve(shift ? sum.before : sum.bins);
    const b1 = shift && nb ? curve(sum.after) : null;
    const max = b1 ? Math.max(b0.max, b1.max) : 0;
    const a = curve(shift ? sum.before : sum.bins, 1000, 220, max), b = b1 ? curve(sum.after, 1000, 220, max) : null;
    mid = `<svg class="sl-dens" viewBox="0 0 1000 220" preserveAspectRatio="none" aria-hidden="true"><path class="was" d="${a.d}"/>${b ? `<path class="now" d="${b.d}"/>` : ''}${a.n ? `<line class="mean" x1="${(a.mean * 10).toFixed(1)}" x2="${(a.mean * 10).toFixed(1)}" y1="0" y2="220"/>` : ''}${b ? `<line class="mean now" x1="${(b.mean * 10).toFixed(1)}" x2="${(b.mean * 10).toFixed(1)}" y1="0" y2="220"/>` : ''}</svg><div class="sl-ends"><span>${esc(s.left)}</span><span>${esc(s.right)}</span></div>`;
    if (!thumb) {
      if (shift) mid += `<p class="sl-top">${b ? `The room moved <b>${Math.abs(Math.round(b.mean - a.mean))} points</b> toward ${esc(b.mean >= a.mean ? s.right : s.left)}. Start ${fmt(a.n)}, end ${fmt(b.n)}.` : `${a.n ? `<b>${fmt(a.n)}</b> answers at the start.` : 'Ask it now.'} At the end of class, ask again and the second curve appears.`}</p>`;
      else mid += `<p class="sl-top">${a.n ? `The room leans toward <b>${esc(a.mean >= 50 ? s.right : s.left)}</b>.` : 'Dots appear as people place them.'}</p>`;
    }
  } else if (s.type === 'claims') {
    const top = visibleClaims(sum).slice(0, thumb ? 2 : 6);
    mid = `<div class="sl-claims">${top.map((c) => `<div class="sl-cm" data-claim="${esc(c.id)}" data-ctx="claim"><span class="sl-g">${esc(c.group)}</span><p>${esc(c.text)}</p>${thumb ? '' : `<small><b>${fmt(c.sup)}</b> support <b>${fmt(c.obj)}</b> object</small>`}</div>`).join('') || '<p class="sl-wt">Claims appear as people add them.</p>'}</div>${thumb || !sum.claims.length ? '' : `<p class="sl-top"><b>${fmt(sum.claims.length)}</b> claims. The ${Math.min(6, top.length)} the room backs or argues with most are on screen.</p>`}`;
  } else if (s.type === 'quiet') {
    const up = sum.thoughts.filter((t) => t.up && !sum.hidden.has(`t:${t.id}`));
    mid = up.length ? `<div class="sl-quiet">${up.slice(-2).map((t) => `<blockquote>${esc(t.text)}</blockquote>`).join('')}</div>` : `<p class="sl-wait"><b>${fmt(sum.thoughts.length)}</b> thoughts sent quietly. The facilitator brings some up, with no names.</p>`;
  } else if (s.type === 'takeaway') {
    const vis = wallGroups(sum);
    const per = thumb ? 3 : 12;
    const pages = Math.max(1, Math.ceil(vis.length / per));
    const pg = Math.min(sum.page || 0, pages - 1);
    mid = `<div class="sl-wall">${vis.slice(pg * per, pg * per + per).map((x) => `<div class="sl-ln" data-line="${esc(x.key)}" data-ctx="line"><span>${esc(x.text)}</span>${thumb ? '' : `<small>${x.n > 1 ? `${fmt(x.n)} people wrote this, ${esc([...x.hubs].join(', '))}` : esc([...x.hubs][0] || '')}</small>`}</div>`).join('') || '<p class="sl-wt">Lines appear here as people add them.</p>'}</div>${thumb || !vis.length ? '' : `<p class="sl-top">${fmt(sum.lines.length)} lines, ${fmt(vis.length)} different ideas.${pages > 1 ? ` Page ${pg + 1} of ${pages}, it turns by itself every 8 seconds.` : ''}</p>`}`;
  }
  const count = live ? `<span class="sl-count"><b>${fmt(sum.n)}</b>${o.here ? ` of ${fmt(o.here)}` : ''} answered${sum.closed ? ', voting closed' : ''}</span>` : '';
  const join = live ? `<footer class="sl-join"><span>${esc(o.joinAt || '')}</span><b>${esc(codeWords(o.code))}</b></footer>` : '';
  return `<div class="sl-slide t-${esc(s.type)}${thumb ? ' is-thumb' : ''}">${head(s, thumb)}<div class="sl-mid">${mid}</div>${count}${join}${live ? '<div class="sl-react" aria-hidden="true"></div>' : ''}</div>`;
}
function quizBoard(s, sum, o) {
  const t = total(sum.votes);
  if (o.team) {
    const rows = teamBoard(sum, s, o.hubs || []);
    return `<ol class="sl-lb team">${rows.map((r, i) => `<li><span class="sl-rk">${i + 1}</span><span>${esc(r.hub)}</span><small>${fmt(r.n)} people</small><b>${fmt(r.avg)}</b></li>`).join('')}</ol><p class="sl-top">Right answer: <b>${esc(s.options[s.correct])}</b>, ${pct(sum.votes[s.correct], t)}% got it. Teams score their average, so a big hub has no edge.</p>`;
  }
  const top = leaderboard(sum, s);
  const pts = (a) => (a.ok ? Math.max(0, Math.round(1000 * (1 - a.ms / (s.secs * 2000)))) : 0);
  return `<div class="sl-qz">${bars(s, sum, { small: true, correct: s.correct })}<ol class="sl-lb">${top.map((a, i) => `<li><span class="sl-rk">${i + 1}</span><span>${esc(a.p.name || `Guest ${a.p.id.replace(/\D/g, '')}`)}</span><small>${(a.ms / 1000).toFixed(1)} s</small><b>${fmt(pts(a))}</b></li>`).join('') || '<li class="sl-wt">The top 10 shows when time is up.</li>'}</ol></div>`;
}

// ---------- the editor ----------
export function stripHtml(deck, sel, sums) {
  return `<ol class="sl-strip" aria-label="Slides">${deck.slides.map((s, i) => `<li><button type="button" class="sl-th${s.id === sel ? ' on' : ''}" data-slide="${esc(s.id)}" data-ctx="slide" aria-current="${s.id === sel}" draggable="true" aria-label="Slide ${i + 1}, ${esc(KINDS[s.type].name)}: ${esc(s.title)}"><span class="sl-num">${i + 1}</span><span class="sl-mini" data-theme="${esc(deck.theme)}">${stageHtml(s, sums(s), { mode: 'thumb' })}</span></button></li>`).join('')}<li><button type="button" class="sl-add" data-act="add" aria-haspopup="menu">${icon('plus')}<span>Add slide</span></button></li></ol>`;
}
const field = (id, label, value, key, { area = false, max = LIMITS.title } = {}) => (area
  ? `<label class="sl-lab" for="${id}">${esc(label)}</label><textarea id="${id}" class="sl-in" rows="2" maxlength="${max}" data-f="${esc(key)}">${esc(value)}</textarea>`
  : `<label class="sl-lab" for="${id}">${esc(label)}</label><input id="${id}" class="sl-in" maxlength="${max}" data-f="${esc(key)}" value="${esc(value)}" autocomplete="off">`);
const seg = (label, key, items, cur) => `<p class="sl-lab" id="seg-${esc(key)}">${esc(label)}</p><div class="sl-seg" role="radiogroup" aria-labelledby="seg-${esc(key)}">${items.map(([v, t]) => `<button type="button" role="radio" aria-checked="${String(v) === String(cur)}" data-seg="${esc(key)}" data-v="${esc(v)}">${esc(t)}</button>`).join('')}</div>`;

export function inspectorHtml(deck, s) {
  const k = KINDS[s.type];
  let more = '';
  if (HAS_OPTIONS.has(s.type)) {
    more += `<p class="sl-lab" id="opt-l">Options</p><ol class="sl-opts" aria-labelledby="opt-l">${s.options.map((o, i) => `<li data-opt="${i}" data-ctx="option">${s.type === 'quiz' ? `<button type="button" class="sl-right" role="radio" aria-checked="${i === s.correct}" data-seg="correct" data-v="${i}" aria-label="Right answer: option ${i + 1}"><i></i></button>` : `<span class="sl-on">${i + 1}</span>`}<input class="sl-in" maxlength="${LIMITS.option}" data-f="option:${i}" value="${esc(o)}" aria-label="Option ${i + 1}" autocomplete="off"></li>`).join('')}</ol>${s.options.length < LIMITS.options[1] ? `<button type="button" class="fx-btn is-plain sl-addopt" data-act="addOption">${icon('plus')}Add option</button>` : ''}`;
    if (s.type === 'quiz') more += `<p class="sl-lab" id="sl-secs-l">Time to answer</p>${stepperHtml({ id: 'sl-secs', labelledBy: 'sl-secs-l', min: LIMITS.secs[0], max: LIMITS.secs[1], step: 5, value: s.secs, unit: 'second', data: { f: 'secs' } })}`;
  }
  if (s.type === 'scale') more += field('sl-lo', 'Label at 1', s.lo, 'lo', { max: LIMITS.end }) + field('sl-hi', 'Label at 10', s.hi, 'hi', { max: LIMITS.end });
  if (s.type === 'spectrum' || s.type === 'shift') more += field('sl-left', 'Left end', s.left, 'left', { max: LIMITS.end }) + field('sl-right', 'Right end', s.right, 'right', { max: LIMITS.end });
  if (s.type === 'map') more += seg('Map', 'which', [['india', 'India'], ['world', 'World']], s.which);
  if (s.type === 'claims') more += `<p class="sl-note">People add a claim to one of ${CLAIM_GROUPS.map((g) => esc(g)).join(', ')}, then support or object to others.</p>`;
  if (s.type === 'quiet') more += '<p class="sl-note">Only you see these until you bring one up. No name is ever shown.</p>';
  return `<aside class="sl-insp" aria-label="Slide settings">
<p class="sl-ih">Slide</p>
<div class="sl-row"><span>Type</span>${pill(k.name, 'grey')}</div>
${field('sl-title', 'Question', s.title, 'title', { area: true })}
${more}
<p class="sl-lab" id="sl-theme-l">Theme for the deck</p><div class="sl-sws" role="radiogroup" aria-labelledby="sl-theme-l">${THEMES.map((t) => `<button type="button" class="sl-sw" role="radio" data-seg="theme" data-v="${esc(t.id)}" data-theme="${esc(t.id)}" aria-checked="${t.id === deck.theme}" aria-label="${esc(t.name)} theme" title="${esc(t.name)}"><i></i></button>`).join('')}</div>
<p class="sl-lab">Notes for you</p><div class="sl-notes-f" data-notes></div>
</aside>`;
}
export function editorHtml(deck, sel, sums) {
  const s = deck.slides.find((x) => x.id === sel) || deck.slides[0];
  return `<main class="sl-ed" data-editor>
${stripHtml(deck, s.id, sums)}
<section class="sl-canvas" aria-label="Slide ${deck.slides.indexOf(s) + 1}"><div class="sl-frame" data-theme="${esc(deck.theme)}">${stageHtml(s, sums(s), { mode: 'canvas' })}</div></section>
${inspectorHtml(deck, s)}
</main>`;
}
export const editTools = (deck, mock) => `<button type="button" class="fx-btn" data-act="golive">${svg('live')}Go live</button><button type="button" class="fx-btn is-main" data-act="present">${svg('play')}Present</button>`;

// ---------- go live ----------
export function goLiveHtml(deck, { askName = true, problems = [], joinAt: at = '' } = {}) {
  return `<h2 class="sl-dh" id="sl-live-h">Go live</h2><p class="sl-dsub">People join on their phones with the code. No account needed.</p>
<div class="sl-grp">
<div class="sl-gr"><span>Room code</span><b class="sl-code">${esc(codeWords(deck.code))}</b></div>
<div class="sl-gr"><span>Join at</span><span>${esc(at)}</span></div>
<div class="sl-gr"><span id="sl-when-l">When</span><span class="sl-when">${dateHtml({ id: 'sl-when', labelledBy: 'sl-when-l', describedBy: 'sl-when-n', optional: true, placeholder: 'Now', label: 'When' })}${timeHtml({ id: 'sl-when-t', label: 'Start time', placeholder: 'Time', step: 15 })}</span></div>
<p class="sl-gn" id="sl-when-n">Leave it empty to start now.</p>
${deck.klass ? `<div class="sl-gr"><span>Answers go to</span><span class="sl-klass">${esc(deck.klass)}</span></div>` : ''}
<div class="sl-gr"><span id="sl-ask-l">Ask for a first name</span><button type="button" class="sl-switch" role="switch" aria-checked="${askName}" aria-labelledby="sl-ask-l" data-act="askname"><i></i></button></div>
</div>
${problems.length ? `<ul class="sl-probs" role="alert">${problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
<div class="sl-dfoot"><button type="button" class="fx-btn" data-act="cancel">Cancel</button><button type="button" class="fx-btn is-main" data-act="start"${problems.length ? ' disabled' : ''}>Start now</button></div>`;
}

// ---------- the presenter ----------
const mmss = (t) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
export function presenterHtml(deck, i, sum, o) {
  const s = deck.slides[i];
  const n = deck.slides[i + 1];
  return `<main class="sl-pres" data-presenter>
<section class="sl-now" aria-label="Now"><p class="sl-cap">Now <span>${i + 1} of ${deck.slides.length}, what the room sees</span></p><div class="sl-frame stage" data-theme="${esc(deck.theme)}" data-stage>${stageHtml(s, sum, { ...o, mode: 'stage' })}</div>
<div class="sl-pstrip" role="tablist" aria-label="Slides">${deck.slides.map((x, k) => `<button type="button" role="tab" aria-selected="${k === i}" data-jump="${k}" data-ctx="slide" data-slide="${esc(x.id)}" aria-label="Slide ${k + 1}, ${esc(KINDS[x.type].name)}">${k + 1}</button>`).join('')}</div></section>
<aside class="sl-rail" aria-label="Presenter">
<div class="sl-timer" data-ctx="timer"><b data-clock>${mmss(o.timer || 0)}</b><button type="button" class="fx-btn" data-act="timer">${o.running ? 'Pause' : 'Start'}</button></div>
<div data-panel>${panelHtml(deck, s, sum, o)}</div>
<div class="sl-nextc"><p class="sl-cap">Next <span>${n ? `${i + 2}, ${esc(KINDS[n.type].name)}` : 'The end'}</span></p>${n ? `<div class="sl-frame small" data-theme="${esc(deck.theme)}">${stageHtml(n, o.sumOf(n), { mode: 'thumb' })}</div>` : '<p class="sl-wt">That was the last slide.</p>'}</div>
<div class="sl-pnotes"><p class="sl-cap">Notes</p>${toHtml(s.notes || '') || '<p class="sl-wt">No notes for this slide.</p>'}</div>
</aside></main>`;
}
// ---------- the presenter on a phone: the slides remote (mockups/m26-phone/screens-3.html, approved) ----------
// Under 760 px the presenter is a remote: the slide the room sees with "3 of 11", what is next, the room's answers as a
// ring and a count (with the top three choices for a poll or a quiz), your notes, then Back and one big Next low in
// thumb reach. Every number comes from the room's summary (sum: the aggregate the desktop presenter and the Slides
// list read, live.js followLive on the live path), never from single answers, so it holds for 500 people.
const RING_C = 2 * Math.PI * 52;
/** the live part of the remote, redrawn as answers arrive: ring, count, and the top three choices when there are any */
export function remoteLiveHtml(s, sum, here = 0) {
  const n = sum?.n || 0;
  const of = Math.max(Number(here) || 0, n);
  const arc = of ? (RING_C * Math.min(1, n / of)).toFixed(1) : '0';
  const votes = (s.type === 'poll' || s.type === 'quiz') && Array.isArray(sum?.votes) ? sum.votes : null;
  const t = votes ? total(votes) : 0;
  const top = votes ? votes.map((v, k) => [s.options[k], v]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 3) : [];
  const bars = top.length
    ? top.map(([l, v]) => `<div class="sl-rbr"><span>${esc(l)}</span><b>${pct(v, t)}%</b><i><em data-p="${pct(v, t)}"></em></i></div>`).join('')
    : `<p class="sl-rnone">${n ? 'The answers are on the big screen' : 'No answers yet'}</p>`;
  return `<div class="sl-ring" role="img" aria-label="${esc(of ? `${fmt(n)} of ${fmt(of)} answered` : `${fmt(n)} answered`)}"><svg viewBox="0 0 120 120" aria-hidden="true" focusable="false"><circle cx="60" cy="60" r="52" class="sl-ring-t"/><circle cx="60" cy="60" r="52" class="sl-ring-a${n ? '' : ' sl-ring-0'}" stroke-dasharray="${arc} ${RING_C.toFixed(1)}" transform="rotate(-90 60 60)"/></svg><div><b data-n>${fmt(n)}</b><span>${of ? `of ${fmt(of)}` : 'answered'}</span></div></div>
<div class="sl-rbars">${top.length ? '<p class="sl-rof">Top answers</p>' : ''}${bars}${sum?.closed ? '<p class="sl-rof">Voting closed</p>' : ''}</div>`;
}
export function remoteHtml(deck, i, sum, o = {}) {
  const s = deck.slides[i];
  const nx = deck.slides[i + 1];
  const last = !nx;
  const notes = toHtml(s.notes || '');
  return `<main class="sl-remote" data-presenter data-remote>
<section class="sl-rstage" aria-label="The slide the room sees"><span class="sl-rlv"><i aria-hidden="true"></i>Live</span><p class="sl-rq">${esc(s.title || KINDS[s.type]?.name || '')}</p><span class="sl-rsn">${i + 1} of ${deck.slides.length}</span></section>
<p class="sl-rnx">${nx ? `Next: ${esc(nx.title || KINDS[nx.type]?.name || '')}` : 'This is the last slide'}</p>
<section class="sl-rlive" aria-label="The room's answers"><div class="sl-rlivein" data-rlive>${remoteLiveHtml(s, sum, o.here)}</div></section>
<section class="sl-rnotes"><h2>Your notes</h2>${notes || '<p class="sl-wt">No notes on this slide.</p>'}</section>
<div class="sl-rdock"><button type="button" class="sl-rprev" data-act="prev" aria-label="Previous slide"${i === 0 ? ' disabled' : ''}>${svg('prev', 'sl-ric')}</button><button type="button" class="sl-rnext" data-act="next"${last ? ' disabled' : ''}>${last ? 'Last slide' : 'Next slide'}</button></div>
</main>`;
}
/** the phone's bar tools on the remote: the time presenting and one More (results, voting, projector, clear); Back in the
 * frame names Slides and ends presenting (UI issue U97) */
export const remoteTools = (o) => `<span class="sl-rtmr" data-clock aria-label="Time presenting">${mmss(o.timer || 0)}</span><button type="button" class="sl-rmore" data-act="rmore" aria-label="More: results, voting, projector" aria-haspopup="menu">${icon('more')}</button>`;
export const presentTools = (o) =>`<button type="button" class="fx-btn" data-act="screen">${svg('screen')}Open projector</button><button type="button" class="fx-btn" data-act="edit">Done</button>`;

/** the facilitator panel: the count, the controls, then moderation for the slide's type; refreshed often, so small */
export function panelHtml(deck, s, sum, o) {
  const here = o.here || 0;
  const run = !!o.sim;
  let mod = '';
  if (s.type === 'qa') {
    const all = visibleQs(sum);
    mod = `<p class="sl-pnh">Moderation<span>${fmt(all.length)} questions after joining ${fmt(all.reduce((a, q) => a + q.merged.length, 0))} repeats</span></p><label class="sl-check"><input type="checkbox" data-act="named"${o.named ? ' checked' : ''}> Show first names and hub</label><ol class="sl-ql">${all.slice(0, 40).map((q) => `<li data-q="${esc(q.id)}" data-ctx="question"${q.done ? ' data-done="1"' : ''}${q.pin ? ' data-pin="1"' : ''}><b>${fmt(q.votes)}</b><span>${esc(q.text)}${q.merged.length ? `<small>Joined: ${esc(q.merged.slice(0, 2).join('; '))}${q.merged.length > 2 ? `; and ${fmt(q.merged.length - 2)} more ways of asking` : ''}</small>` : ''}</span><button type="button" class="fx-btn is-plain sl-sm" data-qdone="${esc(q.id)}">${q.done ? 'Undo' : 'Answered'}</button></li>`).join('') || '<li class="sl-wt">No questions yet.</li>'}</ol>`;
  } else if (s.type === 'cloud') {
    const words = [...sum.words.entries()].sort((a, b) => b[1] - a[1]).slice(0, 24);
    mod = `<p class="sl-pnh">Held back<span>${fmt(sum.filtered)} by the filter</span></p><ul class="sl-mod">${sum.mod.slice(0, 12).map((m) => `<li><span class="sl-blur">${esc(m.raw)}</span><small>${m.why === 'link' ? 'A link' : 'Rude word'}</small></li>`).join('') || '<li class="sl-wt">Nothing held back.</li>'}</ul><p class="sl-pnh">Words on screen<span>Click a word to hide it</span></p><p class="sl-ws">${words.map(([w, c]) => `<button type="button" class="sl-wtag" data-hide="w:${esc(w)}" data-word="${esc(w)}" data-ctx="word" aria-pressed="${sum.hidden.has(`w:${w}`)}">${esc(w)} <b>${fmt(c)}</b></button>`).join('') || '<span class="sl-wt">No words yet.</span>'}</p>`;
  } else if (s.type === 'quiet') {
    const wait = sum.thoughts.filter((t) => !t.up && !sum.hidden.has(`t:${t.id}`));
    mod = `<p class="sl-pnh">Quiet hand<span>${fmt(wait.length)} waiting</span></p><ul class="sl-mod">${wait.slice(0, 10).map((t) => `<li data-thought="${esc(t.id)}" data-ctx="thought"><span>${esc(t.text)}</span><button type="button" class="fx-btn is-plain sl-sm" data-up="${esc(t.id)}">Bring up</button></li>`).join('') || '<li class="sl-wt">Nothing waiting.</li>'}</ul>`;
  } else if (s.type === 'quiz') {
    mod = `<label class="sl-check"><input type="checkbox" data-act="team"${o.team ? ' checked' : ''}> Team mode, by hub</label><p class="sl-note">Each phone shows its own place, for example 37th of ${fmt(here || 500)}, so nobody waits for the top 10 to know how they did.</p>`;
  } else if (s.type === 'shift') {
    mod = `<button type="button" class="fx-btn sl-wide" data-act="phase">${sum.phase === 'before' ? 'Ask again now, end of class' : 'Back to the start answers'}</button>`;
  } else if (s.type === 'takeaway') {
    mod = `<button type="button" class="fx-btn sl-wide" data-act="savewall"${sum.lines.length ? '' : ' disabled'}>Save all ${fmt(sum.lines.length)} lines into the class doc</button>`;
  } else if (s.type === 'poll' && o.hubs?.length && sum.n) {
    mod = `<p class="sl-pnh">By hub<span>Several rooms, one deck</span></p><div class="sl-hubs">${o.hubs.map((h) => { const v = sum.byHub[h] || []; const t = total(v); const best = v.indexOf(Math.max(...v)); return `<div><span>${esc(h)}</span><small>${t ? `${esc(s.options[best])}, ${pct(v[best], t)}%` : 'waiting'}</small></div>`; }).join('')}</div>`;
  }
  // two actions in sight; Clear answers, Export CSV and (sample only) the 500 phone simulation sit in the More menu
  return `<div class="sl-big"><p><b data-n>${fmt(sum.n)}</b>${here ? ` of ${fmt(here)}` : ''} answered</p><span class="sl-prog"><i data-p="${pct(sum.n, here || 1)}"></i></span></div>
<div class="sl-ctl"><button type="button" class="fx-btn" data-act="show">${sum.show ? 'Hide results' : 'Show results'}</button><button type="button" class="fx-btn" data-act="close">${sum.closed ? 'Open voting' : 'Close voting'}</button><button type="button" class="fx-btn is-plain sl-pmore" data-act="pmore" aria-label="More for this question" aria-haspopup="menu" data-run="${run ? '1' : ''}">${icon('more')}</button></div>
${mod}${o.meter ? `<dl class="sl-meter">${o.meter.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : ''}`;
}

// ---------- the phone ----------
/** st: { step: 'code' | 'name' | 'answer' | 'wait' | 'off', title, code, err, name, slide, mine, sent, sending, sum, place, here } */
export function phoneHtml(st) {
  if (st.step === 'off') return `<div class="sl-ph"><h1 tabindex="-1" data-focus>Join a room</h1><p class="sl-phq">${esc(st.text)}</p></div>`;
  if (st.step === 'code') {
    return `<form class="sl-ph" data-form="code" novalidate><div class="sl-grow"></div><h1 tabindex="-1">Join a room</h1><p class="sl-phq">Type the code on the big screen.</p>
<label class="sl-phl" for="sl-code">Code</label><input id="sl-code" class="sl-phin sl-phcode" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="000 000" value="${esc(st.code || '')}" aria-describedby="sl-code-e" data-focus><p class="sl-pherr" id="sl-code-e" role="alert">${esc(st.err || '')}</p>
<button type="submit" class="fx-btn is-main sl-phmain">Join</button><div class="sl-grow"></div></form>`;
  }
  const top = `<header class="sl-phtop"><span class="sl-phapp">${svg('live')}</span><span><b>${esc(st.title || '')}</b><small>${st.name ? `Hello ${esc(st.name)}` : 'Joined as a guest'}</small></span></header>`;
  if (st.step === 'name') {
    return `<form class="sl-ph" data-form="name" novalidate>${top}<h1 tabindex="-1">What should we call you?</h1><p class="sl-phq">Only your first name, if you like. It shows beside your questions.</p>
<label class="sl-phl" for="sl-name">First name <small>(optional)</small></label><input id="sl-name" class="sl-phin" maxlength="30" autocomplete="given-name" value="${esc(st.name || '')}" data-focus>
<div class="sl-grow"></div><button type="submit" class="fx-btn is-main sl-phmain">Continue</button><button type="button" class="fx-btn is-plain sl-phmain" data-act="anon">Stay anonymous</button></form>`;
  }
  if (st.step === 'wait' || !st.slide) return `<div class="sl-ph">${top}<h1 tabindex="-1" data-focus>You are in</h1><p class="sl-phq">The first question appears here by itself.</p></div>`;
  const s = st.slide;
  const sent = st.sent ? `<p class="sl-sent" role="status"><i aria-hidden="true"></i>${st.sending ? 'Sending' : st.retry ? 'Sent, after one quiet retry' : 'Sent'}</p>` : '';
  let body = '';
  if (st.closed) body = '<p class="sl-phq">Voting is closed for this question. Look at the big screen.</p>';
  else if (s.type === 'poll' || s.type === 'quiz') {
    body = `<div class="sl-phopts" role="radiogroup" aria-label="${esc(s.title)}">${s.options.map((o, i) => `<button type="button" role="radio" aria-checked="${st.mine?.i === i}" data-pick="${i}"${st.sent ? ' disabled' : ''}><i></i>${esc(o)}</button>`).join('')}</div>${sent}`;
    if (s.type === 'poll' && st.sent && st.sum && st.reveal) body += bars(s, st.sum, { small: true, mine: st.mine?.i });
    if (s.type === 'quiz' && st.place) body += `<p class="sl-place">You are <b>${fmt(st.place.place)}${ord(st.place.place)}</b> of ${fmt(st.place.of)}</p>`;
  } else if (s.type === 'scale') {
    body = `<div class="sl-nums" role="radiogroup" aria-label="${esc(s.title)}">${Array.from({ length: 10 }, (_, i) => `<button type="button" role="radio" aria-checked="${st.mine === i + 1}" data-pick="${i + 1}"${st.sent ? ' disabled' : ''}>${i + 1}</button>`).join('')}</div><div class="sl-pe"><span>${esc(s.lo)}</span><span>${esc(s.hi)}</span></div>${sent}`;
  } else if (s.type === 'spectrum' || s.type === 'shift') {
    body = `<input type="range" min="0" max="99" value="${esc(st.mine ?? 50)}" id="sl-range" class="sl-range" aria-label="Where you stand, from ${esc(s.left)} to ${esc(s.right)}"${st.sent ? ' disabled' : ''}><div class="sl-pe"><span>${esc(s.left)}</span><span>${esc(s.right)}</span></div>${st.sent ? '' : '<button type="button" class="fx-btn is-main sl-phmain" data-act="range">Place my dot</button>'}${sent}`;
  } else if (s.type === 'map') {
    body = `<div class="sl-pmap" data-act="map" role="button" tabindex="0" aria-label="Tap where you are"><span>${esc(MAP_LABEL[s.which] || MAP_LABEL.india)}</span>${st.pin ? `<i class="sl-pin" data-x="${(st.pin[0] * 100).toFixed(1)}" data-y="${(st.pin[1] * 100).toFixed(1)}"></i>` : ''}</div>${st.sent ? '' : `<button type="button" class="fx-btn is-main sl-phmain" data-act="pin"${st.pin ? '' : ' disabled'}>Drop my pin</button>`}${sent}`;
  } else if (s.type === 'qa') {
    const qs = st.sum ? visibleQs(st.sum).filter((q) => !q.done).slice(0, 4) : [];
    body = `<label class="sl-phl" for="sl-text">Your question</label><textarea id="sl-text" class="sl-phin" rows="3" maxlength="200" placeholder="Ask anything"></textarea><button type="button" class="fx-btn is-main sl-phmain" data-act="text">Send question</button>${sent}${qs.length ? `<p class="sl-phl">Or lift one up</p><ul class="sl-pup">${qs.map((q) => `<li><span>${esc(q.text)}</span><button type="button" class="sl-upb" data-lift="${esc(q.id)}" aria-pressed="${!!st.lifted?.includes(q.id)}" aria-label="Lift this question, ${fmt(q.votes)} votes">${fmt(q.votes)}</button></li>`).join('')}</ul>` : ''}`;
  } else if (s.type === 'claims') {
    body = `<label class="sl-phl" for="sl-text">Your claim</label><textarea id="sl-text" class="sl-phin" rows="3" maxlength="140" placeholder="One line"></textarea><div class="sl-seg" role="radiogroup" aria-label="Group">${CLAIM_GROUPS.map((g) => `<button type="button" role="radio" aria-checked="${(st.group || 'Open') === g}" data-group="${esc(g)}">${esc(g)}</button>`).join('')}</div><button type="button" class="fx-btn is-main sl-phmain" data-act="text"${st.sent ? ' disabled' : ''}>Add claim</button>${sent}`;
  } else {
    const label = s.type === 'cloud' ? 'One word' : s.type === 'quiet' ? 'Only the facilitator sees this. Your name is never shown.' : 'One line to take home';
    body = `<label class="sl-phl" for="sl-text">${esc(label)}</label><input id="sl-text" class="sl-phin" maxlength="${s.type === 'cloud' ? 25 : 140}" autocomplete="off"${st.sent ? ' disabled' : ''}><button type="button" class="fx-btn is-main sl-phmain" data-act="text"${st.sent ? ' disabled' : ''}>Send</button>${sent}`;
  }
  return `<div class="sl-ph">${top}<p class="sl-eb">${esc(KINDS[s.type].name)}</p><h1 tabindex="-1" data-focus>${esc(s.title)}</h1>${body}${st.err ? `<p class="sl-pherr" role="alert">${esc(st.err)}</p>` : ''}
<div class="sl-grow"></div><div class="sl-preact" role="group" aria-label="Reactions">${REACTIONS.map(([k, l]) => `<button type="button" data-react="${k}" aria-label="${l}">${svg(k)}</button>`).join('')}</div><p class="sl-phf">AI Safety India, live. No account.</p></div>`;
}
const ord = (n) => { const t = n % 100; if (t >= 11 && t <= 13) return 'th'; return ['th', 'st', 'nd', 'rd'][n % 10] || 'th'; };
export { GRID, placeOf };
