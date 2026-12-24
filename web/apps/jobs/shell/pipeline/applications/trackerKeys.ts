export function openModalCount(): number {
  return document.querySelectorAll('[aria-modal="true"]').length;
}

/** A press with no modifier that nothing else has handled. */
export function isPlainKey(event: KeyboardEvent): boolean {
  return !event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.altKey;
}
