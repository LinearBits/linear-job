import { useState, type FormEvent } from 'react';
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  Building2Icon,
  LockIcon,
  ShieldCheckIcon,
  Users2Icon,
  VideoIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { roleLabel } from '@jobs/shell/jobs/data/roleTaxonomy';
import { Button } from '@linearbits/shared/ui/formControls';
import {
  createEmployerOrganization,
  type EmployerOrganization,
} from '@jobs/platform/api/employerApi';
import { EmployerField, InlineAlert, compactError, inputClass } from './employerUi';
import { HIRING_ROLE_CATEGORIES } from './roleCategories';

const STEPS = [
  {
    icon: Building2Icon,
    title: 'Create your company',
    body: 'Name it now; you can change it later.',
  },
  {
    icon: ShieldCheckIcon,
    title: 'Verify, then publish',
    body: 'Confirm your domain or request a manual review in Settings.',
  },
  {
    icon: Users2Icon,
    title: 'Review who applied',
    body: 'You see only the résumé and answers a candidate chose to send.',
  },
  {
    icon: VideoIcon,
    title: 'Interview in the Interview Room',
    body: 'A shared editor and whiteboard; the candidate gets the link.',
  },
] as const satisfies ReadonlyArray<{ icon: unknown; title: string; body: string }>;

/** A bare domain ("acme.com") gets https:// so people needn't type the scheme. */
export function normalizeWebsite(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return trimmed;
  return `https://${trimmed.replace(/^\/+/, '')}`;
}

/** Validate an optional website before it reaches the API — restricts to http(s) + a dotted host. */
export function validateWebsite(raw: string): string {
  const trimmed = normalizeWebsite(raw);
  if (!trimmed) return '';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return 'Enter a full website URL, including https://.';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return 'Website must start with http:// or https://.';
  }
  if (!parsed.hostname.includes('.')) {
    return 'Enter a valid website, e.g. https://acme.com.';
  }
  return '';
}

/** Why a company name cannot be used, or ''. Counts characters, so any script fits. */
export function validateCompanyName(raw: string): string {
  const length = Array.from(raw.trim()).length;
  if (length === 0) return 'Enter your company name.';
  if (length < 2) return 'Use at least 2 characters.';
  if (length > 160) return 'Keep the name under 160 characters.';
  return '';
}

