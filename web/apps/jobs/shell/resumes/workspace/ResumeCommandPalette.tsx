import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { CommandIcon, SearchIcon, type LucideIcon } from 'lucide-react';
import { Kbd, ResumeDialog } from './ResumeWorkspaceUi';
import { RESUME_SHORTCUTS } from './resumeShortcuts';

export interface ResumeCommand {
  id: string;
  group: string;
  label: string;
  icon: LucideIcon;
  keys?: readonly string[] | undefined;
  /** Extra words the search matches ("download", "word"). */
  keywords?: string | undefined;
  disabled?: boolean | undefined;
  hint?: string | undefined;
  run: () => void;
}

export function filterCommands(commands: readonly ResumeCommand[], query: string): ResumeCommand[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [...commands];
  return commands.filter((command) => {
    const haystack = `${command.label} ${command.group} ${command.keywords ?? ''}`.toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}

/**
 * Every résumé action in one searchable list (⌘/): exports, modes, panels,
 * sections, snapshots. Arrow keys move, Enter runs, Escape closes.
 */
export function ResumeCommandPalette({
  open,
  onClose,
  commands,
}: {
  open: boolean;
  onClose: () => void;
  commands: readonly ResumeCommand[];
}) {
  const titleId = useId();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const results = useMemo(() => filterCommands(commands, query), [commands, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActive(0);
    }
  }, [open]);

  useEffect(() => {
    setActive((index) => Math.min(index, Math.max(0, results.length - 1)));
  }, [results.length]);

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);

  const run = (command: ResumeCommand | undefined) => {
    if (!command || command.disabled) return;
    onClose();
    // Let the dialog unmount and hand focus back before the action moves it.
    window.requestAnimationFrame(() => command.run());
  };

  let lastGroup = '';
  return (
    <ResumeDialog
      open={open}
      onClose={onClose}
      labelledBy={titleId}
      instant
      className="max-w-xl"
      initialFocusRef={inputRef}
    >
      <div className="resume-palette">
        <h2 id={titleId} className="sr-only">
          Résumé actions
        </h2>
        <div className="resume-palette__search">
          <SearchIcon className="h-4 w-4 shrink-0" aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search actions — export, coach, jump to experience…"
            aria-label="Search résumé actions"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={results[active] ? `${listId}-${results[active]!.id}` : undefined}
            onKeyDown={(event) => {
              // Enter/arrows while an IME is composing belong to the IME, not the list.
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setActive((index) => (results.length ? (index + 1) % results.length : 0));
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                setActive((index) =>
                  results.length ? (index - 1 + results.length) % results.length : 0,
                );
              } else if (event.key === 'Enter') {
                event.preventDefault();
                run(results[active]);
              }
            }}
          />
          <Kbd keys={['Esc']} />
        </div>
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label="Actions"
          className="resume-palette__list"
        >
          {results.length === 0 ? (
            <li className="px-3 py-6 text-center text-xs text-ink3">No actions match “{query}”.</li>
          ) : (
            results.map((command, index) => {
              const showGroup = command.group !== lastGroup;
              lastGroup = command.group;
              const Icon = command.icon;
              return (
                <li key={command.id} role="presentation">
                  {showGroup ? (
                    <div className="resume-palette__group" aria-hidden>
                      {command.group}
                    </div>
                  ) : null}
                  <div
                    id={`${listId}-${command.id}`}
                    role="option"
                    data-index={index}
                    aria-selected={index === active}
                    aria-disabled={command.disabled || undefined}
                    title={command.hint}
                    className="resume-palette__item cursor-pointer"
                    onMouseMove={() => setActive(index)}
                    onClick={() => run(command)}
                  >
                    <Icon className="h-4 w-4" aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{command.label}</span>
                    {command.keys ? (
                      <span className="resume-palette__hint">
                        <Kbd keys={command.keys} />
                      </span>
                    ) : null}
                  </div>
                </li>
              );
            })
          )}
        </ul>
        <div className="resume-palette__foot" aria-hidden>
          <span className="inline-flex items-center gap-1">
            <Kbd keys={['↑', '↓']} /> move
          </span>
          <span className="inline-flex items-center gap-1">
            <Kbd keys={['↵']} /> run
          </span>
          <span className="ms-auto inline-flex items-center gap-1">
            <CommandIcon className="h-3 w-3" /> Résumé actions
          </span>
        </div>
      </div>
    </ResumeDialog>
  );
}

const SHEET_SHORTCUTS: readonly { label: string; keys: readonly string[] }[] = [
  ...RESUME_SHORTCUTS,
  { label: 'These shortcuts', keys: ['?'] },
  { label: 'Close a bar or dialog', keys: ['Esc'] },
];

export function ResumeShortcutSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const titleId = useId();
  return (
    <ResumeDialog open={open} onClose={onClose} labelledBy={titleId} className="max-w-xl">
      <div className="jobs-dialog__head">
        <div className="min-w-0 flex-1 self-center">
          <h2 id={titleId} className="text-[15px] font-semibold leading-6 text-ink">
            Keyboard shortcuts
          </h2>
          <p className="mt-0.5 text-[length:var(--fs-xs)] text-ink3">
            Work on a résumé without leaving the keyboard.
          </p>
        </div>
        <button
          tabIndex={0}
          type="button"
          onClick={onClose}
          className="resume-icon-button"
          aria-label="Close keyboard shortcuts"
        >
          <span aria-hidden>×</span>
        </button>
      </div>
      <dl className="resume-shortcuts">
        {SHEET_SHORTCUTS.map((shortcut) => (
          <div key={shortcut.label}>
            <dt>{shortcut.label}</dt>
            <dd>
              <Kbd keys={shortcut.keys} />
            </dd>
          </div>
        ))}
      </dl>
    </ResumeDialog>
  );
}
