import { useEffect, useId, useState } from 'react';
import { CheckIcon, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { resolveFacetCount } from './facetCounts';
import { normalizeSalaryBound } from './jobsFilterConstants';

export const SELECT_CLASS =
  'h-9 w-full rounded-lg border border-edge bg-panel px-2.5 text-[length:var(--fs-xs)] text-ink transition placeholder:text-ink3 hover:border-edge2 focus:border-edge2 focus:outline-none focus:ring-2 focus:ring-[var(--jh-glow)]';

const ROW_OPTION =
  'grid min-h-8 w-full grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-2 rounded-md px-2 text-left text-[length:var(--fs-sm)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]';

const PILL_OPTION =
  'inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[length:var(--fs-xs)] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]';

/** A typed salary bound: blank clears it, a negative number is not a salary. */
export function salaryBound(raw: string, previous: number | null): number | null {
  if (raw === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? normalizeSalaryBound(value) : previous;
}

export function FilterSection({
  label,
  icon: Icon,
  children,
  className,
}: {
  label: string;
  icon: LucideIcon;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col gap-2 py-3', className)}>
      <span className="flex items-center gap-1.5 text-[length:var(--fs-sm)] font-medium text-ink">
        <Icon className="h-3.5 w-3.5 shrink-0 text-ink3" aria-hidden />
        {label}
      </span>
      {children}
    </div>
  );
}

/** A group heading in the All filters sheet. */
export function FilterGroup({ title }: { title: string }) {
  return (
    <h3 className="-mx-4 mt-3 border-t border-[var(--jobs-hairline)] px-4 pt-3 text-[length:var(--fs-xs)] font-medium text-ink3 first:mt-0 first:border-t-0 first:pt-0">
      {title}
    </h3>
  );
}

function FacetCountBadge({ count, selected }: { count: number | undefined; selected: boolean }) {
  if (count == null) return null;
  if (count <= 0 && !selected) return null;
  return (
    <span
      aria-label={`${count.toLocaleString()} matching jobs`}
      className={cn(
        'min-w-[1.75rem] shrink-0 justify-self-end text-right text-[length:var(--fs-xs)] tabular-nums',
        selected ? 'text-ink2' : 'text-ink3',
      )}
    >
      {count.toLocaleString()}
    </span>
  );
}

function optionTone(selected: boolean, kind: 'row' | 'pill') {
  if (kind === 'row') {
    return selected
      ? 'bg-[var(--jobs-muted-fill)] font-medium text-ink'
      : 'text-ink2 hover:bg-[var(--jobs-muted-fill)] hover:text-ink';
  }
  return selected
    ? 'border-[color-mix(in_srgb,var(--text)_30%,var(--border))] bg-[var(--jobs-muted-fill)] text-ink'
    : 'border-edge bg-panel text-ink2 hover:border-edge2 hover:text-ink';
}

function OptionMark({ selected, radio = false }: { selected: boolean; radio?: boolean }) {
  return (
    <span
      className={cn(
        'grid size-4 shrink-0 place-items-center border transition',
        radio ? 'rounded-full' : 'rounded',
        selected
          ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-contrast,#fff)]'
          : 'border-edge bg-panel',
      )}
      aria-hidden
    >
      {selected &&
        (radio ? (
          <span className="size-1.5 rounded-full bg-current" />
        ) : (
          <CheckIcon className="size-3" strokeWidth={3} />
        ))}
    </span>
  );
}

export function OptionPills<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  counts,
  orientation = 'horizontal',
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  ariaLabel: string;
  counts?: Record<string, number> | undefined;
  orientation?: 'horizontal' | 'vertical';
}) {
  const vertical = orientation === 'vertical';
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn(vertical ? 'flex flex-col gap-0.5' : 'flex flex-wrap gap-1.5')}
    >
      {options.map((opt) => {
        const selected = value === opt.value;
        const count = opt.value ? resolveFacetCount(counts, opt.value) : undefined;
        return (
          <button
            tabIndex={0}
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            aria-pressed={selected}
            className={cn(
              vertical ? ROW_OPTION : PILL_OPTION,
              optionTone(selected, vertical ? 'row' : 'pill'),
            )}
          >
            {vertical ? <OptionMark selected={selected} radio /> : null}
            <span className={cn(vertical && 'min-w-0 truncate')}>{opt.label}</span>
            {opt.value !== '' ? (
              <FacetCountBadge count={count} selected={selected} />
            ) : vertical ? (
              <span />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

function parseList(value: string): string[] {
  return Array.from(
    new Set(
      value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  );
}

export function DelimitedFilterInput({
  values,
  onChange,
  placeholder,
  ariaLabel,
}: {
  values: string[];
  onChange: (values: string[]) => void;
  placeholder: string;
  ariaLabel: string;
}) {
  const normalized = values.join(', ');
  const [draft, setDraft] = useState(normalized);

  useEffect(() => setDraft(normalized), [normalized]);

  const commit = () => {
    const next = parseList(draft);
    setDraft(next.join(', '));
    if (next.join('\0') !== values.join('\0')) onChange(next);
  };

  return (
    <input
      type="text"
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        commit();
      }}
      placeholder={placeholder}
      aria-label={ariaLabel}
      className={SELECT_CLASS}
    />
  );
}

export function MultiOptionPills({
  values,
  options,
  onChange,
  ariaLabel,
  getLabel = (option) => option,
  counts,
  visibleLimit = 6,
}: {
  values: string[];
  options: string[];
  onChange: (values: string[]) => void;
  ariaLabel: string;
  getLabel?: (option: string) => string;
  counts?: Record<string, number> | undefined;
  visibleLimit?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const optionsId = useId();
  if (options.length === 0) {
    return <span className="text-[length:var(--fs-xs)] text-ink3">No facets yet</span>;
  }
  const prioritizedOptions = [
    ...options.filter((option) => values.includes(option)),
    ...options.filter((option) => !values.includes(option)),
  ];
  const visibleOptions = expanded ? prioritizedOptions : prioritizedOptions.slice(0, visibleLimit);
  const remaining = options.length - visibleOptions.length;
  const canToggle = prioritizedOptions.length > visibleLimit;
  return (
    <div className="flex flex-wrap gap-1.5">
      <div id={optionsId} role="group" aria-label={ariaLabel} className="contents">
        {visibleOptions.map((option) => {
          const selected = values.includes(option);
          const count = resolveFacetCount(counts, option);
          return (
            <button
              tabIndex={0}
              key={option}
              type="button"
              aria-pressed={selected}
              onClick={() =>
                onChange(
                  selected ? values.filter((value) => value !== option) : [...values, option],
                )
              }
              className={cn(PILL_OPTION, optionTone(selected, 'pill'))}
            >
              {selected ? <CheckIcon className="h-3 w-3" strokeWidth={3} aria-hidden /> : null}
              {getLabel(option)}
              <FacetCountBadge count={count} selected={selected} />
            </button>
          );
        })}
      </div>
      {canToggle && (
        <button
          tabIndex={0}
          type="button"
          aria-controls={optionsId}
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
          className="h-7 rounded-md px-2.5 text-[length:var(--fs-xs)] font-medium text-ink2 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
        >
          {expanded ? 'Show less' : `Show ${remaining} more`}
        </button>
      )}
    </div>
  );
}

/** Exported for unit tests of facet count badges. */
export function SingleFacetList<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  getLabel = (option) => option,
  counts,
  visibleLimit = 6,
}: {
  value: T;
  options: T[];
  onChange: (value: T) => void;
  ariaLabel: string;
  getLabel?: (option: T) => string;
  counts?: Record<string, number> | undefined;
  visibleLimit?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const optionsId = useId();
  const prioritizedOptions =
    value && options.includes(value)
      ? [value, ...options.filter((option) => option !== value)]
      : options;
  const visibleOptions = expanded ? prioritizedOptions : prioritizedOptions.slice(0, visibleLimit);
  const remaining = options.length - visibleOptions.length;
  const canToggle = prioritizedOptions.length > visibleLimit;

  if (options.length === 0) {
    return <span className="text-[length:var(--fs-xs)] text-ink3">No facets yet</span>;
  }

  return (
    <div className="flex flex-col gap-0.5">
      <div id={optionsId} role="group" aria-label={ariaLabel} className="flex flex-col gap-0.5">
        {visibleOptions.map((option) => {
          const selected = value === option;
          const count = resolveFacetCount(counts, option);
          return (
            <button
              tabIndex={0}
              key={option}
              type="button"
              aria-pressed={selected}
              aria-label={
                count != null
                  ? `${getLabel(option)}, ${count.toLocaleString()} matching jobs`
                  : getLabel(option)
              }
              onClick={() => onChange(selected ? ('' as T) : option)}
              title={getLabel(option)}
              className={cn(ROW_OPTION, optionTone(selected, 'row'))}
            >
              <OptionMark selected={selected} />
              <span className="min-w-0 truncate pr-1">{getLabel(option)}</span>
              <FacetCountBadge count={count} selected={selected} />
            </button>
          );
        })}
      </div>
      {canToggle && (
        <button
          tabIndex={0}
          type="button"
          aria-controls={optionsId}
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
          className="mt-1 self-start rounded-md px-2 py-0.5 text-[length:var(--fs-xs)] font-medium text-ink2 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
        >
          {expanded ? 'Show less' : `Show ${remaining} more`}
        </button>
      )}
    </div>
  );
}
