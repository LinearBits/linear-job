import { AlertTriangleIcon } from 'lucide-react';

const BUTTON = 'resume-editor-alert__button';

/**
 * The editor's one error line: a failed copy, save or export, with the
 * action that recovers from it. A save refused because the server holds a
 * newer copy offers Reload or Keep mine instead of Try again.
 */
export function ResumeEditorAlert({
  copyError,
  saveError,
  exportError,
  saveConflict,
  dirty,
  busy,
  onRetrySave,
  onReload,
  onKeepMine,
  onOpenStorageSettings,
}: {
  copyError: string;
  saveError: string;
  exportError: string;
  saveConflict: boolean;
  dirty: boolean;
  busy: boolean;
  onRetrySave: () => void;
  onReload: () => void;
  onKeepMine: () => void;
  onOpenStorageSettings: () => void;
}) {
  const message = copyError || saveError || exportError;
  if (!message) return null;
  const saveAction = saveError && !copyError;
  return (
    <div className="resume-editor-alert" role="alert">
      <AlertTriangleIcon className="h-4 w-4 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1">{message}</p>
      {saveAction && saveConflict ? (
        <>
          <button
            tabIndex={busy ? -1 : 0}
            type="button"
            onClick={onReload}
            disabled={busy}
            className={BUTTON}
          >
            Reload
          </button>
          <button
            tabIndex={busy ? -1 : 0}
            type="button"
            onClick={onKeepMine}
            disabled={busy}
            className={BUTTON}
          >
            Keep mine
          </button>
        </>
      ) : saveAction && dirty ? (
        <button
          tabIndex={busy ? -1 : 0}
          type="button"
          onClick={onRetrySave}
          disabled={busy}
          className={BUTTON}
        >
          Try again
        </button>
      ) : null}
      {exportError.toLowerCase().includes('storage') ? (
        <button tabIndex={0} type="button" onClick={onOpenStorageSettings} className={BUTTON}>
          Open storage settings
        </button>
      ) : null}
    </div>
  );
}
