import { CheckIcon, PlusIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';

const CHIP =
  'inline-flex min-h-6 max-w-full items-center gap-1 rounded-full border px-2 text-xs leading-tight outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transition-none pointer-coarse:min-h-11 pointer-coarse:px-3';
const CHIP_OFF = 'border-edge bg-panel text-ink2 hover:border-border-control-hover hover:text-ink';
const CHIP_ON = 'border-accent bg-accent/12 font-medium text-ink';

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Ready answers under a field. One click fills it; the field stays free to type in. */
export function SuggestionChips({
  label,
  options,
  value,
  onPick,
  disabled = false,
  className,
}: {
  readonly label: string;
  readonly options: readonly string[];
  readonly value?: string | undefined;
  readonly onPick: (option: string) => void;
  readonly disabled?: boolean | undefined;
  readonly className?: string | undefined;
}) {
  if (options.length === 0) return null;
  return (
    <div role="group" aria-label={label} className={cn('flex flex-wrap gap-1', className)}>
      {options.map((option) => {
        const on = value !== undefined && same(option, value);
        return (
          <button
            tabIndex={0}
            key={option}
            type="button"
            disabled={disabled}
            aria-pressed={value === undefined ? undefined : on}
            onClick={() => onPick(option)}
            className={cn(CHIP, on ? CHIP_ON : CHIP_OFF)}
          >
            <span className="truncate">{option}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Ready answers for a comma-separated field. Each chip adds its item or takes it out. */
export function ListSuggestions({
  label,
  options,
  value,
  onChange,
  disabled = false,
  className,
}: {
  readonly label: string;
  readonly options: readonly string[];
  readonly value: string;
  readonly onChange: (next: string) => void;
  readonly disabled?: boolean | undefined;
  readonly className?: string | undefined;
}) {
  if (options.length === 0) return null;
  const items = value
    .split(/[,\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
  return (
    <div role="group" aria-label={label} className={cn('flex flex-wrap gap-1', className)}>
      {options.map((option) => {
        const on = items.some((item) => same(item, option));
        const next = on ? items.filter((item) => !same(item, option)) : [...items, option];
        const Icon = on ? CheckIcon : PlusIcon;
        return (
          <button
            tabIndex={0}
            key={option}
            type="button"
            disabled={disabled}
            aria-pressed={on}
            onClick={() => onChange(next.join(', '))}
            className={cn(CHIP, on ? CHIP_ON : CHIP_OFF)}
          >
            <Icon className="size-3 shrink-0" aria-hidden />
            <span className="truncate">{option}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Suggestions a text input offers while typing. Give the input `list={id}`. */
export function SuggestionList({
  id,
  options,
}: {
  readonly id: string;
  readonly options: readonly string[];
}) {
  return (
    <datalist id={id}>
      {options.map((option) => (
        <option key={option} value={option} />
      ))}
    </datalist>
  );
}
