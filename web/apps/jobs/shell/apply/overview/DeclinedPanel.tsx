import { useCallback, useEffect, useRef, useState } from 'react';
import { PanelLoading } from '../PanelLoading';
import { Loader2Icon, QuoteIcon, Undo2Icon } from 'lucide-react';
import { Pager } from '@linearbits/shared/ui/Pager';
import {
  listDeclinedJobs,
  undoReviewDecision,
  type DeclinedJob,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { CompanyAvatar, fmtDate } from '@jobs/shell/hub/shared/hubUi';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { APPLY_BTN_SOFT, ApplyErrorNotice } from '../applyUi';

const PAGE_SIZE = 30;

/** Declined — jobs turned down in the match deck, with an undo that returns them to the deck. */
export function DeclinedPanel({
  onOpenJob,
  onUndone,
}: {
  onOpenJob?: (jobId: string) => void;
  /** After an undo lands, so a deck kept open beside this panel can deal the job again. */
  onUndone?: (jobId: string) => void;
} = {}) {
  const [items, setItems] = useState<DeclinedJob[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [undoingIds, setUndoingIds] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);
  const offsetRef = useRef(offset);

  useEffect(() => {
    offsetRef.current = offset;
  }, [offset]);

  const signedIn = useSignedIn();

  const loadPage = useCallback(
    async (at: number, showLoading: boolean) => {
      if (!signedIn) {
        setItems([]);
        setTotal(0);
        setLoading(false);
        return;
      }
      const requestId = ++requestIdRef.current;
      if (showLoading) {
        setLoading(true);
        setItems([]);
      }
      try {
        const result = await listDeclinedJobs(PAGE_SIZE, at);
        if (requestId !== requestIdRef.current) return;
        const maxOffset =
          result.total === 0 ? 0 : Math.floor((result.total - 1) / PAGE_SIZE) * PAGE_SIZE;
        setTotal(result.total);
        setError(null);
        if (at > maxOffset) {
          setOffset(maxOffset);
          return;
        }
        setItems(result.declined);
      } catch (err) {
        if (requestId !== requestIdRef.current) return;
        setError(err instanceof Error ? err.message : 'Could not load your declined jobs');
      } finally {
        if (requestId === requestIdRef.current) setLoading(false);
      }
    },
    [signedIn],
  );

  useEffect(() => {
    void loadPage(offset, true);
    return () => {
      requestIdRef.current += 1;
    };
  }, [loadPage, offset]);

  const handleUndo = async (jobId: string) => {
    setUndoingIds((current) => {
      if (current.has(jobId)) return current;
      const next = new Set(current);
      next.add(jobId);
      return next;
    });
    try {
      await undoReviewDecision(jobId);
      onUndone?.(jobId);
      setItems((current) => current.filter((item) => item.jobId !== jobId));
      setTotal((current) => Math.max(0, current - 1));
      // Silent refresh: the row and the count already left optimistically, so a
      // full-panel spinner over the surviving rows would be pure flicker.
      await loadPage(offsetRef.current, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not undo that decision');
    } finally {
      setUndoingIds((current) => {
        if (!current.has(jobId)) return current;
        const next = new Set(current);
        next.delete(jobId);
        return next;
      });
    }
  };

  const page = Math.floor(offset / PAGE_SIZE) + 1;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  if (loading) return <PanelLoading label="Loading declined jobs" />;

  if (error && items.length === 0) {
    return (
      <div className="mx-auto my-3 w-full max-w-sm">
        <ApplyErrorNotice
          title="Could not load your declined jobs"
          description={error}
          onRetry={() => void loadPage(offsetRef.current, true)}
        />
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="grid flex-1 place-items-center">
        <JobsEmptyState
          inline
          art="inbox"
          title="Nothing declined yet"
          hint="Jobs you decline in the match deck land here, so a mis-click stays undoable."
        />
      </div>
    );
  }

  return (
    <div className="flex w-full flex-col gap-2">
      {error && <ApplyErrorNotice title="Something went wrong" description={error} />}
      <p className="text-[length:var(--fs-xs)] text-ink3">
        <span className="font-semibold tabular-nums text-ink">{total}</span> declined · Undo sends a
        job back to your match deck.
      </p>
      <ul className="grid grid-cols-[minmax(0,1fr)] divide-y divide-[var(--jobs-hairline)] border-y border-[var(--jobs-hairline)]">
        {items.map((d) => (
          <li key={d.id} className="flex min-w-0 items-start gap-3 py-2.5">
            <CompanyAvatar
              name={d.companyName}
              logoUrl={d.companyLogoUrl}
              className="size-8 rounded-lg"
            />
            <div className="min-w-0 flex-1">
              {onOpenJob ? (
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() => onOpenJob(d.jobId)}
                  className="block max-w-full truncate text-left text-[length:var(--fs-xs)] font-medium text-ink hover:underline"
                >
                  {d.title}
                </button>
              ) : (
                <p className="truncate text-[length:var(--fs-xs)] font-medium text-ink">
                  {d.title}
                </p>
              )}
              <p className="truncate text-[12px] text-ink3">
                {d.companyName}
                {d.remote ? ' · Remote' : d.location ? ` · ${d.location}` : ''}
                {` · Declined ${fmtDate(d.createdAt)}`}
              </p>
              {d.reason && (
                <p className="mt-1 flex items-start gap-1.5 text-[12px] italic text-ink2">
                  <QuoteIcon className="mt-0.5 size-3 shrink-0 text-ink3" aria-hidden />
                  {d.reason}
                </p>
              )}
            </div>
            <button
              tabIndex={0}
              type="button"
              onClick={() => void handleUndo(d.jobId)}
              disabled={undoingIds.has(d.jobId)}
              aria-label={`Undo decline of ${d.title || 'this job'}${d.companyName ? ` at ${d.companyName}` : ''}`}
              className={APPLY_BTN_SOFT}
            >
              {undoingIds.has(d.jobId) ? (
                <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <Undo2Icon className="h-3.5 w-3.5" aria-hidden />
              )}
              Undo
            </button>
          </li>
        ))}
      </ul>
      {pages > 1 ? (
        <Pager
          page={page - 1}
          pageCount={pages}
          label="Declined jobs pages"
          previousLabel="Previous declined jobs page"
          nextLabel="Next declined jobs page"
          onPageChange={(nextPage) => setOffset(nextPage * PAGE_SIZE)}
          className="mt-1 pt-1"
        />
      ) : null}
    </div>
  );
}
