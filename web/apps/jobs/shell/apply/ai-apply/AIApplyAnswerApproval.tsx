import { useId, useState } from 'react';
import { CheckIcon, Loader2Icon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useUnsavedGuard } from '@jobs/hooks/useUnsavedGuard';
import { APPLY_BTN_PRIMARY, APPLY_EYEBROW, APPLY_LABEL, APPLY_TEXTAREA } from '../applyUi';
import {
  ANSWER_MAX_CHARS,
  LETTER_MAX_CHARS,
  overLimitMessage,
  unfinishedTemplateMessage,
} from '../applyLimits';
import type { AIApplyRun, ReviewedAnswer } from './aiApplyApi';
import { approveAIApplyRun, awaitingAnswerApproval } from './aiApplyReviewApi';

const normalize = (question: string) => question.trim().toLowerCase().replace(/\s+/g, ' ');

/** Why one answer cannot be approved as typed, or null. */
function answerProblem(question: string, answer: string): string | null {
  const letter = /\bcover[\s_-]*letter/i.test(question);
  if (!answer.trim()) return `Write ${letter ? 'a letter' : 'an answer'} before approving.`;
  return (
    overLimitMessage(
      answer,
      letter ? LETTER_MAX_CHARS : ANSWER_MAX_CHARS,
      letter ? 'letter' : 'answer',
    ) ?? unfinishedTemplateMessage(answer.trim())
  );
}

/**
 * Review before Submit: the answers AI Apply wrote for a run it held at Submit.
 * The candidate edits any of them and approves; the run goes back in the queue
 * and the runner submits them exactly as approved. Renders nothing for a run
 * that is not waiting for approval.
 */
export function AIApplyAnswerApproval({
  run,
  disabled = false,
  onReload,
  onApproved,
}: {
  run: AIApplyRun;
  disabled?: boolean;
  /** Re-reads the queue after an approval, or when the run moved on elsewhere. */
  onReload: () => void;
  /** The approved run, back in the queue (wake the runner here). */
  onApproved?: ((run: AIApplyRun) => void) | undefined;
}) {
  const baseId = useId();
  const waiting = run.reviewAnswers ?? [];
  const [drafts, setDrafts] = useState<string[]>(() => waiting.map((item) => item.answer));
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [approved, setApproved] = useState(false);
  useUnsavedGuard(
    awaitingAnswerApproval(run) &&
      !approved &&
      waiting.some((item, index) => (drafts[index] ?? item.answer).trim() !== item.answer.trim()),
  );

  if (!awaitingAnswerApproval(run) || approved) {
    return approved ? (
      <p role="status" className="text-[12px] leading-4 text-good">
        Approved. AI Apply will submit with these answers when the run starts again.
      </p>
    ) : null;
  }

  if (waiting.length === 0) {
    return (
      <p className="text-[12px] leading-4 text-ink2">
        AI Apply stopped before Submit, but the answers it wrote are not on record. Check the
        employer tab and submit it yourself, then mark it finished.
      </p>
    );
  }

  const problems = waiting.map((item, index) => answerProblem(item.question, drafts[index] ?? ''));
  const edited = drafts.filter((draft, index) => draft.trim() !== waiting[index]?.answer.trim());

  const approve = async () => {
    if (busy || disabled) return;
    if (problems.some(Boolean)) {
      setNotice({ kind: 'err', text: 'Fix the answers marked below before approving.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    setMissing(new Set());
    const answers: ReviewedAnswer[] = waiting.map((item, index) => ({
      question: item.question,
      answer: (drafts[index] ?? item.answer).trim(),
    }));
    const result = await approveAIApplyRun(run.id, answers);
    setBusy(false);
    if (result.ok) {
      setApproved(true);
      onReload();
      onApproved?.(result.run);
      return;
    }
    if (result.missing?.length) setMissing(new Set(result.missing.map(normalize)));
    setNotice({ kind: 'err', text: result.error });
    if (result.stale) onReload();
  };

  return (
    <section
      aria-labelledby={`${baseId}-title`}
      className="flex flex-col gap-2 border-t border-[var(--jobs-hairline)] pt-3"
    >
      <div className="flex flex-col gap-0.5">
        <h4 id={`${baseId}-title`} className={APPLY_EYEBROW}>
          Answers AI Apply wrote · {waiting.length}
        </h4>
        <p className="text-[12px] leading-4 text-ink2">
          Nothing is submitted until you approve. Edit any answer first; AI Apply uses exactly what
          you approve.
        </p>
      </div>
      <ol className="flex flex-col gap-2.5">
        {waiting.map((item, index) => {
          const fieldId = `${baseId}-answer-${index}`;
          const hintId = `${fieldId}-hint`;
          const problem = problems[index];
          const left = missing.has(normalize(item.question));
          const hint = problem ?? (left ? 'Approve this answer too.' : null);
          return (
            <li key={`${index}:${item.question}`} className="flex flex-col gap-1">
              <label htmlFor={fieldId} className={APPLY_LABEL}>
                {item.question}
              </label>
              <textarea
                id={fieldId}
                rows={Math.min(8, Math.max(2, (drafts[index] ?? '').split('\n').length + 1))}
                className={APPLY_TEXTAREA}
                value={drafts[index] ?? ''}
                disabled={busy || disabled}
                onChange={(event) => {
                  const value = event.target.value;
                  setDrafts((current) =>
                    current.map((draft, at) => (at === index ? value : draft)),
                  );
                  if (notice?.kind === 'err') setNotice(null);
                }}
                {...(hint ? { 'aria-invalid': true, 'aria-describedby': hintId } : {})}
              />
              {hint ? (
                <p id={hintId} className="text-[length:var(--fs-2xs)] text-bad">
                  {hint}
                </p>
              ) : drafts[index]?.trim() !== item.answer.trim() ? (
                <p className="text-[length:var(--fs-2xs)] text-ink3">Edited</p>
              ) : null}
            </li>
          );
        })}
      </ol>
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
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <button
          tabIndex={busy || disabled ? -1 : 0}
          type="button"
          className={APPLY_BTN_PRIMARY}
          disabled={busy || disabled}
          onClick={() => void approve()}
        >
          {busy ? (
            <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
          ) : (
            <CheckIcon className="size-3.5" aria-hidden />
          )}
          {edited.length > 0 ? 'Approve edited answers & submit' : 'Approve answers & submit'}
        </button>
      </div>
    </section>
  );
}
