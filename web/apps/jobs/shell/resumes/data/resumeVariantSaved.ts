import type { ResumeVariant } from './resumesApi';

type Listener = (resumeId: string, variant: ResumeVariant) => void;

const EVENT_NAME = 'linear-jobs:resume-variant-saved';

/**
 * A tailored version was saved outside the studio's Tailor panel (Matches →
 * Tailor, Translate). The panel loads its list once per résumé, so it adds the
 * new version from this signal instead of waiting for a reload.
 */
export function notifyResumeVariantSaved(resumeId: string, variant: ResumeVariant): void {
  if (typeof window === 'undefined' || typeof CustomEvent !== 'function') return;
  window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: { resumeId, variant } }));
}

export function onResumeVariantSaved(listener: Listener): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<{ resumeId: string; variant: ResumeVariant }>).detail;
    if (detail) listener(detail.resumeId, detail.variant);
  };
  window.addEventListener(EVENT_NAME, handler);
  return () => {
    window.removeEventListener(EVENT_NAME, handler);
  };
}
