import { useEffect, useRef, useState } from 'react';
import { getGuestResumeAsApi, isGuestResumeId } from '@jobs/store/guestPersistence';
import {
  getResumeResult,
  listResumeVariants,
  type ResumeMapping,
  type ResumeSummary,
} from '../data/resumesApi';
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
  variantCount: number | null;
}

const MAX_CONCURRENT_INSIGHT_LOADS = 4;

interface LoadedInsightResult {
  ok: boolean;
  insight: ResumeCardInsight;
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

async function loadInsight(summary: ResumeSummary): Promise<LoadedInsightResult> {
  if (isGuestResumeId(summary.id)) {
    const local = getGuestResumeAsApi(summary.id);
    return {
      ok: true,
      insight: {
        ...insightFor(summary.updatedAt, local?.mapping ?? null),
        variantCount: null,
      },
    };
  }
  const [full, variants] = await Promise.all([
    settle(() => getResumeResult(summary.id)),
    settle(() => listResumeVariants(summary.id)),
  ]);
  if (!full?.ok || variants === null) {
    return {
      ok: false,
      insight: {
        ...insightFor(summary.updatedAt, null),
        variantCount: null,
      },
    };
  }
  return {
    ok: true,
    insight: {
      ...insightFor(summary.updatedAt, full.data.mapping),
      variantCount: variants.length,
    },
  };
}

/**
 * What a library card shows beyond its summary row: a thumbnail mapping, the
 * strength score, the role and tailored-version count. Loaded
 * per visible card with bounded concurrency and reloaded when that résumé's
 * `updatedAt` moves or after a transient fetch failure.
 */
export function useResumeCardInsights(
  summaries: readonly ResumeSummary[],
): Readonly<Record<string, ResumeCardInsight>> {
  const [insights, setInsights] = useState<Record<string, ResumeCardInsight>>({});
  // id → version currently queued, in-flight, or successfully loaded.
  const requestedRef = useRef(new Map<string, string>());
  // id → version that finished loading successfully (retained across temporary filtering).
  const loadedRef = useRef(new Map<string, string>());
  const queueRef = useRef<ResumeSummary[]>([]);
  const inFlightRef = useRef(0);
  const mountedRef = useRef(true);
  const generationRef = useRef(0);
  const pumpRef = useRef<() => void>(() => {});

  useEffect(() => {
    mountedRef.current = true;
    generationRef.current += 1;
    inFlightRef.current = 0;
    const requested = requestedRef.current;
    const queue = queueRef;
    return () => {
      mountedRef.current = false;
      generationRef.current += 1;
      inFlightRef.current = 0;
      pumpRef.current = () => {};
      queue.current = [];
      requested.clear();
    };
  }, []);

  useEffect(() => {
    const activeVersions = new Map<string, string>();
    for (const summary of summaries) {
      if (summary.parseStatus !== 'processing') {
        activeVersions.set(summary.id, summary.updatedAt);
      }
    }

    // Drop pending/in-flight markers for cards removed or returned to processing before finishing.
    queueRef.current = queueRef.current.filter(
      (item) => activeVersions.get(item.id) === item.updatedAt,
    );
    for (const [id, version] of requestedRef.current.entries()) {
      if (loadedRef.current.get(id) === version) continue;
      if (activeVersions.get(id) !== version) {
        requestedRef.current.delete(id);
      }
    }

    const pump = () => {
      while (
        mountedRef.current &&
        inFlightRef.current < MAX_CONCURRENT_INSIGHT_LOADS &&
        queueRef.current.length > 0
      ) {
        const next = queueRef.current.shift();
        if (!next) break;
        if (requestedRef.current.get(next.id) !== next.updatedAt) continue;

        const gen = generationRef.current;
        inFlightRef.current += 1;
        void loadInsight(next).then(({ ok, insight }) => {
          if (gen !== generationRef.current || !mountedRef.current) return;
          inFlightRef.current = Math.max(0, inFlightRef.current - 1);
          if (requestedRef.current.get(next.id) === insight.version) {
            if (!ok) {
              requestedRef.current.delete(next.id);
            } else {
              loadedRef.current.set(next.id, insight.version);
              setInsights((prev) => ({ ...prev, [next.id]: insight }));
            }
          }
          pumpRef.current();
        });
      }
    };
    pumpRef.current = pump;

    for (const summary of summaries) {
      if (summary.parseStatus === 'processing') continue;
      if (requestedRef.current.get(summary.id) === summary.updatedAt) continue;
      requestedRef.current.set(summary.id, summary.updatedAt);
      queueRef.current = queueRef.current.filter((item) => item.id !== summary.id);
      queueRef.current.push(summary);
    }

    pump();
  }, [summaries]);

  return insights;
}
