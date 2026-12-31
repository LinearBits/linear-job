import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  ExternalLinkIcon,
  Loader2Icon,
  MailIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
} from 'lucide-react';
import { apiUrl } from '@linearbits/shared/api/request';
import { cn } from '@/lib/utils/cn';
import { useUnsavedGuard } from '@jobs/hooks/useUnsavedGuard';
import { JOBS_PATHS, searchJobPath } from '@jobs/jobsPaths';
import { sourceLabel } from '@jobs/shell/jobs/data/jobLabels';
import { PinButton } from '@jobs/shell/studio/PinButton';
import {
  createAnswer,
  suggestAnswer,
  type AnswerCategory,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { APPLY_BTN_SECONDARY, APPLY_BTN_SOFT } from '../applyUi';
import { ANSWER_MAX_CHARS, overLimitMessage, unfinishedTemplateMessage } from '../applyLimits';
import {
  canceledReason,
  updateSiteAccountPassword,
  type AIApplyRun,
  type SiteAccount,
} from './aiApplyApi';
import { formatRunDiagnosticBundle } from './aiApplyDiagnostic';
import {
  APPLY_STAGES,
  applyHost,
  blockerGuidance,
  canRetryRun,
  copyToClipboard,
  errorText,
  isAccountBlocker,
  matchingSiteAccount,
  needsReviewBeforeRetry,
  NO_AI_DRAFT,
  openQuestionRow,
  runProgress,
  runRootCause,
  timeAgo,
  unansweredQuestion,
} from './aiApplyHelpers';
import { safeExternalUrl } from '@jobs/lib/utils/url';
import { AIApplyRunApplication, useRunAnswers } from './AIApplyRunApplication';
import { runStatusWord } from './AIApplyRunRow';
import { AIApplyAnswerApproval } from './AIApplyAnswerApproval';
import { AIApplyRunScreenshots } from './AIApplyRunScreenshots';
import { answerAIApplyRun, awaitingAnswerApproval } from './aiApplyReviewApi';
import {
  AIApplyRunAccountBlocker,
  AIApplyRunAnswerBlocker,
  AIApplyRunFooterActions,
  AIApplyRunSteps,
} from './AIApplyRunInspectorParts';

export interface AIApplyRunInspectorProps {
  run: AIApplyRun | null;
  accounts: SiteAccount[];
  busy: string | null;
  now: number;
  onAction: (
    run: AIApplyRun,
    action: 'cancel' | 'retry' | 'complete',
    confirmNotSubmitted?: boolean,
  ) => void;
  onFocusTab: (run: AIApplyRun) => Promise<void>;
  onOpenSetup: () => void;
  onAccountsChanged: () => void;
  onAnswerSaved?: (question: string, message?: string) => void;
  /** Opens the submission proof of a sent run. */
  onViewProof?: (run: AIApplyRun) => void;
  /** Allows standard privacy notices for every run and puts this one back in the queue. */
  onAllowConsents?: (run: AIApplyRun) => void;
  /** A run held for review was approved and is back in the queue (wake the runner). */
  onRunApproved?: ((run: AIApplyRun) => void) | undefined;
  /** Moves a queued run to the top of the queue. */
  onPrioritize?: ((run: AIApplyRun) => void) | undefined;
  /** Off inside a sheet whose own header already names the run. */
  showTitle?: boolean;
}

export function AIApplyRunInspector({
  run,
  accounts,
  busy,
  now,
  onAction,
  onFocusTab,
  onOpenSetup,
  onAccountsChanged,
  onAnswerSaved,
  onViewProof,
  onAllowConsents,
  onRunApproved,
  onPrioritize,
  showTitle = true,
}: AIApplyRunInspectorProps) {
  const [confirmNotSubmitted, setConfirmNotSubmitted] = useState(false);
  const [answerText, setAnswerText] = useState('');
  const currentRunIdRef = useRef(run?.id);
  currentRunIdRef.current = run?.id;
  // Null until the candidate picks one: the server files it by the question's wording.
  const [answerCategory, setAnswerCategory] = useState<AnswerCategory | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [savingAnswer, setSavingAnswer] = useState(false);
  const [answerNotice, setAnswerNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null,
  );
  const answerNoticeId = useId();
  const answerFieldId = useId();
  const answerTooLong = overLimitMessage(answerText, ANSWER_MAX_CHARS, 'answer');
  const [editingPassword, setEditingPassword] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [savedAnswer, setSavedAnswer] = useState('');
  useUnsavedGuard(!['', savedAnswer].includes(answerText.trim()) || newPassword !== '');
  const [passwordNotice, setPasswordNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null,
  );
  const [openingTab, setOpeningTab] = useState(false);
  const [copiedDiagnostic, setCopiedDiagnostic] = useState<'no' | 'yes' | 'failed'>('no');

  useEffect(() => {
    setSuggesting(false);
    setSavingAnswer(false);
    setSavingPassword(false);
  }, [run?.id]);

  useEffect(() => {
    setConfirmNotSubmitted(false);
    setAnswerText('');
    setSavedAnswer('');
    setAnswerCategory(null);
    setAnswerNotice(null);
    setEditingPassword(false);
    setNewPassword('');
    setPasswordNotice(null);
    setCopiedDiagnostic('no');
  }, [run?.id, run?.status, run?.reason, run?.attempts]);

  const blocked = run?.status === 'needs_user' || run?.status === 'failed';
  const reasonQuestion = run && blocked ? unansweredQuestion(run) : null;
  const { query: runAnswers } = useRunAnswers(reasonQuestion ? run?.id : undefined, run?.status);

  if (!run) {
    return (
      <aside
        aria-label="Run inspector"
        className="flex min-h-40 items-center justify-center p-6 text-center text-[12px] text-ink3"
      >
        Select an application to see its steps.
      </aside>
    );
  }

  const status = runStatusWord(run);
  const progress = runProgress(run);
  const host = applyHost(run.applyUrl);
  const externalUrl = safeExternalUrl(run.applyUrl);
  const reviewRequired = needsReviewBeforeRetry(run);
  // The server requeues only an application still waiting to be sent.
  const canRetry = canRetryRun(run) && !awaitingAnswerApproval(run);
  const questionRow = reasonQuestion
    ? openQuestionRow(reasonQuestion, runAnswers.data?.answers ?? [])
    : undefined;
  const unknownQuestion = questionRow?.label.trim() ?? reasonQuestion;
  const reusableAnswer = questionRow?.reusable !== false;
  const answerRetryOffered =
    Boolean(unknownQuestion) && run.channel === 'browser' && !reviewRequired && canRetry;
  const answerKeptWithRun = answerRetryOffered && run.status === 'needs_user';
  const accountBlocker = isAccountBlocker(run.reason);
  const siteAccount = accountBlocker ? matchingSiteAccount(run, accounts) : null;
  const guidance = blockerGuidance(
    run,
    answerRetryOffered ? 'retry' : reusableAnswer ? 'save' : 'none',
  );
  const cause = runRootCause(run);
  const pending = busy !== null || savingAnswer || savingPassword;
  const totalAttempts = run.totalAttempts ?? run.attempts;
  // A run that may already have gone through is checked before it can run again.
  const reviewOffered = canRetry && reviewRequired && (blocked || run.status === 'canceled');
  const ats = run.atsProvider && run.atsProvider !== 'generic' ? sourceLabel(run.atsProvider) : '';
  const meta = [
    run.jobCompany || 'Employer',
    ats || host,
    run.channel === 'email' ? 'Email' : '',
    run.origin === 'auto' ? 'Auto-picked' : run.origin === 'hybrid' ? 'Hybrid' : 'Manual',
    totalAttempts > 1 ? `${totalAttempts} tries` : '',
    run.creditCharged ? '1 credit' : '',
    timeAgo(run.updatedAt || run.queuedAt, now),
  ].filter(Boolean);

  const handleOpenTab = async () => {
    setOpeningTab(true);
    try {
      await onFocusTab(run);
    } finally {
      setOpeningTab(false);
    }
  };

  const handleSuggestAnswer = async () => {
    if (!unknownQuestion || suggesting) return;
    const forRun = run.id;
    setSuggesting(true);
    setAnswerNotice(null);
    try {
      const drafted = await suggestAnswer(unknownQuestion, run.jobId);
      // The inspector is reused across runs; drop a draft for a run no longer open.
      if (currentRunIdRef.current !== forRun) return;
      if (drafted.trim()) setAnswerText(drafted);
      else setAnswerNotice({ kind: 'err', text: NO_AI_DRAFT });
    } catch (err) {
      if (currentRunIdRef.current === forRun) {
        setAnswerNotice({
          kind: 'err',
          text: errorText(err, 'Could not draft an answer with AI. Type one manually below.'),
        });
      }
    } finally {
      if (currentRunIdRef.current === forRun) setSuggesting(false);
    }
  };

  const handleSaveAnswer = async (andRetry: boolean) => {
    if (!unknownQuestion || !answerText.trim() || savingAnswer) return;
    // The library refuses these; nothing is saved and the run is not retried.
    const problem = answerTooLong ?? unfinishedTemplateMessage(answerText.trim());
    if (problem) {
      setAnswerNotice({ kind: 'err', text: problem });
      return;
    }
    const forRun = run.id;
    setSavingAnswer(true);
    setAnswerNotice(null);
    try {
      const answer = answerText.trim();
      // The full question may still be loading; an answer filed under its cut start never matches.
      const rows = runAnswers.isLoading
        ? (await runAnswers.refetch({ cancelRefetch: false })).data
        : runAnswers.data;
      const row = reasonQuestion ? openQuestionRow(reasonQuestion, rows?.answers ?? []) : undefined;
      const question = row?.label.trim() ?? unknownQuestion;
      if (andRetry && answerKeptWithRun) {
        const saveToLibrary = row?.reusable !== false;
        const requeued = await answerAIApplyRun(forRun, {
          question,
          answer,
          saveToLibrary,
          ...(saveToLibrary && answerCategory ? { category: answerCategory } : {}),
        });
        if (requeued) {
          if (currentRunIdRef.current === forRun) setSavedAnswer(answer);
          onAnswerSaved?.(
            question,
            `Answer saved for this job${!row ? '' : saveToLibrary ? ' and in your Answer Library' : ' only'}. ${run.jobTitle || 'The application'} is back in the queue.`,
          );
          onRunApproved?.(run);
          onAccountsChanged();
          return;
        }
        if (!saveToLibrary) throw new Error('This application changed. Refresh and try again.');
      }
      await createAnswer({ category: answerCategory ?? 'general', question, answer });
      if (currentRunIdRef.current === forRun) setSavedAnswer(answer);
      onAnswerSaved?.(question);
      if (andRetry && answerRetryOffered) {
        onAction(run, 'retry');
        if (currentRunIdRef.current === forRun) {
          setAnswerNotice({ kind: 'ok', text: 'Answer saved to your library and run re-queued.' });
        }
      } else if (currentRunIdRef.current === forRun) {
        setAnswerNotice({ kind: 'ok', text: 'Saved to your Answer Library.' });
      }
    } catch (err) {
      if (currentRunIdRef.current === forRun) {
        setAnswerNotice({ kind: 'err', text: errorText(err, 'Could not save the answer. Try again.') });
      }
    } finally {
      if (currentRunIdRef.current === forRun) setSavingAnswer(false);
    }
  };

  const handleSaveSitePassword = async () => {
    if (!siteAccount || newPassword.length < 6 || newPassword.length > 200 || savingPassword) return;
    const forRun = run.id;
    setSavingPassword(true);
    setPasswordNotice(null);
    try {
      await updateSiteAccountPassword(siteAccount.id, newPassword);
      if (currentRunIdRef.current === forRun) {
        setNewPassword('');
        setEditingPassword(false);
        setPasswordNotice({ kind: 'ok', text: 'Password updated. AI Apply will use it on the next attempt.' });
      }
      onAccountsChanged();
    } catch (err) {
      if (currentRunIdRef.current === forRun) {
        setPasswordNotice({ kind: 'err', text: errorText(err, 'Could not update the site password.') });
      }
    } finally {
      if (currentRunIdRef.current === forRun) setSavingPassword(false);
    }
  };

  return (
    <aside aria-label="Run inspector" className="flex min-w-0 flex-col gap-3 p-4">
      <header className="flex min-w-0 flex-col gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <div className="min-w-0 flex-1">
            {showTitle ? (
              <h3 className="text-[length:var(--fs-sm)] font-semibold leading-5 tracking-[-0.01em] text-ink">
                {run.jobId ? (
                  <Link to={searchJobPath(run.jobId)} className="jobs-touch-link hover:underline">
                    {run.jobTitle || 'Untitled role'}
                  </Link>
                ) : (
                  run.jobTitle || 'Untitled role'
                )}
              </h3>
            ) : null}
            <p className="mt-0.5 text-[12px] leading-4 text-ink3">
              <span className={cn('font-medium', status.tone)}>
                {run.status === 'running' ? (
                  <Loader2Icon
                    className="mr-1 inline size-3 animate-spin align-[-2px]"
                    aria-hidden
                  />
                ) : null}
                {status.label}
              </span>
              {meta.map((part, index) => (
                <span key={`${index}:${part}`}> · {part}</span>
              ))}
            </p>
          </div>
          <PinButton
            item={{
              id: `run:${run.id}`,
              kind: 'run',
              label: run.jobTitle || 'AI Apply run',
              subtitle: run.jobCompany || host || 'AI Apply run',
              to: `${JOBS_PATHS.applyAI}?run=${encodeURIComponent(run.id)}`,
              badge: status.label,
            }}
          />
        </div>
        {externalUrl && run.channel === 'browser' ? (
          <button
            tabIndex={openingTab ? -1 : 0}
            type="button"
            className={cn(APPLY_BTN_SECONDARY, 'self-start')}
            disabled={openingTab}
            onClick={() => void handleOpenTab()}
          >
            {openingTab ? (
              <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
            ) : (
              <ExternalLinkIcon className="size-3.5" aria-hidden />
            )}
            Open employer tab
          </button>
        ) : null}
      </header>

      {run.channel === 'browser' && run.status !== 'canceled' ? (
        <ol aria-label={`Progress ${progress} of 5`} className="grid grid-cols-5 gap-1">
          {APPLY_STAGES.map((stage, index) => {
            const reached = index < progress;
            const current = index + 1 === progress;
            return (
              <li
                key={stage}
                aria-current={current ? 'step' : undefined}
                className="flex min-w-0 flex-col gap-1"
              >
                <span
                  className={cn(
                    'h-1 w-full rounded-full transition-colors',
                    reached
                      ? run.status === 'needs_user' && current
                        ? 'bg-warn'
                        : run.status === 'failed' && current
                          ? 'bg-bad'
                          : run.status === 'submitted'
                            ? 'bg-good'
                            : 'bg-[var(--accent)]'
                      : 'bg-[var(--jobs-muted-fill)]',
                    current && run.status === 'running' && 'animate-pulse',
                  )}
                />
                <span
                  className={cn(
                    'truncate text-[12px]',
                    current ? 'font-medium text-ink' : reached ? 'text-ink2' : 'text-ink3',
                  )}
                >
                  {stage}
                </span>
              </li>
            );
          })}
        </ol>
      ) : null}

      {run.status === 'submitted' ? (
        <div className="flex items-start gap-2">
          <CheckCircle2Icon className="mt-0.5 size-4 shrink-0 text-good" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-[length:var(--fs-xs)] font-medium text-ink">Application confirmed</p>
            <p className="mt-0.5 text-[12px] leading-4 text-ink2">
              {run.confirmation ||
                (run.channel === 'email'
                  ? 'Delivered via your private apply email.'
                  : 'Submitted on the employer site.')}
            </p>
          </div>
          {onViewProof ? (
            <button
              tabIndex={0}
              type="button"
              className={APPLY_BTN_SOFT}
              onClick={() => onViewProof(run)}
            >
              <ShieldCheckIcon className="size-3.5" aria-hidden />
              Proof
            </button>
          ) : null}
        </div>
      ) : null}

      {run.status === 'canceled' ? (
        <p className="text-[12px] leading-4 text-ink2">{canceledReason(run.reason)}</p>
      ) : null}

      {blocked ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-start gap-2">
            {run.status === 'needs_user' ? (
              <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
            ) : (
              <ShieldAlertIcon className="mt-0.5 size-4 shrink-0 text-bad" aria-hidden />
            )}
            <div className="min-w-0 flex-1">
              <p className="text-[length:var(--fs-xs)] font-medium text-ink">{guidance.title}</p>
              <p className="mt-0.5 text-[12px] leading-4 text-ink2">{guidance.actionHint}</p>
            </div>
          </div>
          <div
            data-testid="ai-apply-root-cause-triage"
            className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] text-ink3"
          >
            <span>
              <span className="font-medium text-ink2">{cause.label}</span> · {cause.fix} fix
            </span>
            <span aria-hidden>·</span>
            <button
              tabIndex={0}
              type="button"
              data-testid="copy-run-diagnostic"
              className="font-medium text-ink2 underline-offset-2 hover:text-ink hover:underline"
              onClick={() => {
                const summary = formatRunDiagnosticBundle(run, cause.label);
                void copyToClipboard(summary).then((ok) =>
                  setCopiedDiagnostic(ok ? 'yes' : 'failed'),
                );
              }}
            >
              {copiedDiagnostic === 'yes'
                ? 'Copied diagnostic'
                : copiedDiagnostic === 'failed'
                  ? 'Copy blocked. Try again'
                  : 'Copy diagnostic'}
            </button>
          </div>
          {run.reason === 'verification' ? (
            <Link to={JOBS_PATHS.inbox} className={cn(APPLY_BTN_SOFT, 'self-start')}>
              <MailIcon className="size-3.5" aria-hidden />
              Open Jobs inbox
            </Link>
          ) : null}
        </div>
      ) : null}

      <AIApplyAnswerApproval
        key={`${run.id}:${run.updatedAt}`}
        run={run}
        disabled={pending}
        onReload={onAccountsChanged}
        onApproved={onRunApproved}
      />

      {blocked && unknownQuestion && (reusableAnswer || answerKeptWithRun) ? (
        <AIApplyRunAnswerBlocker
          unknownQuestion={unknownQuestion}
          reusable={reusableAnswer}
          answerFieldId={answerFieldId}
          answerNoticeId={answerNoticeId}
          answerCategory={answerCategory ?? 'general'}
          answerText={answerText}
          answerNotice={answerNotice}
          answerTooLong={answerTooLong}
          suggesting={suggesting}
          savingAnswer={savingAnswer}
          pending={pending}
          answerRetryOffered={answerRetryOffered}
          onSuggest={() => void handleSuggestAnswer()}
          onCategoryChange={setAnswerCategory}
          onTextChange={(next) => {
            setAnswerText(next);
            if (answerNotice?.kind === 'err') setAnswerNotice(null);
          }}
          onSave={(andRetry) => void handleSaveAnswer(andRetry)}
        />
      ) : null}

      {blocked && accountBlocker ? (
        <AIApplyRunAccountBlocker
          siteAccount={siteAccount}
          passwordNotice={passwordNotice}
          editingPassword={editingPassword}
          newPassword={newPassword}
          savingPassword={savingPassword}
          onOpenSetup={onOpenSetup}
          onStartEdit={() => setEditingPassword(true)}
          onCancelEdit={() => {
            setEditingPassword(false);
            setNewPassword('');
          }}
          onPasswordChange={setNewPassword}
          onSavePassword={() => void handleSaveSitePassword()}
        />
      ) : null}

      <AIApplyRunFooterActions
        run={run}
        reviewOffered={reviewOffered}
        blocked={blocked}
        pending={pending}
        canRetry={canRetry}
        answerRetryOffered={answerRetryOffered}
        confirmNotSubmitted={confirmNotSubmitted}
        onConfirmNotSubmittedChange={setConfirmNotSubmitted}
        onAction={onAction}
        onAllowConsents={onAllowConsents}
        onPrioritize={onPrioritize}
      />

      {run.channel === 'browser' && run.resumeSnapshot ? (
        <div className="flex flex-col gap-1 text-sm">
          {run.status === 'submitted' && run.resumeSnapshot.uploadedAt ? (
            <a
              className="font-medium underline underline-offset-2"
              href={apiUrl(
                `/api/jobs/ai-apply/runs/${encodeURIComponent(run.id)}/submitted-resume`,
              )}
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
      ) : null}
      <AIApplyRunScreenshots shots={run.proofScreenshots} />

      {run.status !== 'queued' ? (
        <AIApplyRunApplication
          key={run.id}
          runId={run.id}
          status={run.status}
          channel={run.channel}
        />
      ) : null}

      <AIApplyRunSteps run={run} />
    </aside>
  );
}
