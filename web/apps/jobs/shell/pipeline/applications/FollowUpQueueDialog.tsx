import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  BellRing,
  Check,
  Clock3,
  Copy,
  ExternalLink,
  Loader2,
  Mail,
  Send,
  Sparkles,
  UserRound,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { Skeleton } from '@linearbits/design/components';
import { cn } from '@/lib/utils/cn';
import { useToast } from '@linearbits/shared/ui/toast';
import { safeExternalUrl } from '@jobs/lib/utils/url';
import {
  actOnFollowUp,
  listFollowUpQueue,
  type FollowUpQueueItem,
} from '@jobs/shell/jobs/data/featuresApi';
import { contractTypeLabel, employmentTypeLabel } from '@jobs/shell/jobs/data/jobLabels';
import { usePrivateFollowUps } from '@jobs/shell/privateWorkspace/usePrivateFollowUps';
import { PipelineDialog } from '../PipelineDialog';
import type { ComposeInitial } from '../inbox/EmailComposeDialog';
import { PrivateFollowUpRows, privateQueueGroups } from './PrivateFollowUpRows';

const EmailComposeDialog = lazy(() =>
  import('../inbox/EmailComposeDialog').then((m) => ({ default: m.EmailComposeDialog })),
);

const CADENCE_LABELS: Record<string, string> = {
  explicit_reminder: 'Scheduled follow-up',
  post_interview_thank_you: 'Post-interview thank you',
  applied_fast_checkin_3d: '3-day fast check-in',
  applied_checkin_7d: '7-day check-in',
  applied_checkin_14d: '14-day gentle nudge',
  interview_awaiting_reply: 'Awaiting round update',
  offer_checkin: 'Offer clarification',
  saved_lead_unapplied: 'Saved lead · apply next',
  contact_follow_up: 'Contact follow-up',
};

type QueueFilter = 'all' | 'urgent' | 'interviews' | 'applied' | 'contacts' | 'saved' | 'private';

function followUpTarget(item: FollowUpQueueItem) {
  if (
    item.targetType === 'contact' ||
    (!item.targetType && item.contactId && !item.applicationId)
  ) {
    return {
      targetType: 'contact' as const,
      ...(item.contactId ? { contactId: item.contactId } : {}),
    };
  }
  return { targetType: 'application' as const, applicationId: item.applicationId };
}

function itemKey(item: FollowUpQueueItem): string {
  return (
    item.id ||
    `${item.targetType ?? 'application'}:${item.applicationId || item.contactId}:${item.cadenceKind}`
  );
}

