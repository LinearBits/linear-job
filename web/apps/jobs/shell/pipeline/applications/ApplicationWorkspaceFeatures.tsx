import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import {
  AlarmClockIcon,
  CheckIcon,
  ClipboardListIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useEdited } from '@jobs/hooks/useEdited';
import { useUnsavedGuard } from '@jobs/hooks/useUnsavedGuard';
import {
  addApplicationReminder,
  completeApplicationReminder,
  createInterviewPrepNote,
  deleteInterviewPrepNote,
  getAnalyticsFunnel,
  getPipelineNudges,
  listApplicationReminders,
  listInterviewPrepNotes,
  updateInterviewPrepNote,
  type ApplicationEventItem,
  type InterviewPrepNoteRecord,
  type SearchFunnelAnalytics,
} from '@jobs/shell/jobs/data/featuresApi';
import { Button } from '@linearbits/shared/ui/formControls';
import type { ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';

/* The detail sheet's section frame (applicationDetail.css), so these read like its other sections. */
const SECTION = 'ad-section grid gap-2.5 border-t border-[var(--jobs-hairline)] pt-5';
const LIST = 'divide-y divide-[var(--jobs-hairline)] text-[length:var(--fs-xs)]';
const ROW = 'py-1.5 first:pt-0 last:pb-0';

const ROUND_TYPE_LABEL: Record<string, string> = {
  recruiter: 'Recruiter',
  technical: 'Technical',
  system_design: 'System design',
  behavioral: 'Behavioral',
  hiring_manager: 'Hiring manager',
  onsite: 'Onsite',
};

const OUTCOME_LABEL: Record<string, string> = {
  upcoming: 'Upcoming',
  passed: 'Passed',
  mixed: 'Mixed',
  failed: 'Failed',
};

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

const FIELD =
  'h-8 rounded-theme border border-edge bg-panel px-2 text-[length:var(--fs-xs)] text-ink';

type PrepPatch = Pick<
  InterviewPrepNoteRecord,
  'roundName' | 'roundType' | 'outcome' | 'questionsAsked' | 'notes'
> & { rating?: number };

/** Inline editor for a saved debrief: the same fields the create form takes. */
function PrepEditForm({
  note,
  busy,
  onSave,
  onCancel,
}: {
  note: InterviewPrepNoteRecord;
  busy: boolean;
  onSave: (patch: PrepPatch) => void;
  onCancel: () => void;
}) {
  const [roundName, setRoundName] = useState(note.roundName);
  const [roundType, setRoundType] = useState(note.roundType);
  const [outcome, setOutcome] = useState<InterviewPrepNoteRecord['outcome']>(note.outcome);
  const [rating, setRating] = useState(note.rating ? String(note.rating) : '');
  const [questions, setQuestions] = useState(note.questionsAsked);
  const [notes, setNotes] = useState(note.notes);
  useUnsavedGuard(useEdited(roundName, roundType, outcome, rating, questions, notes));

  return (
    <form
      aria-label={`Edit ${note.roundName} debrief`}
      className="grid gap-2 rounded-lg bg-[var(--jobs-muted-fill)] p-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!roundName.trim()) return;
        const parsedRating = Number(rating);
        onSave({
          roundName: roundName.trim(),
          roundType,
          outcome,
          questionsAsked: questions.trim(),
          notes: notes.trim(),
          // The API only takes 1-5, so a debrief saved without one keeps none.
          ...(parsedRating > 0 ? { rating: parsedRating } : {}),
        });
      }}
    >
      <div className="flex flex-wrap gap-2">
        <input
          autoFocus
          type="text"
          value={roundName}
          onChange={(e) => setRoundName(e.target.value)}
          aria-label="Edit round name"
          className={cn(FIELD, 'min-w-[9rem] flex-1 px-2.5')}
        />
        <select
          value={roundType}
          onChange={(e) => setRoundType(e.target.value)}
          aria-label="Edit round type"
          className={FIELD}
        >
          {Object.entries(ROUND_TYPE_LABEL).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <select
          value={outcome}
          onChange={(e) => setOutcome(e.target.value as InterviewPrepNoteRecord['outcome'])}
          aria-label="Edit round outcome"
          className={FIELD}
        >
          {Object.entries(OUTCOME_LABEL).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <select
          value={rating}
          onChange={(e) => setRating(e.target.value)}
          aria-label="Edit confidence rating"
          className={FIELD}
        >
          {rating === '' ? <option value="">No rating</option> : null}
          {['5', '4', '3', '2', '1'].map((value) => (
            <option key={value} value={value}>
              {value}/5
            </option>
          ))}
        </select>
      </div>
      <input
        type="text"
        value={questions}
        onChange={(e) => setQuestions(e.target.value)}
        placeholder="Questions asked / topics"
        aria-label="Edit questions asked or topics"
        className={cn(FIELD, 'px-2.5')}
      />
      <textarea
        rows={3}
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        placeholder="Prep plan or post-interview debrief…"
        aria-label="Edit prep plan or debrief"
        className="rounded-theme border border-edge bg-panel px-2.5 py-1.5 text-[length:var(--fs-xs)] text-ink"
      />
      <div className="flex justify-end gap-2">
        <Button type="button" size="xs" variant="quiet" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" size="xs" disabled={busy || !roundName.trim()}>
          Save changes
        </Button>
      </div>
    </form>
  );
}

export function ApplicationDetailFeatures({
  applicationId,
  status,
  revision,
  signedIn,
  canWrite,
}: {
  applicationId: string;
  /** The current stage: interview prep opens ready to fill once a role is interviewing. */
  status: ApplicationStatus;
  /** The row's `updatedAt`: a server-side change (a lifecycle rule, say) reloads the lists. */
  revision?: string;
  signedIn: boolean;
  canWrite: boolean;
}) {
  const [reminders, setReminders] = useState<ApplicationEventItem[]>([]);
  const [prepNotes, setPrepNotes] = useState<InterviewPrepNoteRecord[]>([]);

  const [remNote, setRemNote] = useState('');
  const [remDue, setRemDue] = useState('');

  const [roundName, setRoundName] = useState('');
  const [roundType, setRoundType] = useState('technical');
  const [prepText, setPrepText] = useState('');
  const [questions, setQuestions] = useState('');
  const [rating, setRating] = useState('4');
  const [outcome, setOutcome] = useState('upcoming');
  const [editingPrepId, setEditingPrepId] = useState<string | null>(null);
  // The round form waits behind a button until a role reaches interviews.
  const [addingPrep, setAddingPrep] = useState(false);
  // Once a round is logged, the next one waits behind the button too.
  const prepOpen =
    addingPrep || ((status === 'interviewing' || status === 'offer') && prepNotes.length === 0);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const busyRef = useRef(false);
  useUnsavedGuard([remNote, roundName, prepText, questions].some(Boolean));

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
      refresh();
    }
  };

  const handleCompleteReminder = async (id: string) => {
    if (!canWrite) return;
    if (await runOnce(() => completeApplicationReminder(id))) refresh();
  };

  const handleAddPrep = async () => {
    if (!roundName.trim() || !canWrite) return;
    const parsedRating = Number(rating);
    const ok = await runOnce(() =>
      createInterviewPrepNote(applicationId, {
        roundName: roundName.trim(),
        roundType,
        questionsAsked: questions.trim(),
        notes: prepText.trim(),
        ...(parsedRating > 0 ? { rating: parsedRating } : {}),
        outcome,
      }),
    );
    if (ok) {
      setRoundName('');
      setQuestions('');
      setPrepText('');
      setAddingPrep(false);
      refresh();
    }
  };

  const handleUpdatePrep = async (id: string, patch: PrepPatch) => {
    if (!canWrite) return;
    if (await runOnce(() => updateInterviewPrepNote(id, patch))) {
      setEditingPrepId(null);
      refresh();
    }
  };

  const handleDeletePrep = async (note: InterviewPrepNoteRecord) => {
    if (!canWrite) return;
    if (
      !(await requestConfirm({
        title: 'Delete debrief?',
        body: `Delete the “${note.roundName}” debrief? This can’t be undone.`,
        confirmLabel: 'Delete',
      }))
    )
      return;
    if (await runOnce(() => deleteInterviewPrepNote(note.id))) refresh();
  };

  return (
    <div className="grid gap-5">
      {actionError ? (
        <p role="alert" className="text-xs text-bad">
          {actionError}
        </p>
      ) : null}
      <section data-application-section="Reminders" tabIndex={-1} className={SECTION}>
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
              placeholder="Reminder (e.g. Ping hiring manager)"
              aria-label="Reminder"
              className="h-8 min-w-[10rem] flex-1 rounded-theme border border-edge bg-panel px-2.5 text-[length:var(--fs-xs)] text-ink"
            />
            <input
              type="date"
              value={remDue}
              onChange={(e) => setRemDue(e.target.value)}
              aria-label="Reminder due date"
              className="h-8 rounded-theme border border-edge bg-panel px-2 text-[length:var(--fs-xs)] text-ink"
            />
            <Button type="submit" size="xs" disabled={busy || !remNote.trim()}>
              <PlusIcon className="mr-1 h-3 w-3" aria-hidden />
              Remind
            </Button>
          </form>
        )}
        {reminders.length === 0 && !canWrite ? (
          <p className="text-[length:var(--fs-xs)] text-ink3">No reminders.</p>
        ) : null}
        {reminders.length > 0 && (
          <ul className={LIST}>
            {reminders.map((r) => (
              <li key={r.id} className={cn(ROW, 'flex items-center justify-between gap-2')}>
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

      <section data-application-section="Interview prep" tabIndex={-1} className={SECTION}>
        <div className="ad-section__head">
          <h3 className="ad-section__title">
            <ClipboardListIcon aria-hidden />
            Interview prep & debriefs
          </h3>
          {canWrite && !prepOpen ? (
            <Button size="xs" variant="quiet" onClick={() => setAddingPrep(true)}>
              <PlusIcon className="mr-1 h-3 w-3" aria-hidden />
              Add a round
            </Button>
          ) : null}
        </div>
        {prepNotes.length === 0 && !prepOpen ? (
          <p className="text-[length:var(--fs-xs)] text-ink3">
            Plan each round and keep a debrief of what was asked.
          </p>
        ) : null}
        {canWrite && prepOpen && (
          <div className="grid gap-2 rounded-lg bg-[var(--jobs-muted-fill)] p-2.5">
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={roundName}
                onChange={(e) => setRoundName(e.target.value)}
                placeholder="Round name (e.g. System Design)"
                aria-label="Round name"
                className="h-8 min-w-[9rem] flex-1 rounded-theme border border-edge bg-panel px-2.5 text-[length:var(--fs-xs)] text-ink"
              />
              <select
                value={roundType}
                onChange={(e) => setRoundType(e.target.value)}
                aria-label="Round type"
                className="h-8 rounded-theme border border-edge bg-panel px-2 text-[length:var(--fs-xs)] text-ink"
              >
                <option value="recruiter">Recruiter</option>
                <option value="technical">Technical</option>
                <option value="system_design">System design</option>
                <option value="behavioral">Behavioral</option>
                <option value="hiring_manager">Hiring manager</option>
                <option value="onsite">Onsite</option>
              </select>
              <select
                value={outcome}
                onChange={(e) => setOutcome(e.target.value)}
                aria-label="Round outcome"
                className="h-8 rounded-theme border border-edge bg-panel px-2 text-[length:var(--fs-xs)] text-ink"
              >
                <option value="upcoming">Upcoming</option>
                <option value="passed">Passed</option>
                <option value="mixed">Mixed</option>
                <option value="failed">Failed</option>
              </select>
              <select
                value={rating}
                onChange={(e) => setRating(e.target.value)}
                aria-label="Confidence rating"
                className="h-8 rounded-theme border border-edge bg-panel px-2 text-[length:var(--fs-xs)] text-ink"
              >
                <option value="5">5/5</option>
                <option value="4">4/5</option>
                <option value="3">3/5</option>
                <option value="2">2/5</option>
                <option value="1">1/5</option>
              </select>
            </div>
            <input
              type="text"
              value={questions}
              onChange={(e) => setQuestions(e.target.value)}
              placeholder="Questions asked / topics"
              aria-label="Questions asked or topics"
              className="h-8 rounded-theme border border-edge bg-panel px-2.5 text-[length:var(--fs-xs)] text-ink"
            />
            <textarea
              rows={2}
              value={prepText}
              onChange={(e) => setPrepText(e.target.value)}
              placeholder="Prep plan or post-interview debrief…"
              aria-label="Prep plan or debrief"
              className="rounded-theme border border-edge bg-panel px-2.5 py-1.5 text-[length:var(--fs-xs)] text-ink"
            />
            <div className="flex justify-end gap-2">
              {addingPrep ? (
                <Button size="xs" variant="quiet" onClick={() => setAddingPrep(false)}>
                  Cancel
                </Button>
              ) : null}
              <Button
                size="xs"
                onClick={() => void handleAddPrep()}
                disabled={busy || !roundName.trim()}
              >
                Save round
              </Button>
            </div>
          </div>
        )}
        {prepNotes.length > 0 && (
          <ul className={LIST}>
            {prepNotes.map((p) =>
              canWrite && editingPrepId === p.id ? (
                <li key={p.id} className={ROW}>
                  <PrepEditForm
                    note={p}
                    busy={busy}
                    onSave={(patch) => void handleUpdatePrep(p.id, patch)}
                    onCancel={() => setEditingPrepId(null)}
                  />
                </li>
              ) : (
                <li key={p.id} className={ROW}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 break-words font-medium text-ink">
                      {p.roundName} ({ROUND_TYPE_LABEL[p.roundType] ?? p.roundType}) ·{' '}
                      {OUTCOME_LABEL[p.outcome] ?? p.outcome}
                      {p.rating ? ` · ${p.rating}/5` : ''}
                    </span>
                    {canWrite && (
                      <span className="flex shrink-0">
                        <button
                          tabIndex={busy ? -1 : 0}
                          type="button"
                          onClick={() => setEditingPrepId(p.id)}
                          disabled={busy}
                          aria-label={`Edit ${p.roundName}`}
                          className="grid h-7 w-7 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink disabled:opacity-50"
                        >
                          <PencilIcon className="h-3.5 w-3.5" aria-hidden />
                        </button>
                        <button
                          tabIndex={busy ? -1 : 0}
                          type="button"
                          onClick={() => void handleDeletePrep(p)}
                          disabled={busy}
                          aria-label={`Delete ${p.roundName}`}
                          className="grid h-7 w-7 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-bad disabled:opacity-50"
                        >
                          <Trash2Icon className="h-3.5 w-3.5" aria-hidden />
                        </button>
                      </span>
                    )}
                  </div>
                  {p.questionsAsked && <p className="mt-0.5 text-ink2">Q: {p.questionsAsked}</p>}
                  {p.notes && <p className="mt-0.5 text-ink3">{p.notes}</p>}
                </li>
              ),
            )}
          </ul>
        )}
      </section>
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
