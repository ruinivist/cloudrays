/*
 * Document keydown -> one shared check -> card, rating and navigation shortcuts.
 * Hosted pages also contain a note editor, so every handler must ignore typing.
 */

/** Return whether this is a fresh, unmodified key press outside a text field. */
export function isShortcut(event) {
  return !(
    event.target.closest?.("textarea, input, [contenteditable]") ||
    event.repeat ||
    event.isComposing ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  );
}
