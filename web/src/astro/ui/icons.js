// Shared part: the modern line icons of the Admin (owner, 24 Nov 2026, sidebar 6c: "focus on modern icons instead of
// these old icons"). Drawn here, in the manner of SF Symbols: a 24 grid shown at 20 px, a 1.7 stroke, round caps and
// joins. A space's icon is filled only while it is the space the person is in. No imports, no outside fonts, so any page
// (the Admin, Docs, Forms, guest pages) can load it; published at /ui/icons.js.
//
//   iconSvg('cohort')                       -> line drawing
//   iconSvg('cohort', { filled: true })     -> the filled form, for the active space
//   iconSvg('find', { size: 16, cls: 'x' })

/** Line drawings. Each value is the inside of a 24 by 24 svg. */
export const LINE = Object.freeze({
  home: '<path d="M4 10.5 12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5H15v-5.5a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v5.5H5.5A1.5 1.5 0 0 1 4 19z"/>',
  cohort: '<circle cx="9" cy="8.5" r="3.25"/><path d="M3.5 19.5c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"/><path d="M15.5 5.6a3.1 3.1 0 0 1 0 5.8M17 14.7c2 .6 3.3 2.3 3.6 4.8"/>',
  hackathons: '<path d="M13.2 3.5 5.5 13.2h5.8l-1 7.3 7.7-9.7h-5.8z"/>',
  projects: '<path d="M3.5 7.5a2 2 0 0 1 2-2h3.8l1.9 2.2h7.3a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2H5.5a2 2 0 0 1-2-2z"/>',
  advising: '<path d="M12 3v18M9 21h6"/><path d="M6 5.5h10.5L19 8l-2.5 2.5H6z"/><path d="M18 13.5H7.5L5 16l2.5 2.5"/>',
  suite: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8"/>',
  find: '<circle cx="11" cy="11" r="6.25"/><path d="m20 20-4.4-4.4"/>',
  sidebar: '<rect x="3.5" y="5" width="17" height="14" rx="3"/><path d="M9.5 5v14"/>',
  settings: '<path d="M12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8z"/><path d="M19.4 13.4a7.6 7.6 0 0 0 0-2.8l1.8-1.4-1.8-3.1-2.2.8a7.5 7.5 0 0 0-2.4-1.4L14.4 3h-3.6l-.4 2.5a7.5 7.5 0 0 0-2.4 1.4l-2.2-.8L4 9.2l1.8 1.4a7.6 7.6 0 0 0 0 2.8L4 14.8l1.8 3.1 2.2-.8a7.5 7.5 0 0 0 2.4 1.4l.4 2.5h3.6l.4-2.5a7.5 7.5 0 0 0 2.4-1.4l2.2.8 1.8-3.1z"/>',
  account: '<circle cx="12" cy="8.5" r="3.75"/><path d="M5 20c.8-3.7 3.6-5.8 7-5.8s6.2 2.1 7 5.8"/>',
  signout: '<path d="M14 4.5H6.5a1.5 1.5 0 0 0-1.5 1.5v12a1.5 1.5 0 0 0 1.5 1.5H14"/><path d="M11 12h9M17 8.5l3.5 3.5-3.5 3.5"/>',
  down: '<path d="m7 10 5 5 5-5"/>',
  up: '<path d="m7 14 5-5 5 5"/>',
  updown: '<path d="m8 10 4-4 4 4M8 14l4 4 4-4"/>',
});

/** The filled forms, only for the spaces (Apple fills a symbol to show where you are). */
export const FILLED = Object.freeze({
  home: '<path d="M11.1 3.3a1.4 1.4 0 0 1 1.8 0l7.6 6.2c.3.3.5.7.5 1.1V19a2 2 0 0 1-2 2H15a.5.5 0 0 1-.5-.5v-5a1 1 0 0 0-1-1h-3a1 1 0 0 0-1 1v5a.5.5 0 0 1-.5.5H5a2 2 0 0 1-2-2v-8.4c0-.4.2-.8.5-1.1z"/>',
  cohort: '<circle cx="9" cy="8.5" r="3.6"/><path d="M2.9 19.4c.6-3.6 3.1-5.6 6.1-5.6s5.5 2 6.1 5.6a.9.9 0 0 1-.9 1.1H3.8a.9.9 0 0 1-.9-1.1z"/><path d="M15.4 4.9a3.6 3.6 0 0 1 0 7.2 6 6 0 0 0 0-7.2zM16.8 14.1c2.3.6 3.9 2.6 4.3 5.3a.9.9 0 0 1-.9 1.1h-3.2c.2-2.6-.1-4.6-1.6-6.4z"/>',
  hackathons: '<path d="M13.6 2.9a.7.7 0 0 1 1.2.6l-1.4 6.5h5.3a.7.7 0 0 1 .5 1.2l-8.5 10.1a.7.7 0 0 1-1.2-.6l1.4-6.5H5.6a.7.7 0 0 1-.5-1.2z"/>',
  projects: '<path d="M5.5 4.8h3.9c.4 0 .8.2 1.1.5l1.6 1.9h6.4a2.5 2.5 0 0 1 2.5 2.5v8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.7V7.3a2.5 2.5 0 0 1 2.5-2.5z"/>',
  advising: '<path d="M11.2 3a.8.8 0 0 1 1.6 0v1.7h3.9c.3 0 .5.1.7.3l2.4 2.4c.3.3.3.9 0 1.2l-2.4 2.4a1 1 0 0 1-.7.3h-3.9v1.9h-1.6v-1.9H6a.8.8 0 0 1-.8-.8V5.5c0-.4.4-.8.8-.8h5.2zM12.8 14.5v5.7H15a.8.8 0 0 1 0 1.6H9a.8.8 0 0 1 0-1.6h2.2v-5.7z"/>',
  suite: '<rect x="3.5" y="3.5" width="7.5" height="7.5" rx="2"/><rect x="13" y="3.5" width="7.5" height="7.5" rx="2"/><rect x="3.5" y="13" width="7.5" height="7.5" rx="2"/><rect x="13" y="13" width="7.5" height="7.5" rx="2"/>',
});

const NAME = /^[a-z]+$/;

/**
 * An icon as an svg string. Unknown names give an empty svg (never an error, never user text in the markup).
 * filled: the filled form when one exists. size: the shown size in px (default 20). cls: extra class words.
 */
export function iconSvg(name, { filled = false, size = 20, cls = '' } = {}) {
  const k = NAME.test(String(name)) ? String(name) : '';
  const fill = filled && FILLED[k];
  const inner = fill || LINE[k] || '';
  const s = Number(size) > 0 ? Math.round(Number(size)) : 20;
  const c = ['ax-ic', fill ? 'ax-ic-fill' : '', String(cls).replace(/[^\w -]/g, '')].filter(Boolean).join(' ');
  // paint lives in CSS (.ax-ic and .ax-ic-fill), so a menu kept and cleaned between pages keeps its look
  return `<svg class="${c}" viewBox="0 0 24 24" width="${s}" height="${s}" aria-hidden="true" focusable="false">${inner}</svg>`;
}
