import { JobsDialogHeader } from '@jobs/design/components/JobsDialogHeader';
import { useId, useRef } from 'react';
import { FilePlus2 } from 'lucide-react';
import type { Resume } from '../data/resumesApi';
import { PasteProfileImport } from '../PasteProfileImport';
import { ResumeDialog } from '../workspace/ResumeWorkspaceUi';
import { ResumeIntake } from './ResumeIntake';
import type { ResumeAddMode } from '../workspace/resumeWorkspaceTypes';

/**
 * Adding a résumé from inside the editor: the same drop zone and paste import
 * the empty studio shows, in a dialog over the open résumé.
 */
export function ResumeAddDialog({
  mode,
  onModeChange,
  onClose,
  onAdded,
  onOpenSettings,
  ensureSignedIn,
  useLocal,
  atLimit,
}: {
  mode: ResumeAddMode | null;
  onModeChange: (mode: ResumeAddMode) => void;
  onClose: () => void;
  onAdded: (resume: Resume) => void;
  onOpenSettings: () => void;
  ensureSignedIn: () => Promise<string | null>;
  useLocal: boolean;
  atLimit: boolean;
}) {
  const titleId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <ResumeDialog
      open={mode !== null}
      onClose={onClose}
      labelledBy={titleId}
      className="resume-add-dialog max-w-xl"
    >
      <JobsDialogHeader
        titleId={titleId}
        title="Add a résumé"
        icon={FilePlus2}
        hue="indigo"
        onClose={onClose}
      />
      <div className="resume-add-dialog__body">
        {mode === 'paste' ? (
          <PasteProfileImport
            onImported={onAdded}
            onOpenSettings={onOpenSettings}
            onClose={() => onModeChange('upload')}
            ensureSignedIn={ensureSignedIn}
            useLocal={useLocal}
          />
        ) : (
          <ResumeIntake
            inputRef={inputRef}
            onUploaded={onAdded}
            onOpenSettings={onOpenSettings}
            onPasteText={() => onModeChange('paste')}
            ensureSignedIn={ensureSignedIn}
            useLocal={useLocal}
            disabled={false}
            atLimit={atLimit}
          />
        )}
      </div>
    </ResumeDialog>
  );
}
