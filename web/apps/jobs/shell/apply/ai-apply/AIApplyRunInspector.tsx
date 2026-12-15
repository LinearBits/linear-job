import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  KeyRound,
  Loader2,
  Mail,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { JOBS_PATHS, searchJobPath } from '@jobs/jobsPaths';
import { sourceLabel } from '@jobs/shell/jobs/data/jobLabels';
import { PinButton } from '@jobs/shell/studio/PinButton';
import {
  createAnswer,
  suggestAnswer,
  type AnswerCategory,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import {
  APPLY_BTN_PRIMARY,
  APPLY_BTN_SECONDARY,
  APPLY_BTN_SOFT,
  APPLY_EYEBROW,
  APPLY_INPUT,
  APPLY_TEXTAREA,
} from '../applyUi';
import { ANSWER_MAX_CHARS, overLimitMessage, unfinishedTemplateMessage } from '../applyLimits';
import {
  canceledReason,
  revealSiteAccountPassword,
  updateSiteAccountPassword,
  type AIApplyRun,
  type SiteAccount,
} from './aiApplyApi';
import {
  APPLY_STAGES,
  STEP_COPY,
  applyHost,
  blockerGuidance,
  canRetryRun,
  errorText,
  extractUnknownFieldQuestion,
  isAccountBlocker,
  matchingSiteAccount,
  needsReviewBeforeRetry,
  NO_AI_DRAFT,
  queuedRunDetail,
  runProgress,
  siteAccountStatusLabel,
  stepTime,
  timeAgo,
  unmentionedProviders,
} from './aiApplyHelpers';
import { safeExternalUrl } from '@jobs/lib/utils/url';
import { AIApplySecretValue } from './AIApplySecretValue';
import { AIApplyRunApplication } from './AIApplyRunApplication';
import { runStatusWord } from './AIApplyRunRow';

const ANSWER_CATEGORIES: { id: AnswerCategory; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'work_auth', label: 'Work authorization' },
  { id: 'compensation', label: 'Compensation' },
  { id: 'relocation', label: 'Relocation' },
  { id: 'motivation', label: 'Motivation' },
  { id: 'eeo', label: 'EEO' },
];

const BLOCK = 'flex flex-col gap-2 border-t border-[var(--jobs-hairline)] pt-3';

