// The kit's form fields for applicant and website pages (and the Forms builder preview). Approved in M10 and M13:
// label above, help text under it, "(optional)" instead of stars, checked when the person leaves the field (never
// while typing), the error tied to the field with aria-describedby, a word counter on long answers, the right input
// type, keyboard and autocomplete. Dates use calendar.js. No Admin imports, so guests can load it.
//
//   root.innerHTML = defs.map(fieldHtml).join('');
//   const form = mountFields(root, defs, { today });   form.check() -> errors, form.values() -> { name: value }
import { esc } from '../../static/esc.js';
import { mountDateField } from './calendar.js';
import { selectHtml } from './select.js';
import { countMdWords, mountRichText, richHtml } from './richtext.js';
import { LINK_HINT, LINK_PLACEHOLDER, normaliseLink } from './link.js';

// what the browser and the phone need for each kind of answer
const KINDS = {
  text: { type: 'text' },
  name: { type: 'text', autocomplete: 'name', autocapitalize: 'words' },
  email: { type: 'email', autocomplete: 'email', inputmode: 'email', spellcheck: 'false' },
  tel: { type: 'tel', autocomplete: 'tel', inputmode: 'tel' },
  // type text, not url: people type aisafetyindia.org without https://, and the browser's url type would refuse it
  url: { type: 'text', autocomplete: 'url', inputmode: 'url', spellcheck: 'false', autocapitalize: 'off' },
  number: { type: 'text', inputmode: 'numeric' },
  city: { type: 'text', autocomplete: 'address-level2' },
  date: { type: 'text' },
};

const ids = (d) => ({ help: `${d.id}-help`, err: `${d.id}-err`, count: `${d.id}-count` });

export const countWords = (v) => (String(v ?? '').trim().match(/\S+/g) || []).length;

/** One field's markup. def: { id, name?, label, help?, kind ('text', 'name', 'email', 'tel', 'url', 'number', 'city',
 * 'date', 'long', 'longtext' (rich text: bullets, bold, links; stored as Markdown), 'select', 'radio'), optional?, maxWords?, options? [[value, label]], value?, placeholder? } */
export function fieldHtml(def) {
  const d = { kind: 'text', ...def };
  const { help, err, count } = ids(d);
  const name = esc(d.name || d.id);
  const opt = d.optional ? ' <span class="pt-fopt">(optional)</span>' : '';
  const long = d.kind === 'long' || d.kind === 'longtext';
  const described = [d.help && help, err, long && d.maxWords && count].filter(Boolean).join(' ');
  const aria = `aria-describedby="${described}"${d.optional ? '' : ' aria-required="true"'}`;
  const helpP = d.help ? `<p class="pt-fhelp" id="${help}">${esc(d.help)}</p>` : '';
  const errP = `<p class="pt-ferr" id="${err}" hidden></p>`;
  let control;
  if (d.kind === 'longtext') {
    control = `${richHtml({ id: d.id, name: d.name || d.id, label: d.label, labelledBy: `${d.id}-label`, value: d.value || '', describedBy: described, required: !d.optional, placeholder: d.placeholder, style: d.style })}${d.maxWords ? `<p class="pt-fcount" id="${count}" aria-live="polite">${countMdWords(d.value)} of ${d.maxWords} words</p>` : ''}`;
    return `<div class="pt-field" data-field="${esc(d.id)}"><label class="pt-flabel" id="${esc(d.id)}-label">${esc(d.label)}${opt}</label>${helpP}${control}${errP}</div>`;
  }
  if (d.kind === 'long') {
    control = `<textarea class="pt-finput pt-flong" id="${esc(d.id)}" name="${name}" rows="5" ${aria}>${esc(d.value || '')}</textarea>${d.maxWords ? `<p class="pt-fcount" id="${count}" aria-live="polite">${countWords(d.value)} of ${d.maxWords} words</p>` : ''}`;
  } else if (d.kind === 'select') {
    // the kit menu (select.js), never the browser's list; a city list may take a place of the person's own (custom)
    control = selectHtml({ id: d.id, name: d.name || d.id, cls: 'pt-finput pt-fpick', value: d.value || '', placeholder: d.placeholder || 'Choose one', options: d.options || [], custom: d.custom || null, describedBy: described, required: !d.optional });
  } else if (d.kind === 'radio') {
    return `<fieldset class="pt-field" data-field="${esc(d.id)}" ${aria}><legend class="pt-flabel">${esc(d.label)}${opt}</legend>${helpP}${errP}<div class="pt-fradios">${(d.options || [])
      .map(([v, t], i) => `<label class="pt-fradio"><input type="radio" name="${name}" id="${esc(d.id)}${i ? `-${i}` : ''}" value="${esc(v)}"${v === d.value ? ' checked' : ''}><span>${esc(t)}</span></label>`)
      .join('')}</div></fieldset>`;
  } else {
    const k = KINDS[d.kind] || KINDS.text;
    const attrs = Object.entries(k)
      .map(([a, v]) => `${a}="${v}"`)
      .join(' ');
    control = `<input class="pt-finput" id="${esc(d.id)}" name="${name}" ${attrs} value="${esc(d.value || '')}"${d.placeholder || d.kind === 'url' ? ` placeholder="${esc(d.placeholder || LINK_PLACEHOLDER)}"` : ''} ${aria}>`;
  }
  return `<div class="pt-field" data-field="${esc(d.id)}"><label class="pt-flabel" for="${esc(d.id)}">${esc(d.label)}${opt}</label>${helpP}${control}${errP}</div>`;
}

