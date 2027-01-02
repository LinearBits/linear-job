import { useEffect, useId, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { KeyboardIcon } from 'lucide-react';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { JobsSheet, JobsSheetCancel } from '@jobs/shell/components/JobsSheet';
import { anyJobsPopoverOpen } from '@jobs/shell/hub/job-search/FilterDropdown';
import { RESUME_SHORTCUTS } from '@jobs/shell/resumes/workspace/resumeShortcuts';
import { isTypingTarget } from '@jobs/lib/dom/typingTarget';

const IS_MAC =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);

interface JobsShortcut {
  label: string;
  chords: readonly (readonly string[])[];
  join?: 'or' | '/';
}

export interface JobsShortcutGroup {
  id: string;
  title: string;
  matches?: (pathname: string) => boolean;
  shortcuts: readonly JobsShortcut[];
}

const under = (base: string) => (pathname: string) =>
  pathname === base || pathname.startsWith(`${base}/`);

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
    id: 'job',
    title: 'Job details',
    matches: under(JOBS_PATHS.search),
    shortcuts: [
      { label: 'Previous job', chords: [['←'], ['k']] },
      { label: 'Next job', chords: [['→'], ['j']] },
      { label: 'Save the job', chords: [['s']] },
      { label: 'Not interested', chords: [['h']] },
      { label: 'This dialog’s shortcuts', chords: [['?']] },
    ],
  },
  {
    id: 'ai-apply',
    title: 'AI Apply',
    matches: under(JOBS_PATHS.applyAI),
    shortcuts: [
      { label: 'Next / previous run in the queue', chords: [['j'], ['k']], join: '/' },
      { label: 'Select or deselect the focused run', chords: [['x']] },
      { label: 'Switch between Queue and Companies', chords: [['d']] },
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

function chordLabel(chord: readonly string[]): string {
  return chord.map(keyCap).join('+');
}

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
 * Every Jobs keyboard shortcut, grouped by page, as an ERP-style `JobsSheet`
 * (mirroring `ErpShortcutsSheet`). `?` opens it from anywhere in Jobs.
 */
export function JobsShortcutsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { pathname } = useLocation();
  const baseId = useId();
  if (!open) return null;
  const groups = orderShortcutGroups(pathname);

  return (
    <JobsSheet
      open
      size="lg"
      expandable={false}
      title="Keyboard shortcuts"
      subtitle="Press ? anywhere in Jobs outside a text field."
      icon={KeyboardIcon}
      closeLabel="Close keyboard shortcuts"
      onClose={onClose}
      footer={<JobsSheetCancel>Close</JobsSheetCancel>}
    >
      <div className="grid gap-x-6 gap-y-5 @lg:grid-cols-2">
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
            <dl className="flex flex-col rounded-lg border border-edge bg-panel px-3">
              {group.shortcuts.map((shortcut) => (
                <div
                  key={shortcut.label}
                  className="flex min-h-8 items-center justify-between gap-3 border-b border-border-muted py-1.5 last:border-b-0"
                >
                  <dt className="min-w-0 text-[length:var(--fs-xs)] text-ink2">{shortcut.label}</dt>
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
      </div>
    </JobsSheet>
  );
}

export function useJobsShortcutsHotkey(onOpen: () => void): void {
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key !== '?' || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target) || isTypingTarget(document.activeElement)) return;
      if (document.querySelector('[aria-modal="true"]') || nativeModalOpen()) return;
      if (anyJobsPopoverOpen()) return;
      event.preventDefault();
      onOpenRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
