import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { BriefcaseIcon, Loader2Icon, SearchIcon } from 'lucide-react';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import { listApplicationsStrict } from '@jobs/shell/jobs/data/jobsApi';
import type { Application } from '@jobs/lib/types/jobTypes';

export const TAILOR_FIELD_CLS =
  'h-8 w-full rounded-lg border border-edge bg-panel px-2.5 text-[length:var(--fs-xs)] text-ink transition focus:border-[color-mix(in_oklab,var(--text)_30%,var(--border))] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]';
export const TAILOR_LABEL_CLS = 'mb-1 block text-[length:var(--fs-xs)] font-medium text-ink3';
/** Missing keywords shown before "+N more": the rest are a tap away. */
export const MISSING_SHOWN = 12;

export function MatchRing({ score, size = 64 }: { score: number; size?: number }) {
  const r = 26;
  const circumference = 2 * Math.PI * r;
  const tone = score >= 70 ? 'var(--good)' : score >= 45 ? 'var(--warn)' : 'var(--bad)';
  return (
    <span className="rstudio-ring" style={{ width: size, height: size }} aria-hidden>
      <svg viewBox="0 0 64 64" className="-rotate-90">
        <circle cx="32" cy="32" r={r} fill="none" stroke="var(--border)" strokeWidth="6" />
        <circle
          cx="32"
          cy="32"
          r={r}
          fill="none"
          stroke={tone}
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={`${(score / 100) * circumference} ${circumference}`}
        />
      </svg>
      <span className="rstudio-ring__value">{score}</span>
    </span>
  );
}

/** Picks the target from a job you already track in the pipeline. */
export function TrackerPicker({ onPick }: { onPick: (app: Application) => Promise<void> }) {
  const runtime = useAppRuntime();
  const [query, setQuery] = useState('');
  const [picking, setPicking] = useState<string | null>(null);

  const appsQuery = useQuery(
    {
      queryKey: ['resumes', 'tracker-picker-apps'],
      queryFn: async () => (await listApplicationsStrict({ limit: 60 })).applications,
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

  const q = query.trim().toLowerCase();
  const shown = (apps ?? []).filter(
    (app) => !q || `${app.jobTitle} ${app.jobCompany}`.toLowerCase().includes(q),
  );

  return (
    <div className="rstudio-picker">
      <label className="rstudio-picker__search">
        <SearchIcon className="h-3.5 w-3.5" aria-hidden />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search tracked jobs"
          aria-label="Search tracked jobs"
          autoFocus
        />
      </label>
      {appsQuery.isError && !appsQuery.isFetching ? (
        <JobsInlineError
          message="Could not load your tracked jobs."
          onRetry={() => void appsQuery.refetch()}
        />
      ) : apps === null || (appsQuery.isError && appsQuery.isFetching) ? (
        <p className="rstudio-picker__empty" role="status">
          <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden /> Loading your pipeline…
        </p>
      ) : shown.length === 0 ? (
        <p className="rstudio-picker__empty">
          {apps.length === 0 ? 'No tracked jobs yet — save one from Job Search.' : 'No match.'}
        </p>
      ) : (
        <ul className="rstudio-picker__list">
          {shown.slice(0, 30).map((app) => (
            <li key={app.id}>
              <button
                tabIndex={0}
                type="button"
                disabled={picking !== null}
                onClick={() => {
                  setPicking(app.id);
                  void onPick(app).finally(() => setPicking(null));
                }}
              >
                <BriefcaseIcon className="h-3.5 w-3.5 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1">
                  <strong className="block truncate">{app.jobTitle || 'Untitled role'}</strong>
                  <span className="block truncate">{app.jobCompany}</span>
                </span>
                {picking === app.id ? (
                  <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
