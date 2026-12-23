import {
  CheckIcon,
  FileScanIcon,
  FileUpIcon,
  HistoryIcon,
  LanguagesIcon,
  Link2Icon,
  Volume2Icon,
  VolumeXIcon,
} from 'lucide-react';
import { isLocalId } from '@jobs/lib/persistence/localId';
import { relativeTime } from '@linearbits/shared/ui/relativeTime';
import { cn } from '@/lib/utils/cn';
import type { Resume, ResumeAiRoute, ResumeParseProposal } from './data/resumesApi';
import type { ResumeHistoryState } from './history/useResumeHistory';
import { parseStatusLabel, parseStatusTone } from './library/resumeSummary';
import { ParseProposalBanner } from './proposal/ParseProposalReview';
import type { ResumeMoreItem } from './ResumeEditorActionBar';
import { ResumeEditorAlert } from './ResumeEditorAlert';
import { ResumeParseStrip, parseStripSummary } from './ResumeParseStrip';
import type { ResumeEditorState } from './useResumeEditorState';
import { ResumePopover } from './workspace/ResumePopover';
import type { ResumeEditorTab } from './workspace/resumeWorkspaceTypes';

interface ResumeEditorStatusPillProps {
  resume: Resume;
  state: ResumeEditorState;
  readOnly: boolean;
  showFile: boolean;
  aiRoute: ResumeAiRoute | null;
  outstandingNotes: number;
  fileDetails?: (() => void) | undefined;
  onConnectAi: () => void;
  onReviewFields: () => void;
  onOpenDock: (tab: ResumeEditorTab) => void;
}

/**
 * The draft's status is one chip in the command bar; its popover holds what
 * to do about it (connect a key, review fields, re-parse) and the File panel.
 */
export function ResumeEditorStatusPill({
  resume,
  state,
  readOnly,
  showFile,
  aiRoute,
  outstandingNotes,
  fileDetails,
  onConnectAi,
  onReviewFields,
  onOpenDock,
}: ResumeEditorStatusPillProps) {
  const { showParseNotice } = state;
  const parseSummary = parseStripSummary(state);
  const needsAiKeyToBuildEditable =
    !readOnly &&
    !state.isGuest &&
    resume.parseMode === 'basic' &&
    resume.parseStatus === 'needs_review' &&
    Boolean(aiRoute && !aiRoute.available);
  const criticalParse =
    showParseNotice &&
    (parseSummary.tone === 'bad' ||
      state.processRefreshPending ||
      (!showFile && needsAiKeyToBuildEditable));

  if (showParseNotice) {
    return (
      <ResumePopover
        label="Draft status"
        width={440}
        align="left"
        trigger={(props) => (
          <button
            tabIndex={0}
            {...props}
            className="resume-status-pill"
            data-tone={parseSummary.tone}
            data-critical={criticalParse ? '' : undefined}
            aria-label={`Draft status: ${parseSummary.badge}`}
            title="What to check in this draft"
          >
            <span aria-hidden className="resume-status-pill__dot" />
            <span className="resume-status-pill__label">{parseSummary.badge}</span>
          </button>
        )}
      >
        {(close) => (
          <ResumeParseStrip
            variant="panel"
            state={state}
            outstandingNotes={outstandingNotes}
            aiAvailable={aiRoute?.available}
            onConnectAi={
              readOnly || state.isGuest
                ? undefined
                : () => {
                    close(false);
                    onConnectAi();
                  }
            }
            onReviewFields={() => {
              close(false);
              onReviewFields();
            }}
            onOpenCoach={() => {
              close(false);
              onOpenDock('review');
            }}
            onOpenFile={
              fileDetails
                ? () => {
                    close(false);
                    fileDetails();
                  }
                : undefined
            }
            onDismissed={() => {
              close(false);
              // The pill unmounts with the status; keep focus in the command row.
              requestAnimationFrame(() =>
                document
                  .querySelector<HTMLElement>(
                    '.rstudio .resume-cmd__signals button, .rstudio .resume-cmd input',
                  )
                  ?.focus(),
              );
            }}
          />
        )}
      </ResumePopover>
    );
  }

  const staticStatus = parseStatusLabel(resume);
  if (staticStatus === 'Ready' || staticStatus === 'AI structured') return null;

  // Dismissed: a plain label while the draft still is what it is.
  return (
    <span className="resume-status-pill" data-tone={parseStatusTone(resume)} data-static="">
      <span aria-hidden className="resume-status-pill__dot" />
      <span className="resume-status-pill__label">{staticStatus}</span>
    </span>
  );
}

