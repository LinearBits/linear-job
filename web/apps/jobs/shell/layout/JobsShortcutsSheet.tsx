import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { KeyboardIcon, XIcon } from 'lucide-react';
import { ShadowScrollArea } from '@linearbits/sdk/ui';
import { useFocusTrap } from '@/lib/utils/useFocusTrap';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { anyJobsPopoverOpen } from '@jobs/shell/hub/job-search/FilterDropdown';
import { RESUME_SHORTCUTS } from '@jobs/shell/resumes/workspace/resumeShortcuts';
import { isTypingTarget } from '@jobs/lib/dom/typingTarget';

const IS_MAC =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);

/** One binding: its chords (each a list of keys), read as alternatives or a pair. */
interface JobsShortcut {
  label: string;
  /** Keys are spelled `Mod`, `Shift`, `Alt`, or the key's own name. */
  chords: readonly (readonly string[])[];
  /** `or`: any chord does it (j or ↓). `/`: the chords are a pair (previous / next). */
  join?: 'or' | '/';
}

export interface JobsShortcutGroup {
  id: string;
  title: string;
  /** The page(s) these keys work on; the group under the current path is listed first. */
  matches?: (pathname: string) => boolean;
  shortcuts: readonly JobsShortcut[];
}

const under = (base: string) => (pathname: string) =>
  pathname === base || pathname.startsWith(`${base}/`);

/**
 * Every key binding in Jobs, grouped by the page that owns it. Each entry
 * mirrors a real listener (JobsBoard, JobDetailDrawer, ApplicationsPage,
 * ApplicationCard, ReviewDeck, AIApplyDeckView, useResumeShortcuts,
 * EmployerWorkspace/EmployerCandidates); change both together.
 */
const JOBS_SHORTCUT_GROUPS: readonly JobsShortcutGroup[] = [
  {
    id: 'global',
    title: 'Everywhere in Jobs',
    shortcuts: [
      { label: 'Keyboard shortcuts', chords: [['?']] },
      { label: 'Quick jump to a page or action', chords: [['Alt', 'J']] },
      { label: 'Move between header pages (with one focused)', chords: [['←'], ['→']], join: '/' },
      { label: 'Close a dialog, menu or popover', chords: [['Esc']] },
    ],
  },
  {
    id: 'search',
    title: 'Find jobs',
    matches: under(JOBS_PATHS.search),
    shortcuts: [
      { label: 'Focus the search box', chords: [['/']] },
      { label: 'Next job', chords: [['j'], ['↓']] },
      { label: 'Previous job', chords: [['k'], ['↑']] },
      { label: 'Open the focused job', chords: [['Enter']] },
      { label: 'Save or unsave the focused job', chords: [['s']] },
      { label: 'Add the focused job to compare', chords: [['c']] },
      { label: 'Hide the focused job', chords: [['h']] },
      { label: 'Preview pane (wide screens)', chords: [['p']] },
      { label: 'Close compare or clear the selection', chords: [['Esc']] },
    ],
  },
  {
    id: 'job',
    title: 'Job details',
    matches: under(JOBS_PATHS.search),
    shortcuts: [
      { label: 'Previous job', chords: [['←'], ['k']] },
      { label: 'Next job', chords: [['→'], ['j']] },
      { label: 'Save the job', chords: [['s']] },
      { label: 'Hide the job', chords: [['h']] },
      { label: 'This dialog’s shortcuts', chords: [['?']] },
    ],
  },
  {
    id: 'ai-apply',
    title: 'AI Apply',
    matches: under(JOBS_PATHS.applyAI),
    shortcuts: [
      { label: 'Approve the top match', chords: [['→']] },
      { label: 'Decline the top match', chords: [['←']] },
      { label: 'Skip it for later', chords: [['s']] },
      { label: 'Open the top match', chords: [['Enter'], ['o']] },
      { label: 'Previous / next run (Apply)', chords: [['←'], ['→']], join: '/' },
    ],
  },
  {
    id: 'pipeline',
    title: 'Pipeline',
    matches: (pathname) =>
      pathname === JOBS_PATHS.pipeline || pathname === `${JOBS_PATHS.pipeline}/`,
    shortcuts: [
      { label: 'Focus the filter', chords: [['/']] },
      { label: 'Next / previous card or row', chords: [['j'], ['k']], join: '/' },
      { label: 'Next / previous application (details open)', chords: [['j'], ['k']], join: '/' },
      {
        label: 'Move the focused card a stage',
        chords: [
          ['Shift', '←'],
          ['Shift', '→'],
        ],
        join: '/',
      },
    ],
  },
  {
    id: 'resume',
    title: 'Résumé studio',
    matches: under(JOBS_PATHS.resumes),
    shortcuts: RESUME_SHORTCUTS.map((shortcut) => ({
      label: shortcut.label,
      chords: [shortcut.keys],
    })),
  },
  {
    id: 'employer',
    title: 'Hiring',
    matches: under(JOBS_PATHS.employer),
    shortcuts: [
      { label: 'Command menu', chords: [['Mod', 'K']] },
      { label: 'Next / previous candidate', chords: [['j'], ['k']], join: '/' },
      { label: 'Open the focused candidate', chords: [['Enter']] },
    ],
  },
];

function keyCap(key: string): string {
  if (key === 'Mod') return IS_MAC ? '⌘' : 'Ctrl';
  if (key === 'Shift') return '⇧';
  if (key === 'Alt') return IS_MAC ? '⌥' : 'Alt';
  return key;
}