const lower = (s) => String(s || '').replace(/\?$/, '').toLowerCase();

/** The check for one answer: '' when fine, else a plain sentence that says how to fix it (GOV.UK style). */
export function checkField(def, raw) {
  const d = { kind: 'text', ...def };
  const v = String(raw ?? '').trim();
  if (!v) return d.optional ? '' : d.kind === 'select' || d.kind === 'radio' ? `Choose ${lower(d.label)}` : (/\?\s*$/.test(String(d.label)) ? 'Please answer this question' : `Enter ${/^(your|the|a|an)\s/i.test(String(d.label)) ? '' : 'your '}${lower(d.label)}`);
  if (d.kind === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) return 'Enter an email address like name@example.com';
  if (d.kind === 'url' && !normaliseLink(v).ok) return LINK_HINT;
  if (d.kind === 'tel' && (v.replace(/\D/g, '').length < 8 || /[^\d\s+()-]/.test(v))) return 'Enter a phone number, like +91 98765 43210';
  if (d.kind === 'number') {
    if (!/^\d+$/.test(v)) return 'Enter a whole number';
    if (d.min != null && +v < d.min) return `Enter a number of ${d.min} or more`;
    if (d.max != null && +v > d.max) return `Enter a number of ${d.max} or less`;
  }
  if (d.kind === 'long' && d.maxWords && countWords(v) > d.maxWords) return `Keep it to ${d.maxWords} words. You have ${countWords(v)}`;
  if (d.kind === 'longtext' && d.maxWords && countMdWords(v) > d.maxWords) return `Keep it to ${d.maxWords} words. You have ${countMdWords(v)}`;
  if (d.kind === 'date' && v === 'invalid') return 'Enter a date like 5 Jan 2027, or pick one';
  return '';
}

/** The list of problems at the top of the form after Submit: each links to its field. Focus it after drawing. */
export function errorSummaryHtml(errors) {
  if (!errors.length) return '';
  return `<div class="pt-esum" role="alert" tabindex="-1"><p class="pt-esum-h">There ${errors.length === 1 ? 'is a problem' : `are ${errors.length} problems`}</p><ul>${errors.map((e) => `<li><a href="#${esc(e.id)}">${esc(e.msg)}</a></li>`).join('')}</ul></div>`;
}

