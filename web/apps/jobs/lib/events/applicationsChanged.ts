/**
 * A tracker write happened somewhere in Jobs — a save from search, the review
 * queue, résumé matches, a pasted URL, or the guest store. Chrome that
 * summarises the tracker (the nav badge) re-reads its counts on this signal
 * instead of waiting for the next Pipeline visit. `ids`, when known, are the
 * applications that changed (the Companion drops its cached status for them).
 */
const APPLICATIONS_CHANGED_EVENT = 'linear-pad:jobs:applications-changed';

export function notifyApplicationsChanged(ids?: readonly string[]): void {
  if (typeof window === 'undefined') return;
  const known = ids?.filter((id) => typeof id === 'string' && id.length > 0) ?? [];
  window.dispatchEvent(
    new CustomEvent<{ ids: readonly string[] }>(APPLICATIONS_CHANGED_EVENT, {
      detail: { ids: known },
    }),
  );
}

export function onApplicationsChanged(listener: (ids: readonly string[]) => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const handler = (event: Event) => {
    const ids = (event as CustomEvent<{ ids?: readonly string[] } | null>).detail?.ids;
    listener(Array.isArray(ids) ? ids : []);
  };
  window.addEventListener(APPLICATIONS_CHANGED_EVENT, handler);
  return () => window.removeEventListener(APPLICATIONS_CHANGED_EVENT, handler);
}
