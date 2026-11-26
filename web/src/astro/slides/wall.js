// AISIN Slides, the home as a deck wall (S1, approved 25 Nov 2026, mockups/m25-declutter/s1.html). A facilitator finds
// a deck by how it looks, and the live one first. Pure strings: every piece of text people typed goes through esc, and
// numbers that place things are data-* (paint() sets them through the CSSOM).
//
//   wallHtml(decks, o)          the page: the live hero (only when a deck is live), then every other deck as a card
//   heroHtml(deck, st)          the live deck: its current slide, "Live now", who presents, one big number, the code
//   heroParts(deck, st)         the parts of the hero that change as answers arrive (redrawn in place)
//   cardHtml(d)                 one deck: its own first question drawn small, the title, "course, date"
//   peekHtml(d, full)           the opened deck in the side peek: every slide, Course, Made by, Last used, Edit, Present
//   matches(d, q)               Find a deck: title, course and class

import { esc } from '../../static/esc.js';
import { faceHtml } from '../ui/face.js';
import { canEdit, isOwner } from './decks.data.js';
import { KINDS, TRACKS, codeWords } from './model.js';
import { blank } from './tally.js';
import { stageHtml, svg } from './view.js';

const fmt = (n) => Number(n || 0).toLocaleString('en-IN');
const pct = (a, b) => (b > 0 ? Math.max(0, Math.min(100, Math.round((a / b) * 100))) : 0);

/** the course a deck belongs to, in one word: its track, else the first part of its class */
export const courseOf = (d) => TRACKS[d?.track]?.short || String(d?.klass || '').split(',')[0].trim();
/** the one quiet line under a card: "Technical, Tue 17 Nov" */
export function quietOf(d) {
  if (d.live) return 'Live now';
  const c = courseOf(d);
  const when = String(d.used || '');
  return c ? `${c}${when ? `, ${when === 'Not used yet' ? 'not used yet' : when}` : ''}` : when;
}
/**
 * The right-click menu for a deck (R4-5). Rename and Duplicate only for the owner or an editor, Delete only for the
 * owner, and never on a live deck: the room of up to 500 is answering, so the menu says to end the room first.
 */
export function deckMenu(d, uid) {
  const items = [{ key: 'open', label: 'Open' }, { key: 'present', label: 'Present' }, { key: 'copy', label: 'Copy join link' }];
  if (!canEdit(d, uid)) return items;
  items.push('-', { key: 'rename', label: 'Rename' }, { key: 'dup', label: 'Duplicate' });
  // a live deck has no Delete in its menu (U92: a dead grey item); it comes back once the room has ended
  if (isOwner(d, uid) && !d.live) items.push('-', { key: 'rm', label: 'Delete', danger: true });
  return items;
}
export function matches(d, q) {
  const s = String(q || '').trim().toLowerCase();
  if (!s) return true;
  return `${d.title} ${courseOf(d)} ${d.klass || ''}`.toLowerCase().includes(s);
}
const href = (d, v = '') => `deck?d=${encodeURIComponent(d.id)}${v ? `&v=${v}` : ''}`;
// a slide drawn small in the deck's own theme; an empty summary, so the card shows the question, never made up answers
const pic = (d, slide, sum, cls) => (slide && KINDS[slide.type]
  ? `<span class="sl-mini ${cls}" data-theme="${esc(d.theme)}">${stageHtml(slide, sum || blank(slide), { mode: 'thumb' })}</span>`
  : `<span class="sl-mini ${cls}" data-theme="${esc(d.theme)}"></span>`);

export function cardHtml(d) {
  const q = quietOf(d);
  return `<li data-cell="${esc(d.id)}"><a class="sl-card" href="${href(d)}" data-row="${esc(d.id)}" data-ctx="deck" aria-label="${esc(d.title)}, ${esc(q)}">${pic(d, d.first, null, 'sl-cpic')}<span class="sl-ct"><b title="${esc(d.title)}">${esc(d.title)}</b><small title="${esc(q)}">${esc(q)}</small></span></a></li>`;
}

/**
 * st: { i, slide, sum, here } from the room's aggregate (live.js followLive, or the sample), or null before it arrives.
 * here is how many people are in the room when it is known; without it the number says "n answered".
 */
