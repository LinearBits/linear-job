import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { cn } from '@/lib/utils/cn';
import type { Application, JobSummary, MatchMap } from '@jobs/shell/jobs/data/jobsApi';
import { JobCard, type JobCardSignalVisibility } from './JobCard';

// Big cards: three across a laptop, four only on very wide screens.
const GRID_MIN_COL = 340;
const GRID_MAX_COLS = 4;
const GRID_GAP = 14;
const LIST_ROW_ESTIMATE = 66;
const GRID_ROW_ESTIMATE = 318;

function findScrollParent(el: HTMLElement | null): HTMLElement | null {
  let node: HTMLElement | null = el;
  while (node) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') return node;
    node = node.parentElement;
  }
  return null;
}

export function VirtualJobRows({
  jobs,
  density,
  signalVisibility,
  matches,
  applicationsByJob,
  canSave,
  guestSave,
  activeJobId = null,
  reveal = null,
  stickyOffset = 0,
  selected,
  selectDisabled,
  onToggleSelect,
  onOpen,
  onSave,
  onUnsave,
  onHide,
  onHideCompany,
  onAIApply,
  aiApplyProLocked = false,
  aiQueuedAppIds,
  aiApplyingJobId,
  viewedJobIds,
}: {
  jobs: JobSummary[];
  density: 'grid' | 'list';
  signalVisibility: JobCardSignalVisibility;
  matches: MatchMap;
  applicationsByJob: Map<string, Application>;
  canSave: boolean;
  guestSave: boolean;
  activeJobId?: string | null;
  /** Scroll this role into view; a new `n` re-runs it (keyboard j/k). */
  reveal?: { id: string; n: number } | null;
  /** Height of the sticky bar the list scrolls under. */
  stickyOffset?: number;
  selected: Map<string, JobSummary>;
  selectDisabled: boolean;
  onToggleSelect: (job: JobSummary) => void;
  onOpen: (id: string) => void;
  onSave: (jobId: string) => Promise<string | null>;
  onUnsave?: (applicationId: string) => Promise<string | null>;
  onHide?: (jobId: string) => void;
  onHideCompany?: (job: JobSummary) => void;
  onAIApply?: (job: JobSummary) => Promise<void> | void;
  aiApplyProLocked?: boolean;
  aiQueuedAppIds?: ReadonlySet<string> | undefined;
  aiApplyingJobId?: string | null;
  viewedJobIds?: ReadonlySet<string> | undefined;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const scrollParentRef = useRef<HTMLElement | null>(null);
  const [scrollEl, setScrollEl] = useState<HTMLElement | null>(null);
  const [cols, setCols] = useState(1);
  // Distance from the scroll container's top to this list's top. The list sits
  // below the toolbar / tabs / filter chips inside the *same* scroll container,
  // so without this offset the virtualizer positions rows from the container top
  // and leaves a gap (or blank rows) once you scroll.
  const [scrollMargin, setScrollMargin] = useState(0);

  const measure = useCallback(() => {
    const node = listRef.current;
    if (!node) return;
    const width = node.clientWidth;
    if (density === 'list' || width <= 0) {
      setCols(1);
    } else {
      setCols(
        Math.min(
          GRID_MAX_COLS,
          Math.max(1, Math.floor((width + GRID_GAP) / (GRID_MIN_COL + GRID_GAP))),
        ),
      );
    }
    const parent = scrollParentRef.current;
    if (parent) {
      // scroll-invariant: getBoundingClientRect().top shifts with scroll, but
      // parent.scrollTop shifts by the same amount, so the sum stays constant.
      const margin =
        node.getBoundingClientRect().top - parent.getBoundingClientRect().top + parent.scrollTop;
      setScrollMargin((prev) => (Math.abs(prev - margin) > 1 ? Math.max(0, margin) : prev));
    } else {
      setScrollMargin((prev) => (prev !== 0 ? 0 : prev));
    }
  }, [density]);

  useLayoutEffect(() => {
    const node = listRef.current;
    if (!node) return;
    const parent = findScrollParent(node);
    scrollParentRef.current = parent;
    setScrollEl(parent);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    if (parent) ro.observe(parent);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [density, measure]);

  // The rows above the list (filter chips, the "updating" banner, empty↔results
  // swaps, the sticky deck) shift its top without resizing the list itself, so
  // re-measure the offset whenever the results, column layout, or deck change.
  useLayoutEffect(() => {
    measure();
  }, [jobs, cols, stickyOffset, measure]);

  const columnCount = density === 'list' ? 1 : cols;
  // Once any row on the page is scored, unscored rows keep the match column so
  // the meta columns stay aligned down the list.
  const anyScored = useMemo(
    () => jobs.some((job) => matches[job.id] != null || typeof job.matchScore === 'number'),
    [jobs, matches],
  );
  const rowCount = Math.ceil(jobs.length / columnCount);

  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollEl,
    estimateSize: () => (density === 'list' ? LIST_ROW_ESTIMATE : GRID_ROW_ESTIMATE),
    overscan: 6,
    scrollMargin,
    scrollPaddingStart: stickyOffset + 8,
    scrollPaddingEnd: 16,
  });

  const revealN = reveal?.n ?? 0;
  const revealId = reveal?.id ?? null;
  useEffect(() => {
    if (!revealId) return;
    const index = jobs.findIndex((job) => job.id === revealId);
    if (index < 0) return;
    virtualizer.scrollToIndex(Math.floor(index / columnCount), { align: 'auto' });
    // Only a new reveal request scrolls; list/column changes must not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealN]);

  const renderCard = (job: JobSummary) => {
    const application = applicationsByJob.get(job.id) ?? null;
    return (
      <JobCard
        key={job.id}
        job={job}
        match={matches[job.id] ?? null}
        application={application}
        canSave={canSave}
        guestSave={guestSave}
        variant={density === 'list' ? 'row' : 'grid'}
        signalVisibility={signalVisibility}
        reserveMatchSlot={anyScored}
        selectable
        active={activeJobId === job.id}
        viewed={viewedJobIds?.has(job.id) ?? false}
        selected={selected.has(job.id)}
        selectDisabled={selectDisabled}
        onToggleSelect={onToggleSelect}
        onOpen={onOpen}
        onSave={onSave}
        {...(onUnsave ? { onUnsave } : {})}
        {...(onHide ? { onHide } : {})}
        {...(onHideCompany ? { onHideCompany } : {})}
        {...(onAIApply ? { onAIApply } : {})}
        aiApplyProLocked={aiApplyProLocked}
        aiQueued={Boolean(application && aiQueuedAppIds?.has(application.id))}
        aiApplying={aiApplyingJobId === job.id}
      />
    );
  };

  return (
    <div
      ref={listRef}
      className={cn('relative w-full', density === 'list' && 'jobs-results-list')}
      style={{ height: `${virtualizer.getTotalSize()}px` }}
    >
      {virtualizer.getVirtualItems().map((virtualRow) => {
        const start = virtualRow.index * columnCount;
        const rowJobs = jobs.slice(start, start + columnCount);
        return (
          <div
            key={virtualRow.key}
            data-index={virtualRow.index}
            ref={virtualizer.measureElement}
            data-last={start + columnCount >= jobs.length || undefined}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              // item.start is measured from the scroll container top (it includes
              // scrollMargin); subtract it back out since this container already
              // sits scrollMargin px down in normal flow.
              transform: `translateY(${virtualRow.start - scrollMargin}px)`,
              ...(density === 'grid'
                ? {
                    display: 'grid',
                    gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))`,
                    gap: GRID_GAP,
                    paddingBottom: GRID_GAP,
                  }
                : {}),
            }}
          >
            {rowJobs.map(renderCard)}
          </div>
        );
      })}
    </div>
  );
}
