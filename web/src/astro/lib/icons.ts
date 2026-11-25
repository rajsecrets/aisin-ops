// Our own icons (docs/migration/plan-assets.md section 3: drawn like Lucide but not the same, so never swapped for it).
// SYMBOLS is the sprite every content page inlines once (src/pages/_partials/sprite.html), used as <svg><use href="#id"/></svg>;
// INLINE are the drawings the header, footer and tab bar write out in full. Copied byte for byte from the partials;
// test/components.test.mjs compares the rendered markup with the built pages.

export const SYMBOLS = {
  arr: '<symbol id="arr" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></symbol>',
  arl: '<symbol id="arl" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5M11 6l-6 6 6 6"/></symbol>',
  chev: '<symbol id="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></symbol>',
  pin: '<symbol id="pin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="9" r="2.5"/></symbol>',
  clock:
    '<symbol id="clock" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></symbol>',
  chat: '<symbol id="chat" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20l1.4-4.2A8 8 0 1 1 8.5 19z"/></symbol>',
  'i-x':
    '<symbol id="i-x" viewBox="0 0 24 24"><path fill="currentColor" d="M18.9 2h3.1l-6.8 7.8L23.2 22h-6.3l-4.9-6.4L6.3 22H3.2l7.3-8.3L2.8 2h6.4l4.4 5.9zm-1.1 18.1h1.7L7.3 3.8H5.5z"/></symbol>',
  'i-in':
    '<symbol id="i-in" viewBox="0 0 24 24"><path fill="currentColor" d="M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM3 9.75h4V21H3zM9.5 9.75h3.8v1.6h.06c.53-1 1.83-2.05 3.77-2.05 4.03 0 4.77 2.6 4.77 6V21h-4v-5.1c0-1.22-.02-2.8-1.7-2.8-1.71 0-1.97 1.33-1.97 2.7V21h-4z"/></symbol>',
  'i-ig':
    '<symbol id="i-ig" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none"/></symbol>',
  'i-ss':
    '<symbol id="i-ss" viewBox="0 0 24 24"><path fill="currentColor" d="M3 3h18v2.6H3zm0 4.8h18v2.6H3zm0 4.9h18V22l-9-5-9 5z"/></symbol>',
  'i-wa':
    '<symbol id="i-wa" viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" d="M4.2 19.8l1.2-4A8.4 8.4 0 1 1 8.4 18.8z"/><path fill="currentColor" d="M9.4 7.9c.35-.22.8-.15 1.03.18l.95 1.38c.2.3.17.7-.08.96l-.55.56c.45 1 1.25 1.85 2.28 2.35l.56-.55c.26-.25.66-.28.96-.08l1.38.95c.33.23.4.68.18 1.03l-.42.66c-.33.52-.95.8-1.56.69-2.72-.5-4.86-2.64-5.36-5.36-.11-.61.17-1.23.69-1.56z"/></symbol>',
} as const;

export const INLINE = {
  pause:
    '<svg aria-hidden="true" width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="4" width="5" height="16" rx="1.5"/><rect x="14" y="4" width="5" height="16" rx="1.5"/></svg>',
  me: '<svg class="me-gl" viewBox="0 0 36 36"><circle cx="18" cy="14.5" r="6.5"/><path d="M5 36c.8-7.6 6.1-12.5 13-12.5S30.2 28.4 31 36z"/></svg>',
  menu: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 8h16M4 16h16"/></svg>',
  'fold-chev':
    '<svg class="fh-c" aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>',
  globe:
    '<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.4 3.6 5.2 3.6 8.5s-1.2 6.1-3.6 8.5c-2.4-2.4-3.6-5.2-3.6-8.5S9.6 5.9 12 3.5z"/></svg>',
  'tab-home':
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10.4 12 4l8 6.4V19a1.5 1.5 0 0 1-1.5 1.5H15v-5.5H9v5.5H5.5A1.5 1.5 0 0 1 4 19z"/></svg>',
  'tab-prog':
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 6.5C10.4 5 8 4.5 4 4.5v13.5c4 0 6.4.5 8 2 1.6-1.5 4-2 8-2V4.5c-4 0-6.4.5-8 2z"/><path d="M12 6.5V20"/></svg>',
  'tab-events':
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>',
  'tab-hubs':
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="9" r="2.5"/></svg>',
  close:
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M7 7l10 10M17 7 7 17"/></svg>',
  'row-chev':
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>',
} as const;

export type SymbolName = keyof typeof SYMBOLS;
export type InlineName = keyof typeof INLINE;

// the sprite as the pages carry it: one hidden <svg> with every symbol, in this order
export const sprite = (): string =>
  `<svg width="0" height="0" style="position:absolute" aria-hidden="true">
${Object.values(SYMBOLS)
  .map(
    (s) => `  ${s}
`,
  )
  .join('')}</svg>`;

// a reference to one sprite symbol: <svg class="chev" aria-hidden="true"><use href="#chev"/></svg>
export const use = (name: SymbolName, cls?: string): string =>
  `<svg${cls ? ` class="${cls}"` : ''} aria-hidden="true"><use href="#${name}"/></svg>`;
