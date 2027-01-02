import { useState } from 'react';
import { ClipboardListIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import { cn } from '@/lib/utils/cn';
import type { TemplateValues } from '@linearbits/shared/templates';
import { Button } from '@linearbits/shared/ui/formControls';
import { useEdited } from '@jobs/hooks/useEdited';
import { useUnsavedGuard } from '@jobs/hooks/useUnsavedGuard';
import {
  createInterviewPrepNote,
  deleteInterviewPrepNote,
  updateInterviewPrepNote,
  type InterviewPrepNoteRecord,
} from '@jobs/shell/jobs/data/featuresApi';
import type { ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import { SuggestionChips } from '@jobs/shell/hub/templates/Suggestions';
import { TextTemplateTools } from '@jobs/shell/hub/templates/TextTemplateTools';
import { PREP_NOTE_CATEGORIES, PREP_NOTE_TEMPLATES } from '../interviews/interviewNoteTemplates';
import { DETAIL_LIST, DETAIL_ROW, DETAIL_SECTION } from './applicationDetailParts';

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

/** Round names people use most, with the type each one belongs to. */
const ROUNDS = [
  { name: 'Recruiter call', type: 'recruiter' },
  { name: 'Coding interview', type: 'technical' },
  { name: 'Take-home review', type: 'technical' },
  { name: 'System design', type: 'system_design' },
  { name: 'Behavioral interview', type: 'behavioral' },
  { name: 'Hiring manager', type: 'hiring_manager' },
  { name: 'Final day', type: 'onsite' },
] as const;

/** The server's limit for a round's notes and its questions. */
const PREP_MAX_LENGTH = 8_000;

const FIELD =
  'h-8 rounded-theme border border-edge bg-panel px-2 text-[length:var(--fs-xs)] text-ink placeholder:text-ink3';

type PrepPatch = Pick<
  InterviewPrepNoteRecord,
  'roundName' | 'roundType' | 'outcome' | 'questionsAsked' | 'notes'
> & { rating?: number; scheduledAt?: string | null };

function toDateTimeLocalInput(iso?: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function labelOptions(labels: Record<string, string>) {
  return Object.entries(labels).map(([value, label]) => (
    <option key={value} value={value}>
      {label}
    </option>
  ));
}

/** One round: a new one, or `note` opened for editing. */
function PrepRoundForm({
  note,
  busy,
  templateContext,
  onSave,
  onCancel,
}: {
  note?: InterviewPrepNoteRecord | undefined;
  busy: boolean;
  templateContext?: TemplateValues | undefined;
  onSave: (patch: PrepPatch) => void;
  onCancel?: (() => void) | undefined;
}) {
  const [roundName, setRoundName] = useState(note?.roundName ?? '');
  const [roundType, setRoundType] = useState(note?.roundType ?? 'technical');
  const [outcome, setOutcome] = useState<InterviewPrepNoteRecord['outcome']>(
    note?.outcome ?? 'upcoming',
  );
  const [rating, setRating] = useState(note?.rating ? String(note.rating) : '');
  const initialScheduledAt = toDateTimeLocalInput(note?.scheduledAt);
  const [scheduledAt, setScheduledAt] = useState(initialScheduledAt);
  const [questions, setQuestions] = useState(note?.questionsAsked ?? '');
  const [notes, setNotes] = useState(note?.notes ?? '');
  const edited = useEdited(roundName, roundType, outcome, rating, scheduledAt, questions, notes);
  useUnsavedGuard(note ? edited : Boolean(roundName || scheduledAt || questions || notes));
  const label = (text: string) => (note ? `Edit ${text.toLowerCase()}` : text);

  return (
    <form
      aria-label={note ? `Edit ${note.roundName} debrief` : 'Add an interview round'}
      className="grid gap-2 rounded-lg bg-[var(--jobs-muted-fill)] p-2.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!roundName.trim()) return;
        const parsedRating = Number(rating);
        const parsedDate = scheduledAt ? new Date(scheduledAt) : null;
        if (parsedDate && Number.isNaN(parsedDate.getTime())) return;
        onSave({
          roundName: roundName.trim(),
          roundType,
          outcome,
          questionsAsked: questions.trim(),
          notes: notes.trim(),
          // The API only takes 1-5, so a debrief saved without one keeps none.
          ...(parsedRating > 0 ? { rating: parsedRating } : {}),
          ...(scheduledAt !== initialScheduledAt
            ? { scheduledAt: parsedDate ? parsedDate.toISOString() : null }
            : {}),
        });
      }}
    >
      <div className="flex flex-wrap gap-2">
        <input
          name="roundName"
          autoFocus={Boolean(note)}
          type="text"
          value={roundName}
          onChange={(event) => setRoundName(event.target.value)}
          placeholder="System design with Omar"
          aria-label={label('Round name')}
          className={cn(FIELD, 'min-w-[9rem] flex-1 px-2.5')}
        />
        <select
          name="roundType"
          value={roundType}
          onChange={(event) => setRoundType(event.target.value)}
          aria-label={label('Round type')}
          className={FIELD}
        >
          {labelOptions(ROUND_TYPE_LABEL)}
        </select>
        <select
          name="roundOutcome"
          value={outcome}
          onChange={(event) => setOutcome(event.target.value as InterviewPrepNoteRecord['outcome'])}
          aria-label={label('Round outcome')}
          className={FIELD}
        >
          {labelOptions(OUTCOME_LABEL)}
        </select>
        <select
          name="roundRating"
          value={rating}
          onChange={(event) => setRating(event.target.value)}
          aria-label={label('Confidence rating')}
          className={FIELD}
        >
          {note?.rating ? null : <option value="">No rating</option>}
          {['5', '4', '3', '2', '1'].map((value) => (
            <option key={value} value={value}>
              {value}/5
            </option>
          ))}
        </select>
      </div>
      {note ? null : (
        <SuggestionChips
          label="Common rounds"
          options={ROUNDS.map((round) => round.name)}
          value={roundName}
          onPick={(name) => {
            const round = ROUNDS.find((item) => item.name === name);
            if (!round) return;
            setRoundName(round.name);
            setRoundType(round.type);
          }}
        />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-[length:var(--fs-xs)] text-ink3">
          <span>Scheduled</span>
          <input
            name="roundScheduledAt"
            type="datetime-local"
            value={scheduledAt}
            onChange={(event) => setScheduledAt(event.target.value)}
            aria-label={label('Scheduled time')}
            className={cn(FIELD, 'tabular-nums')}
          />
        </label>
        {scheduledAt ? (
          <Button type="button" size="xs" variant="quiet" onClick={() => setScheduledAt('')}>
            Clear date
          </Button>
        ) : null}
      </div>
      <input
        name="roundQuestions"
        type="text"
        value={questions}
        maxLength={PREP_MAX_LENGTH}
        onChange={(event) => setQuestions(event.target.value)}
        placeholder="Rate limiter, a time I disagreed, why this team"
        aria-label={label('Questions asked or topics')}
        className={cn(FIELD, 'px-2.5')}
      />
      <textarea
        name="roundNotes"
        rows={note ? 4 : 3}
        value={notes}
        maxLength={PREP_MAX_LENGTH}
        onChange={(event) => setNotes(event.target.value)}
        placeholder="Before: practice one design out loud. After: what they asked and what I would change."
        aria-label={label('Prep plan or debrief')}
        className="rounded-theme border border-edge bg-panel px-2.5 py-1.5 text-[length:var(--fs-xs)] text-ink placeholder:text-ink3"
      />
      <div className="flex flex-wrap items-center gap-2">
        <TextTemplateTools
          surface="application-prep"
          templates={PREP_NOTE_TEMPLATES}
          categories={PREP_NOTE_CATEGORIES}
          context={templateContext}
          noun="note"
          value={notes}
          onChange={setNotes}
          maxLength={PREP_MAX_LENGTH}
          disabled={busy}
          label="Plans and debriefs"
        />
        <div className="ms-auto flex gap-2">
          {onCancel ? (
            <Button type="button" size="xs" variant="quiet" onClick={onCancel} disabled={busy}>
              Cancel
            </Button>
          ) : null}
          <Button type="submit" size="xs" disabled={busy || !roundName.trim()}>
            {note ? 'Save changes' : 'Save round'}
          </Button>
        </div>
      </div>
    </form>
  );
}

function PrepNoteRow({
  note,
  busy,
  canWrite,
  onEdit,
  onDelete,
}: {
  note: InterviewPrepNoteRecord;
  busy: boolean;
  canWrite: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 break-words font-medium text-ink">
          {note.roundName} ({ROUND_TYPE_LABEL[note.roundType] ?? note.roundType}) ·{' '}
          {OUTCOME_LABEL[note.outcome] ?? note.outcome}
          {note.rating ? ` · ${note.rating}/5` : ''}
        </span>
        {canWrite && (
          <span className="flex shrink-0">
            <button
              tabIndex={busy ? -1 : 0}
              type="button"
              onClick={onEdit}
              disabled={busy}
              aria-label={`Edit ${note.roundName}`}
              className="grid h-7 w-7 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink disabled:opacity-50"
            >
              <PencilIcon className="h-3.5 w-3.5" aria-hidden />
            </button>
            <button
              tabIndex={busy ? -1 : 0}
              type="button"
              onClick={onDelete}
              disabled={busy}
              aria-label={`Delete ${note.roundName}`}
              className="grid h-7 w-7 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-bad disabled:opacity-50"
            >
              <Trash2Icon className="h-3.5 w-3.5" aria-hidden />
            </button>
          </span>
        )}
      </div>
      {note.scheduledAt && (
        <p className="mt-0.5 text-[length:var(--fs-xs)] tabular-nums text-ink3">
          {new Date(note.scheduledAt).toLocaleString()}
        </p>
      )}
      {note.questionsAsked && <p className="mt-0.5 text-ink2">Q: {note.questionsAsked}</p>}
      {note.notes && (
        <p className="mt-0.5 whitespace-pre-line break-words text-ink3">{note.notes}</p>
      )}
    </>
  );
}

/** Interview rounds kept with an application: the plan before, the debrief after. */
export function ApplicationPrepSection({
  applicationId,
  status,
  notes,
  loadFailed,
  canWrite,
  busy,
  runOnce,
  onChanged,
  templateContext,
}: {
  applicationId: string;
  /** The current stage: the form opens ready to fill once a role is interviewing. */
  status: ApplicationStatus;
  notes: readonly InterviewPrepNoteRecord[];
  /** The saved rounds may be missing, so an empty list is no reason to open the form. */
  loadFailed: boolean;
  canWrite: boolean;
  busy: boolean;
  /** Runs one write at a time and reports its error. */
  runOnce: (action: () => Promise<{ ok: boolean; error?: string }>) => Promise<boolean | null>;
  onChanged: () => void;
  templateContext?: TemplateValues | undefined;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  // The round form waits behind a button until a role reaches interviews.
  const [adding, setAdding] = useState(false);
  // A saved round clears the form even when it stays open for the next one.
  const [draft, setDraft] = useState(0);
  // Once a round is logged, the next one waits behind the button too.
  const formOpen =
    adding ||
    (!loadFailed && (status === 'interviewing' || status === 'offer') && notes.length === 0);

  const addRound = async (patch: PrepPatch) => {
    if (!canWrite) return;
    if (await runOnce(() => createInterviewPrepNote(applicationId, patch))) {
      setAdding(false);
      setDraft((count) => count + 1);
      onChanged();
    }
  };

  const updateRound = async (id: string, patch: PrepPatch) => {
    if (!canWrite) return;
    if (await runOnce(() => updateInterviewPrepNote(id, patch))) {
      setEditingId(null);
      onChanged();
    }
  };

  const deleteRound = async (note: InterviewPrepNoteRecord) => {
    if (!canWrite) return;
    if (
      !(await requestConfirm({
        title: 'Delete debrief?',
        body: `Delete the “${note.roundName}” debrief? This can’t be undone.`,
        confirmLabel: 'Delete',
      }))
    )
      return;
    if (await runOnce(() => deleteInterviewPrepNote(note.id))) onChanged();
  };

  return (
    <section data-application-section="Interview prep" tabIndex={-1} className={DETAIL_SECTION}>
      <div className="ad-section__head">
        <h3 className="ad-section__title">
          <ClipboardListIcon aria-hidden />
          Interview prep & debriefs
        </h3>
        {canWrite && !formOpen ? (
          <Button size="xs" variant="quiet" onClick={() => setAdding(true)}>
            <PlusIcon className="me-1 h-3 w-3" aria-hidden />
            Add a round
          </Button>
        ) : null}
      </div>
      {notes.length === 0 && !formOpen ? (
        <p className="text-[length:var(--fs-xs)] text-ink3">
          Plan each round and keep a debrief of what was asked.
        </p>
      ) : null}
      {canWrite && formOpen && (
        <PrepRoundForm
          key={draft}
          busy={busy}
          templateContext={templateContext}
          onSave={(patch) => void addRound(patch)}
          onCancel={adding ? () => setAdding(false) : undefined}
        />
      )}
      {notes.length > 0 && (
        <ul className={DETAIL_LIST}>
          {notes.map((note) => (
            <li key={note.id} className={DETAIL_ROW}>
              {canWrite && editingId === note.id ? (
                <PrepRoundForm
                  note={note}
                  busy={busy}
                  templateContext={templateContext}
                  onSave={(patch) => void updateRound(note.id, patch)}
                  onCancel={() => setEditingId(null)}
                />
              ) : (
                <PrepNoteRow
                  note={note}
                  busy={busy}
                  canWrite={canWrite}
                  onEdit={() => setEditingId(note.id)}
                  onDelete={() => void deleteRound(note)}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
