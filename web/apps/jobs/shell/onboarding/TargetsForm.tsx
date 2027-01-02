import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2Icon } from 'lucide-react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { cn } from '@/lib/utils/cn';
import { getApplyPreferences, saveApplyPreferences } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { APPLY_INPUT, APPLY_LABEL } from '@jobs/shell/apply/applyUi';
import type { WorkMode } from '@jobs/lib/types/jobTypes';

const MODES: ReadonlyArray<{ id: WorkMode; label: string }> = [
  { id: 'remote', label: 'Remote' },
  { id: 'hybrid', label: 'Hybrid' },
  { id: 'on_site', label: 'On-site' },
];

const MAX_TITLES = 10;

export function TargetsForm({ onSaved }: { onSaved: () => void }) {
  const { queryClient } = useAppRuntime();
  const ids = useId();
  const [titles, setTitles] = useState('');
  const [place, setPlace] = useState('');
  const [modes, setModes] = useState<WorkMode[]>([]);
  const edited = useRef({ titles: false, place: false, modes: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const prefsQuery = useQuery(
    {
      queryKey: ['jobs', 'applyPreferences'],
      staleTime: 0,
      queryFn: () => getApplyPreferences(),
    },
    queryClient,
  );

  useEffect(() => {
    const prefs = prefsQuery.data;
    if (!prefs) return;
    if (!edited.current.titles) setTitles(prefs.titles.join(', '));
    const first = prefs.locationPrefs[0];
    if (first && !edited.current.place) setPlace(first.name);
    if (!edited.current.modes) {
      if (first) setModes(first.modes);
      else if (prefs.remotePref === 'any') setModes([]);
      else setModes([prefs.remotePref === 'onsite' ? 'on_site' : prefs.remotePref]);
    }
  }, [prefsQuery.data]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const list = titles
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    if (list.length === 0) {
      setError('Add at least one job title.');
      return;
    }
    if (edited.current.titles && list.length > MAX_TITLES) {
      setError(`Add up to ${MAX_TITLES} job titles. You have ${list.length}.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const prefs = await getApplyPreferences();
      let { locationPrefs, remotePref } = prefs;
      const { place: placeEdited, modes: modesEdited } = edited.current;
      if (placeEdited || modesEdited) {
        const [first, ...remaining] = locationPrefs;
        const name = placeEdited ? place.trim() : (first?.name ?? place.trim());
        if (name) {
          const original = name.toLowerCase() === first?.name.toLowerCase() ? first : undefined;
          locationPrefs = [
            { ...original, name, modes: modesEdited || !first ? modes : first.modes },
            ...remaining,
          ];
          if (modesEdited) remotePref = 'any';
        } else {
          locationPrefs = remaining;
          if (modesEdited || remaining.length === 0) {
            if (modes.length > 1) {
              setError('Choose one work mode or add a location to select multiple modes.');
              return;
            }
            remotePref = modes[0] === 'on_site' ? 'onsite' : (modes[0] ?? 'any');
          }
        }
      }
      await saveApplyPreferences({
        ...prefs,
        titles: edited.current.titles ? list : prefs.titles,
        locations: locationPrefs.map((entry) => entry.name),
        locationPrefs,
        remotePref,
      });
      onSaved();
    } catch {
      setError('Could not save. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="grid gap-3 md:grid-cols-2">
      <label className="flex flex-col gap-1" htmlFor={`${ids}-titles`}>
        <span className={APPLY_LABEL}>Job titles, separated by commas</span>
        <input
          id={`${ids}-titles`}
          className={APPLY_INPUT}
          value={titles}
          onChange={(e) => {
            edited.current.titles = true;
            setTitles(e.target.value);
            if (error) setError(null);
          }}
          placeholder="e.g. Backend Engineer, Platform Engineer"
          {...(error ? { 'aria-invalid': true, 'aria-describedby': `${ids}-error` } : {})}
        />
      </label>
      <label className="flex flex-col gap-1" htmlFor={`${ids}-place`}>
        <span className={APPLY_LABEL}>Where (optional)</span>
        <input
          id={`${ids}-place`}
          className={APPLY_INPUT}
          value={place}
          onChange={(e) => {
            edited.current.place = true;
            setPlace(e.target.value);
          }}
          placeholder="e.g. Austin, TX"
        />
      </label>
      <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1 md:col-span-2">
        <legend className={cn(APPLY_LABEL, 'mb-1')}>Work modes</legend>
        {MODES.map((mode) => (
          <label
            key={mode.id}
            className="flex min-h-10 cursor-pointer items-center gap-1.5 text-[length:var(--fs-xs)] text-ink sm:min-h-7"
          >
            <input
              type="checkbox"
              checked={modes.includes(mode.id)}
              onChange={(e) => {
                edited.current.modes = true;
                const checked = e.currentTarget.checked;
                setModes((list) =>
                  checked ? [...list, mode.id] : list.filter((m) => m !== mode.id),
                );
              }}
            />
            {mode.label}
          </label>
        ))}
      </fieldset>
      {error ? (
        <p
          id={`${ids}-error`}
          role="alert"
          className="text-[length:var(--fs-xs)] text-[var(--bad)] md:col-span-2"
        >
          {error}
        </p>
      ) : null}
      <div className="md:col-span-2">
        <button tabIndex={busy ? -1 : 0} type="submit" className="jobs-btn-hue" disabled={busy}>
          {busy ? <Loader2Icon className="size-3.5 animate-spin" aria-hidden /> : null}
          Save targets
        </button>
      </div>
    </form>
  );
}
