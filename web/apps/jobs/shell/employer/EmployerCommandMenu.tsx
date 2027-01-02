import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  BriefcaseBusinessIcon,
  CornerDownLeftIcon,
  InboxIcon,
  LayoutDashboardIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  UserRoundIcon,
  UsersIcon,
  XIcon,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { cn } from '@/lib/utils/cn';
import { useBodyScrollLock } from '@/lib/utils/useBodyScrollLock';
import { useFocusTrap } from '@/lib/utils/useFocusTrap';
import type { JobsHue } from '@jobs/design/jobsHue';
import type { EmployerWorkspaceRoute } from './types';

export function EmployerCommandMenu({
  open,
  organizationName,
  onOpenChange,
  onRouteChange,
  onPostRole,
  onWorkspaceChange,
}: {
  open: boolean;
  organizationName: string;
  onOpenChange: (open: boolean) => void;
  onRouteChange: (route: EmployerWorkspaceRoute) => void;
  /** Opens a blank role in the editor: the workspace's one primary action. */
  onPostRole?: (() => void) | undefined;
  onWorkspaceChange?: ((workspace: 'candidate' | 'employer') => void) | undefined;
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const dialogRef = useRef<HTMLElement>(null);
  const optionId = useId();
  const commands = useMemo(
    () => [
      {
        id: 'dashboard',
        hue: 'orange' as JobsHue,
        label: 'Hiring overview',
        detail: organizationName,
        icon: LayoutDashboardIcon,
        run: () => onRouteChange('dashboard'),
      },
      {
        id: 'jobs',
        hue: 'amber' as JobsHue,
        label: 'Manage roles',
        detail: 'Draft, publish and close tech roles',
        icon: BriefcaseBusinessIcon,
        run: () => onRouteChange('jobs'),
      },
      ...(onPostRole
        ? [
            {
              id: 'post-role',
              hue: 'amber' as JobsHue,
              label: 'Post a role',
              detail: 'Start a new tech role draft',
              icon: PlusIcon,
              run: onPostRole,
            },
          ]
        : []),
      {
        id: 'candidates',
        hue: 'sky' as JobsHue,
        label: 'Review candidates',
        detail: 'Search, compare, assign, and move applicants',
        icon: UsersIcon,
        run: () => onRouteChange('candidates'),
      },
      {
        id: 'inbox',
        hue: 'violet' as JobsHue,
        label: 'Open team inbox',
        detail: 'Read and reply to candidate conversations',
        icon: InboxIcon,
        run: () => onRouteChange('inbox'),
      },
      {
        id: 'settings',
        hue: 'teal' as JobsHue,
        label: 'Hiring settings',
        detail: 'Company, team, verification and notifications',
        icon: SettingsIcon,
        run: () => onRouteChange('settings'),
      },
      ...(onWorkspaceChange
        ? [
            {
              id: 'candidate',
              hue: 'indigo' as JobsHue,
              label: 'Back to job search',
              detail: 'Your own job search, tracker and résumés',
              icon: UserRoundIcon,
              run: () => onWorkspaceChange('candidate'),
            },
          ]
        : []),
    ],
    [onPostRole, onRouteChange, onWorkspaceChange, organizationName],
  );
  const visibleCommands = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return commands;
    return commands.filter(({ label, detail }) =>
      `${label} ${detail}`.toLowerCase().includes(normalized),
    );
  }, [commands, query]);
  const active = visibleCommands.length ? Math.min(activeIndex, visibleCommands.length - 1) : -1;

  useFocusTrap(open, dialogRef, {
    onEscape: () => onOpenChange(false),
    initialFocusSelector: 'input',
  });
  useBodyScrollLock(open);

  useEffect(() => {
    if (open) return;
    setQuery('');
    setActiveIndex(0);
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (active < 0) return;
    document.getElementById(`${optionId}-${active}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [active, optionId]);

  function runCommand(command: (typeof visibleCommands)[number] | undefined) {
    if (!command) return;
    command.run();
    onOpenChange(false);
  }

  if (!open) return null;

  return (
    <div
      className="jobs-dialog-backdrop fixed inset-0 z-[70] flex items-start justify-center px-3 pt-[12vh]"
      onMouseDown={(event) => {
        if (event.currentTarget === event.target) onOpenChange(false);
      }}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="employer-command-title"
        data-hue="orange"
        data-instant="true"
        className="jobs-dialog w-full max-w-xl overflow-hidden"
      >
        <header className="jobs-dialog__head items-center py-2.5">
          <SearchIcon className="size-4 shrink-0 text-ink3" aria-hidden />
          <label className="min-w-0 flex-1">
            <span id="employer-command-title" className="sr-only">
              Employer quick switcher
            </span>
            <input
              id="employer-command-search"
              name="employerCommandSearch"
              className="h-9 w-full bg-transparent text-[15px] text-ink outline-none placeholder:text-ink3"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-controls={`${optionId}-list`}
              aria-activedescendant={active >= 0 ? `${optionId}-${active}` : undefined}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  event.preventDefault();
                  const count = visibleCommands.length;
                  if (!count) return;
                  const step = event.key === 'ArrowDown' ? 1 : -1;
                  setActiveIndex((Math.max(0, active) + step + count) % count);
                  return;
                }
                if (event.key !== 'Enter' || active < 0) return;
                event.preventDefault();
                runCommand(visibleCommands[active]);
              }}
              placeholder="Jump to a section or action…"
            />
          </label>
          <Button
            size="icon"
            variant="quiet"
            aria-label="Close quick switcher"
            onClick={() => onOpenChange(false)}
          >
            <XIcon className="size-4" aria-hidden />
          </Button>
        </header>
        <div id={`${optionId}-list`} className="grid max-h-[55vh] gap-0.5 overflow-y-auto p-2">
          {visibleCommands.length ? (
            visibleCommands.map((command, index) => {
              const { id, label, detail, icon: CmdIcon } = command;
              const isActive = index === active;
              return (
                <button
                  tabIndex={0}
                  key={id}
                  id={`${optionId}-${index}`}
                  type="button"
                  data-active={isActive || undefined}
                  data-selected={isActive || undefined}
                  onClick={() => runCommand(command)}
                  onMouseMove={() => {
                    if (!isActive) setActiveIndex(index);
                  }}
                  className={cn(
                    'jobs-row group flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent',
                  )}
                >
                  <CmdIcon
                    className={cn('size-4 shrink-0', isActive ? 'text-ink' : 'text-ink3')}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-ink">{label}</span>
                    <span className="mt-0.5 block truncate text-xs text-ink3">{detail}</span>
                  </span>
                  <CornerDownLeftIcon
                    className={cn(
                      'size-3.5 shrink-0 text-ink3 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100',
                      isActive && 'opacity-100',
                    )}
                    aria-hidden
                  />
                </button>
              );
            })
          ) : (
            <p className="px-2.5 py-6 text-center text-[length:var(--fs-xs)] text-ink3">
              Nothing matches that.
            </p>
          )}
        </div>
        <footer className="flex items-center justify-between gap-2 border-t border-[var(--jobs-hairline)] px-4 py-2 text-[length:var(--fs-xs)] text-ink3">
          <span className="flex items-center gap-1.5">
            <kbd className="jobs-kbd">↑</kbd>
            <kbd className="jobs-kbd">↓</kbd>
            move
            <kbd className="jobs-kbd ml-1.5">↵</kbd>
            opens
          </span>
          <span className="flex items-center gap-1.5">
            <kbd className="jobs-kbd">Esc</kbd>
            closes
          </span>
        </footer>
      </section>
    </div>
  );
}
