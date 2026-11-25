// Shared part (D1): click a name to copy what is behind it (an email address). The name is a quiet button only as wide
// as the name; after a copy it keeps its width and colour and a grey "Copied" follows it for a moment (owner, 24 Nov
// 2026: the dark box on copy was rejected). No visible copy buttons anywhere.
// Only the Email section uses this (owner, 24 Nov 2026). Everywhere else a name is plain text and its row opens the
// person; the address may be offered as "Copy email" in the right-click menu.
//
//   nameHtml('Ritu Malhotra', 'ritu@example.com')   then once per page: mountCopy(document, { toast: showToast })
// Rule: only pass copyText the viewer is already allowed to read; it is written into the page (data-copy, title).
import { esc } from '../../static/esc.js';

export const COPIED_MS = 1200;

export function nameHtml(name, copyText, { cls = '' } = {}) {
  const t = String(copyText ?? '').trim();
  if (!t) return `<span class="pt-nm-plain${cls ? ` ${esc(cls)}` : ''}">${esc(name)}</span>`;
  return `<button type="button" class="pt-nm${cls ? ` ${esc(cls)}` : ''}" data-copy="${esc(t)}" title="Click to copy ${esc(t)}">${esc(name)}</button>`;
}

async function write(text, nav) {
  try {
    await nav.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Listens under root for clicks on names. toast: showToast from toast.js (optional). */
export function mountCopy(root, { toast = null, nav = globalThis.navigator } = {}) {
  const onClick = async (e) => {
    const b = e.target.closest?.('.pt-nm[data-copy]');
    if (!b || !root.contains(b)) return;
    e.preventDefault();
    e.stopPropagation(); // a name inside a row copies; it does not open the row
    const text = b.getAttribute('data-copy');
    const ok = await write(text, nav);
    b.classList.add('pt-ok');
    setTimeout(() => b.classList.remove('pt-ok'), COPIED_MS);
    if (toast) toast(ok ? `Copied ${text}` : 'Could not copy. Select the text and copy it yourself');
  };
  root.addEventListener('click', onClick, true);
  return () => root.removeEventListener('click', onClick, true);
}
