import type { ResumeVariant } from './resumesApi';

type Listener = (resumeId: string, variant: ResumeVariant) => void;

/**
 * A tailored version was saved outside the studio's Tailor panel (Matches →
 * Tailor, Translate). The panel loads its list once per résumé, so it adds the
 * new version from this signal instead of waiting for a reload.
 */
const listeners = new Set<Listener>();

export function notifyResumeVariantSaved(resumeId: string, variant: ResumeVariant): void {
  for (const listener of [...listeners]) listener(resumeId, variant);
}

export function onResumeVariantSaved(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