interface BuildEditorMoreItemsArgs {
  resumeId: string;
  readOnly: boolean;
  isGuest: boolean;
  baseEditBlocked?: string | undefined;
  fileDetails?: (() => void) | undefined;
  readAloudSupported: boolean;
  readAloudSpeaking: boolean;
  onToggleReadAloud: () => void;
  onOpenUpdate: () => void;
  onOpenShare: () => void;
  onOpenTranslate: () => void;
}

export function buildEditorMoreItems({
  resumeId,
  readOnly,
  isGuest,
  baseEditBlocked,
  fileDetails,
  readAloudSupported,
  readAloudSpeaking,
  onToggleReadAloud,
  onOpenUpdate,
  onOpenShare,
  onOpenTranslate,
}: BuildEditorMoreItemsArgs): ResumeMoreItem[] {
  return [
    ...(fileDetails
      ? [
          {
            id: 'file-details',
            icon: FileScanIcon,
            label: 'How we read your file',
            onSelect: fileDetails,
          },
        ]
      : []),
    ...(!readOnly
      ? [
          {
            id: 'update-from-file',
            icon: FileUpIcon,
            label: 'Update from file…',
            disabled: Boolean(baseEditBlocked),
            title: baseEditBlocked,
            onSelect: onOpenUpdate,
          },
        ]
      : []),
    ...(readAloudSupported
      ? [
          {
            id: 'read-aloud',
            icon: readAloudSpeaking ? VolumeXIcon : Volume2Icon,
            label: readAloudSpeaking ? 'Stop reading' : 'Read aloud',
            onSelect: onToggleReadAloud,
          },
        ]
      : []),
    ...(readOnly || isGuest || isLocalId(resumeId)
      ? []
      : [
          {
            id: 'share-link',
            icon: Link2Icon,
            label: 'Share link…',
            onSelect: onOpenShare,
          },
          {
            id: 'translate',
            icon: LanguagesIcon,
            label: 'Translate…',
            onSelect: onOpenTranslate,
          },
        ]),
  ];
}

interface ResumeEditorNoticesProps {
  state: ResumeEditorState;
  history: ResumeHistoryState;
  baseEditBlocked?: string | undefined;
  proposal: ResumeParseProposal | null;
  onReviewProposal: () => void;
}

export function ResumeEditorNotices({
  state,
  history,
  baseEditBlocked,
  proposal,
  onReviewProposal,
}: ResumeEditorNoticesProps) {
  const { copyError, saveError, exportError, storageNotice, isDirty, openStorageSettings } = state;
  return (
    <div className="resume-editor-notices">
      {history.pendingDraft ? (
        <div className="resume-draft-banner" role="status">
          <HistoryIcon className="h-4 w-4 shrink-0 text-ink3" aria-hidden />
          <p>
            You have unsaved changes from {relativeTime(history.pendingDraft.savedAt)}.
            {history.draftIsStale ? ' The saved résumé has changed since then.' : ''}
          </p>
          <button
            tabIndex={0}
            type="button"
            className="jobs-btn-hue"
            onClick={history.recoverDraft}
            disabled={Boolean(baseEditBlocked)}
            title={baseEditBlocked}
          >
            Restore changes
          </button>
          <button
            tabIndex={0}
            type="button"
            className="jobs-btn-soft"
            onClick={history.discardDraft}
          >
            Discard
          </button>
        </div>
      ) : null}
      {proposal ? <ParseProposalBanner proposal={proposal} onReview={onReviewProposal} /> : null}
      <ResumeEditorAlert
        copyError={copyError}
        saveError={saveError}
        exportError={exportError}
        saveConflict={state.saveConflict}
        dirty={isDirty}
        busy={state.busy}
        onRetrySave={() => void state.save()}
        onReload={() => void state.reloadFromServer()}
        onKeepMine={() => void state.overwriteServer()}
        onOpenStorageSettings={() => openStorageSettings()}
      />
      <div
        role="status"
        aria-live="polite"
        className={cn(storageNotice && 'resume-editor-success')}
      >
        {storageNotice ? (
          <>
            <CheckIcon className="h-4 w-4 shrink-0" aria-hidden />
            <p className="min-w-0 flex-1">{storageNotice}</p>
          </>
        ) : null}
      </div>
    </div>
  );
}
