import { useId, useRef, type RefObject } from 'react';
import {
  CopyIcon,
  CopyPlusIcon,
  DownloadIcon,
  FileTextIcon,
  Loader2Icon,
  PencilIcon,
  Trash2Icon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { DialogShortcutHint, PillChoiceGroup } from '@linearbits/design/ui/DialogStudio';
import { useToast } from '@linearbits/shared/ui/toast';
import { JobsRecordNav } from '@jobs/design/components/JobsRecordNav';
import { SideSheet, SideSheetCancel } from '@jobs/shell/pipeline/SideSheet';
import { COVER_LETTER_TONES, type CoverLetter } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import {
  APPLY_BTN_PRIMARY,
  APPLY_BTN_SECONDARY,
  APPLY_INPUT as INPUT_CLASS,
  APPLY_TEXTAREA,
  ApplyErrorNotice,
  idList,
} from '../applyUi';
import { hasLetterPlaceholders } from './letterPlaceholders';
import { LetterStats, PlaceholderWarning } from './LetterFeedback';
import { downloadLetterTxt, letterMeta, letterTitle } from './coverLetterHelpers';

/** Side sheet for viewing, editing, copying, duplicating, downloading, and deleting a saved letter. */
export function CoverLetterSheet({
  openLetter,
  editing,
  editTitle,
  editBody,
  editTone,
  editTooLong,
  editDirty,
  savingEdit,
  confirmDelete,
  deletingCurrent,
  deletingAny,
  duplicatingAny,
  actionError,
  editTitleRef,
  pagination,
  onClose,
  onEditTitleChange,
  onEditToneChange,
  onEditBodyChange,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onDuplicate,
  onCopy,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
}: {
  openLetter: CoverLetter;
  editing: boolean;
  editTitle: string;
  editBody: string;
  editTone: string;
  editTooLong: string | null;
  editDirty: boolean;
  savingEdit: boolean;
  confirmDelete: boolean;
  deletingCurrent: boolean;
  deletingAny: boolean;
  duplicatingAny: boolean;
  actionError: { title: string; message: string } | null;
  editTitleRef: RefObject<HTMLInputElement | null>;
  pagination?:
    | {
        readonly currentIndex: number;
        readonly total: number;
        readonly onPrev: () => void;
        readonly onNext: () => void;
      }
    | undefined;
  onClose: () => void;
  onEditTitleChange: (value: string) => void;
  onEditToneChange: (value: string) => void;
  onEditBodyChange: (value: string) => void;
  onStartEdit: (letter: CoverLetter) => void;
  onCancelEdit: () => void;
  onSaveEdit: (id: string) => void;
  onDuplicate: (letter: CoverLetter) => void;
  onCopy: (body: string) => void;
  onRequestDelete: (id: string) => void;
  onCancelDelete: () => void;
  onConfirmDelete: (id: string) => void;
}) {
  const editWarningId = useId();
  const editBodyRef = useRef<HTMLTextAreaElement>(null);
  const { push: toast } = useToast();

  return (
    <SideSheet
      title={editing ? 'Edit letter' : letterTitle(openLetter)}
      subtitle={letterMeta(openLetter)}
      icon={FileTextIcon}
      hue="indigo"
      loading={savingEdit || deletingCurrent}
      actions={
        pagination ? (
          <JobsRecordNav
            currentIndex={pagination.currentIndex}
            total={pagination.total}
            onPrev={pagination.onPrev}
            onNext={pagination.onNext}
            label="Cover letter pagination"
            prevLabel="Previous letter"
            nextLabel="Next letter"
            disabled={editing || savingEdit || deletingCurrent}
          />
        ) : undefined
      }
      scrollResetKey={openLetter.id}
      onClose={onClose}
      dirty={editDirty}
      discardBody="Your changes to this letter have not been saved."
      busy={savingEdit}
      onSubmitShortcut={
        editing &&
        !savingEdit &&
        Boolean(editBody.trim()) &&
        !editTooLong &&
        !hasLetterPlaceholders(editBody)
          ? () => onSaveEdit(openLetter.id)
          : undefined
      }
      shortcutHint={editing ? <DialogShortcutHint label="to save" /> : undefined}
      footer={
        editing ? (
          <>
            <LetterStats text={editBody} className="me-auto" />
            <SideSheetCancel onCancel={onCancelEdit} />
            <button
              type="button"
              onClick={() => onSaveEdit(openLetter.id)}
              disabled={
                savingEdit ||
                !editBody.trim() ||
                Boolean(editTooLong) ||
                hasLetterPlaceholders(editBody)
              }
              tabIndex={0}
              {...(hasLetterPlaceholders(editBody) ? { 'aria-describedby': editWarningId } : {})}
              className={APPLY_BTN_PRIMARY}
            >
              {savingEdit && <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />}
              Save
            </button>
          </>
        ) : confirmDelete ? (
          <>
            <span className="me-auto text-[length:var(--fs-xs)] font-medium text-bad">
              Delete this letter? This can’t be undone.
            </span>
            <button
              tabIndex={deletingCurrent ? -1 : 0}
              type="button"
              disabled={deletingCurrent}
              onClick={onCancelDelete}
              className={APPLY_BTN_SECONDARY}
            >
              Keep
            </button>
            <button
              tabIndex={deletingCurrent ? -1 : 0}
              type="button"
              disabled={deletingCurrent}
              onClick={() => onConfirmDelete(openLetter.id)}
              className={cn(APPLY_BTN_SECONDARY, 'border-bad/40 text-bad hover:text-bad')}
            >
              {deletingCurrent ? (
                <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <Trash2Icon className="h-3.5 w-3.5" aria-hidden />
              )}
              Delete
            </button>
          </>
        ) : (
          <>
            <LetterStats text={openLetter.body} className="me-auto min-w-0 truncate" />
            <div className="flex shrink-0 items-center gap-1.5">
              <MoreMenu label="More letter actions" iconOnly>
                {(close) => (
                  <>
                    <MenuItem
                      icon={CopyPlusIcon}
                      label="Duplicate"
                      hint="Save a copy to start a variant"
                      disabled={duplicatingAny}
                      close={close}
                      onClick={() => onDuplicate(openLetter)}
                    />
                    <MenuItem
                      icon={DownloadIcon}
                      label="Download .txt"
                      hint="Plain text for any application form"
                      close={close}
                      onClick={() =>
                        downloadLetterTxt(letterTitle(openLetter), openLetter.body, () =>
                          toast('Could not download the letter. Try again.', 'bad'),
                        )
                      }
                    />
                    <MenuItem
                      icon={Trash2Icon}
                      label="Delete"
                      hint="Remove this letter for good"
                      disabled={deletingAny}
                      close={close}
                      onClick={() => onRequestDelete(openLetter.id)}
                    />
                  </>
                )}
              </MoreMenu>
              <button
                tabIndex={0}
                type="button"
                onClick={() => onCopy(openLetter.body)}
                className={APPLY_BTN_SECONDARY}
              >
                <CopyIcon className="h-3.5 w-3.5 shrink-0" aria-hidden />
                Copy
              </button>
              <button
                tabIndex={0}
                type="button"
                onClick={() => onStartEdit(openLetter)}
                className={APPLY_BTN_PRIMARY}
              >
                <PencilIcon className="h-3.5 w-3.5 shrink-0" aria-hidden />
                Edit
              </button>
            </div>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3">
        {actionError && (
          <ApplyErrorNotice title={actionError.title} description={actionError.message} />
        )}
        {editing ? (
          <>
            <input
              ref={editTitleRef}
              aria-label="Cover letter title"
              className={INPUT_CLASS}
              placeholder="Title"
              value={editTitle}
              onChange={(e) => onEditTitleChange(e.target.value)}
            />
            <div className="grid gap-1">
              <span id={`${editWarningId}-tone`} className="text-[12px] font-medium text-ink2">
                Tone
              </span>
              <PillChoiceGroup
                aria-labelledby={`${editWarningId}-tone`}
                value={editTone}
                onChange={onEditToneChange}
                showIndicator={false}
                options={COVER_LETTER_TONES.map((t) => ({ value: t.value, label: t.label }))}
              />
            </div>
            <textarea
              ref={editBodyRef}
              aria-label="Cover letter body"
              aria-describedby={idList(
                hasLetterPlaceholders(editBody) && editWarningId,
                editTooLong && `${editWarningId}-max`,
              )}
              aria-invalid={editTooLong ? true : undefined}
              value={editBody}
              onChange={(e) => onEditBodyChange(e.target.value)}
              rows={18}
              className={cn(APPLY_TEXTAREA, 'min-h-80 resize-y')}
            />
            <PlaceholderWarning id={editWarningId} text={editBody} textareaRef={editBodyRef} />
            {editTooLong ? (
              <p id={`${editWarningId}-max`} className="text-[12px] font-medium text-bad">
                {editTooLong}
              </p>
            ) : null}
          </>
        ) : (
          <p className="whitespace-pre-wrap text-[length:var(--fs-xs)] leading-relaxed text-ink [overflow-wrap:anywhere]">
            {openLetter.body}
          </p>
        )}
      </div>
    </SideSheet>
  );
}
