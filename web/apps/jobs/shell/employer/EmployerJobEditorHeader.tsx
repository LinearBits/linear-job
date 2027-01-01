import {
  CheckIcon,
  ChevronLeftIcon,
  CircleSlashIcon,
  CopyIcon,
  Link2Icon,
  PauseIcon,
  SendIcon,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import type { EmployerJob, EmployerJobInput } from '@jobs/platform/api/employerApi';
import { StatusPill } from './employerUi';

interface EmployerJobEditorHeaderProps {
  editor: EmployerJobInput;
  editingId: string | null;
  currentJob: EmployerJob | null;
  copiedJobId: string;
  saveState: 'idle' | 'saving' | 'saved' | 'error';
  editingLiveRole: boolean;
  dirty: boolean;
  exiting: boolean;
  actioning: string;
  conflict: boolean;
  lifecycleLocked: boolean;
  organizationVerified: boolean;
  canPublish: boolean;
  qualityReady: boolean;
  roleError: string;
  showPublish: boolean;
  publishBlockedReason: string;
  onClose: () => void;
  onSaveNow: () => void;
  onRunAction: (action: 'publish' | 'pause' | 'close') => void;
  onCopyPublicLink: (job: EmployerJob) => void;
  onDuplicate: (job: EmployerJob) => void;
}

/** Sticky top bar inside the role editor showing save status and publishing actions. */
export function EmployerJobEditorHeader({
  editor,
  editingId,
  currentJob,
  copiedJobId,
  saveState,
  editingLiveRole,
  dirty,
  exiting,
  actioning,
  conflict,
  lifecycleLocked,
  organizationVerified,
  canPublish,
  qualityReady,
  roleError,
  showPublish,
  publishBlockedReason,
  onClose,
  onSaveNow,
  onRunAction,
  onCopyPublicLink,
  onDuplicate,
}: EmployerJobEditorHeaderProps) {
  return (
    <header className="sticky top-0 z-20 -mx-1 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-[var(--jobs-hairline)] bg-bg/95 px-1 pb-2 pt-1 backdrop-blur">
      <Button
        size="icon"
        variant="quiet"
        aria-label="Back to roles"
        title="Back to roles"
        loading={exiting}
        disabled={saveState === 'saving' || exiting || Boolean(actioning)}
        onClick={onClose}
      >
        {exiting ? null : <ChevronLeftIcon className="size-4" aria-hidden />}
      </Button>
      <div className="min-w-0 flex-1 basis-56">
        <h2 className="flex min-w-0 items-center gap-2 text-base font-semibold leading-6 tracking-[-0.015em] text-ink">
          <span className="truncate">{editingId ? 'Edit role' : 'Post a tech role'}</span>
          {currentJob ? <StatusPill status={currentJob.status} /> : null}
          {currentJob && copiedJobId === currentJob.id ? (
            <span
              role="status"
              className="inline-flex items-center gap-1 text-[length:var(--fs-xs)] font-normal text-ink3"
            >
              <CheckIcon className="size-3.5 text-good" aria-hidden />
              Link copied
            </span>
          ) : null}
        </h2>
        <p
          aria-live="polite"
          className="flex min-w-0 items-center gap-1.5 truncate text-[length:var(--fs-xs)] leading-snug text-ink3"
        >
          {saveState === 'saving' ? (
            editingLiveRole ? (
              'Saving…'
            ) : (
              'Saving draft…'
            )
          ) : saveState === 'saved' ? (
            <>
              <CheckIcon className="size-3.5 shrink-0 text-good" aria-hidden />
              {editingLiveRole ? 'Saved · live on LinearBits' : 'Saved'}
            </>
          ) : saveState === 'error' ? (
            <span className="text-bad">{editingLiveRole ? 'Not saved' : 'Draft not saved'}</span>
          ) : dirty && editingLiveRole ? (
            <span className="text-warn">
              Unsaved changes · candidates still see the live version
            </span>
          ) : editingLiveRole ? (
            'This role is live. Changes reach candidates when you save them.'
          ) : (
            'Drafts save on their own once they have a title.'
          )}
        </p>
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        {currentJob && currentJob.status !== 'closed' ? (
          <MoreMenu label="More role actions" iconOnly hue="sky" width={240}>
            {(close) => (
              <>
                {currentJob.status === 'published' ? (
                  <MenuItem
                    icon={PauseIcon}
                    label={actioning === 'pause' ? 'Pausing…' : 'Pause'}
                    hint="Hide it from search; reopen any time"
                    disabled={lifecycleLocked}
                    close={close}
                    onClick={() => onRunAction('pause')}
                  />
                ) : null}
                {currentJob.status === 'published' && currentJob.catalogJobId ? (
                  <MenuItem
                    icon={Link2Icon}
                    label="Copy public link"
                    close={close}
                    onClick={() => onCopyPublicLink(currentJob)}
                  />
                ) : null}
                <MenuItem
                  icon={CopyIcon}
                  label="Duplicate"
                  // The copy is made from the saved role, so unsaved edits would be dropped.
                  hint={dirty ? 'Save your changes first' : 'Start a new draft from this role'}
                  disabled={dirty || Boolean(actioning) || saveState === 'saving'}
                  close={close}
                  onClick={() => onDuplicate(currentJob)}
                />
                <MenuItem
                  icon={CircleSlashIcon}
                  label={actioning === 'close' ? 'Closing…' : 'Close role'}
                  hint="Stop hiring; closed roles cannot reopen"
                  disabled={lifecycleLocked}
                  close={close}
                  onClick={() => onRunAction('close')}
                />
              </>
            )}
          </MoreMenu>
        ) : null}
        <Button
          variant={editingLiveRole || !showPublish ? 'primary' : undefined}
          onClick={onSaveNow}
          loading={saveState === 'saving'}
          title={
            editingLiveRole && !canPublish
              ? 'Only owners, admins, and recruiters can edit a published role'
              : editor.title.trim()
                ? undefined
                : 'Add a job title to save'
          }
          disabled={
            Boolean(actioning) ||
            conflict ||
            !editor.title.trim() ||
            (editingLiveRole && (!dirty || !canPublish))
          }
        >
          {editingLiveRole ? 'Save changes' : 'Save draft'}
        </Button>
        {currentJob?.status === 'published' || currentJob?.status === 'closed' ? null : (
          <Button
            variant="primary"
            onClick={() => onRunAction('publish')}
            loading={actioning === 'publish'}
            disabled={
              !organizationVerified ||
              !canPublish ||
              saveState === 'saving' ||
              Boolean(actioning) ||
              conflict ||
              !qualityReady ||
              Boolean(roleError)
            }
          >
            <SendIcon className="size-4" aria-hidden />
            Publish
          </Button>
        )}
      </div>
      {showPublish && publishBlockedReason ? (
        <p className="basis-full text-[length:var(--fs-xs)] text-ink3">{publishBlockedReason}</p>
      ) : null}
    </header>
  );
}