/** What stopped a run, in a few words, with a rough fix time. */
function rootCause(run: AIApplyRun): { label: string; fix: string } {
  const question = extractUnknownFieldQuestion(run.reason);
  if (question) return { label: 'Custom screening question', fix: '~30 sec' };
  if (isAccountBlocker(run.reason)) return { label: 'Employer site credentials', fix: '~1 min' };
  if (run.reason === 'verification') return { label: 'Email verification code', fix: '~30 sec' };
  if (run.reason === 'captcha') return { label: 'Human verification / CAPTCHA', fix: '~1 min' };
  if (needsReviewBeforeRetry(run)) return { label: 'Submission state review', fix: '~2 min' };
  return { label: 'Portal timeout / selector drift', fix: '~2 min' };
}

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
  onAnswerSaved?: (question: string) => void;
  /** Opens the submission proof of a sent run. */
  onViewProof?: (run: AIApplyRun) => void;
  /** Allows standard privacy notices for every run and puts this one back in the queue. */
  onAllowConsents?: (run: AIApplyRun) => void;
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
  showTitle = true,
}: AIApplyRunInspectorProps) {
  const [confirmNotSubmitted, setConfirmNotSubmitted] = useState(false);
  const [answerText, setAnswerText] = useState('');
  const currentRunIdRef = useRef(run?.id);
  currentRunIdRef.current = run?.id;
  const [answerCategory, setAnswerCategory] = useState<AnswerCategory>('general');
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
  const [passwordNotice, setPasswordNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null,
  );
  const [openingTab, setOpeningTab] = useState(false);
  const [copiedDiagnostic, setCopiedDiagnostic] = useState(false);

  useEffect(() => {
    setConfirmNotSubmitted(false);
    setAnswerText('');
    setAnswerCategory('general');
    setAnswerNotice(null);
    setEditingPassword(false);
    setNewPassword('');
    setPasswordNotice(null);
    setCopiedDiagnostic(false);
  }, [run?.id, run?.status, run?.reason, run?.attempts]);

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
  const canRetry = canRetryRun(run);
  const unknownQuestion = extractUnknownFieldQuestion(run.reason);
  const answerRetryOffered =
    Boolean(unknownQuestion) && run.channel === 'browser' && !reviewRequired && canRetry;
  const accountBlocker = isAccountBlocker(run.reason);
  const siteAccount = accountBlocker ? matchingSiteAccount(run, accounts) : null;
  const guidance = blockerGuidance(run);
  const cause = rootCause(run);
  const pending = busy !== null || savingAnswer || savingPassword;
  const totalAttempts = run.totalAttempts ?? run.attempts;
  const blocked = run.status === 'needs_user' || run.status === 'failed';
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
    setSuggesting(true);
    setAnswerNotice(null);
    try {
      const forRun = run.id;
      const drafted = await suggestAnswer(unknownQuestion, run.jobId);
      // The inspector is reused across runs; drop a draft for a run no longer open.
      if (currentRunIdRef.current !== forRun) return;
      if (drafted.trim()) setAnswerText(drafted);
      else setAnswerNotice({ kind: 'err', text: NO_AI_DRAFT });
    } catch (err) {
      setAnswerNotice({
        kind: 'err',
        text: errorText(err, 'Could not draft an answer with AI. Type one manually below.'),
      });
    } finally {
      setSuggesting(false);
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
    setSavingAnswer(true);
    setAnswerNotice(null);
    try {
      await createAnswer({
        category: answerCategory,
        question: unknownQuestion,
        answer: answerText.trim(),
      });
      onAnswerSaved?.(unknownQuestion);
      if (andRetry && run.channel === 'browser' && !reviewRequired && canRetry) {
        onAction(run, 'retry');
        setAnswerNotice({ kind: 'ok', text: 'Answer saved to your library and run re-queued.' });
      } else {
        setAnswerNotice({ kind: 'ok', text: 'Saved to your Answer Library.' });
      }
    } catch (err) {
      setAnswerNotice({
        kind: 'err',
        text: errorText(err, 'Could not save the answer. Try again.'),
      });
    } finally {
      setSavingAnswer(false);
    }
  };

  const handleSaveSitePassword = async () => {
    if (!siteAccount || newPassword.length < 6 || newPassword.length > 200 || savingPassword) {
      return;
    }
    setSavingPassword(true);
    setPasswordNotice(null);
    try {
      await updateSiteAccountPassword(siteAccount.id, newPassword);
      setNewPassword('');
      setEditingPassword(false);
      setPasswordNotice({
        kind: 'ok',
        text: 'Password updated. AI Apply will use it on the next attempt.',
      });
      onAccountsChanged();
    } catch (err) {
      setPasswordNotice({
        kind: 'err',
        text: errorText(err, 'Could not update the site password.'),
      });
    } finally {
      setSavingPassword(false);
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
                  <Link to={searchJobPath(run.jobId)} className="hover:underline">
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
                  <Loader2 className="mr-1 inline size-3 animate-spin align-[-2px]" aria-hidden />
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
            type="button"
            className={cn(APPLY_BTN_SECONDARY, 'self-start')}
            disabled={openingTab}
            onClick={() => void handleOpenTab()}
          >
            {openingTab ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
            ) : (
              <ExternalLink className="size-3.5" aria-hidden />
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
                    'truncate text-[11px]',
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
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-good" aria-hidden />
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
            <button type="button" className={APPLY_BTN_SOFT} onClick={() => onViewProof(run)}>
              <ShieldCheck className="size-3.5" aria-hidden />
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
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
            ) : (
              <ShieldAlert className="mt-0.5 size-4 shrink-0 text-bad" aria-hidden />
            )}
            <div className="min-w-0 flex-1">
              <p className="text-[length:var(--fs-xs)] font-medium text-ink">{guidance.title}</p>
              <p className="mt-0.5 text-[12px] leading-4 text-ink2">{guidance.actionHint}</p>
            </div>
          </div>
          <div
            data-testid="ai-apply-root-cause-triage"
            className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-ink3"
          >
            <span>
              <span className="font-medium text-ink2">{cause.label}</span> · {cause.fix} fix
            </span>
            <span aria-hidden>·</span>
            <button
              type="button"
              data-testid="copy-run-diagnostic"
              className="font-medium text-ink2 underline-offset-2 hover:text-ink hover:underline"
              onClick={() => {
                const summary = [
                  `Run: ${run.id}`,
                  `Role: ${run.jobTitle || 'Untitled'} @ ${run.jobCompany || 'Employer'}`,
                  `Status: ${run.status}`,
                  `Reason: ${run.reason || 'n/a'}`,
                  `Site: ${run.siteKey || run.atsProvider || run.channel}`,
                  `Steps: ${run.steps.map((s) => `${s.step}(${s.detail || ''})`).join(' -> ') || 'none'}`,
                ].join(' | ');
                void navigator.clipboard?.writeText(summary);
                setCopiedDiagnostic(true);
              }}
            >
              {copiedDiagnostic ? 'Copied diagnostic' : 'Copy diagnostic'}
            </button>
          </div>
          {run.reason === 'verification' ? (
            <Link to={JOBS_PATHS.inbox} className={cn(APPLY_BTN_SOFT, 'self-start')}>
              <Mail className="size-3.5" aria-hidden />
              Open Jobs inbox
            </Link>
          ) : null}
        </div>
      ) : null}

      {blocked && unknownQuestion ? (
        <div className={BLOCK}>
          <div className="flex items-start justify-between gap-2">
            <p className="min-w-0 text-[12px] font-medium leading-4 text-ink">
              “{unknownQuestion}”
            </p>
            <button
              type="button"
              className={APPLY_BTN_SOFT}
              disabled={suggesting || pending}
              onClick={() => void handleSuggestAnswer()}
            >
              {suggesting ? (
                <Loader2 className="size-3 animate-spin" aria-hidden />
              ) : (
                <Sparkles className="size-3" aria-hidden />
              )}
              Draft with AI
            </button>
          </div>
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor={answerFieldId} className="text-[length:var(--fs-2xs)] text-ink3">
                Your reusable answer
              </label>
              <select
                aria-label="Answer category"
                className="h-6 rounded-md border-0 bg-transparent pr-1 text-right text-[length:var(--fs-2xs)] text-ink2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
                value={answerCategory}
                disabled={pending}
                onChange={(event) => setAnswerCategory(event.target.value as AnswerCategory)}
              >
                {ANSWER_CATEGORIES.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>
            <textarea
              id={answerFieldId}
              rows={2}
              className={APPLY_TEXTAREA}
              placeholder="Type the answer AI Apply should use…"
              value={answerText}
              disabled={pending}
              onChange={(event) => {
                setAnswerText(event.target.value);
                if (answerNotice?.kind === 'err') setAnswerNotice(null);
              }}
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
            <button
              type="button"
              className={APPLY_BTN_SECONDARY}
              disabled={!answerText.trim() || pending}
              onClick={() => void handleSaveAnswer(false)}
            >
              Save to Answer Library
            </button>
            {answerRetryOffered ? (
              <button
                type="button"
                className={APPLY_BTN_PRIMARY}
                disabled={!answerText.trim() || pending}
                onClick={() => void handleSaveAnswer(true)}
              >
                {savingAnswer ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                ) : (
                  <Check className="size-3.5" aria-hidden />
                )}
                Save answer &amp; Retry
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {blocked && accountBlocker ? (
        <div className={BLOCK}>
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex min-w-0 items-center gap-1.5 text-[12px] font-medium text-ink">
              <KeyRound className="size-3.5 shrink-0 text-ink3" aria-hidden />
              <span className="truncate">
                {siteAccount
                  ? siteAccount.siteLabel || siteAccount.siteKey
                  : 'No saved employer account matched'}
              </span>
            </span>
            <button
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
                    void handleSaveSitePassword();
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
                      onChange={(event) => setNewPassword(event.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className={APPLY_BTN_SOFT}
                    onClick={() => {
                      setEditingPassword(false);
                      setNewPassword('');
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className={APPLY_BTN_PRIMARY}
                    disabled={savingPassword || newPassword.length < 6 || newPassword.length > 200}
                  >
                    Save password
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  className="self-start text-[12px] font-medium text-ink2 hover:text-ink hover:underline"
                  onClick={() => setEditingPassword(true)}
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
      ) : null}

      {reviewOffered ? (
        <div className={BLOCK}>
          <label className="flex items-start gap-2 text-[12px] leading-4 text-ink2">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={confirmNotSubmitted}
              onChange={(event) => setConfirmNotSubmitted(event.target.checked)}
            />
            I checked the employer portal and confirmation email, and this application was not
            submitted.
          </label>
          <div className="flex flex-wrap justify-end gap-1.5">
            <button
              type="button"
              className={APPLY_BTN_SOFT}
              disabled={pending}
              onClick={() => onAction(run, 'complete')}
            >
              It was submitted
            </button>
            <button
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
              type="button"
              // One filled button: "Save answer & Retry" leads when it is offered.
              className={answerRetryOffered ? APPLY_BTN_SECONDARY : APPLY_BTN_PRIMARY}
              disabled={pending}
              onClick={() => onAction(run, 'complete')}
            >
              I finished it
            </button>
          ) : null}
          {canRetry && run.channel === 'browser' ? (
            <button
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
              type="button"
              className="ml-auto text-[12px] font-medium text-ink3 hover:text-bad"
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
              <Loader2 className="size-3.5 shrink-0 animate-spin text-ink2" aria-hidden />
            ) : (
              <Clock className="size-3.5 shrink-0 text-ink3" aria-hidden />
            )}
            {run.status === 'running' ? 'The extension is applying now.' : queuedRunDetail(run)}
          </span>
          <button
            type="button"
            className="shrink-0 text-[12px] font-medium text-ink3 hover:text-bad"
            disabled={pending}
            onClick={() => onAction(run, 'cancel')}
          >
            Cancel run
          </button>
        </div>
      ) : null}

      {run.status !== 'queued' ? (
        <AIApplyRunApplication
          key={run.id}
          runId={run.id}
          status={run.status}
          channel={run.channel}
        />
      ) : null}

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
                      <p className="mt-0.5 text-[11px] text-ink3">
                        AI: {unmentionedProviders(step).join(', ')}
                      </p>
                    ) : null}
                  </div>
                  <time dateTime={step.at} className="shrink-0 text-[11px] tabular-nums text-ink3">
                    {stepTime(step.at)}
                  </time>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </aside>
  );
}
