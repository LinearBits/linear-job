import { useEffect, useMemo, useRef, useState } from 'react';
import { CommandIcon } from 'lucide-react';
import { useBodyScrollLock } from '@/lib/utils/useBodyScrollLock';
import type { ResumeCanvasCommand } from './canvasCommandHelpers';

interface ResumeCommandPaletteProps {
  commands: readonly ResumeCanvasCommand[];
  onClose: () => void;
}

export function ResumeCommandPalette({ commands, onClose }: ResumeCommandPaletteProps) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useBodyScrollLock(true);

  useEffect(() => {
    requestAnimationFrame(() => inputRef.current?.focus());
  }, []);

  const filteredCommands = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return normalized
      ? commands.filter((command) => command.label.toLowerCase().includes(normalized))
      : commands;
  }, [commands, query]);

  return (
    <div
      className="resume-command-palette"
      role="presentation"
      onMouseDown={(event) => {
        if (event.currentTarget === event.target) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Résumé editor commands"
        data-instant="true"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            onClose();
            return;
          }
          if (event.key !== 'Tab') return;
          const focusable = Array.from(
            dialogRef.current?.querySelectorAll<HTMLElement>('input, button:not(:disabled)') ?? [],
          );
          if (focusable.length === 0) return;
          const first = focusable[0]!;
          const last = focusable[focusable.length - 1]!;
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        }}
      >
        <label>
          <CommandIcon />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Type a command"
            aria-label="Search résumé editor commands"
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Escape') {
                event.stopPropagation();
                onClose();
              }
              if (event.key === 'Enter') {
                const first = filteredCommands.find((command) => command.enabled);
                if (!first) return;
                event.preventDefault();
                first.run();
                onClose();
              }
            }}
          />
          <kbd>esc</kbd>
        </label>
        <div>
          {filteredCommands.map((command) => (
            <button
              tabIndex={!command.enabled ? -1 : 0}
              key={command.id}
              type="button"
              disabled={!command.enabled}
              onClick={() => {
                command.run();
                onClose();
              }}
            >
              <span>{command.label}</span>
              {command.shortcut && <kbd>{command.shortcut}</kbd>}
            </button>
          ))}
          {filteredCommands.length === 0 && <p>No matching commands</p>}
        </div>
      </div>
    </div>
  );
}
