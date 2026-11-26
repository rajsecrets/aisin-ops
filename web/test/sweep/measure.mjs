// In-page checks for the sweep. Each export is one self-contained function that Playwright sends into the page, so
// nothing here may use a name from outside its own body. Each returns findings: { check, sel, detail }.

// The static look of the page as it opens: checks 1, 2, 3, 4, 7 (faces, native) and 8 (names, alt, contrast).
// Also lists the controls to click (check 5) and the things to right-click (check 6).
export function MEASURE(cfg) {
  const out = [];
  const add = (check, el, detail) => out.push({ check, sel: typeof el === 'string' ? el : sel(el), detail });
  function sel(el) {
    if (!el || el.nodeType !== 1) return '(none)';
    const parts = [];
    for (let n = el, i = 0; n && n.nodeType === 1 && i < 3 && n !== document.body; n = n.parentElement, i++) {
      let s = n.tagName.toLowerCase();
      if (n.id) { parts.unshift(`${s}#${n.id}`); break; }
      const c = [...n.classList].slice(0, 2);
      if (c.length) s += `.${c.join('.')}`;
      parts.unshift(s);
    }
    return parts.join(' > ');
  }
  const LAYERS = '.pt-menu, .pt-peek, .pt-pop, .pt-toast, .pt-scrim, [role=dialog], [role=tooltip], [role=menu], dialog, .ax-gridlay, [aria-hidden="true"]';
  const vw = document.documentElement.clientWidth;
  const vis = (el) => {
    if (!el.checkVisibility || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  // the part of a box that can be seen: cut by every ancestor that clips
  const clipCache = new Map();
  function clipOf(el) {
    if (!el || el === document.documentElement) return { l: -1e9, t: -1e9, r: 1e9, b: 1e9 };
    if (clipCache.has(el)) return clipCache.get(el);
    const up = clipOf(el.parentElement);
    const cs = getComputedStyle(el);
    let c = up;
    if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible' || cs.contain.includes('paint')) {
      const r = el.getBoundingClientRect();
      c = { l: Math.max(up.l, cs.overflowX !== 'visible' ? r.left : -1e9), t: Math.max(up.t, cs.overflowY !== 'visible' ? r.top : -1e9), r: Math.min(up.r, cs.overflowX !== 'visible' ? r.right : 1e9), b: Math.min(up.b, cs.overflowY !== 'visible' ? r.bottom : 1e9) };
    }
    if (cs.position === 'fixed') c = { l: -1e9, t: -1e9, r: 1e9, b: 1e9 };
    clipCache.set(el, c);
    return c;
  }
  const cut = (r, c) => ({ l: Math.max(r.left, c.l), t: Math.max(r.top, c.t), r: Math.min(r.right, c.r), b: Math.min(r.bottom, c.b) });

  // every visible text node, with its element
  const texts = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
  const seenEl = new Set();
  for (let n = walker.nextNode(); n && texts.length < 4000; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TITLE|OPTION)$/.test(el.tagName)) continue;
    if (!vis(el)) continue;
    texts.push({ n, el });
    seenEl.add(el);
  }
  const textEls = [...seenEl];

  // 1. sideways scroll
  const sw = document.documentElement.scrollWidth;
  if (sw > vw + 1) {
    const wide = [...document.body.querySelectorAll('*')].filter((e) => { const r = e.getBoundingClientRect(); return r.right > vw + 1 && r.width > 0 && vis(e) && clipOf(e.parentElement).r > vw + 1; });
    const leaf = wide.filter((e) => !wide.some((o) => o !== e && e.contains(o))).slice(0, 3);
    add('scroll', leaf[0] || 'html', `page is ${sw} px wide in a ${vw} px window${leaf.length ? `; past the edge: ${leaf.map(sel).join(', ')}` : ''}`);
  }
  // 1. a strip inside the page that scrolls sideways with no cue: things hide past its edge and nothing says so. A cue is
  //    a soft edge (mask-image), or a scrollbar people can see (not hidden, not thin). A table in its own scroller is fine:
  //    its cut columns are the cue. Round 3, 25 Nov 2026: the Settings tiles at 800 px scrolled with no hint.
  for (const el of document.body.querySelectorAll('*')) {
    if (el.closest(LAYERS) || el.matches('table, pre, code, textarea, [contenteditable="true"]') || el.querySelector(':scope > table')) continue;
    const cs = getComputedStyle(el);
    if (!/auto|scroll/.test(cs.overflowX) || el.scrollWidth <= el.clientWidth + 8 || el.clientHeight < 24 || !vis(el)) continue;
    const mask = [cs.maskImage, cs.webkitMaskImage].some((m) => m && m !== 'none');
    const bar = cs.scrollbarWidth === 'auto' && el.offsetHeight - el.clientHeight > 4;
    if (!mask && !bar) add('side-scroll', el, `scrolls sideways (${el.scrollWidth} in ${el.clientWidth} px) with no cue: give it a soft edge (mask-image) or let it wrap`);
  }
  // 1. text that overflows its box, or is cut with an ellipsis nobody can read in full
  for (const el of textEls) {
    if (el.closest(LAYERS)) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'inline' || cs.display === 'contents') continue;
    const dx = el.scrollWidth - el.clientWidth;
    const dy = el.scrollHeight - el.clientHeight;
    const scrolls = /auto|scroll/.test(cs.overflowX) || /auto|scroll/.test(cs.overflowY);
    if (scrolls) continue;
    const marked = el.hasAttribute('title') || el.closest('[title]') || el.hasAttribute('data-ellipsis') || el.getAttribute('aria-label');
    if (dx > 1 && el.clientWidth > 0) {
      if (cs.textOverflow === 'ellipsis') { if (!marked) add('overflow', el, `cut with an ellipsis and no title: "${el.textContent.trim().slice(0, 40)}" (${el.scrollWidth} in ${el.clientWidth} px)`); }
      else add('overflow', el, `text runs ${dx} px past its box: "${el.textContent.trim().slice(0, 40)}"`);
    }
    const clamp = cs.webkitLineClamp && cs.webkitLineClamp !== 'none';
    if (dy > 2 && el.clientHeight > 0 && cs.overflowY !== 'visible' && parseFloat(cs.lineHeight || '0') < el.clientHeight + 1) {
      if (!(clamp && marked)) add('overflow', el, `text cut at the bottom${clamp ? ' (line clamp, no title)' : ''}: "${el.textContent.trim().slice(0, 40)}" (${el.scrollHeight} in ${el.clientHeight} px)`);
    }
  }
  // 1. a word cut across two lines (word-break or overflow-wrap broke it, not a hyphen)
  const range = document.createRange();
  for (const { n, el } of texts) {
    const v = n.nodeValue;
    if (v.length < 4) continue;
    for (const m of v.matchAll(/[^\s\-/]{4,}/g)) {
      range.setStart(n, m.index);
      range.setEnd(n, m.index + m[0].length);
      const rs = [...range.getClientRects()].filter((r) => r.width > 0);
      if (rs.length > 1 && rs.some((r) => Math.abs(r.top - rs[0].top) > 2)) { add('cut-word', el, `"${m[0].slice(0, 30)}" is split over ${rs.length} lines`); break; }
    }
  }

  // 1. a control that sticks out of its card: the nearest box with a fill or a shadow around it must hold it whole.
  //    Round 3, 25 Nov 2026: the Settings "No email" hours ran 26 px past their card at 390 px.
  for (const el of document.querySelectorAll('button, input:not([type=hidden]), select, textarea, [role=button], .pt-pick')) {
    if (el.closest(LAYERS) || !vis(el)) continue;
    const r = el.getBoundingClientRect();
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (cs.overflowX !== 'visible' || cs.position === 'fixed' || cs.position === 'sticky') break; // a scroller or a bar holds its own
      const filled = (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent') || cs.boxShadow !== 'none';
      if (!filled) continue;
      const b = a.getBoundingClientRect();
      if (b.width < 40 || b.height < 20 || b.width >= vw - 1) break; // the page itself, not a card
      const past = Math.round(Math.max(b.left - r.left, r.right - b.right));
      if (past > 2) add('overflow', el, `control runs ${past} px past its card ${sel(a)} ("${(el.textContent || el.value || el.getAttribute('aria-label') || '').trim().slice(0, 30)}")`);
      break;
    }
  }
  // 2. overlap: text lines and controls that sit on each other
  const CTRL = 'a[href], button, input:not([type=hidden]), textarea, [role=button], [role=tab], [role=switch], [role=checkbox], [role=link], [role=menuitem], [contenteditable="true"], summary';
  const boxes = [];
  for (const { n, el } of texts) {
    if (el.closest(LAYERS)) continue;
    range.selectNodeContents(n);
    const c = clipOf(el);
    for (const r of range.getClientRects()) {
      const b = cut(r, c);
      if (b.r - b.l > 2 && b.b - b.t > 2) boxes.push({ ...b, el, kind: 'text' });
    }
  }
  const controls = [...document.querySelectorAll(CTRL)].filter((e) => vis(e) && !e.closest(LAYERS));
  for (const el of controls) {
    const b = cut(el.getBoundingClientRect(), clipOf(el.parentElement));
    if (b.r - b.l > 2 && b.b - b.t > 2) boxes.push({ ...b, el, kind: 'ctrl' });
  }
  const grid = new Map();
  const CELL = 120;
  boxes.forEach((b, i) => {
    for (let x = Math.floor(b.l / CELL); x <= Math.floor(b.r / CELL); x++) for (let y = Math.floor(b.t / CELL); y <= Math.floor(b.b / CELL); y++) {
      const k = `${x},${y}`;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(i);
    }
  });
  const pairs = new Set();
  const ctrlOf = (el) => el.closest(CTRL);
  for (const ids of grid.values()) {
    for (let a = 0; a < ids.length; a++) for (let z = a + 1; z < ids.length; z++) {
      const A = boxes[ids[a]];
      const B = boxes[ids[z]];
      if (A.el === B.el) continue;
      if (A.el.contains(B.el) || B.el.contains(A.el)) continue;
      const ca = ctrlOf(A.el);
      const cb = ctrlOf(B.el);
      if (ca && ca === cb) continue; // two parts of one control
      const w = Math.min(A.r, B.r) - Math.max(A.l, B.l);
      const h = Math.min(A.b, B.b) - Math.max(A.t, B.t);
      if (w <= 3 || h <= Math.max(3, 0.3 * Math.min(A.b - A.t, B.b - B.t))) continue;
      const key = `${sel(A.el)}|${sel(B.el)}`;
      if (pairs.has(key)) continue;
      pairs.add(key);
      add('overlap', A.el, `overlaps ${sel(B.el)} by ${Math.round(w)} x ${Math.round(h)} px ("${(A.el.textContent || '').trim().slice(0, 24)}" / "${(B.el.textContent || '').trim().slice(0, 24)}")`);
    }
  }

  // 3. type scale and weights
  const SIZES = new Set(innerWidth <= 760 ? [...cfg.sizes, ...(cfg.phoneSizes || [])] : cfg.sizes);
  const DENSE = 'td, th, [role=cell], [role=gridcell], .pt-row, .pt-table';
  for (const el of textEls) {
    if (cfg.scaled && el.closest(cfg.scaled)) continue; // a slide drawn to scale: its text follows the slide's width
    const cs = getComputedStyle(el);
    const fs = Math.round(parseFloat(cs.fontSize) * 10) / 10;
    if (!(SIZES.has(fs) || (fs === 13 && el.closest(DENSE)))) add('type-size', el, `${fs} px${fs === 13 ? ' outside a dense table cell' : ''}`);
    const fw = Number(cs.fontWeight);
    if (![400, 500, 700].includes(fw)) add('type-weight', el, `weight ${fw}`);
  }

  // 4. alignment: page title, toolbar title and first block on one left edge; vertical gaps on the 4 px base
  const content = document.querySelector('.ax-content') || document.querySelector('main') || document.body;
  const firstVis = (root) => [...root.children].find((e) => vis(e) && !e.closest(LAYERS) && getComputedStyle(e).position !== 'absolute' && getComputedStyle(e).position !== 'fixed');
  const barTitle = [...document.querySelectorAll('.ax-bar .ax-title, .ax-title')].find(vis);
  const pageTitle = [...content.querySelectorAll('h1')].find((e) => vis(e) && e !== barTitle && !e.closest('.ax-bar'));
  let block = firstVis(content);
  for (let i = 0; block && i < 4; i++) {
    const inner = firstVis(block);
    if (!inner || Math.abs(inner.getBoundingClientRect().left - block.getBoundingClientRect().left) > 0.5) break;
    block = inner;
  }
  const L = (e) => Math.round(e.getBoundingClientRect().left * 10) / 10;
  // where the first words a person sees in e start: the first visible text node (a range over the whole element would
  // also return its child boxes, the card edge; text hidden for screen readers only, .vh and 1 px clips, is skipped)
  const shown = (t) => { const el = t.parentElement; if (!el || el.closest('[aria-hidden="true"], .vh, script, style')) return false; const r = el.getBoundingClientRect(); return r.width > 2 && r.height > 2 && vis(el); };
  const textL = (e) => {
    if (!e) return null;
    // an icon or a face that leads a row counts as its start (the grid puts it on the text line, the words after it)
    const leaf = (n) => (n.nodeType === 3 ? !!n.textContent.trim() && shown(n) : /^(svg|img|canvas)$/i.test(n.tagName) && !n.closest('[aria-hidden="true"] [aria-hidden="true"], .vh') && n.getBoundingClientRect().width > 2 && vis(n.parentElement || n));
    const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, { acceptNode: (n) => (leaf(n) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) });
    const t = w.nextNode();
    if (!t) return L(e);
    // a glyph inside its own small icon box (the grid's 28 px box at the text line): the box is where it starts
    const box = t.nodeType === 1 && t.parentElement && !t.parentElement.textContent.trim() && t.parentElement.getBoundingClientRect().width <= 40 ? t.parentElement : t;
    if (t.nodeType === 1) return Math.round(box.getBoundingClientRect().left * 10) / 10;
    range.selectNodeContents(t);
    const r = [...range.getClientRects()].find((x) => x.width > 0);
    return r ? Math.round(r.left * 10) / 10 : L(e);
  };
  // the text line (admin-v3-grid.css rule 2): titles line up with the first block's text, not its card edge (a card's
  // text sits 12 px inside it, on the same line as the toolbar title)
  if (pageTitle && block && !block.contains(pageTitle) && !pageTitle.contains(block) && Math.abs(textL(pageTitle) - textL(block)) > 1) add('align', pageTitle, `page title starts at x ${textL(pageTitle)}, first block ${sel(block)} text at x ${textL(block)}`);
  if (barTitle && pageTitle && Math.abs(textL(barTitle) - textL(pageTitle)) > 1) add('align', barTitle, `toolbar title at x ${textL(barTitle)}, page title at x ${textL(pageTitle)}`);
  else if (barTitle && !pageTitle && block && Math.abs(textL(barTitle) - textL(block)) > 1) add('align', barTitle, `toolbar title at x ${textL(barTitle)}, first block ${sel(block)} text at x ${textL(block)}`);
  // gaps between stacked blocks in the content, four levels deep
  const gapSeen = new Set();
  const stack = [[content, 0]];
  while (stack.length) {
    const [box, d] = stack.pop();
    if (d > 4) continue;
    const kids = [...box.children].filter((e) => vis(e) && !e.closest(LAYERS) && !/absolute|fixed/.test(getComputedStyle(e).position));
    const rs = kids.map((e) => ({ e, r: e.getBoundingClientRect() })).sort((a, b) => a.r.top - b.r.top);
    for (let i = 1; i < rs.length; i++) {
      const a = rs[i - 1].r;
      const b = rs[i].r;
      if (Math.min(a.right, b.right) - Math.max(a.left, b.left) < 8) continue; // not one column
      const g = Math.round((b.top - a.bottom) * 10) / 10;
      if (g <= 0.5 || g > 96) continue;
      if (Math.abs(g - Math.round(g / 4) * 4) <= 0.6) continue;
      const k = sel(box);
      if (gapSeen.has(k)) continue;
      gapSeen.add(k);
      add('gap', rs[i].e, `${g} px gap above it (inside ${k}), not on the 4 px base`);
    }
    for (const e of kids) if (e.children.length) stack.push([e, d + 1]);
  }

  // 7. faces, not initials; no native select or date fields
  for (const el of document.querySelectorAll('.v2-av, .pt-face, img.avatar, .av, [class*="face"], [class*="avatar"], span, i, div, b')) {
    if (el.children.length > 1 || !vis(el)) continue;
    const t = (el.textContent || '').trim();
    if (!/^[A-Z]{1,2}$/.test(t)) continue;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const round = parseFloat(cs.borderTopLeftRadius) >= Math.min(r.width, r.height) * 0.35;
    const square = Math.abs(r.width - r.height) <= 2 && r.width >= 16 && r.width <= 96;
    const faceClass = /face|avatar|\bav\b|v2-av/.test(String(el.className));
    if ((round && square) || faceClass) add('initials', el, `a person drawn as the letters "${t}"`);
  }
  for (const el of document.querySelectorAll('img')) {
    const src = el.getAttribute('src') || '';
    if (src.startsWith('data:image/svg+xml') && /%3Ctext|<text/.test(src) && vis(el)) add('initials', el, 'a face image made of letters');
  }
  for (const el of document.querySelectorAll('select, input[type=date], input[type=time], input[type=datetime-local], input[type=month], input[type=week]')) {
    if (vis(el)) add('native', el, `a native ${el.tagName === 'SELECT' ? 'select list' : `${el.type} field`}`);
  }

  // 8. names, alt text, contrast
  const nameOf = (el) => {
    const lb = el.getAttribute('aria-labelledby');
    if (lb) { const t = lb.split(/\s+/).map((id) => document.getElementById(id)?.textContent || '').join(' ').trim(); if (t) return t; }
    const a = (el.getAttribute('aria-label') || '').trim();
    if (a) return a;
    if (el.labels && [...el.labels].some((l) => l.textContent.trim())) return 'label';
    const t = (el.innerText || el.textContent || '').trim();
    if (t) return t;
    if (el.getAttribute('title')) return el.getAttribute('title');
    if (el.querySelector('img[alt]:not([alt=""]), svg title')) return 'img';
    if (/^(submit|button|reset)$/.test(el.type) && el.value) return el.value;
    if (el.placeholder) return el.placeholder;
    return '';
  };
  for (const el of document.querySelectorAll('a[href], button, input:not([type=hidden]), textarea, [role=button], [role=tab], [role=switch], [role=checkbox], [role=menuitem], [role=link], [contenteditable="true"]')) {
    if (!vis(el) && !(el.tagName === 'INPUT' && /checkbox|radio/.test(el.type) && el.parentElement && vis(el.parentElement))) continue;
    if (!nameOf(el)) add('a11y-name', el, `a ${el.getAttribute('role') || el.tagName.toLowerCase()} with no accessible name`);
  }
  for (const el of document.querySelectorAll('img')) if (vis(el) && !el.hasAttribute('alt')) add('a11y-alt', el, `image with no alt: ${(el.getAttribute('src') || '').slice(0, 60)}`);
  const rgba = (s) => { const m = s.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; };
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const over = (top, under) => { const a = top[3]; return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a), 1]; };
  const bgOf = (el) => {
    const layers = [];
    for (let n = el; n; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage !== 'none') return null; // a photo or gradient: cannot tell
      const c = rgba(cs.backgroundColor);
      if (c && c[3] > 0) { layers.push(c); if (c[3] >= 1) break; }
    }
    let bg = [255, 255, 255, 1];
    for (let i = layers.length - 1; i >= 0; i--) bg = over(layers[i], bg);
    return bg;
  };
  for (const el of textEls) {
    if (el.closest(':disabled, [aria-disabled="true"], [inert]')) continue;
    const cs = getComputedStyle(el);
    const fg = rgba(cs.color);
    const bg = bgOf(el);
    if (!fg || !bg) continue;
    const f = over(fg, bg);
    const l1 = lum(f);
    const l2 = lum(bg);
    const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    const fs = parseFloat(cs.fontSize);
    const large = fs >= 24 || (fs >= 18.66 && Number(cs.fontWeight) >= 700);
    const need = large ? 3 : 4.5;
    if (ratio < need - 0.01) add('contrast', el, `${ratio.toFixed(2)}:1, needs ${need}:1 (${cs.color} on rgb(${bg.slice(0, 3).map(Math.round).join(', ')}), ${fs} px): "${el.textContent.trim().slice(0, 30)}"`);
  }
  return { findings: out, texts: texts.length, controls: controls.length };
}

