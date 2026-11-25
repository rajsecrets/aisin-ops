// A very small DOM for the Docs list tests (there is no jsdom in this project). It knows what docs.view.shared.js h(),
// docs.view.list.js and the list's client use: elements, text nodes, attributes, classes, events, append and replace, a few
// selectors (tag, .class, #id, [attr], [attr=value], descendants, commas), closest, textContent, hidden and showModal.
// Not a test file: docs.list.views.test.mjs and docs.list.sheet.test.mjs import it.

class FNode {}
export class FText extends FNode {
  constructor(text) {
    super();
    this.nodeType = 3;
    this.data = text;
    this.parentNode = null;
  }
  get textContent() {
    return this.data;
  }
}

export class FEl extends FNode {
  constructor(tag, ns = '') {
    super();
    this.nodeType = 1;
    this.tagName = tag.toLowerCase();
    this.ns = ns;
    this.attrs = new Map();
    this.children = [];
    this.parentNode = null;
    this.listeners = {};
    this.dataset = {};
    this.disabled = false;
    this.open = false;
    this.focused = false;
    const self = this;
    this.classList = {
      toggle(c, on) {
        const list = new Set((self.attrs.get('class') || '').split(/\s+/).filter(Boolean));
        const want = on === undefined ? !list.has(c) : !!on;
        if (want) list.add(c);
        else list.delete(c);
        self.attrs.set('class', [...list].join(' '));
      },
      contains: (c) => (self.attrs.get('class') || '').split(/\s+/).includes(c),
    };
  }
  set className(v) {
    this.attrs.set('class', v);
  }
  get className() {
    return this.attrs.get('class') || '';
  }
  set hidden(v) {
    if (v) this.attrs.set('hidden', '');
    else this.attrs.delete('hidden');
  }
  get hidden() {
    return this.attrs.has('hidden');
  }
  setAttribute(k, v) {
    this.attrs.set(k, String(v));
    if (k.startsWith('data-')) this.dataset[k.slice(5).replace(/-(\w)/g, (_, c) => c.toUpperCase())] = String(v);
  }
  getAttribute(k) {
    return this.attrs.has(k) ? this.attrs.get(k) : null;
  }
  hasAttribute(k) {
    return this.attrs.has(k);
  }
  removeAttribute(k) {
    this.attrs.delete(k);
  }
  append(...kids) {
    for (const k of kids) {
      if (k == null) continue;
      const node = k instanceof FNode ? k : new FText(String(k));
      if (node.parentNode) node.parentNode.children = node.parentNode.children.filter((x) => x !== node);
      node.parentNode = this;
      this.children.push(node);
    }
  }
  prepend(...kids) {
    const old = this.children;
    this.children = [];
    this.append(...kids);
    this.children.push(...old);
  }
  before(node) {
    const p = this.parentNode;
    if (!p) return;
    node.parentNode = p;
    p.children.splice(p.children.indexOf(this), 0, node);
  }
  remove() {
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((x) => x !== this);
    this.parentNode = null;
  }
  replaceChildren(...kids) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this.append(...kids);
  }
  replaceWith(n) {
    const p = this.parentNode;
    p.children[p.children.indexOf(this)] = n;
    n.parentNode = p;
    this.parentNode = null;
  }
  get textContent() {
    return this.children.map((c) => c.textContent).join('');
  }
  set textContent(v) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    if (String(v) !== '') this.append(new FText(String(v)));
  }
  addEventListener(type, fn) {
    (this.listeners[type] ||= []).push(fn);
  }
  async dispatch(type, extra = {}) {
    const e = { type, target: extra.target || this, currentTarget: this, preventDefault() { this.prevented = true; }, ...extra };
    for (let n = this; n; n = n.parentNode) for (const fn of n.listeners[type] || []) await fn({ ...e, currentTarget: n });
    return e;
  }
  click() {
    return this.dispatch('click');
  }
  focus() {
    FEl.active = this;
  }
  showModal() {
    this.open = true;
    this.modal = true;
  }
  close() {
    this.open = false;
    this.dispatch('close');
  }
  closest(sel) {
    for (let n = this; n instanceof FEl; n = n.parentNode) if (matches(n, sel)) return n;
    return null;
  }
  querySelectorAll(sel) {
    const out = [];
    const chains = sel.split(',').map((s) => s.trim().split(/\s+/));
    const walk = (n, trail) => {
      for (const c of n.children) {
        if (!(c instanceof FEl)) continue;
        for (const chain of chains) if (matches(c, chain[chain.length - 1]) && ancestorsMatch(c, chain, this)) out.push(c);
        walk(c, trail);
      }
    };
    walk(this, []);
    return out;
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }
  get id() {
    return this.attrs.get('id') || '';
  }
}

function ancestorsMatch(el, chain, root) {
  let i = chain.length - 2;
  for (let n = el.parentNode; i >= 0 && n && n !== root.parentNode; n = n.parentNode) if (n instanceof FEl && matches(n, chain[i])) i--;
  return i < 0;
}

function matches(el, compound) {
  let s = compound;
  const tag = /^[a-z][a-z0-9]*/i.exec(s);
  if (tag) {
    if (el.tagName !== tag[0].toLowerCase()) return false;
    s = s.slice(tag[0].length);
  }
  while (s) {
    let m;
    if ((m = /^\.([\w-]+)/.exec(s))) {
      if (!el.classList.contains(m[1])) return false;
    } else if ((m = /^#([\w-]+)/.exec(s))) {
      if (el.id !== m[1]) return false;
    } else if ((m = /^\[([\w-]+)(?:=("[^"]*"|[^\]]*))?\]/.exec(s))) {
      if (!el.attrs.has(m[1])) return false;
      if (m[2] !== undefined && el.attrs.get(m[1]) !== m[2].replace(/^"|"$/g, '')) return false;
    } else return false;
    s = s.slice(m[0].length);
  }
  return true;
}

/** Installs document, Node and location on globalThis; returns the document. */
export function installDom(search = '') {
  const doc = {
    createElement: (t) => new FEl(t),
    createElementNS: (ns, t) => new FEl(t, ns),
    createTextNode: (t) => new FText(String(t)),
    body: new FEl('body'),
    documentElement: Object.assign(new FEl('html'), { style: {} }),
    getElementById: () => null,
    querySelector: () => null,
  };
  globalThis.document = doc;
  globalThis.Node = FNode;
  globalThis.location = { search, pathname: '/docs', hostname: 'localhost' };
  return doc;
}

/** Every element of a tree, depth first. */
export function all(el) {
  const out = [];
  const walk = (n) => {
    if (!(n instanceof FEl)) return;
    out.push(n);
    n.children.forEach(walk);
  };
  walk(el);
  return out;
}
