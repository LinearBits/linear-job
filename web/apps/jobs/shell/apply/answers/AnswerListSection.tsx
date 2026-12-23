import { useId, useRef } from 'react';
import {
  CopyIcon,
  CopyPlusIcon,
  HeartIcon,
  Loader2Icon,
  PencilIcon,
  SparklesIcon,
  StarIcon,
  StarOffIcon,
  Trash2Icon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import type { Answer, AnswerCategory } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import { hasLetterPlaceholders } from '../cover-letters/letterPlaceholders';
import { PlaceholderWarning } from '../cover-letters/LetterFeedback';
import {
  APPLY_BTN_PRIMARY,
  APPLY_BTN_SECONDARY,
  APPLY_BTN_SOFT,
  APPLY_ICON_BTN,
  APPLY_INPUT as INPUT_CLASS,
  APPLY_TEXTAREA,
  idList,
} from '../applyUi';
import { AnswerLengthMeter, answerLength, type AnswerCharLimit } from './AnswerLengthMeter';
import { CATEGORIES, TEXT_LINK_CLASS, sortFavoritesFirst } from './answerLibraryHelpers';

/** Categorized list of saved answers with inline editing, actions, and per-category pagination. */
export function AnswerListSection({
  resultsCurrent,
  favoritesOnly,
  answers,
  savedSearch,
  listError,
  categoryFilter,
  favoriteIds,
  totals,
  nextOffsets,
  inferredIds,
  charLimit,
  onCharLimitChange,
  editingId,
  editQuestion,
  editAnswer,
  editTooLong,
  editError,
  savingEdit,
  confirmDeleteId,
  deletingId,
  loadingMoreCategory,
  searching,
  onClearSearch,
  onResetFilters,
  onEditQuestionChange,
  onEditAnswerChange,
  onCancelEdit,
  onSaveEdit,
  onCopyAnswer,
  onToggleFavorite,
  onToggleDefault,
  onStartEdit,
  onDuplicateAnswer,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
  onLoadMore,
  onRefresh,
}: {
  resultsCurrent: boolean;
  favoritesOnly: boolean;
  answers: Answer[];
  savedSearch: string;
  listError: string | null;
  categoryFilter: 'all' | AnswerCategory;
  favoriteIds: ReadonlySet<string>;
  totals: Partial<Record<AnswerCategory, number>>;
  nextOffsets: Partial<Record<AnswerCategory, number>>;
  inferredIds: ReadonlySet<string>;
  charLimit: AnswerCharLimit;
  onCharLimitChange: (limit: AnswerCharLimit) => void;
  editingId: string | null;
  editQuestion: string;
  editAnswer: string;
  editTooLong: string | null;
  editError: string | null;
  savingEdit: boolean;
  confirmDeleteId: string | null;
  deletingId: string | null;
  loadingMoreCategory: AnswerCategory | null;
  searching: boolean;
  onClearSearch: () => void;
  onResetFilters: () => void;
  onEditQuestionChange: (value: string) => void;
  onEditAnswerChange: (value: string) => void;
  onCancelEdit: () => void;
  onSaveEdit: (id: string) => void;
  onCopyAnswer: (answer: Answer) => void;
  onToggleFavorite: (id: string) => void;
  onToggleDefault: (answer: Answer) => void;
  onStartEdit: (answer: Answer) => void;
  onDuplicateAnswer: (answer: Answer) => void;
  onRequestDelete: (id: string) => void;
  onCancelDelete: () => void;
  onConfirmDelete: (id: string) => void;
  onLoadMore: (category: AnswerCategory) => void;
  onRefresh: () => void;
}) {
  const editAnswerRef = useRef<HTMLTextAreaElement>(null);
  const editWarningId = useId();
  const editErrorId = useId();
  const editCounterId = useId();

  if (!resultsCurrent) return null;

  if (!favoritesOnly && answers.length === 0 && !savedSearch && !listError) {
    return (
      <JobsEmptyState
        inline
        art="record"
        title="No saved answers yet"
        hint="Answers you add above show here. Star one to put it in every kit."
      />
    );
  }

  if (!favoritesOnly && answers.length === 0) {
    return !listError ? (
      <p className="py-4 text-center text-[12px] text-ink3">
        No saved answers match your search.{' '}
        <button tabIndex={0} type="button" className={TEXT_LINK_CLASS} onClick={onClearSearch}>
          Clear search
        </button>
      </p>
    ) : null;
  }

  const filteredEmpty =
    (answers.length > 0 || favoritesOnly) &&
    !answers.some(
      (item) =>
        (categoryFilter === 'all' || item.category === categoryFilter) &&
        (!favoritesOnly || favoriteIds.has(item.id)),
    );

  if (filteredEmpty) {
    return (
      <p role="status" className="py-4 text-center text-[12px] text-ink3">
        {favoritesOnly ? 'No favorite answers in this view.' : 'No answers in this category.'}{' '}
        <button tabIndex={0} type="button" className={TEXT_LINK_CLASS} onClick={onResetFilters}>
          Show all answers
        </button>
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {CATEGORIES.filter((cat) => categoryFilter === 'all' || categoryFilter === cat.id).map(
        (cat) => {
          const inCategory = answers.filter((a) => a.category === cat.id);
          const items = sortFavoritesFirst(
            favoritesOnly ? inCategory.filter((a) => favoriteIds.has(a.id)) : inCategory,
            favoriteIds,
          );
          if (items.length === 0) return null;
          const total = totals[cat.id] ?? items.length;
          return (
            <div key={cat.id} className="flex flex-col gap-1">
              <p className="flex items-center gap-1.5 text-[12px] font-medium text-ink3">
                {cat.label}
                <span className="tabular-nums">{total}</span>
              </p>
              <ul className="grid grid-cols-[minmax(0,1fr)] divide-y divide-[var(--jobs-hairline)]">
                {items.map((a) => (
                  <li key={a.id} className="py-2.5">
                    {editingId === a.id ? (
                      <div className="flex flex-col gap-2">
                        <input
                          aria-label="Screening question"
                          className={INPUT_CLASS}
                          placeholder="Question"
                          value={editQuestion}
                          onChange={(e) => onEditQuestionChange(e.target.value)}
                        />
                        <textarea
                          ref={editAnswerRef}
                          aria-label="Answer"
                          aria-describedby={idList(
                            editCounterId,
                            hasLetterPlaceholders(editAnswer) && editWarningId,
                            editError && editErrorId,
                          )}
                          aria-invalid={editTooLong ? true : undefined}
                          value={editAnswer}
                          onChange={(e) => onEditAnswerChange(e.target.value)}
                          rows={4}
                          autoFocus
                          placeholder="Your answer…"
                          className={cn(APPLY_TEXTAREA, 'resize-none')}
                        />
                        <AnswerLengthMeter
                          id={editCounterId}
                          text={editAnswer}
                          limit={charLimit}
                          onLimitChange={onCharLimitChange}
                        />
                        <PlaceholderWarning
                          id={editWarningId}
                          text={editAnswer}
                          textareaRef={editAnswerRef}
                          noun="answer"
                        />
                        {editError || editTooLong ? (
                          <p
                            id={editErrorId}
                            role="alert"
                            className="text-[length:var(--fs-2xs)] text-bad"
                          >
                            {editError ?? editTooLong}
                          </p>
                        ) : null}
                        <div className="flex items-center justify-end gap-2">
                          <button
                            tabIndex={0}
                            type="button"
                            onClick={onCancelEdit}
                            className={APPLY_BTN_SECONDARY}
                          >
                            Cancel
                          </button>
                          <button
                            tabIndex={0}
                            type="button"
                            onClick={() => onSaveEdit(a.id)}
                            disabled={
                              savingEdit ||
                              !editQuestion.trim() ||
                              !editAnswer.trim() ||
                              Boolean(editTooLong) ||
                              hasLetterPlaceholders(editAnswer)
                            }
                            className={APPLY_BTN_PRIMARY}
                          >
                            {savingEdit && <Loader2Icon className="h-3.5 w-3.5 animate-spin" />}
                            Save
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1 pt-1">
                            <p className="text-[length:var(--fs-xs)] font-medium leading-snug text-ink">
                              {a.question}
                            </p>
                            {inferredIds.has(a.id) ? (
                              <span
                                className="mt-1 inline-flex items-center gap-1 rounded-full border border-[var(--jobs-hairline)] bg-[var(--jobs-muted-fill)] px-2 py-0.5 text-[11px] font-medium text-ink3"
                                title="Auto-filled from your parsed résumé — edit or remove anytime."
                              >
                                <SparklesIcon className="h-2.5 w-2.5 text-accent" aria-hidden />
                                Inferred from résumé
                              </span>
                            ) : null}
                          </div>
                          <div className="-mr-1 flex shrink-0 items-center">
                            <button
                              tabIndex={0}
                              type="button"
                              onClick={() => onCopyAnswer(a)}
                              aria-label="Copy answer"
                              title="Copy the answer"
                              className={APPLY_ICON_BTN}
                            >
                              <CopyIcon className="h-3.5 w-3.5" aria-hidden />
                            </button>
                            <button
                              tabIndex={0}
                              type="button"
                              onClick={() => onToggleFavorite(a.id)}
                              aria-pressed={favoriteIds.has(a.id)}
                              aria-label="Favorite answer"
                              title={
                                favoriteIds.has(a.id)
                                  ? 'Favorite — listed first. Click to unfavorite'
                                  : 'Favorite — keep it at the top'
                              }
                              className={cn(
                                APPLY_ICON_BTN,
                                favoriteIds.has(a.id) ? 'text-bad' : 'hover:text-bad',
                              )}
                            >
                              <HeartIcon
                                className="h-3.5 w-3.5"
                                aria-hidden
                                fill={favoriteIds.has(a.id) ? 'currentColor' : 'none'}
                              />
                            </button>
                            {a.isDefault ? (
                              <button
                                tabIndex={0}
                                type="button"
                                onClick={() => onToggleDefault(a)}
                                aria-label="Default answer — auto-included in kits"
                                title="Default answer — auto-included in kits. Click to remove"
                                className={cn(APPLY_ICON_BTN, 'text-warn')}
                              >
                                <StarIcon className="h-3.5 w-3.5" aria-hidden fill="currentColor" />
                              </button>
                            ) : null}
                            <MoreMenu label="More answer actions" iconOnly>
                              {(close) => (
                                <>
                                  <MenuItem
                                    icon={PencilIcon}
                                    label="Edit answer"
                                    close={close}
                                    onClick={() => onStartEdit(a)}
                                  />
                                  <MenuItem
                                    icon={a.isDefault ? StarOffIcon : StarIcon}
                                    label={a.isDefault ? 'Remove default' : 'Mark as default'}
                                    hint="Defaults are auto-included in every kit"
                                    close={close}
                                    onClick={() => onToggleDefault(a)}
                                  />
                                  <MenuItem
                                    icon={CopyPlusIcon}
                                    label="Duplicate answer"
                                    hint="Into the form as a new variant"
                                    close={close}
                                    // Runs after the menu hands focus back, so the form keeps it.
                                    opensDialog
                                    onClick={() => onDuplicateAnswer(a)}
                                  />
                                  <MenuItem
                                    icon={Trash2Icon}
                                    label="Delete answer"
                                    disabled={deletingId !== null || confirmDeleteId === a.id}
                                    close={close}
                                    onClick={() => onRequestDelete(a.id)}
                                  />
                                </>
                              )}
                            </MoreMenu>
                          </div>
                        </div>
                        {confirmDeleteId === a.id ? (
                          <div className="mt-1.5 flex flex-wrap items-center gap-2">
                            <span className="min-w-0 flex-1 text-[12px] text-bad">
                              Delete this answer? This can’t be undone.
                            </span>
                            <button
                              tabIndex={deletingId === a.id ? -1 : 0}
                              type="button"
                              disabled={deletingId === a.id}
                              onClick={() => onConfirmDelete(a.id)}
                              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-bad transition-colors hover:bg-[var(--jobs-muted-fill)] disabled:opacity-50"
                            >
                              {deletingId === a.id ? (
                                <Loader2Icon className="h-3 w-3 animate-spin" aria-hidden />
                              ) : null}
                              Delete
                            </button>
                            <button
                              tabIndex={deletingId === a.id ? -1 : 0}
                              type="button"
                              disabled={deletingId === a.id}
                              onClick={onCancelDelete}
                              className="inline-flex h-7 items-center rounded-md px-2 text-[12px] font-medium text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink disabled:opacity-50"
                            >
                              Keep
                            </button>
                          </div>
                        ) : null}
                        <p className="mt-1 line-clamp-4 whitespace-pre-line text-[length:var(--fs-xs)] leading-relaxed text-ink3">
                          {a.answer}
                        </p>
                        {answerLength(a.answer) > charLimit ? (
                          <span className="mt-1 inline-flex items-center gap-1.5 text-[12px] tabular-nums text-warn">
                            <span aria-hidden className="jobs-dot jobs-dot--warn" />
                            {answerLength(a.answer).toLocaleString()} chars · over{' '}
                            {charLimit.toLocaleString()}
                          </span>
                        ) : null}
                      </>
                    )}
                  </li>
                ))}
              </ul>
              {(nextOffsets[cat.id] ?? inCategory.length) < total ? (
                <button
                  tabIndex={0}
                  type="button"
                  className={APPLY_BTN_SOFT}
                  disabled={loadingMoreCategory !== null || searching}
                  onClick={() => onLoadMore(cat.id)}
                >
                  {loadingMoreCategory === cat.id ? (
                    <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                  ) : null}
                  Load more {cat.label.toLowerCase()} answers
                </button>
              ) : inCategory.length < total ? (
                <button tabIndex={0} type="button" className={APPLY_BTN_SOFT} onClick={onRefresh}>
                  Refresh {cat.label.toLowerCase()} answers
                </button>
              ) : null}
            </div>
          );
        },
      )}
    </div>
  );
}
