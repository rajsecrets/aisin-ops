// AISIN private link page in the browser (/docs/join#t=<token>): checks the link, then opens the doc. Inside the Admin frame
// as a guest page (no sidebar, no team check). While the link is checked the page shows the doc's grey shape.

import * as V from './docs.view.js';
import { getApi, MOCK, withMock } from './docs.client.common.js';

const KEEP = 'aisin.joinToken';

export async function startJoin(root) {
  const box = root.querySelector('.dd-lay');
  box.replaceChildren(V.h('article', { class: 'dd-doc' }, V.skeleton()));
  const show = (node) => {
    box.replaceChildren(node);
    node.querySelector('h1')?.focus({ preventScroll: true });
  };
  const dead = (kind) => show(kind === 'network'
    ? V.docState('Could not reach the server', 'Open the link again.', { href: '/docs', label: 'Go to Docs' })
    : V.docState(kind === 'many' ? 'Too many tries' : 'This link does not work', kind === 'many' ? 'Try again in an hour.' : 'It may have expired or been turned off. Ask the person who sent it for a new one.', { href: '/docs', label: 'Go to Docs' }));
  let token = location.hash.replace(/^#(t=)?/, '');
  if (!token) try { token = sessionStorage.getItem(KEEP) || ''; sessionStorage.removeItem(KEEP); } catch { token = ''; }
  history.replaceState(null, '', location.pathname + location.search); // the token never stays in the address bar
  await V.docFrameReady();
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(token) && !MOCK) return dead('dead');
  const api = await getApi();
  // a signed out guest keeps the token in this tab's memory for the sign-in step only: never in the address, never sent anywhere
  if (api.signedOut) {
    if (token) try { sessionStorage.setItem(KEEP, token); } catch { /* no storage: they open the link again */ }
    return show(V.docSignedOut(`/signin?next=${encodeURIComponent(location.pathname + location.search)}`));
  }
  try {
    try { sessionStorage.removeItem(KEEP); } catch { /* fine */ } // used once
    const r = await api.linkOpen(token);
    location.replace(withMock(`/docs/doc?id=${encodeURIComponent(r.docId)}`));
  } catch (e) {
    dead(V.joinFailure(e));
  }
}