export function OrganizationOnboarding({
  onCreated,
  onWorkspaceChange,
}: {
  onCreated: (organization: EmployerOrganization) => void;
  onWorkspaceChange?: ((workspace: 'candidate' | 'employer') => void) | undefined;
}) {
  const [name, setName] = useState('');
  const [website, setWebsite] = useState('');
  const [websiteError, setWebsiteError] = useState('');
  const [nameError, setNameError] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const trimmedName = name.trim();
    const nameMessage = validateCompanyName(name);
    const websiteMessage = validateWebsite(website);
    setNameError(nameMessage);
    setWebsiteError(websiteMessage);
    if (nameMessage || websiteMessage) return;
    setSaving(true);
    setError('');
    try {
      const organization = await createEmployerOrganization({
        name: trimmedName,
        ...(website.trim() ? { website: normalizeWebsite(website) } : {}),
      });
      setStatus('Organization created.');
      onCreated(organization);
    } catch (nextError) {
      setError(compactError(nextError));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto grid w-full max-w-5xl gap-2.5 px-3 pb-3 pt-2 sm:px-4 lg:px-5">
      <p role="status" aria-live="polite" className="sr-only">
        {status}
      </p>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[length:var(--fs-sm)] text-ink2">
        <span>Post tech roles, review who applies and interview them in one hiring workspace.</span>
        {onWorkspaceChange ? (
          <Button
            variant="quiet"
            size="xs"
            className="-ml-1"
            onClick={() => onWorkspaceChange('candidate')}
          >
            <ArrowLeftIcon className="size-3.5" aria-hidden />
            Back to job search
          </Button>
        ) : null}
      </p>
      <section
        aria-labelledby="hiring-create-title"
        className="jobs-card grid min-w-0 overflow-hidden md:grid-cols-[minmax(0,1fr)_minmax(16rem,20rem)]"
      >
        <div className="min-w-0">
          <div className="border-b border-[var(--jobs-hairline)] px-4 py-3">
            <h2
              id="hiring-create-title"
              className="text-sm font-semibold leading-5 tracking-[-0.01em] text-ink"
            >
              Create your company
            </h2>
            <p className="mt-0.5 text-[length:var(--fs-xs)] leading-snug text-ink3">
              You become its owner. Roles, candidates and permissions stay inside it.
            </p>
          </div>
          <form
            className="grid content-start gap-3 p-4"
            onSubmit={(event) => void submit(event)}
            noValidate
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <EmployerField label="Company name" required error={nameError || undefined}>
                <input
                  className={inputClass}
                  value={name}
                  maxLength={160}
                  onChange={(event) => {
                    setName(event.target.value);
                    if (nameError) setNameError('');
                  }}
                  onBlur={(event) =>
                    setNameError(
                      event.target.value.trim() ? validateCompanyName(event.target.value) : '',
                    )
                  }
                  autoComplete="organization"
                  required
                  placeholder="Acme, Inc."
                />
              </EmployerField>
              <EmployerField
                label="Website"
                hint={websiteError ? undefined : 'Optional, e.g. acme.com.'}
                error={websiteError || undefined}
              >
                <input
                  className={inputClass}
                  type="url"
                  value={website}
                  onChange={(event) => {
                    setWebsite(event.target.value);
                    if (websiteError) setWebsiteError('');
                  }}
                  onBlur={(event) => setWebsiteError(validateWebsite(event.target.value))}
                  inputMode="url"
                  placeholder="https://acme.com"
                />
              </EmployerField>
            </div>
            {error ? <InlineAlert>{error}</InlineAlert> : null}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <Button type="submit" variant="primary" loading={saving} disabled={!name.trim()}>
                Create employer workspace
                {saving ? null : <ArrowRightIcon className="size-4" aria-hidden />}
              </Button>
              <span className="flex items-center gap-1.5 text-[length:var(--fs-xs)] text-ink3">
                <LockIcon className="size-3.5 shrink-0 text-ink3" aria-hidden />
                Publishing unlocks once the company is verified.
              </span>
            </div>
          </form>
          <div className="border-t border-[var(--jobs-hairline)] px-4 py-3">
            <p className="text-[length:var(--fs-xs)] font-medium text-ink3">Roles you can post</p>
            <p className="mt-1 text-[length:var(--fs-xs)] leading-relaxed text-ink2">
              {HIRING_ROLE_CATEGORIES.map((category) => roleLabel(category.id)).join(' · ')}
            </p>
          </div>
        </div>
        <ol
          aria-label="How hiring works"
          className="grid content-start gap-0 border-t border-[var(--jobs-hairline)] p-4 md:border-l md:border-t-0"
        >
          {STEPS.map(({ icon: Icon, title, body }, index) => {
            const current = index === 0;
            return (
              <li
                key={title}
                aria-current={current ? 'step' : undefined}
                className="relative flex gap-3 pb-4 last:pb-0"
              >
                {index < STEPS.length - 1 ? (
                  <span
                    aria-hidden
                    className="absolute left-3 top-7 h-[calc(100%-1.75rem)] w-px bg-edge"
                  />
                ) : null}
                <span
                  aria-hidden
                  className={cn(
                    'relative grid size-6 shrink-0 place-items-center rounded-full border text-[length:var(--fs-2xs)] font-semibold tabular-nums',
                    current
                      ? 'border-transparent bg-accent text-accent-contrast'
                      : 'border-edge bg-panel text-ink3',
                  )}
                >
                  {index + 1}
                </span>
                <div className="min-w-0">
                  <p
                    className={cn(
                      'flex items-center gap-1.5 text-[13px] font-semibold leading-6',
                      current ? 'text-ink' : 'text-ink2',
                    )}
                  >
                    <span className="sr-only">Step {index + 1}: </span>
                    {title}
                    <Icon className="size-3.5 text-ink3" aria-hidden />
                  </p>
                  <p className="text-[length:var(--fs-xs)] leading-snug text-ink3">{body}</p>
                </div>
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}