export function heroParts(deck, st) {
  const i = st && Number.isInteger(st.i) && st.i >= 0 ? st.i : 0;
  const slide = st?.slide || deck.first;
  const n = st?.sum?.n || 0;
  const here = Number(st?.here) > 0 ? Math.max(Number(st.here), n) : 0;
  return {
    pic: pic(deck, slide, st?.sum, 'sl-hpic'),
    where: `Live now, slide ${i + 1} of ${fmt(deck.count || 1)}`,
    num: here ? `${fmt(n)} of ${fmt(here)}` : fmt(n),
    bar: here ? pct(n, here) : null,
  };
}
export function heroHtml(deck, st) {
  const p = heroParts(deck, st);
  return `<section class="sl-hero" data-hero data-row="${esc(deck.id)}" data-ctx="deck" aria-label="Live now: ${esc(deck.title)}">
<div class="sl-hpicw" data-live-pic>${p.pic}</div>
<div class="sl-hside"><p class="sl-hlive"><i class="sl-dot" aria-hidden="true"></i><span data-live-where>${esc(p.where)}</span></p>
<div class="sl-hname"><h2 class="sl-h2">${esc(deck.title)}</h2>${deck.by ? `<p class="sl-hby">${faceHtml({ uid: deck.by.uid, name: deck.by.name }, { size: 20 })}<span>${esc(deck.by.name)} is presenting</span></p>` : ''}</div>
<div class="sl-hrow"><div class="sl-hnum"><span class="sl-hbig" data-live-n>${esc(p.num)}</span><span class="sl-qt">answered this slide</span><span class="sl-hbar"${p.bar == null ? ' hidden' : ''}><i data-p="${p.bar || 0}" data-live-bar></i></span></div>
<div class="sl-hcode"><span class="sl-hcd">${esc(codeWords(deck.code))}</span><span class="sl-qt">join code</span></div></div>
<div><a class="fx-btn sl-hgo" href="${href(deck, 'present')}" data-act="present">${svg('play')}Open presenter</a></div></div>
</section>`;
}

/** o: { live: the state of the live deck's room (or null), canCreate } */
export function wallHtml(decks, { live = null, canCreate = true } = {}) {
  if (!decks.length) {
    return `<main class="fx-main"><div class="fx-empty sl-empty"><h1 tabindex="-1" data-focus>No decks yet</h1><p>A deck is a few questions for a room: a poll, a word cloud, questions for the speakers. People answer on their phones with a code, no account needed.</p>${canCreate ? '<button type="button" class="fx-btn is-main" data-act="new">New deck</button>' : ''}</div></main>`;
  }
  const hero = decks.find((d) => d.live) || null;
  const rest = decks.filter((d) => d !== hero);
  return `<main class="fx-main"><div class="fx-col sl-col"><h1 class="sl-h1 fx-listh" tabindex="-1" data-focus>Slides</h1>
${hero ? heroHtml(hero, live) : ''}
${rest.length ? `<h2 class="sl-sec${hero ? '' : ' is-top'}">All decks</h2><ul class="sl-wallg" aria-label="All decks">${rest.map(cardHtml).join('')}</ul><p class="sl-none" data-none hidden>No deck matches.</p>` : ''}
</div></main>`;
}

/** the opened deck. full is the whole deck once it has loaded (null shows the list's facts first). */
export function peekHtml(d, full = null) {
  const course = courseOf(d);
  const strip = full
    ? full.slides.map((s, i) => `<figure>${pic(full, s, null, 'sl-ppic')}<figcaption>${i + 1}. ${esc(KINDS[s.type]?.name || s.type)}</figcaption></figure>`).join('')
    : '';
  return `<p class="sl-qt">${d.live ? 'Live now' : 'Deck'}</p><h2 class="sl-pk-h">${esc(d.title)}</h2>
<div class="sl-pstripw" data-strip aria-busy="${full ? 'false' : 'true'}">${strip}</div>
<dl class="sl-pdl">${course ? `<div><dt>Course</dt><dd>${esc(course)}</dd></div>` : ''}${d.by ? `<div><dt>Made by</dt><dd><span class="sl-by">${faceHtml({ uid: d.by.uid, name: d.by.name }, { size: 22 })}<span>${esc(d.by.name)}</span></span></dd></div>` : ''}<div><dt>Last used</dt><dd>${esc(d.live ? 'Live now' : d.used || 'Not used yet')}</dd></div></dl>
<div class="sl-pacts"><a class="fx-btn" href="${href(d)}">Edit</a><a class="fx-btn is-dark" href="${href(d, 'present')}">${svg('play')}Present</a></div>`;
}