/** How a chord reads aloud: "Ctrl+Shift+E", "⌘+/". */
function chordLabel(chord: readonly string[]): string {
  return chord.map(keyCap).join('+');
}

/** Groups for `pathname`: the page's own first, then the rest in their usual order. */
export function orderShortcutGroups(pathname: string): {
  group: JobsShortcutGroup;
  current: boolean;
}[] {
  const tagged = JOBS_SHORTCUT_GROUPS.map((group) => ({
    group,
    current: group.matches?.(pathname) ?? false,
  }));
  return [...tagged.filter((item) => item.current), ...tagged.filter((item) => !item.current)];
}

/**
 * A modal `<dialog>` (the phone nav drawer, the dock drawer) sits in the top
 * layer: a sheet opened under it would land behind it, inert.
 */
function nativeModalOpen(): boolean {
  try {
    return document.querySelector('dialog:modal') !== null;
  } catch {
    return document.querySelector('dialog[open]') !== null;
  }
}

function Chord({ chord }: { chord: readonly string[] }) {
  return (
    <span className="inline-flex items-center gap-0.5">
      {chord.map((key, index) => (
        <kbd key={`${key}-${index}`} aria-hidden className="jobs-kbd">
          {keyCap(key)}
        </kbd>
      ))}
      <span className="sr-only">{chordLabel(chord)}</span>
    </span>
  );
}

/**
 * Every Jobs keyboard shortcut, grouped by page, as a modal sheet: `?` opens
 * it from anywhere in Jobs (outside a text field), as does "Keyboard
 * shortcuts" in the top bar's menu. Escape closes it; focus goes back.
 */
export function JobsShortcutsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { pathname } = useLocation();
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const baseId = useId();

  useFocusTrap(open, panelRef, { onEscape: onClose, initialFocusSelector: '[data-autofocus]' });

  if (!open) return null;
  const groups = orderShortcutGroups(pathname);

  return createPortal(
    <div
      data-hue="indigo"
      className="jobs-app jobs-dialog-backdrop fixed inset-0 z-50 flex items-start justify-center p-3 pt-[8vh]"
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
        className="flex max-h-[84dvh] w-full max-w-3xl flex-col overflow-hidden rounded-[var(--radius)] border border-border-default bg-surface-100 shadow-theme-xl outline-none"
      >
        <div className="flex items-center gap-2 border-b border-border-default bg-surface-75 px-4 py-2.5">
          <span
            aria-hidden
            className="grid size-7 shrink-0 place-items-center rounded-[var(--radius)] border border-border-default bg-surface-100 text-foreground-light"
          >
            <KeyboardIcon className="h-3.5 w-3.5" />
          </span>
          <h2
            id={titleId}
            className="min-w-0 flex-1 truncate text-[length:var(--fs-sm)] font-semibold text-ink"
          >
            Keyboard shortcuts
          </h2>
          <span className="hidden text-[length:var(--fs-2xs)] text-ink3 sm:inline">
            Press <kbd className="jobs-kbd">?</kbd> anywhere in Jobs
          </span>
          <button
            tabIndex={0}
            type="button"
            data-autofocus
            onClick={onClose}
            aria-label="Close keyboard shortcuts"
            className="grid size-7 shrink-0 place-items-center rounded-[var(--radius)] text-ink3 transition hover:bg-panel2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
          >
            <XIcon className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
        <ShadowScrollArea
          className="min-h-0 flex-1"
          viewportClassName="grid gap-x-6 gap-y-4 p-4 sm:grid-cols-2"
        >
          {groups.map(({ group, current }) => (
            <section
              key={group.id}
              aria-labelledby={`${baseId}-${group.id}`}
              className="flex min-w-0 flex-col gap-1.5"
            >
              <h3
                id={`${baseId}-${group.id}`}
                className="heading-meta flex items-center gap-2 text-foreground-lighter"
              >
                {group.title}
                {current ? (
                  <span className="jobs-pill h-[1.125rem] px-1.5 font-sans normal-case tracking-normal">
                    This page
                  </span>
                ) : null}
              </h3>
              <dl className="flex flex-col">
                {group.shortcuts.map((shortcut) => (
                  <div
                    key={shortcut.label}
                    className="flex min-h-7 items-center justify-between gap-3 border-b border-border-muted py-1 last:border-b-0"
                  >
                    <dt className="min-w-0 text-[length:var(--fs-xs)] text-ink2">
                      {shortcut.label}
                    </dt>
                    <dd className="flex shrink-0 items-center gap-1 text-[length:var(--fs-2xs)] text-ink3">
                      {shortcut.chords.map((chord, index) => (
                        <span key={chord.join('+')} className="inline-flex items-center gap-1">
                          {index > 0 ? <span>{shortcut.join === '/' ? '/' : 'or'}</span> : null}
                          <Chord chord={chord} />
                        </span>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </ShadowScrollArea>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Opens the sheet on `?` (Shift+/) anywhere in Jobs — not while typing in a
 * field, and not over an open modal or popover, whose own keys win (the job
 * details dialog has its own `?`).
 */
export function useJobsShortcutsHotkey(onOpen: () => void): void {
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key !== '?' || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target) || isTypingTarget(document.activeElement)) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]') || nativeModalOpen()) return;
      if (anyJobsPopoverOpen()) return;
      event.preventDefault();
      onOpenRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
