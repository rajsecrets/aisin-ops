// AISIN Forms on the device. Pure: the storage (localStorage or a fake with getItem, setItem, removeItem) is passed
// in, so node --test covers it. Every read and write is wrapped: a private window or blocked storage still works,
// the copy just does not outlive the tab.
//
//   answerCopy(storage, formId, uid)  the respondent's answers in progress: { version, clientId, answers, savedAt }.
//                                 Keyed by form AND person (uid, or 'anon' when signed out), so on a shared device the next
//                                 person never sees the last person's answers (security review, 24 Nov 2026).
//                                 Kept until the server says Sent (spec: answers kept on the phone until confirmed),
//                                 then cleared. Nothing leaves the phone before Send.
//   draftCopy(storage, formId)    the builder's draft: { base, draft, savedAt } (one key per form, as admin-v2 does)
//   safeStorage(win)              localStorage, or an in-memory stand-in

export const ANSWER_PREFIX = 'aisin.forms.answer.v1.';
export const DRAFT_PREFIX = 'aisin.forms.draft.v1.';

export function safeStorage(win = globalThis) {
  try {
    const s = win.localStorage;
    s.setItem('aisin.probe', '1');
    s.removeItem('aisin.probe');
    return s;
  } catch {
    const m = new Map();
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  }
}
const read = (s, k) => {
  try {
    const raw = s.getItem(k);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};
const write = (s, k, v) => {
  try {
    s.setItem(k, JSON.stringify(v));
    return true;
  } catch {
    return false;
  }
};
const drop = (s, k) => {
  try {
    s.removeItem(k);
  } catch {
    /* blocked storage: nothing to remove */
  }
};

export const answerKey = (formId, uid) => `${ANSWER_PREFIX}${formId}.${uid ? String(uid) : 'anon'}`;

export function answerCopy(storage, formId, uid = null, now = () => Date.now()) {
  const key = answerKey(formId, uid);
  return {
    get: () => read(storage, key),
    /** keep the answers; a new version starts a new copy (answers to old ids are dropped by the server anyway) */
    save: ({ version, clientId, answers }) => write(storage, key, { version, clientId, answers, savedAt: now() }),
    clear: () => drop(storage, key),
  };
}

export function draftCopy(storage, formId, now = () => Date.now()) {
  const key = DRAFT_PREFIX + formId;
  return {
    get: () => read(storage, key),
    save: (base, draft) => write(storage, key, { base, draft, savedAt: now() }),
    clear: () => drop(storage, key),
  };
}
