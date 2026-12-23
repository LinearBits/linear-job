import { CheckIcon, CopyIcon, DownloadIcon, Loader2Icon, SaveIcon } from 'lucide-react';
import type { ApplicantProfile } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import { WritingKitToolbar } from '../writing-kit/WritingKitToolbar';
import { APPLY_BTN_PRIMARY, APPLY_BTN_SECONDARY } from '../applyUi';
import type { CoreKey } from './applicantProfileModel';
import { CompletenessPill, ProfileCompleteness, SaveHint } from './ProfileFieldControls';

/** Top completeness indicator and Writing Kit command-row actions. */
export function ProfileTopBar({
  inKit,
  profile,
  savedAt,
  exporting,
  saving,
  importing,
  onJump,
  onCopyContactBlock,
  onDownloadKit,
  onSave,
}: {
  inKit: boolean;
  profile: ApplicantProfile;
  savedAt: number | null;
  exporting: boolean;
  saving: boolean;
  importing: boolean;
  onJump: (key: CoreKey) => void;
  onCopyContactBlock: () => void;
  onDownloadKit: () => void;
  onSave: () => void;
}) {
  if (!inKit) return <ProfileCompleteness profile={profile} onJump={onJump} />;
  return (
    <WritingKitToolbar>
      <CompletenessPill profile={profile} onJump={onJump} />
      {savedAt ? (
        <span
          role="status"
          className="inline-flex items-center gap-1 text-[length:var(--fs-2xs)] font-medium text-good"
        >
          <CheckIcon className="h-3.5 w-3.5" aria-hidden />
          Saved
        </span>
      ) : null}
      {exporting ? (
        <span
          role="status"
          className="inline-flex items-center gap-1 text-[length:var(--fs-2xs)] font-medium text-ink3"
        >
          <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
          Building kit…
        </span>
      ) : null}
      <MoreMenu label="More profile actions" iconOnly>
        {(close) => (
          <>
            <MenuItem
              icon={CopyIcon}
              label="Copy contact block"
              hint="Name, email, phone, location and links"
              close={close}
              onClick={onCopyContactBlock}
            />
            <MenuItem
              icon={DownloadIcon}
              label="Download kit"
              hint="Profile, answers and letters in one file"
              disabled={exporting}
              close={close}
              onClick={onDownloadKit}
            />
          </>
        )}
      </MoreMenu>
      <button
        tabIndex={saving || importing ? -1 : 0}
        type="button"
        onClick={onSave}
        disabled={saving || importing}
        className="jobs-btn-hue"
      >
        {saving ? (
          <Loader2Icon className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <SaveIcon className="h-3.5 w-3.5" />
        )}
        Save profile
      </button>
    </WritingKitToolbar>
  );
}

/** Bottom save & download-kit bar, adapting to Writing Kit vs standalone mode. */
export function ProfileFooterActions({
  inKit,
  dirty,
  visibleInvalid,
  saving,
  importing,
  exporting,
  savedAt,
  onSave,
  onDownloadKit,
}: {
  inKit: boolean;
  dirty: boolean;
  visibleInvalid: number;
  saving: boolean;
  importing: boolean;
  exporting: boolean;
  savedAt: number | null;
  onSave: () => void;
  onDownloadKit: () => void;
}) {
  if (inKit) {
    // Save sits in the command row; with edits pending it also waits here,
    // so finishing the last field does not mean scrolling back to the top.
    if (!dirty) return null;
    return (
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--jobs-hairline)] pt-3">
        <SaveHint invalid={visibleInvalid} />
        <button
          tabIndex={saving || importing ? -1 : 0}
          type="button"
          onClick={onSave}
          disabled={saving || importing}
          className={APPLY_BTN_PRIMARY}
        >
          {saving ? (
            <Loader2Icon className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <SaveIcon className="h-3.5 w-3.5" />
          )}
          Save profile
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-[var(--jobs-hairline)] pt-3">
      <button
        tabIndex={saving || importing ? -1 : 0}
        type="button"
        onClick={onSave}
        disabled={saving || importing}
        className={APPLY_BTN_PRIMARY}
      >
        {saving ? (
          <Loader2Icon className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <SaveIcon className="h-3.5 w-3.5" />
        )}
        Save profile
      </button>
      <button
        tabIndex={exporting ? -1 : 0}
        type="button"
        onClick={onDownloadKit}
        disabled={exporting}
        className={APPLY_BTN_SECONDARY}
      >
        {exporting ? (
          <Loader2Icon className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <DownloadIcon className="h-3.5 w-3.5" />
        )}
        Download kit
      </button>
      {savedAt && (
        <span
          role="status"
          className="inline-flex items-center gap-1 text-[length:var(--fs-2xs)] font-medium text-good"
        >
          <CheckIcon className="h-3.5 w-3.5" aria-hidden />
          Saved
        </span>
      )}
      {!savedAt && dirty ? <SaveHint invalid={visibleInvalid} /> : null}
    </div>
  );
}
