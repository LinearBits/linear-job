import { useEffect, useRef, useState } from 'react';
import { Loader2Icon, MailWarningIcon, RefreshCwIcon } from 'lucide-react';
import { leaveUnsaved } from '@jobs/hooks/useUnsavedEdits';
import { useUnsavedGuard } from '@jobs/hooks/useUnsavedGuard';
import { ApplyCard } from '../ApplyCard';
import {
  APPLY_BTN_SECONDARY,
  APPLY_BTN_SOFT,
  APPLY_ICON_BTN,
  APPLY_TEXTAREA,
  ApplyErrorNotice,
} from '../applyUi';
import type { EmailApplyReview } from './aiApplyApi';

export const AI_APPLY_EMAIL_REVIEW_LIVE_LIMIT = 200;

export function AIApplyEmailReviews({
  reviews,
  selectedId = null,
  hasMore,
  error,
  moreError,
  busy,
  refreshing,
  loadingMore,
  onRefresh,
  onLoadMore,
  onResolve,
}: {
  reviews: EmailApplyReview[];
  /** The email picked in the queue beside this list; it opens and scrolls into view. */
  selectedId?: string | null;
  hasMore: boolean;
  error: string;
  moreError: string;
  busy: string | null;
  refreshing: boolean;
  loadingMore: boolean;
  onRefresh: () => void;
  onLoadMore: () => Promise<boolean>;
  onResolve: (
    id: string,
    resolution: 'confirmed_sent' | 'confirmed_not_sent',
    note: string,
  ) => Promise<boolean>;
}) {
  const [visibleCount, setVisibleCount] = useState(10);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const [note, setNote] = useState('');
  const noteRef = useRef(note);
  noteRef.current = note;
  const lastOpenedSelectedIdRef = useRef<string | null>(null);
  const pendingConfirmIdRef = useRef<string | null>(null);
  const activeSelectedIdRef = useRef<string | null>(selectedId);
  activeSelectedIdRef.current = selectedId;
  useUnsavedGuard(note.trim() !== '');
  useEffect(() => {
    if (!selectedId) {
      lastOpenedSelectedIdRef.current = null;
      pendingConfirmIdRef.current = null;
      return;
    }
    if (lastOpenedSelectedIdRef.current === selectedId) return;
    const index = reviews.findIndex((review) => review.id === selectedId);
    if (index < 0) return;
    let frame: number | undefined;
    const scrollIntoView = () => {
      frame = window.requestAnimationFrame(() =>
        document
          .getElementById(`email-review-${selectedId}`)
          ?.closest('li')
          ?.scrollIntoView?.({ block: 'nearest' }),
      );
    };
    if (reviewingId === selectedId) {
      lastOpenedSelectedIdRef.current = selectedId;
      pendingConfirmIdRef.current = null;
      setVisibleCount((count) => Math.max(count, index + 1));
      scrollIntoView();
      return () => {
        if (frame !== undefined) window.cancelAnimationFrame(frame);
      };
    }
    const openPicked = () => {
      if (activeSelectedIdRef.current !== selectedId) return;
      pendingConfirmIdRef.current = null;
      lastOpenedSelectedIdRef.current = selectedId;
      setVisibleCount((count) => Math.max(count, index + 1));
      setReviewingId(selectedId);
      setChecked(false);
      setNote('');
      scrollIntoView();
    };
    if (noteRef.current.trim()) {
      if (pendingConfirmIdRef.current === selectedId) return;
      pendingConfirmIdRef.current = selectedId;
      leaveUnsaved(openPicked, () => {
        pendingConfirmIdRef.current = null;
        lastOpenedSelectedIdRef.current = selectedId;
      });
    } else {
      openPicked();
    }
    return () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
    };
    // Only pick changes or newly loaded reviews open a pending deep link.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, reviews]);
  if (reviews.length === 0 && !error && !hasMore) return null;

  const showReview = (id: string) => {
    const show = () => {
      setReviewingId((current) => (current === id ? null : id));
      setChecked(false);
      setNote('');
    };
    if (note.trim()) leaveUnsaved(show);
    else show();
  };
  const resolve = async (id: string, result: 'confirmed_sent' | 'confirmed_not_sent') => {
    if (!checked || !note.trim()) return;
    if (await onResolve(id, result, note.trim())) {
      setReviewingId(null);
      setChecked(false);
      setNote('');
    }
  };

  return (
    <ApplyCard
      title="Emails needing review"
      icon={MailWarningIcon}
      hint="A delivery outcome needs your confirmation before another attempt."
      actions={
        <>
          {reviews.length > 0 ? (
            <span className="text-[12px] font-medium tabular-nums text-warn">
              {reviews.length}
              {hasMore ? '+' : ''}
            </span>
          ) : null}
          <button
            tabIndex={refreshing ? -1 : 0}
            type="button"
            className={APPLY_ICON_BTN}
            aria-label="Refresh email reviews"
            onClick={onRefresh}
            disabled={refreshing}
          >
            <RefreshCwIcon className="size-3.5" aria-hidden />
          </button>
        </>
      }
    >
      {error ? (
        <ApplyErrorNotice
          title="Could not refresh email reviews"
          description={error}
          onRetry={onRefresh}
        />
      ) : null}
      {reviews.length > 0 ? (
        <ul className="flex flex-col divide-y divide-[var(--jobs-hairline)]">
          {reviews.slice(0, visibleCount).map((review) => {
            const open = reviewingId === review.id;
            return (
              <li key={review.id} className="py-2.5 first:pt-0 last:pb-0">
                <div className="flex min-w-0 flex-wrap items-start gap-2">
                  <div className="min-w-40 flex-1">
                    <strong className="block truncate text-[length:var(--fs-xs)] text-ink">
                      {review.jobTitle || 'Application'} · {review.jobCompany || 'Employer'}
                    </strong>
                    <p className="mt-0.5 text-[length:var(--fs-2xs)] leading-4 text-ink2">
                      {review.kind === 'content'
                        ? 'Prepared email content needs review before delivery.'
                        : 'Email delivery could not be confirmed.'}
                    </p>
                    {review.toAddress ? (
                      <p className="truncate text-[length:var(--fs-2xs)] text-ink3">
                        To {review.toAddress}
                      </p>
                    ) : null}
                  </div>
                  <button
                    tabIndex={0}
                    type="button"
                    className={APPLY_BTN_SOFT}
                    aria-expanded={open}
                    aria-controls={open ? `email-review-${review.id}` : undefined}
                    disabled={busy !== null}
                    onClick={() => showReview(review.id)}
                  >
                    {open ? 'Close review' : 'Review outcome'}
                  </button>
                </div>
                {open ? (
                  <div
                    id={`email-review-${review.id}`}
                    className="mt-2 border-t border-[var(--jobs-hairline)] pt-2"
                  >
                    <p className="text-[length:var(--fs-2xs)] leading-4 text-ink2">
                      {review.kind === 'content'
                        ? 'This email was held for unfinished fields. Check for an earlier delivery. Confirming it was not sent refunds the credit; an application still awaiting this email returns to Saved so you can fix its template.'
                        : 'Check the employer site or confirmation email before choosing. An earlier send may have succeeded even if the latest attempt stopped.'}
                    </p>
                    <label className="mt-2 flex items-start gap-2 text-[length:var(--fs-2xs)] text-ink2">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={checked}
                        onChange={(event) => setChecked(event.target.checked)}
                      />
                      I checked the application outcome.
                    </label>
                    <label className="mt-2 block text-[length:var(--fs-2xs)] font-medium text-ink2">
                      What did you check?
                      <textarea
                        className={`mt-1 ${APPLY_TEXTAREA}`}
                        rows={2}
                        maxLength={2000}
                        value={note}
                        onChange={(event) => setNote(event.target.value)}
                        placeholder="Record the confirmation email or employer-site result"
                      />
                    </label>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <button
                        tabIndex={0}
                        type="button"
                        className={APPLY_BTN_SECONDARY}
                        disabled={!checked || !note.trim() || busy !== null}
                        onClick={() => void resolve(review.id, 'confirmed_sent')}
                      >
                        {busy === `email-review:${review.id}` ? (
                          <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                        ) : null}
                        It was sent
                      </button>
                      <button
                        tabIndex={0}
                        type="button"
                        className={APPLY_BTN_SECONDARY}
                        disabled={!checked || !note.trim() || busy !== null}
                        onClick={() => void resolve(review.id, 'confirmed_not_sent')}
                      >
                        It was not sent
                      </button>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {reviews.length > AI_APPLY_EMAIL_REVIEW_LIVE_LIMIT ? (
        <p className="text-[length:var(--fs-2xs)] text-ink3">
          Reviews beyond the newest {AI_APPLY_EMAIL_REVIEW_LIVE_LIMIT} are a snapshot. Refresh to
          start again from the newest, then load older reviews to recheck them.
        </p>
      ) : null}
      {reviews.length > visibleCount ? (
        <button
          tabIndex={0}
          type="button"
          className={APPLY_BTN_SOFT}
          onClick={() => setVisibleCount((count) => count + 10)}
        >
          Show {Math.min(10, reviews.length - visibleCount)} more emails
        </button>
      ) : hasMore ? (
        <div className="flex flex-col gap-1.5">
          {moreError ? (
            <p role="alert" className="text-[length:var(--fs-2xs)] text-bad">
              {moreError}
            </p>
          ) : null}
          <button
            tabIndex={0}
            type="button"
            className={APPLY_BTN_SOFT}
            disabled={loadingMore || refreshing || busy !== null}
            onClick={() => {
              void onLoadMore().then((loaded) => {
                if (loaded) setVisibleCount((count) => count + 10);
              });
            }}
          >
            {loadingMore ? <Loader2Icon className="size-3.5 animate-spin" aria-hidden /> : null}
            {loadingMore
              ? 'Loading older emails…'
              : moreError
                ? 'Retry older emails'
                : 'Load older emails'}
          </button>
        </div>
      ) : null}
    </ApplyCard>
  );
}
