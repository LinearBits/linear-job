import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2Icon, MapPinIcon } from 'lucide-react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { cn } from '@/lib/utils/cn';
import { searchLocations, type LocationSuggestion, type NearbyPlace } from './nearbyLocation';

const DEBOUNCE_MS = 220;
const MIN_QUERY_LEN = 2;
const EMPTY_LOCATIONS: LocationSuggestion[] = [];

function sleepWithSignal(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export interface LocationAutocompleteProps {
  value: string;
  onChange: (value: string) => void;
  /** Choosing a suggestion — prefer this over free-text so lat/lng can drive radius search. */
  onSelectPlace: (place: NearbyPlace) => void;
  placeholder?: string;
  'aria-label'?: string;
  className?: string;
  inputClassName?: string;
  /** Hide the leading MapPin icon (caller already renders one). */
  hideIcon?: boolean;
  id?: string;
}

export function LocationAutocomplete({
  value,
  onChange,
  onSelectPlace,
  placeholder = 'City, state, country, or remote…',
  'aria-label': ariaLabel = 'Filter by location',
  className,
  inputClassName,
  hideIcon = false,
  id,
}: LocationAutocompleteProps) {
  const { queryClient } = useAppRuntime();
  const listboxId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  // Suggestions are fetched only while the field has focus, so a location
  // restored from the URL never pops a list open over the page on load.
  const [focused, setFocused] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  // Picking a suggestion updates `value`, which would re-run the fetch and
  // reopen the list ~220ms after selection. Remember what was picked so that one
  // echo is skipped; any further edit diverges and clears it.
  const [picked, setPicked] = useState<{ from: string; to: string } | null>(null);

  const q = value.trim();
  const isPickedEcho = picked !== null && (q === picked.from || q === picked.to);
  const shouldFetch = focused && !isPickedEcho && q.length >= MIN_QUERY_LEN;

  useEffect(() => {
    if (picked !== null && q !== picked.from && q !== picked.to) {
      setPicked(null);
    }
  }, [picked, q]);

  const locationsQuery = useQuery(
    {
      queryKey: ['jobs', 'location-autocomplete', q],
      enabled: shouldFetch,
      queryFn: async ({ signal }) => {
        await sleepWithSignal(DEBOUNCE_MS, signal);
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        return searchLocations(q, { signal });
      },
      retry: false,
    },
    queryClient,
  );

  const suggestions = shouldFetch ? (locationsQuery.data ?? EMPTY_LOCATIONS) : EMPTY_LOCATIONS;
  const loading = shouldFetch && locationsQuery.isFetching;
  const error =
    shouldFetch && locationsQuery.isError && !locationsQuery.isFetching
      ? 'Couldn’t load place suggestions'
      : null;

  useEffect(() => {
    if (!shouldFetch || locationsQuery.isFetching) {
      setHighlight(-1);
      return;
    }
    setHighlight(suggestions.length > 0 ? 0 : -1);
  }, [locationsQuery.isFetching, shouldFetch, suggestions]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
        setHighlight(-1);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  const showList =
    open &&
    q.length >= MIN_QUERY_LEN &&
    Boolean(loading || suggestions.length > 0 || error);

  const pick = (suggestion: LocationSuggestion) => {
    // Callers set `value` to the place's filterQuery after selection.
    setPicked({ from: q, to: suggestion.place.filterQuery.trim() });
    onSelectPlace(suggestion.place);
    setOpen(false);
    setHighlight(-1);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setHighlight(-1);
      if (value) onChange('');
      else event.currentTarget.blur();
      return;
    }

    if (!showList || suggestions.length === 0) {
      if (event.key === 'ArrowDown' && suggestions.length > 0) {
        setOpen(true);
      }
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlight((i) => (i + 1) % suggestions.length);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlight((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
      return;
    }
    if (event.key === 'Enter' && highlight >= 0 && suggestions[highlight]) {
      event.preventDefault();
      pick(suggestions[highlight]);
    }
  };

  const activeOptionId =
    highlight >= 0 && suggestions[highlight]
      ? `${listboxId}-opt-${suggestions[highlight].id}`
      : undefined;

  return (
    <div ref={rootRef} className={cn('relative min-w-0', className)}>
      {!hideIcon && (
        <MapPinIcon className="pointer-events-none absolute left-3.5 top-1/2 z-[1] h-4 w-4 -translate-y-1/2 text-ink3" />
      )}
      <input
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
        aria-controls={showList ? listboxId : undefined}
        aria-activedescendant={showList ? activeOptionId : undefined}
        onChange={(event) => {
          setPicked(null);
          setHighlight(-1);
          onChange(event.target.value);
          setOpen(true);
        }}
        onFocus={() => {
          setFocused(true);
          setOpen(true);
        }}
        onBlur={() => {
          setFocused(false);
          setOpen(false);
          setHighlight(-1);
        }}
        onKeyDown={onKeyDown}
        className={inputClassName}
      />
      {loading && (
        <Loader2Icon
          className={cn(
            'pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-ink3 motion-reduce:animate-none',
            hideIcon ? 'right-2.5' : 'right-3.5',
          )}
          aria-hidden
        />
      )}
      {showList && (
        <ul
          id={listboxId}
          role="listbox"
          aria-label="Location suggestions"
          className="absolute left-0 right-0 top-[calc(100%+4px)] z-30 max-h-64 overflow-auto rounded-[calc(var(--radius)+2px)] border border-edge bg-panel py-1 shadow-theme-lg"
        >
          {error && (
            <li className="px-3 py-2 text-[length:var(--fs-xs)] text-ink3" role="presentation">
              {error}
            </li>
          )}
          {!error &&
            suggestions.map((suggestion, index) => {
              const active = index === highlight;
              return (
                <li
                  key={suggestion.id}
                  id={`${listboxId}-opt-${suggestion.id}`}
                  role="option"
                  aria-selected={active}
                >
                  <button
                    type="button"
                    tabIndex={-1}
                    className={cn(
                      'flex w-full items-start gap-2.5 px-3 py-2 text-left transition',
                      active ? 'bg-accent/10 text-ink' : 'text-ink hover:bg-panel2',
                    )}
                    onMouseEnter={() => setHighlight(index)}
                    onMouseDown={(event) => {
                      // Keep focus on the input; select before blur closes the list.
                      event.preventDefault();
                      pick(suggestion);
                    }}
                  >
                    <MapPinIcon
                      className={cn(
                        'mt-0.5 h-3.5 w-3.5 shrink-0',
                        active ? 'text-accent' : 'text-ink3',
                      )}
                      aria-hidden
                    />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">
                        {suggestion.place.label}
                      </span>
                      {suggestion.detail && (
                        <span className="mt-0.5 block truncate text-[length:var(--fs-xs)] text-ink3">
                          {suggestion.detail}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          {!error && !loading && suggestions.length === 0 && (
            <li className="px-3 py-2 text-[length:var(--fs-xs)] text-ink3" role="presentation">
              No matching places
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
