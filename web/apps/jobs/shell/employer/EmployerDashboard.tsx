import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRightIcon, PlusIcon, SparklesIcon, UserCheckIcon } from 'lucide-react';
import { openJobsTool } from '@jobs/shell/tools/jobsToolsStore';
import { cn } from '@/lib/utils/cn';
import { Button } from '@linearbits/shared/ui/formControls';
import {
  getEmployerAnalytics,
  listEmployerApplicants,
  listEmployerJobs,
  type ApplicantSummary,
  type EmployerAnalytics,
  type EmployerJob,
  type EmployerOrganization,
} from '@jobs/platform/api/employerApi';
import {
  EmptyState,
  EmployerPageHeader,
  EmployerPanel,
  ErrorState,
  InlineAlert,
  LoadingState,
  Monogram,
  StageDot,
  StatusPill,
  compactError,
  formatEmployerDate,
  isVerified,
  roleTitle,
  statusColor,
  RefreshFailedAlert,
} from './employerUi';
import { buildAttentionItems, stageDistribution } from './employerIntelligence';
import { departmentLabel } from './roleCategories';
import { STAGE_LABELS, applicantId } from './employerCandidatesHelpers';
import { NEW_ROLE } from './EmployerJobs';

import type { EmployerWorkspaceRoute } from './types';

const PRIORITY_LABELS = { high: 'High priority', medium: 'Medium priority', low: 'Low priority' };
const LATEST_APPLICANTS = 5;
const ROLE_ROWS = 8;

/** The funnel covers New → Hired; name the closed stages so totals reconcile with Applicants. */
function closedSummary(analytics: EmployerAnalytics): string {
  const rejected = analytics.stageCounts.rejected ?? 0;
  const withdrawn = analytics.stageCounts.withdrawn ?? 0;
  if (!rejected && !withdrawn) return 'New to Hired';
  return `New to Hired · ${[
    rejected ? `${rejected} rejected` : '',
    withdrawn ? `${withdrawn} withdrawn` : '',
  ]
    .filter(Boolean)
    .join(' · ')} not shown`;
}

function percent(part: number, total: number): number {
  return Math.round((part / Math.max(1, total)) * 100);
}

/**
 * One strip for the whole pipeline: live roles and applicants, then each open
 * stage with its count and share. It replaces a KPI row and a separate
 * "balance" card that repeated the same interview, offer and hire numbers.
 */
