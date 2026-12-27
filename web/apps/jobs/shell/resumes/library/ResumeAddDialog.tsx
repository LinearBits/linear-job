import { JobsDialogHeader } from '@jobs/design/components/JobsDialogHeader';
import { useId, useRef, useState } from 'react';
import { FilePlus2Icon, LayersIcon, Loader2Icon } from 'lucide-react';
import { MAX_SOURCE_RESUMES } from '@jobs/lib/resumeLimits';
import { PanelContext } from '@jobs/hooks/panelContext';
import { useGuardedClose } from '@jobs/hooks/useGuardedClose';
import type { Resume } from '../data/resumesApi';
import { PasteProfileImport } from '../PasteProfileImport';
import { ResumeDialog } from '../workspace/ResumeWorkspaceUi';
import { ResumeIntake } from './ResumeIntake';
import { ROLE_BLUEPRINTS, type RoleBlueprint } from './roleBlueprints';
import { StarterMark } from './StarterArt';
import type { ResumeAddMode } from '../workspace/resumeWorkspaceTypes';

/**
 * Adding a résumé from inside the editor: the same drop zone, paste import,
 * blank starter, and role blueprints the hub offers, in a dialog over the open résumé.
 */
export function ResumeAddDialog({
  mode,
  onModeChange,
  onClose,
  onAdded,
  onStartBlank,
  creatingBlank = false,
  onOpenSettings,
  atLimit,
  sourceLimit = MAX_SOURCE_RESUMES,
}: {
  mode: ResumeAddMode | null;
  onModeChange: (mode: ResumeAddMode) => void;
  onClose: () => void;
  onAdded: (resume: Resume) => void;
  onStartBlank?: ((blueprint?: RoleBlueprint) => void) | undefined;
  creatingBlank?: boolean | undefined;
  onOpenSettings: () => void;
  atLimit: boolean;
  sourceLimit?: number;
}) {
  const titleId = useId();
  const [uploading, setUploading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const panel = useGuardedClose(onClose, {
    discardBody: 'The text you pasted has not been imported.',
    busy: uploading,
  });
  const close = () => void panel.close();
  return (
    <PanelContext.Provider value={panel}>
      <ResumeDialog
        open={mode !== null}
        onClose={close}
        labelledBy={titleId}
        className="resume-add-dialog max-w-xl"
      >
        <JobsDialogHeader
          titleId={titleId}
          title="Add a résumé"
          icon={FilePlus2Icon}
          hue="indigo"
          {...(!uploading && { onClose: close })}
        />
        <div className="resume-add-dialog__body">
          {mode === 'paste' ? (
            <PasteProfileImport
              onImported={onAdded}
              onOpenSettings={onOpenSettings}
              onClose={close}
              onBusyChange={setUploading}
            />
          ) : (
            <div className="grid gap-3">
              <ResumeIntake
                inputRef={inputRef}
                onUploaded={onAdded}
                onOpenSettings={onOpenSettings}
                onPasteText={() => onModeChange('paste')}
                disabled={creatingBlank || uploading}
                onBusyChange={setUploading}
                atLimit={atLimit}
                sourceLimit={sourceLimit}
              />
              {onStartBlank && !atLimit ? (
                <section
                  aria-label="Starter templates"
                  className="grid gap-2 border-t border-[var(--jobs-hairline)] pt-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[length:var(--fs-xs)] font-semibold text-ink2">
                      <LayersIcon className="size-3.5 text-ink3" aria-hidden />
                      Role starters
                    </span>
                    <button
                      tabIndex={creatingBlank || uploading ? -1 : 0}
                      type="button"
                      disabled={creatingBlank || uploading}
                      onClick={() => onStartBlank()}
                      className="jobs-btn-soft"
                    >
                      {creatingBlank ? (
                        <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
                      ) : (
                        <FilePlus2Icon className="h-3.5 w-3.5" aria-hidden />
                      )}
                      Blank résumé
                    </button>
                  </div>
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    {ROLE_BLUEPRINTS.map((bp) => (
                      <button
                        tabIndex={creatingBlank || uploading ? -1 : 0}
                        key={bp.id}
                        type="button"
                        disabled={creatingBlank || uploading}
                        onClick={() => onStartBlank(bp)}
                        className="resume-add-dialog__starter"
                      >
                        <StarterMark role={bp} />
                        <strong>{bp.label}</strong>
                      </button>
                    ))}
                  </div>
                </section>
              ) : null}
            </div>
          )}
        </div>
      </ResumeDialog>
    </PanelContext.Provider>
  );
}
