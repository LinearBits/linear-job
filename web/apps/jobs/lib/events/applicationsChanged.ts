/**
 * A tracker write happened somewhere in Jobs — a save from search, the review
 * queue, résumé matches, a pasted URL, or the guest store. Chrome that
 * summarises the tracker (the nav badge) re-reads its counts on this signal
 * instead of waiting for the next Pipeline visit.
 */
const APPLICATIONS_CHANGED_EVENT = 'linear-pad:jobs:applications-changed';

export function notifyApplicationsChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(APPLICATIONS_CHANGED_EVENT));
}

export function onApplicationsChanged(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  window.addEventListener(APPLICATIONS_CHANGED_EVENT, listener);
  return () => window.removeEventListener(APPLICATIONS_CHANGED_EVENT, listener);
}
