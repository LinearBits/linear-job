import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { AlarmClockIcon, CheckIcon, PlusIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useUnsavedGuard } from '@jobs/hooks/useUnsavedGuard';
import {
  addApplicationReminder,
  completeApplicationReminder,
  getAnalyticsFunnel,
  getPipelineNudges,
  listApplicationReminders,
  listInterviewPrepNotes,
  type ApplicationEventItem,
  type InterviewPrepNoteRecord,
  type SearchFunnelAnalytics,
} from '@jobs/shell/jobs/data/featuresApi';
import { Button } from '@linearbits/shared/ui/formControls';
import { resolveDynamicText, type TemplateValues } from '@linearbits/shared/templates';
import type { ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import { SuggestionChips } from '@jobs/shell/hub/templates/Suggestions';
import { REMINDERS } from './applicationNoteTemplates';
import { DETAIL_LIST, DETAIL_ROW, DETAIL_SECTION } from './applicationDetailParts';
import { ApplicationPrepSection } from './ApplicationPrepSection';

function shortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
  });
}

/** A reminder due before today (local) that is still open. */
function isOverdue(reminder: ApplicationEventItem, now = new Date()): boolean {
  if (reminder.completedAt || !reminder.dueAt) return false;
  const due = new Date(reminder.dueAt);
  if (Number.isNaN(due.getTime())) return false;
  return due < new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

export function ApplicationDetailFeatures({
  applicationId,
  status,
  revision,
  signedIn,
  canWrite,
  templateContext,
}: {
  applicationId: string;
  status: ApplicationStatus;
  /** The row's `updatedAt`: a server-side change (a lifecycle rule, say) reloads the lists. */
  revision?: string;
  signedIn: boolean;
  canWrite: boolean;
  /** What a prep template can fill by itself: the company and the role. */
  templateContext?: TemplateValues | undefined;
}) {
  const [reminders, setReminders] = useState<ApplicationEventItem[]>([]);
  const [prepNotes, setPrepNotes] = useState<InterviewPrepNoteRecord[]>([]);

  const [remNote, setRemNote] = useState('');
  const [remDue, setRemDue] = useState('');
  const [dueSuggested, setDueSuggested] = useState(false);

  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const busyRef = useRef(false);
  useUnsavedGuard(Boolean(remNote || remDue));

  // One mutation at a time: a double-click otherwise posted the row twice.
  const runOnce = async (action: () => Promise<{ ok: boolean; error?: string }>) => {
    if (busyRef.current) return null;
    busyRef.current = true;
    setBusy(true);
    setActionError(null);
    try {
      const res = await action();
      if (!res.ok) setActionError(res.error || 'Could not save. Try again.');
      return res.ok;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const refresh = useCallback(() => {
    if (!signedIn) return;
    void Promise.allSettled([
      listApplicationReminders(applicationId),
      listInterviewPrepNotes(applicationId),
    ]).then(([rRes, pRes]) => {
      if (rRes.status === 'fulfilled') setReminders(rRes.value);
      if (pRes.status === 'fulfilled') setPrepNotes(pRes.value);
    });
  }, [applicationId, signedIn]);

  useEffect(() => {
    refresh();
  }, [refresh, status, revision]);

  if (!signedIn) return null;

  const handleAddReminder = async () => {
    if (!remNote.trim() || !canWrite) return;
    // A bare yyyy-mm-dd parses as UTC midnight and shows a day early west of
    // UTC; send local noon on the picked day instead.
    const ok = await runOnce(() =>
      addApplicationReminder(applicationId, {
        note: remNote.trim(),
        ...(remDue ? { dueAt: new Date(`${remDue}T12:00`).toISOString() } : {}),
      }),
    );
    if (ok) {
      setRemNote('');
      setRemDue('');
      setDueSuggested(false);
      refresh();
    }
  };

  const handleCompleteReminder = async (id: string) => {
    if (!canWrite) return;
    if (await runOnce(() => completeApplicationReminder(id))) refresh();
  };

  return (
    <div className="grid gap-5">
      {actionError ? (
        <p role="alert" className="text-xs text-bad">
          {actionError}
        </p>
      ) : null}
      <section data-application-section="Reminders" tabIndex={-1} className={DETAIL_SECTION}>
        <div className="ad-section__head">
          <h3 className="ad-section__title">
            <AlarmClockIcon aria-hidden />
            Reminders
          </h3>
        </div>
        {canWrite && (
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void handleAddReminder();
            }}
          >
            <input
              type="text"
              value={remNote}
              onChange={(e) => setRemNote(e.target.value)}
              placeholder="Send Mona the two project links"
              aria-label="Reminder"
              className="h-8 min-w-[10rem] flex-1 rounded-theme border border-edge bg-panel px-2.5 text-[length:var(--fs-xs)] text-ink"
            />
            <input
              type="date"
              value={remDue}
              onChange={(e) => {
                setRemDue(e.target.value);
                setDueSuggested(false);
              }}
              aria-label="Reminder due date"
              className="h-8 rounded-theme border border-edge bg-panel px-2 text-[length:var(--fs-xs)] text-ink"
            />
            <Button type="submit" size="xs" disabled={busy || !remNote.trim()}>
              <PlusIcon className="mr-1 h-3 w-3" aria-hidden />
              Remind
            </Button>
            <SuggestionChips
              className="w-full"
              label="Common reminders"
              options={REMINDERS.map((item) => item.label)}
              value={remNote}
              onPick={(label) => {
                const picked = REMINDERS.find((item) => item.label === label);
                setRemNote(label);
                // A day someone chose stays; the suggested one moves with the reminder.
                if (picked && (!remDue || dueSuggested)) {
                  setRemDue(resolveDynamicText(picked.due));
                  setDueSuggested(true);
                }
              }}
            />
          </form>
        )}
        {reminders.length === 0 && !canWrite ? (
          <p className="text-[length:var(--fs-xs)] text-ink3">No reminders.</p>
        ) : null}
        {reminders.length > 0 && (
          <ul className={DETAIL_LIST}>
            {reminders.map((r) => (
              <li key={r.id} className={cn(DETAIL_ROW, 'flex items-center justify-between gap-2')}>
                <div className="min-w-0">
                  <div className={r.completedAt ? 'line-through text-ink3' : 'text-ink'}>
                    {r.note}
                  </div>
                  {r.dueAt && (
                    <div
                      className={cn(
                        'tabular-nums',
                        isOverdue(r) ? 'font-medium text-warn' : 'text-ink3',
                      )}
                    >
                      {r.completedAt
                        ? 'Done · was due'
                        : isOverdue(r)
                          ? 'Overdue · was due'
                          : 'Due'}{' '}
                      {shortDate(r.dueAt)}
                    </div>
                  )}
                </div>
                {!r.completedAt && canWrite && (
                  <button
                    tabIndex={busy ? -1 : 0}
                    type="button"
                    onClick={() => void handleCompleteReminder(r.id)}
                    disabled={busy}
                    aria-label={`Mark “${r.note}” complete`}
                    className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-good disabled:opacity-50"
                  >
                    <CheckIcon className="h-3.5 w-3.5" aria-hidden />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <ApplicationPrepSection
        applicationId={applicationId}
        status={status}
        notes={prepNotes}
        canWrite={canWrite}
        busy={busy}
        runOnce={runOnce}
        onChanged={refresh}
        templateContext={templateContext}
      />
    </div>
  );
}

/** The 90-day search funnel and due follow-up nudges, for the tracker's insights popover. */
export function usePipelineIntel(signedIn: boolean): {
  funnel: SearchFunnelAnalytics | null;
  nudges: number;
} {
  const runtime = useAppRuntime();
  const query = useQuery(
    {
      queryKey: ['jobs', 'pipeline-intel'],
      queryFn: async () => {
        const [fRes, nRes] = await Promise.allSettled([
          getAnalyticsFunnel(90),
          getPipelineNudges(),
        ]);
        const n = nRes.status === 'fulfilled' ? nRes.value : null;
        return {
          funnel: fRes.status === 'fulfilled' ? (fRes.value ?? null) : null,
          nudges: (n?.reminders.length ?? 0) + (n?.staleApplications.length ?? 0),
        };
      },
      enabled: signedIn,
      staleTime: 0,
    },
    runtime.queryClient,
  );
  if (!signedIn) return { funnel: null, nudges: 0 };
  return query.data ?? { funnel: null, nudges: 0 };
}
