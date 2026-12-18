import type { ReactNode } from 'react';
import { isLocalId } from '@jobs/lib/persistence/localId';
import type { Resume, ResumeMapping } from './data/resumesApi';
import { ConnectAIProviderDialog } from './ai/ConnectAIProviderDialog';
import { ResumeAIDiffModal } from './ai/ResumeAIDiffModal';
import type { DraftExport, ServerExportFormat } from './export/draftExport';
import { ResumeExportDialog } from './export/ResumeExportDialog';
import type { ResumeHistoryState } from './history/useResumeHistory';
import { ResumeUpdateDialog } from './library/ResumeUpdateDialog';
import { ParseProposalDialog, type useParseProposalReview } from './proposal/ParseProposalReview';
import { ResumeShareDialog } from './share/ResumeShareDialog';
import { ResumeTranslateDialog } from './share/ResumeTranslateDialog';
import type { ResumeEditorState } from './useResumeEditorState';
import {
  ResumeCommandPalette,
  ResumeShortcutSheet,
  type ResumeCommand,
} from './workspace/ResumeCommandPalette';
import type { ResumeAiDiffState, StudioToast } from './resumeEditorStudioUtils';

export interface ResumeEditorDialogsProps {
  resume: Resume;
  state: ResumeEditorState;
  history: ResumeHistoryState;
  readOnly: boolean;
  shownMapping: ResumeMapping;
  pages: number;
  pageTarget: number;
  draftExport: DraftExport | null;
  baseEditBlocked?: string | undefined;
  shareOpen: boolean;
  onShareOpenChange: (open: boolean) => void;
  translateOpen: boolean;
  onTranslateOpenChange: (open: boolean) => void;
  exportOpen: boolean;
  onExportOpenChange: (open: boolean) => void;
  updateOpen: boolean;
  onUpdateOpenChange: (open: boolean) => void;
  paletteOpen: boolean;
  onPaletteOpenChange: (open: boolean) => void;
  shortcutsOpen: boolean;
  onShortcutsOpenChange: (open: boolean) => void;
  commands: readonly ResumeCommand[];
  proposalReview: ReturnType<typeof useParseProposalReview>;
  aiDiff: ResumeAiDiffState | null;
  onCloseAiDiff: () => void;
  onApplyAiDiff: (merged: ResumeMapping, acceptedCount: number) => void;
  connectAiOpen: boolean;
  onCloseConnectAi: () => void;
  onRefreshAiRoute: () => void;
  onFlushBeforeAi: () => Promise<boolean>;
  onServerExport: (
    format: ServerExportFormat,
    opts?: { stem?: string; redactContact?: boolean; storageFormat?: 'docx' | 'pdf' },
  ) => Promise<void> | void;
  exportGuardDialog: ReactNode;
  toast: StudioToast;
}

