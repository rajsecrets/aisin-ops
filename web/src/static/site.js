/* AI Safety India, site.js (first extracted from the homepage, now edited by hand: the source of truth) */
(function () {
  const $ = id => document.getElementById(id);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // A URL for CSS url('...'), as cssUrl() in server/events-render.js: http(s) only (anything else gives ''), with quotes,
  // parentheses, backslashes and whitespace percent-encoded so it can never close the url() (THREAT_MODEL.md F12).
  const cssUrl = u => { const s = String(u ?? '').trim(); return /^https?:\/\//i.test(s) ? s.replace(/['"()\\\s]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')) : ''; };
  const LUMA = 'https://luma.com/aisafetyindia';
  const top = $('top'), mb = $('menu-btn'), sheet = $('sheet');

  /* ---------- the sample (?mock=1, never on the live host) stays on every link to another app page ---------- */
  // Without it "Your account", "Me" and the other in-app links would leave the sample and open the sign-in gate.
  const SAMPLE = !/^((www|app)\.)?aisafetyindia\.(org|com)\.?$/i.test(location.hostname) && new URLSearchParams(location.search).get('mock') === '1';
  const keepSample = a => {
    const raw = a && a.getAttribute('href');
    if (!raw || raw.startsWith('#') || a.hasAttribute('download')) return;
    let u; try { u = new URL(raw, location.href); } catch (e) { return; }
    if (u.origin !== location.origin || u.searchParams.get('mock') === '1') return;
    u.searchParams.set('mock', '1'); a.setAttribute('href', u.pathname + u.search + u.hash);
  };
  if (SAMPLE) {
    document.querySelectorAll('a[href]').forEach(keepSample);
    // links drawn later (the cohort pages build theirs after load): fixed the moment they are used
    ['click', 'auxclick', 'pointerdown', 'focusin'].forEach(t => document.addEventListener(t, e => keepSample(e.target.closest && e.target.closest('a[href]')), true));
  }

  /* ---------- nav: compact, hide on read-down, dropdown menus ---------- */
  const drops = [...document.querySelectorAll('.menu button[aria-controls]')];
  const closeAll = except => drops.forEach(b => { if (b !== except) { b.setAttribute('aria-expanded', 'false'); $(b.getAttribute('aria-controls')).hidden = true; } });
  drops.forEach(b => {
    const panel = $(b.getAttribute('aria-controls'));
    b.addEventListener('click', () => { const open = b.getAttribute('aria-expanded') !== 'true'; closeAll(b); b.setAttribute('aria-expanded', open); panel.hidden = !open; top.classList.toggle('open', open); if (open) panel.querySelector('a').focus({ preventScroll: true }); });
    panel.addEventListener('keydown', e => {
      const items = [...panel.querySelectorAll('a')], i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
    });
    // tabbing past the last link (or back before the button) closes the menu, so it never stays open over the page
    b.parentElement.addEventListener('focusout', e => {
      if (b.getAttribute('aria-expanded') !== 'true' || !e.relatedTarget || b.parentElement.contains(e.relatedTarget)) return;
      b.setAttribute('aria-expanded', 'false'); panel.hidden = true; top.classList.remove('open');
    });
  });
  document.addEventListener('click', e => { if (!e.target.closest('.menu')) { closeAll(); top.classList.remove('open'); } });
  addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const openBtn = drops.find(b => b.getAttribute('aria-expanded') === 'true');
    if (openBtn) { closeAll(); top.classList.remove('open'); openBtn.focus(); }
    if (!sheet.hidden) { sheet.hidden = true; syncMe('false'); mb.setAttribute('aria-expanded', 'false'); (mb.getClientRects().length ? mb : $('me') || mb).focus(); }
  });
  // the phone's profile circle opens the same sheet: its aria-expanded follows the sheet, however the sheet closes
  const syncMe = v => { const m = $('me'); if (m && m.hasAttribute('aria-controls')) m.setAttribute('aria-expanded', v); };
  mb.onclick = () => { const open = mb.getAttribute('aria-expanded') !== 'true'; mb.setAttribute('aria-expanded', open); sheet.hidden = !open; top.classList.toggle('open', open); syncMe(String(open)); };
  sheet.addEventListener('click', e => { if (e.target.closest('a')) { mb.setAttribute('aria-expanded', 'false'); sheet.hidden = true; top.classList.remove('open'); syncMe('false'); } });
  // phone: the profile circle is the only header control; it opens the menu sheet, which leads with the account
  const meBtn = $('me'), PHONE = matchMedia('(max-width: 767px)');
  if (meBtn && sheet) {
    const signedIn = meBtn.classList.contains('is-in'), nm = (meBtn.querySelector('.me-nm') || {}).textContent || '';
    const pill = sheet.querySelector('a.btn-secondary[href$="signin"]');
    const row = document.createElement('div'); row.className = 'sheet-me';
    row.innerHTML = signedIn
      ? `<span class="me-av" aria-hidden="true">${meBtn.querySelector('.me-av').innerHTML}</span><span><b>${nm.replace(/[<>&]/g, '')}</b><small>Signed in</small></span>`
      : `<span class="me-av" aria-hidden="true">${meBtn.querySelector('.me-av').innerHTML}</span><span><b>Your account</b><small>Applications, events and your next step</small></span>`;
    sheet.prepend(row);
    if (pill && signedIn) { pill.textContent = 'Your account'; pill.setAttribute('href', '/account'); }
    if (pill && !signedIn) { const up = document.createElement('a'); up.className = 'btn btn-ghost sheet-up'; up.href = '/signup'; up.textContent = 'Create an account'; pill.after(up); }
    meBtn.addEventListener('click', e => { if (!PHONE.matches) return; e.preventDefault(); e.stopPropagation(); mb.onclick(); meBtn.setAttribute('aria-expanded', mb.getAttribute('aria-expanded')); });
    meBtn.setAttribute('aria-controls', 'sheet');
  }


if ($('marquee')) {
  /* ---------- fellows strip: seamless loop, pausable (WCAG 2.2.2) ---------- */
  const mq = $('marquee'), mqTrack = mq.querySelector('.mq-list');
  if (!reduce) { [...mqTrack.children].forEach(li => { const c = li.cloneNode(true); c.setAttribute('aria-hidden', 'true'); mqTrack.appendChild(c); }); }
  const toggleMq = () => mq.classList.toggle('paused');
  mq.addEventListener('click', toggleMq);
  mq.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleMq(); } });

}

    /* ---------- card Details ---------- */
  document.querySelectorAll('.tile .more').forEach(m => { const mi = document.createElement('div'); mi.className = 'mi'; while (m.firstChild) mi.appendChild(m.firstChild); m.appendChild(mi); });
  document.querySelectorAll('.more-btn').forEach(b => b.addEventListener('click', () => {
    const open = b.getAttribute('aria-expanded') !== 'true', m = $(b.getAttribute('aria-controls'));
    b.setAttribute('aria-expanded', open); m.classList.toggle('open', open); m.inert = !open;
  }));

  /* ---------- live logo: "India" in the official languages ---------- */
  (function liveLogo() {
    const WORDS = [{"w": "India", "lang": "en", "f": "\"Libre Baskerville\", Georgia, serif"}, {"w": "इंडिया", "lang": "hi", "f": "\"Noto Serif Devanagari\", serif"}, {"w": "ইন্ডিয়া", "lang": "bn", "f": "\"Noto Serif Bengali\", serif"}, {"w": "ఇండియా", "lang": "te", "f": "\"Noto Serif Telugu\", serif"}, {"w": "इंडिया", "lang": "mr", "f": "\"Noto Serif Devanagari\", serif"}, {"w": "இந்தியா", "lang": "ta", "f": "\"Noto Serif Tamil\", serif"}, {"w": "ઇન્ડિયા", "lang": "gu", "f": "\"Noto Serif Gujarati\", serif"}, {"w": "ಇಂಡಿಯಾ", "lang": "kn", "f": "\"Noto Serif Kannada\", serif"}, {"w": "ഇന്ത്യ", "lang": "ml", "f": "\"Noto Serif Malayalam\", serif"}, {"w": "ଇଣ୍ଡିଆ", "lang": "or", "f": "\"Noto Serif Oriya\", serif"}, {"w": "ਇੰਡੀਆ", "lang": "pa", "f": "\"Noto Serif Gurmukhi\", serif"}, {"w": "ইণ্ডিয়া", "lang": "as", "f": "\"Noto Serif Bengali\", serif"}, {"w": "انڈیا", "lang": "ur", "f": "\"Noto Naskh Arabic\", serif"}, {"w": "भारतम्", "lang": "sa", "f": "\"Noto Serif Devanagari\", serif"}, {"w": "इंडिया", "lang": "ne", "f": "\"Noto Serif Devanagari\", serif"}, {"w": "इंडिया", "lang": "mai", "f": "\"Noto Serif Devanagari\", serif"}, {"w": "इंडिया", "lang": "kok", "f": "\"Noto Serif Devanagari\", serif"}, {"w": "इंडिया", "lang": "doi", "f": "\"Noto Serif Devanagari\", serif"}, {"w": "اِنڈیا", "lang": "ks", "f": "\"Noto Naskh Arabic\", serif"}, {"w": "انڊيا", "lang": "sd", "f": "\"Noto Naskh Arabic\", serif"}, {"w": "इन्डिया", "lang": "brx", "f": "\"Noto Serif Devanagari\", serif"}, {"w": "ᱤᱱᱰᱤᱭᱟ", "lang": "sat", "f": "\"Noto Sans Ol Chiki\", sans-serif"}, {"w": "ꯏꯟꯗꯤꯌꯥ", "lang": "mni", "f": "\"Noto Sans Meetei Mayek\", sans-serif"}];
    const slot = $('ll'), btn = $('ll-pause'), wrap = document.querySelector('.brand-wrap');
    if (reduce || !slot || !btn || !wrap) return;        // reduced motion: "India" stays still (and the pause control is hidden)                                   // reduced motion: "India" stays still
    slot.innerHTML = WORDS.map((d, i) => `<span class="w${i ? '' : ' on'}" lang="${d.lang}" style="font-family:${d.f.replace(/"/g, '&quot;')}">${d.w}</span>`).join('');
    const spans = [...slot.children];
    // reserve the widest word so nothing in the nav moves
    const fit = () => { slot.style.width = Math.ceil(Math.max(...spans.map(sp => sp.scrollWidth))) + 'px'; };
    document.fonts.ready.then(fit); fit();
    // paused stays paused: remembered across pages and visits (WCAG 2.2.2); storage can be blocked, so every access is guarded
    const KEY = 'aisi:logo-paused';
    let i = 0, timer = null, held = false, hovering = false;
    try { localStorage.removeItem(KEY); } catch (e) {}   // 2.0.2: no pause control (owner's call); clear any pause saved by 1.5.2
    const PAUSE = '<rect x="5" y="4" width="5" height="16" rx="1.5"/><rect x="14" y="4" width="5" height="16" rx="1.5"/>', PLAY = '<path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z"/>';
    // one fixed name ("Pause logo animation") with aria-pressed, as the ARIA toggle pattern asks; the tooltip and icon say what a click does
    const paint = () => { btn.setAttribute('aria-pressed', String(held)); btn.title = held ? 'Play logo animation' : 'Pause logo animation';
      btn.querySelector('svg').innerHTML = held ? PLAY : PAUSE; };
    paint();
    const step = () => { const cur = spans[i]; i = (i + 1) % spans.length; const nx = spans[i];
      // 1. the old word leaves (0.6s)
      cur.classList.remove('on'); cur.classList.add('out');
      setTimeout(() => {
        // 2. then the new word arrives (0.75s); the old one is parked below, unseen, for its next turn
        cur.classList.add('reset'); cur.classList.remove('out'); void cur.offsetWidth; cur.classList.remove('reset');
        nx.classList.add('on');
      }, 600); };
    const run = () => { if (!timer && !held && !hovering && !document.hidden) timer = setInterval(step, 4000); };
    const stop = () => { clearInterval(timer); timer = null; };
    wrap.addEventListener('mouseenter', () => { hovering = true; stop(); });
    wrap.addEventListener('mouseleave', () => { hovering = false; run(); });
    wrap.addEventListener('focusin', () => { hovering = true; stop(); });
    wrap.addEventListener('focusout', () => { hovering = false; run(); });
    document.addEventListener('visibilitychange', () => document.hidden ? stop() : run());
    btn.addEventListener('click', () => { held = !held; paint();
      try { held ? localStorage.setItem(KEY, '1') : localStorage.removeItem(KEY); } catch (e) {}
      held ? stop() : run(); });
    setTimeout(run, 2000);
  })();

  /* ---------- reveal ---------- */
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -8% 0px' });
  const watch = r => r.querySelectorAll('.rv:not(.is-in)').forEach(el => io.observe(el)); watch(document);

  /* ---------- events, live from Luma via /api/luma-events (one request per period, shared by every part of the page) ---------- */
  const clean = n => String(n || '').split(/\s+\|\s+/)[0].replace(/\s+[-\u2013]\s+(bangalore|bengaluru|delhi|new delhi|online)$/i, '').trim();
  const kindOf = n => /sprint|hackathon/i.test(n) ? 'Research sprint' : /reading/i.test(n) ? 'Reading group' : /meet ?up/i.test(n) ? 'Meetup' : /cowork/i.test(n) ? 'Coworking' : 'Talk';
  const where = ev => ev.online ? 'Online' : (ev.city === 'Bangalore' ? 'Bengaluru' : ev.city || 'India');
  const fmt = (iso, tz, o) => new Intl.DateTimeFormat('en-IN', { timeZone: tz || 'Asia/Kolkata', ...o }).format(new Date(iso));
  const dayLong = ev => fmt(ev.start, ev.timezone, { weekday: 'long', day: 'numeric', month: 'long' });
  const time = ev => fmt(ev.start, ev.timezone, { hour: 'numeric', minute: '2-digit' });
  const ico = id => `<svg aria-hidden="true"><use href="#${id}"/></svg>`;
  const pageOf = ev => ev.page || ev.url;          // the event's own page (/events/<slug>); Luma when there is none
  // v2.10 (red team C8): a link from event data is https: or a page of ours under /events/; anything else is drawn as
  // text (an <a> with no href). The same two lines in site.js, home.js and hub-meetups.js (test/units.test.mjs).
  const okHref = u => { const s = String(u || '').trim(); return /^https:\/\/[^\s<>"'`\\]+$/i.test(s) || (/^\/events\/[^\s<>"'`\\]*$/.test(s) && !s.includes('..') && !s.includes('//')) ? s : ''; };
  const hrefOf = u => { const s = okHref(u); return s ? `href="${esc(s)}"` : ''; };
  const lumaCache = {};
  let lumaData = null; try { const d = $('luma-data'); if (d) lumaData = JSON.parse(d.textContent); } catch (err) { lumaData = null; }
  function get(period) {
    if (lumaData && lumaData[period]) return Promise.resolve(lumaData[period]);
    return lumaCache[period] || (lumaCache[period] = (async () => {
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 9000);
      try { const r = await fetch(`/api/luma-events?period=${period}`, { signal: ctl.signal }); if (!r.ok) throw new Error(r.status); return (await r.json()).events || []; } finally { clearTimeout(t); }
    })());
  }
if ($('up-panel')) {
  const featureHTML = ev => `<article class="feature rv">
      <a class="cover" ${hrefOf(pageOf(ev))} tabindex="-1" aria-hidden="true">${ev.cover ? `<img src="${esc(ev.cover)}" alt="" loading="lazy" width="800" height="800">` : ''}</a>
      <div><span class="live">${new Date(ev.start) <= new Date() ? 'Happening now' : 'Next event'} · ${esc(kindOf(ev.name))}</span>
        <h3 class="ev-t"><a ${hrefOf(pageOf(ev))}>${esc(clean(ev.name))}</a></h3>
        <div class="date">${esc(dayLong(ev))}</div>
        <div class="info"><span>${ico('clock')}${esc(time(ev))} IST</span><span>${ico('pin')}${esc(where(ev))}</span></div>
        <div class="ctas"><a class="btn btn-primary" ${hrefOf(ev.url)}>RSVP on Luma<svg class="arr" aria-hidden="true"><use href="#arr"/></svg></a></div></div></article>`;
  const weekHTML = list => `<p class="week-k rv">This week · ${list.length} events</p><ol class="week rv">${list.map(ev => `<li class="wk">
      <a class="wk-cover" ${hrefOf(pageOf(ev))} tabindex="-1" aria-hidden="true">${ev.cover ? `<img src="${esc(ev.cover)}" alt="" loading="lazy" width="160" height="160">` : `<svg class="wk-ph" aria-hidden="true"><use href="#clock"/></svg>`}</a>
      <div class="wk-date"><span>${esc(fmt(ev.start, ev.timezone, { month: 'short' }))}</span><b>${esc(fmt(ev.start, ev.timezone, { day: 'numeric' }))}</b><span>${esc(fmt(ev.start, ev.timezone, { weekday: 'long' }))}</span></div>
      <div class="wk-main"><span class="live"><i aria-hidden="true"></i>${new Date(ev.start) <= new Date() ? 'Happening now' : esc(kindOf(ev.name))}</span>
        <h3 class="ev-t"><a ${hrefOf(pageOf(ev))}>${esc(clean(ev.name))}</a></h3>
        <div class="info"><span>${ico('clock')}${esc(time(ev))} IST</span><span>${ico('pin')}${esc(where(ev))}</span></div></div>
      <a class="btn btn-secondary btn-sm wk-go" ${hrefOf(ev.url)}>RSVP<span class="vh"> to ${esc(clean(ev.name))}</span><svg class="arr" aria-hidden="true"><use href="#arr"/></svg></a></li>`).join('')}</ol>`;
  const cardHTML = (ev, i) => `<a class="img-card ev-card rv" style="--d:${i * 70}ms" ${hrefOf(pageOf(ev))}>
      <div class="ph" style="${cssUrl(ev.cover) ? `background-image:url('${esc(cssUrl(ev.cover))}')` : ''}"></div>
      <div class="bd"><span class="meta">${esc(fmt(ev.start, ev.timezone, { weekday: 'short', day: 'numeric', month: 'short' }))} · ${esc(where(ev))}</span><span class="h3">${esc(clean(ev.name))}</span></div></a>`;
  const emptyHTML = (past) => `<div class="ev-empty rv"><h3 class="h2">No upcoming public meetups scheduled right now</h3>
      <p class="lede">New sessions are announced every week on Luma. Subscribe to the calendar and you’ll hear the day one goes up.</p>
      <div class="ctas"><a class="btn btn-primary" href="${LUMA}">Subscribe on Luma<svg class="arr" aria-hidden="true"><use href="#arr"/></svg></a>${past ? '<button class="btn btn-secondary" type="button" data-show="past">See past events</button>' : ''}</div></div>`;
  const errHTML = () => `<div class="ev-empty rv"><h3 class="h2">We couldn’t load events just now</h3><p class="lede">Everything we run is listed on Luma.</p><div class="ctas"><a class="btn btn-secondary" href="${LUMA}">See events on Luma</a></div></div>`;
  function nextChip(ev) {
    const c = $('next'); if (!c || c.dataset.ssr) return; { const h = okHref(pageOf(ev)); if (h) c.href = h; else c.removeAttribute('href'); }
    c.innerHTML = `<span class="when"><small>${esc(fmt(ev.start, ev.timezone, { month: 'short' }))}</small><b>${esc(fmt(ev.start, ev.timezone, { day: 'numeric' }))}</b></span>
      <span class="txt"><span class="k">Next event · ${esc(where(ev))}</span><span class="t">${esc(clean(ev.name))}</span></span><svg class="arr" aria-hidden="true"><use href="#arr"/></svg>`;
    c.setAttribute('aria-label', `Next event: ${clean(ev.name)}, ${dayLong(ev)}, ${where(ev)}`); c.hidden = false;
  }
  const tabs = [...document.querySelectorAll('#events .tabs button')];
  function show(p) {
    tabs.forEach(b => b.setAttribute('aria-pressed', b.dataset.p === p));
    $('up-panel').hidden = p !== 'up'; $('past-panel').hidden = p !== 'past';
    watch($(p === 'up' ? 'up-panel' : 'past-panel'));
  }
  tabs.forEach(b => b.onclick = () => show(b.dataset.p));
  $('up-panel').addEventListener('click', e => { if (e.target.closest('[data-show="past"]')) { show('past'); tabs[1].focus(); } });
  if (!$('up-panel').dataset.ssr) (async () => {
    const preview = new URLSearchParams(location.search).get('events');   // ?events=none | error previews those states
    const [fu, pa] = preview === 'error' ? [{ status: 'rejected' }, { status: 'rejected' }]
      : await Promise.allSettled([preview === 'none' ? Promise.resolve([]) : get('future'), get('past')]);
    const up = $('up-panel'); up.setAttribute('aria-busy', 'false');
    const f = fu.status === 'fulfilled' ? fu.value.filter(e => new Date(e.end || e.start) > new Date()) : null;
    const p = pa.status === 'fulfilled' ? pa.value : [];
    const WEEK = 7 * 24 * 3600 * 1000, now = Date.now();
    const week = f ? f.filter(e => new Date(e.start) - now < WEEK).sort((a, b) => new Date(a.start) - new Date(b.start)) : [];
    up.innerHTML = f === null ? errHTML() : !f.length ? emptyHTML(p.length > 0)
      : week.length >= 2 ? weekHTML(week)          // this week has more than one: list every one of them
      : featureHTML(week[0] || f[0]);              // otherwise: the single next event, featured
    if (f && f.length) { nextChip(f[0]); $('c-up').textContent = f.length; }
    $('past-panel').innerHTML = p.length ? `<div class="ev-grid">${p.slice(0, 6).map(cardHTML).join('')}</div>` : errHTML();
    if (!p.length) { const g = tabs[1].closest('.tabs'); if (g) g.hidden = true; else tabs[1].hidden = true; }   // no past events: no one-option switch
    watch(up);
  })();

}

  if ($('rail')) {
  /* ---------- moments rail ---------- */
  const rail = $('rail'), shots = [...rail.children], count = $('count'), prev = $('prev'), nextb = $('nextb');
  const setEdge = () => rail.style.setProperty('--edge', document.querySelector('.wrap').getBoundingClientRect().left + 'px');  /* first photo starts on the content edge at every width */
  let idx = 0;
  const pos = s => s.offsetLeft - shots[0].offsetLeft;
  function sync() {
    const x = rail.scrollLeft;
    idx = shots.reduce((b, s, k) => Math.abs(pos(s) - x) < Math.abs(pos(shots[b]) - x) ? k : b, 0);
    if (x + rail.clientWidth >= rail.scrollWidth - 4) idx = shots.length - 1;
    count.textContent = `${idx + 1} of ${shots.length}`; prev.disabled = idx === 0; nextb.disabled = idx === shots.length - 1;
  }
  const go = k => rail.scrollTo({ left: pos(shots[Math.max(0, Math.min(shots.length - 1, k))]), behavior: reduce ? 'auto' : 'smooth' });
  prev.onclick = () => go(idx - 1); nextb.onclick = () => go(idx + 1);
  rail.addEventListener('keydown', e => { if (e.key === 'ArrowLeft') { e.preventDefault(); go(idx - 1); } if (e.key === 'ArrowRight') { e.preventDefault(); go(idx + 1); } });
  let raf; rail.addEventListener('scroll', () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(sync); }, { passive: true });
  addEventListener('resize', () => { setEdge(); sync(); }); setEdge(); sync();

}

  if ($('nl')) {
  /* ---------- newsletter (v2.2.1): our server subscribes the address on Substack without leaving the page
     (server/subscribe.js); when Substack wants the reader on its own page, a button opens it with the address filled in
     (a click, so no pop-up blocker stops it) ---------- */
  const form = $('nl'), inp = $('nl-email'), err = $('nl-err'), ok = $('nl-ok'), nlMore = $('nl-more'), nlGo = $('nl-go');
  const nlSend = form.querySelector('button'), nlLabel = nlSend.textContent;
  form.addEventListener('submit', e => {
    e.preventDefault();
    if (nlSend.disabled) return;
    const v = inp.value.trim();
    const msg = !v ? 'Enter your email address.' : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? 'Enter an email address like name@example.com.' : '';
    err.textContent = msg; err.hidden = !msg; inp.setAttribute('aria-invalid', msg ? 'true' : 'false');
    if (msg) { inp.focus(); return; }
    nlSend.disabled = true; nlSend.setAttribute('aria-busy', 'true'); nlSend.textContent = nlSend.dataset.busy;
    fetch('/api/subscribe-token', { cache: 'no-store' }).then(r => r.json())   // a fresh signed token (v2.10), good for 30 minutes
      .then(t => fetch('/api/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: v, token: t.token }) }))
      .then(r => r.json()).catch(() => ({ ok: false }))
      .then(j => {
        form.hidden = true;
        if (j.ok) { ok.hidden = false; ok.focus(); return; }
        nlGo.href = `https://aisafetyindia.substack.com/subscribe?email=${encodeURIComponent(v)}`;
        nlMore.hidden = false; nlMore.focus();
      })
      .finally(() => { nlSend.disabled = false; nlSend.removeAttribute('aria-busy'); nlSend.textContent = nlLabel; });
  });
}

  /* ---------- phone app shell (below 768px; the parts are display: none above): tab bar, tab sheets, small title bar, Up next ---------- */
  const phone = matchMedia('(max-width: 767px)');
  const tb = $('tabbar');
  function openSheet(d, from) {
    if (!d || d.open) return;
    d.showModal(); from.setAttribute('aria-expanded', 'true');
    d.addEventListener('close', () => from.setAttribute('aria-expanded', 'false'), { once: true });
  }
  function closeSheet(d) {
    if (!d.open) return;
    if (reduce) { d.close(); return; }
    d.style.transform = ''; d.classList.add('ts-out');
    setTimeout(() => { d.classList.remove('ts-out'); d.close(); }, 280);
  }
  if (tb) {
    // hides while reading down, comes back on the way up, near the top and at the very end; stays while it holds focus or motion is reduced
    let lastY = scrollY, run = 0, raf = 0;
    const onScroll = () => {
      raf = 0; const y = scrollY, d = y - lastY; lastY = y;
      if (reduce || !phone.matches || tb.contains(document.activeElement)) { tb.classList.remove('tb-hide'); return; }
      run = (d > 0) === (run > 0) ? run + d : d;
      const end = y + innerHeight >= document.documentElement.scrollHeight - 8;
      if (y < 64 || end || run < -32) tb.classList.remove('tb-hide'); else if (run > 32) tb.classList.add('tb-hide');
    };
    addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(onScroll); }, { passive: true });
    tb.addEventListener('focusin', () => tb.classList.remove('tb-hide'));
    // v2.7 (CHANGES.md W1, WCAG 2.4.11): focus that lands behind the bar is scrolled clear (the browser does not scroll
    // to an element that is already on screen, and scroll-padding only helps when it does)
    document.addEventListener('focusin', e => {
      const t = e.target;
      if (!phone.matches || !tb.getClientRects().length || !(t instanceof Element) || tb.contains(t) || t.closest('dialog')) return;
      const r = t.getBoundingClientRect(), clear = tb.getBoundingClientRect().top - 16;
      if (r.bottom > clear && r.top < innerHeight) scrollBy({ top: r.bottom - clear, behavior: reduce ? 'auto' : 'smooth' });
    });
    tb.querySelectorAll('[data-sheet]').forEach(b => b.addEventListener('click', () => openSheet($(b.dataset.sheet), b)));
  }
  document.querySelectorAll('.tsheet').forEach(d => {
    d.addEventListener('click', e => { if (e.target === d) closeSheet(d); });          // tap outside the sheet
    d.addEventListener('cancel', e => { e.preventDefault(); closeSheet(d); });          // Escape
    d.querySelector('.ts-x').addEventListener('click', () => closeSheet(d));
    addEventListener('pagehide', () => { if (d.open) d.close(); });                    // back from the next page: the sheet is not left open
    // drag the top of the sheet down to dismiss it
    const grip = d.querySelector('.ts-top'); let y0 = null, dy = 0;
    grip.addEventListener('pointerdown', e => { if (e.target.closest('button')) return; y0 = e.clientY; dy = 0; grip.setPointerCapture(e.pointerId); d.style.transition = 'none'; });
    grip.addEventListener('pointermove', e => { if (y0 === null) return; dy = Math.max(0, e.clientY - y0); d.style.transform = `translateY(${dy}px)`; });
    const drop = () => { if (y0 === null) return; y0 = null; d.style.transition = ''; if (dy > 80) closeSheet(d); else d.style.transform = ''; };
    grip.addEventListener('pointerup', drop); grip.addEventListener('pointercancel', drop);
  });

  // large title -> small title: once the page's H1 has scrolled away, its short name slides in at the top (pages with a product bar use that)
  const pt = $('ph-title');
  if (pt && !document.querySelector('.p-bar')) {
    const h1 = [...document.querySelectorAll('main h1')].find(h => h.getClientRects().length) || document.querySelector('main h1');
    if (h1) {
      // the page's short name: its H1 (or data-short-title), not the search title, which is too long for the bar (CHANGES.md F11)
      const h1t = h1.dataset.shortTitle || h1.textContent.replace(/\s+/g, ' ').trim();
      pt.firstElementChild.textContent = h1t && h1t.length <= 40 ? h1t : document.title.split(/ · |: /)[0];
      new IntersectionObserver(([e]) => pt.classList.toggle('show', !e.isIntersecting && e.boundingClientRect.top < 0)).observe(h1);
      pt.addEventListener('click', () => scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' }));
    }
  }

  // profile control: the header's inline script draws the signed-in look before paint; this keeps it in step when the person
  // signs in or out later (in another tab: storage event; on this page: the auth layer dispatches aisi:user with { name, initials } or null)
  function setMe(u) {
    const a = $('me'); if (!a) return;
    const n = String((u && u.name) || '').trim();
    a.classList.toggle('is-in', !!u); a.href = u ? '/account' : a.dataset.out || '/signin';
    a.setAttribute('aria-label', u ? (n ? `Your account, ${n}` : 'Your account') : 'Sign in');
    a.querySelector('.me-in').textContent = ''; a.querySelector('.me-nm').textContent = u ? (n.split(/\s+/)[0] || '') : '';
    if (u && u.uid) a.dataset.face = String(u.uid); else delete a.dataset.face;
    drawMeFace();
  }
  // the person's face in the profile circle (and the phone sheet's copy), never initials: the Notionists face from their
  // user id (/cohort/avatar.js, the same drawing as ui/face.js); the plain head and shoulders until it is ready
  function drawMeFace() {
    const a = $('me'); if (!a) return;
    const seed = a.dataset.face || '', avs = document.querySelectorAll('.me-av');
    avs.forEach(av => { const old = av.querySelector('.me-face'); if (old && old.dataset.seed !== seed) old.remove(); });
    if (!seed) return;
    import('/cohort/avatar.js').then(m => m.avatarDataUri(seed)).then(src => {
      if ((a.dataset.face || '') !== seed) return;
      document.querySelectorAll('.me-av').forEach(av => {
        let img = av.querySelector('.me-face');
        if (!img) { img = document.createElement('img'); img.className = 'me-face'; img.alt = ''; img.width = 44; img.height = 44; img.decoding = 'async'; av.appendChild(img); }
        img.dataset.seed = seed; img.src = src;
      });
    }).catch(() => {});
  }
  drawMeFace();
  if ($('me') && !$('me').classList.contains('is-in')) $('me').dataset.out = $('me').getAttribute('href');
  addEventListener('aisi:user', e => setMe(e.detail || null));
  addEventListener('storage', e => { if (e.key === 'aisi:user') { try { setMe(JSON.parse(e.newValue || 'null')); } catch (err) {} } });

  // Home: Up next, the next Luma event under the hero (live; designed empty and error states; ?events=none|error previews them)
  const un = $('upnext');
  if (un) (async () => {
    const card = un.querySelector('.un-card'), preview = new URLSearchParams(location.search).get('events');
    if (card.dataset.ssr) return;                          // filled by the server
    let list = null;
    try { list = preview === 'error' ? null : preview === 'none' ? [] : (await get('future')).filter(e => new Date(e.end || e.start) > new Date()).sort((a, b) => new Date(a.start) - new Date(b.start)); } catch (err) { list = null; }
    const ev = list && list[0], ARR = '<svg class="arr" aria-hidden="true"><use href="#arr"/></svg>';
    const key = (iso, tz) => Date.parse(new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'Asia/Kolkata' }).format(new Date(iso)));
    const when = e => { if (new Date(e.start) <= new Date()) return 'Happening now';
      const n = Math.round((key(e.start, e.timezone) - key(new Date().toISOString(), e.timezone)) / 864e5);
      return n <= 0 ? 'Up next · today' : n === 1 ? 'Up next · tomorrow' : `Up next · in ${n} days`; };
    card.innerHTML = ev ? `<p class="un-k" id="un-k">${esc(when(ev))}</p>
        <div class="un-row"><span class="un-date" aria-hidden="true"><small>${esc(fmt(ev.start, ev.timezone, { month: 'short' }))}</small><b>${esc(fmt(ev.start, ev.timezone, { day: 'numeric' }))}</b></span>
          <div><h2 class="un-t"><a ${hrefOf(pageOf(ev))}>${esc(clean(ev.name))}</a></h2><p class="un-m"><span class="vh">${esc(dayLong(ev))}, </span>${esc(fmt(ev.start, ev.timezone, { weekday: 'long' }))} · ${esc(time(ev))} · ${esc(where(ev))}</p></div></div>
        <a class="btn btn-primary" ${hrefOf(ev.url)}>RSVP on Luma<span class="vh">: ${esc(clean(ev.name))}</span>${ARR}</a>`
      : list ? `<p class="un-k" id="un-k">Up next</p><div><h2 class="un-t">No events on the calendar right now</h2><p class="un-m">New sessions go up on Luma every week.</p></div>
        <a class="btn btn-primary" href="${LUMA}">Subscribe on Luma${ARR}</a>`
      : `<p class="un-k" id="un-k">Up next</p><div><h2 class="un-t">We couldn’t load events just now</h2><p class="un-m">Everything we run is listed on Luma.</p></div>
        <a class="btn btn-secondary" href="${LUMA}">See events on Luma${ARR}</a>`;
    card.setAttribute('aria-busy', 'false');
    if (list === null && $('up-panel')) un.hidden = true;   // the Events section below already says it could not load: say it once
  })();

  /* ---------- Events on phone: map first, the live list in a sheet (grabber + two snap points), Nearby / Online / Hubs ---------- */
  const evs = $('ev-sheet');
  if (evs) {
    const list = $('ev-list'), tabsE = [...evs.querySelectorAll('.ev-seg [role="tab"]')], HUBS = JSON.parse(evs.dataset.hubs);
    const preview = new URLSearchParams(location.search).get('events');
    const CHEV = '<svg class="ev-chev" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>';
    const tile = ev => `<span class="ev-d" aria-hidden="true"><small>${esc(fmt(ev.start, ev.timezone, { month: 'short' }))}</small><b>${esc(fmt(ev.start, ev.timezone, { day: 'numeric' }))}</b></span>`;
    const hubNext = h => (all || []).find(e => !e.online && new RegExp(h.re, 'i').test(`${e.city || ''} ${String(e.name || '').split('|').slice(1).join(' ')}`));
    const row = ev => `<li><a class="ev-row" ${hrefOf(pageOf(ev))}>${tile(ev)}<span class="ev-tx"><b>${esc(clean(ev.name))}</b>
        <small><span class="vh">${esc(dayLong(ev))}, </span>${esc(where(ev))} · ${esc(time(ev))}</small></span>${CHEV}</a></li>`;
    const hubRow = h => { const nx = hubNext(h);
      return `<li><a class="ev-row" href="${esc(h.href)}">${nx ? tile(nx) : `<span class="ev-d" aria-hidden="true"><svg viewBox="0 0 24 24"><use href="#pin"/></svg></span>`}<span class="ev-tx"><b>${esc(h.name)}</b>
        <small>${esc(h.city)} · ${nx ? `Next meetup ${esc(fmt(nx.start, nx.timezone, { weekday: 'short', day: 'numeric', month: 'short' }))}` : 'No meetup on the calendar yet'}</small></span>${CHEV}</a></li>`; };
    let all = null, failed = false, cur = 'near';
    function render() {
      list.setAttribute('aria-labelledby', 'evt-' + cur);
      if (failed) { list.innerHTML = `<div class="ev-none"><b>We couldn’t load events just now</b><span>Everything we run is listed on Luma.</span></div>`; return; }
      const items = cur === 'near' ? all.filter(e => !e.online) : cur === 'online' ? all.filter(e => e.online) : null;
      list.innerHTML = !items ? `<ul class="ev-ul">${HUBS.map(hubRow).join('')}</ul>`
        : items.length ? `<ul class="ev-ul">${items.map(row).join('')}</ul>`
        : `<div class="ev-none"><b>${cur === 'near' ? 'No in-person events on the calendar yet' : 'No online sessions on the calendar yet'}</b><span>New sessions go up on Luma every week.</span></div>`;
    }
    const pick = (b, focus) => { cur = b.dataset.f; tabsE.forEach(x => { const on = x === b; x.setAttribute('aria-selected', on); x.tabIndex = on ? 0 : -1; }); if (focus) b.focus(); if (all || failed) render(); };
    tabsE.forEach((b, i) => { b.onclick = () => pick(b); b.onkeydown = e => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d) { e.preventDefault(); pick(tabsE[(i + d + tabsE.length) % tabsE.length], true); } }; });
    (async () => {
      try { all = preview === 'error' ? null : preview === 'none' ? [] : (await get('future')).filter(e => new Date(e.end || e.start) > new Date()).sort((a, b) => new Date(a.start) - new Date(b.start)); } catch (err) { all = null; }
      failed = !all; list.setAttribute('aria-busy', 'false');
      if (all) {
        const n = { near: all.filter(e => !e.online).length, online: all.filter(e => e.online).length };
        tabsE.forEach(b => { const c = b.querySelector('.count'); if (c && n[b.dataset.f]) c.textContent = n[b.dataset.f]; });
        HUBS.forEach(h => { const a = document.querySelector(`.ev-map a.map-hub[href="${h.href}"]`); if (a && hubNext(h)) a.classList.add('has-ev'); });   // hubs with a meetup coming up: filled dot
      }
      if (!list.dataset.ssr) render();                 // the server drew the first list (Nearby); the tabs redraw it
    })();
    // the grabber: tap to move the sheet between its two snap points (map / list), or drag it
    const grab = evs.querySelector('.grabber'), go = y => scrollTo({ top: y, behavior: reduce ? 'auto' : 'smooth' });
    const upTop = () => Math.round(evs.getBoundingClientRect().top + scrollY);
    let y0 = null, s0 = 0, last = 0, v = 0, t0 = 0, moved = false;
    grab.addEventListener('click', () => { if (moved) return; go(scrollY < upTop() - 8 ? upTop() : 0); });
    grab.addEventListener('pointerdown', e => { y0 = e.clientY; s0 = scrollY; last = 0; v = 0; t0 = e.timeStamp; moved = false; grab.setPointerCapture(e.pointerId); });
    grab.addEventListener('pointermove', e => {
      if (y0 === null) return; const dy = e.clientY - y0; if (Math.abs(dy) > 4) moved = true; if (!moved) return;
      v = (dy - last) / Math.max(1, e.timeStamp - t0); last = dy; t0 = e.timeStamp; scrollTo(0, Math.max(0, s0 - dy));
    });
    const drop = () => { if (y0 === null) return; y0 = null; if (!moved) return; const top = upTop();
      go(v < -0.3 ? top : v > 0.3 ? 0 : scrollY > top / 2 ? top : 0); setTimeout(() => { moved = false; }, 0); };
    grab.addEventListener('pointerup', drop); grab.addEventListener('pointercancel', drop);
  }

  /* ---------- event pages (/events/<slug>): copy link, calendar menu ---------- */
  document.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', async () => {
    // "Link copied" only when it was; otherwise (no clipboard, permission refused) show the link to copy by hand
    const label = b.querySelector('span'); try { await navigator.clipboard.writeText(b.dataset.copy); } catch (err) { window.prompt('Copy this link', b.dataset.copy); return; }
    if (label) { label.textContent = 'Link copied'; setTimeout(() => { label.textContent = 'Copy link'; }, 2400); }
  }));
  const cals = [...document.querySelectorAll('details.cal')];
  if (cals.length) {
    document.addEventListener('click', e => cals.forEach(c => { if (c.open && !c.contains(e.target)) c.open = false; }));
    addEventListener('keydown', e => { if (e.key === 'Escape') cals.forEach(c => { if (c.open) { c.open = false; c.querySelector('summary').focus(); } }); });
  }

  /* ---------- visit count (#9): one beacon per page view. No cookie, no id: the page, the referring site's name, the
     utm_ tags and phone / tablet / desktop. Staff and account pages are not counted. ---------- */
  try {
    const path = location.pathname;
    // the sample (?mock=1) is a review, never a visit: it sends nothing (BASICS-REVIEW 25 Nov, /apply)
    if (navigator.sendBeacon && !new URLSearchParams(location.search).has('mock') && !/^\/(admin|admin-settings|admin-certificates|admin-orgs|account)(\.html)?$|^\/account\/|^\/certificate\//.test(path)) {   // = server/config.js HIT_NO_COUNT
      const q = new URLSearchParams(location.search), w = innerWidth;
      let ref = ''; try { ref = document.referrer ? new URL(document.referrer).hostname : ''; } catch (err) {}
      navigator.sendBeacon('/api/hit', JSON.stringify({ path, ref: ref === location.hostname ? '' : ref,
        utm_source: q.get('utm_source') || '', utm_medium: q.get('utm_medium') || '', utm_campaign: q.get('utm_campaign') || '',
        device: w < 768 ? 'phone' : w < 1024 ? 'tablet' : 'desktop' }));
      // a click on an event's Luma button (RSVP, Join): counted with the event's slug, nothing else
      document.addEventListener('click', e => {
        const a = e.target.closest && e.target.closest('a[href^="https://lu.ma/"], a[href^="https://luma.com/"]'); if (!a) return;
        const own = location.pathname.match(/^\/events\/([a-z0-9-]+)$/), card = a.closest('li, article, .un-card, .feature');
        const link = card && card.querySelector('a[href^="/events/"]');
        const slug = own ? own[1] : link ? link.getAttribute('href').split('/')[2] : a.getAttribute('href').split('/').pop();
        navigator.sendBeacon('/api/hit', JSON.stringify({ path: location.pathname, luma: slug }));
      });
    }
  } catch (err) {}

    if ($('yr')) $('yr').textContent = new Date().getFullYear();
})();

