// The new Admin (v3), Settings: "What changed" (owner approved 25 Nov 2026, variation 3's history in
// mockups/m24-settings/v3.html): who changed which setting, what it was and what it is now, when, and Undo. Pure.
//
// An entry: { id, at (ms), who: { uid, name }, tile, key, label, was, now, undone?, undo? }
//   was and now are words, or { text, tone: '#RRGGBB' } for a colour (drawn as the Tonal pill it became)
//   undo is true when this page can put the old value back (a setting it saves itself, or one of admin v2's switches)
//
// Where the entries come from: ?mock=1 shows the sample (settings.tiles.mock.js) plus the changes made on the page.
// The live site shows the changes made in this visit until the server change log exists (settingsLog, written by the
// functions that save settings; docs/build/ADMIN-V3-BACKEND-PLAN.md, "Settings change log"). Nothing here writes it.
import { esc } from '../../static/esc.js';
import { faceHtml } from '../ui/face.js';
import { trackPill } from './settings.stage.js';

export const HISTORY_MAX = 200;
// two changes to the same setting by the same person this close together are one change (typing, dragging a colour)
export const MERGE_MS = 4000;

const clean = (v) => {
  if (v && typeof v === 'object' && /^#[0-9A-F]{6}$/i.test(String(v.tone || ''))) return { text: String(v.text ?? '').slice(0, 120), tone: v.tone };
  const s = String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim();
  return s.length > 120 ? `${s.slice(0, 117)}...` : s;
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Adds one change to the list (newest first). The same person changing the same setting again within MERGE_MS
 * updates that entry (its was stays the first value), and a change back to the first value removes it.
 */
export function addChange(list, e, now = Date.now()) {
  const was = clean(e.was);
  const nowV = clean(e.now);
  const head = list[0];
  if (head && !head.undone && head.key === e.key && head.who?.uid === e.who?.uid && now - head.at <= MERGE_MS) {
    if (same(head.was, nowV)) return list.slice(1);
    return [{ ...head, now: nowV, at: now }, ...list.slice(1)];
  }
  if (same(was, nowV)) return list;
  const entry = { id: e.id || `c${now.toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`, at: now, who: { uid: String(e.who?.uid || ''), name: String(e.who?.name || '') }, tile: String(e.tile || ''), key: String(e.key || ''), label: String(e.label || '').slice(0, 80), was, now: nowV, undo: e.undo !== false };
  return [entry, ...list].slice(0, HISTORY_MAX);
}

/** Marks an entry undone. */
export const markUndone = (list, id) => list.map((x) => (x.id === id ? { ...x, undone: true } : x));

/** "Today, 10:42 am", "Yesterday, 6:15 pm", "Mon 23 Nov" (in the home zone). */
export function whenText(at, now, zone = 'UTC') {
  let z = zone || 'UTC';
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: z });
  } catch {
    z = 'UTC';
  }
  const day = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: z, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: z, hour: 'numeric', minute: '2-digit', hour12: true }).format(at).replace(/\s?([ap])\.?m\.?/i, (_, x) => ` ${x.toLowerCase()}m`);
  if (day(at) === day(now)) return `Today, ${time}`;
  if (day(at) === day(now - 864e5)) return `Yesterday, ${time}`;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: z, weekday: 'short', day: 'numeric', month: 'short' }).formatToParts(at).map((x) => [x.type, x.value]));
  return `${p.weekday} ${p.day} ${p.month}`;
}

const value = (v) => (v && typeof v === 'object' ? trackPill(v.text, v.tone) : `<span>${esc(v || 'Empty')}</span>`);

/**
 * The panel's inside. o: { list, now, zone, me (uid), tile (only this tile's changes), live (true on the real site),
 * labels (tile id -> label) }.
 */
export function historyHtml({ list = [], now = Date.now(), zone = 'UTC', me = '', tile = '', live = false, labels = {} } = {}) {
  const shown = tile ? list.filter((x) => x.tile === tile) : list;
  const items = shown
    .map((x) => {
      const you = x.who.uid && x.who.uid === me;
      const name = you ? 'You' : x.who.name || 'Someone';
      const act = x.undone ? '<span class="st-h-done">Undone</span>' : x.undo ? `<button type="button" class="st-h-undo" data-undo-change="${esc(x.id)}" aria-label="${esc(`Undo ${x.label}`)}">Undo</button>` : '';
      return `<li class="st-h-it${x.undone ? ' st-h-off' : ''}" data-ctx="change" data-change="${esc(x.id)}" tabindex="-1">${faceHtml({ uid: x.who.uid || 'someone', name: x.who.name }, { size: 28 })}<div class="st-h-b"><p><b>${esc(name)}</b> changed <a class="st-h-what" href="#s-${esc(x.tile)}" data-st-go="${esc(x.tile)}">${esc(x.label)}</a></p>
<p class="st-h-wn">${value(x.was)}<span class="st-q" aria-label="changed to">to</span>${value(x.now)}</p>
<p class="st-h-ft"><time>${esc(whenText(x.at, now, zone))}</time>${act}</p></div></li>`;
    })
    .join('');
  const count = shown.length === 1 ? '1 change' : `${shown.length} changes`;
  const filter = tile ? `<p class="st-h-only"><span>Only ${esc(labels[tile] || tile)}</span><button type="button" class="st-link" data-st-hist-all>Show every change</button></p>` : '';
  const empty = `<p class="st-h-empty">${esc(tile ? 'Nothing changed here yet.' : 'Nothing changed yet.')}</p>`;
  return `<div class="st-hist"><div class="st-h-hd"><h2 id="st-h-t" tabindex="-1">What changed</h2><span class="st-q">${esc(count)}</span></div>${filter}
${items ? `<ol class="st-h-list" aria-labelledby="st-h-t">${items}</ol>` : empty}
${live ? '<p class="st-h-note">Changes made in this visit. The whole team\'s history shows here once the server keeps the change log.</p>' : ''}</div>`;
}
