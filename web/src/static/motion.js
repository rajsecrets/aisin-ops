/* AI Safety India, motion.js (v1.0, opt-in). Pairs with motion.css. No libraries.
   Load it in <head> WITHOUT defer (it is small): the first line marks <html data-motion="on"> before the
   page paints, so content that waits for a reveal is never shown and then hidden (no flash).
   Without this file (or with <html data-motion="off">) nothing changes: every element is visible.
   Options on <html>: data-motion-header (glass header on scroll, off by default: RULES R45),
   data-motion-count="off" (no count-up: AUDIT 25). */
(function () {
  'use strict';
  var root = document.documentElement;
  if (root.getAttribute('data-motion') === 'off') return;

  /* ---------- state: "on" or "reduce", set at once and kept in step with the system setting ---------- */
  var sys = matchMedia('(prefers-reduced-motion: reduce)'), forced = null;
  function apply() { root.setAttribute('data-motion', (forced !== null ? forced : sys.matches) ? 'reduce' : 'on'); }
  apply();
  if (sys.addEventListener) sys.addEventListener('change', apply); else if (sys.addListener) sys.addListener(apply);
  var reduced = function () { return root.getAttribute('data-motion') === 'reduce'; };

  /* ---------- tokens read by the script (keep in step with motion.css) ---------- */
  var T = { d1: 160, d2: 240, d3: 400, d4: 640, spring: 560, stagger: 50, maxSteps: 6, count: 900 };
  var EASE_OUT = 'cubic-bezier(.16, 1, .3, 1)';
  var SPRING = CSS.supports && CSS.supports('transition-timing-function', 'linear(0, 1)')
    ? 'linear(0, 0.05, 0.158, 0.286, 0.413, 0.527, 0.626, 0.707, 0.774, 0.826, 0.868, 0.9, 0.925, 0.943, 0.958, 0.969, 0.977, 0.983, 0.987, 0.991, 0.993, 0.995, 0.996, 0.997, 1)'
    : 'cubic-bezier(.22, 1, .36, 1)';

  /* ---------- what each pattern targets in the existing markup ---------- */
  var SEL = {
    reveal: '.rv',
    groups: [['.stats.rv', ':scope > div'], ['.accordion.rv', ':scope > details'], ['.week.rv', ':scope > li'],
             ['.partners.rv', '.logos > li'], ['.logos.rv', ':scope > li'], ['[data-reveal-group]', ':scope > *']],
    cards: '.level.tile, .img-card, a.event, .card.hoverable',
    count: '.stats b, [data-count]',
    images: [['.shot', 'img'], ['.feature .cover', 'img'], ['.wk-cover', 'img'], ['.img-card .ph', null], ['[data-reveal-img]', 'img']],
    menus: '.drop, .top .sheet',
    footer: '.footer .fcol',
    details: '.accordion details, .top .sheet details, details[data-motion-height]',
    header: '.top',
    rows: 'table.grid'
  };

  var io = null, seen = new WeakSet();
  var inView = function (el) { var r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; };
  var hasInlineDelay = function (el) { return /--d\s*:/.test(el.getAttribute('style') || ''); };

  /* ---------- 1. scroll reveal (and 3. count-up, 4. images): one IntersectionObserver ---------- */
  function reveal(el, i) {
    if (!hasInlineDelay(el) && i) el.style.setProperty('--d', Math.min(i, T.maxSteps) * T.stagger + 'ms');
    el.classList.add('is-in');
    if (el.matches(SEL.cards)) {
      var wait = T.d4 + (parseFloat(getComputedStyle(el).getPropertyValue('--d')) || 0) + 40;
      setTimeout(function () { el.classList.add('m-done'); }, reduced() ? 0 : wait);
    }
    if (el.classList.contains('m-group')) el.querySelectorAll('[data-m-count]').forEach(function (b) { countUp(b); });
  }
  function onSeen(entries) {
    var k = 0;
    entries.forEach(function (e) {
      if (!e.isIntersecting) return;
      var el = e.target; io.unobserve(el);
      if (el.classList.contains('m-img')) { showImage(el); return; }
      if (el.hasAttribute('data-m-count') && !el.closest('.m-group')) { countUp(el); return; }
      reveal(el, k++);                                  // items that arrive together are staggered 50ms apart
    });
  }

  function prepare(scope, fresh) {
    // groups: the box stays put, its children reveal one by one
    SEL.groups.forEach(function (g) {
      scope.querySelectorAll(g[0]).forEach(function (box) {
        if (box.classList.contains('m-group') || box.classList.contains('is-in')) return;
        box.classList.add('m-group');
        box.querySelectorAll(g[1]).forEach(function (c, i) { c.classList.add('m-item'); c.style.setProperty('--i', Math.min(i, T.maxSteps)); });
      });
    });
    // count-up: the real number stays in the page (read aloud, no JS, final state); the counting copy is hidden from readers
    if (!root.hasAttribute('data-motion-count') || root.getAttribute('data-motion-count') !== 'off') {
      scope.querySelectorAll(SEL.count).forEach(function (b) {
        if (b.hasAttribute('data-m-count') || b.children.length) return;
        var m = (b.getAttribute('data-count') || b.textContent).trim().match(/^(\D*?)(\d[\d,]*)(\D*)$/);
        if (!m) return; var n = parseInt(m[2].replace(/,/g, ''), 10); if (n < 10) return;
        var real = b.textContent;
        b.setAttribute('data-m-count', n); b.setAttribute('data-m-pre', m[1]); b.setAttribute('data-m-suf', m[3]);
        b.innerHTML = '';
        var shown = document.createElement('span'); shown.className = 'm-count'; shown.setAttribute('aria-hidden', 'true'); shown.textContent = real;
        var said = document.createElement('span'); said.className = 'm-count-real'; said.textContent = real;
        b.append(shown, said);
        if (!reduced() && (fresh || b.closest('.rv:not(.is-in)') || !inView(b))) shown.textContent = m[1] + '0' + m[3];
        if (!b.closest('.m-group')) watch(b);
      });
    }
    // images: only ones still below the fold, so nothing already on screen is hidden
    SEL.images.forEach(function (g) {
      scope.querySelectorAll(g[0]).forEach(function (box) {
        if (box.classList.contains('m-img') || (g[1] && !box.querySelector(g[1]))) return;
        if (!fresh && inView(box)) return;              // on screen at start: leave it as painted (added later = not painted yet)
        box.classList.add('m-img'); if (!g[1]) box.classList.add('m-self');
        watch(box);
      });
    });
    // reveals
    scope.querySelectorAll(SEL.reveal).forEach(function (el) { if (!el.classList.contains('is-in') || el.classList.contains('m-group')) watch(el); else markDone(el); });
    if (scope.matches && scope.matches(SEL.reveal)) watch(scope);
  }
  function markDone(el) { if (el.matches(SEL.cards)) el.classList.add('m-done'); }
  function watch(el) { if (seen.has(el)) return; seen.add(el); if (io) io.observe(el); else showNow(el); }
  function showNow(el) { if (el.classList.contains('m-img')) el.classList.add('is-in'); else reveal(el, 0); }

  /* ---------- 3. count-up: driven by a Web Animation, so it pauses, seeks and stops like the rest ---------- */
  function countUp(b) {
    var shown = b.querySelector('.m-count'); if (!shown) return;
    var n = +b.getAttribute('data-m-count'), pre = b.getAttribute('data-m-pre'), suf = b.getAttribute('data-m-suf');
    if (reduced()) { shown.textContent = pre + n + suf; return; }
    var item = b.closest('.m-item'), delay = item ? (+item.style.getPropertyValue('--i') || 0) * T.stagger : 0;
    if (b._m) b._m.cancel();
    var a = b._m = shown.animate([{ opacity: 1 }, { opacity: 1 }], { duration: T.count, delay: delay + 120, easing: EASE_OUT, fill: 'both' });
    (function tick() {
      var p = a.effect.getComputedTiming().progress; if (p == null) p = a.playState === 'finished' ? 1 : 0;
      shown.textContent = pre + Math.round(n * p) + suf;
      if (a.playState !== 'finished' && a.playState !== 'idle') requestAnimationFrame(tick); else shown.textContent = pre + n + suf;
    })();
  }

  /* ---------- 4. images: reveal once the photo has decoded (never fade in an empty frame) ---------- */
  function showImage(box) {
    var img = box.querySelector('img'), done = false;
    var go = function () { if (done) return; done = true; requestAnimationFrame(function () { box.classList.add('is-in'); }); };
    if (!img || (img.complete && img.naturalWidth)) return go();
    img.addEventListener('load', go, { once: true }); img.addEventListener('error', go, { once: true });
    setTimeout(go, 1800);
  }

  /* ---------- 7. menus: open from the trigger's centre; Motion.hide() animates a close ---------- */
  function menus() {
    var mo = new MutationObserver(function (list) {
      list.forEach(function (m) {
        var p = m.target; if (p.hidden) return;
        var trig = p.id && document.querySelector('[aria-controls="' + p.id + '"]'); if (!trig) return;
        var a = trig.getBoundingClientRect(), b = p.getBoundingClientRect();
        p.style.setProperty('--m-ox', Math.round(Math.max(0, Math.min(b.width, a.left + a.width / 2 - b.left))) + 'px');
      });
    });
    document.querySelectorAll(SEL.menus).forEach(function (p) { mo.observe(p, { attributes: true, attributeFilter: ['hidden'] }); });
  }
  function hide(el, then) {
    if (reduced() || !el || el.hidden) { if (el) el.hidden = true; if (then) then(); return; }
    el.classList.add('m-leaving');
    setTimeout(function () { el.hidden = true; el.classList.remove('m-leaving'); if (then) then(); }, T.d1);
  }

  /* ---------- 8. smooth height: footer accordion (phone) and <details>; interruptible mid-way ---------- */
  function animateHeight(el, from, to, opening, done) {
    if (el._mh) el._mh.cancel();
    el.classList.add('m-h'); el.classList.toggle('m-h-in', opening);
    var a = el._mh = el.animate({ height: [from + 'px', to + 'px'] }, { duration: opening ? T.d3 + 80 : T.d3 - 80, easing: opening ? SPRING : 'cubic-bezier(.2, 0, 0, 1)' });
    a.onfinish = function () { el._mh = null; el.classList.remove('m-h', 'm-h-in'); if (done) done(); };
    return a;
  }
  function footer() {
    var mo = new MutationObserver(function (list) {
      list.forEach(function (m) {
        var c = m.target, ul = c.querySelector(':scope > ul'), was = (' ' + (m.oldValue || '') + ' ').indexOf(' open ') > -1, now = c.classList.contains('open');
        if (!ul || was === now || reduced() || !root.classList.contains('fx-acc') || !matchMedia('(max-width: 767px)').matches) return;
        var cur = ul._mh ? ul.getBoundingClientRect().height : (now ? 0 : null);
        if (now) { ul.classList.remove('m-closing'); animateHeight(ul, cur || 0, ul.scrollHeight, true); }
        else { ul.classList.add('m-closing'); var h = cur == null ? ul.scrollHeight : cur; animateHeight(ul, h, 0, false, function () { ul.classList.remove('m-closing'); }); }
      });
    });
    document.querySelectorAll(SEL.footer).forEach(function (c) { mo.observe(c, { attributes: true, attributeFilter: ['class'], attributeOldValue: true }); });
  }
  function details() {
    document.addEventListener('click', function (e) {
      var s = e.target.closest && e.target.closest('summary'); if (!s || reduced()) return;
      var d = s.parentElement; if (!d || d.tagName !== 'DETAILS' || !d.matches(SEL.details) || s !== d.querySelector(':scope > summary')) return;
      e.preventDefault();
      var want = d._want != null ? !d._want : !d.open, from = d.getBoundingClientRect().height;
      d._want = want;
      var closed = s.offsetHeight + (d.offsetHeight - d.clientHeight);
      d.classList.toggle('m-closing-d', !want);
      if (want) { d.open = true; var to = d.scrollHeight + (d.offsetHeight - d.clientHeight); animateHeight(d, from, to, true, function () { d._want = null; }); }
      else animateHeight(d, from, closed, false, function () { d.open = false; d._want = null; d.classList.remove('m-closing-d'); });
    });
  }

  /* ---------- 6. header: glass once scrolled (opt-in) ---------- */
  function header() {
    if (!root.hasAttribute('data-motion-header')) return;
    var top = document.querySelector(SEL.header); if (!top) return;
    var raf = 0, set = function () { raf = 0; top.classList.toggle('m-stuck', scrollY > 12); };
    addEventListener('scroll', function () { if (!raf) raf = requestAnimationFrame(set); }, { passive: true }); set();
  }

  /* ---------- 10. admin rows: status change pops, moved rows slide (FLIP), new rows fade ---------- */
  var rowMemo = {};
  function snap(table) {
    var m = new Map();
    table.querySelectorAll('tbody tr[data-id]').forEach(function (tr) {
      var st = tr.querySelector('.st'); m.set(tr.getAttribute('data-id'), { st: st ? st.className + '|' + st.textContent : '', top: tr.offsetTop, tr: tr });
    });
    return m;
  }
  function rows() {
    var tables = function () { return document.querySelectorAll(SEL.rows); };
    var keyOf = function (t) { var a = t.closest('[id]'); return a ? a.id : 'grid'; };
    tables().forEach(function (t) { rowMemo[keyOf(t)] = snap(t); });
    var pending = false;
    var mo = new MutationObserver(function (list) {
      if (pending || !list.some(function (m) { var t = m.target; return t.closest && t.closest(SEL.rows) && (m.type === 'childList' || (t.classList && t.classList.contains('st'))); })) return;
      pending = true;
      requestAnimationFrame(function () {
        pending = false;
        tables().forEach(function (t) {
          var k = keyOf(t), before = rowMemo[k], now = snap(t); rowMemo[k] = now;
          if (!before || reduced()) return;
          var fresh = [], moved = [];
          now.forEach(function (r, id) { var b = before.get(id); if (!b) fresh.push(r); else { if (b.st !== r.st) flash(r.tr); if (Math.abs(b.top - r.top) > 2) moved.push([r.tr, b.top - r.top]); } });
          if (moved.length && moved.length <= Math.max(6, now.size / 2)) moved.forEach(function (x) {
            x[0].animate({ transform: ['translate3d(0,' + x[1] + 'px,0)', 'none'] }, { duration: T.d3, easing: SPRING });
          });
          if (fresh.length && before.size && fresh.length <= 3) fresh.forEach(function (r) { r.tr.classList.add('m-new'); setTimeout(function () { r.tr.classList.remove('m-new'); }, T.d3 + 40); });
        });
      });
    });
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  }
  function flash(tr) { tr.classList.remove('m-changed'); void tr.offsetWidth; tr.classList.add('m-changed'); setTimeout(function () { tr.classList.remove('m-changed'); }, 1240); }
  function dismiss(toast) { hide(toast, function () { toast.remove(); }); }

  /* ---------- new content (events from Luma, admin lists): prepare it too ---------- */
  function later() {
    var mo = new MutationObserver(function (list) {
      list.forEach(function (m) { m.addedNodes.forEach(function (n) { if (n.nodeType === 1 && !n.closest(SEL.rows)) prepare(n, true); }); });
    });
    mo.observe(document.body, { childList: true, subtree: true });
  }

  /* ---------- start ---------- */
  function init() {
    if ('IntersectionObserver' in window) io = new IntersectionObserver(onSeen, { rootMargin: '0px 0px -8% 0px' });
    prepare(document);
    menus(); footer(); details(); header(); rows(); later();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();

  /* ---------- API (for site.js later, and the demo page) ---------- */
  window.Motion = {
    tokens: T,
    get reduced() { return reduced(); },
    setReduced: function (v) { forced = v; apply(); },           // true / false forces, null follows the system
    prepare: function (scope) { prepare(scope || document, true); },   // hook content added outside the observers
    hide: hide,                                                 // animated close for menus: Motion.hide(panel)
    dismiss: dismiss,                                           // animated toast exit: Motion.dismiss(toast)
    replay: function (scope) {                                  // run a scope's entrances again (demo)
      scope = scope || document;
      var els = scope.querySelectorAll('.rv, .m-img, [data-m-count]');
      els.forEach(function (el) { el.classList.add('m-reset'); el.classList.remove('is-in', 'm-done'); var c = el.querySelector && el.querySelector('.m-count'); if (c && !reduced()) c.textContent = el.getAttribute('data-m-pre') + '0' + el.getAttribute('data-m-suf'); });
      (scope.getAnimations ? scope.getAnimations({ subtree: true }) : []).forEach(function (a) { if (a instanceof CSSAnimation) { a.cancel(); a.play(); } });
      void document.body.offsetWidth;                         // jump to the start state without a transition
      els.forEach(function (el) { el.classList.remove('m-reset'); });
      void document.body.offsetWidth;
      requestAnimationFrame(function () { requestAnimationFrame(function () {
        var k = 0;
        els.forEach(function (el) {
          if (el.classList.contains('m-img')) showImage(el);
          else if (el.hasAttribute('data-m-count')) { if (!el.closest('.m-group')) countUp(el); }
          else reveal(el, el.closest('.m-group') && !el.classList.contains('m-group') ? 0 : k++);
        });
      }); });
    }
  };
})();
