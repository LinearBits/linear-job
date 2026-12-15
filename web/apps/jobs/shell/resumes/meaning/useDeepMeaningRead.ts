import { useEffect, useState } from 'react';
import {
  inferResumeMeanings,
  type ResumeAiRoute,
  type ResumeMapping,
  type ResumeMeaningInference,
} from '../data/resumesApi';
import type { MeaningAudience } from './semanticMeaning';

/**
 * The Meaning panel's optional AI read. It reads the saved résumé, so
 * `beforeRun` saves pending edits first; a `blockedReason` (a tailored draft
 * open, a guest) stops it; and an edit drops a read made of the older text.
 */
export function useDeepMeaningRead({
  resumeId,
  mapping,
  audience,
  targetRole,
  isGuest,
  aiRoute,
  beforeRun,
  blockedReason,
  onAiNotConfigured,
  onToast,
}: {
  resumeId: string;
  mapping: ResumeMapping;
  audience: MeaningAudience;
  targetRole: string;
  isGuest: boolean;
  aiRoute: ResumeAiRoute | null;
  beforeRun?: (() => Promise<boolean>) | undefined;
  blockedReason?: string | undefined;
  onAiNotConfigured: () => void;
  onToast: (message: string) => void;
}) {
  const [inference, setInference] = useState<ResumeMeaningInference | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setInference(null);
  }, [mapping]);

  const run = async () => {
    if (isGuest) {
      onToast('Sign in and add an AI key in Settings → AI for deep AI inference.');
      return;
    }
    if (blockedReason) {
      onToast(blockedReason);
      return;
    }
    if (aiRoute !== null && (!aiRoute.available || aiRoute.source === 'none')) {
      onAiNotConfigured();
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (beforeRun && !(await beforeRun())) return;
      const res = await inferResumeMeanings(resumeId, {
        audience,
        ...(targetRole.trim() ? { targetRole: targetRole.trim() } : {}),
      });
      if (!res.ok) {
        const lower = res.error.toLowerCase();
        if (lower.includes('key') || lower.includes('not configured')) onAiNotConfigured();
        else setError(res.error);
        return;
      }
      setInference(res.data.inference);
      onToast('The AI read is ready below.');
    } catch {
      setError('Could not reach the AI service — please try again.');
    } finally {
      setBusy(false);
    }
  };

  return { inference, busy, error, run };
}
