import { apiUrl } from '@linearbits/shared/api/request';
import { CheckIcon, ClockIcon, KeyRoundIcon, Loader2Icon, SparklesIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { AnswerCategory } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import {
  APPLY_BTN_PRIMARY,
  APPLY_BTN_SECONDARY,
  APPLY_BTN_SOFT,
  APPLY_EYEBROW,
  APPLY_INPUT,
  APPLY_TEXTAREA,
} from '../applyUi';
import { revealSiteAccountPassword, type AIApplyRun, type SiteAccount } from './aiApplyApi';
import {
  ANSWER_CATEGORIES,
  STEP_COPY,
  canPrioritizeRun,
  queuedRunDetail,
  siteAccountStatusLabel,
  stepTime,
  unmentionedProviders,
} from './aiApplyHelpers';
import { AIApplySecretValue } from './AIApplySecretValue';

const BLOCK = 'flex flex-col gap-2 border-t border-[var(--jobs-hairline)] pt-3';

export function AIApplyRunAnswerBlocker({
  unknownQuestion,
  reusable,
  answerFieldId,
  answerNoticeId,
  answerCategory,
  answerText,
  answerNotice,
  answerTooLong,
  suggesting,
  savingAnswer,
  pending,
  answerRetryOffered,
  onSuggest,
  onCategoryChange,
  onTextChange,
  onSave,
}: {
  unknownQuestion: string;
  /** False when the answer is about this employer, so it is never used for another job. */
  reusable: boolean;
  answerFieldId: string;
  answerNoticeId: string;
  answerCategory: AnswerCategory;
  answerText: string;
  answerNotice: { kind: 'ok' | 'err'; text: string } | null;
  answerTooLong: string | null;
  suggesting: boolean;
  savingAnswer: boolean;
  pending: boolean;
  answerRetryOffered: boolean;
  onSuggest: () => void;
  onCategoryChange: (next: AnswerCategory) => void;
  onTextChange: (next: string) => void;
  onSave: (andRetry: boolean) => void;
}) {
  return (
    <div className={BLOCK}>
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 text-[12px] font-medium leading-4 text-ink">“{unknownQuestion}”</p>
        <button
          tabIndex={suggesting || pending ? -1 : 0}
          type="button"
          className={APPLY_BTN_SOFT}
          disabled={suggesting || pending}
          onClick={onSuggest}
        >
          {suggesting ? (
            <Loader2Icon className="size-3 animate-spin" aria-hidden />
          ) : (
            <SparklesIcon className="size-3" aria-hidden />
          )}
          Draft with AI
        </button>
      </div>
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={answerFieldId} className="text-[length:var(--fs-2xs)] text-ink3">
            {reusable ? 'Your reusable answer' : 'Your answer, for this job only'}
          </label>
          {reusable ? (
            <select
              aria-label="Answer category"
              className="h-6 rounded-md border-0 bg-transparent pr-1 text-right text-[length:var(--fs-2xs)] text-ink2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
              value={answerCategory}
              disabled={pending}
              onChange={(event) => onCategoryChange(event.target.value as AnswerCategory)}
            >
              {ANSWER_CATEGORIES.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          ) : null}
        </div>
        <textarea
          id={answerFieldId}
          rows={2}
          className={APPLY_TEXTAREA}
          placeholder="Type the answer AI Apply should use…"
          value={answerText}
          disabled={pending}
          onChange={(event) => onTextChange(event.target.value)}
          {...(answerNotice?.kind === 'err' || answerTooLong
            ? { 'aria-invalid': true, 'aria-describedby': answerNoticeId }
            : {})}
        />
      </div>
      {answerNotice ? (
        <p
          id={answerNoticeId}
          role={answerNotice.kind === 'err' ? 'alert' : 'status'}
          className={cn(
            'text-[length:var(--fs-2xs)]',
            answerNotice.kind === 'err' ? 'text-bad' : 'text-good',
          )}
        >
          {answerNotice.text}
        </p>
      ) : answerTooLong ? (
        <p id={answerNoticeId} className="text-[length:var(--fs-2xs)] text-bad">
          {answerTooLong}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        {reusable ? (
          <button
            tabIndex={0}
            type="button"
            className={APPLY_BTN_SECONDARY}
            disabled={!answerText.trim() || pending}
            onClick={() => onSave(false)}
          >
            Save to Answer Library
          </button>
        ) : null}
        {answerRetryOffered ? (
          <button
            tabIndex={0}
            type="button"
            className={APPLY_BTN_PRIMARY}
            disabled={!answerText.trim() || pending}
            onClick={() => onSave(true)}
          >
            {savingAnswer ? (
              <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
            ) : (
              <CheckIcon className="size-3.5" aria-hidden />
            )}
            Save answer &amp; Retry
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function AIApplyRunAccountBlocker({
  siteAccount,
  passwordNotice,
  editingPassword,
  newPassword,
  savingPassword,
  onOpenSetup,
  onStartEdit,
  onCancelEdit,
  onPasswordChange,
  onSavePassword,
}: {
  siteAccount: SiteAccount | null;
  passwordNotice: { kind: 'ok' | 'err'; text: string } | null;
  editingPassword: boolean;
  newPassword: string;
  savingPassword: boolean;
  onOpenSetup: () => void;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onPasswordChange: (next: string) => void;
  onSavePassword: () => void;
}) {
  return (
    <div className={BLOCK}>
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex min-w-0 items-center gap-1.5 text-[12px] font-medium text-ink">
          <KeyRoundIcon className="size-3.5 shrink-0 text-ink3" aria-hidden />
          <span className="truncate">
            {siteAccount
              ? siteAccount.siteLabel || siteAccount.siteKey
              : 'No saved employer account matched'}
          </span>
        </span>
        <button
          tabIndex={0}
          type="button"
          className="shrink-0 text-[12px] font-medium text-ink2 hover:text-ink hover:underline"
          onClick={onOpenSetup}
        >
          Site accounts
        </button>
      </div>
      {siteAccount ? (
        <>
          <p className="text-[length:var(--fs-2xs)] text-ink3">
            {siteAccount.username} · {siteAccountStatusLabel(siteAccount)}
          </p>
          <AIApplySecretValue
            key={`${siteAccount.id}:${siteAccount.updatedAt}`}
            label={`inspector password for ${siteAccount.siteLabel || siteAccount.siteKey}`}
            load={() => revealSiteAccountPassword(siteAccount.id)}
          />
          {passwordNotice ? (
            <p
              role={passwordNotice.kind === 'err' ? 'alert' : 'status'}
              className={cn(
                'text-[length:var(--fs-2xs)]',
                passwordNotice.kind === 'err' ? 'text-bad' : 'text-good',
              )}
            >
              {passwordNotice.text}
            </p>
          ) : null}
          {editingPassword ? (
            <form
              className="flex flex-wrap items-end gap-1.5"
              onSubmit={(event) => {
                event.preventDefault();
                onSavePassword();
              }}
            >
              <label className="min-w-40 flex-1 text-[length:var(--fs-2xs)] text-ink2">
                Updated site password
                <input
                  type="password"
                  className={APPLY_INPUT}
                  minLength={6}
                  maxLength={200}
                  value={newPassword}
                  disabled={savingPassword}
                  onChange={(event) => onPasswordChange(event.target.value)}
                />
              </label>
              <button tabIndex={0} type="button" className={APPLY_BTN_SOFT} onClick={onCancelEdit}>
                Cancel
              </button>
              <button
                tabIndex={0}
                type="submit"
                className={APPLY_BTN_PRIMARY}
                disabled={savingPassword || newPassword.length < 6 || newPassword.length > 200}
              >
                Save password
              </button>
            </form>
          ) : (
            <button
              tabIndex={0}
              type="button"
              className="self-start text-[12px] font-medium text-ink2 hover:text-ink hover:underline"
              onClick={onStartEdit}
            >
              Update saved password
            </button>
          )}
        </>
      ) : (
        <p className="text-[length:var(--fs-2xs)] text-ink3">
          Sign in inside the employer tab, then mark it finished or retry.
        </p>
      )}
    </div>
  );
}

export function AIApplyRunSteps({ run }: { run: AIApplyRun }) {
  return (
    <section aria-label="Steps" className="flex flex-col gap-2">
      <h4 className={APPLY_EYEBROW}>
        Steps <span className="tabular-nums">· {run.steps.length}</span>
      </h4>
      {run.steps.length === 0 ? (
        <p className="text-[12px] text-ink3">Steps appear as AI Apply works through the form.</p>
      ) : (
        <ol className="relative flex flex-col gap-1.5 pl-4 before:absolute before:bottom-2 before:left-1.5 before:top-2 before:w-px before:bg-[var(--jobs-hairline)]">
          {run.steps.map((step, index) => {
            const isLast = index === run.steps.length - 1;
            const isErrorStep = step.step === 'error' || step.step === 'captcha';
            return (
              <li
                key={`${step.at}-${index}`}
                className="relative flex items-start justify-between gap-3 text-[12px] leading-4"
              >
                <span
                  aria-hidden
                  className={cn(
                    'absolute -left-[13px] top-1 size-2 rounded-full ring-2 ring-panel',
                    isErrorStep
                      ? 'bg-warn'
                      : isLast && run.status === 'running'
                        ? 'bg-[var(--accent)]'
                        : 'bg-ink3/60',
                  )}
                />
                <div className="min-w-0 flex-1">
                  <p className="text-ink2">{step.detail || STEP_COPY[step.step] || step.step}</p>
                  {unmentionedProviders(step).length ? (
                    <p className="mt-0.5 text-[12px] text-ink3">
                      AI: {unmentionedProviders(step).join(', ')}
                    </p>
                  ) : null}
                </div>
                <time dateTime={step.at} className="shrink-0 text-[12px] tabular-nums text-ink3">
                  {stepTime(step.at)}
                </time>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

export function AIApplyRunFooterActions({
  run,
  reviewOffered,
  blocked,
  pending,
  canRetry,
  answerRetryOffered,
  confirmNotSubmitted,
  onConfirmNotSubmittedChange,
  onAction,
  onAllowConsents,
  onPrioritize,
}: {
  run: AIApplyRun;
  reviewOffered: boolean;
  blocked: boolean;
  pending: boolean;
  canRetry: boolean;
  answerRetryOffered: boolean;
  confirmNotSubmitted: boolean;
  onConfirmNotSubmittedChange: (checked: boolean) => void;
  onAction: (
    run: AIApplyRun,
    action: 'cancel' | 'retry' | 'complete',
    confirmNotSubmitted?: boolean,
  ) => void;
  onAllowConsents: ((run: AIApplyRun) => void) | undefined;
  onPrioritize: ((run: AIApplyRun) => void) | undefined;
}) {
  return (
    <>
      {reviewOffered ? (
        <div className={BLOCK}>
          <label className="flex items-start gap-2 text-[12px] leading-4 text-ink2">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={confirmNotSubmitted}
              onChange={(event) => onConfirmNotSubmittedChange(event.target.checked)}
            />
            I checked the employer portal and confirmation email, and this application was not
            submitted.
          </label>
          <div className="flex flex-wrap justify-end gap-1.5">
            <button
              tabIndex={pending ? -1 : 0}
              type="button"
              className={APPLY_BTN_SOFT}
              disabled={pending}
              onClick={() => onAction(run, 'complete')}
            >
              It was submitted
            </button>
            <button
              tabIndex={0}
              type="button"
              className={APPLY_BTN_SECONDARY}
              disabled={pending || !confirmNotSubmitted || run.channel !== 'browser' || !canRetry}
              onClick={() => onAction(run, 'retry', true)}
            >
              Confirm &amp; Retry
            </button>
          </div>
        </div>
      ) : blocked ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {run.reason === 'consent' && onAllowConsents && canRetry && run.channel === 'browser' ? (
            <button
              tabIndex={pending ? -1 : 0}
              type="button"
              className={APPLY_BTN_SECONDARY}
              disabled={pending}
              title="Lets AI Apply accept standard privacy and data notices from now on"
              onClick={() => onAllowConsents(run)}
            >
              Allow notices &amp; retry
            </button>
          ) : null}
          {run.status === 'needs_user' ? (
            <button
              tabIndex={pending ? -1 : 0}
              type="button"
              className={answerRetryOffered ? APPLY_BTN_SECONDARY : APPLY_BTN_PRIMARY}
              disabled={pending}
              onClick={() => onAction(run, 'complete')}
            >
              I finished it
            </button>
          ) : null}
          {canRetry && run.channel === 'browser' ? (
            <button
              tabIndex={pending ? -1 : 0}
              type="button"
              className={APPLY_BTN_SECONDARY}
              disabled={pending}
              onClick={() => onAction(run, 'retry')}
            >
              Retry run
            </button>
          ) : null}
          {run.status === 'needs_user' ? (
            <button
              tabIndex={pending ? -1 : 0}
              type="button"
              className="ml-auto text-[12px] font-medium text-ink3 hover:text-bad max-sm:min-h-8"
              disabled={pending}
              onClick={() => onAction(run, 'cancel')}
            >
              Cancel run
            </button>
          ) : null}
        </div>
      ) : null}

      {run.status === 'queued' || run.status === 'running' ? (
        <div className="flex items-center justify-between gap-2 text-[12px] text-ink2">
          <span className="flex min-w-0 items-center gap-2">
            {run.status === 'running' ? (
              <Loader2Icon className="size-3.5 shrink-0 animate-spin text-ink2" aria-hidden />
            ) : (
              <ClockIcon className="size-3.5 shrink-0 text-ink3" aria-hidden />
            )}
            {run.status === 'running' ? 'The extension is applying now.' : queuedRunDetail(run)}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            {canPrioritizeRun(run) && onPrioritize ? (
              <button
                tabIndex={pending ? -1 : 0}
                type="button"
                className={APPLY_BTN_SOFT}
                disabled={pending}
                onClick={() => onPrioritize(run)}
              >
                Move to top
              </button>
            ) : null}
            <button
              tabIndex={pending ? -1 : 0}
              type="button"
              className="shrink-0 text-[12px] font-medium text-ink3 hover:text-bad max-sm:min-h-8"
              disabled={pending}
              onClick={() => onAction(run, 'cancel')}
            >
              Cancel run
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}

export function AIApplyRunSubmittedResume({ run }: { run: AIApplyRun }) {
  if (run.channel !== 'browser' || !run.resumeSnapshot) return null;
  return (
    <div className="flex flex-col gap-1 text-sm">
      {run.status === 'submitted' && run.resumeSnapshot.uploadedAt ? (
        <a
          className="font-medium underline underline-offset-2"
          href={apiUrl(`/api/jobs/ai-apply/runs/${encodeURIComponent(run.id)}/submitted-resume`)}
          download={run.resumeSnapshot.filename}
        >
          Download submitted résumé · {run.resumeSnapshot.filename}
        </a>
      ) : (
        <span>Selected résumé · {run.resumeSnapshot.filename}</span>
      )}
      {run.reason === 'resume_changed' ? (
        <p role="alert">
          The résumé changed after queueing. Cancel this run and queue the updated version.
        </p>
      ) : null}
    </div>
  );
}