export function ResumeEditorDialogs({
  resume,
  state,
  history,
  readOnly,
  shownMapping,
  pages,
  pageTarget,
  draftExport,
  baseEditBlocked,
  shareOpen,
  onShareOpenChange,
  translateOpen,
  onTranslateOpenChange,
  exportOpen,
  onExportOpenChange,
  updateOpen,
  onUpdateOpenChange,
  paletteOpen,
  onPaletteOpenChange,
  shortcutsOpen,
  onShortcutsOpenChange,
  commands,
  proposalReview,
  aiDiff,
  onCloseAiDiff,
  onApplyAiDiff,
  connectAiOpen,
  onCloseConnectAi,
  onRefreshAiRoute,
  onFlushBeforeAi,
  onServerExport,
  exportGuardDialog,
  toast,
}: ResumeEditorDialogsProps) {
  const { title, mapping, setMapping, isDirty, openSettings } = state;

  return (
    <>
      {shareOpen ? (
        <ResumeShareDialog resumeId={resume.id} onClose={() => onShareOpenChange(false)} />
      ) : null}
      {translateOpen ? (
        <ResumeTranslateDialog
          resumeId={resume.id}
          resumeTitle={resume.title}
          onClose={() => onTranslateOpenChange(false)}
        />
      ) : null}
      <ResumeExportDialog
        open={exportOpen}
        onClose={() => onExportOpenChange(false)}
        title={title || resume.title}
        mapping={shownMapping}
        pages={pages}
        pageTarget={pageTarget}
        isDirty={isDirty}
        isGuest={state.isGuest}
        readOnly={readOnly}
        exporting={state.exporting}
        exportingDocx={state.exportingDocx}
        storageExporting={state.storageExporting}
        onSave={state.save}
        onExportPdf={(stem, opts) => onServerExport('pdf', { stem, ...opts })}
        onExportDocx={(stem, opts) => onServerExport('docx', { stem, ...opts })}
        onExportStorage={(storageFormat, opts) =>
          onServerExport('storage', { storageFormat, ...opts })
        }
        serverExportBlocked={draftExport?.blockedReason}
        onOpenShare={
          !readOnly && !state.isGuest && !isLocalId(resume.id)
            ? () => void onFlushBeforeAi().then((ok) => ok && onShareOpenChange(true))
            : undefined
        }
        onOpenTranslate={
          !readOnly && !state.isGuest && !isLocalId(resume.id)
            ? () => void onFlushBeforeAi().then((ok) => ok && onTranslateOpenChange(true))
            : undefined
        }
      />
      {!readOnly ? (
        <ResumeUpdateDialog
          open={updateOpen}
          onOpenSettings={openSettings}
          onClose={() => onUpdateOpenChange(false)}
          currentTitle={title || resume.title}
          currentMapping={mapping}
          onApplyMerge={(nextMapping, sourceName) => {
            history.takeSnapshot(`Before importing ${sourceName}`, 'import');
            setMapping(nextMapping);
            toast(`Merged sections from ${sourceName}. Previous version saved in History.`, 'good');
          }}
        />
      ) : null}
      <ResumeCommandPalette
        open={paletteOpen}
        onClose={() => onPaletteOpenChange(false)}
        commands={commands}
      />
      <ResumeShortcutSheet open={shortcutsOpen} onClose={() => onShortcutsOpenChange(false)} />

      {proposalReview.proposal && proposalReview.open ? (
        <ParseProposalDialog
          key={proposalReview.proposal.createdAt}
          open
          onClose={() => proposalReview.setOpen(false)}
          proposal={proposalReview.proposal}
          current={mapping}
          filename={resume.originalFilename}
          busy={proposalReview.busy}
          blockedReason={baseEditBlocked}
          unsavedEdits={isDirty}
          onAccept={(next) => void proposalReview.accept(next)}
          onDismiss={() => void proposalReview.dismiss()}
        />
      ) : null}

      {aiDiff ? (
        <ResumeAIDiffModal
          open
          title={aiDiff.title}
          original={aiDiff.original}
          base={mapping}
          updated={aiDiff.updated}
          changes={aiDiff.changes}
          hasPlaceholders={aiDiff.hasPlaceholders}
          tokenSavings={aiDiff.tokenSavings}
          provider={aiDiff.provider}
          model={aiDiff.model}
          design={aiDiff.design}
          onClose={onCloseAiDiff}
          onApply={onApplyAiDiff}
        />
      ) : null}

      <ConnectAIProviderDialog
        open={connectAiOpen}
        onClose={() => {
          onCloseConnectAi();
          onRefreshAiRoute();
        }}
        onOpenSettings={() => openSettings()}
        onConnected={(label) => {
          onRefreshAiRoute();
          if (
            resume.parseMode === 'basic' &&
            resume.parseStatus === 'needs_review' &&
            !isDirty &&
            state.canProcessResume
          ) {
            toast(`${label} connected — generating your editable version…`, 'good');
            void state.handleProcessResume();
            return;
          }
          toast(`${label} connected — AI tools are ready.`, 'good');
        }}
      />
      {exportGuardDialog}
    </>
  );
}