// Check 2 (covered): a control whose middle is under another element cannot be clicked. Scrolls each into view.
export function COVERED() {
  const out = [];
  function sel(el) {
    if (!el || el.nodeType !== 1) return '(none)';
    const parts = [];
    for (let n = el, i = 0; n && n.nodeType === 1 && i < 3 && n !== document.body; n = n.parentElement, i++) {
      let s = n.tagName.toLowerCase();
      if (n.id) { parts.unshift(`${s}#${n.id}`); break; }
      const c = [...n.classList].slice(0, 2);
      if (c.length) s += `.${c.join('.')}`;
      parts.unshift(s);
    }
    return parts.join(' > ');
  }
  const LAYERS = '.pt-menu, .pt-peek, .pt-pop, .pt-toast, .pt-scrim, [role=dialog], [role=tooltip], [role=menu], dialog, .ax-gridlay';
  const CTRL = 'a[href], button, [role=button], [role=tab], [role=switch], [role=checkbox], [role=link], summary';
  const seen = new Set();
  for (const el of document.querySelectorAll(CTRL)) {
    if (el.closest(LAYERS) || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    if (el.disabled) continue;
    const r0 = el.getBoundingClientRect();
    if (r0.width < 4 || r0.height < 4) continue;
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    // a link that wraps over two lines: its box's middle can fall between the lines, so test its first line, as a click does
    const rs = [...el.getClientRects()].filter((q) => q.width >= 4 && q.height >= 4);
    const r = getComputedStyle(el).display === 'inline' && rs.length > 1 ? rs[0] : el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
    const hit = document.elementFromPoint(x, y);
    if (!hit || hit === el || el.contains(hit)) continue;
    if (hit.closest('label')?.contains(el)) continue;
    if (hit.closest(LAYERS)) continue;
    const k = `${sel(el)}|${sel(hit)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ check: 'covered', sel: sel(el), detail: `cannot be clicked: ${sel(hit)} sits on top ("${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30)}")` });
  }
  window.scrollTo(0, 0);
  return out;
}

// Check 5 and 6: the controls to click and the things to right-click, in a fixed order so a fresh copy of the page
// finds the same element at the same index. Marks each with data-sweep-c / data-sweep-r.
export function LIST(cfg) {
  function sel(el) {
    if (!el || el.nodeType !== 1) return '(none)';
    const parts = [];
    for (let n = el, i = 0; n && n.nodeType === 1 && i < 3 && n !== document.body; n = n.parentElement, i++) {
      let s = n.tagName.toLowerCase();
      if (n.id) { parts.unshift(`${s}#${n.id}`); break; }
      const c = [...n.classList].slice(0, 2);
      if (c.length) s += `.${c.join('.')}`;
      parts.unshift(s);
    }
    return parts.join(' > ');
  }
  const LAYERS = '.pt-menu, .pt-peek, .pt-pop, .pt-toast, .pt-scrim, [role=dialog], [role=tooltip], [role=menu], dialog, .ax-gridlay';
  const vis = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && el.getBoundingClientRect().width > 2;
  const CLICK = 'a[href], button, [role=button], [role=tab], [role=switch], [role=checkbox], [role=radio], [role=link], [role=option], input[type=checkbox], input[type=radio], summary';
  const all = [...document.querySelectorAll(CLICK)].filter((e) => vis(e) || (e.tagName === 'INPUT' && e.parentElement && vis(e.parentElement)));
  const controls = [];
  const kinds = new Map();
  all.forEach((el, i) => {
    if (el.closest(LAYERS) || el.disabled || el.getAttribute('aria-disabled') === 'true') return;
    const label = (el.getAttribute('aria-label') || el.innerText || el.textContent || el.title || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    const href = el.getAttribute('href') || '';
    const kind = `${el.tagName}|${[...el.classList].sort().join('.')}|${el.getAttribute('role') || ''}|${href.split('?')[0]}`;
    const n = (kinds.get(kind) || 0) + 1;
    kinds.set(kind, n);
    const danger = new RegExp(cfg.danger, 'i').test(label);
    if (n > cfg.perKind) return;
    el.setAttribute('data-sweep-c', String(i));
    controls.push({ i, sig: `${el.tagName}|${label}`, label, sel: sel(el), href, danger });
  });
  const THINGS = '[data-ctx], .pt-row, .pt-table tbody tr, li.ax-row, article, [data-person], [class*="card"]';
  const rk = new Map();
  const things = [];
  [...document.querySelectorAll(THINGS)].forEach((el, i) => {
    if (el.closest(LAYERS) || !vis(el)) return;
    if (el.parentElement?.closest(THINGS) && !el.matches('[data-ctx]')) return; // the outer thing answers for its parts
    const kind = `${el.tagName}|${[...el.classList].sort().slice(0, 3).join('.')}`;
    const n = (rk.get(kind) || 0) + 1;
    rk.set(kind, n);
    if (n > cfg.perThing) return;
    el.setAttribute('data-sweep-r', String(i));
    things.push({ i, sel: sel(el), label: (el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 30), marked: el.hasAttribute('data-ctx') });
  });
  return { controls, things, total: all.length };
}

// Runs before a click: records every change the click could make, with nothing counted from the hover or focus.
export function ARM() {
  const w = window;
  w.__sw = { mut: 0, clip: 0, open: 0, hist: 0, what: [] };
  const mo = new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'attributes' && /^data-sweep/.test(m.attributeName)) continue;
      w.__sw.mut++;
      if (w.__sw.what.length < 3) w.__sw.what.push(`${m.type}${m.attributeName ? `:${m.attributeName}` : ''}`);
    }
  });
  mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  w.__swMo = mo;
  if (!w.__swHooked) {
    w.__swHooked = true;
    const cb = navigator.clipboard;
    if (cb) {
      const wt = cb.writeText?.bind(cb);
      const wr = cb.write?.bind(cb);
      try { cb.writeText = (t) => { w.__sw.clip++; return wt ? wt(t).catch(() => {}) : Promise.resolve(); }; } catch {}
      try { cb.write = (d) => { w.__sw.clip++; return wr ? wr(d).catch(() => {}) : Promise.resolve(); }; } catch {}
    }
    const ex = document.execCommand.bind(document);
    document.execCommand = (c, ...a) => { if (/copy|cut/i.test(c)) w.__sw.clip++; return ex(c, ...a); };
    const op = w.open;
    w.open = (...a) => { w.__sw.open++; return op.apply(w, a); };
    for (const k of ['pushState', 'replaceState']) { const f = history[k].bind(history); history[k] = (...a) => { w.__sw.hist++; return f(...a); }; }
    addEventListener('hashchange', () => w.__sw.hist++);
  }
}
export function READ() {
  const r = window.__sw || { mut: 0, clip: 0, open: 0, hist: 0, what: [] };
  window.__swMo?.disconnect();
  return r;
}