/* deadline swap (v2.7): an element with data-deadline-swap="new words" and data-swap-after="<ISO time with offset>"
   shows the new words from that time on, so an extended deadline goes live without a release. The HTML keeps the old
   words (search engines, no JavaScript). textContent only: the words are never read as HTML. */
(function () {
  const swapDeadlines = (root, now) => { root.querySelectorAll('[data-deadline-swap][data-swap-after]').forEach(el => { const at = Date.parse(el.getAttribute('data-swap-after')); if (at && now >= at) el.textContent = el.getAttribute('data-deadline-swap'); }); };
  try { swapDeadlines(document, Date.now()); } catch (err) {}
})();

/* phone footer accordion (below 768px): buttons with aria-expanded; desktop keeps plain headings */
(function () {
  var d = document.documentElement, mq = matchMedia('(max-width: 767px)');
  var cols = [].slice.call(document.querySelectorAll('.footer .fcol'));
  if (!cols.length) return;
  d.classList.add('fx-acc');
  function sync() { cols.forEach(function (c) { var b = c.querySelector('.fh-b');
    if (mq.matches) { b.tabIndex = 0; b.setAttribute('aria-expanded', c.classList.contains('open')); } else { b.tabIndex = -1; b.removeAttribute('aria-expanded'); } }); }
  cols.forEach(function (c) { c.querySelector('.fh-b').addEventListener('click', function () { if (!mq.matches) return; c.classList.toggle('open'); sync(); }); });
  (mq.addEventListener ? mq.addEventListener('change', sync) : mq.addListener(sync)); sync();
})();
