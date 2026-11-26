// The kit's colour picker: one control for every colour choice (owner, 24 Nov 2026; mockups/kit parts.js K.colour, used by
// the approved setup assistant m17-setup round 2). Suggested swatches, then Custom: a saturation and brightness square,
// a hue bar and a hex field that takes #RGB or #RRGGBB, with or without #, typed or pasted. A live readability check:
//
//   mode 'brand'  the main button colour: white text on it must reach 4.5:1, else a darker shade of the same hue is
//                 offered with one click (and Undo)
//   mode 'tag'    a program pill, drawn with the Tonal rule (pill.js) from any hue: light background, thin border,
//                 darker text, text at least 5.7:1 on the background
//
// Our own control, never the browser's colour input. Colours reach the page only as checked #RRGGBB values, set with
// style.setProperty (no style attribute is written from anything a person typed).
//
//   const pick = mountColour(el, { value: '#9B1C2E', mode: 'brand', label: 'Brand colour', onChange: (hex) => ... });
//   pick.value; pick.set('#123B3D');
import { esc } from '../../static/esc.js';
import { showToast } from './toast.js';

/** '#abc', 'abc', '#AABBCC' or 'aabbcc' to '#AABBCC'; anything else null. */
export function parseHex(s) {
  const t = String(s ?? '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(t)) return '#' + t.split('').map((x) => x + x).join('').toUpperCase();
  if (/^[0-9a-f]{6}$/i.test(t)) return '#' + t.toUpperCase();
  return null;
}
const rgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
export const toHex = (r, g, b) => '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('').toUpperCase();
const lin = (c) => {
  c /= 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const lum = (hex) => {
  const [r, g, b] = rgb(hex).map(lin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG contrast ratio of two #RRGGBB colours. */
export const contrastOf = (a, b) => {
  const x = lum(a);
  const y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
/** The ratio as people read it, rounded down so it never claims more than it is: "4.5:1". */
export const ratioText = (a, b) => (Math.floor(contrastOf(a, b) * 10) / 10).toFixed(1) + ':1';

// OKLCH (Bjorn Ottosson's OKLab), so a custom colour follows the same Tonal rule as the named hues of pill.js
export function toOklch(hex) {
  const [r, g, b] = rgb(hex).map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360];
}
const fromLab = (L, Ch, h) => {
  const A = Ch * Math.cos((h * Math.PI) / 180);
  const B = Ch * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
};
const enc = (c) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
/** An OKLCH colour as #RRGGBB; the chroma is lowered until sRGB can show it (lightness and hue never move). */
export function fromOklch(L, Ch, h) {
  let c = Ch;
  let v = fromLab(L, c, h);
  while (c > 0 && v.some((x) => x < -0.0005 || x > 1.0005)) {
    c = Math.max(0, c - 0.002);
    v = fromLab(L, c, h);
  }
  return toHex(...v.map((x) => enc(Math.max(0, Math.min(1, x)))));
}

/** The Tonal pill for any colour (pill.js rule): { bg, bd, fg, ratio }, fg on bg at least 5.7:1. A grey stays grey. */
export function tonalOf(hex) {
  const p = parseHex(hex) || '#5B5B5B';
  const [, ch, h] = toOklch(p);
  const grey = ch < 0.02;
  const bg = fromOklch(0.955, grey ? 0 : 0.028, h);
  const bd = fromOklch(0.86, grey ? 0 : 0.075, h);
  let L = 0.47;
  let fg = fromOklch(L, grey ? 0 : 0.13, h);
  while (contrastOf(fg, bg) < 5.7 && L > 0.2) {
    L -= 0.01;
    fg = fromOklch(L, grey ? 0 : 0.13, h);
  }
  return { bg, bd, fg, ratio: ratioText(fg, bg) };
}

/** The nearest shade of the same hue that keeps white text readable (4.5:1); the colour itself when it already does. */
export function readableOf(hex) {
  const p = parseHex(hex);
  if (!p) return null;
  if (contrastOf('#FFFFFF', p) >= 4.5) return p;
  let [L, ch, h] = toOklch(p);
  let out = p;
  while (contrastOf('#FFFFFF', out) < 4.5 && L > 0.05) {
    L -= 0.01;
    out = fromOklch(L, ch, h);
  }
  return out;
}

const hsvOf = (hex) => {
  const [r, g, b] = rgb(hex).map((v) => v / 255);
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const d = mx - mn;
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, mx ? d / mx : 0, mx];
};
const fromHsv = (h, s, v) => {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return toHex(f(5) * 255, f(3) * 255, f(1) * 255);
};

// the suggested colours. Brand: the main button colours of the approved setup. Tag: the course hues first (website
// brand.css, AGENT-GUIDE rule 12: Technical wine, Governance deep teal, indigo reserved), then the other Tonal hues.
export const BRAND_SWATCHES = Object.freeze([['Crimson', '#9B1C2E'], ['Ink', '#1D1D1F'], ['Indigo', '#3D4FA8'], ['Ocean', '#1F5FA8'], ['Teal', '#167A74'], ['Forest', '#2F6B3A'], ['Saffron', '#A86400'], ['Plum', '#6E3B8C']]);
// a course track never takes blue or violet (course colours, website brand.css): the tag hues without them
export const TRACK_SWATCHES = Object.freeze([['Wine', '#5A1A2A'], ['Deep teal', '#123B3D'], ['Olive', '#2C6B1B'], ['Cyan', '#00657C'], ['Orange', '#874900'], ['Yellow', '#685B00'], ['Grey', '#5B5B5B']]);
export const TAG_SWATCHES = Object.freeze([['Wine', '#5A1A2A'], ['Deep teal', '#123B3D'], ['Indigo', '#1E2042'], ['Olive', '#2C6B1B'], ['Cyan', '#00657C'], ['Orange', '#874900'], ['Yellow', '#685B00'], ['Pink', '#883872'], ['Blue', '#2B58A2'], ['Grey', '#5B5B5B']]);

/** The picker's markup (values are checked hex codes and escaped words; colours are painted by paintColours). */
export function colourHtml({ id, mode = 'brand', label = 'Colour', swatches } = {}) {
  const sw = swatches || (mode === 'tag' ? TAG_SWATCHES : BRAND_SWATCHES);
  const i = esc(id);
  return `<div class="pt-col-sw" role="radiogroup" aria-label="${esc(label)}">${sw
    .map(([n, h]) => `<button type="button" role="radio" class="pt-col-s" data-hex="${esc(parseHex(h) || '')}" data-c="${esc(parseHex(h) || '')}" aria-checked="false" aria-label="${esc(n)}, ${esc(h)}" title="${esc(n)}"><i></i></button>`)
    .join('')}<button type="button" role="radio" class="pt-col-s pt-col-cu" data-custom="1" aria-checked="false" aria-expanded="false" aria-controls="${i}-p" aria-label="Custom colour"><i></i><span>Custom</span></button></div>
<div class="pt-col-p" id="${i}-p" hidden>
<div class="pt-col-sv" tabindex="0" role="slider" aria-label="Saturation and brightness" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i class="pt-col-dot"></i></div>
<input type="range" class="pt-col-hue" min="0" max="359" step="1" aria-label="Hue">
<div class="pt-col-hexrow"><label for="${i}-x">Hex</label><input id="${i}-x" class="pt-finput pt-col-x" type="text" autocomplete="off" spellcheck="false" autocapitalize="off" maxlength="8" aria-describedby="${i}-e"><i class="pt-col-chip"></i></div>
<p class="pt-col-err" id="${i}-e" aria-live="polite"></p>
</div>
<div class="pt-col-out" aria-live="polite"></div>`;
}

/** Sets --c on every element under root that carries a checked hex in data-c. */
export function paintColours(root) {
  for (const el of root.querySelectorAll('[data-c]')) {
    const h = parseHex(el.dataset.c);
    if (h) el.style.setProperty('--c', h);
  }
}
/** Sets a Tonal pill's three colours on an element (a .pt-tag pt-tone). */
export function paintTonal(el, hex) {
  const t = tonalOf(hex);
  el.style.setProperty('--tb', t.bg);
  el.style.setProperty('--tbd', t.bd);
  el.style.setProperty('--tf', t.fg);
  return t;
}

let seq = 0;
/**
 * Draws the picker into el. o: { value, mode, label, sample, swatches, folded, onChange(hex), toast }. Returns { value, set }.
 * folded: only the chosen colour shows; a click on it opens the set, and picking one folds it again (declutter review
 * 25 Nov 2026: thirty swatches on one screen).
 */
export function mountColour(el, o = {}) {
  const id = `pt-col${++seq}`;
  const mode = o.mode === 'tag' ? 'tag' : 'brand';
  const sw = o.swatches || (mode === 'tag' ? TAG_SWATCHES : BRAND_SWATCHES);
  const toast = o.toast || showToast;
  let val = parseHex(o.value) || parseHex(sw[0][1]);
  let hsv = hsvOf(val);
  let open = !sw.some((s) => parseHex(s[1]) === val);
  el.classList.add('pt-col');
  el.dataset.mode = mode;
  el.innerHTML = colourHtml({ id, mode, label: o.label, swatches: sw });
  paintColours(el);
  const foldable = !!o.folded;
  let unfolded = false;
  const fold = () => {
    el.classList.toggle('pt-col-fold', foldable && !unfolded);
    const g = el.querySelector('.pt-col-sw');
    if (foldable) g.setAttribute('aria-expanded', String(unfolded));
  };
  const P = el.querySelector('.pt-col-p');
  const SV = el.querySelector('.pt-col-sv');
  const HUE = el.querySelector('.pt-col-hue');
  const X = el.querySelector('.pt-col-x');
  const E = el.querySelector('.pt-col-err');
  const OUT = el.querySelector('.pt-col-out');
  const CU = el.querySelector('.pt-col-cu');
  // a preview of the colour in use, labelled as one, never a button that looks live (first-run test 25 Nov 2026); the
  // contrast is said in words, no ratio
  const sample = esc(o.sample || (mode === 'tag' ? 'Track' : 'Apply'));
  const out = () => {
    if (mode === 'tag') {
      const t = tonalOf(val);
      OUT.innerHTML = `<span class="pt-col-k">Preview</span><span class="pt-tag pt-tone pt-col-tag" aria-hidden="true">${sample}</span>`;
      paintTonal(OUT.querySelector('.pt-col-tag'), val);
      return;
    }
    const fix = readableOf(val);
    const ok = contrastOf('#FFFFFF', val) >= 4.5;
    OUT.innerHTML = `<span class="pt-col-k">Preview</span><span class="pt-col-btn" data-c="${esc(val)}" aria-hidden="true">${sample}</span><span class="pt-col-num">${ok ? 'White text reads well on it' : ''}</span>${
      ok ? '' : `<div class="pt-col-warn"><span>White text on this colour is hard to read. A slightly darker shade fixes it.</span><button type="button" class="pt-col-fix" data-fix="${esc(fix)}"><i data-c="${esc(fix)}"></i>Use ${esc(fix)}</button></div>`
    }`;
    paintColours(OUT);
  };
  const paint = (from) => {
    el.querySelectorAll('.pt-col-s[data-hex]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.hex === val && !open)));
    CU.setAttribute('aria-checked', String(open));
    CU.setAttribute('aria-expanded', String(open));
    P.hidden = !open;
    if (open) CU.style.setProperty('--c', val);
    else CU.style.removeProperty('--c');
    SV.style.setProperty('--h', `hsl(${Math.round(hsv[0])} 100% 50%)`);
    const dot = SV.querySelector('.pt-col-dot');
    dot.style.left = `${hsv[1] * 100}%`;
    dot.style.top = `${(1 - hsv[2]) * 100}%`;
    dot.style.background = val;
    SV.setAttribute('aria-valuenow', String(Math.round(hsv[1] * 100)));
    SV.setAttribute('aria-valuetext', `Saturation ${Math.round(hsv[1] * 100)} percent, brightness ${Math.round(hsv[2] * 100)} percent`);
    if (from !== 'hue') HUE.value = String(Math.round(hsv[0]));
    if (from !== 'hex') {
      X.value = val;
      E.textContent = '';
      X.removeAttribute('aria-invalid');
    }
    el.querySelector('.pt-col-chip').style.background = val;
    el.dataset.value = val;
    out();
  };
  const set = (hex, from) => {
    val = hex;
    if (from !== 'sv' && from !== 'hue') hsv = hsvOf(hex);
    paint(from);
    if (typeof o.onChange === 'function') o.onChange(val);
  };
  el.addEventListener('click', (e) => {
    const s = e.target.closest('.pt-col-s');
    if (s && foldable && !unfolded) {
      // folded: the one chosen colour opens the set
      unfolded = true;
      fold();
      (el.querySelector('.pt-col-s[aria-checked="true"]') || el.querySelector('.pt-col-s'))?.focus();
      return;
    }
    if (s) {
      if (s.dataset.custom) {
        open = !open || P.hidden;
        paint();
        if (open) X.focus();
      } else {
        open = false;
        set(s.dataset.hex);
        if (foldable) {
          unfolded = false;
          fold();
          el.querySelector('.pt-col-s[aria-checked="true"]')?.focus();
        }
      }
      return;
    }
    const f = e.target.closest('.pt-col-fix');
    if (f) {
      const was = val;
      const to = parseHex(f.dataset.fix);
      if (!to) return;
      set(to);
      toast(`Using ${to}`, { undo: () => set(was) });
    }
  });
  const fromPoint = (ev) => {
    const r = SV.getBoundingClientRect();
    hsv[1] = Math.max(0, Math.min(1, (ev.clientX - r.left) / (r.width || 1)));
    hsv[2] = Math.max(0, Math.min(1, 1 - (ev.clientY - r.top) / (r.height || 1)));
    set(fromHsv(...hsv), 'sv');
  };
  SV.addEventListener('pointerdown', (ev) => {
    SV.setPointerCapture?.(ev.pointerId);
    fromPoint(ev);
    SV.focus();
  });
  SV.addEventListener('pointermove', (ev) => {
    if (SV.hasPointerCapture?.(ev.pointerId)) fromPoint(ev);
  });
  SV.addEventListener('keydown', (ev) => {
    const d = ev.shiftKey ? 0.1 : 0.02;
    const k = ev.key;
    if (k === 'ArrowLeft') hsv[1] -= d;
    else if (k === 'ArrowRight') hsv[1] += d;
    else if (k === 'ArrowUp') hsv[2] += d;
    else if (k === 'ArrowDown') hsv[2] -= d;
    else return;
    ev.preventDefault();
    hsv[1] = Math.max(0, Math.min(1, hsv[1]));
    hsv[2] = Math.max(0, Math.min(1, hsv[2]));
    set(fromHsv(...hsv), 'sv');
  });
  HUE.addEventListener('input', () => {
    hsv[0] = Number(HUE.value);
    set(fromHsv(...hsv), 'hue');
  });
  const tryHex = (final) => {
    const p = parseHex(X.value);
    if (p) {
      E.textContent = '';
      X.removeAttribute('aria-invalid');
      if (p !== val) set(p, 'hex'); // no redraw when nothing changed, so a click on the fix button still lands
      if (final) X.value = p;
      return;
    }
    if (final || X.value.replace(/^#/, '').length >= 6) {
      E.textContent = 'Use 3 or 6 hex digits, like #9B1C2E';
      X.setAttribute('aria-invalid', 'true');
    }
  };
  X.addEventListener('input', () => tryHex(false));
  X.addEventListener('blur', () => tryHex(true));
  X.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      tryHex(true);
    }
  });
  X.addEventListener('paste', (ev) => {
    const t = ev.clipboardData?.getData('text');
    if (t == null) return;
    ev.preventDefault();
    X.value = t.trim().slice(0, 8);
    tryHex(true);
  });
  paint();
  fold();
  return {
    get value() {
      return val;
    },
    set: (h) => {
      const p = parseHex(h);
      if (p) {
        open = !sw.some((s) => parseHex(s[1]) === p);
        set(p);
      }
    },
  };
}
