// The new Admin (v3), Apps: the browser part. The page is drawn when the site is built (apps.astro), so it needs no
// data and no script to show. This script has one job: in review mode (?mock=1) it draws the list again so each link
// opens the app's own sample. The frame decides what review mode is (admin-v2/shell.js readReview, which drops the
// switch on the live site) and says so in v2:ready and window.aisinShell; this script never reads the address itself.
// Nothing here reads or writes any data.
import { bindLinkMenu } from '../ui/ctx.js';
import * as V from './apps.view.js';

export function boot({ esc, doc = document, win = window } = {}) {
  const root = doc.getElementById('apps-v3');
  if (!root) return;
  V.useEscape(esc);
  if (typeof root.addEventListener === 'function') bindLinkMenu(root, '[data-ctx]'); // right click (owner rule 9): Open, a new tab, Copy link
  let drawn = false;
  const draw = (shell) => {
    if (drawn || !shell?.mock) return;
    drawn = true;
    root.innerHTML = V.renderApps(V.appsVm({ mock: true }));
  };
  draw(win.aisinShell);
  doc.addEventListener('v2:ready', (e) => draw(e.detail));
}
