import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  Banknote,
  Bot,
  Briefcase,
  Building2,
  CalendarCheck2,
  CalendarClock,
  Cog,
  Compass,
  FileText,
  Globe,
  House,
  Inbox,
  Handshake,
  Hourglass,
  Kanban,
  Keyboard,
  LayoutTemplate,
  ListChecks,
  Mail,
  MessagesSquare,
  Mic,
  Package,
  PanelRight,
  PenSquare,
  Pin,
  Rocket,
  ScrollText,
  Search,
  Settings2,
  SlidersHorizontal,
  Star,
  UserRound,
  X,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useFocusTrap } from '@/lib/utils/useFocusTrap';
import { useFeatureFlagReader } from '@/platform/config/useSiteConfigFeatures';
import { openGlobalSearch } from '@/lib/search/searchEvents';
import { inboxPath, JOBS_PATHS, templatesPath } from '@jobs/jobsPaths';
import { jobsModuleForPath } from '@jobs/lib/jobsModules';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { confirmLeaveUnsaved } from '@jobs/hooks/useUnsavedEdits';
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
  run: () => void;
}

const GROUP_LABELS: Record<PaletteEntry['group'], string> = { Page: 'Pages', Action: 'Actions' };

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
      if (confirmLeaveUnsaved()) void navigate(to);
    };
    const page = (
      id: string,
      label: string,
      icon: LucideIcon,
      to: string,
      keywords: string,
    ): PaletteEntry => ({ id, label, group: 'Page', icon, keywords, path: to, run: () => go(to) });
    return [
      page('home', 'Home · For you', House, JOBS_PATHS.home, 'home for you dashboard overview'),
      page(
        'search',
        'Home · Find jobs',
        Search,
        JOBS_PATHS.search,
        'home discover search board jobs filter',
      ),
      page(
        'companies',
        'Home · Companies',
        Building2,
        JOBS_PATHS.companies,
        'home discover companies employers directory',
      ),
      page(
        'market',
        'Market · Trends',
        Activity,
        JOBS_PATHS.market,
        'discover market pulse trends hiring skills',
      ),
      page(
        'salaries',
        'Market · Salaries',
        Banknote,
        JOBS_PATHS.salaries,
        'discover salaries compensation pay ranges',
      ),
      page(
        'pipeline',
        'Pipeline · Applications',
        Kanban,
        JOBS_PATHS.pipeline,
        'pipeline applications board table tracker',
      ),
      page(
        'inbox',
        'Pipeline · Inbox',
        Inbox,
        JOBS_PATHS.inbox,
        'pipeline inbox mail messages threads',
      ),
      page(
        'inbox-unread',
        'Inbox · Unread',
        Mail,
        inboxPath({ folder: 'unread' }),
        'inbox unread new mail messages replies',
      ),
      page(
        'inbox-starred',
        'Inbox · Starred',
        Star,
        inboxPath({ folder: 'starred' }),
        'inbox starred pinned flagged important mail',
      ),
      page(
        'inbox-awaiting',
        'Inbox · Waiting on reply',
        Hourglass,
        inboxPath({ folder: 'awaiting' }),
        'inbox waiting awaiting reply sent no response nudge follow up mail',
      ),
      page(
        'interviews',
        'Pipeline · Interviews',
        CalendarCheck2,
        JOBS_PATHS.interviews,
        'pipeline interviews prep requests',
      ),
      page(
        'mock-interviews',
        'Interviews · Mock interviews',
        Mic,
        JOBS_PATHS.mockInterviews,
        'mock interview practice rehearse questions',
      ),
      page(
        'scheduler',
        'Interviews · Scheduler',
        CalendarClock,
        JOBS_PATHS.scheduler,
        'pipeline scheduler calendar availability booking',
      ),
      page(
        'work-search',
        'Pipeline · Work Search Log',
        ScrollText,
        JOBS_PATHS.workSearch,
        'pipeline work search unemployment record log pdf',
      ),
      page(
        'network',
        'Pipeline · Network',
        Handshake,
        JOBS_PATHS.network,
        'contacts recruiters networking follow up',
      ),
      page('resumes', 'Résumés', FileText, JOBS_PATHS.resumes, 'apply resumes cv studio matches'),
      page(
        'apply-review',
        'AI Apply · Match deck',
        ListChecks,
        `${JOBS_PATHS.applyAI}?view=deck`,
        'apply review queue deck swipe matches approve decline',
      ),
      page(
        'apply-ai',
        'AI Apply · Queue & runs',
        Bot,
        `${JOBS_PATHS.applyAI}?view=apply`,
        'apply ai runs queue automation blockers',
      ),
      page(
        'apply-settings',
        'AI Apply · Setup & extension',
        Settings2,
        `${JOBS_PATHS.applyAI}?view=setup`,
        'apply settings extension chrome companion preferences setup',
      ),
      page(
        'apply-profile',
        'Writing Kit · Profile & answers',
        UserRound,
        JOBS_PATHS.applyProfile,
        'apply kit writing profile screening answers',
      ),
      page(
        'apply-letters',
        'Writing Kit · Cover letters',
        Mail,
        JOBS_PATHS.applyCoverLetters,
        'apply kit writing cover letters',
      ),
      page(
        'apply-templates',
        'Writing Kit · Templates',
        LayoutTemplate,
        JOBS_PATHS.applyTemplates,
        'templates emails follow up thank you referral linkedin cover letter answers resume',
      ),
      page(
        'apply-kits',
        'Writing Kit · Application kits',
        Package,
        JOBS_PATHS.applyKits,
        'apply kit writing application kits bundle resume letter answers',
      ),
      page(
        'employer',
        'Hiring Studio',
        Briefcase,
        JOBS_PATHS.employer,
        'hiring employer workspace roles candidates applicants',
      ),
      page(
        'settings',
        'Settings',
        Cog,
        JOBS_PATHS.settings,
        'settings notifications inbox assistants telegram export data account',
      ),
      page(
        'get-started',
        'Get started',
        Rocket,
        JOBS_PATHS.getStarted,
        'get started onboarding guided setup guide first steps',
      ),
      ...(studio
        ? studio.prefs.pins.map((pin): PaletteEntry => ({
            id: `pin-${pin.id}`,
            label: `Pinned · ${pin.label}`,
            group: 'Page',
            detail: pin.subtitle ?? 'Pinned to the right dock',
            icon: Pin,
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
        icon: PenSquare,
        keywords: 'compose new email write message send mail recruiter inbox',
        path: JOBS_PATHS.inbox,
        run: () => go(inboxPath({ compose: {} })),
      },
      {
        id: 'templates-follow-up',
        label: 'Write a follow-up email',
        group: 'Action',
        detail: 'Templates',
        icon: Mail,
        keywords: 'follow up email check in status recruiter withdraw',
        path: JOBS_PATHS.applyTemplates,
        run: () => go(templatesPath({ family: 'follow_up' })),
      },
      {
        id: 'templates-interview',
        label: 'Write an interview thank-you',
        group: 'Action',
        detail: 'Templates',
        icon: MessagesSquare,
        keywords: 'interview thank you questions to ask confirm reschedule',
        path: JOBS_PATHS.applyTemplates,
        run: () => go(templatesPath({ family: 'interview' })),
      },
      {
        id: 'templates-offer',
        label: 'Negotiate or answer an offer',
        group: 'Action',
        detail: 'Templates',
        icon: Handshake,
        keywords: 'offer negotiate salary accept decline counter',
        path: JOBS_PATHS.applyTemplates,
        run: () => go(templatesPath({ family: 'offer' })),
      },
      ...(onOpenShortcuts
        ? [
            {
              id: 'shortcuts',
              label: 'Keyboard shortcuts',
              group: 'Action' as const,
              keys: '?',
              icon: Keyboard,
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
              icon: Globe,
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
        icon: SlidersHorizontal,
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
        icon: Kanban,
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
              icon: Compass,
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
              icon: PanelRight,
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
      const owner = entry.path ? jobsModuleForPath(entry.path) : null;
      return (!owner || readFlag(owner)) && matchesQuery(entry, query);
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
      className="jobs-app jobs-dialog-backdrop fixed inset-0 z-50 flex items-start justify-center p-3 pt-[10vh]"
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
        className="w-full max-w-xl overflow-hidden rounded-xl border border-edge bg-panel shadow-theme-xl outline-none"
      >
        <div className="flex items-center gap-2 border-b border-edge px-3 py-2">
          <Search className="h-4 w-4 shrink-0 text-ink3" aria-hidden />
          <h2 id={titleId} className="sr-only">
            Jobs quick switcher
          </h2>
          <input
            ref={inputRef}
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
            type="button"
            onClick={onClose}
            aria-label="Close quick switcher"
            className="grid size-7 place-items-center rounded-md text-ink3 transition hover:bg-panel2 hover:text-ink"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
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
                  className="px-2.5 pb-1 pt-2 text-[11px] font-medium text-ink3 first:pt-1"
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
                        <span className="max-w-[45%] shrink-0 truncate text-[11px] text-ink3">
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

        <div className="flex items-center gap-3 border-t border-edge bg-panel2/50 px-3 py-1.5 text-[11px] text-ink3">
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
              type="button"
              onClick={() => {
                onClose();
                onOpenShortcuts();
              }}
              className="ml-auto inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-ink2 transition hover:bg-panel2 hover:text-ink"
            >
              <Keyboard className="h-3 w-3" aria-hidden />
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
