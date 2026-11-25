// The one entry for cohort islands (T01, release 2.11): Preact, its hooks and htm in one import, no build step.
//   import { html, render, useState } from '/vendor/preact-htm.js';
//   render(html`<button onClick=${() => set(n + 1)}>${n}</button>`, el);
// Everything points at the same ./preact.js, so a page that also imports ./preact.js or ./preact-hooks.js directly
// still has exactly one Preact (two copies break hooks). Licences: licenses/ (Preact MIT, htm Apache-2.0).
import htm from './htm.js';
import { h } from './preact.js';

export * from './preact.js';
export * from './preact-hooks.js';
export { htm };
/** htm bound to Preact's h: tagged templates instead of JSX. Text in ${} is escaped by Preact; never pass HTML strings. */
export const html = htm.bind(h);
