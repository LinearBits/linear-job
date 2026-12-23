import { useRef } from 'react';
import { CheckIcon, ClipboardIcon, PencilIcon, RotateCcwIcon, Settings2Icon } from 'lucide-react';
import { Btn, PageToolbar, PopupMenu, Segments, ToggleSwitch } from '@linearbits/sdk/ui';
import type { CopyState } from '../lib/useCopyFeedback';
import type { ProfileDisplay } from '../lib/useProfileDisplay';

export type ResumeView = 'profile' | 'json';

export const RESUME_VIEWS: readonly ResumeView[] = ['profile', 'json'];

const VIEW_OPTIONS: readonly { value: ResumeView; label: string }[] = [
  { value: 'profile', label: 'Profile' },
  { value: 'json', label: 'Structured data' },
];

const COPY_LABEL: Readonly<Record<CopyState, string>> = {
  idle: 'Copy data',
  copied: 'Copied',
  error: 'Copy failed',
};

/**
 * The result's control row: the view, display options, then undo, copy, and
 * edit (`e`). It stays pinned while the long profile scrolls under it. Undo
 * hands focus to Copy data, since the undo button leaves with the edits.
 */
export function ResultToolbar({
  view,
  onViewChange,
  display,
  canUndo,
  onUndo,
  copyState,
  onCopy,
  onEdit,
}: {
  readonly view: ResumeView;
  readonly onViewChange: (view: ResumeView) => void;
  readonly display: ProfileDisplay;
  readonly canUndo: boolean;
  readonly onUndo: () => void;
  readonly copyState: CopyState;
  readonly onCopy: () => void;
  readonly onEdit: () => void;
}) {
  const inProfile = view === 'profile';
  const copyRef = useRef<HTMLButtonElement>(null);
  return (
    <PageToolbar
      label="Résumé result"
      sticky
      start={
        <Segments<ResumeView>
          label="Résumé result view"
          value={view}
          onChange={onViewChange}
          options={VIEW_OPTIONS}
        />
      }
      end={
        <>
          <PopupMenu
            label="Profile display options"
            icon={<Settings2Icon aria-hidden="true" className="size-3.5" />}
            text="Display"
          >
            {() => (
              <div className="flex w-72 max-w-[calc(100vw-2rem)] flex-col gap-3 p-1.5">
                <ToggleSwitch
                  label="Experience highlights"
                  hint={
                    inProfile ? 'Achievement bullets under each role' : 'Shown in the profile view'
                  }
                  checked={display.highlights}
                  onChange={display.setHighlights}
                  disabled={!inProfile}
                />
                <ToggleSwitch
                  label="Empty sections"
                  hint={
                    inProfile
                      ? 'Also list the sections this résumé is missing'
                      : 'Shown in the profile view'
                  }
                  checked={display.emptySections}
                  onChange={display.setEmptySections}
                  disabled={!inProfile}
                />
              </div>
            )}
          </PopupMenu>
          {canUndo && (
            <Btn
              icon={<RotateCcwIcon className="size-3.5" />}
              onClick={() => {
                copyRef.current?.focus();
                onUndo();
              }}
            >
              Undo edits
            </Btn>
          )}
          <Btn
            ref={copyRef}
            icon={
              copyState === 'copied' ? (
                <CheckIcon className="size-3.5" />
              ) : (
                <ClipboardIcon className="size-3.5" />
              )
            }
            onClick={onCopy}
          >
            {COPY_LABEL[copyState]}
          </Btn>
          <Btn
            variant="primary"
            icon={<PencilIcon className="size-3.5" />}
            aria-keyshortcuts="e"
            onClick={onEdit}
          >
            Edit details
          </Btn>
        </>
      }
    />
  );
}