// Check 7 (focus): the ring on the element Tab just reached, compared with the same element unfocused.
export function RING() {
  const el = document.activeElement;
  if (!el || el === document.body || el === document.documentElement) return null;
  function sel(e) {
    const parts = [];
    for (let n = e, i = 0; n && n.nodeType === 1 && i < 3 && n !== document.body; n = n.parentElement, i++) {
      let s = n.tagName.toLowerCase();
      if (n.id) { parts.unshift(`${s}#${n.id}`); break; }
      const c = [...n.classList].slice(0, 2);
      if (c.length) s += `.${c.join('.')}`;
      parts.unshift(s);
    }
    return parts.join(' > ');
  }
  const chain = [el, el.parentElement].filter(Boolean);
  const read = () => chain.map((e) => { const s = getComputedStyle(e); return { o: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 ? { w: parseFloat(s.outlineWidth), c: s.outlineColor } : null, sh: s.boxShadow, bd: `${s.borderTopColor} ${s.borderTopWidth}`, bg: s.backgroundColor, col: s.color, td: s.textDecorationLine }; });
  const on = read();
  el.blur();
  const off = read();
  el.focus({ preventScroll: true });
  let rings = 0;
  let hint = false;
  const bad = [];
  const kinds = [];
  on.forEach((a, i) => {
    const b = off[i];
    if (a.o && JSON.stringify(a.o) !== JSON.stringify(b.o)) {
      rings++;
      kinds.push(`${i ? 'parent ' : ''}outline ${a.o.w}px`);
      if (Math.abs(a.o.w - 2) > 0.1) bad.push(`ring is ${a.o.w} px, not 2`);
      const m = a.o.c.match(/\d+(\.\d+)?/g)?.map(Number) || [0, 0, 0];
      const lum = (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255;
      if (lum > 0.3 && (m[3] === undefined || m[3] > 0.5)) bad.push(`ring colour ${a.o.c} is not ink`);
    }
    const seenShadow = a.sh !== 'none' && !/^(\s*,?\s*rgba\([^)]*,\s*0\)[^,]*)+$/.test(a.sh); // a fully clear shadow is no ring
    if (a.sh !== b.sh && seenShadow) { rings++; kinds.push(`${i ? 'parent ' : ''}shadow ${a.sh.slice(0, 40)}`); }
    if (a.bd !== b.bd) { rings++; kinds.push(`${i ? 'parent ' : ''}border ${a.bd}`); }
    if (a.bg !== b.bg || a.col !== b.col || a.td !== b.td) hint = true;
  });
  const r = el.getBoundingClientRect();
  return { sel: sel(el), label: (el.getAttribute('aria-label') || el.innerText || '').trim().slice(0, 30), rings, kinds, hint, bad, shown: r.width > 0 && r.height > 0 };
}

