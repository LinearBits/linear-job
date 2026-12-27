import { useCallback } from 'react';

type Ranking = {
  phase: 'idle' | 'dirty' | 'ready';
  rows: readonly never[];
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
