import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { CheckIcon, LayersIcon, Loader2Icon, SparklesIcon, ZapIcon } from 'lucide-react';
import { useToast } from '@linearbits/shared/ui/toast';
import { listApplicationsStrict } from '@jobs/shell/jobs/data/jobsApi';
import type { Application } from '@jobs/lib/types/jobTypes';
import { formatResumeAiError, isOpenAIKeyError } from '../formatResumeAiError';
import { customizeResume, type ResumeVariant, type TokenSavingsStats } from '../data/resumesApi';
import { StudioCard } from '../workspace/ResumeStudioPanels';
import { trackedTarget } from './trackedTarget';

const MAX_BATCH_JOBS = 5;

interface TailorBatchQueueProps {
  resumeId: string;
  aiReady: boolean;
  depth: 'lean' | 'full';
  beforeAi?: (() => Promise<boolean>) | undefined;
  onVariantSaved: (variant: ResumeVariant) => void;
  onTokenSavings: (stats: TokenSavingsStats | undefined, cached: boolean | undefined) => void;
  onConnectAi: () => void;
}

/** Mounted lazily only when the user opens the Batch tailor queue disclosure. */
function TailorBatchQueueBody({
  resumeId,
  aiReady,
  depth,
  beforeAi,
  onVariantSaved,
  onTokenSavings,
  onConnectAi,
}: TailorBatchQueueProps) {
  const runtime = useAppRuntime();
  const { push: toast } = useToast();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{
    done: number;
    total: number;
    freeHits: number;
    savedTokens: number;
  } | null>(null);
  const mountedRef = useRef(true);
  const activeResumeRef = useRef(resumeId);
  activeResumeRef.current = resumeId;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setSelectedIds([]);
    setProgress(null);
  }, [resumeId]);

  const appsQuery = useQuery(
    {
      queryKey: ['resumes', 'batch-tailor-apps', resumeId, searchQuery.trim()],
      queryFn: async () => {
        const page = await listApplicationsStrict({
          limit: 100,
          ...(searchQuery.trim() ? { search: searchQuery.trim() } : {}),
        });
        return page.applications.filter((a) =>
          Boolean(a.jobId || a.capturedDescription?.trim() || a.detailOmitted),
        );
      },
      staleTime: 0,
      gcTime: 0,
    },
    runtime.queryClient,
  );
  const apps: Application[] | null = appsQuery.isPending
    ? null
    : appsQuery.isError
      ? []
      : (appsQuery.data ?? []);
  const loadError = appsQuery.isError
    ? appsQuery.error instanceof Error && appsQuery.error.message
      ? appsQuery.error.message
      : 'Could not load tracked jobs.'
    : '';

  const toggle = (appId: string) => {
    setSelectedIds((prev) =>
      prev.includes(appId)
        ? prev.filter((id) => id !== appId)
        : prev.length >= MAX_BATCH_JOBS
          ? prev
          : [...prev, appId],
    );
  };

  const runBatch = async () => {
    if (running || selectedIds.length === 0) return;
    if (!aiReady) {
      onConnectAi();
      return;
    }
    if (beforeAi && !(await beforeAi())) return;

    const chosen = (apps ?? []).filter((a) => selectedIds.includes(a.id));
    if (chosen.length === 0) return;

    const batchResumeId = resumeId;
    const isStale = () => !mountedRef.current || activeResumeRef.current !== batchResumeId;

    setRunning(true);
    let done = 0;
    let freeHits = 0;
    let savedTokens = 0;
    let savedVariants = 0;
    let firstError = '';
    const completedIds = new Set<string>();
    setProgress({ done: 0, total: chosen.length, freeHits: 0, savedTokens: 0 });

    try {
      for (const app of chosen) {
        if (isStale()) return;
        const job = await trackedTarget(app);
        if (isStale()) return;
        if (!job.description) {
          done += 1;
          firstError ||= `Add a job description for ${app.jobTitle || 'this role'} before tailoring.`;
          setProgress({ done, total: chosen.length, freeHits, savedTokens });
          continue;
        }
        const label = [app.jobTitle, app.jobCompany].filter(Boolean).join(' · ') || 'Tailored role';
        const res = await customizeResume(batchResumeId, {
          focus: app.jobTitle || 'general',
          targetRole: app.jobTitle,
          mode: 'ai',
          depth,
          save: true,
          label,
          ...(job.jobId ? { jobId: job.jobId } : {}),
          jobTitle: app.jobTitle,
          jobCompany: app.jobCompany,
          jobDescription: job.description,
        });
        if (isStale()) return;
        done += 1;
        if (res.ok) {
          if (res.result.variant) {
            onVariantSaved(res.result.variant);
            savedVariants += 1;
            completedIds.add(app.id);
          }
          if (res.result.cached) freeHits += 1;
          savedTokens += res.result.tokenSavings?.savedTokens ?? 0;
          onTokenSavings(res.result.tokenSavings, res.result.cached);
        } else {
          const formatted = formatResumeAiError(res.error);
          if (!firstError) firstError = formatted || 'Could not tailor résumé.';
          if (isOpenAIKeyError(res.error)) {
            setProgress({ done, total: chosen.length, freeHits, savedTokens });
            onConnectAi();
            break;
          }
          if (/up to \d+ saved versions|key|credit|quota|forbidden|unavailable/i.test(res.error)) {
            setProgress({ done, total: chosen.length, freeHits, savedTokens });
            break;
          }
        }
        setProgress({ done, total: chosen.length, freeHits, savedTokens });
      }
      if (isStale()) return;
      if (savedVariants === 0 && firstError) {
        toast(firstError, 'bad');
      } else {
        toast(
          `Batch tailored ${savedVariants}/${chosen.length} variants${
            freeHits > 0 ? ` (${freeHits} free cache reuse)` : ''
          }${firstError ? ` — ${firstError}` : ''}.`,
          firstError ? 'info' : 'good',
        );
      }
      if (completedIds.size > 0) {
        setSelectedIds((prev) => prev.filter((id) => !completedIds.has(id)));
      }
    } catch (err) {
      if (!isStale()) {
        const msg = err instanceof Error && err.message ? err.message : 'Batch tailoring failed.';
        toast(msg, 'bad');
      }
    } finally {
      if (mountedRef.current) setRunning(false);
    }
  };

  if (apps === null) {
    return <p className="text-[12px] text-ink3">Loading tracked jobs…</p>;
  }
  if (loadError) {
    return (
      <div role="alert" className="flex items-center justify-between gap-2 text-[12px] text-bad">
        <span>{loadError}</span>
        <button
          tabIndex={0}
          type="button"
          onClick={() => void appsQuery.refetch()}
          className="shrink-0 rounded border border-bad/30 px-2 py-0.5 text-[12px] font-medium text-ink hover:bg-[var(--jobs-muted-fill)]"
        >
          Retry
        </button>
      </div>
    );
  }
  if (apps.length === 0 && !searchQuery.trim()) {
    return (
      <p className="text-[12px] text-ink3">
        Save roles in Job Search to batch-tailor this résumé while reusing its warm prompt cache.
      </p>
    );
  }

  const needle = searchQuery.trim().toLowerCase();
  const visibleApps = needle
    ? apps.filter((app) => `${app.jobTitle} ${app.jobCompany}`.toLowerCase().includes(needle))
    : apps;
  const visibleIds = new Set(visibleApps.map((app) => app.id));
  const hiddenSelectedCount = selectedIds.filter((id) => !visibleIds.has(id)).length;

  return (
    <div className="space-y-2 text-[12px]">
      <p className="text-[12px] text-ink3">
        Pick up to {MAX_BATCH_JOBS} tracked jobs. Job #1 warms the base-résumé prefix cache; similar
        roles (≥85%) auto-reuse at 0 tokens.
      </p>
      {searchQuery !== '' || apps.length > 6 ? (
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Filter tracked jobs…"
          aria-label="Filter tracked jobs"
          className="w-full rounded border border-edge bg-panel px-2 py-1 text-[12px] text-ink"
        />
      ) : null}
      {hiddenSelectedCount > 0 ? (
        <p role="status" className="text-[12px] font-medium text-warn">
          {hiddenSelectedCount} selected {hiddenSelectedCount === 1 ? 'job is' : 'jobs are'} hidden
          by your filter. Clear the filter to include or deselect{' '}
          {hiddenSelectedCount === 1 ? 'it' : 'them'}.
        </p>
      ) : null}
      <ul className="max-h-48 space-y-1 overflow-y-auto pr-0.5">
        {visibleApps.map((app) => {
          const checked = selectedIds.includes(app.id);
          return (
            <li key={app.id}>
              <button
                tabIndex={running ? -1 : 0}
                type="button"
                aria-pressed={checked}
                disabled={running}
                onClick={() => toggle(app.id)}
                className="flex w-full items-center gap-1.5 rounded border border-edge bg-panel px-2 py-1 text-left transition hover:bg-[var(--jobs-muted-fill)]"
              >
                <span className="grid h-3.5 w-3.5 shrink-0 place-items-center rounded border border-edge bg-surface">
                  {checked ? <CheckIcon className="h-2.5 w-2.5 text-accent" aria-hidden /> : null}
                </span>
                <span className="min-w-0 flex-1 truncate font-medium text-ink">
                  {app.jobTitle || 'Untitled role'}
                </span>
                <span className="shrink-0 truncate text-[12px] text-ink3">{app.jobCompany}</span>
              </button>
            </li>
          );
        })}
        {visibleApps.length === 0 ? (
          <li className="px-2 py-1 text-[12px] text-ink3">
            No tracked jobs match “{searchQuery}”.
          </li>
        ) : null}
      </ul>

      {progress ? (
        <p className="text-[12px] font-medium text-ink2" role="status">
          <LayersIcon className="mr-1 inline h-3 w-3 text-accent" aria-hidden />
          {progress.done}/{progress.total} done
          {progress.freeHits > 0 ? ` · ${progress.freeHits} free reuse` : ''}
          {progress.savedTokens > 0 ? ` · ${progress.savedTokens} tok saved` : ''}
        </p>
      ) : null}

      <button
        tabIndex={0}
        type="button"
        disabled={running || selectedIds.length === 0}
        onClick={() => void runBatch()}
        className="jobs-btn-hue rstudio-mini w-full justify-center"
      >
        {running ? (
          <Loader2Icon className="h-3 w-3 animate-spin" aria-hidden />
        ) : (
          <SparklesIcon className="h-3 w-3" aria-hidden />
        )}
        {running
          ? `Tailoring ${progress?.done ?? 0}/${selectedIds.length}…`
          : `Tailor & save ${selectedIds.length || ''} ${
              selectedIds.length === 1 ? 'variant' : 'variants'
            } (${depth})`}
      </button>
    </div>
  );
}

/**
 * Multi-Job Rapid Tailor Queue: select up to 5 tracked pipeline jobs and
 * sequentially generate & save tailored variants against the SAME base résumé,
 * warming the provider prompt prefix cache on job #1 and auto-reusing >=85%
 * similar tailorings at 0 tokens.
 */
export function TailorBatchQueue(props: TailorBatchQueueProps) {
  return (
    <StudioCard
      title="Batch tailor queue"
      collapsible
      defaultOpen={false}
      summary="Shared prefix"
      aside={
        <span className="inline-flex items-center gap-0.5 text-[12px] font-medium text-good">
          <ZapIcon className="h-2.5 w-2.5" aria-hidden />
          Shared prefix
        </span>
      }
    >
      <TailorBatchQueueBody {...props} />
    </StudioCard>
  );
}