function PipelineStrip({
  analytics,
  onRouteChange,
}: {
  analytics: EmployerAnalytics;
  onRouteChange: (route: EmployerWorkspaceRoute) => void;
}) {
  const stages = stageDistribution(analytics);
  const empty = stages.every(({ count }) => count === 0);
  const total = analytics.totalApplicants;
  const cell =
    'jobs-row flex min-w-0 flex-col gap-0.5 bg-panel px-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent';
  return (
    <section aria-labelledby="hiring-pipeline-title" className="jobs-card min-w-0 overflow-hidden">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--jobs-hairline)] px-3.5 py-2">
        <h3
          id="hiring-pipeline-title"
          className="text-sm font-semibold leading-5 tracking-[-0.01em] text-ink"
        >
          Pipeline
        </h3>
        <p className="min-w-[6rem] flex-1 truncate text-[length:var(--fs-xs)] text-ink3">
          {empty
            ? 'No applicants yet. The funnel fills in as candidates apply.'
            : closedSummary(analytics)}
        </p>
        {empty ? null : (
          <p
            data-testid="employer-funnel-conversion"
            className="flex flex-wrap items-center gap-x-3 text-[12px] tabular-nums text-ink3 max-sm:basis-full"
          >
            <span>
              Interview rate:{' '}
              <strong className="text-ink">
                {percent(analytics.interviews + analytics.offers + analytics.hires, total)}%
              </strong>
            </span>
            <span>
              Offer rate:{' '}
              <strong className="text-ink">
                {percent(analytics.offers + analytics.hires, total)}%
              </strong>
            </span>
            <span>
              Hire yield: <strong className="text-ink">{percent(analytics.hires, total)}%</strong>
            </span>
          </p>
        )}
      </div>
      {/* Hairlines come from a 1px gap over the edge colour, so wrapped rows keep whole borders. */}
      <div className="grid grid-cols-2 gap-px bg-[var(--jobs-hairline)] sm:grid-cols-4 lg:grid-cols-7">
        <button tabIndex={0} type="button" className={cell} onClick={() => onRouteChange('jobs')}>
          <span className="text-[12px] font-medium text-ink3">Live roles</span>
          <span className="text-lg font-semibold leading-6 tabular-nums text-ink">
            {analytics.activeJobs}
          </span>
        </button>
        <button
          tabIndex={0}
          type="button"
          className={cell}
          onClick={() => onRouteChange('candidates')}
        >
          <span className="text-[12px] font-medium text-ink3">Applicants</span>
          <span className="text-lg font-semibold leading-6 tabular-nums text-ink">{total}</span>
        </button>
        {stages.map(({ stage, count, share }) => (
          <button
            tabIndex={0}
            key={stage}
            type="button"
            className={cn(cell, 'max-sm:last:col-span-2')}
            aria-label={`${STAGE_LABELS[stage]}: ${count} (${share}%)`}
            onClick={() => onRouteChange('candidates')}
          >
            <span className="flex items-center gap-1.5 text-[12px] font-medium text-ink3">
              <StageDot stage={stage} />
              {STAGE_LABELS[stage]}
            </span>
            <span className="flex items-baseline gap-1.5">
              <span className="text-lg font-semibold leading-6 tabular-nums text-ink">{count}</span>
              {empty ? null : <span className="text-[12px] tabular-nums text-ink3">{share}%</span>}
            </span>
            <span aria-hidden className="mt-0.5 h-0.5 overflow-hidden rounded-full bg-ink3/15">
              <span
                className="block h-full rounded-full bg-ink3/50"
                style={{
                  width: `${share}%`,
                  ...(statusColor(stage) ? { background: statusColor(stage) } : {}),
                }}
              />
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

function RolesPanel({
  jobs,
  error,
  onOpenJobs,
  onOpenRole,
  onReviewCandidates,
  onRetry,
}: {
  jobs: EmployerJob[];
  error: string;
  onOpenJobs: () => void;
  onOpenRole: (jobId: string) => void;
  onReviewCandidates?: ((jobId: string) => void) | undefined;
  onRetry: () => void;
}) {
  const live = jobs.filter((job) => job.status === 'published').length;
  const drafts = jobs.filter((job) => job.status === 'draft').length;
  return (
    <EmployerPanel
      title="Your roles"
      {...(jobs.length
        ? { description: `${live} live · ${drafts} draft${drafts === 1 ? '' : 's'}` }
        : {})}
      action={
        <Button variant="quiet" size="xs" onClick={onOpenJobs}>
          All roles
          <ArrowRightIcon className="size-3.5" aria-hidden />
        </Button>
      }
    >
      {error ? (
        <div className="p-3">
          <ErrorState message={`Roles could not be loaded: ${error}`} onRetry={onRetry} />
        </div>
      ) : jobs.length ? (
        <ul className="divide-y divide-[var(--jobs-hairline)]">
          {jobs.slice(0, ROLE_ROWS).map((job) => (
            <li key={job.id} className="jobs-row flex items-center gap-3 px-3.5 py-2">
              <button
                tabIndex={0}
                type="button"
                onClick={() => onOpenRole(job.id)}
                aria-label={`Edit ${roleTitle(job.title)}`}
                className="min-w-0 flex-1 rounded-theme text-left outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <span
                  title={job.title || undefined}
                  className={cn(
                    'block truncate text-[13px] font-medium',
                    job.title.trim() ? 'text-ink' : 'italic text-ink3',
                  )}
                >
                  {roleTitle(job.title)}
                </span>
                <span className="block truncate text-[length:var(--fs-xs)] text-ink3">
                  {[departmentLabel(job.department), job.location].filter(Boolean).join(' · ') ||
                    'Details not set'}
                </span>
              </button>
              <span className="hidden w-20 shrink-0 text-right text-[length:var(--fs-xs)] tabular-nums text-ink3 xl:inline">
                {formatEmployerDate(job.updatedAt)}
              </span>
              {job.applicantCount !== undefined ? (
                onReviewCandidates && job.applicantCount > 0 ? (
                  <button
                    tabIndex={0}
                    type="button"
                    onClick={() => onReviewCandidates(job.id)}
                    aria-label={`Review ${job.applicantCount} ${
                      job.applicantCount === 1 ? 'candidate' : 'candidates'
                    } for ${roleTitle(job.title)}`}
                    className="hidden w-24 shrink-0 rounded px-1 py-0.5 text-right text-[length:var(--fs-xs)] tabular-nums text-ink3 transition-colors hover:bg-panel hover:text-ink sm:inline"
                  >
                    <strong className="font-semibold text-ink2">{job.applicantCount}</strong>{' '}
                    {job.applicantCount === 1 ? 'applicant' : 'applicants'}
                  </button>
                ) : (
                  <span className="hidden w-24 shrink-0 text-right text-[length:var(--fs-xs)] tabular-nums text-ink3 sm:inline">
                    <strong className="font-semibold text-ink2">{job.applicantCount}</strong>{' '}
                    {job.applicantCount === 1 ? 'applicant' : 'applicants'}
                  </span>
                )
              ) : null}
              <span className="flex w-[5.5rem] shrink-0 justify-end">
                <StatusPill status={job.status} />
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          inline
          art="board"
          title="Post your first role"
          description="A clear tech role starts your hiring pipeline."
          action={
            <Button variant="primary" onClick={() => onOpenRole(NEW_ROLE)}>
              Post a role
            </Button>
          }
        />
      )}
      {jobs.length > ROLE_ROWS ? (
        <button
          tabIndex={0}
          type="button"
          onClick={onOpenJobs}
          className="jobs-row w-full border-t border-[var(--jobs-hairline)] px-3.5 py-1.5 text-left text-[length:var(--fs-xs)] font-medium text-ink3 hover:text-ink"
        >
          {jobs.length - ROLE_ROWS} more role{jobs.length - ROLE_ROWS === 1 ? '' : 's'}
        </button>
      ) : null}
    </EmployerPanel>
  );
}

function NeedsYouPanel({
  analytics,
  jobs,
  onRouteChange,
}: {
  analytics: EmployerAnalytics;
  jobs: EmployerJob[];
  onRouteChange: (route: EmployerWorkspaceRoute) => void;
}) {
  const items = useMemo(() => buildAttentionItems(analytics, jobs), [analytics, jobs]);
  return (
    <EmployerPanel title="Needs you">
      {items.length ? (
        <div className="grid divide-y divide-[var(--jobs-hairline)]">
          {items.map((item) => (
            <button
              tabIndex={0}
              key={item.id}
              type="button"
              onClick={() => onRouteChange(item.route)}
              className="jobs-row group flex items-center gap-2.5 px-3.5 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
            >
              <span
                className={cn(
                  'mt-1.5 size-1.5 shrink-0 self-start rounded-full',
                  item.priority === 'high'
                    ? 'bg-bad'
                    : item.priority === 'medium'
                      ? 'bg-warn'
                      : 'bg-ink3/50',
                )}
                aria-hidden
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium text-ink">
                  <span className="sr-only">{PRIORITY_LABELS[item.priority]}: </span>
                  {item.title}
                </span>
                <span className="block text-[length:var(--fs-xs)] leading-snug text-ink3">
                  {item.detail}
                </span>
              </span>
              <ArrowRightIcon
                className="size-3.5 shrink-0 text-ink3 transition-colors group-hover:text-ink"
                aria-hidden
              />
            </button>
          ))}
        </div>
      ) : (
        <div className="flex items-start gap-2 px-3.5 py-2.5">
          <UserCheckIcon className="mt-0.5 size-3.5 shrink-0 text-good" aria-hidden />
          <div>
            <p className="text-[13px] font-medium text-ink">You are caught up</p>
            <p className="text-[length:var(--fs-xs)] text-ink3">
              No drafts, unassigned applicants, or new reviews need attention.
            </p>
          </div>
        </div>
      )}
    </EmployerPanel>
  );
}

function LatestApplicantsPanel({
  applicants,
  error,
  onOpenCandidates,
}: {
  applicants: ApplicantSummary[];
  error: string;
  onOpenCandidates: () => void;
}) {
  return (
    <EmployerPanel
      title="Latest applicants"
      action={
        <Button variant="quiet" size="xs" onClick={onOpenCandidates}>
          All candidates
          <ArrowRightIcon className="size-3.5" aria-hidden />
        </Button>
      }
    >
      {error ? (
        <p className="px-3.5 py-2.5 text-[length:var(--fs-xs)] text-ink3">
          Latest applicants could not be loaded.
        </p>
      ) : applicants.length ? (
        <ul className="divide-y divide-[var(--jobs-hairline)]">
          {applicants.map((applicant) => (
            <li key={applicantId(applicant)}>
              <button
                tabIndex={0}
                type="button"
                onClick={onOpenCandidates}
                className="jobs-row flex w-full items-center gap-2.5 px-3.5 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
              >
                <Monogram name={applicant.candidateName} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium text-ink">
                    {applicant.candidateName}
                  </span>
                  <span className="block truncate text-[length:var(--fs-xs)] text-ink3">
                    {applicant.jobTitle} · {formatEmployerDate(applicant.submittedAt)}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5 text-[length:var(--fs-xs)] text-ink2">
                  <StageDot stage={applicant.stage} />
                  {STAGE_LABELS[applicant.stage] ?? applicant.stage}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-3.5 py-2.5 text-[length:var(--fs-xs)] text-ink3">
          Applications to your published roles show up here.
        </p>
      )}
    </EmployerPanel>
  );
}

export function EmployerDashboard({
  organization,
  onRouteChange,
  onOpenRole,
  onReviewCandidates,
  refreshVersion = 0,
}: {
  organization: EmployerOrganization;
  onRouteChange: (route: EmployerWorkspaceRoute) => void;
  /** Opens one role in the editor; without it a role row opens the Roles list. */
  onOpenRole?: (jobId: string) => void;
  /** Opens Candidates filtered to one role (a role row's applicant count). */
  onReviewCandidates?: (jobId: string) => void;
  refreshVersion?: number;
}) {
  const [analytics, setAnalytics] = useState<EmployerAnalytics | null>(null);
  const [jobs, setJobs] = useState<EmployerJob[]>([]);
  const [latest, setLatest] = useState<ApplicantSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [analyticsError, setAnalyticsError] = useState('');
  const [jobsError, setJobsError] = useState('');
  const [latestError, setLatestError] = useState('');
  const requestRef = useRef(0);
  const [loaded, setLoaded] = useState(false);
  const loadedRef = useRef(false);
  const verified = isVerified(organization);

  const load = useCallback(async () => {
    const requestId = ++requestRef.current;
    // EmployerWorkspace keys this component by organization.id (a remount on org
    // switch), so an in-place org-change reset here is unreachable — dropped.
    if (!loadedRef.current) setLoading(true);
    setError('');
    setAnalyticsError('');
    setJobsError('');
    setLatestError('');
    try {
      if (!verified) {
        const nextJobs = await listEmployerJobs(organization.id);
        if (requestId !== requestRef.current) return;
        setJobs(nextJobs);
        setAnalytics(null);
        loadedRef.current = true;
        setLoaded(true);
        return;
      }
      const [analyticsResult, jobsResult, latestResult] = await Promise.allSettled([
        getEmployerAnalytics(organization.id),
        listEmployerJobs(organization.id),
        listEmployerApplicants(organization.id, { limit: LATEST_APPLICANTS, offset: 0 }),
      ]);
      if (requestId !== requestRef.current) return;
      loadedRef.current = true;
      setLoaded(true);
      if (analyticsResult.status === 'fulfilled') {
        setAnalytics(analyticsResult.value);
      } else {
        setAnalyticsError(compactError(analyticsResult.reason));
      }
      if (jobsResult.status === 'fulfilled') {
        setJobs(jobsResult.value);
      } else {
        setJobsError(compactError(jobsResult.reason));
      }
      if (latestResult.status === 'fulfilled') {
        setLatest(latestResult.value.items.slice(0, LATEST_APPLICANTS));
      } else {
        setLatestError(compactError(latestResult.reason));
      }
    } catch (nextError) {
      if (requestId === requestRef.current) setError(compactError(nextError));
    } finally {
      if (requestId === requestRef.current) {
        setLoading(false);
      }
    }
  }, [organization.id, verified]);

  useEffect(() => {
    void load();
  }, [load, refreshVersion]);

  const openRole = onOpenRole ?? (() => onRouteChange('jobs'));
  // Live roles lead, then drafts; within a status the most recently edited first.
  const orderedJobs = useMemo(() => {
    const rank: Record<string, number> = { published: 0, draft: 1, paused: 2, closed: 3 };
    return [...jobs].sort(
      (a, b) =>
        (rank[a.status] ?? 4) - (rank[b.status] ?? 4) ||
        (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''),
    );
  }, [jobs]);

  const rolesPanel = (
    <RolesPanel
      jobs={orderedJobs}
      error={jobsError}
      onOpenJobs={() => onRouteChange('jobs')}
      onOpenRole={openRole}
      onReviewCandidates={onReviewCandidates}
      onRetry={() => void load()}
    />
  );

  return (
    <div className="grid gap-3">
      <EmployerPageHeader
        title="Hiring overview"
        action={
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="quiet"
              onClick={() => openJobsTool('employer-insights', { orgId: organization.id })}
            >
              <SparklesIcon className="size-3.5" aria-hidden />
              Hiring insights
            </Button>
            <Button variant="primary" onClick={() => openRole(NEW_ROLE)}>
              <PlusIcon className="size-4" aria-hidden />
              Post a role
            </Button>
          </div>
        }
      />
      {loading ? <LoadingState label="Loading the hiring overview" /> : null}
      {!loading && error && !loaded ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : null}
      {!loading && error && loaded ? (
        <RefreshFailedAlert message={error} onRetry={() => void load()} />
      ) : null}
      {!loading && !error && verified && analyticsError ? (
        <InlineAlert
          tone="warn"
          action={
            <Button size="xs" variant="quiet" onClick={() => void load()}>
              Retry
            </Button>
          }
        >
          Hiring numbers could not be loaded: {analyticsError}
        </InlineAlert>
      ) : null}
      {!loading && !error && verified && analytics && jobsError ? (
        <InlineAlert
          tone="warn"
          action={
            <Button size="xs" variant="quiet" onClick={() => void load()}>
              Retry
            </Button>
          }
        >
          Roles could not be loaded, so the next steps may be incomplete: {jobsError}
        </InlineAlert>
      ) : null}
      {!loading && (!error || loaded) && !verified ? (
        <EmployerPanel>
          <EmptyState
            art="lock"
            title="Verify your company to start hiring"
            description={`You can draft ${
              jobs.length ? `your ${jobs.length} role${jobs.length === 1 ? '' : 's'}` : 'roles'
            } now. Publishing, candidates, numbers and messaging open once your domain or a manual review confirms the company.`}
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button onClick={() => onRouteChange('jobs')}>Open drafts</Button>
                <Button variant="primary" onClick={() => onRouteChange('settings')}>
                  Verify company
                </Button>
              </div>
            }
          />
        </EmployerPanel>
      ) : null}
      {!loading && !error && verified && !analytics ? rolesPanel : null}
      {!loading && !error && verified && analytics ? (
        <>
          <PipelineStrip analytics={analytics} onRouteChange={onRouteChange} />
          {/* Main column: the roles; side rail: what needs you and who just applied. */}
          <div className="grid items-start gap-3 lg:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_22rem]">
            {rolesPanel}
            <div className="grid min-w-0 gap-3">
              <NeedsYouPanel analytics={analytics} jobs={jobs} onRouteChange={onRouteChange} />
              <LatestApplicantsPanel
                applicants={latest}
                error={latestError}
                onOpenCandidates={() => onRouteChange('candidates')}
              />
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
