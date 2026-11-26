// The kit's one search field (U13, audit 25 Nov 2026: search was drawn eight ways, a grey toolbar field on Decisions, a
// white field with a border on Applications, a pill on Projects). Every page that searches draws this one: a filled
// capsule with a magnifier and 12 px inside, 32 px tall on a computer and 44 px with 17 px words on a phone, the ring
// on the capsule when the keyboard is in it (never on the words). Its look lives in ui/parts.css (.pt-search); a page
// may only place it (width, margin), never restyle it.
//
//   searchHtml({ id, value, placeholder, label })            -> <label class="pt-search"> ... <input type="search" id=...>
//   searchHtml({ ..., cls: 'ap-q', attrs: 'data-ce-q' })     -> a page's own class for placing it, and extra attributes
//                                                               on the input (written by the page, never user text)
//   searchHtml({ ..., tag: 'form', formAttrs: 'role="search" data-search', name: 'q' })  -> a form, for a page that
//                                                               submits its search
import { esc } from '../../static/esc.js';

export const SEARCH_ICON = '<svg class="pt-search-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/></svg>';

export function searchHtml({ id = '', value = '', placeholder = 'Search', label = 'Search', cls = '', attrs = '', tag = 'label', formAttrs = '', name = '', maxlength = 120 } = {}) {
  const t = tag === 'form' ? 'form' : 'label';
  const input = `<input type="search"${id ? ` id="${esc(id)}"` : ''}${name ? ` name="${esc(name)}"` : ''} value="${esc(value)}" placeholder="${esc(placeholder)}" aria-label="${esc(label)}" autocomplete="off" spellcheck="false" maxlength="${Number(maxlength) || 120}"${attrs ? ` ${attrs}` : ''}>`;
  return `<${t} class="pt-search${cls ? ` ${esc(cls)}` : ''}"${t === 'form' && formAttrs ? ` ${formAttrs}` : ''}>${SEARCH_ICON}${input}</${t}>`;
}
