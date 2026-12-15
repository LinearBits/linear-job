import { JobsDialogHeader } from '@jobs/design/components/JobsDialogHeader';
import { useId, useRef } from 'react';
import { FilePlus2, Layers, Loader2 } from 'lucide-react';
import type { Resume } from '../data/resumesApi';
import { PasteProfileImport } from '../PasteProfileImport';
import { ResumeDialog } from '../workspace/ResumeWorkspaceUi';
import { ResumeIntake } from './ResumeIntake';
import { ROLE_BLUEPRINTS, type RoleBlueprint } from './roleBlueprints';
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
  ensureSignedIn,
  useLocal,
  atLimit,
}: {
  mode: ResumeAddMode | null;
  onModeChange: (mode: ResumeAddMode) => void;
  onClose: () => void;
  onAdded: (resume: Resume) => void;
  onStartBlank?: ((blueprint?: RoleBlueprint) => void) | undefined;
  creatingBlank?: boolean | undefined;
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
          <div className="grid gap-3">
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
            {onStartBlank && !atLimit ? (
              <section
                aria-label="Starter templates"
                className="grid gap-2 border-t border-[var(--jobs-hairline)] pt-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-[length:var(--fs-xs)] font-semibold text-ink2">
                    <Layers className="size-3.5 text-ink3" aria-hidden />
                    Or start from a template
                  </span>
                  <button
                    type="button"
                    disabled={creatingBlank}
                    onClick={() => onStartBlank()}
                    className="jobs-btn-soft"
                  >
                    {creatingBlank ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                    ) : (
                      <FilePlus2 className="h-3.5 w-3.5" aria-hidden />
                    )}
                    Blank résumé
                  </button>
                </div>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {ROLE_BLUEPRINTS.map((bp) => (
                    <button
                      key={bp.id}
                      type="button"
                      disabled={creatingBlank}
                      onClick={() => onStartBlank(bp)}
                      className="resume-hub__blueprint-tile text-left"
                    >
                      <strong className="text-[length:var(--fs-xs)] text-ink">{bp.label}</strong>
                      <span className="text-[length:var(--fs-2xs)] text-ink3">{bp.blurb}</span>
                    </button>
                  ))}
                </div>
              </section>
            ) : null}
          </div>
        )}
      </div>
    </ResumeDialog>
  );
}
