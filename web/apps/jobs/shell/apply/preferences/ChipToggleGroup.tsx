import { CheckIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { APPLY_LABEL } from '../applyUi';

/** A row of on/off chips over a string list; none on means "any". */
export function ChipToggleGroup({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: string; label: string }[];
  value: string[];
  onChange: (next: string[]) => void;
}) {
  const labelId = `apply-prefs-${label.toLowerCase().replace(/\W+/g, '-')}`;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span id={labelId} className={APPLY_LABEL}>
        {label}
      </span>
      <div role="group" aria-labelledby={labelId} className="flex flex-wrap gap-1">
        {options.map((opt) => {
          const active = value.includes(opt.value);
          return (
            <button
              tabIndex={0}
              key={opt.value}
              type="button"
              aria-pressed={active}
              onClick={() =>
                onChange(active ? value.filter((v) => v !== opt.value) : [...value, opt.value])
              }
              className={cn(
                'inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-medium ring-1 ring-inset ring-[var(--jobs-hairline)] max-sm:h-10 max-sm:px-3 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]',
                active
                  ? 'bg-[var(--jobs-muted-fill)] text-ink'
                  : 'text-ink3 hover:bg-[var(--jobs-muted-fill)] hover:text-ink',
              )}
            >
              {active ? <CheckIcon className="size-3" aria-hidden /> : null}
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
