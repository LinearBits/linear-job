import { lazy, Suspense, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { BellRingIcon } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { Skeleton } from '@linearbits/design/components';
import { useToast } from '@linearbits/shared/ui/toast';
import { notifyApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import { FollowUpRow, followUpTarget, itemKey } from './FollowUpRow';
import {
  actOnFollowUp,
  listFollowUpQueue,
  type FollowUpQueueItem,
} from '@jobs/shell/jobs/data/featuresApi';
import { usePrivateFollowUps } from '@jobs/shell/privateWorkspace/usePrivateFollowUps';
import { JobsSegmented } from '@jobs/design/components/JobsCommandRow';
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
  const invalidateFollowUpQueries = (applicationId?: string) => {
    void runtime.queryClient.invalidateQueries({ queryKey: ['jobs', 'follow-up-queue'] });
    void runtime.queryClient.invalidateQueries({ queryKey: ['jobs', 'follow-up-history'] });
    void runtime.queryClient.invalidateQueries({ queryKey: ['jobs', 'applications-page'] });
    if (applicationId) {
      void runtime.queryClient.invalidateQueries({
        queryKey: ['jobs', 'application-posting', applicationId],
      });
    }
    notifyApplicationsChanged(applicationId ? [applicationId] : undefined);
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
    invalidateFollowUpQueries(item.applicationId);
    push('Email sent and follow-up recorded.', 'good');
  };

  const filters: { id: QueueFilter; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'urgent', label: 'Due / Urgent' },
    { id: 'in_progress', label: 'In progress' },
    { id: 'interviews', label: 'Interviews' },
    { id: 'applied', label: 'Applied' },
    { id: 'contacts', label: 'Contacts' },
    { id: 'saved', label: 'Saved leads' },
  ];
  if (ready) filters.push({ id: 'private', label: 'Private' });

  return (
    <>
      <PipelineDialog
        title="Follow-up queue"
        description="Review reminders, prepare a message and record the outcome."
        icon={BellRingIcon}
        hue="amber"
        loading={queueQuery.isFetching}
        onClose={onClose}
        className="max-w-3xl"
      >
        <div
          className="jobs-dialog__body ph-no-capture grid min-w-0 gap-3 text-[length:var(--fs-xs)]"
          data-analytics-sensitive="true"
          data-route-replay="blocked"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            <JobsSegmented
              label="Filter follow-up queue"
              size="sm"
              value={filter}
              onChange={setFilter}
              options={filters.map(({ id, label }) => ({
                id,
                label,
                badge: items === null && id !== 'private' ? '…' : count(id),
              }))}
            />
            <a
              href="/jobs/pipeline/follow-ups"
              onClick={onClose}
              className="ms-auto px-2 py-1 text-[12px] font-medium text-accent hover:underline"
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
                  onRemove={() => {
                    removeLocally(itemKey(item));
                    invalidateFollowUpQueries(item.applicationId);
                  }}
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
        <Suspense
          fallback={
            <div
              role="status"
              className="fixed bottom-4 end-4 z-[var(--z-modal,100)] rounded-full border border-edge bg-panel px-3 py-1.5 text-[12px] text-ink2 shadow-sm"
            >
              Loading composer…
            </div>
          }
        >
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
