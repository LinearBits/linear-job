import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import type { ResumeMapping } from '../data/resumesApi';
import {
  EMPTY_TARGET,
  extractTargetKeywords,
  hasTarget,
  keywordCoverage,
  MAX_JOB_DESCRIPTION,
  readTargetJob,
  writeTargetJob,
  type KeywordCoverage,
  type TargetJob,
  type TargetKeyword,
} from './targetJob';

export interface TargetJobState {
  target: TargetJob;
  isSet: boolean;
  keywords: TargetKeyword[];
  coverage: KeywordCoverage;
  update: (patch: Partial<Omit<TargetJob, 'updatedAt'>>) => void;
  clear: () => void;
}

/**
 * The studio's target job for one résumé, remembered on this device, with its
 * keywords and the live coverage of the (deferred) mapping against them.
 */
export function useTargetJob(resumeId: string, mapping: ResumeMapping): TargetJobState {
  const [target, setTarget] = useState<TargetJob>(() => readTargetJob(resumeId) ?? EMPTY_TARGET);

  useEffect(() => {
    setTarget(readTargetJob(resumeId) ?? EMPTY_TARGET);
  }, [resumeId]);

  const update = useCallback(
    (patch: Partial<Omit<TargetJob, 'updatedAt'>>) => {
      setTarget((current) => {
        const next: TargetJob = {
          ...current,
          ...patch,
          description: (patch.description ?? current.description).slice(0, MAX_JOB_DESCRIPTION),
          updatedAt: new Date().toISOString(),
        };
        writeTargetJob(resumeId, next);
        return next;
      });
    },
    [resumeId],
  );

  const clear = useCallback(() => {
    writeTargetJob(resumeId, null);
    setTarget(EMPTY_TARGET);
  }, [resumeId]);

  const keywordSource = `${target.role}\n${target.description}`;
  const keywords = useMemo(
    () => (target.description.trim() ? extractTargetKeywords(keywordSource) : []),
    [keywordSource, target.description],
  );
  const deferred = useDeferredValue(mapping);
  const coverage = useMemo(() => keywordCoverage(deferred, keywords), [deferred, keywords]);

  return { target, isSet: hasTarget(target), keywords, coverage, update, clear };
}
