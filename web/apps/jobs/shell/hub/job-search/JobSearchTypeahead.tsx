import { useEffect, useId, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Building2Icon, Loader2Icon, SearchIcon, SparklesIcon, XIcon } from 'lucide-react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { cn } from '@/lib/utils/cn';
import { useDebouncedValue } from '@jobs/hooks/useDebouncedValue';
import { filterRadarCompanies, loadCompanyRadar } from '@jobs/lib/radar/radarIndex';
import type { JobSearchSuggestion } from '@jobs/shell/jobs/data/jobsApi';

const MIN_QUERY_LEN = 2;
const DEBOUNCE_MS = 200;
const EMPTY_SUGGESTIONS: JobSearchSuggestion[] = [];

const KIND_LABEL: Readonly<Record<JobSearchSuggestion['kind'], string>> = {
  company: 'Company',
  title: 'Role',
  skill: 'Skill',
};

const KIND_ICON = { company: Building2Icon, title: SearchIcon, skill: SparklesIcon } as const;

/** Stable per-row key: the API can return the same label under two kinds. */
function suggestionKey(suggestion: JobSearchSuggestion): string {
  return `${suggestion.kind}:${suggestion.companySlug || suggestion.label}`;
}

/**
 * The job search box: free text, plus a typeahead of roles, companies and
 * skills from the live catalog. Enter with nothing highlighted searches the
 * typed text; picking a company hands back its slug so the caller can filter
 * exactly instead of running the name as free text.
 */
