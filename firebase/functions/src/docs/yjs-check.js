// AISIN Docs: the server check of Yjs content (security review Y3, E2). Rules cannot read a Yjs update, so the server
// owns the compacted state: every update is applied to a copy and kept only if the part still holds exactly our block
// set. Pure: Yjs is passed in (Y), so the module loads without it.
//
// The editor (Tiptap 3 with the Collaboration extension, field 'default') stores one XmlFragment named 'default':
//   nodes   paragraph, heading {level 1 to 3}, bulletList, orderedList {start, type}, listItem
//   marks   bold, italic, link {href http, https or mailto; target, rel, class}
// Anything else (another root type, unknown node or mark, an embed, a bad link, an oversized part) is refused.

export const FIELD = 'default';
// bytes of the compacted state per part (docs/build/DOCS-DATA.md)
export const STATE_CAP = { main: 900000, row: 200000, private: 400000 };
export const TEXT_PREVIEW = 2000;

const BLOCK_CHILDREN = {
  paragraph: 'text',
  heading: 'text',
  bulletList: ['listItem'],
  orderedList: ['listItem'],
  listItem: ['paragraph', 'bulletList', 'orderedList', 'heading'],
};
const TOP = new Set(['paragraph', 'heading', 'bulletList', 'orderedList']);
const MARK_KEY = /^(bold|italic|link)(--[A-Za-z0-9+/=_-]{1,64})?$/;
const LINK_KEYS = new Set(['href', 'target', 'rel', 'class']);
const MAX_DEPTH = 12;
const CONTROL = /[\u0000-\u0020\u007f-\u009f\u200b-\u200f\u2028\u2029\ufeff]/g;

// http, https and mailto only, after removing control and white space characters (review E2)
export function safeHref(href) {
  if (typeof href !== 'string' || href.length > 2048) return false;
  const s = href.replace(CONTROL, '');
  let u;
  try { u = new URL(s); } catch { return false; }
  return ['http:', 'https:', 'mailto:'].includes(u.protocol);
}

function attrsOk(name, attrs) {
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined) continue;
    if (name === 'heading' && k === 'level') { if (![1, 2, 3].includes(Number(v))) return `heading level ${v}`; continue; }
    if (name === 'orderedList' && k === 'start') { if (!Number.isInteger(Number(v)) || Number(v) < 0 || Number(v) > 100000) return 'list start'; continue; }
    if (name === 'orderedList' && k === 'type') { if (typeof v !== 'string' || v.length > 10) return 'list type'; continue; }
    return `attribute ${name}.${String(k).slice(0, 40)}`;
  }
  return null;
}

function textOk(Y, t) {
  if (t._map && t._map.size) {
    for (const [, item] of t._map) if (!item.deleted) return 'attributes on text';
  }
  for (const op of t.toDelta()) {
    if (typeof op.insert !== 'string') return 'an embed in text';
    for (const [k, v] of Object.entries(op.attributes || {})) {
      if (!MARK_KEY.test(k)) return `mark ${String(k).slice(0, 40)}`;
      if (k.startsWith('link')) {
        if (!v || typeof v !== 'object' || !safeHref(v.href)) return 'a link that is not http, https or mailto';
        for (const [lk, lv] of Object.entries(v)) {
          if (!LINK_KEYS.has(lk)) return `link attribute ${String(lk).slice(0, 40)}`;
          if (lv !== null && (typeof lv !== 'string' || lv.length > 2048)) return 'link attribute value';
        }
      } else if (!(v === true || (v && typeof v === 'object' && Object.keys(v).length === 0))) return `mark value ${k}`;
    }
  }
  return null;
}

function elementOk(Y, el, depth, allowed) {
  if (depth > MAX_DEPTH) return 'nesting too deep';
  if (!(el instanceof Y.XmlElement)) return 'not a block';
  const name = el.nodeName;
  if (!allowed.has(name) || !(name in BLOCK_CHILDREN)) return `node ${String(name).slice(0, 40)}`;
  const a = attrsOk(name, el.getAttributes());
  if (a) return a;
  const kids = el.toArray();
  const want = BLOCK_CHILDREN[name];
  for (const k of kids) {
    if (want === 'text') {
      if (!(k instanceof Y.XmlText)) return `${name} holds a block`;
      const e = textOk(Y, k);
      if (e) return e;
    } else {
      const e = elementOk(Y, k, depth + 1, new Set(want));
      if (e) return e;
    }
  }
  return null;
}

// null when the doc holds only our block set under the cap; otherwise the reason, in plain words
export function checkDoc(Y, ydoc, cap) {
  for (const k of ydoc.share.keys()) if (k !== FIELD) return `extra root ${String(k).slice(0, 40)}`;
  let frag;
  try { frag = ydoc.getXmlFragment(FIELD); } catch { return 'root is not a fragment'; }
  if (frag._map && frag._map.size) {
    for (const [, item] of frag._map) if (!item.deleted) return 'keys on the root';
  }
  for (const el of frag.toArray()) {
    const e = elementOk(Y, el, 0, TOP);
    if (e) return e;
  }
  if (Y.encodeStateAsUpdate(ydoc).length > cap) return 'too big';
  return null;
}