/** Wires the fields drawn by fieldHtml under root: checks on leaving a field, the word counter, dates. */
export function mountFields(root, defs, { today = new Date().toISOString().slice(0, 10), onChange = () => {}, doc = globalThis.document, win = globalThis } = {}) {
  const byId = new Map(defs.map((d) => [d.id, { kind: 'text', ...d }]));
  const dates = new Map();
  const rich = new Map();
  const valueOf = (d) => {
    if (d.kind === 'radio') return root.querySelector(`input[name="${CSS.escape(d.name || d.id)}"]:checked`)?.value || '';
    if (d.kind === 'date') {
      const el = root.querySelector(`#${CSS.escape(d.id)}`);
      return el?.getAttribute('aria-invalid') === 'true' ? 'invalid' : dates.get(d.id)?.value || '';
    }
    if (d.kind === 'longtext') return rich.get(d.id)?.value() || '';
    if (d.kind === 'url') {
      const raw = root.querySelector(`#${CSS.escape(d.id)}`)?.value || '';
      const n = normaliseLink(raw);
      return n.ok ? n.url : raw.trim();
    }
    return root.querySelector(`#${CSS.escape(d.id)}`)?.value || '';
  };
  const show = (d, msg) => {
    const box = root.querySelector(`[data-field="${CSS.escape(d.id)}"]`);
    const err = box?.querySelector('.pt-ferr');
    if (!err) return;
    err.textContent = msg;
    err.hidden = !msg;
    box.classList.toggle('pt-fbad', !!msg);
    const input = root.querySelector(`#${CSS.escape(d.id)}`);
    if (input && d.kind !== 'radio') input.toggleAttribute('aria-invalid', !!msg);
  };
  const check = (d) => {
    const msg = checkField(d, valueOf(d));
    show(d, msg);
    return msg;
  };
  for (const d of byId.values()) {
    if (d.kind !== 'date') continue;
    const input = root.querySelector(`#${CSS.escape(d.id)}`);
    if (input) dates.set(d.id, mountDateField(input, { today, chips: d.chips || [], min: d.min || null, max: d.max || null, value: d.value || '', label: d.label, onChange: () => { show(d, ''); onChange(d.id, valueOf(d)); }, doc, win }));
  }
  for (const d of byId.values()) {
    if (d.kind !== 'longtext') continue;
    const box = root.querySelector(`[data-field="${CSS.escape(d.id)}"] .pt-rt`);
    if (box)
      rich.set(d.id, mountRichText(box, {
        doc,
        win,
        onInput: (md) => {
          const field = box.closest('[data-field]');
          if (d.maxWords) {
            const n = countMdWords(md);
            const c = field.querySelector('.pt-fcount');
            if (c) {
              c.textContent = `${n} of ${d.maxWords} words`;
              c.classList.toggle('pt-fover', n > d.maxWords);
            }
          }
          if (field.classList.contains('pt-fbad') && !checkField(d, md)) show(d, '');
          onChange(d.id, md);
        },
      }));
    box.closest('[data-field]')?.querySelector('.pt-flabel')?.addEventListener('click', () => rich.get(d.id)?.focus());
  }
  root.addEventListener('focusout', (e) => {
    const box = e.target.closest?.('[data-field]');
    const d = box && byId.get(box.dataset.field);
    if (!d || box.contains(e.relatedTarget)) return;
    if (d.kind === 'date') return void queueMicrotask(() => check(d)); // the date field checks its own typing first
    if (d.kind === 'url') {
      // quietly show the full address once they leave: aisafetyindia.org becomes https://aisafetyindia.org
      const input = root.querySelector(`#${CSS.escape(d.id)}`);
      const n = normaliseLink(input?.value);
      if (input && n.ok && input.value !== n.url) input.value = n.url;
    }
    check(d);
  });
  root.addEventListener('input', (e) => {
    const box = e.target.closest?.('[data-field]');
    const d = box && byId.get(box.dataset.field);
    if (!d || d.kind === 'longtext') return; // the rich text box reports through its own onInput
    if (d.kind === 'long' && d.maxWords) {
      const n = countWords(e.target.value);
      const c = box.querySelector('.pt-fcount');
      if (c) {
        c.textContent = `${n} of ${d.maxWords} words`;
        c.classList.toggle('pt-fover', n > d.maxWords);
      }
    }
    // once a shown problem is fixed, the message goes; a new problem waits until they leave the field
    if (box.classList.contains('pt-fbad') && !checkField(d, valueOf(d))) show(d, '');
    onChange(d.id, valueOf(d));
  });
  root.addEventListener('change', (e) => {
    const box = e.target.closest?.('[data-field]');
    const d = box && byId.get(box.dataset.field);
    if (d && (d.kind === 'radio' || d.kind === 'select')) check(d);
  });
  return {
    check: () => [...byId.values()].map((d) => ({ id: d.kind === 'radio' ? `${d.id}` : d.id, label: d.label, msg: check(d) })).filter((x) => x.msg),
    values: () => Object.fromEntries([...byId.values()].map((d) => [d.name || d.id, valueOf(d)])),
  };
}