export function JobSearchTypeahead({
  value,
  onChange,
  onPick,
  onClear,
  inputRef,
  id,
  placeholder = 'Role, stack, or company',
  'aria-label': ariaLabel = 'Search tech jobs',
  inputClassName,
}: {
  value: string;
  onChange: (value: string) => void;
  onPick: (suggestion: JobSearchSuggestion) => void;
  onClear?: () => void;
  inputRef?: Ref<HTMLInputElement>;
  id?: string;
  placeholder?: string;
  'aria-label'?: string;
  inputClassName?: string;
}) {
  const { queryClient } = useAppRuntime();
  const listboxId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  // A pick writes its label back as the value; that echo must not reopen the list.
  const [picked, setPicked] = useState<string | null>(null);
  const query = useDebouncedValue(value.trim(), DEBOUNCE_MS);
  const typed = value.trim();
  // Inside a form (Home's hero) Enter submits; on the board results follow the text.
  const [submitsOnEnter, setSubmitsOnEnter] = useState(false);
  useEffect(() => {
    setSubmitsOnEnter(Boolean(rootRef.current?.closest('form')));
  }, []);

  const shouldFetch = query.length >= MIN_QUERY_LEN && query !== picked;
  const suggestionsQuery = useQuery(
    {
      queryKey: ['jobs', 'typeahead-radar', query],
      enabled: shouldFetch,
      queryFn: async () => {
        try {
          const dataset = await loadCompanyRadar();
          return filterRadarCompanies(dataset.companies, { query })
            .slice(0, 8)
            .map((c): JobSearchSuggestion => ({
              kind: 'company',
              label: c.n,
              companySlug: c.s,
            }));
        } catch {
          return EMPTY_SUGGESTIONS;
        }
      },
      retry: false,
    },
    queryClient,
  );

  const suggestions = shouldFetch
    ? (suggestionsQuery.data ?? EMPTY_SUGGESTIONS)
    : EMPTY_SUGGESTIONS;
  const settledFor = shouldFetch && suggestionsQuery.isFetched ? query : null;

  useEffect(() => {
    setHighlight(-1);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  const searchable = typed.length >= MIN_QUERY_LEN && picked !== typed;
  const loading = searchable && settledFor !== typed;
  const showList = open && searchable && settledFor === typed;

  const pick = (suggestion: JobSearchSuggestion) => {
    setPicked(suggestion.label.trim());
    setOpen(false);
    setHighlight(-1);
    onPick(suggestion);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setHighlight(-1);
      setPicked(null);
      if (value) onChange('');
      else event.currentTarget.blur();
      return;
    }
    // The results already follow the typed text, so Enter just puts the list away
    // (including one whose suggestions have not arrived yet).
    if (event.key === 'Enter' && !(highlight >= 0 && suggestions[highlight])) {
      setOpen(false);
      return;
    }
    if (!showList || suggestions.length === 0) {
      if (event.key === 'ArrowDown') setOpen(true);
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlight((index) => (index + 1) % suggestions.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlight((index) => (index <= 0 ? suggestions.length - 1 : index - 1));
    } else if (event.key === 'Enter' && highlight >= 0 && suggestions[highlight]) {
      event.preventDefault();
      pick(suggestions[highlight]);
    }
  };

  const activeOptionId = highlight >= 0 ? `${listboxId}-option-${highlight}` : undefined;

  return (
    <div ref={rootRef} className="relative min-w-0 flex-1">
      <SearchIcon
        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink3"
        aria-hidden
      />
      <input
        ref={inputRef}
        id={id}
        type="search"
        role="combobox"
        autoComplete="off"
        spellCheck={false}
        value={value}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-autocomplete="list"
        aria-expanded={showList}
        aria-controls={listboxId}
        aria-activedescendant={showList ? activeOptionId : undefined}
        onChange={(event) => {
          setPicked(null);
          onChange(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          setOpen(false);
          setHighlight(-1);
        }}
        onKeyDown={onKeyDown}
        className={cn(
          'h-10 w-full rounded-theme border border-edge bg-panel pl-9 pr-9 text-[length:var(--fs-sm)] text-ink outline-none transition placeholder:text-ink3 focus:border-accent/50 focus:ring-2 focus:ring-accent/25 [&::-webkit-search-cancel-button]:appearance-none',
          inputClassName,
        )}
      />
      {loading ? (
        <Loader2Icon
          className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-ink3 motion-reduce:animate-none"
          aria-hidden
        />
      ) : value && onClear ? (
        <button
          tabIndex={0}
          type="button"
          onClick={onClear}
          aria-label="Clear search"
          className="absolute right-2 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-full text-ink3 transition hover:bg-panel2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/45"
        >
          <XIcon className="h-3.5 w-3.5" aria-hidden />
        </button>
      ) : null}
      <ul
        id={listboxId}
        role="listbox"
        aria-label="Search suggestions"
        hidden={!showList}
        className="absolute left-0 top-[calc(100%+4px)] z-30 max-h-72 w-full overflow-auto rounded-theme border border-edge bg-panel py-1 shadow-theme-lg"
      >
        {suggestions.map((suggestion, index) => {
          const Icon = KIND_ICON[suggestion.kind];
          const active = index === highlight;
          return (
            <li
              key={suggestionKey(suggestion)}
              id={`${listboxId}-option-${index}`}
              role="option"
              aria-selected={active}
              onPointerEnter={() => setHighlight(index)}
              onPointerDown={(event) => {
                // Keep focus in the input; pick before blur closes the list.
                event.preventDefault();
                pick(suggestion);
              }}
              className={cn(
                'flex cursor-pointer items-center gap-2.5 px-3 py-2',
                active
                  ? 'bg-[var(--jobs-muted-fill,var(--surface-2))] text-ink'
                  : 'text-ink hover:bg-panel2',
              )}
            >
              <Icon
                className={cn('h-3.5 w-3.5 shrink-0', active ? 'text-ink2' : 'text-ink3')}
                aria-hidden
              />
              <span className="min-w-0 flex-1 truncate text-[length:var(--fs-sm)] font-medium">
                {suggestion.label}
              </span>
              <span className="shrink-0 text-[length:var(--fs-xs)] text-ink3">
                {KIND_LABEL[suggestion.kind]}
              </span>
            </li>
          );
        })}
        {suggestions.length === 0 ? (
          <li role="presentation" className="px-3 py-2 text-[length:var(--fs-xs)] text-ink3">
            {submitsOnEnter
              ? `No suggestions — press Enter to search “${typed}”.`
              : `No suggestions for “${typed}” — the results already match it.`}
          </li>
        ) : null}
      </ul>
    </div>
  );
}
