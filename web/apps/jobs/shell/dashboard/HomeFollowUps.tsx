import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckIcon, Clock3Icon, ExternalLinkIcon, Loader2Icon, SendIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { Button } from '@linearbits/shared/ui/formControls';
import { useToast } from '@linearbits/shared/ui/toast';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { safeExternalUrl } from '@jobs/lib/utils/url';
import { actOnFollowUp, type FollowUpQueueItem } from '@jobs/shell/jobs/data/featuresApi';
import { followUpTarget, itemKey } from '@jobs/shell/pipeline/applications/FollowUpRow';
import { trackerCardPath } from '@jobs/shell/pipeline/applications/applicationText';
import { followUpOverdueDays } from '@jobs/shell/pipeline/applications/trackerSignals';
import { CompactPrompt, HomeCard, metaClass, RowMark, RowsLabel, TileBody } from './HomeCardParts';
import type { FollowUpsTile, Tile } from './useJobsHomeData';

const MAX_ROWS = 5;
const SNOOZE_DAYS = 3;

/** "due today", "3d overdue" (calendar days, as the tracker counts), or its date. */
function dueLabel(item: FollowUpQueueItem, now: number): string {
  const at = item.dueAt ? Date.parse(item.dueAt) : Number.NaN;
  if (!Number.isFinite(at)) return item.daysWaiting > 0 ? `${item.daysWaiting}d waiting` : 'due';
  const days = followUpOverdueDays(at, now);
  if (days >= 1) return `${days}d overdue`;
  if (at <= now || new Date(at).toDateString() === new Date(now).toDateString()) return 'due today';
  return new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** What the row is about: the person to write to when there is one, else the role. */
function rowTitle(item: FollowUpQueueItem): string {
  if (followUpTarget(item).targetType === 'contact' && item.recipientName) {
    return item.recipientName;
  }
  return item.jobTitle || 'Untitled role';
}

function FollowUpItem({
  item,
  now,
  onSettled,
}: {
  item: FollowUpQueueItem;
  now: number;
  /** Only a due follow-up can be finished or snoozed here. */
  onSettled?: (() => void) | undefined;
}) {
  const { push } = useToast();
  const [pending, setPending] = useState<'done' | 'snooze' | null>(null);
  const title = rowTitle(item);
  const unsent = item.status === 'saved' || item.status === 'in_progress';
  const posting = unsent ? safeExternalUrl(item.applyUrl) : null;

  const act = async (action: 'done' | 'snooze') => {
    if (pending) return;
    setPending(action);
    const result = await actOnFollowUp({
      action,
      ...followUpTarget(item),
      ...(action === 'snooze' ? { snoozeDays: SNOOZE_DAYS } : {}),
    }).catch(() => null);
    setPending(null);
    if (!result?.ok || !result.data?.ok) {
      push('Could not save this follow-up. Try again.', 'bad');
      return;
    }
    push(
      action === 'done' ? 'Follow-up done.' : `Follow-up snoozed for ${SNOOZE_DAYS} days.`,
      'good',
    );
    onSettled?.();
  };

  return (
    <li className="jobs-follow-up">
      <Link
        to={item.applicationId ? trackerCardPath(item.applicationId) : JOBS_PATHS.followUps}
        className="jobs-follow-up__link"
      >
        <RowMark name={item.company || title} />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-baseline gap-2">
            <span
              className="min-w-0 flex-1 truncate text-[length:var(--fs-sm)] font-medium text-ink"
              title={title}
            >
              {title}
            </span>
            <span
              className={cn(
                'shrink-0 text-[length:var(--fs-xs)] tabular-nums',
                onSettled && item.priority === 1 ? 'font-medium text-warn' : 'text-ink3',
              )}
            >
              {dueLabel(item, now)}
            </span>
          </span>
          <span className={cn(metaClass, 'block truncate')} title={item.reason}>
            {[item.company, item.reason].filter(Boolean).join(' · ')}
          </span>
        </span>
      </Link>
      {onSettled ? (
        <span className="jobs-follow-up__actions">
          {posting ? (
            <a
              href={posting}
              target="_blank"
              rel="noopener noreferrer"
              className="jobs-card__link"
              aria-label={`Open the posting for ${title}`}
            >
              Open posting
              <ExternalLinkIcon className="size-3" aria-hidden />
            </a>
          ) : (
            <Link
              to={`${JOBS_PATHS.followUps}?tab=due`}
              className="jobs-card__link"
              aria-label={`Write to ${item.recipientName || item.company || title}`}
            >
              <SendIcon className="size-3" aria-hidden />
              Write
            </Link>
          )}
          <Button
            size="xs"
            variant="quiet"
            aria-disabled={pending !== null}
            className="aria-disabled:opacity-60"
            onClick={() => void act('snooze')}
            aria-label={`Snooze ${title} for ${SNOOZE_DAYS} days`}
          >
            <Clock3Icon className="size-3" aria-hidden />
            {SNOOZE_DAYS} days
          </Button>
          <Button
            size="xs"
            variant="quiet"
            aria-disabled={pending !== null}
            className="aria-disabled:opacity-60"
            data-follow-up-done=""
            onClick={() => void act('done')}
            aria-label={`Mark ${title} done`}
          >
            {pending === 'done' ? (
              <Loader2Icon className="size-3 animate-spin" aria-hidden />
            ) : (
              <CheckIcon className="size-3" aria-hidden />
            )}
            Done
          </Button>
        </span>
      ) : null}
    </li>
  );
}

/** What to chase today, finished or put off without leaving Home. */
export function HomeFollowUps({
  tile,
  now,
  onRetry,
  onChanged,
}: {
  tile: Tile<FollowUpsTile>;
  now: number;
  onRetry: () => void;
  onChanged: () => void;
}) {
  const [settled, setSettled] = useState<ReadonlySet<string>>(new Set());
  const body = useRef<HTMLDivElement>(null);
  const settledRow = useRef<number | null>(null);
  const loaded = tile.status === 'ready' ? tile.data : null;
  useEffect(() => setSettled(new Set()), [loaded]);
  const due = loaded?.due.filter((item) => !settled.has(itemKey(item))) ?? [];
  // The finished row took the focus with it: go on from the one now in its place.
  useEffect(() => {
    const row = settledRow.current;
    settledRow.current = null;
    if (row === null || document.activeElement !== document.body) return;
    const rows = body.current?.querySelectorAll<HTMLElement>('[data-follow-up-done]') ?? [];
    (rows[Math.min(row, rows.length - 1)] ?? body.current)?.focus();
  }, [settled]);
  return (
    <HomeCard
      id="home-follow-ups"
      title="Follow-ups"
      count={due.length}
      action={{ label: 'All follow-ups', to: JOBS_PATHS.followUps }}
    >
      <TileBody tile={tile} signedOut="Sign in to see your follow-ups." onRetry={onRetry}>
        {({ upcoming }) => {
          const next = upcoming.slice(0, Math.max(0, MAX_ROWS - due.length));
          return (
            <div ref={body} tabIndex={-1} className="flex flex-col gap-3 outline-none">
              {due.length > 0 ? (
                <ul aria-label="Follow-ups due" className="jobs-follow-ups">
                  {due.slice(0, MAX_ROWS).map((item, index) => (
                    <FollowUpItem
                      key={itemKey(item)}
                      item={item}
                      now={now}
                      onSettled={() => {
                        settledRow.current = index;
                        setSettled((current) => new Set(current).add(itemKey(item)));
                        onChanged();
                      }}
                    />
                  ))}
                </ul>
              ) : (
                <CompactPrompt
                  title="Nothing to chase today"
                  hint="A job shows up here a few days after you apply, or on the date you set."
                />
              )}
              {due.length > MAX_ROWS ? (
                <Link to={`${JOBS_PATHS.followUps}?tab=due`} className="jobs-card__link self-start">
                  {due.length - MAX_ROWS} more due
                </Link>
              ) : null}
              {next.length > 0 ? (
                <div className="grid gap-1">
                  <RowsLabel id="home-follow-ups-next">Coming up</RowsLabel>
                  <ul aria-labelledby="home-follow-ups-next" className="jobs-follow-ups">
                    {next.map((item) => (
                      <FollowUpItem key={itemKey(item)} item={item} now={now} />
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          );
        }}
      </TileBody>
    </HomeCard>
  );
}