export function FollowUpQueueDialog({
  open,
  onClose,
  onOpenApplication,
}: {
  open: boolean;
  onClose: () => void;
  onOpenApplication?: (appId: string) => void;
}) {
  const { push } = useToast();
  const [items, setItems] = useState<FollowUpQueueItem[] | null>(null);
  const [selection, setFilter] = useState<QueueFilter>('all');
  const workspace = usePrivateFollowUps(open);
  const ready = workspace.status === 'ready';
  const filter = selection === 'private' && !ready ? 'all' : selection;
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [polishingKey, setPolishingKey] = useState<string | null>(null);
  const [compose, setCompose] = useState<{
    item: FollowUpQueueItem;
    initial: ComposeInitial;
  } | null>(null);

  const reload = useCallback(() => {
    void listFollowUpQueue().then((rows) => setItems(rows));
  }, []);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void listFollowUpQueue().then((rows) => {
      if (active) setItems(rows);
    });
    return () => {
      active = false;
    };
  }, [open]);

  const groups = useMemo(() => {
    const list = items ?? [];
    return {
      all: list,
      urgent: list.filter((it) => it.priority === 1),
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
    setItems((prev) => (prev ? prev.filter((it) => itemKey(it) !== key) : prev));
  };

  const copyDraft = async (item: FollowUpQueueItem) => {
    try {
      await navigator.clipboard.writeText(`${item.suggestedSubject}\n\n${item.suggestedBody}`);
      push('Follow-up draft copied to clipboard.', 'good');
    } catch {
      push('Could not copy follow-up draft.', 'bad');
    }
  };

  const handleDone = async (item: FollowUpQueueItem) => {
    const key = itemKey(item);
    setBusyKey(key);
    const res = await actOnFollowUp({
      action: 'done',
      ...followUpTarget(item),
      note: `Completed ${CADENCE_LABELS[item.cadenceKind] ?? item.cadenceKind}`,
    });
    setBusyKey(null);
    if (!res.ok) {
      push(res.error || 'Could not mark follow-up done.', 'bad');
      return;
    }
    removeLocally(key);
    push('Follow-up marked done.', 'good');
  };

  const handleSnooze = async (item: FollowUpQueueItem, snoozeDays: number) => {
    const key = itemKey(item);
    setBusyKey(key);
    const res = await actOnFollowUp({
      action: 'snooze',
      ...followUpTarget(item),
      snoozeDays,
    });
    setBusyKey(null);
    if (!res.ok) {
      push(res.error || 'Could not snooze follow-up.', 'bad');
      return;
    }
    removeLocally(key);
    push(`Snoozed for ${snoozeDays} days (synced).`, 'info');
  };

  const handleCopyAndOpenLinkedIn = async (item: FollowUpQueueItem) => {
    const key = itemKey(item);
    try {
      await navigator.clipboard.writeText(item.suggestedBody);
    } catch {
      // Ignore clipboard failures and still open LinkedIn.
    }
    const safeLinkedin = safeExternalUrl(item.linkedinUrl);
    if (safeLinkedin) {
      window.open(safeLinkedin, '_blank', 'noopener,noreferrer');
    }
    setBusyKey(key);
    const res = await actOnFollowUp({
      action: 'log_outreach',
      ...followUpTarget(item),
      channel: 'linkedin',
      note: item.suggestedBody.slice(0, 300),
      followUpDays: 5,
    });
    setBusyKey(null);
    if (res.ok) {
      removeLocally(key);
      push('Message copied, LinkedIn opened, and outreach logged (next check-in in 5d).', 'good');
    } else {
      push('Message copied and LinkedIn opened.', 'info');
    }
  };

  const handlePolish = async (item: FollowUpQueueItem) => {
    const key = itemKey(item);
    setPolishingKey(key);
    const res = await actOnFollowUp({
      action: 'polish_ai',
      subject: item.suggestedSubject,
      body: item.suggestedBody,
      jobTitle: item.jobTitle,
      company: item.company,
    });
    setPolishingKey(null);
    if (!res.ok || !res.data) {
      push(res.ok ? 'Could not polish draft.' : res.error || 'Could not polish draft.', 'bad');
      return;
    }
    const data = res.data;
    setItems((prev) =>
      prev
        ? prev.map((it) =>
            itemKey(it) === key
              ? {
                  ...it,
                  suggestedSubject: data.subject || it.suggestedSubject,
                  suggestedBody: data.body || it.suggestedBody,
                }
              : it,
          )
        : prev,
    );
    push(
      data.polished
        ? 'Draft polished with AI.'
        : 'Using ready-to-send draft (connect an AI key in Settings to enable AI polish).',
      data.polished ? 'good' : 'info',
    );
  };

  const filterTabs: { id: QueueFilter; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'urgent', label: 'Due / Urgent' },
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
        description="Plan reviews and log outreach."
        icon={BellRing}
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
                <span className="tabular-nums opacity-75">{count(tab.id)}</span>
              </button>
            ))}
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

          {filter === 'private' ? null : items === null ? (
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
              {filtered.map((item) => {
                const key = itemKey(item);
                const busy = busyKey === key;
                const typeTag = item.contractType
                  ? contractTypeLabel(item.contractType)
                  : item.employmentType
                    ? employmentTypeLabel(item.employmentType)
                    : '';
                return (
                  <li key={key} className="grid gap-2 px-3 py-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {item.targetType === 'contact' ? (
                            <UserRound className="h-3.5 w-3.5 text-ink3" aria-hidden />
                          ) : null}
                          <span className="text-[13px] font-semibold text-ink">
                            {item.jobTitle} · {item.company}
                          </span>
                          <span
                            className={cn(
                              'rounded-full px-2 py-0.5 text-[11px] font-medium',
                              item.priority === 1
                                ? 'bg-warn/15 text-warn'
                                : 'bg-[var(--jobs-muted-fill)] text-ink2',
                            )}
                          >
                            {CADENCE_LABELS[item.cadenceKind] ?? item.cadenceKind}
                          </span>
                          {item.leadPriority === 'high' ? (
                            <span className="rounded-full bg-warn/15 px-1.5 py-0.5 text-[10px] font-semibold text-warn">
                              P1
                            </span>
                          ) : null}
                          {typeTag ? (
                            <span className="rounded-full bg-panel2 px-1.5 py-0.5 text-[10px] font-medium text-ink3">
                              {typeTag}
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-0.5 text-ink3">
                          {item.reason.includes(`${item.daysWaiting}d`) || item.daysWaiting === 0
                            ? item.reason
                            : `${item.reason} (${item.daysWaiting}d waiting)`}
                        </p>
                        <p className="mt-0.5 flex min-w-0 items-center gap-1 text-ink2">
                          <Mail className="h-3 w-3 shrink-0 text-ink3" aria-hidden />
                          <span className="truncate" title={item.suggestedBody}>
                            {item.suggestedSubject}
                          </span>
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.applicationId && onOpenApplication ? (
                        <Button
                          size="xs"
                          variant="quiet"
                          onClick={() => {
                            onClose();
                            onOpenApplication(item.applicationId);
                          }}
                        >
                          Open
                        </Button>
                      ) : null}
                      <Button size="xs" variant="quiet" onClick={() => void copyDraft(item)}>
                        <Copy className="h-3 w-3" aria-hidden />
                        Copy
                      </Button>
                      <Button
                        size="xs"
                        variant="quiet"
                        disabled={polishingKey === key || busy}
                        onClick={() => void handlePolish(item)}
                      >
                        {polishingKey === key ? (
                          <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                        ) : (
                          <Sparkles className="h-3 w-3" aria-hidden />
                        )}
                        Polish
                      </Button>
                      {safeExternalUrl(item.linkedinUrl) ? (
                        <Button
                          size="xs"
                          variant="quiet"
                          disabled={busy}
                          onClick={() => void handleCopyAndOpenLinkedIn(item)}
                        >
                          <ExternalLink className="h-3 w-3" aria-hidden />
                          Copy &amp; LinkedIn
                        </Button>
                      ) : null}
                      <Button
                        size="xs"
                        variant="primary"
                        disabled={busy}
                        onClick={() =>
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
                      >
                        <Send className="h-3 w-3" aria-hidden />
                        Draft
                      </Button>
                      <span className="ml-auto flex items-center gap-1">
                        <Button
                          size="xs"
                          variant="quiet"
                          disabled={busy}
                          onClick={() => void handleSnooze(item, 3)}
                        >
                          <Clock3 className="h-3 w-3" aria-hidden />
                          Snooze 3d
                        </Button>
                        <Button
                          size="xs"
                          variant="quiet"
                          disabled={busy}
                          onClick={() => void handleDone(item)}
                        >
                          {busy ? (
                            <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                          ) : (
                            <Check className="h-3 w-3" aria-hidden />
                          )}
                          Done
                        </Button>
                      </span>
                    </div>
                  </li>
                );
              })}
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
            onSent={() => {
              const { item } = compose;
              setCompose(null);
              removeLocally(itemKey(item));
              push('Follow-up queued in Apply Inbox.', 'good');
              void actOnFollowUp({
                action: 'log_outreach',
                ...followUpTarget(item),
                channel: 'email',
                note: item.suggestedSubject.slice(0, 300),
              }).finally(reload);
            }}
          />
        </Suspense>
      ) : null}
    </>
  );
}