// Check 2b (reach), phones only: the tab bar floats over the page (PHONE-PLAN.md section 8, variation B), so rows pass
// under it while the page scrolls, and that is by design (allow.mjs drops those overlap rows). What must hold instead:
// scrolled to its end, the page's last row sits fully above the bar, so everything can be reached and tapped.
export function REACH() {
  const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const bar = ['#v2-tabs .pt-pt', '#v2-tabs', 'nav.cp-tabs', 'nav.mt-tabs'].map((q) => document.querySelector(q)).find((e) => e && vis(e) && getComputedStyle(e.closest('#v2-tabs') || e).position === 'fixed');
  if (!bar) return [];
  const top = bar.getBoundingClientRect().top;
  if (top < innerHeight / 2) return []; // a bar at the top of the screen is not this case
  const content = document.getElementById('v2-content') || document.querySelector('main') || document.body;
  const own = content.scrollHeight > content.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(content).overflowY);
  const scroller = own ? content : document.scrollingElement;
  const was = scroller.scrollTop;
  scroller.scrollTop = scroller.scrollHeight;
  const inFlow = (e) => {
    for (let p = e; p && p !== content; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.position === 'fixed' || s.position === 'sticky') return false;
      if (p !== e && s.overflowY !== 'visible') return false;
    }
    return true;
  };
  let low = 0;
  let last = null;
  for (const e of content.querySelectorAll('*')) {
    if (bar.contains(e) || e.closest('[hidden], .vh, #v2-tabs, #ax-now, .pt-toast, [role=dialog]')) continue;
    if (!vis(e) || !inFlow(e)) continue;
    const b = e.getBoundingClientRect().bottom;
    if (b > low) { low = b; last = e; }
  }
  scroller.scrollTop = was;
  if (low <= top + 1) return [];
  const sel = (el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${el.classList.length ? `.${[...el.classList].slice(0, 2).join('.')}` : ''}`;
  return [{ check: 'reach', sel: sel(last), detail: `scrolled to the end, the last row ends at ${Math.round(low)} px, under the floating bar (it starts at ${Math.round(top)} px)` }];
}
