// The one sentence for a failed Docs call, chosen by its error code (the same way forms/ui.js plainError does). The
// server's own text, the SDK's text and network text never reach the screen: they can hold code words, ids and paths.
// Pure: no DOM, no import. firestore-log.js puts this on every call's error, docs.sheet.client.js shows it.

export function plainDocError(code, fallback = 'Something went wrong. Try again.') {
  const c = String(code || '').replace(/^functions\//, '');
  if (['unavailable', 'deadline-exceeded', 'offline'].includes(c)) return 'No connection. Try again in a moment.';
  if (c === 'unauthenticated') return 'Sign in first.';
  if (c === 'permission-denied') return 'You do not have access to this.';
  if (c === 'not-found') return 'This doc does not exist.';
  if (c === 'resource-exhausted') return 'Too many tries from here just now. Wait a few minutes and try again.';
  if (c === 'invalid-argument') return 'That could not be saved. Check it and try again.';
  if (c === 'already-exists') return 'That is already there.';
  if (c === 'failed-precondition') return 'This cannot be done right now.';
  return fallback;
}
