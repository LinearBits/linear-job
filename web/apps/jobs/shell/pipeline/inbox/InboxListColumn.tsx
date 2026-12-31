import type { Dispatch, RefObject, SetStateAction } from 'react';
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  AtSignIcon,
  BriefcaseIcon,
  CheckCheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  MailOpenIcon,
  RotateCcwIcon,
  StarIcon,
  TagIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react';
import { Skeleton } from '@linearbits/design/components';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { InboxComposeIcon } from '@jobs/design/components/InboxIcons';
import type { InboxFolderParam } from '@jobs/jobsPaths';
import type { EmailThread } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import {
  InboxFolderNav,
  InboxRow,
  InboxTagFilter,
  folderDef,
  type InboxRowModel,
} from './InboxParts';
import { InboxEmptyResults } from './InboxEmptyResults';
import { MAIL_LABEL_TEXT, type MailBulkAction, type MailCounts } from './mailActionsApi';
import { MailPopover } from './MailPopover';
import { MAIL_LABEL_HUE, mailLabelText } from './mailUi';
import { PAGE_SIZE, type InboxListItem, type InboxSource } from './mailThreadsHelpers';

export interface InboxListColumnProps {
  listRef: RefObject<HTMLDivElement | null>;
  listScrollRef: RefObject<HTMLDivElement | null>;
  searchRef: RefObject<HTMLInputElement | null>;
  wide: boolean;
  activeId: string | null;
  activeSource: InboxSource | null;
  effectiveFolder: InboxFolderParam;
  effectiveLabel: string;
  counts: MailCounts;
  totalUnread: number;
  currentFolder: ReturnType<typeof folderDef>;
  total: number;
  mixedSources: boolean;
  appFilter: string;
  appFilterLabel: string;
  parsedFrom: string;
  query: string;
  initialLoading: boolean;
  genuinelyEmpty: boolean;
  error: string | null;
  inboxItems: InboxListItem[];
  rowModel: (item: InboxListItem) => InboxRowModel;
  selected: Set<string>;
  mailRowIds: string[];
  selectedIds: string[];
  bulkBusy: boolean;
  bulkTagOpen: boolean;
  bulkPurgeArmed: boolean;
  offset: number;
  page: number;
  pages: number;
  firstPartyNextOffset: number;
  firstPartyTotal: number;
  firstPartyLoadingMore: boolean;
  updatesHasMore: boolean;
  updatesLoadingMore: boolean;
  onChangeFolder: (folder: InboxFolderParam) => void;
  onChangeLabel: (label: string) => void;
  onSetSelected: (next: Set<string>) => void;
  onSetBulkTagOpen: Dispatch<SetStateAction<boolean>>;
  onSetBulkPurgeArmed: (armed: boolean) => void;
  onRunBulk: (action: MailBulkAction, tag?: string) => void;
  onClearTagFilter: () => void;
  onClearAppFilter: () => void;
  onClearFromFilter: () => void;
  onClearSearch: () => void;
  onRetry: () => void;
  onOpenCompose: () => void;
  onOpenItem: (item: InboxListItem) => void;
  onCheckRow: (id: string, checked: boolean, shiftKey: boolean) => void;
  onToggleStar: (thread: EmailThread) => void;
  onLoadMoreFirstParty: () => Promise<void>;
  onLoadMoreUpdates: () => Promise<void>;
  onSetOffset: Dispatch<SetStateAction<number>>;
}

/**
 * Scrollable conversation list column for the inbox: compact folder strip on
 * smaller viewports, bulk selection toolbar, active filters, rows, and pagination.
 */
