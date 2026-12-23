import type { Dispatch, SetStateAction } from 'react';
import { isGuestResumeId } from '@jobs/store/guestPersistence';
import type { Resume, ResumeMapping, ResumeSummary } from './data/resumesApi';
import { ResumeDeleteDialog } from './ResumeDeleteDialog';
import { ResumeAddDialog } from './library/ResumeAddDialog';
import { ResumeUpdateDialog } from './library/ResumeUpdateDialog';
import type { RoleBlueprint } from './library/roleBlueprints';
import type { ResumeDeleteTarget } from './useResumeStudioRouting';
import type { ResumeAddMode } from './workspace/resumeWorkspaceTypes';

export function ResumesPageDialogs({
  deleteTarget,
  deleting,
  deleteError,
  useLocalResumes,
  onCancelDelete,
  onConfirmDelete,
  canCreate,
  addMode,
  onAddModeChange,
  onAdded,
  onStartBlank,
  creatingBlank,
  onOpenSettings,
  atResumeLimit,
  sourceLimit,
  updateTarget,
  onCloseUpdate,
  onApplyMerge,
}: {
  deleteTarget: ResumeDeleteTarget | null;
  deleting: boolean;
  deleteError: string;
  useLocalResumes: boolean;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
  canCreate: boolean;
  addMode: ResumeAddMode | null;
  onAddModeChange: Dispatch<SetStateAction<ResumeAddMode | null>>;
  onAdded: (resume: Resume) => void;
  onStartBlank: (bp?: RoleBlueprint) => void;
  creatingBlank: boolean;
  onOpenSettings: () => void;
  atResumeLimit: boolean;
  sourceLimit: number;
  updateTarget: { resume: Resume; file?: File } | null;
  onCloseUpdate: () => void;
  onApplyMerge: (nextMapping: ResumeMapping, sourceName: string) => void;
}) {
  return (
    <>
      <ResumeDeleteDialog
        target={deleteTarget}
        deleting={deleting}
        error={deleteError}
        recoverable={!(deleteTarget && useLocalResumes && isGuestResumeId(deleteTarget.id))}
        onCancel={onCancelDelete}
        onConfirm={onConfirmDelete}
      />
      {canCreate ? (
        <ResumeAddDialog
          mode={addMode}
          onModeChange={onAddModeChange}
          onClose={() => onAddModeChange(null)}
          onAdded={onAdded}
          onStartBlank={(bp) => {
            onAddModeChange(null);
            onStartBlank(bp);
          }}
          creatingBlank={creatingBlank}
          onOpenSettings={onOpenSettings}
          atLimit={atResumeLimit}
          sourceLimit={sourceLimit}
        />
      ) : null}
      {updateTarget ? (
        <ResumeUpdateDialog
          open
          onClose={onCloseUpdate}
          onOpenSettings={onOpenSettings}
          currentTitle={updateTarget.resume.title}
          currentMapping={updateTarget.resume.mapping}
          initialFile={updateTarget.file ?? null}
          onApplyMerge={onApplyMerge}
        />
      ) : null}
    </>
  );
}

export function buildResumeSummaryPatch(
  prev: ResumeSummary[],
  next: Resume,
  summaryOf: (r: Resume) => ResumeSummary,
): ResumeSummary[] {
  return prev.map((s) => (s.id === next.id ? summaryOf(next) : s));
}
