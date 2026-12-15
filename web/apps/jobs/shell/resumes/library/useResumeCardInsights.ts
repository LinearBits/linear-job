import { useEffect, useRef, useState } from 'react';
import { getMatchCount } from '@jobs/shell/jobs/data/jobsApi';
import { getGuestResumeAsApi, isGuestResumeId } from '@jobs/store/guestPersistence';
import {
  getResumeResult,
  listResumeVariants,
  type ResumeMapping,
  type ResumeSummary,
} from '../data/resumesApi';
import { RESUME_MATCH_FLOOR } from '../intel/ResumeMatchesButton';
import { scoreResume } from '../resumeScore';
import { tidyResumeText } from '@/platform/api/resumesApi';

export interface ResumeCardInsight {
  /** The `updatedAt` this insight was computed for; a newer save refetches. */
  version: string;
  mapping: ResumeMapping | null;
  /** Deterministic strength score (0–100), the same meter the editor shows. */
  strength: number | null;
  /** Most recent role on the résumé — the role it currently presents. */
  role: string;
  matchCount: number | null;
  variantCount: number | null;
}

async function settle<T>(work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch {
    return null;
  }
}

function insightFor(version: string, mapping: ResumeMapping | null) {
  return {
    version,
    mapping,
    strength: mapping ? scoreResume(mapping).overallScore : null,
    role: tidyResumeText(mapping?.experience?.[0]?.role),
  };
}

async function loadInsight(summary: ResumeSummary): Promise<ResumeCardInsight> {
  if (isGuestResumeId(summary.id)) {
    const local = getGuestResumeAsApi(summary.id);
    return {
      ...insightFor(summary.updatedAt, local?.mapping ?? null),
      matchCount: null,
      variantCount: null,
    };
  }
  const [full, variants, matches] = await Promise.all([
    settle(() => getResumeResult(summary.id)),
    settle(() => listResumeVariants(summary.id)),
    settle(() => getMatchCount(summary.id, RESUME_MATCH_FLOOR)),
  ]);
  return {
    ...insightFor(summary.updatedAt, full?.ok ? full.data.mapping : null),
    matchCount: matches?.count ?? null,
    variantCount: variants ? variants.length : null,
  };
}

/**
 * What a library card shows beyond its summary row: a thumbnail mapping, the
 * strength score, the role, tailored-version and matching-job counts. Loaded
 * per visible card (the library holds at most a handful of sources) and
 * reloaded only when that résumé's `updatedAt` moves.
 */
export function useResumeCardInsights(
  summaries: readonly ResumeSummary[],
): Readonly<Record<string, ResumeCardInsight>> {
  const [insights, setInsights] = useState<Record<string, ResumeCardInsight>>({});
  // id → the version last requested, so a re-render never refetches and a
  // slow answer for a superseded version is dropped.
  const requestedRef = useRef(new Map<string, string>());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    for (const summary of summaries) {
      if (summary.parseStatus === 'processing') continue;
      if (requestedRef.current.get(summary.id) === summary.updatedAt) continue;
      requestedRef.current.set(summary.id, summary.updatedAt);
      void loadInsight(summary).then((insight) => {
        if (!mountedRef.current) return;
        if (requestedRef.current.get(summary.id) !== insight.version) return;
        setInsights((prev) => ({ ...prev, [summary.id]: insight }));
      });
    }
  }, [summaries]);

  return insights;
}
