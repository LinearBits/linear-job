import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckSquareIcon, Columns3Icon, DownloadIcon, ListIcon } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { JobsSegmented } from '@jobs/design/components/JobsCommandRow';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import { useMediaQuery } from '@/lib/utils/useMediaQuery';
import {
  APPLICANT_STAGES,
  type ApplicantStage,
  type EmployerOrganization,
} from '@jobs/platform/api/employerApi';
import {
  EmptyState,
  EmployerPageHeader,
  EmployerPanel,
  ErrorState,
  InlineAlert,
  LoadingState,
  UpdatingNote,
  isVerified,
  RefreshFailedAlert,
} from './employerUi';
import {
  loadCandidateViews,
  saveCandidateViews,
  type CandidateSavedView,
} from './employerPreferences';
import type { EmployerWorkspaceRoute } from './types';
import { applicantId, type TriageFilter } from './employerCandidatesHelpers';
import { CandidateDetailDrawer } from './CandidateDetailDrawer';
import { useSettledSearch } from './useSettledSearch';
import { CandidateCompareDialog } from './CandidateCompareDialog';
import { useEmployerCandidatesData } from './useEmployerCandidatesData';
import { CandidateBulkActionBar, EmployerCandidatesToolbar } from './EmployerCandidatesToolbar';
import { EmployerCandidatesBoard, EmployerCandidatesList } from './EmployerCandidatesViews';

