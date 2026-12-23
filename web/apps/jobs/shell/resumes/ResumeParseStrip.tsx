import {
  FileScanIcon,
  KeyRoundIcon,
  ListChecksIcon,
  Loader2Icon,
  RefreshCwIcon,
  Wand2Icon,
  XIcon,
} from 'lucide-react';
import type { ResumeEditorState } from './useResumeEditorState';
import { INTERNAL_REASON, READER_DOWN_COPY, READER_DOWN_REASON } from './library/resumeSummary';

type StripCopy = { badge: string; tone: 'warn' | 'bad' | 'info'; text: string };

/** A server reason about the file itself, or null when it only describes our pipeline. */
function fileReason(raw: string | undefined): string | undefined {
  const reason = raw?.trim();
  return reason && !INTERNAL_REASON.test(reason) ? reason : undefined;
}

/** Plain-language status for the strip; never names a parsing engine. */
function stripCopy(state: ResumeEditorState, aiAvailable: boolean, canReparse: boolean): StripCopy {
  const { resume, guestEmpty, guestTextOnly, intakeParseMode, sparseStructure, isGuest } = state;
  if (guestEmpty) {
    return {
      badge: 'Saved on this device',
      tone: 'warn',
      text: 'We saved the file but couldn’t read any text from it. Try a text-based PDF, DOCX, or TXT — or fill in the fields yourself.',
    };
  }
  if (guestTextOnly) {
    return {
      badge: 'Saved on this device',
      tone: 'info',
      text: 'Your text is in Summary. Fill in the other sections, or sign in and upload the file for a structured draft.',
    };
  }
  if (resume.parseStatus === 'processing') {
    return {
      badge: 'Reading file',
      tone: 'info',
      text: 'Reading your file — you’ll review what we found before anything changes.',
    };
  }
  // A finished reading waits for review: its banner is the next step, so no
  // basic-draft or re-parse nudge competes with it.
  if (resume.parseProposal) {
    return {
      badge: 'Reading ready',
      tone: 'info',
      text: 'A new reading of your file is waiting. Review it to choose which version to keep.',
    };
  }
  // The server's reason (e.g. a password-protected file) says what to fix.
  const reason = fileReason(resume.parseError);
  if (
    resume.parseStatus === 'failed' &&
    !reason &&
    READER_DOWN_REASON.test(resume.parseError?.trim() ?? '')
  ) {
    return { badge: 'Reprocess', tone: 'warn', text: READER_DOWN_COPY };
  }
  if (resume.parseStatus === 'failed') {
    return {
      badge: 'Couldn’t read file',
      tone: 'bad',
      text:
        reason ||
        'We couldn’t read text from this file. Try a text-based PDF, DOCX, or TXT, or fill in the fields yourself.',
    };
  }
  if (resume.parseStatus === 'needs_review') {
    const needsKeyText =
      !isGuest && intakeParseMode === 'basic' && !aiAvailable
        ? reason || 'Connect an AI provider key to build your editable version from this file.'
        : reason
          ? `Draft ready — check the fields we filled in. ${reason}`
          : 'Draft ready — check the fields we filled in.';
    return {
      badge: 'Needs review',
      tone: 'warn',
      text: needsKeyText,
    };
  }
  if (intakeParseMode === 'basic' || sparseStructure) {
    return {
      badge: 'Basic draft',
      tone: 'warn',
      text: reason
        ? `This is a basic draft — ${reason}`
        : canReparse
          ? 'This is a basic draft — check each section, or re-parse with AI for a stronger read.'
          : 'This is a basic draft — check each section before you use it.',
    };
  }
  return {
    badge: 'Incomplete',
    tone: 'warn',
    text: 'Some sections came back empty. Add them here, or re-upload a text-based PDF or DOCX.',
  };
}

/**
 * The draft's state in two words and a tone, for the command row's status
 * pill. A `bad` tone (the file could not be read) is critical: the strip then
 * stays on screen instead of folding into the pill's popover.
 */
export function parseStripSummary(state: ResumeEditorState): Pick<StripCopy, 'badge' | 'tone'> {
  const { badge, tone } = stripCopy(
    state,
    state.canUseAI,
    state.canProcessResume && state.recoverableParseStatus,
  );
  return { badge, tone };
}

/**
 * What state the draft is in, a way to the fields that need a look, and a
 * re-parse or BYOK key connection prompt. `inline` is the dismissible row a
 * critical state keeps; `panel` is the same content in the status pill's popover.
 */
