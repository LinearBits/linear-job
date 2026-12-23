import { useEffect, useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { MapPinIcon, PlusIcon, XIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { LocationPref, WorkMode } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { fetchGeoSearch, type GeoSearchResult } from '@jobs/shell/hub/shared/geoApi';
import { APPLY_INPUT, APPLY_LABEL } from '../applyUi';

export const MAX_PLACES = 10;
const RADIUS_OPTIONS = [10, 25, 50, 100, 200] as const;

const MODE_LABELS: { mode: WorkMode; label: string }[] = [
  { mode: 'remote', label: 'Remote' },
  { mode: 'hybrid', label: 'Hybrid' },
  { mode: 'on_site', label: 'On-site' },
];

function placeLabel(result: GeoSearchResult): string {
  return [result.name, result.admin1].filter(Boolean).join(', ');
}

/**
 * Up to ten places, each with the work modes wanted there. A place picked from
 * the suggestions carries coordinates, so the radius reaches out from it.
 */
export function PlacesEditor({
  places,
  radiusKm,
  onPlacesChange,
  onRadiusChange,
}: {
  places: LocationPref[];
  radiusKm: number | null;
  onPlacesChange: (next: LocationPref[]) => void;
  onRadiusChange: (next: number | null) => void;
}) {
  const inputId = useId();
  const listId = useId();
  const radiusId = useId();
  const { queryClient } = useAppRuntime();
  const [draft, setDraft] = useState('');
  const [debouncedDraft, setDebouncedDraft] = useState('');
  const [closed, setClosed] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const [notice, setNotice] = useState('');
  const blurTimer = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const noticeId = useId();
  const full = places.length >= MAX_PLACES;
  const anyPinned = places.some((p) => p.lat != null && p.lng != null);

  useEffect(() => {
    const name = draft.trim();
    if (name.length < 2) {
      setDebouncedDraft('');
      return;
    }
    const timer = window.setTimeout(() => setDebouncedDraft(name), 250);
    return () => window.clearTimeout(timer);
  }, [draft]);

  const trimmedDraft = draft.trim();
  const { data: fetchedSuggestions } = useQuery(
    {
      queryKey: ['jobs', 'geo-search', debouncedDraft],
      enabled: trimmedDraft.length >= 2 && debouncedDraft === trimmedDraft,
      staleTime: 30_000,
      queryFn: async ({ signal }) => {
        try {
          const res = await fetchGeoSearch(debouncedDraft, 5, signal);
          return res?.results ?? [];
        } catch {
          return [];
        }
      },
    },
    queryClient,
  );
  const suggestions =
    !closed && trimmedDraft.length >= 2 && debouncedDraft === trimmedDraft
      ? (fetchedSuggestions ?? [])
      : [];

  useEffect(
    () => () => {
      if (blurTimer.current) window.clearTimeout(blurTimer.current);
    },
    [],
  );

  const add = (place: LocationPref) => {
    const name = place.name.trim();
    if (!name || full) return;
    const existing = places.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      setDraft('');
      setClosed(true);
      setNotice(`${existing.name} is already in your places.`);
      return;
    }
    onPlacesChange([...places, { ...place, name }]);
    setNotice('');
    setDraft('');
    setClosed(true);
    setHighlight(-1);
  };

  const pick = (result: GeoSearchResult) =>
    add({ name: placeLabel(result), modes: [], lat: result.latitude, lng: result.longitude });

  const toggleMode = (index: number, mode: WorkMode) => {
    onPlacesChange(
      places.map((place, i) =>
        i !== index
          ? place
          : {
              ...place,
              modes: place.modes.includes(mode)
                ? place.modes.filter((m) => m !== mode)
                : [...place.modes, mode],
            },
      ),
    );
  };

  const open = suggestions.length > 0 && draft.trim().length >= 2;

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {places.length > 0 ? (
        <ul
          aria-label="Places"
          className="flex flex-col divide-y divide-[var(--jobs-hairline)] rounded-lg border border-[var(--jobs-hairline)]"
        >
          {places.map((place, index) => (
            <li key={place.name} className="flex flex-wrap items-center gap-2 px-2.5 py-1.5">
              <MapPinIcon className="size-3.5 shrink-0 text-ink3" aria-hidden />
              <span className="min-w-0 flex-1 truncate text-[length:var(--fs-xs)] font-medium text-ink">
                {place.name}
                {place.lat != null ? <span className="sr-only"> (pinned on the map)</span> : null}
              </span>
              <span
                role="group"
                aria-label={`Work modes in ${place.name}`}
                className="flex gap-0.5"
              >
                {MODE_LABELS.map(({ mode, label }) => {
                  const on = place.modes.includes(mode);
                  return (
                    <button
                      tabIndex={0}
                      key={mode}
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggleMode(index, mode)}
                      className={cn(
                        'h-6 rounded-md px-1.5 text-[11.5px] font-medium ring-1 ring-inset ring-[var(--jobs-hairline)] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]',
                        on ? 'bg-[var(--jobs-muted-fill)] text-ink' : 'text-ink3 hover:text-ink',
                      )}
                    >
                      {label}
                    </button>
                  );
                })}
              </span>
              <button
                tabIndex={0}
                type="button"
                aria-label={`Remove ${place.name}`}
                onClick={() => {
                  onPlacesChange(places.filter((_, i) => i !== index));
                  setNotice(`${place.name} removed.`);
                  // The row and its button go away; keep focus in the editor.
                  inputRef.current?.focus();
                }}
                className="grid size-6 shrink-0 place-items-center rounded-md text-ink3 hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
              >
                <XIcon className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="relative flex min-w-0 gap-1.5">
        <label htmlFor={inputId} className="sr-only">
          Add a place
        </label>
        <input
          ref={inputRef}
          id={inputId}
          aria-describedby={noticeId}
          className={cn(APPLY_INPUT, 'min-w-0 flex-1')}
          placeholder={full ? 'Ten places is the limit' : 'Add a city, state or country'}
          disabled={full}
          value={draft}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          {...(open && highlight >= 0 ? { 'aria-activedescendant': `${listId}-${highlight}` } : {})}
          onChange={(e) => {
            setDraft(e.target.value);
            setClosed(false);
            setHighlight(-1);
            setNotice('');
          }}
          onBlur={() => {
            blurTimer.current = window.setTimeout(() => setClosed(true), 150);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && open) {
              e.preventDefault();
              setHighlight((h) => Math.min(suggestions.length - 1, h + 1));
            } else if (e.key === 'ArrowUp' && open) {
              e.preventDefault();
              setHighlight((h) => Math.max(-1, h - 1));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              const chosen = open && highlight >= 0 ? suggestions[highlight] : undefined;
              if (chosen) pick(chosen);
              else add({ name: draft, modes: [] });
            } else if (e.key === 'Escape') {
              setClosed(true);
            }
          }}
        />
        <button
          tabIndex={0}
          type="button"
          className="jobs-btn-soft shrink-0"
          disabled={full || !draft.trim()}
          onClick={() => add({ name: draft, modes: [] })}
        >
          <PlusIcon className="size-3.5" aria-hidden />
          Add
        </button>
        {open ? (
          <ul
            id={listId}
            role="listbox"
            aria-label="Suggested places"
            className="absolute left-0 right-16 top-full z-20 mt-1 overflow-hidden rounded-lg border border-[var(--jobs-hairline)] bg-panel shadow-theme-md"
          >
            {suggestions.map((result, i) => (
              <li
                key={result.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === highlight}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(result);
                }}
                className={cn(
                  'cursor-pointer px-3 py-1.5 text-[length:var(--fs-xs)] text-ink',
                  i === highlight
                    ? 'bg-[var(--jobs-muted-fill)]'
                    : 'hover:bg-[var(--jobs-muted-fill)]',
                )}
              >
                {placeLabel(result)}
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <p
        id={noticeId}
        role="status"
        className={notice ? 'text-[length:var(--fs-2xs)] text-ink3' : 'sr-only'}
      >
        {notice}
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={radiusId} className={APPLY_LABEL}>
          Also within
        </label>
        <select
          id={radiusId}
          className={cn(APPLY_INPUT, 'h-8 w-auto')}
          value={radiusKm ?? ''}
          onChange={(e) => onRadiusChange(e.target.value ? Number(e.target.value) : null)}
        >
          <option value="">The place only</option>
          {RADIUS_OPTIONS.map((km) => (
            <option key={km} value={km}>
              {km} km
            </option>
          ))}
        </select>
        <span className="text-[length:var(--fs-2xs)] text-ink3">
          {anyPinned
            ? 'of a place picked from the suggestions.'
            : 'Pick a place from the suggestions to search around it.'}
        </span>
      </div>
      <p className="text-[length:var(--fs-2xs)] text-ink3">
        No modes picked means any. A remote job shows when some place takes remote work.
      </p>
    </div>
  );
}
