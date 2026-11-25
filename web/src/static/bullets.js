/* Auto-bullets for long answers (v2.1, docs/design/V2.1_BRIEF.md "Long answers"). Served as /bullets.js, loaded
   deferred on every page with a <textarea data-bullets>. No toolbar: the text stays plain, and "- " is the one stored
   (and shown) marker, so what a person types is what admin and the emails get.
     "* " (or "• ") typed at the start of a line becomes "- "
     Enter on a bullet line starts the next bullet, with the same indent
     Enter on an empty bullet line removes the marker and ends the list
   Edits go through execCommand('insertText') so Ctrl+Z undoes them; where that is missing, setRangeText plus an input
   event, so word counters and drafts still update. Nothing runs while an IME is composing. With JavaScript off the
   field is a plain textarea. Listeners sit on the document, so fields drawn later (admin, the apply questions) work. */
(function () {
  'use strict';
  var SEL = 'textarea[data-bullets]';
  var BULLET = /^([ \t]*)[-*\u2022] /;     // a bullet line: optional indent, a marker, a space
  var STAR = /^([ \t]*)[*\u2022] $/;       // what was typed so far on this line: "* " or "• "
  var busy = false;

  function field(t) {
    return !!(t && t.matches && t.matches(SEL) && !t.readOnly && !t.disabled);
  }
  function lineStart(v, i) {
    return v.lastIndexOf('\n', i - 1) + 1;
  }
  // replace [s, e) with text, then put the caret at caret (or after the text)
  function put(t, s, e, text, caret) {
    busy = true;
    try {
      if (t.focus) t.focus();
      t.setSelectionRange(s, e);
      var ok = false;
      try {
        if (typeof document.execCommand === 'function') ok = document.execCommand(text ? 'insertText' : 'delete', false, text);
      } catch (x) {
        ok = false;
      }
      if (!ok || t.value.slice(s, s + text.length) !== text) {
        t.setRangeText(text, s, e, 'end');
        t.dispatchEvent(new Event('input', { bubbles: true }));
      }
      if (caret != null) t.setSelectionRange(caret, caret);
    } finally {
      busy = false;
    }
  }

  function onKey(e) {
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229 || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
    var t = e.target;
    if (busy || e.defaultPrevented || !field(t)) return;
    var v = t.value, s = t.selectionStart;
    if (s !== t.selectionEnd) return;
    var a = lineStart(v, s), b = v.indexOf('\n', s);
    if (b < 0) b = v.length;
    var m = BULLET.exec(v.slice(a, b));
    if (!m || s < a + m[0].length) return;           // not a bullet, or the caret is before the marker
    e.preventDefault();
    if (!v.slice(a + m[0].length, b).trim()) put(t, a, b, '');   // an empty bullet: end the list
    else put(t, s, s, '\n' + m[1] + '- ');
  }

  function onInput(e) {
    var t = e.target;
    if (busy || e.isComposing || e.data !== ' ' || (e.inputType && e.inputType !== 'insertText') || !field(t)) return;
    var v = t.value, s = t.selectionStart;
    if (s !== t.selectionEnd) return;
    var a = lineStart(v, s), m = STAR.exec(v.slice(a, s));
    if (m) put(t, a + m[1].length, a + m[1].length + 1, '-', s);
  }

  document.addEventListener('keydown', onKey);
  document.addEventListener('input', onInput);
})();
