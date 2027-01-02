import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  BotIcon,
  CompassIcon,
  GlobeIcon,
  HandshakeIcon,
  HourglassIcon,
  KanbanIcon,
  KeyboardIcon,
  ListChecksIcon,
  MailIcon,
  MessagesSquareIcon,
  PanelRightIcon,
  PenSquareIcon,
  PinIcon,
  SearchIcon,
  Settings2Icon,
  SlidersHorizontalIcon,
  SparklesIcon,
  StarIcon,
  XIcon,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useFocusTrap } from '@/lib/utils/useFocusTrap';
import { useFeatureFlagReader } from '@/platform/config/useSiteConfigFeatures';
import { openGlobalSearch } from '@/lib/search/searchEvents';
import { inboxPath, JOBS_PATHS, templatesPath } from '@jobs/jobsPaths';
import { jobsModuleForPath, type JobsModuleFlag } from '@jobs/lib/jobsModules';
import { useJobsOverlayTheme } from '@jobs/design/components/JobsOverlayContext';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { leaveUnsaved } from '@jobs/hooks/useUnsavedEdits';
import { JOBS_DESTINATIONS } from '@jobs/shell/nav/jobsNav';
import { jobsFeatureRegistry } from '@jobs/lib/featureRegistry';
import { openJobsTool } from '@jobs/shell/tools/jobsToolsStore';
import { useJobsStudioOptional, useStudioDockInline } from '@jobs/shell/studio/JobsStudioContext';

interface PaletteEntry {
  id: string;
  label: string;
  group: 'Page' | 'Action';
  /** A short, plain note shown muted on the right ("Templates", "Now compact"). */
  detail?: string;
  /** A key that does the same thing, shown as a keycap ("?", "⌘K"). */
  keys?: string;
  icon: LucideIcon;
  keywords: string;
  /** The in-module page it opens: hides the entry while that page's module is off. */
  path?: string;
  /** A module that hides the entry while it is off, where `path` alone does not say. */
  flag?: JobsModuleFlag;
  run: () => void;
}

const GROUP_LABELS: Record<PaletteEntry['group'], string> = { Page: 'Pages', Action: 'Actions' };

/** Views inside a page that are worth a jump of their own (the nav lists the pages). */
const PAGE_VIEWS: readonly {
  id: string;
  label: string;
  icon: LucideIcon;
  to: string;
  keywords: string;
}[] = [
  {
    id: 'inbox-unread',
    label: 'Inbox · Unread',
    icon: MailIcon,
    to: inboxPath({ folder: 'unread' }),
    keywords: 'inbox unread new mail messages replies',
  },
  {
    id: 'inbox-starred',
    label: 'Inbox · Starred',
    icon: StarIcon,
    to: inboxPath({ folder: 'starred' }),
    keywords: 'inbox starred pinned flagged important mail',
  },
  {
    id: 'inbox-awaiting',
    label: 'Inbox · Waiting on reply',
    icon: HourglassIcon,
    to: inboxPath({ folder: 'awaiting' }),
    keywords: 'inbox waiting awaiting reply sent no response nudge follow up mail',
  },
  {
    id: 'apply-review',
    label: 'AI Apply · Match deck',
    icon: ListChecksIcon,
    to: `${JOBS_PATHS.applyAI}?view=deck`,
    keywords: 'apply review queue deck swipe matches approve decline',
  },
  {
    id: 'apply-ai',
    label: 'AI Apply · Queue & runs',
    icon: BotIcon,
    to: `${JOBS_PATHS.applyAI}?view=apply`,
    keywords: 'apply ai runs queue automation blockers',
  },
  {
    id: 'apply-settings',
    label: 'AI Apply · Setup & extension',
    icon: Settings2Icon,
    to: `${JOBS_PATHS.applyAI}?view=setup`,
    keywords: 'apply settings extension chrome companion preferences setup',
  },
];

const IS_MAC =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);

/** The palette's own key, as the platform spells it. */
export const JOBS_PALETTE_KEY_LABEL = IS_MAC ? '⌥J' : 'Alt+J';

/** Every word of the query, in any order, somewhere in the entry ("unread inbox"). */
function matchesQuery(entry: PaletteEntry, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = `${entry.label} ${entry.detail ?? ''} ${entry.keywords}`.toLowerCase();
  return words.every((word) => haystack.includes(word));
}

