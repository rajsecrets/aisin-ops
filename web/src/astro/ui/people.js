// Shared part (D1): assign people (M5, approved 24 Nov 2026). The person pill shows stacked faces and the names
// ("Om, Dev and Isha"); a click opens the team with faces and roles, and several people can be ticked. Esc or a click
// outside closes it; every tick is saved at once (onChange), so there is no Save button.
//
//   pillHtml(step.who.map(byId), { id: step.id })
//   openPeoplePicker(pillEl, { team, selected: ['dev', 'om'], onChange: (ids) => save(ids) });
import { esc } from '../../static/esc.js';
import { faceHtml, stackHtml } from './face.js';
import { closeLayers, moveTo, placeNear, trackLayer, viewOf } from './pop.js';

/** "No one yet", "Om", "Om and Dev", "Om, Dev and Isha" (everyone named; never "and 2 more"). */
export function namesText(names) {
  const w = (names || []).map((n) => String(n ?? '').trim()).filter(Boolean);
  if (!w.length) return 'No one yet';
  if (w.length === 1) return w[0];
  return `${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}`;
}

const first = (p) => String(p?.short || p?.name || '').trim().split(/\s+/)[0] || '';

/** Ticked ids, in the team's order, with id toggled. */
export function toggleId(teamIds, selected, id) {
  const has = (selected || []).includes(id);
  return (teamIds || []).filter((x) => (x === id ? !has : (selected || []).includes(x)));
}

export function pillHtml(people, { id = '' } = {}) {
  const names = namesText((people || []).map(first));
  return `<button type="button" class="pt-pill" data-people="${esc(id)}" aria-haspopup="dialog" aria-label="Assigned to ${esc(names)}. Change">${stackHtml(people, { size: 20 })}<span>${esc(names)}</span></button>`;
}

export function pickerHtml(team, selected) {
  return `<p class="pt-ph">Assign people</p>${(team || [])
    .map((p) => {
      const on = (selected || []).includes(p.id);
      return `<button type="button" class="pt-pk${on ? ' pt-sel' : ''}" role="menuitemcheckbox" aria-checked="${on}" data-pick="${esc(p.id)}">${faceHtml(p, { size: 28 })}<span><b>${esc(p.name)}</b>${p.role ? `<small>${esc(p.role)}</small>` : ''}</span><i class="pt-ck" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></i></button>`;
    })
    .join('')}`;
}

let closeOpen = null;

export function openPeoplePicker(anchor, { team = [], selected = [], onChange = () => {}, doc = globalThis.document, win = globalThis } = {}) {
  closeOpen?.();
  closeLayers();
  let sel = [...selected];
  const el = doc.createElement('div');
  el.className = 'pt-pop pt-people';
  el.setAttribute('role', 'menu');
  el.setAttribute('aria-label', 'Assign people');
  el.innerHTML = pickerHtml(team, sel);
  doc.body.appendChild(el);
  const r = el.getBoundingClientRect();
  moveTo(el, placeNear(anchor.getBoundingClientRect(), r.width || 256, r.height || 240, viewOf(win)));
  const close = (back = true) => {
    if (!el.isConnected) return;
    untrack();
    el.remove();
    doc.removeEventListener('pointerdown', away, true);
    closeOpen = null;
    if (back) anchor.focus?.();
  };
  const untrack = trackLayer(() => close(false));
  closeOpen = () => close(false);
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pick]');
    if (!b) return;
    sel = toggleId(team.map((p) => p.id), sel, b.getAttribute('data-pick'));
    const on = sel.includes(b.getAttribute('data-pick'));
    b.classList.toggle('pt-sel', on);
    b.setAttribute('aria-checked', String(on));
    onChange([...sel]);
  });
  el.addEventListener('keydown', (e) => {
    const list = [...el.querySelectorAll('[data-pick]')];
    const i = list.indexOf(doc.activeElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      list[(i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus();
    }
  });
  const away = (e) => {
    if (!el.contains(e.target) && !anchor.contains(e.target)) close(false);
  };
  doc.addEventListener('pointerdown', away, true);
  el.querySelector('[data-pick]')?.focus();
  return { el, close };
}
