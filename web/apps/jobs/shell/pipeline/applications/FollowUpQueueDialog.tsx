import { lazy, Suspense, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { BellRingIcon } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { Skeleton } from '@linearbits/design/components';
import { cn } from '@/lib/utils/cn';
import { useToast } from '@linearbits/shared/ui/toast';
import { FollowUpRow, followUpTarget, itemKey } from './FollowUpRow';
import {
  actOnFollowUp,
  listFollowUpQueue,
  type FollowUpQueueItem,
} from '@jobs/shell/jobs/data/featuresApi';
import { usePrivateFollowUps } from '@jobs/shell/privateWorkspace/usePrivateFollowUps';
import { PipelineDialog } from '../PipelineDialog';
import type { ComposeInitial } from '../inbox/EmailComposeDialog';
import { PrivateFollowUpRows, privateQueueGroups } from './PrivateFollowUpRows';

const EmailComposeDialog = lazy(() =>
  import('../inbox/EmailComposeDialog').then((m) => ({ default: m.EmailComposeDialog })),
);

type QueueFilter =
  | 'all'
  | 'urgent'
  | 'in_progress'
  | 'interviews'
  | 'applied'
  | 'contacts'
  | 'saved'
  | 'private';

export function FollowUpQueueDialog({
  open,
  onClose,
  onOpenApplication,
}: {
  open: boolean;
  onClose: () => void;
  onOpenApplication?: (appId: string) => void;
}) {
  const runtime = useAppRuntime();
  const { push } = useToast();
  const [selection, setFilter] = useState<QueueFilter>('all');
  const workspace = usePrivateFollowUps(open);
  const ready = workspace.status === 'ready';
  const filter = selection === 'private' && !ready ? 'all' : selection;
  const [compose, setCompose] = useState<{
    item: FollowUpQueueItem;
    initial: ComposeInitial;
  } | null>(null);

  const queueQuery = useQuery(
    {
      queryKey: ['jobs', 'follow-up-queue'],
      queryFn: ({ signal }) => listFollowUpQueue(signal),
      enabled: open,
      staleTime: 0,
      gcTime: 0,
    },
    runtime.queryClient,
  );
  const items = open ? (queueQuery.data ?? null) : null;
  const loadFailed = open && queueQuery.isError && !queueQuery.isFetching;

  const groups = useMemo(() => {
    const list = items ?? [];
    return {
      all: list,
      urgent: list.filter((it) => it.priority === 1),
      in_progress: list.filter((it) => it.cadenceKind === 'in_progress_incomplete'),
      interviews: list.filter(
        (it) =>
          it.cadenceKind === 'post_interview_thank_you' ||
          it.cadenceKind === 'interview_awaiting_reply' ||
          it.cadenceKind === 'offer_checkin',
      ),
      applied: list.filter((it) => it.cadenceKind.startsWith('applied_')),
      contacts: list.filter(
        (it) => it.targetType === 'contact' || it.cadenceKind === 'contact_follow_up',
      ),
      saved: list.filter((it) => it.cadenceKind === 'saved_lead_unapplied'),
      private: [],
    };
  }, [items]);

  if (!open) return null;

  // Combine counts only. Private records must never become application or contact
  // targets for the shared queue, AI, clipboard or mail actions below.
  const personal = privateQueueGroups(ready ? workspace.items : []);
  const filtered = groups[filter];
  const count = (id: QueueFilter) => groups[id].length + personal[id].length;
  const removeLocally = (key: string) => {
    runtime.queryClient.setQueryData<FollowUpQueueItem[]>(['jobs', 'follow-up-queue'], (prev) =>
      prev ? prev.filter((it) => itemKey(it) !== key) : prev,
    );
  };

  const recordSentEmail = async (item: FollowUpQueueItem) => {
    const result = await actOnFollowUp({
      action: 'log_outreach',
      ...followUpTarget(item),
      channel: 'email',
      note: item.suggestedSubject.slice(0, 300),
    }).catch(() => null);
    if (!result?.ok || !result.data?.ok) {
      push('Email sent. Could not update the reminder. Mark it done without sending again.', 'bad');
      return;
    }
    removeLocally(itemKey(item));
    push('Email sent and follow-up recorded.', 'good');
  };

  const filterTabs: { id: QueueFilter; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'urgent', label: 'Due / Urgent' },
    { id: 'in_progress', label: 'In progress' },
    { id: 'interviews', label: 'Interviews' },
    { id: 'applied', label: 'Applied' },
    { id: 'contacts', label: 'Contacts' },
    { id: 'saved', label: 'Saved leads' },
  ];
  if (ready) filterTabs.push({ id: 'private', label: 'Private' });

  return (
    <>
      <PipelineDialog
        title="Follow-up queue"
        description="Review reminders, prepare a message and record the outcome."
        icon={BellRingIcon}
        onClose={onClose}
        className="max-w-3xl"
      >
        <div
          className="jobs-dialog__body ph-no-capture grid min-w-0 gap-3 text-[length:var(--fs-xs)]"
          data-analytics-sensitive="true"
          data-route-replay="blocked"
        >
          <div role="tablist" aria-label="Filter follow-up queue" className="flex flex-wrap gap-1">
            {filterTabs.map((tab, index) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={filter === tab.id}
                tabIndex={filter === tab.id ? 0 : -1}
                onClick={() => setFilter(tab.id)}
                onKeyDown={(event) => {
                  const size = filterTabs.length;
                  const targets: Record<string, number> = {
                    Home: 0,
                    End: size - 1,
                    ArrowLeft: (index + size - 1) % size,
                    ArrowRight: (index + 1) % size,
                  };
                  const next = targets[event.key];
                  if (typeof next !== 'number') return;
                  event.preventDefault();
                  setFilter(filterTabs[next]!.id);
                  event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
                }}
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium transition-colors',
                  filter === tab.id
                    ? 'border-[var(--jh-line)] bg-[var(--jobs-muted-fill)] text-ink'
                    : 'border-edge bg-panel text-ink3 hover:text-ink',
                )}
              >
                {tab.label}
                <span className="tabular-nums opacity-75">
                  {items === null && tab.id !== 'private' ? '…' : count(tab.id)}
                </span>
              </button>
            ))}
            <a
              href="/jobs/pipeline/follow-ups"
              onClick={onClose}
              className="ml-auto px-2 py-1 text-[11px] font-medium text-accent hover:underline"
            >
              Open full Follow-ups &amp; History →
            </a>
          </div>

          {workspace.status === 'loading' ? (
            <p role="status" className="text-ink3">
              Checking private reminders…
            </p>
          ) : workspace.status === 'error' ? (
            <div role="alert" className="flex flex-wrap items-center gap-2">
              {workspace.error || 'Couldn’t load private reminders.'}
              <Button size="xs" onClick={workspace.retry}>
                Retry
              </Button>
            </div>
          ) : ready ? (
            <PrivateFollowUpRows
              items={personal[filter]}
              showAll={filter === 'private'}
              canCollapse={filtered.length > 0}
              workspace={workspace}
            />
          ) : null}

          {filter === 'private' ? null : loadFailed ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-edge p-3"
            >
              Couldn’t load application and contact reminders.
              <Button size="xs" onClick={() => void queueQuery.refetch()}>
                Retry
              </Button>
            </div>
          ) : items === null ? (
            <div className="grid gap-2" role="status" aria-label="Loading follow-up queue">
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-20 w-full" />
            </div>
          ) : filtered.length === 0 ? (
            count(filter) === 0 &&
            (ready || workspace.status === 'hidden') && (
              <p className="py-6 text-center text-ink3">
                {count('all') === 0
                  ? 'You are caught up — no applications or contacts need a follow-up right now.'
                  : 'No follow-ups in this category.'}
              </p>
            )
          ) : (
            <ul className="grid divide-y divide-[var(--jobs-hairline)] rounded-lg border border-edge">
              {filtered.map((item) => (
                <FollowUpRow
                  key={itemKey(item)}
                  item={item}
                  onRemove={() => removeLocally(itemKey(item))}
                  onOpen={
                    onOpenApplication && item.applicationId
                      ? () => {
                          onClose();
                          onOpenApplication(item.applicationId);
                        }
                      : undefined
                  }
                  onChange={(updated) =>
                    runtime.queryClient.setQueryData<FollowUpQueueItem[]>(
                      ['jobs', 'follow-up-queue'],
                      (prev) =>
                        prev?.map((row) => (itemKey(row) === itemKey(item) ? updated : row)) ??
                        prev,
                    )
                  }
                  onCompose={() =>
                    setCompose({
                      item,
                      initial: {
                        ...(item.applicationId ? { applicationId: item.applicationId } : {}),
                        ...(item.recipientEmail ? { to: item.recipientEmail } : {}),
                        subject: item.suggestedSubject,
                        body: item.suggestedBody,
                      },
                    })
                  }
                />
              ))}
            </ul>
          )}
        </div>
      </PipelineDialog>

      {compose ? (
        <Suspense fallback={null}>
          <EmailComposeDialog
            isOpen
            initial={compose.initial}
            onClose={() => setCompose(null)}
            onSent={() => void recordSentEmail(compose.item)}
          />
        </Suspense>
      ) : null}
    </>
  );
}