export function JobsQuickPalette({
  open,
  onClose,
  onOpenShortcuts,
}: {
  open: boolean;
  onClose: () => void;
  /** Opens the keyboard shortcuts sheet (the palette closes first). */
  onOpenShortcuts?: (() => void) | undefined;
}) {
  const navigate = useNavigate();
  const readFlag = useFeatureFlagReader();
  const { prefs, toggleDensity, update, clearHiddenJobs } = useJobsUiPrefs();
  const overlay = useJobsOverlayTheme();
  const studio = useJobsStudioOptional();
  const dockInline = useStudioDockInline();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const listId = useId();

  useFocusTrap(open, panelRef, { onEscape: onClose, initialFocusSelector: 'input' });

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
  }, [open]);

  const entries = useMemo<PaletteEntry[]>(() => {
    const go = (to: string) => {
      onClose();
      // Same ask as a link: a jump that unmounts unsaved edits needs a yes.
      leaveUnsaved(() => void navigate(to));
    };
    const page = (
      id: string,
      label: string,
      icon: LucideIcon,
      to: string,
      keywords: string,
    ): PaletteEntry => ({ id, label, group: 'Page', icon, keywords, path: to, run: () => go(to) });
    return [
      ...JOBS_DESTINATIONS.map((place) => ({
        ...page(`page-${place.id}`, place.label, place.icon, place.to, place.keywords),
        ...(place.flag ? { flag: place.flag } : {}),
      })),
      ...PAGE_VIEWS.map((view) => page(view.id, view.label, view.icon, view.to, view.keywords)),
      ...(studio
        ? studio.prefs.pins.map((pin): PaletteEntry => ({
            id: `pin-${pin.id}`,
            label: `Pinned · ${pin.label}`,
            group: 'Page',
            detail: pin.subtitle ?? 'Pinned to the right dock',
            icon: PinIcon,
            keywords: `pin ${pin.label} ${pin.subtitle ?? ''} ${pin.kind}`,
            path: pin.to,
            run: () => go(pin.to),
          }))
        : []),
      {
        id: 'inbox-compose',
        label: 'Compose email',
        group: 'Action',
        detail: 'Inbox',
        icon: PenSquareIcon,
        keywords: 'compose new email write message send mail recruiter inbox',
        path: JOBS_PATHS.inbox,
        run: () => go(inboxPath({ compose: {} })),
      },
      {
        id: 'templates-follow-up',
        label: 'Write a follow-up email',
        group: 'Action',
        detail: 'Templates',
        icon: MailIcon,
        keywords: 'follow up email check in status recruiter withdraw',
        path: JOBS_PATHS.applyTemplates,
        run: () => go(templatesPath({ family: 'follow_up' })),
      },
      {
        id: 'templates-interview',
        label: 'Write an interview thank-you',
        group: 'Action',
        detail: 'Templates',
        icon: MessagesSquareIcon,
        keywords: 'interview thank you questions to ask confirm reschedule',
        path: JOBS_PATHS.applyTemplates,
        run: () => go(templatesPath({ family: 'interview' })),
      },
      {
        id: 'templates-offer',
        label: 'Negotiate or answer an offer',
        group: 'Action',
        detail: 'Templates',
        icon: HandshakeIcon,
        keywords: 'offer negotiate salary accept decline counter',
        path: JOBS_PATHS.applyTemplates,
        run: () => go(templatesPath({ family: 'offer' })),
      },
      ...jobsFeatureRegistry.listAll().map((tool): PaletteEntry => ({
        id: `tool-${tool.id}`,
        label: tool.label,
        group: 'Action',
        detail: tool.shortLabel,
        icon: SparklesIcon,
        keywords: `${tool.keywords} ${tool.summary}`,
        ...(tool.flag ? { flag: tool.flag } : {}),
        run: () => {
          onClose();
          openJobsTool(tool.id);
        },
      })),
      ...(onOpenShortcuts
        ? [
            {
              id: 'shortcuts',
              label: 'Keyboard shortcuts',
              group: 'Action' as const,
              keys: '?',
              icon: KeyboardIcon,
              keywords: 'keyboard shortcuts keys hotkeys help cheat sheet',
              run: () => {
                onClose();
                onOpenShortcuts();
              },
            },
          ]
        : []),
      // Learn's header leaves its search icon out in Jobs; the site-wide search lives here.
      ...(readFlag('global_search')
        ? [
            {
              id: 'global-search',
              label: 'Search all of LinearBits',
              group: 'Action' as const,
              keys: IS_MAC ? '⌘K' : 'Ctrl+K',
              icon: GlobeIcon,
              keywords: 'search everything site global problems learn courses linearbits',
              run: () => {
                onClose();
                requestAnimationFrame(openGlobalSearch);
              },
            },
          ]
        : []),
      {
        id: 'toggle-density',
        label: `Switch to ${prefs.density === 'compact' ? 'comfortable' : 'compact'} density`,
        group: 'Action',
        detail: `Now ${prefs.density === 'compact' ? 'compact' : 'comfortable'}`,
        icon: SlidersHorizontalIcon,
        keywords: 'density compact comfortable spacing ui',
        run: () => {
          toggleDensity();
          onClose();
        },
      },
      {
        id: 'toggle-pipeline-view',
        label: `Open Pipeline as a ${prefs.pipelineView === 'table' ? 'board' : 'table'} by default`,
        group: 'Action',
        detail: `Now ${prefs.pipelineView === 'table' ? 'a table' : 'a board'}`,
        icon: KanbanIcon,
        keywords: 'pipeline table board kanban view toggle default',
        run: () => {
          update({ pipelineView: prefs.pipelineView === 'table' ? 'board' : 'table' });
          onClose();
        },
      },
      ...(prefs.hiddenJobIds.length > 0
        ? [
            {
              id: 'unhide-jobs',
              label: `Restore ${prefs.hiddenJobIds.length} hidden job${prefs.hiddenJobIds.length === 1 ? '' : 's'}`,
              group: 'Action' as const,
              detail: 'Find jobs',
              icon: CompassIcon,
              keywords: 'restore unhide hidden jobs reset',
              run: () => {
                clearHiddenJobs();
                onClose();
              },
            },
          ]
        : []),
      ...(studio
        ? [
            {
              id: 'studio-right-toggle',
              label: dockInline
                ? `${studio.prefs.rightOpen ? 'Hide' : 'Show'} the right dock`
                : 'Open the right dock',
              group: 'Action' as const,
              detail: 'Inspector, pulse & pins',
              icon: PanelRightIcon,
              keywords: 'studio right sidebar dock inspector pins pulse notes',
              run: () => {
                // Below 2xl the dock is a drawer: flipping rightOpen would do nothing visible.
                if (dockInline) studio.toggleRightOpen();
                else studio.setMobileRightOpen(true);
                onClose();
              },
            },
          ]
        : []),
    ];
  }, [
    clearHiddenJobs,
    dockInline,
    navigate,
    onClose,
    onOpenShortcuts,
    prefs,
    readFlag,
    studio,
    toggleDensity,
    update,
  ]);

  // Pages first, then actions: the order the list is drawn and arrowed in.
  const filtered = useMemo(() => {
    const shown = entries.filter((entry) => {
      const owners = [entry.flag, entry.path ? jobsModuleForPath(entry.path) : null];
      return owners.every((owner) => !owner || readFlag(owner)) && matchesQuery(entry, query);
    });
    return [
      ...shown.filter((entry) => entry.group === 'Page'),
      ...shown.filter((entry) => entry.group === 'Action'),
    ];
  }, [entries, query, readFlag]);

  const clampedIndex = Math.min(activeIndex, Math.max(0, filtered.length - 1));
  const activeEntry = filtered[clampedIndex];
  const optionId = (id: string) => `${listId}-${id}`;

  // Arrowing past the list's fold keeps the highlighted row in view.
  const activeId = activeEntry?.id;
  useEffect(() => {
    if (!open || !activeId) return;
    document.getElementById(`${listId}-${activeId}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [open, activeId, listId]);

  if (!open) return null;

  return createPortal(
    <div
      data-hue={overlay.hue}
      data-density={overlay.density}
      data-jobs-ui-density={overlay.uiDensity ?? prefs.density}
      className="jobs-app jobs-dialog-backdrop fixed inset-0 z-[70] flex items-start justify-center p-3 pt-[10vh]"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-instant="true"
        className="jobs-dialog w-full max-w-xl overflow-hidden outline-none"
      >
        <div className="jobs-dialog__head flex items-center gap-2 px-3 py-2">
          <SearchIcon className="h-4 w-4 shrink-0 text-ink3" aria-hidden />
          <h2 id={titleId} className="sr-only">
            Jobs quick switcher
          </h2>
          <input
            ref={inputRef}
            id="jobs-quick-palette-search"
            name="quickPaletteSearch"
            type="search"
            role="combobox"
            aria-expanded={filtered.length > 0}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={activeEntry ? optionId(activeEntry.id) : undefined}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setActiveIndex((prev) => (filtered.length ? (prev + 1) % filtered.length : 0));
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                setActiveIndex((prev) =>
                  filtered.length ? (prev - 1 + filtered.length) % filtered.length : 0,
                );
              } else if (event.key === 'Enter' && filtered[clampedIndex]) {
                event.preventDefault();
                filtered[clampedIndex].run();
              }
            }}
            placeholder="Jump to a page or action…"
            aria-label="Jump to a page or action"
            className="h-7 min-w-0 flex-1 bg-transparent text-[length:var(--fs-sm)] text-ink outline-none placeholder:text-ink3"
          />
          <button
            tabIndex={0}
            type="button"
            onClick={onClose}
            aria-label="Close quick switcher"
            className="grid size-7 place-items-center rounded-md text-ink3 transition hover:bg-panel2 hover:text-ink"
          >
            <XIcon className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>

        <div
          id={listId}
          className="max-h-[min(22rem,60dvh)] overflow-y-auto overscroll-contain p-1.5 empty:hidden"
          role="listbox"
          aria-label="Pages and actions"
        >
          {(['Page', 'Action'] as const).map((group) => {
            const rows = filtered
              .map((entry, idx) => ({ entry, idx }))
              .filter(({ entry }) => entry.group === group);
            if (rows.length === 0) return null;
            const headingId = `${listId}-${group}`;
            return (
              <div key={group} role="group" aria-labelledby={headingId}>
                <div
                  id={headingId}
                  role="presentation"
                  className="heading-meta px-2.5 pb-1 pt-2 text-foreground-lighter first:pt-1"
                >
                  {GROUP_LABELS[group]}
                </div>
                {rows.map(({ entry, idx }) => {
                  const Icon = entry.icon;
                  const selected = idx === clampedIndex;
                  return (
                    <div
                      key={entry.id}
                      id={optionId(entry.id)}
                      role="option"
                      aria-selected={selected}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={entry.run}
                      className={cn(
                        'flex min-h-8 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[length:var(--fs-xs)] transition',
                        selected
                          ? 'bg-[var(--jobs-muted-fill)] text-ink ring-1 ring-inset ring-[var(--jobs-hairline)]'
                          : 'text-ink2',
                      )}
                    >
                      <Icon
                        className={cn(
                          'h-3.5 w-3.5 shrink-0',
                          selected ? 'text-[var(--jh-ink)]' : 'text-ink3',
                        )}
                        aria-hidden
                      />
                      <span className="min-w-0 flex-1 truncate font-medium">{entry.label}</span>
                      {entry.detail ? (
                        <span className="max-w-[45%] shrink-0 truncate text-[12px] text-ink3">
                          {entry.detail}
                        </span>
                      ) : null}
                      {entry.keys ? (
                        <kbd aria-hidden className="jobs-kbd">
                          {entry.keys}
                        </kbd>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
        {filtered.length === 0 ? (
          <p role="status" className="px-3 py-6 text-center text-[length:var(--fs-xs)] text-ink3">
            No Jobs pages or actions match “{query.trim()}”.
          </p>
        ) : null}

        <div className="flex items-center gap-3 border-t border-border-default bg-surface-75 px-3 py-1.5 text-[12px] text-foreground-lighter">
          <span className="inline-flex items-center gap-1">
            <kbd className="jobs-kbd">↑</kbd>
            <kbd className="jobs-kbd">↓</kbd>
            move
          </span>
          <span className="inline-flex items-center gap-1">
            <kbd className="jobs-kbd">↵</kbd>
            open
          </span>
          <span className="hidden items-center gap-1 sm:inline-flex">
            <kbd className="jobs-kbd">{JOBS_PALETTE_KEY_LABEL}</kbd>
            toggle
          </span>
          {onOpenShortcuts ? (
            <button
              tabIndex={0}
              type="button"
              onClick={() => {
                onClose();
                onOpenShortcuts();
              }}
              className="ms-auto inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-ink2 transition hover:bg-panel2 hover:text-ink"
            >
              <KeyboardIcon className="h-3 w-3" aria-hidden />
              All shortcuts
              <kbd className="jobs-kbd">?</kbd>
            </button>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** A modal `<dialog>` drawer is in the top layer; the palette would open behind it, inert. */
function nativeModalOpen(): boolean {
  try {
    return document.querySelector('dialog:modal') !== null;
  } catch {
    return document.querySelector('dialog[open]') !== null;
  }
}

/**
 * Global keyboard listener for Alt+J (⌥J) inside the Jobs module. Matched by
 * the physical key: on a Mac, Option+J types "∆", so `event.key` is not "j".
 * (`?` opens the keyboard shortcuts sheet; see JobsShortcutsSheet.)
 */
export function useJobsPaletteHotkey(onToggle: () => void): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat) return;
      if (!event.altKey || event.metaKey || event.ctrlKey) return;
      if (event.code === 'KeyJ' || event.key.toLowerCase() === 'j') {
        if (nativeModalOpen()) return;
        event.preventDefault();
        onToggle();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onToggle]);
}
