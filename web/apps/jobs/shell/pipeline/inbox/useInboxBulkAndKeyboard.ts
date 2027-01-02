import { useEffect, useMemo, useRef, useState } from 'react';
import type { EmailThread } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { openModalCount } from '../applications/trackerKeys';
import { isTypingTarget } from '@jobs/lib/dom/typingTarget';
import { bulkMailThreads, type MailBulkAction } from './mailActionsApi';
import type { MailActionPanel } from './MailThreadActions';
import { mailLabelText } from './mailUi';
import { BULK_UNDO, type InboxListItem, type InboxSource } from './mailThreadsHelpers';

function changesThread(action: MailBulkAction, thread: EmailThread): boolean {
  switch (action) {
    case 'archive':
      return !thread.archived;
    case 'unarchive':
      return !!thread.archived;
    case 'star':
      return !thread.starred;
    case 'unstar':
      return !!thread.starred;
    case 'read':
      return thread.unreadCount > 0;
    case 'unread':
      return !thread.unreadCount;
    default:
      return true;
  }
}

export function useInboxBulkAndKeyboard({
  inboxItems,
  threads,
  activeId,
  activeSource,
  active,
  loadingThread,
  listRef,
  searchRef,
  openItem,
  closeItem,
  toggleStar,
  openCompose,
  setShortcutsOpen,
  setComposerFocus,
  setActionRequest,
  setRetryKey,
  toast,
}: {
  inboxItems: InboxListItem[];
  threads: EmailThread[];
  activeId: string | null;
  activeSource: InboxSource | null;
  active: EmailThread | null;
  loadingThread: boolean;
  listRef: React.RefObject<HTMLDivElement | null>;
  searchRef: React.RefObject<HTMLInputElement | null>;
  openItem: (item: InboxListItem) => void;
  closeItem: () => void;
  toggleStar: (thread: EmailThread) => void;
  openCompose: (initial: null) => void;
  setShortcutsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setComposerFocus: React.Dispatch<React.SetStateAction<number>>;
  setActionRequest: React.Dispatch<
    React.SetStateAction<{ panel: MailActionPanel; nonce: number } | null>
  >;
  setRetryKey: React.Dispatch<React.SetStateAction<number>>;
  toast: (
    message: string,
    tone: 'good' | 'bad' | 'info',
    action?: { label: string; onClick: () => void },
  ) => void;
}) {
  const [selected, updateSelection] = useState<Set<string>>(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkTagOpen, setBulkTagOpen] = useState(false);
  const [purgeIds, setPurgeIds] = useState<readonly string[] | null>(null);
  const lastCheckedRef = useRef<string | null>(null);

  const mailRowIds = useMemo(
    () =>
      inboxItems.filter((item) => item.source === 'mail').map((item) => item.thread.id as string),
    [inboxItems],
  );
  const selectedIds = mailRowIds.filter((id) => selected.has(id));
  const bulkPurgeArmed =
    purgeIds?.length === selectedIds.length && purgeIds.every((id, i) => id === selectedIds[i]);
  const setBulkPurgeArmed = (armed: boolean) => setPurgeIds(armed ? selectedIds : null);
  const setSelected = (next: React.SetStateAction<Set<string>>) => {
    setPurgeIds(null);
    updateSelection(next);
  };

  const checkRow = (id: string, checked: boolean, shiftKey: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      const anchor = lastCheckedRef.current;
      if (shiftKey && anchor && anchor !== id) {
        const a = mailRowIds.indexOf(anchor);
        const b = mailRowIds.indexOf(id);
        if (a >= 0 && b >= 0) {
          for (const rowId of mailRowIds.slice(Math.min(a, b), Math.max(a, b) + 1)) {
            if (checked) next.add(rowId);
            else next.delete(rowId);
          }
          return next;
        }
      }
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
    lastCheckedRef.current = id;
  };

  const runBulk = async (action: MailBulkAction, tag?: string) => {
    const ids = selectedIds;
    if (ids.length === 0 || bulkBusy || (action === 'purge' && !bulkPurgeArmed)) return;
    const before = new Map(threads.map((thread) => [thread.id, thread]));
    const changed = ids.filter((id) => {
      const thread = before.get(id);
      return thread && changesThread(action, thread);
    });
    setBulkBusy(true);
    try {
      const updated = await bulkMailThreads(ids, action, tag);
      const n =
        action === 'read' || action === 'unread'
          ? changed.length || ids.length
          : updated || ids.length;
      const undo = changed.length > 0 ? BULK_UNDO[action] : undefined;
      const words: Partial<Record<MailBulkAction, string>> = {
        archive: 'Archived',
        unarchive: 'Moved to inbox',
        delete: 'Moved to Trash',
        restore: 'Restored',
        read: 'Marked read',
        unread: 'Marked unread',
        star: 'Starred',
        unstar: 'Unstarred',
        label: tag ? `Tagged ${mailLabelText(tag)}` : 'Tags cleared',
        purge: 'Deleted forever',
      };
      const message = `${words[action] ?? 'Updated'}: ${n} conversation${n === 1 ? '' : 's'}.`;
      toast(
        message,
        'info',
        undo
          ? {
              label: 'Undo',
              onClick: () => {
                bulkMailThreads(changed, undo)
                  .then(() => setRetryKey((value) => value + 1))
                  .catch(() => toast('Could not undo.', 'bad'));
              },
            }
          : undefined,
      );
      if (activeSource === 'mail' && activeId && ids.includes(activeId)) {
        if (['archive', 'unarchive', 'delete', 'restore', 'purge', 'unread'].includes(action)) {
          closeItem();
        }
      }
      setSelected(new Set());
      setBulkTagOpen(false);
      setRetryKey((value) => value + 1);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'That did not work. Try again.', 'bad');
    } finally {
      setBulkBusy(false);
    }
  };

  const activeKey =
    activeSource === 'update'
      ? activeId
      : activeId && activeSource
        ? `${activeSource}:${activeId}`
        : null;
  const activeIndex = inboxItems.findIndex((item) => item.key === activeKey);

  const step = (direction: 1 | -1) => {
    if (inboxItems.length === 0) return;
    const next =
      activeIndex < 0
        ? direction === 1
          ? 0
          : inboxItems.length - 1
        : Math.min(inboxItems.length - 1, Math.max(0, activeIndex + direction));
    const item = inboxItems[next];
    if (!item || next === activeIndex) return;
    openItem(item);
    requestAnimationFrame(() => {
      listRef.current
        ?.querySelector<HTMLElement>(`[data-inbox-key="${CSS.escape(item.key)}"]`)
        ?.scrollIntoView({ block: 'nearest' });
    });
  };

  const keyHandlerRef = useRef<(event: KeyboardEvent) => void>(() => {});
  keyHandlerRef.current = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (isTypingTarget(event.target) || openModalCount() > 0) return;
    if (document.querySelector('.jobs-app .mx-pop')) return;
    const k = event.key;
    const mailOpen = activeSource === 'mail' && active && !loadingThread;
    const act = (fn: () => void) => {
      event.preventDefault();
      fn();
    };
    if (k === 'j' || k === 'ArrowDown') return act(() => step(1));
    if (k === 'k' || k === 'ArrowUp') return act(() => step(-1));
    if (k === '/') return act(() => searchRef.current?.focus());
    if (k === 'c') return act(() => openCompose(null));
    if (k === '?') return act(() => setShortcutsOpen((value) => !value));
    if (k === 'Escape') {
      if (selected.size > 0) return act(() => setSelected(new Set()));
      if (activeId) return act(closeItem);
      return;
    }
    if (k === 'r' && activeId && activeSource !== 'update' && !active?.deleted) {
      return act(() => setComposerFocus((value) => value + 1));
    }
    if (k === 'x' && activeSource === 'mail' && activeId) {
      return act(() => checkRow(activeId, !selected.has(activeId), false));
    }
    if (!mailOpen || !active) return;
    if (k === 's') return act(() => toggleStar(active));
    if (k === 'b') return act(() => setActionRequest({ panel: 'snooze', nonce: Date.now() }));
    if (k === 'l') return act(() => setActionRequest({ panel: 'tag', nonce: Date.now() }));
    const labels =
      k === 'e'
        ? ['Archive', 'Move to inbox']
        : k === 'u'
          ? ['Mark unread']
          : k === '#'
            ? ['Delete']
            : [];
    if (labels.length === 0) return;
    const target = document.querySelector<HTMLButtonElement>(
      labels.map((name) => `[data-mx-actions] [aria-label="${name}"]`).join(', '),
    );
    if (target && !target.disabled) return act(() => target.click());
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => keyHandlerRef.current(event);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return {
    selected,
    setSelected,
    mailRowIds,
    selectedIds,
    bulkBusy,
    bulkTagOpen,
    setBulkTagOpen,
    bulkPurgeArmed,
    setBulkPurgeArmed,
    activeIndex,
    checkRow,
    runBulk,
    step,
  };
}
