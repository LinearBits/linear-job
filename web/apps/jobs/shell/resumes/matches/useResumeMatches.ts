import { useCallback } from 'react';
import type { ResumeJobMatchRow } from '@jobs/shell/jobs/data/jobsApi';

type Ranking = {
  phase: 'idle' | 'dirty' | 'loading' | 'ready' | 'connect' | 'error';
  rows: ResumeJobMatchRow[];
  message?: string;
};
export type StudioMatches = Ranking & { rank: () => void };

/**
 * Zero-Crawl résumé match hook: central catalog scoring is retired; users score
 * résumés live against pasted JDs (`POST /api/jobs/ats-score`) or live browser
 * tabs through Job Companion.
 */
export function useResumeMatches(
  _id: string | null,
  _version: string,
  dirty: boolean,
): StudioMatches {
  const rank = useCallback(() => {}, []);
  return {
    phase: dirty ? 'dirty' : 'ready',
    rows: [],
    rank,
  };
}
