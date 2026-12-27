import { CheckIcon, CopyIcon, FilePlus2Icon, Link2Icon, PlusIcon, SearchIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { Button } from '@linearbits/shared/ui/formControls';
import { Pager } from '@linearbits/shared/ui/Pager';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import type { EmployerJob } from '@jobs/platform/api/employerApi';
import { quickJobPosts, useJobPostTemplates } from './EmployerJobTemplateBar';
import { departmentLabel } from './roleCategories';
import {
  EmptyState,
  EmployerPageHeader,
  EmployerPanel,
  ErrorState,
  InlineAlert,
  LoadingState,
  StatusPill,
  UpdatingNote,
  compactInputClass,
  filterChipClass,
  formatEmployerDate,
  roleTitle,
  RefreshFailedAlert,
} from './employerUi';
import type { EmployerWorkspaceRoute } from './types';

const LIST_TEMPLATES = 5;

interface EmployerJobsListViewProps {
  jobs: EmployerJob[];
  shownJobs: EmployerJob[];
  visibleCount: number;
  loading: boolean;
  refreshing: boolean;
  error: string;
  listActionError: string;
  query: string;
  statusFilter: 'all' | EmployerJob['status'];
  sortBy: 'updated' | 'applicants' | 'title';
  currentPage: number;
  pageCount: number;
  copiedJobId: string;
  actioning: string;
  onQueryChange: (value: string) => void;
  onStatusFilterChange: (status: 'all' | EmployerJob['status']) => void;
  onSortByChange: (sortBy: 'updated' | 'applicants' | 'title') => void;
  onPageChange: (page: number) => void;
  onReload: () => void;
  onStartDraft: () => void;
  /** Opens a new draft on this template, or on the gallery for ''. */
  onStartFromTemplate: (templateId: string) => void;
  onStartEditing: (job: EmployerJob) => void;
  onReviewCandidates?: ((jobId: string) => void) | undefined;
  onRouteChange?: ((route: EmployerWorkspaceRoute) => void) | undefined;
  onCopyPublicLink: (job: EmployerJob) => void;
  onDuplicate: (job: EmployerJob) => void;
}

/** Employer roles list with search/sort/status filters, pagination, and starter templates. */
export function EmployerJobsListView({
  jobs,
  shownJobs,
  visibleCount,
  loading,
  refreshing,
  error,
  listActionError,
  query,
  statusFilter,
  sortBy,
  currentPage,
  pageCount,
  copiedJobId,
  actioning,
  onQueryChange,
  onStatusFilterChange,
  onSortByChange,
  onPageChange,
  onReload,
  onStartDraft,
  onStartFromTemplate,
  onStartEditing,
  onReviewCandidates,
  onRouteChange,
  onCopyPublicLink,
  onDuplicate,
}: EmployerJobsListViewProps) {
  const templates = useJobPostTemplates();
  return (
    <div className="grid gap-3">
      <EmployerPageHeader
        title="Roles"
        action={
          <>
            <UpdatingNote active={refreshing} />
            <Button variant="primary" onClick={onStartDraft}>
              <PlusIcon className="size-4" aria-hidden />
              Post a role
            </Button>
          </>
        }
      />
      {loading ? <LoadingState label="Loading roles" /> : null}
      {!loading && error && !jobs.length ? <ErrorState message={error} onRetry={onReload} /> : null}
      {!loading && error && jobs.length ? (
        <RefreshFailedAlert message={error} onRetry={onReload} />
      ) : null}
      {!loading && listActionError ? <InlineAlert>{listActionError}</InlineAlert> : null}
      {!loading && (!error || jobs.length) ? (
        <>
          {/* The status chips above the list carry the counts; no second KPI strip repeats them. */}
          <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_17rem]">
            <EmployerPanel>
              {jobs.length ? (
                <div className="border-b border-edge">
                  <div className="grid gap-1.5 p-2.5 sm:grid-cols-[minmax(12rem,1fr)_11rem]">
                    <label className="relative">
                      <span className="sr-only">Search roles</span>
                      <SearchIcon
                        className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink3"
                        aria-hidden
                      />
                      <input
                        className={cn(compactInputClass, 'pl-8')}
                        value={query}
                        onChange={(event) => onQueryChange(event.target.value)}
                        placeholder="Search roles"
                      />
                    </label>
                    <label>
                      <span className="sr-only">Sort roles</span>
                      <select
                        className={compactInputClass}
                        value={sortBy}
                        onChange={(event) =>
                          onSortByChange(event.target.value as 'updated' | 'applicants' | 'title')
                        }
                      >
                        <option value="updated">Recently updated</option>
                        <option value="applicants">Most applicants</option>
                        <option value="title">Title A–Z</option>
                      </select>
                    </label>
                  </div>
                  <div
                    role="group"
                    aria-label="Quick status filters"
                    className="flex flex-wrap items-center gap-1 border-t border-[var(--jobs-hairline)] px-2.5 py-2"
                  >
                    {(
                      [
                        ['all', 'All'],
                        ['published', 'Published'],
                        ['draft', 'Draft'],
                        ['paused', 'Paused'],
                        ['closed', 'Closed'],
                      ] as const
                    ).map(([status, label]) => {
                      const count =
                        status === 'all'
                          ? jobs.length
                          : jobs.filter((job) => job.status === status).length;
                      const active = statusFilter === status;
                      // An emptied filter stays visible so it can be switched off.
                      if (status !== 'all' && count === 0 && !active) return null;
                      return (
                        <button
                          tabIndex={0}
                          key={status}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onStatusFilterChange(status)}
                          className={filterChipClass(active)}
                        >
                          <span>{label}</span>
                          <span className="text-ink3">{count}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
              {visibleCount ? (
                <>
                  <ul className="divide-y divide-[var(--jobs-hairline)]" aria-label="Roles">
                    {shownJobs.map((job) => (
                      <li
                        key={job.id}
                        className="jobs-row flex flex-col gap-1.5 px-3.5 py-2 sm:flex-row sm:items-center sm:gap-3"
                      >
                        <button
                          tabIndex={0}
                          type="button"
                          onClick={() => onStartEditing(job)}
                          aria-label={`Edit ${roleTitle(job.title)}`}
                          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-theme text-left outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        >
                          <span className="min-w-0">
                            <span
                              title={job.title || undefined}
                              className={cn(
                                'block truncate text-[13px] font-semibold leading-tight',
                                job.title.trim() ? 'text-ink' : 'italic text-ink3',
                              )}
                            >
                              {roleTitle(job.title)}
                            </span>
                            <span className="block truncate text-[length:var(--fs-xs)] text-ink3">
                              {[
                                departmentLabel(job.department),
                                job.location,
                                `Updated ${formatEmployerDate(job.updatedAt)}`,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          </span>
                        </button>
                        <div className="flex items-center gap-1.5 max-sm:w-full">
                          {job.applicantCount !== undefined ? (
                            (onReviewCandidates || onRouteChange) && job.applicantCount > 0 ? (
                              <button
                                tabIndex={0}
                                type="button"
                                onClick={() =>
                                  onReviewCandidates
                                    ? onReviewCandidates(job.id)
                                    : onRouteChange?.('candidates')
                                }
                                aria-label={`Review ${job.applicantCount} ${
                                  job.applicantCount === 1 ? 'candidate' : 'candidates'
                                } for ${roleTitle(job.title)}`}
                                className="mr-1 rounded px-1 py-0.5 text-[length:var(--fs-xs)] tabular-nums text-ink3 transition-colors hover:bg-panel hover:text-ink sm:w-24 sm:text-right"
                              >
                                <strong className="font-semibold text-ink2">
                                  {job.applicantCount}
                                </strong>{' '}
                                {job.applicantCount === 1 ? 'applicant' : 'applicants'}
                              </button>
                            ) : (
                              <span className="mr-1 text-[length:var(--fs-xs)] tabular-nums text-ink3 sm:w-24 sm:text-right">
                                <strong className="font-semibold text-ink2">
                                  {job.applicantCount}
                                </strong>{' '}
                                {job.applicantCount === 1 ? 'applicant' : 'applicants'}
                              </span>
                            )
                          ) : null}
                          {copiedJobId === job.id || actioning === `duplicate:${job.id}` ? (
                            <span
                              role="status"
                              className="inline-flex items-center gap-1 text-[length:var(--fs-xs)] text-ink3"
                            >
                              {copiedJobId === job.id ? (
                                <>
                                  <CheckIcon className="size-3.5 text-good" aria-hidden />
                                  Link copied
                                </>
                              ) : (
                                'Duplicating…'
                              )}
                            </span>
                          ) : null}
                          <span className="flex sm:w-[5.25rem]">
                            <StatusPill status={job.status} />
                          </span>
                          <span aria-hidden className="flex-1 sm:hidden" />
                          <MoreMenu
                            label={`Actions for ${roleTitle(job.title)}`}
                            iconOnly
                            hue="sky"
                            width={220}
                            className="max-sm:size-10"
                          >
                            {(close) => (
                              <>
                                {job.status === 'published' ? (
                                  <MenuItem
                                    icon={Link2Icon}
                                    label="Copy public link"
                                    close={close}
                                    onClick={() => onCopyPublicLink(job)}
                                  />
                                ) : null}
                                <MenuItem
                                  icon={CopyIcon}
                                  label="Duplicate"
                                  hint="Start a new draft from this role"
                                  disabled={Boolean(actioning)}
                                  close={close}
                                  onClick={() => onDuplicate(job)}
                                />
                              </>
                            )}
                          </MoreMenu>
                        </div>
                      </li>
                    ))}
                  </ul>
                  {pageCount > 1 ? (
                    <Pager
                      className="border-t border-edge p-2"
                      page={currentPage}
                      pageCount={pageCount}
                      onPageChange={onPageChange}
                      label="Role pages"
                    />
                  ) : null}
                </>
              ) : jobs.length ? (
                <EmptyState
                  inline
                  art="search"
                  title="No roles match"
                  description="Clear the search or status filter to see the rest of your roles."
                  action={
                    <Button
                      onClick={() => {
                        onQueryChange('');
                        onStatusFilterChange('all');
                      }}
                    >
                      Clear filters
                    </Button>
                  }
                />
              ) : (
                <EmptyState
                  art="board"
                  title="Draft your first role"
                  description="Preview it as a candidate, then publish once your company is verified."
                  action={
                    <Button variant="primary" onClick={onStartDraft}>
                      <PlusIcon className="size-4" aria-hidden />
                      Post your first role
                    </Button>
                  }
                />
              )}
            </EmployerPanel>
            <EmployerPanel
              title="Start from a template"
              description="Pick a role, fill the blanks, edit every word"
              action={
                <Button size="xs" onClick={() => onStartFromTemplate('')}>
                  See all {templates.templates.length}
                </Button>
              }
            >
              <div className="grid gap-1 p-1.5 sm:grid-cols-2 xl:grid-cols-1">
                {quickJobPosts(templates, LIST_TEMPLATES).map((template) => (
                  <button
                    tabIndex={0}
                    key={template.id}
                    type="button"
                    onClick={() => onStartFromTemplate(template.id)}
                    className="jobs-row rounded-lg px-2 py-1.5 text-start outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                      <FilePlus2Icon className="size-3.5 shrink-0 text-ink3" aria-hidden />
                      {template.title}
                    </span>
                    <span className="mt-0.5 line-clamp-2 block text-[length:var(--fs-xs)] leading-snug text-ink3">
                      {template.when ?? 'One of your templates'}
                    </span>
                  </button>
                ))}
              </div>
            </EmployerPanel>
          </div>
        </>
      ) : null}
    </div>
  );
}