export function EmployerCandidates({
  organization,
  onRouteChange,
  refreshVersion = 0,
  initialJobId = '',
  initialApplicantId,
  onApplicantOpened,
  onOpenConversation,
}: {
  organization: EmployerOrganization;
  onRouteChange?: (route: EmployerWorkspaceRoute) => void;
  refreshVersion?: number;
  /** Opens filtered to one role (the Roles page's applicant count links here). */
  initialJobId?: string;
  /** Opens this candidate's drawer (a deep link from the ERP's recruitment pipeline). */
  initialApplicantId?: string | null | undefined;
  /** The deep-linked candidate was opened, so the link can be dropped from the URL. */
  onApplicantOpened?: ((applicantId: string) => void) | undefined;
  /** Opens the candidate's conversation in the Hiring inbox. */
  onOpenConversation?: (threadId: string) => void;
}) {
  const narrow = useMediaQuery('(max-width: 767px)');
  // Trimmed, so a space typed between words neither refetches nor clears the selection.
  const { query, search, setQuery, searchNow } = useSettledSearch();
  const [jobId, setJobId] = useState(initialJobId);
  const [stageFilter, setStageFilter] = useState<ApplicantStage | ''>('');
  const [assigneeId, setAssigneeId] = useState('');
  const [chosenLayout, setChosenLayout] = useState<'board' | 'list' | null>(null);
  const layout = chosenLayout ?? (narrow ? 'list' : 'board');
  const pageScope = `${organization.id}|${layout}|${jobId}|${stageFilter}|${assigneeId}|${search}`;
  const [pageState, setPageState] = useState({ scope: pageScope, value: 0 });
  const page = pageState.scope === pageScope ? pageState.value : 0;
  const setPage = useCallback(
    (next: number) => setPageState({ scope: pageScope, value: next }),
    [pageScope],
  );
  const [savedViews, setSavedViews] = useState<CandidateSavedView[]>([]);
  const [activeViewId, setActiveViewId] = useState('');
  const [showCompare, setShowCompare] = useState(false);
  const [detailId, setDetailId] = useState(() => initialApplicantId?.trim() ?? '');
  const [focusedCandidateId, setFocusedCandidateId] = useState('');
  const [triageFilter, setTriageFilter] = useState<TriageFilter>('all');
  const verified = isVerified(organization);

  const data = useEmployerCandidatesData({
    organization,
    verified,
    refreshVersion,
    layout,
    page,
    jobId,
    stageFilter,
    assigneeId,
    search,
    triageFilter,
  });

  useEffect(() => {
    setSavedViews(loadCandidateViews(organization.id));
    setActiveViewId('');
  }, [organization.id]);

  useEffect(() => {
    if (!activeViewId) return;
    const active = savedViews.find((view) => view.id === activeViewId);
    if (
      !active ||
      active.query !== query ||
      active.jobId !== jobId ||
      active.stage !== stageFilter ||
      active.assigneeId !== assigneeId
    ) {
      setActiveViewId('');
    }
  }, [activeViewId, assigneeId, jobId, query, savedViews, stageFilter]);

  const hasFilters = Boolean(query || jobId || stageFilter || assigneeId);

  const handledApplicantRef = useRef('');
  useEffect(() => {
    const id = initialApplicantId?.trim() ?? '';
    if (!id || handledApplicantRef.current === id) return;
    handledApplicantRef.current = id;
    setDetailId(id);
    onApplicantOpened?.(id);
  }, [initialApplicantId, onApplicantOpened]);

  // j/k walk the cards in the order they read: column by column on the board.
  const keyboardOrder = useMemo(
    () =>
      layout === 'board'
        ? APPLICANT_STAGES.flatMap((stage) => data.grouped[stage])
        : data.visibleApplicants,
    [data.grouped, data.visibleApplicants, layout],
  );

  useEffect(() => {
    if (!verified || data.loading || !keyboardOrder.length || detailId || showCompare) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.key === 'j' || event.key === 'k') {
        event.preventDefault();
        const currentIndex = keyboardOrder.findIndex((a) => applicantId(a) === focusedCandidateId);
        const nextIndex =
          event.key === 'j'
            ? currentIndex < 0
              ? 0
              : Math.min(keyboardOrder.length - 1, currentIndex + 1)
            : currentIndex < 0
              ? 0
              : Math.max(0, currentIndex - 1);
        const nextApplicant = keyboardOrder[nextIndex];
        if (nextApplicant) setFocusedCandidateId(applicantId(nextApplicant));
      } else if (event.key === 'Enter' && focusedCandidateId) {
        if (target?.tagName === 'BUTTON' || target?.tagName === 'A') return;
        const found = keyboardOrder.find((a) => applicantId(a) === focusedCandidateId);
        if (found) {
          event.preventDefault();
          setDetailId(applicantId(found));
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [keyboardOrder, detailId, focusedCandidateId, data.loading, showCompare, verified]);

  // j/k move a highlight; keep it on screen in both layouts.
  useEffect(() => {
    if (!focusedCandidateId) return;
    const row = Array.from(document.querySelectorAll<HTMLElement>('[data-candidate-id]')).find(
      (element) => element.dataset.candidateId === focusedCandidateId,
    );
    row?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [focusedCandidateId]);

  function applySavedView(viewId: string) {
    setActiveViewId(viewId);
    const view = savedViews.find((item) => item.id === viewId);
    if (!view) return;
    searchNow(view.query);
    setJobId(view.jobId);
    setStageFilter(view.stage);
    setAssigneeId(view.assigneeId);
  }

  function saveCurrentView(rawName: string) {
    const name = rawName.trim();
    if (!name) return;
    // randomUUID exists only in secure contexts; a self-hosted http install has none.
    const id =
      typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `view-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const next = saveCandidateViews(organization.id, [
      { id, name, query, jobId, stage: stageFilter, assigneeId },
      ...savedViews.filter((view) => view.name.toLowerCase() !== name.toLowerCase()),
    ]);
    setSavedViews(next);
    setActiveViewId(id);
  }

  function deleteView(viewId: string) {
    setSavedViews(
      saveCandidateViews(
        organization.id,
        savedViews.filter((view) => view.id !== viewId),
      ),
    );
    if (viewId === activeViewId) setActiveViewId('');
  }

  return (
    <div className="grid gap-3">
      <EmployerPageHeader
        title="Candidates"
        action={
          <>
            <UpdatingNote active={data.refreshing} />
            {verified ? (
              <>
                <JobsSegmented
                  label="Layout"
                  size="sm"
                  iconOnly
                  value={layout}
                  options={[
                    { id: 'board', label: 'Board layout', icon: Columns3Icon },
                    { id: 'list', label: 'List layout', icon: ListIcon },
                  ]}
                  onChange={setChosenLayout}
                />
                <MoreMenu label="More candidate actions" iconOnly hue="sky">
                  {(close) => (
                    <>
                      <MenuItem
                        icon={CheckSquareIcon}
                        label="Select shown"
                        hint="Pick everyone on this page"
                        disabled={!data.visibleApplicants.length}
                        close={close}
                        onClick={data.selectShown}
                      />
                      <MenuItem
                        icon={DownloadIcon}
                        label={
                          data.mutating === 'export-all'
                            ? 'Exporting…'
                            : `Export CSV${data.totalApplicants && triageFilter === 'all' ? ` (${data.totalApplicants})` : ''}`
                        }
                        hint="Every candidate matching these filters"
                        disabled={!data.totalApplicants || data.mutating === 'export-all'}
                        close={close}
                        onClick={() => void data.exportAll()}
                      />
                    </>
                  )}
                </MoreMenu>
              </>
            ) : null}
          </>
        }
      />

      {!verified ? (
        <EmployerPanel>
          <EmptyState
            art="lock"
            title="Verify your company to review candidates"
            description="Applications unlock after domain or manual verification, so candidate data stays tied to a confirmed company."
            action={
              onRouteChange ? (
                <Button variant="primary" onClick={() => onRouteChange('settings')}>
                  Verify company
                </Button>
              ) : undefined
            }
          />
        </EmployerPanel>
      ) : null}

      {verified ? (
        <>
          <EmployerCandidatesToolbar
            layout={layout}
            query={query}
            jobId={jobId}
            stageFilter={stageFilter}
            assigneeId={assigneeId}
            triageFilter={triageFilter}
            jobs={data.jobs}
            assignable={data.assignable}
            savedViews={savedViews}
            activeViewId={activeViewId}
            hasFilters={hasFilters}
            onQueryChange={setQuery}
            onSearchNow={searchNow}
            onJobChange={setJobId}
            onStageChange={setStageFilter}
            onAssigneeChange={setAssigneeId}
            onTriageChange={setTriageFilter}
            onApplyView={applySavedView}
            onSaveView={saveCurrentView}
            onDeleteView={deleteView}
          />

          {data.jobsLoadError || data.membersLoadError ? (
            <InlineAlert
              tone="warn"
              action={
                <Button size="xs" variant="quiet" onClick={() => void data.loadReferenceData()}>
                  Retry
                </Button>
              }
            >
              {data.jobsLoadError ? `Role filters are unavailable: ${data.jobsLoadError}` : null}
              {data.jobsLoadError && data.membersLoadError ? ' ' : null}
              {data.membersLoadError ? `Owners are unavailable: ${data.membersLoadError}` : null}
            </InlineAlert>
          ) : null}

          {data.selected.size ? (
            <CandidateBulkActionBar
              selectedCount={data.selected.size}
              selectedApplicants={data.selectedApplicants}
              assignable={data.assignable}
              mutating={data.mutating}
              onCompare={() => setShowCompare(true)}
              onExportSelected={() => data.downloadCsv(data.selectedApplicants)}
              onBulkAssign={(profileId) => void data.bulkAssign(profileId)}
              onBulkMove={(stage) => void data.bulkMove(stage)}
              onClear={data.clearSelected}
            />
          ) : null}

          {data.actionError ? <InlineAlert>{data.actionError}</InlineAlert> : null}
          <p className="sr-only" role="status" aria-live="polite">
            {data.moveAnnouncement}
          </p>
          {data.loading ? <LoadingState label="Loading candidates" /> : null}
          {!data.loading && data.error ? (
            <ErrorState message={data.error} onRetry={() => void data.loadApplicants()} />
          ) : null}
          {data.refreshError ? (
            <RefreshFailedAlert
              message={data.refreshError}
              onRetry={() => void data.loadApplicants()}
            />
          ) : null}
          {!data.loading && !data.error && !data.applicants.length ? (
            <EmployerPanel>
              <EmptyState
                inline={hasFilters}
                art={hasFilters ? 'search' : 'hiring'}
                title={hasFilters ? 'No candidates match' : 'No candidates yet'}
                description={
                  hasFilters
                    ? 'Clear a filter to see the rest of your pipeline.'
                    : 'Engineers who apply to your published roles on LinearBits appear here.'
                }
                action={
                  hasFilters ? (
                    <Button
                      size="xs"
                      onClick={() => {
                        searchNow('');
                        setJobId('');
                        setStageFilter('');
                        setAssigneeId('');
                      }}
                    >
                      Clear filters
                    </Button>
                  ) : onRouteChange ? (
                    <Button size="xs" onClick={() => onRouteChange('jobs')}>
                      Review your roles
                    </Button>
                  ) : undefined
                }
              />
            </EmployerPanel>
          ) : null}
          {!data.loading &&
          !data.error &&
          data.applicants.length &&
          !data.visibleApplicants.length ? (
            <EmployerPanel>
              <div
                data-testid="candidates-empty-triage-recovery"
                className="flex flex-wrap items-center justify-between gap-2 p-3.5 text-xs text-ink3"
              >
                <span>No loaded candidates match this quick triage filter.</span>
                <Button size="xs" variant="quiet" onClick={() => setTriageFilter('all')}>
                  Reset filter
                </Button>
              </div>
            </EmployerPanel>
          ) : null}
          {!data.loading && !data.error && data.visibleApplicants.length ? (
            <>
              {layout === 'board' && data.totalApplicants > data.applicants.length ? (
                <InlineAlert tone="warn">
                  Showing the first {data.applicants.length} of {data.totalApplicants} candidates.
                  Switch to the list layout to page through all of them.
                </InlineAlert>
              ) : null}
              {layout === 'board' ? (
                <EmployerCandidatesBoard
                  applicants={data.applicants}
                  grouped={data.grouped}
                  selected={data.selected}
                  focusedCandidateId={focusedCandidateId}
                  refreshing={data.refreshing}
                  mutating={data.mutating}
                  onToggleSelected={data.toggleSelected}
                  onOpenDetail={setDetailId}
                  onMove={(applicant, stage) => void data.moveApplicant(applicant, stage)}
                />
              ) : (
                <EmployerCandidatesList
                  visibleApplicants={data.visibleApplicants}
                  totalApplicants={data.totalApplicants}
                  page={page}
                  selected={data.selected}
                  focusedCandidateId={focusedCandidateId}
                  mutating={data.mutating}
                  onPageChange={setPage}
                  onToggleSelected={data.toggleSelected}
                  onOpenDetail={setDetailId}
                  onMove={(applicant, stage) => void data.moveApplicant(applicant, stage)}
                />
              )}
            </>
          ) : null}

          {showCompare ? (
            <CandidateCompareDialog
              applicants={data.selectedApplicants}
              onClose={() => setShowCompare(false)}
              onOpen={(id) => {
                setShowCompare(false);
                setDetailId(id);
              }}
            />
          ) : null}

          {detailId ? (
            <CandidateDetailDrawer
              key={detailId}
              organization={organization}
              applicantKey={detailId}
              members={data.members}
              refreshVersion={refreshVersion}
              onClose={() => setDetailId('')}
              onApplicantChange={data.replaceApplicant}
              onMove={data.moveApplicant}
              onAssign={data.assignApplicant}
              onOpenConversation={onOpenConversation}
              pagination={(() => {
                const idx = data.visibleApplicants.findIndex((a) => applicantId(a) === detailId);
                if (idx < 0 || data.visibleApplicants.length < 2) return undefined;
                return {
                  currentIndex: idx,
                  total: data.visibleApplicants.length,
                  onPrev: () => {
                    const prev = data.visibleApplicants[idx - 1];
                    if (prev) setDetailId(applicantId(prev));
                  },
                  onNext: () => {
                    const next = data.visibleApplicants[idx + 1];
                    if (next) setDetailId(applicantId(next));
                  },
                };
              })()}
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
}
