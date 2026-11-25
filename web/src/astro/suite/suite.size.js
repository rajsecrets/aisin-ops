// The suite's sizes, written once (docs/build/ADMIN-V3-SUITE-PLAN.md, hard parts 3 and 4).
//   NARROW  the Admin's own width: under it the sidebar slides over the page.
//   PHONE   only changes behaviour (sheets rise from the bottom, one question per screen, the format row).
//   PANEL   the main area's width from which a side panel is a column; under it, a sheet.
// suite.css mirrors NARROW and PHONE in its media queries and PANEL in its container query; suite.size.test.mjs fails
// when the CSS and these numbers differ, and when a third width appears.
export const NARROW = 1000;
export const PHONE = 760;
export const PANEL = 1040;

// The Forms questions panel (mockups/m10-forms, approved): 360 wide, or 320 when the window is under FORMS_PANEL_AT.
// Docs keeps its own panel. Set as --fx-panel through the CSSOM by forms/fx.frame.js, so no third media width appears.
export const FORMS_PANEL = 360;
export const FORMS_PANEL_SMALL = 320;
export const FORMS_PANEL_AT = 1400;

/** the Forms questions panel width for a window this wide */
export function formsPanelWidth(windowWidth) {
  return Number.isFinite(windowWidth) && windowWidth >= FORMS_PANEL_AT ? FORMS_PANEL : FORMS_PANEL_SMALL;
}

/** 'column' when the main area is PANEL wide or more, otherwise 'sheet'. */
export function panelMode(width) {
  return Number.isFinite(width) && width >= PANEL ? 'column' : 'sheet';
}

/** Sets data-panel on the page from the width of the main area (not the window), and keeps it current.
 *  The CSS reads only that attribute, so the script and the CSS cannot drift. Returns a function that stops watching. */
export function watchPanel(page, area, win = window) {
  if (!page || !area) return () => {};
  const set = () => page.setAttribute('data-panel', panelMode(area.getBoundingClientRect().width));
  set();
  if (typeof win.ResizeObserver !== 'function') return () => {};
  const ro = new win.ResizeObserver(set);
  ro.observe(area);
  return () => ro.disconnect();
}