export function InboxListColumn({
  listRef,
  listScrollRef,
  searchRef,
  wide,
  activeId,
  activeSource,
  effectiveFolder,
  effectiveLabel,
  counts,
  totalUnread,
  currentFolder,
  total,
  mixedSources,
  appFilter,
  appFilterLabel,
  parsedFrom,
  query,
  initialLoading,
  genuinelyEmpty,
  error,
  inboxItems,
  rowModel,
  selected,
  mailRowIds,
  selectedIds,
  bulkBusy,
  bulkTagOpen,
  bulkPurgeArmed,
  offset,
  page,
  pages,
  firstPartyNextOffset,
  firstPartyTotal,
  firstPartyLoadingMore,
  updatesHasMore,
  updatesLoadingMore,
  onChangeFolder,
  onChangeLabel,
  onSetSelected,
  onSetBulkTagOpen,
  onSetBulkPurgeArmed,
  onRunBulk,
  onClearTagFilter,
  onClearAppFilter,
  onClearFromFilter,
  onClearSearch,
  onRetry,
  onOpenCompose,
  onOpenItem,
  onCheckRow,
  onToggleStar,
  onLoadMoreFirstParty,
  onLoadMoreUpdates,
  onSetOffset,
}: InboxListColumnProps) {
  const clearWithFocus = (clear: () => void) => () => {
    clear();
    searchRef.current?.focus();
  };
  return (
    <div
      ref={listRef}
      role="region"
      aria-label="Inbox items"
      className="mx-col"
      data-narrow-hidden={activeId ? '' : undefined}
    >
      {!wide ? (
        <InboxFolderNav
          variant="strip"
          folder={effectiveFolder}
          label={effectiveLabel}
          counts={counts}
          totalUnread={totalUnread}
          onFolder={onChangeFolder}
          onLabel={onChangeLabel}
        />
      ) : null}
      {selectedIds.length > 0 ? (
        <div className="mx-bulk" role="toolbar" aria-label="Selected conversations">
          <label className="mx-bulk-selection">
            <input
              type="checkbox"
              aria-label="Select all on this page"
              className="ml-1 mr-1 h-[0.95rem] w-[0.95rem] accent-[var(--accent)]"
              checked={selectedIds.length === mailRowIds.length}
              ref={(el) => {
                if (el)
                  el.indeterminate =
                    selectedIds.length > 0 && selectedIds.length < mailRowIds.length;
              }}
              onChange={(event) =>
                onSetSelected(event.target.checked ? new Set(mailRowIds) : new Set())
              }
            />
            <span className="text-[12px] font-semibold tabular-nums text-ink" aria-live="polite">
              {selectedIds.length} selected
            </span>
          </label>
          <div
            role="group"
            aria-label="Actions for selected conversations"
            className="mx-bulk-actions"
          >
            {effectiveFolder === 'trash' ? (
              <>
                <button
                  tabIndex={bulkBusy ? -1 : 0}
                  type="button"
                  className="mx-icon-btn"
                  aria-label="Restore selected"
                  title="Restore"
                  disabled={bulkBusy}
                  onClick={() => void onRunBulk('restore')}
                >
                  <RotateCcwIcon aria-hidden />
                </button>
                {bulkPurgeArmed ? (
                  <span role="alert" className="flex items-center gap-1">
                    <button
                      tabIndex={bulkBusy ? -1 : 0}
                      type="button"
                      className="mx-text-btn text-bad"
                      disabled={bulkBusy}
                      onClick={() => void onRunBulk('purge')}
                    >
                      Delete {selectedIds.length} forever
                    </button>
                    <button
                      tabIndex={0}
                      type="button"
                      className="mx-text-btn"
                      autoFocus
                      onClick={() => onSetBulkPurgeArmed(false)}
                    >
                      Keep
                    </button>
                  </span>
                ) : (
                  <button
                    tabIndex={bulkBusy ? -1 : 0}
                    type="button"
                    className="mx-icon-btn mx-icon-btn--danger"
                    aria-label="Delete selected forever"
                    title="Delete forever"
                    disabled={bulkBusy}
                    onClick={() => onSetBulkPurgeArmed(true)}
                  >
                    <Trash2Icon aria-hidden />
                  </button>
                )}
              </>
            ) : (
              <>
                <button
                  tabIndex={bulkBusy ? -1 : 0}
                  type="button"
                  className="mx-icon-btn"
                  aria-label={
                    effectiveFolder === 'archived' ? 'Move selected to inbox' : 'Archive selected'
                  }
                  title={effectiveFolder === 'archived' ? 'Move to inbox' : 'Archive'}
                  disabled={bulkBusy}
                  onClick={() =>
                    void onRunBulk(effectiveFolder === 'archived' ? 'unarchive' : 'archive')
                  }
                >
                  {effectiveFolder === 'archived' ? (
                    <ArchiveRestoreIcon aria-hidden />
                  ) : (
                    <ArchiveIcon aria-hidden />
                  )}
                </button>
                <button
                  tabIndex={bulkBusy ? -1 : 0}
                  type="button"
                  className="mx-icon-btn"
                  aria-label="Mark selected read"
                  title="Mark read"
                  disabled={bulkBusy}
                  onClick={() => void onRunBulk('read')}
                >
                  <CheckCheckIcon aria-hidden />
                </button>
                <button
                  tabIndex={bulkBusy ? -1 : 0}
                  type="button"
                  className="mx-icon-btn"
                  aria-label="Mark selected unread"
                  title="Mark unread"
                  disabled={bulkBusy}
                  onClick={() => void onRunBulk('unread')}
                >
                  <MailOpenIcon aria-hidden />
                </button>
                <button
                  tabIndex={bulkBusy ? -1 : 0}
                  type="button"
                  className="mx-icon-btn"
                  aria-label="Star selected"
                  title="Star"
                  disabled={bulkBusy}
                  onClick={() => void onRunBulk('star')}
                >
                  <StarIcon aria-hidden />
                </button>
                <MailPopover
                  open={bulkTagOpen}
                  onClose={() => onSetBulkTagOpen(false)}
                  label="Tag selected"
                  align="right"
                  className="w-[17rem]"
                  trigger={(props) => (
                    <button
                      type="button"
                      tabIndex={bulkBusy ? -1 : 0}
                      {...props}
                      className="mx-icon-btn"
                      aria-label="Tag selected"
                      title="Tag"
                      disabled={bulkBusy}
                      onClick={() => onSetBulkTagOpen((v) => !v)}
                    >
                      <TagIcon aria-hidden />
                    </button>
                  )}
                >
                  <div role="group" aria-label="Mail category" className="flex flex-wrap gap-1 p-1">
                    {Object.keys(MAIL_LABEL_TEXT).map((key) => (
                      <button
                        tabIndex={bulkBusy ? -1 : 0}
                        key={key}
                        type="button"
                        className="mx-chip"
                        data-hue={MAIL_LABEL_HUE[key]}
                        disabled={bulkBusy}
                        onClick={() => void onRunBulk('label', key)}
                      >
                        <span aria-hidden className="mx-chip__dot" />
                        {mailLabelText(key)}
                      </button>
                    ))}
                    <button
                      tabIndex={bulkBusy ? -1 : 0}
                      type="button"
                      className="mx-chip mx-chip--quiet"
                      disabled={bulkBusy}
                      onClick={() => void onRunBulk('label', '')}
                    >
                      Clear tag
                    </button>
                  </div>
                </MailPopover>
                <button
                  tabIndex={bulkBusy ? -1 : 0}
                  type="button"
                  className="mx-icon-btn mx-icon-btn--danger"
                  aria-label="Delete selected"
                  title="Delete"
                  disabled={bulkBusy}
                  onClick={() => void onRunBulk('delete')}
                >
                  <Trash2Icon aria-hidden />
                </button>
              </>
            )}
            <button
              tabIndex={0}
              type="button"
              className="mx-icon-btn"
              aria-label="Clear selection"
              title="Clear selection (Esc)"
              onClick={() => onSetSelected(new Set())}
            >
              <XIcon aria-hidden />
            </button>
          </div>
        </div>
      ) : !wide && !effectiveLabel ? null : (
        <div className="mx-list-head" data-hue={currentFolder.hue}>
          <currentFolder.icon className="h-3.5 w-3.5 shrink-0 text-[var(--jh)]" aria-hidden />
          <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-ink">
            {effectiveLabel ? mailLabelText(effectiveLabel) : currentFolder.label}
            {total > 0 && !mixedSources ? (
              <span className="ml-1.5 font-normal tabular-nums text-ink3">{total}</span>
            ) : null}
          </span>
          {wide ? (
            <InboxTagFilter
              label={effectiveLabel}
              counts={counts}
              onLabel={onChangeLabel}
              variant="head"
            />
          ) : null}
          {effectiveLabel ? (
            <button
              tabIndex={0}
              type="button"
              className="mx-icon-btn"
              aria-label="Clear tag filter"
              onClick={onClearTagFilter}
            >
              <XIcon aria-hidden />
            </button>
          ) : null}
        </div>
      )}
      {appFilter ? (
        <div className="flex items-center gap-2 border-b border-[var(--jobs-hairline)] px-3 py-1.5 text-[12px]">
          <BriefcaseIcon className="h-3.5 w-3.5 shrink-0 text-ink3" aria-hidden />
          <span className="min-w-0 flex-1 truncate text-ink2">
            About <span className="font-semibold text-ink">{appFilterLabel}</span>
          </span>
          <button
            tabIndex={0}
            type="button"
            className="mx-icon-btn"
            aria-label="Clear role filter"
            onClick={onClearAppFilter}
          >
            <XIcon aria-hidden />
          </button>
        </div>
      ) : null}
      {parsedFrom ? (
        <div className="flex items-center gap-2 border-b border-[var(--jobs-hairline)] px-3 py-1.5 text-[12px] text-ink2">
          <AtSignIcon className="h-3.5 w-3.5 shrink-0 text-ink3" aria-hidden />
          <span className="min-w-0 flex-1 truncate" title={parsedFrom}>
            From <span className="font-semibold text-ink">{parsedFrom}</span>
          </span>
          <button
            tabIndex={0}
            type="button"
            className="mx-icon-btn"
            aria-label="Clear sender filter"
            onClick={onClearFromFilter}
          >
            <XIcon aria-hidden />
          </button>
        </div>
      ) : null}
      <div ref={listScrollRef} className="mx-scroll">
        {initialLoading ? (
          <div role="status" aria-label="Loading inbox" className="grid gap-2 p-2.5">
            {Array.from({ length: 6 }, (_, index) => (
              <Skeleton key={index} className="h-12 w-full" />
            ))}
          </div>
        ) : null}
        {!initialLoading && error ? (
          <div
            role="alert"
            className="m-2 flex items-center justify-between gap-2 rounded-md bg-[var(--jobs-muted-fill)] px-2.5 py-2 text-[12px] text-ink"
          >
            <span className="flex min-w-0 items-center gap-2">
              <span aria-hidden className="jobs-dot jobs-dot--warn" />
              <span className="line-clamp-2">Some inbox items could not load.</span>
            </span>
            <button
              tabIndex={0}
              type="button"
              onClick={onRetry}
              className="shrink-0 font-semibold text-accent hover:underline"
            >
              Retry
            </button>
          </div>
        ) : null}
        {initialLoading || (error && inboxItems.length === 0) ? null : genuinelyEmpty &&
          !parsedFrom ? (
          <>
            <p className="hidden px-3 py-6 text-center text-[12.5px] text-ink3 lg:block">
              Nothing here yet.
            </p>
            <JobsEmptyState
              inline
              art="inbox"
              title="No messages yet"
              hint="Replies to your applications arrive here."
              className="lg:hidden"
              actions={
                <button
                  tabIndex={0}
                  type="button"
                  className="jobs-btn-soft"
                  onClick={onOpenCompose}
                >
                  <InboxComposeIcon className="h-3.5 w-3.5" />
                  Write a message
                </button>
              }
            />
          </>
        ) : inboxItems.length === 0 ? (
          <InboxEmptyResults
            folder={effectiveFolder}
            folderLabel={currentFolder.label}
            tag={effectiveLabel}
            roleFiltered={Boolean(appFilter)}
            senderFiltered={Boolean(parsedFrom)}
            query={query}
            onClearFilters={{
              search: clearWithFocus(onClearSearch),
              tag: clearWithFocus(onClearTagFilter),
              role: clearWithFocus(onClearAppFilter),
              sender: clearWithFocus(onClearFromFilter),
            }}
          />
        ) : (
          inboxItems.map((item) => {
            const row = rowModel(item);
            const selectedRow =
              activeSource === item.source &&
              activeId ===
                (item.source === 'update' ? `update:${item.notification.id}` : item.thread.id);
            return (
              <InboxRow
                key={item.key}
                row={row}
                active={selectedRow}
                checked={item.source === 'mail' && selected.has(item.thread.id)}
                selectable={item.source === 'mail'}
                onOpen={() => onOpenItem(item)}
                onCheck={(checked, shiftKey) => {
                  if (item.source === 'mail') onCheckRow(item.thread.id, checked, shiftKey);
                }}
                onStar={
                  item.source === 'mail' && !item.thread.deleted
                    ? () => onToggleStar(item.thread as EmailThread)
                    : undefined
                }
              />
            );
          })
        )}
        {mixedSources &&
        offset === 0 &&
        (firstPartyNextOffset < firstPartyTotal || updatesHasMore) ? (
          <div className="m-2 grid gap-1.5">
            {effectiveFolder === 'unread' ? (
              <p role="note" className="px-1 text-[12px] leading-4 text-ink3">
                Employer conversations and updates here scan loaded pages only until older items are
                loaded.
              </p>
            ) : null}
            <button
              tabIndex={firstPartyLoadingMore || updatesLoadingMore ? -1 : 0}
              type="button"
              disabled={firstPartyLoadingMore || updatesLoadingMore}
              onClick={() =>
                void Promise.all([
                  firstPartyNextOffset < firstPartyTotal
                    ? onLoadMoreFirstParty()
                    : Promise.resolve(),
                  updatesHasMore ? onLoadMoreUpdates() : Promise.resolve(),
                ])
              }
              className="mx-text-btn w-full justify-center"
            >
              {firstPartyLoadingMore || updatesLoadingMore
                ? 'Loading older inbox items…'
                : 'Load older inbox items'}
            </button>
          </div>
        ) : null}
      </div>
      {pages > 1 ? (
        <div className="flex items-center justify-between gap-2 border-t border-[var(--jobs-hairline)] px-2 py-1.5">
          <button
            tabIndex={0}
            type="button"
            disabled={offset === 0}
            onClick={() => onSetOffset((o) => Math.max(0, o - PAGE_SIZE))}
            className="mx-text-btn"
            aria-label="Previous page"
          >
            <ChevronLeftIcon aria-hidden />
            Prev
          </button>
          <span className="text-[12px] tabular-nums text-ink3">
            <span aria-hidden>{`${page} / ${pages}`}</span>
            <span className="sr-only" aria-live="polite">{`Page ${page} of ${pages}`}</span>
          </span>
          <button
            tabIndex={0}
            type="button"
            disabled={page >= pages}
            onClick={() => onSetOffset((o) => o + PAGE_SIZE)}
            className="mx-text-btn"
            aria-label="Next page"
          >
            Next
            <ChevronRightIcon aria-hidden />
          </button>
        </div>
      ) : null}
    </div>
  );
}
