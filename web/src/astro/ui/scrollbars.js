// Shared part (D1): quiet scroll bars (M6, approved 24 Nov 2026: "harsh scroll bars are not allowed"). The native bar
// is hidden (.pt-scroll in parts.css) and a thin pill is drawn over the right edge only while the area scrolls, like
// macOS. Chrome 121+ ignores ::-webkit-scrollbar once scrollbar-width is set, so hiding and drawing is the one way that
// looks the same everywhere. The area still scrolls by wheel, touch, keys and screen readers as before.
//
//   attachBars(listEl)   (adds .pt-scroll and the pill; returns a function that removes them)

/** The pill's height and top for an area: { h, top } in px, or null when nothing scrolls. */
export function barGeometry(clientH, scrollH, scrollTop, min = 24) {
  if (!(scrollH > clientH + 1) || clientH <= 0) return null;
  const h = Math.max(min, Math.round((clientH / scrollH) * clientH));
  const room = clientH - h;
  const top = Math.round((scrollTop / (scrollH - clientH)) * room);
  return { h, top: Math.max(0, Math.min(room, top)) };
}

export function attachBars(el, { hideAfter = 900, doc = globalThis.document } = {}) {
  if (!el || el.dataset.ptBars) return () => {};
  el.dataset.ptBars = '1';
  el.classList.add('pt-scroll');
  const bar = doc.createElement('i');
  bar.className = 'pt-sbar';
  bar.setAttribute('aria-hidden', 'true');
  doc.body.appendChild(bar); // fixed to the window, placed over the area's right edge while it scrolls
  let t = 0;
  const draw = () => {
    const g = barGeometry(el.clientHeight, el.scrollHeight, el.scrollTop);
    if (!g) return bar.classList.remove('pt-show');
    const r = el === doc.scrollingElement ? { top: 0, right: el.clientWidth } : el.getBoundingClientRect();
    bar.style.height = `${g.h}px`;
    bar.style.transform = `translate(${Math.round(r.right - 7)}px, ${Math.round(r.top + g.top)}px)`;
    bar.classList.add('pt-show');
    clearTimeout(t);
    t = setTimeout(() => bar.classList.remove('pt-show'), hideAfter);
  };
  el.addEventListener('scroll', draw, { passive: true });
  return () => {
    el.removeEventListener('scroll', draw);
    bar.remove();
    el.classList.remove('pt-scroll');
    delete el.dataset.ptBars;
  };
}
