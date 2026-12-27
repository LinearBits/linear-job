import { useCallback, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { CheckIcon, FileTextIcon, Loader2Icon, PencilIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useUnsavedGuard } from '@jobs/hooks/useUnsavedGuard';
import { ANSWER_MAX_CHARS, overLimitMessage, unfinishedTemplateMessage } from '../applyLimits';
import {
  APPLY_BTN_PRIMARY,
  APPLY_BTN_SOFT,
  APPLY_EYEBROW,
  APPLY_INPUT,
  APPLY_TEXTAREA,
} from '../applyUi';
import {
  getAIApplyRunAnswers,
  reviewAIApplyRunAnswers,
  type AIApplyRunAnswer,
  type AIApplyRunAnswers,
  type AIApplyRunStatus,
} from './aiApplyApi';
import { ANSWER_REQUESTS_CHANGED } from './learningApi';

const SOURCE_LABEL: Record<AIApplyRunAnswer['source'], string> = {
  library: 'Answer library',
  profile: 'Profile',
  ai: 'AI draft',
  template: 'Template',
  none: 'Left for you',
};

function needsReview(a: AIApplyRunAnswer) {
  return a.source !== 'none' && a.review === '';
}

type RunDocuments = NonNullable<AIApplyRunAnswers['documents']>;

/** Names the résumé the runner sends, the way the server resolved it. */
function runResumeLabel(docs: RunDocuments): string {
  if (docs.resumeAttached === false) return 'No résumé attached';
  const base = docs.tailored
    ? 'Résumé tailored for this job'
    : docs.resumeSource === 'latest'
      ? 'Your latest résumé'
      : 'Your base résumé';
  return docs.resumeFilename ? `${base} · ${docs.resumeFilename}` : base;
}

/** What a run proposed on the form, read again each time the run changes status. */
export function useRunAnswers(runId: string | undefined, status: AIApplyRunStatus | undefined) {
  const { queryClient } = useAppRuntime();
  const queryKey = useMemo(
    () => ['jobs', 'ai-apply', 'run-answers', runId, status] as const,
    [runId, status],
  );
  const query = useQuery(
    {
      queryKey,
      enabled: Boolean(runId),
      staleTime: 0,
      queryFn: ({ signal }) => getAIApplyRunAnswers(runId!, signal),
    },
    queryClient,
  );
  return { query, queryKey };
}

export interface AIApplyRunApplicationProps {
  runId: string;
  status: AIApplyRunStatus;
  channel: 'browser' | 'email';
}

/**
 * What AI Apply put on the employer's form for one run: the résumé and cover
 * letter it attached and every answer it proposed. Confirming or correcting an
 * answer saves it to the answer library so later forms reuse it.
 */
export function AIApplyRunApplication({ runId, status, channel }: AIApplyRunApplicationProps) {
  const { queryClient } = useAppRuntime();
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [draftStart, setDraftStart] = useState('');
  useUnsavedGuard(editing !== null && draft !== draftStart);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  /** Why the correction being edited was refused, shown on that answer. */
  const [fieldError, setFieldError] = useState<string | null>(null);

  const { query, queryKey } = useRunAnswers(runId, status);
  const { data: queryData, error: queryError, refetch } = query;
  const data = queryData ?? null;
  const loadError = queryError
    ? queryError instanceof Error
      ? queryError.message
      : 'Could not load what was sent'
    : null;

  const review = useCallback(
    async (input: { key?: string; answer?: string }) => {
      setBusy(input.key ?? '*');
      setNotice(null);
      try {
        const out = await reviewAIApplyRunAnswers(runId, input);
        queryClient.setQueryData<AIApplyRunAnswers>(queryKey, (prev) =>
          prev?.documents
            ? { answers: out.answers, documents: prev.documents }
            : { answers: out.answers },
        );
        setEditing(null);
        setFieldError(null);
        if (out.savedToLibrary > 0) {
          setNotice({
            kind: 'ok',
            text: `Saved ${out.savedToLibrary} ${out.savedToLibrary === 1 ? 'answer' : 'answers'} to your answer library.`,
          });
          window.dispatchEvent(new Event(ANSWER_REQUESTS_CHANGED));
        }
      } catch (err) {
        const text = err instanceof Error ? err.message : 'Could not save your review';
        // A refused correction shows on the answer being edited, which stays open.
        if (input.answer !== undefined) setFieldError(text);
        else setNotice({ kind: 'err', text });
      } finally {
        setBusy(null);
      }
    },
    [queryClient, queryKey, runId],
  );

  // The library's rules: length while typing, unfinished [[detail]] slots on save.
  const draftTooLong = overLimitMessage(draft, ANSWER_MAX_CHARS, 'answer');
  const changeDraft = (next: string) => {
    setDraft(next);
    setFieldError(null);
  };
  const submitCorrection = (key: string) => {
    const text = draft.trim();
    if (!text) return;
    const problem = draftTooLong ?? unfinishedTemplateMessage(text);
    if (problem) {
      setFieldError(problem);
      return;
    }
    void review({ key, answer: text });
  };

  const answers = data?.answers ?? [];
  const docs = data?.documents;
  const pendingReview = answers.filter(needsReview).length;

  return (
    <section aria-labelledby={`run-sent-${runId}`} className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h4 id={`run-sent-${runId}`} className={APPLY_EYEBROW}>
          What AI Apply sent
        </h4>
        {pendingReview > 0 ? (
          <button
            tabIndex={0}
            type="button"
            className={APPLY_BTN_SOFT}
            disabled={busy !== null}
            onClick={() => void review({})}
          >
            {busy === '*' ? (
              <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
            ) : (
              <CheckIcon className="size-3.5" aria-hidden />
            )}
            Mark all correct
          </button>
        ) : null}
      </div>

      {loadError ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-[length:var(--fs-2xs)] text-bad">
            {loadError}
          </p>
          <button
            tabIndex={0}
            type="button"
            className={APPLY_BTN_SOFT}
            onClick={() => void refetch()}
          >
            Try again
          </button>
        </div>
      ) : !data ? (
        <p className="flex items-center gap-2 text-[length:var(--fs-2xs)] text-ink3">
          <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
          Loading…
        </p>
      ) : (
        <>
          {docs ? (
            <div className="flex flex-col gap-1.5 text-[12px]">
              <p className="flex items-center gap-1.5 text-ink">
                <FileTextIcon className="size-3.5 text-ink3" aria-hidden />
                {runResumeLabel(docs)}
              </p>
              {docs.coverLetter ? (
                <details>
                  <summary className="cursor-pointer text-ink2 hover:text-ink">
                    Cover letter: {docs.coverLetter.title || 'attached'}
                  </summary>
                  <p className="mt-1.5 max-h-56 overflow-y-auto whitespace-pre-wrap leading-relaxed text-ink2">
                    {docs.coverLetter.body}
                  </p>
                </details>
              ) : (
                <p className="text-ink3">No cover letter attached.</p>
              )}
            </div>
          ) : null}

          {answers.length === 0 ? (
            <p className="text-[12px] text-ink3">
              {channel === 'email'
                ? status === 'submitted'
                  ? 'Sent by email, so there was no form to fill.'
                  : 'This application goes by email, so there is no form to fill.'
                : 'No form answers yet. They appear as the runner fills the application.'}
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-[var(--jobs-hairline)] border-y border-[var(--jobs-hairline)]">
              {answers.map((a) => {
                const shown =
                  a.review === 'corrected' && a.correctedAnswer ? a.correctedAnswer : a.answer;
                const isEditing = editing === a.key;
                const errorId = `run-answer-error-${runId}-${a.key.replace(/[^a-z0-9]+/gi, '-')}`;
                const invalidProps =
                  isEditing && (fieldError || draftTooLong)
                    ? { 'aria-invalid': true, 'aria-describedby': errorId }
                    : {};
                return (
                  <li key={a.key} className="flex flex-col gap-1 py-2 text-[12px]">
                    <div className="flex items-start justify-between gap-2">
                      <p className="min-w-0 font-medium leading-4 text-ink">{a.label}</p>
                      <span
                        className={cn(
                          'inline-flex h-5 shrink-0 items-center rounded-md bg-[var(--jobs-muted-fill)] px-1.5 text-[11px] font-medium',
                          a.review === 'correct' && 'text-good',
                          a.review === 'corrected' && 'text-ink',
                          a.review === '' && a.source === 'none' && 'text-warn',
                          a.review === '' && a.source !== 'none' && 'text-ink3',
                        )}
                      >
                        {a.review === 'correct'
                          ? 'Correct'
                          : a.review === 'corrected'
                            ? 'Corrected'
                            : SOURCE_LABEL[a.source]}
                      </span>
                    </div>
                    {isEditing ? (
                      <form
                        className="flex flex-wrap items-center gap-1.5"
                        onSubmit={(e) => {
                          e.preventDefault();
                          submitCorrection(a.key);
                        }}
                      >
                        {a.options.length > 0 ? (
                          <select
                            aria-label={`Answer for ${a.label}`}
                            className={cn(APPLY_INPUT, 'min-w-0 flex-1')}
                            value={draft}
                            onChange={(e) => changeDraft(e.target.value)}
                            {...invalidProps}
                          >
                            <option value="">Choose…</option>
                            {a.options.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        ) : a.fieldType === 'textarea' ? (
                          <textarea
                            aria-label={`Answer for ${a.label}`}
                            rows={3}
                            className={cn(APPLY_TEXTAREA, 'min-w-0 basis-full')}
                            value={draft}
                            onChange={(e) => changeDraft(e.target.value)}
                            {...invalidProps}
                          />
                        ) : (
                          <input
                            aria-label={`Answer for ${a.label}`}
                            className={cn(APPLY_INPUT, 'min-w-0 flex-1')}
                            value={draft}
                            onChange={(e) => changeDraft(e.target.value)}
                            {...invalidProps}
                          />
                        )}
                        <button
                          tabIndex={0}
                          type="submit"
                          className={APPLY_BTN_PRIMARY}
                          disabled={!draft.trim() || busy !== null}
                        >
                          Save
                        </button>
                        <button
                          tabIndex={0}
                          type="button"
                          className={APPLY_BTN_SOFT}
                          onClick={() => {
                            setEditing(null);
                            setFieldError(null);
                          }}
                        >
                          Cancel
                        </button>
                        {fieldError ? (
                          <p id={errorId} role="alert" className="basis-full text-[12px] text-bad">
                            {fieldError}
                          </p>
                        ) : draftTooLong ? (
                          <p id={errorId} className="basis-full text-[12px] text-bad">
                            {draftTooLong}
                          </p>
                        ) : null}
                      </form>
                    ) : (
                      <div className="flex items-start justify-between gap-2">
                        <p
                          className={cn(
                            'min-w-0 whitespace-pre-wrap leading-4',
                            shown ? 'text-ink2' : 'italic text-ink3',
                          )}
                        >
                          {shown || 'Not answered'}
                        </p>
                        <span className="flex shrink-0 gap-1">
                          {needsReview(a) ? (
                            <button
                              tabIndex={0}
                              type="button"
                              className={APPLY_BTN_SOFT}
                              aria-label={`Mark answer to "${a.label}" correct`}
                              disabled={busy !== null}
                              onClick={() => void review({ key: a.key })}
                            >
                              {busy === a.key ? (
                                <Loader2Icon className="size-3 animate-spin" aria-hidden />
                              ) : (
                                <CheckIcon className="size-3" aria-hidden />
                              )}
                            </button>
                          ) : null}
                          <button
                            tabIndex={0}
                            type="button"
                            className={APPLY_BTN_SOFT}
                            aria-label={`Correct answer to "${a.label}"`}
                            disabled={busy !== null}
                            onClick={() => {
                              setEditing(a.key);
                              setDraft(shown);
                              setDraftStart(shown);
                              setFieldError(null);
                            }}
                          >
                            <PencilIcon className="size-3" aria-hidden />
                          </button>
                        </span>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      {notice ? (
        <p
          role={notice.kind === 'err' ? 'alert' : 'status'}
          className={cn(
            'text-[length:var(--fs-2xs)]',
            notice.kind === 'err' ? 'text-bad' : 'text-good',
          )}
        >
          {notice.text}
        </p>
      ) : null}
    </section>
  );
}
