import { useId, useRef, useState } from 'react';
import { MapPinIcon, PlusIcon, XIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { LocationPref, WorkMode } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { APPLY_INPUT, APPLY_LABEL } from '../applyUi';

export const MAX_PLACES = 10;
const RADIUS_OPTIONS = [10, 25, 50, 100, 200] as const;

const MODE_LABELS: { mode: WorkMode; label: string }[] = [
  { mode: 'remote', label: 'Remote' },
  { mode: 'hybrid', label: 'Hybrid' },
  { mode: 'on_site', label: 'On-site' },
];

/**
 * Up to ten places, each with the work modes wanted there.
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
  const radiusId = useId();
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const noticeId = useId();
  const full = places.length >= MAX_PLACES;
  const anyPinned = places.some((p) => p.lat != null && p.lng != null);

  const add = (place: LocationPref) => {
    const name = place.name.trim();
    if (!name || full) return;
    const existing = places.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      setDraft('');
      setNotice(`${existing.name} is already in your places.`);
      return;
    }
    onPlacesChange([...places, { ...place, name }]);
    setNotice('');
    setDraft('');
  };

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
                        'h-6 rounded-md px-1.5 text-[12px] font-medium ring-1 ring-inset ring-[var(--jobs-hairline)] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]',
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
                className="grid size-6 shrink-0 place-items-center rounded-md text-ink3 hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] max-sm:size-9"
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
          onChange={(e) => {
            setDraft(e.target.value);
            setNotice('');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add({ name: draft, modes: [] });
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
            ? 'of a saved place with coordinates.'
            : 'Applies to places with coordinates (autocomplete is disabled in Zero-Crawl mode).'}
        </span>
      </div>
      <p className="text-[length:var(--fs-2xs)] text-ink3">
        No modes picked means any. A remote job shows when some place takes remote work.
      </p>
    </div>
  );
}