// the plain text of the part, for list thumbnails
export function previewText(Y, ydoc, max = TEXT_PREVIEW) {
  const out = [];
  let n = 0;
  const walk = (node) => {
    if (n > max) return;
    if (node instanceof Y.XmlText) {
      const s = node.toDelta().map((op) => (typeof op.insert === 'string' ? op.insert : '')).join('');
      out.push(s);
      n += s.length;
      return;
    }
    if (node instanceof Y.XmlElement && (node.nodeName === 'paragraph' || node.nodeName === 'heading') && out.length) { out.push('\n'); n += 1; }
    for (const k of node.toArray()) walk(k);
  };
  try { walk(ydoc.getXmlFragment(FIELD)); } catch { return ''; }
  return out.join('').replace(/^\n+/, '').slice(0, max);
}

// Yjs holds an update it can not place yet (it builds on content this doc never had) as pending, out of sight
const hasPending = (d) => !!(d.store.pendingStructs || d.store.pendingDs);

// Apply updates in order onto the state, each on a copy first. Returns the new state, the updates kept, the ones
// refused (with their reason) and the ones waiting: an update that builds on a refused one, or on the part from before
// a rebuild, can not join the state (review N3). It is neither merged nor refused: it stays in the log and its writer
// is told. `updates` is [{id, u (Uint8Array), ...}].
export function mergeChecked(Y, state, updates, cap) {
  let good = state && state.length ? new Uint8Array(state) : null;
  let ydoc = new Y.Doc();
  if (good) Y.applyUpdate(ydoc, good);
  const basePending = hasPending(ydoc);
  const kept = [];
  const refused = [];
  const waiting = [];
  for (const up of updates) {
    let reason = null;
    let wait = false;
    try {
      Y.applyUpdate(ydoc, new Uint8Array(up.u));
      wait = !basePending && hasPending(ydoc);
      reason = wait ? null : checkDoc(Y, ydoc, cap);
    } catch (e) {
      reason = 'not a Yjs update';
    }
    if (wait) {
      waiting.push(up);
      ydoc.destroy();
      ydoc = new Y.Doc();
      if (good) Y.applyUpdate(ydoc, good);
    } else if (reason) {
      refused.push({ ...up, reason });
      ydoc.destroy();
      ydoc = new Y.Doc();
      if (good) Y.applyUpdate(ydoc, good);
    } else {
      kept.push(up);
      good = Y.encodeStateAsUpdate(ydoc);
    }
  }
  // a stored state that already fails (should not happen) is reported, never silently kept
  const stateReason = kept.length === 0 && good ? checkDoc(Y, ydoc, cap) : null;
  return { state: good, kept, refused, waiting, text: previewText(Y, ydoc), stateReason, ydoc };
}

// The part's current content in a fresh Y.Doc (review N3): what was deleted, and the history of every edit, is gone,
// so a part that filled up with deleted text has room again. Clients holding the old part must reload.
export function rebuildDoc(Y, ydoc) {
  const fresh = new Y.Doc();
  const nodes = ydoc.getXmlFragment(FIELD).toArray().map((n) => n.clone());
  if (nodes.length) fresh.getXmlFragment(FIELD).insert(0, nodes);
  return fresh;
}

export const REBUILD_AT = 0.8; // rebuild when the state passes 80% of its cap, or an update was refused as too big
export const REBUILD_GAIN = 0.6; // and only if the rebuilt state is at most 60% of the cap; otherwise the part is full

// mergeChecked, then the rebuild when it is due and allowed (canRebuild: the run read every update there was).
// Adds { rebuilt, full, notSavedBy }: notSavedBy names the writers of waiting updates and of updates refused as too
// big, so each one is told their change was not saved.
export function compactChecked(Y, state, updates, cap, { canRebuild = true } = {}) {
  const out = mergeChecked(Y, state, updates, cap);
  const tooBig = out.refused.some((r) => r.reason === 'too big');
  let rebuilt = false;
  let full = false;
  if (out.state && (out.state.length > cap * REBUILD_AT || tooBig)) {
    const fresh = rebuildDoc(Y, out.ydoc);
    const s = Y.encodeStateAsUpdate(fresh);
    if (canRebuild && s.length <= cap * REBUILD_GAIN && !checkDoc(Y, fresh, cap)) {
      out.state = s;
      out.text = previewText(Y, fresh);
      rebuilt = true;
    } else if (s.length > cap * REBUILD_GAIN) full = true;
    fresh.destroy();
  }
  const notSavedBy = [...new Set([...out.waiting, ...out.refused.filter((r) => r.reason === 'too big')].map((u) => u.by).filter(Boolean))];
  out.ydoc.destroy();
  delete out.ydoc;
  return { ...out, rebuilt, full, notSavedBy };
}