export function ResumeParseStrip({
  state,
  outstandingNotes,
  onReviewFields,
  onOpenCoach,
  onDismissed,
  onConnectAi,
  onOpenFile,
  aiAvailable,
  variant = 'inline',
}: {
  variant?: 'inline' | 'panel';
  state: ResumeEditorState;
  /** Unresolved parser notes; zero swaps "Review fields" for the Coach. */
  outstandingNotes: number;
  onReviewFields: () => void;
  /** Opens the Coach tab — the field-by-field check when the parser left no notes. */
  onOpenCoach?: (() => void) | undefined;
  /** After Dismiss hides the status (the panel variant's pill goes with it): where focus goes next. */
  onDismissed?: (() => void) | undefined;
  /** Opens the BYOK AI key connection dialog when no provider key is configured. */
  onConnectAi?: (() => void) | undefined;
  /** Opens the File panel: how the upload was read, step by step. */
  onOpenFile?: (() => void) | undefined;
  /** Live AI route availability (from useResumeAiRoute); falls back to state.canUseAI. */
  aiAvailable?: boolean | undefined;
}) {
  const {
    resume,
    isGuest,
    guestEmpty,
    guestTextOnly,
    canUseAI,
    canProcessResume,
    recoverableParseStatus,
    processBusy,
    processError,
    processRefreshPending,
    isDirty,
    handleProcessResume,
    setParseNoticeDismissed,
    syncingVault,
    syncVaultNotice,
    handleSyncToVault,
    readOnly,
  } = state;
  const resolvedAi = aiAvailable ?? canUseAI;
  const canReparse = canProcessResume && recoverableParseStatus;
  const canSyncVault =
    !isGuest && !readOnly && !guestEmpty && !guestTextOnly && resume.parseStatus !== 'processing';
  const copy = stripCopy(state, resolvedAi, canReparse);

  return (
    <section
      className="resume-parse-strip"
      data-tone={copy.tone}
      data-variant={variant}
      aria-label="Draft status"
    >
      <span className="resume-parse-strip__badge">
        <span className="resume-parse-strip__dot" aria-hidden />
        {copy.badge}
      </span>
      <p className="resume-parse-strip__text">{copy.text}</p>
      <div className="resume-parse-strip__actions">
        {!isGuest && !resolvedAi && onConnectAi ? (
          <button
            tabIndex={0}
            type="button"
            onClick={onConnectAi}
            className="resume-parse-strip__button"
          >
            <KeyRoundIcon className="h-3.5 w-3.5" aria-hidden />
            Connect AI key
          </button>
        ) : null}
        {outstandingNotes > 0 ? (
          <button
            tabIndex={0}
            type="button"
            onClick={onReviewFields}
            className="resume-parse-strip__button"
          >
            <ListChecksIcon className="h-3.5 w-3.5" aria-hidden />
            Review fields ({outstandingNotes})
          </button>
        ) : onOpenCoach && resume.parseStatus !== 'processing' ? (
          <button
            tabIndex={0}
            type="button"
            onClick={onOpenCoach}
            className="resume-parse-strip__button"
          >
            <Wand2Icon className="h-3.5 w-3.5" aria-hidden />
            Check with Coach
          </button>
        ) : null}
        {canReparse ? (
          <button
            tabIndex={processBusy || isDirty ? -1 : 0}
            type="button"
            disabled={processBusy || isDirty}
            title={isDirty ? 'Save or discard your edits before re-parsing' : undefined}
            onClick={() => void handleProcessResume()}
            className="resume-parse-strip__button"
          >
            {processBusy ? (
              <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <RefreshCwIcon className="h-3.5 w-3.5" aria-hidden />
            )}
            {processBusy ? 'Starting…' : resume.parseStatus === 'processing' ? 'Retry' : 'Re-parse'}
          </button>
        ) : null}
        {onOpenFile ? (
          <button
            tabIndex={0}
            type="button"
            onClick={onOpenFile}
            className="resume-parse-strip__link"
          >
            <FileScanIcon className="h-3.5 w-3.5" aria-hidden />
            How we read your file
          </button>
        ) : null}
        {canSyncVault && handleSyncToVault ? (
          <button
            tabIndex={syncingVault ? -1 : 0}
            type="button"
            disabled={syncingVault}
            onClick={() => void handleSyncToVault()}
            className="resume-parse-strip__button"
          >
            {syncingVault ? <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
            {syncingVault ? 'Syncing…' : 'Sync to Applicant Vault'}
          </button>
        ) : null}
      </div>
      <button
        tabIndex={0}
        type="button"
        onClick={() => {
          setParseNoticeDismissed(true);
          onDismissed?.();
        }}
        aria-label="Dismiss draft status"
        className="resume-parse-strip__dismiss"
      >
        <XIcon className="h-3.5 w-3.5" aria-hidden />
      </button>
      {processRefreshPending || (isDirty && canReparse) || processError || syncVaultNotice ? (
        <p
          className="resume-parse-strip__detail"
          role={processError || syncVaultNotice?.kind === 'err' ? 'alert' : 'status'}
        >
          {processError ||
            syncVaultNotice?.text ||
            (processRefreshPending
              ? 'Processing finished; your unsaved edits are protected. Save or revert them to refresh the form.'
              : 'Save or discard your edits before re-parsing.')}
        </p>
      ) : null}
    </section>
  );
}
