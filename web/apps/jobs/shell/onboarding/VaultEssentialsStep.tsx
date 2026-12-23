import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Loader2Icon } from 'lucide-react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { cn } from '@/lib/utils/cn';
import { useAuth } from '@/platform/session/authContext';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { APPLY_INPUT, APPLY_LABEL } from '@jobs/shell/apply/applyUi';
import {
  getApplicantProfile,
  saveApplicantProfile,
  type ApplicantProfile,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import type { VaultEssential } from './onboardingApi';

type Essentials = {
  workAuthorized: boolean | null;
  needsSponsorship: boolean | null;
  phone: string;
  location: string;
};

const BLANK: Essentials = { workAuthorized: null, needsSponsorship: null, phone: '', location: '' };

export const ESSENTIAL_LABELS: Readonly<Record<VaultEssential, string>> = {
  workAuthorized: 'work authorization',
  needsSponsorship: 'sponsorship',
  phone: 'phone',
  location: 'location',
};

function fromVault(vault: ApplicantProfile | null): Essentials {
  if (!vault) return BLANK;
  const place = [vault.city, vault.region, vault.country].filter((part) => part?.trim()).join(', ');
  return {
    workAuthorized: vault.workAuthorized ?? null,
    needsSponsorship: vault.needsSponsorship ?? null,
    phone: vault.phone ?? '',
    location: vault.location?.trim() ? vault.location : place,
  };
}

function YesNo({
  legend,
  value,
  onChange,
}: {
  legend: string;
  value: boolean | null;
  onChange: (value: boolean) => void;
}) {
  const name = useId();
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className={cn(APPLY_LABEL, 'mb-1')}>{legend}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {[
          { label: 'Yes', value: true },
          { label: 'No', value: false },
        ].map((option) => (
          <label
            key={option.label}
            className="flex min-h-10 cursor-pointer items-center gap-1.5 text-[length:var(--fs-xs)] text-ink sm:min-h-7"
          >
            <input
              type="radio"
              name={name}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * The applicant-profile answers AI Apply needs on nearly every form. Saves
 * only the answers changed here, so the rest of the profile stays as it is.
 */
export function VaultEssentialsStep({ onSaved }: { onSaved: () => void }) {
  const { queryClient } = useAppRuntime();
  const ids = useId();
  const { impersonating } = useAuth();
  const [values, setValues] = useState<Essentials>(BLANK);
  const edited = useRef(new Set<keyof Essentials>());
  // The vault has no location of its own; the field shows one composed from its address.
  const composedLocation = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const vaultQuery = useQuery(
    {
      queryKey: ['jobs', 'applicantProfile'],
      enabled: !impersonating,
      staleTime: 0,
      queryFn: () => getApplicantProfile(),
    },
    queryClient,
  );

  useEffect(() => {
    if (impersonating || vaultQuery.data === undefined) return;
    const vault = vaultQuery.data;
    const loaded = fromVault(vault);
    composedLocation.current = !vault?.location?.trim() && Boolean(loaded.location);
    setValues((current) => {
      const next = { ...loaded };
      for (const key of edited.current) (next as Record<string, unknown>)[key] = current[key];
      return next;
    });
  }, [impersonating, vaultQuery.data]);

  const set = <K extends keyof Essentials>(key: K, value: Essentials[K]) => {
    edited.current.add(key);
    setValues((current) => ({ ...current, [key]: value }));
    if (error) setError(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (impersonating) return;
    if (
      values.workAuthorized === null ||
      values.needsSponsorship === null ||
      !values.phone.trim() ||
      !values.location.trim()
    ) {
      setError('Answer all four so AI Apply can fill them in.');
      return;
    }
    const patch: Partial<ApplicantProfile> = {};
    for (const key of edited.current) {
      const value = values[key];
      (patch as Record<string, unknown>)[key] = typeof value === 'string' ? value.trim() : value;
    }
    // Setup counts only a saved location or city, so a composed one is saved as shown.
    if (composedLocation.current) patch.location = values.location.trim();
    setBusy(true);
    setError(null);
    try {
      if (Object.keys(patch).length > 0) await saveApplicantProfile(patch);
      edited.current.clear();
      composedLocation.current = false;
      onSaved();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Could not save. Try again.');
    } finally {
      setBusy(false);
    }
  };

  if (impersonating) {
    return (
      <p className="text-[length:var(--fs-xs)] text-ink3">
        Only the member can fill in their applicant profile.
      </p>
    );
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="grid gap-3 md:grid-cols-2">
      <YesNo
        legend="Are you authorized to work where you are applying?"
        value={values.workAuthorized}
        onChange={(v) => set('workAuthorized', v)}
      />
      <YesNo
        legend="Will you need visa sponsorship?"
        value={values.needsSponsorship}
        onChange={(v) => set('needsSponsorship', v)}
      />
      <label className="flex flex-col gap-1" htmlFor={`${ids}-phone`}>
        <span className={APPLY_LABEL}>Phone</span>
        <input
          id={`${ids}-phone`}
          type="tel"
          autoComplete="tel"
          className={APPLY_INPUT}
          value={values.phone}
          onChange={(e) => set('phone', e.target.value)}
          placeholder="e.g. +1 555 010 0100"
        />
      </label>
      <label className="flex flex-col gap-1" htmlFor={`${ids}-location`}>
        <span className={APPLY_LABEL}>Location (city, state/country)</span>
        <input
          id={`${ids}-location`}
          autoComplete="address-level2"
          className={APPLY_INPUT}
          value={values.location}
          onChange={(e) => set('location', e.target.value)}
          placeholder="e.g. Austin, TX"
        />
      </label>
      {error ? (
        <p role="alert" className="text-[length:var(--fs-xs)] text-[var(--bad)] md:col-span-2">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3 md:col-span-2">
        <button tabIndex={busy ? -1 : 0} type="submit" className="jobs-btn-hue" disabled={busy}>
          {busy ? <Loader2Icon className="size-3.5 animate-spin" aria-hidden /> : null}
          Save answers
        </button>
        <Link
          to={JOBS_PATHS.applyProfile}
          className="text-[length:var(--fs-xs)] text-ink3 hover:underline"
        >
          More answers in your profile
        </Link>
      </div>
    </form>
  );
}
