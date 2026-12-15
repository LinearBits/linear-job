import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { guardUnsavedLinkClick } from '@jobs/hooks/useUnsavedEdits';
import { useToast } from '@linearbits/shared/ui/toast';
import { useUnsavedGuard } from '../useUnsavedGuard';
import { PanelLoading } from '../PanelLoading';
import {
  BadgeCheck,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronRight,
  Contact,
  Copy,
  Download,
  EyeOff,
  GraduationCap,
  Link2,
  Loader2,
  Lock,
  Mail,
  MapPin,
  Puzzle,
  Save,
  type LucideIcon,
} from 'lucide-react';
import { ApplicantPhotoField } from './ApplicantPhotoField';
import { ResumeImportBar } from './ResumeImportBar';
import { cn } from '@/lib/utils/cn';
import { rovingKeyDown } from '@/lib/utils/rovingFocus';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import {
  getApplyInboxHealth,
  getApplicantProfile,
  saveApplicantProfile,
  listAnswers,
  listCoverLetters,
  type ApplicantProfile,
  type ApplyInboxHealth,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import {
  assembleApplicantKit,
  downloadApplicantKit,
} from '@jobs/shell/hub/resume-lab/applicantKitExport';
import { AuthButton } from '@/shell/auth/AuthButton';
import { useAuth } from '@/platform/session/authContext';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { Link } from 'react-router-dom';
import { APPLY_CARDS } from '@jobs/jobsPaths';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import { toIsoDate } from '@jobs/shell/hub/workSearch/workSearchEntries';
import { useInWritingKit, WritingKitToolbar } from '../writing-kit/WritingKitToolbar';
import {
  APPLY_BTN_PRIMARY,
  APPLY_BTN_SECONDARY,
  APPLY_CHIP,
  APPLY_INPUT as INPUT_CLASS,
  APPLY_LABEL,
  ApplyErrorNotice,
  ApplyField as Field,
} from '../applyUi';

type TextKey = {
  [K in keyof ApplicantProfile]-?: NonNullable<ApplicantProfile[K]> extends string ? K : never;
}[keyof ApplicantProfile];

type NumberKey = 'currentSalary' | 'expectedBonus' | 'gpa';

const PAY_CURRENCIES = [
  'USD',
  'CAD',
  'GBP',
  'EUR',
  'AUD',
  'NZD',
  'INR',
  'SGD',
  'CHF',
  'SEK',
] as const;
const GPA_SCALES = [4, 4.3, 5, 10, 20, 100] as const;
const DECLINE = 'Prefer not to say';

/** Suggestions for the free-text self-identification answers; any wording is kept. */
const SUGGESTIONS = {
  gender: ['Woman', 'Man', 'Non-binary', DECLINE],
  veteranStatus: ['I am not a protected veteran', 'I am a protected veteran', DECLINE],
  disabilityStatus: ['No, I do not have a disability', 'Yes, I have a disability', DECLINE],
  raceEthnicity: [
    'American Indian or Alaska Native',
    'Asian',
    'Black or African American',
    'Hispanic or Latino',
    'Native Hawaiian or Other Pacific Islander',
    'White',
    'Two or more races',
    DECLINE,
  ],
  sexualOrientation: ['Heterosexual', 'Gay', 'Lesbian', 'Bisexual', 'Queer', DECLINE],
  transgender: ['No', 'Yes', DECLINE],
  securityClearance: ['None', 'Public Trust', 'Confidential', 'Secret', 'Top Secret', 'TS/SCI'],
} as const;

const EMPTY: ApplicantProfile = {
  profileId: '',
  fullName: '',
  email: '',
  phone: '',
  location: '',
  address: '',
  workAuthorized: null,
  needsSponsorship: null,
  willingToRelocate: null,
  salaryExpectation: '',
  linkedinUrl: '',
  githubUrl: '',
  portfolioUrl: '',
  gender: '',
  veteranStatus: '',
  disabilityStatus: '',
  employmentStatus: '',
  startMode: '',
  startDate: '',
  dateOfBirth: '',
  addressLine2: '',
  city: '',
  region: '',
  postalCode: '',
  country: '',
  nationality: '',
  raceEthnicity: '',
  sexualOrientation: '',
  transgender: '',
  authorizedCountries: [],
  securityClearance: '',
  driversLicense: null,
  compCurrency: 'USD',
  currentSalary: null,
  expectedBonus: null,
  wantsEquity: null,
  gpa: null,
  gpaScale: null,
  hasPhoto: false,
  applyInboxEnabled: false,
  createdAt: '',
  updatedAt: '',
};

type CoreKey =
  | 'fullName'
  | 'email'
  | 'phone'
  | 'location'
  | 'linkedinUrl'
  | 'salaryExpectation'
  | 'workAuthorized'
  | 'needsSponsorship'
  | 'willingToRelocate';

/** The details most application forms ask for; autofill leaves a gap for each one missing. */
const CORE_FIELDS: { key: CoreKey; label: string }[] = [
  { key: 'fullName', label: 'Full name' },
  { key: 'email', label: 'Personal email' },
  { key: 'phone', label: 'Phone' },
  { key: 'location', label: 'Location' },
  { key: 'linkedinUrl', label: 'LinkedIn URL' },
  { key: 'salaryExpectation', label: 'Salary expectation' },
  { key: 'workAuthorized', label: 'Work authorization' },
  { key: 'needsSponsorship', label: 'Sponsorship' },
  { key: 'willingToRelocate', label: 'Relocation' },
];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const URL_KEYS = ['linkedinUrl', 'githubUrl', 'portfolioUrl'] as const;
/** The server's ceiling for a pay amount. */
const MAX_PAY = 10_000_000;
const MIN_APPLICANT_AGE = 14;

/** Fields with a check, in the order they appear in the form (first gets focus). */
const CHECKED_FIELDS = [
  'email',
  'dateOfBirth',
  'linkedinUrl',
  'githubUrl',
  'portfolioUrl',
  'startDate',
  'currentSalary',
  'expectedBonus',
  'gpa',
] as const satisfies readonly (keyof ApplicantProfile)[];

/**
 * Checks the server applies only to a changed value: a stored email or link
 * that fails them still saves untouched, so here it is advice, never a block.
 */
const ADVISORY_WHEN_STORED = ['email', ...URL_KEYS] as const;
type StoredContact = Pick<ApplicantProfile, (typeof ADVISORY_WHEN_STORED)[number]>;

function storedContact(profile: ApplicantProfile | null | undefined): StoredContact {
  return {
    email: profile?.email ?? '',
    linkedinUrl: profile?.linkedinUrl ?? '',
    githubUrl: profile?.githubUrl ?? '',
    portfolioUrl: profile?.portfolioUrl ?? '',
  };
}

/** `now` moved by whole years, as a local `YYYY-MM-DD` date input value. */
function yearsFrom(now: Date, years: number): string {
  return toIsoDate(now.getFullYear() + years, now.getMonth(), now.getDate());
}

function looksLikeWebAddress(value: string): boolean {
  // `new URL` would percent-encode a space; the server refuses any whitespace.
  if (/\s/.test(value)) return false;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname.includes('.');
  } catch {
    return false;
  }
}

/**
 * What autofill would paste wrong or the server would refuse: a malformed
 * email or link, a date of birth or start date outside the allowed range, a
 * negative or huge amount, a GPA over its scale. A start date the profile was
 * loaded with is not range-checked again (the server keeps an aged one too).
 */
export function profileFieldErrors(
  profile: ApplicantProfile,
  { now = new Date(), loadedStartDate = '' }: { now?: Date; loadedStartDate?: string } = {},
): Partial<Record<keyof ApplicantProfile, string>> {
  const errors: Partial<Record<keyof ApplicantProfile, string>> = {};
  const email = profile.email?.trim();
  if (email && !EMAIL_PATTERN.test(email)) errors.email = 'Enter an email like name@example.com.';
  for (const key of URL_KEYS) {
    const value = profile[key]?.trim();
    if (value && !looksLikeWebAddress(value)) {
      errors[key] = 'Enter a web address like https://example.com/you.';
    }
  }
  const birth = profile.dateOfBirth?.trim();
  if (birth && (birth < '1900-01-01' || birth > yearsFrom(now, -MIN_APPLICANT_AGE))) {
    errors.dateOfBirth = `Check your date of birth: it must be after 1900, and you must be at least ${MIN_APPLICANT_AGE}.`;
  }
  if (profile.startMode === 'date') {
    const start = profile.startDate?.trim();
    if (!start) errors.startDate = 'Enter the date you can start.';
    else if (
      start !== loadedStartDate &&
      (start < yearsFrom(now, -1) || start > yearsFrom(now, 3))
    ) {
      errors.startDate = 'Pick a start date between a year ago and three years from now.';
    }
  }
  for (const key of ['currentSalary', 'expectedBonus', 'gpa'] as const) {
    const value = profile[key];
    if (value != null && value < 0) errors[key] = 'Enter zero or more.';
  }
  for (const key of ['currentSalary', 'expectedBonus'] as const) {
    const value = profile[key];
    if (value != null && value > MAX_PAY) errors[key] = 'Enter an amount up to 10,000,000.';
  }
  if (profile.gpa != null && profile.gpaScale != null && profile.gpa > profile.gpaScale) {
    errors.gpa = `Your GPA is higher than the ${profile.gpaScale} scale. Check the number or the scale.`;
  }
  return errors;
}

function isFilled(value: string | boolean | null): boolean {
  return typeof value === 'string' ? value.trim() !== '' : value !== null;
}

const TRI_STATE_OPTIONS = [
  { id: 'yes', label: 'Yes', value: true },
  { id: 'no', label: 'No', value: false },
  { id: 'unset', label: 'Skip', value: null },
] as const;

/** A Yes / No / Skip question: a radio group named by the question, not a label wrapper. */
function TriStateField({
  id,
  label,
  value,
  onChange,
}: {
  id?: string;
  label: string;
  value: boolean | null;
  onChange: (v: boolean | null) => void;
}) {
  const labelId = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span id={labelId} className={APPLY_LABEL}>
        {label}
      </span>
      <div
        id={id}
        role="radiogroup"
        aria-labelledby={labelId}
        onKeyDown={(event) => rovingKeyDown(event, '[role="radio"]')}
        className="grid h-9 grid-cols-3 gap-0.5 rounded-lg bg-[var(--jobs-muted-fill)] p-0.5"
      >
        {TRI_STATE_OPTIONS.map((opt) => {
          const active = value === opt.value;
          return (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={active}
              tabIndex={active ? 0 : -1}
              onClick={() => onChange(opt.value)}
              className={cn(
                'rounded-md text-[12px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]',
                active
                  ? cn(
                      'bg-panel shadow-[0_1px_2px_color-mix(in_srgb,var(--text)_10%,transparent),inset_0_0_0_1px_var(--jobs-hairline)]',
                      opt.id === 'unset' ? 'text-ink2' : 'text-ink',
                    )
                  : 'text-ink3 hover:text-ink',
              )}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** How much of the core autofill set is filled, with a jump to each gap. */
/** Core details still to fill: blank ones, and ones autofill could not use as typed. */
function missingCoreFields(profile: ApplicantProfile): typeof CORE_FIELDS {
  const errors = profileFieldErrors(profile);
  return CORE_FIELDS.filter((field) => !isFilled(profile[field.key]) || errors[field.key]);
}

function ProfileCompleteness({
  profile,
  onJump,
}: {
  profile: ApplicantProfile;
  onJump: (key: CoreKey) => void;
}) {
  const labelId = useId();
  const missing = missingCoreFields(profile);
  const filled = CORE_FIELDS.length - missing.length;
  const pct = Math.round((filled / CORE_FIELDS.length) * 100);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 items-center gap-2.5">
        <span id={labelId} className="text-[length:var(--fs-xs)] font-semibold text-ink">
          Profile completeness
        </span>
        <div
          role="progressbar"
          aria-labelledby={labelId}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-valuetext={`${filled} of ${CORE_FIELDS.length} core details filled`}
          className="jobs-meter min-w-12 flex-1"
        >
          <span style={{ width: `${pct}%` }} />
        </div>
        <span className="shrink-0 text-[12px] font-medium tabular-nums text-ink3">
          {filled}/{CORE_FIELDS.length}
        </span>
      </div>
      {missing.length > 0 ? (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="text-[12px] text-ink3">Missing</span>
          <ul aria-label="Missing profile details" className="flex min-w-0 flex-wrap gap-1">
            {missing.map((field) => (
              <li key={field.key}>
                <button
                  type="button"
                  onClick={() => onJump(field.key)}
                  aria-label={`Go to ${field.label}`}
                  className={cn(
                    APPLY_CHIP,
                    'transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]',
                  )}
                >
                  {field.label}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="flex items-center gap-1.5 text-[12px] text-ink2">
          <CheckCircle2 className="size-3.5 shrink-0 text-good" aria-hidden />
          Every core detail is filled in, so autofill can answer the usual form fields.
        </p>
      )}
    </div>
  );
}

/** The same completeness as a command-row pill; its popover lists each gap. */
function CompletenessPill({
  profile,
  onJump,
}: {
  profile: ApplicantProfile;
  onJump: (key: CoreKey) => void;
}) {
  const missing = missingCoreFields(profile);
  const filled = CORE_FIELDS.length - missing.length;
  return (
    <FilterDropdown
      label="Profile"
      value={`${filled}/${CORE_FIELDS.length} filled`}
      ariaLabel={`Profile completeness: ${filled}/${CORE_FIELDS.length} filled`}
      active
      icon={missing.length === 0 ? CheckCircle2 : Contact}
      width={300}
    >
      {(close) => (
        <div className="p-3">
          <ProfileCompleteness
            profile={profile}
            onJump={(key) => {
              close();
              // After the popover hands focus back to its pill.
              requestAnimationFrame(() => requestAnimationFrame(() => onJump(key)));
            }}
          />
        </div>
      )}
    </FilterDropdown>
  );
}

type ProfileKey = keyof ApplicantProfile;

/** The fields behind each section, for its "3 of 4" count. */
const SECTION_KEYS = {
  contact: ['fullName', 'email', 'phone', 'location'],
  address: [
    'address',
    'addressLine2',
    'city',
    'region',
    'postalCode',
    'country',
    'dateOfBirth',
    'hasPhoto',
  ],
  links: ['linkedinUrl', 'githubUrl', 'portfolioUrl'],
  eligibility: [
    'workAuthorized',
    'needsSponsorship',
    'willingToRelocate',
    'driversLicense',
    'securityClearance',
    'authorizedCountries',
  ],
  pay: [
    'employmentStatus',
    'startMode',
    'salaryExpectation',
    'currentSalary',
    'expectedBonus',
    'wantsEquity',
  ],
  education: ['gpa', 'gpaScale'],
  eeo: [
    'gender',
    'veteranStatus',
    'disabilityStatus',
    'raceEthnicity',
    'sexualOrientation',
    'transgender',
    'nationality',
  ],
} as const satisfies Record<string, readonly ProfileKey[]>;

function filledCount(profile: ApplicantProfile, keys: readonly ProfileKey[]): number {
  return keys.filter((key) => {
    const value = profile[key];
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === 'boolean') return key === 'hasPhoto' ? value : true;
    if (typeof value === 'number') return true;
    return typeof value === 'string' && value.trim() !== '';
  }).length;
}

/**
 * One folding group of the profile: the summary names it and counts what is
 * filled, so a finished profile reads as a short list. Sections with a missing
 * core detail start open.
 */
function ProfileSection({
  icon: Icon,
  title,
  filled,
  total,
  needed = 0,
  defaultOpen,
  hint,
  actions,
  children,
}: {
  icon: LucideIcon;
  title: string;
  filled: number;
  total: number;
  /** Core autofill details still missing here. */
  needed?: number;
  defaultOpen: boolean;
  hint?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const [initialOpen] = useState(defaultOpen);
  return (
    <details open={initialOpen} className="group border-t border-[var(--jobs-hairline)]">
      <summary className="-mx-2 flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-md px-2 py-2 transition-colors duration-150 hover:bg-[var(--jobs-muted-fill)] [&::-webkit-details-marker]:hidden">
        <Icon className="size-3.5 shrink-0 text-ink3" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-[length:var(--fs-xs)] font-semibold text-ink">
          {title}
        </span>
        {needed > 0 ? (
          <span className="inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-warn">
            <span aria-hidden className="jobs-dot jobs-dot--warn" />
            {needed} needed
          </span>
        ) : null}
        <span className="shrink-0 text-[12px] tabular-nums text-ink3">
          {filled}/{total}
        </span>
        <ChevronRight
          className="size-3.5 shrink-0 text-ink3 transition-transform group-open:rotate-90"
          aria-hidden
        />
      </summary>
      <div className="flex flex-col gap-3 pb-4 pt-1">
        {hint || actions ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            {hint ? <p className="text-[12px] leading-relaxed text-ink3">{hint}</p> : <span />}
            {actions}
          </div>
        ) : null}
        {children}
      </div>
    </details>
  );
}

/** Opens every folded section around a field, so focus lands on something visible. */
function revealField(field: HTMLElement | null): void {
  for (let fold = field?.closest('details'); fold; fold = fold.parentElement?.closest('details')) {
    fold.open = true;
  }
}

/** Beside Save: how many checked fields still need fixing, else that edits wait. */
function SaveHint({ invalid }: { invalid: number }) {
  return invalid > 0 ? (
    <span role="status" className="mr-auto text-[12px] font-medium text-bad">
      Fix {invalid === 1 ? '1 field' : `${invalid} fields`} to save
    </span>
  ) : (
    <span className="mr-auto text-[12px] font-medium text-ink3">Unsaved changes</span>
  );
}

/** Applicant Profile Vault — autofill data used to assemble application kits. */
export function ApplicantProfilePanel() {
  const { loading: authLoading, impersonating } = useAuth();
  const signedIn = useSignedIn();
  const [profile, setProfile] = useState<ApplicantProfile>(EMPTY);
  const [inboxHealth, setInboxHealth] = useState<ApplyInboxHealth | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);
  const [kitError, setKitError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  /** True once the form diverges from the last loaded/saved vault. */
  const [dirty, setDirty] = useState(false);
  /** Fields left at least once, so a check waits until the learner has finished typing. */
  const [touched, setTouched] = useState<ReadonlySet<keyof ApplicantProfile>>(() => new Set());
  // Edit revision prevents an in-flight save response from overwriting newer typing.
  const editRevRef = useRef(0);
  const fieldIdBase = useId().replace(/:/g, '');
  const fieldId = (key: keyof ApplicantProfile) => `${fieldIdBase}-${key}`;
  // Inside the Writing Kit, completeness and Save ride in the page's command row.
  const inKit = useInWritingKit();
  const { push: toast } = useToast();
  /** The start date as loaded or last saved; the server does not re-check it. */
  const loadedStartDate = useRef('');
  /** The email and links as loaded or last saved; the server does not re-check them either. */
  const loadedContact = useRef<StoredContact>(storedContact(null));

  const load = () =>
    Promise.all([getApplicantProfile(), getApplyInboxHealth().catch(() => null)])
      .then(([p, health]) => {
        setProfile(p ?? EMPTY);
        loadedStartDate.current = p?.startDate ?? '';
        loadedContact.current = storedContact(p);
        setInboxHealth(health);
        setLoadError(null);
        setDirty(false);
      })
      .catch((err) => {
        setLoadError(err instanceof Error ? err.message : 'Could not load your applicant profile');
      });

  const retryLoad = () => {
    setRetrying(true);
    void load().finally(() => setRetrying(false));
  };

  useEffect(() => {
    // Never fetch another user's PII while impersonating — the vault stays hidden.
    // Guests also skip: the vault endpoint requires a non-anonymous session.
    if (impersonating || authLoading || !signedIn) {
      setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    void load().finally(() => {
      if (alive) setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [impersonating, authLoading, signedIn]);

  useUnsavedGuard(dirty);

  if (authLoading || loading) return <PanelLoading label="Loading applicant details" />;

  if (impersonating) {
    return (
      <JobsEmptyState
        compact
        art="lock"
        title="Applicant profile hidden"
        hint="Contact, salary, and equal-opportunity details are hidden while you’re impersonating this account."
      />
    );
  }

  if (!signedIn) {
    return (
      <div className="flex flex-col gap-3 text-[length:var(--fs-xs)] text-ink3 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 font-semibold text-ink">
            <Lock className="size-3.5 shrink-0 text-ink3" aria-hidden />
            Sign in to save your applicant profile
          </p>
          <p className="mt-1 leading-5">
            Contact, work authorization, and equal-opportunity answers sync after you sign in so
            autofill can reuse them across applications.
          </p>
        </div>
        <AuthButton
          compact
          signInLabel="Sign in to continue"
          className="w-full shrink-0 [&>button]:w-full [&>button]:justify-center sm:w-auto sm:[&>button]:w-auto"
        />
      </div>
    );
  }

  // Blank defaults stand in for a vault that never loaded; saving them would
  // wipe the stored profile, so the form waits for a successful load.
  if (loadError) {
    return (
      <ApplyErrorNotice
        title="Could not load your applicant profile"
        description={loadError}
        actions={
          <button
            type="button"
            onClick={retryLoad}
            disabled={retrying}
            className="inline-flex items-center gap-1 text-[length:var(--fs-xs)] font-medium text-accent hover:underline disabled:opacity-50"
          >
            {retrying ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : null}
            Retry
          </button>
        }
      />
    );
  }

  const set = <K extends keyof ApplicantProfile>(key: K, value: ApplicantProfile[K]) => {
    editRevRef.current += 1;
    // Any edit makes the "Saved" marker a lie — drop it until the next save.
    setSavedAt(null);
    setDirty(true);
    setProfile((prev) => ({ ...prev, [key]: value }));
  };

  const fieldErrors = profileFieldErrors(profile, { loadedStartDate: loadedStartDate.current });
  /** A stored email or link the checks reject still saves as it is: shown as advice only. */
  const isAdvisory = (key: keyof ApplicantProfile) =>
    (ADVISORY_WHEN_STORED as readonly string[]).includes(key) &&
    (profile[key as keyof StoredContact] ?? '').trim() ===
      loadedContact.current[key as keyof StoredContact].trim();
  const blockingKeys = (Object.keys(fieldErrors) as (keyof ApplicantProfile)[]).filter(
    (key) => !isAdvisory(key),
  );
  const visibleInvalid = blockingKeys.filter((key) => touched.has(key)).length;
  const touch = (key: keyof ApplicantProfile) =>
    setTouched((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));
  const shownError = (key: keyof ApplicantProfile) =>
    touched.has(key) ? fieldErrors[key] : undefined;
  const errorProps = (key: keyof ApplicantProfile) =>
    shownError(key)
      ? {
          ...(isAdvisory(key) ? {} : { 'aria-invalid': true }),
          'aria-describedby': `${fieldId(key)}-error`,
        }
      : {};
  const errorText = (key: keyof ApplicantProfile) => {
    const message = shownError(key);
    if (!message) return null;
    const advisory = isAdvisory(key);
    return (
      <p
        id={`${fieldId(key)}-error`}
        className={cn('text-[length:var(--fs-2xs)] leading-4', advisory ? 'text-warn' : 'text-bad')}
      >
        {advisory ? `${message} Autofill pastes it as saved until you change it.` : message}
      </p>
    );
  };

  const handleSave = async () => {
    if (saving || importing || loadError) return;
    // Show every check at save time, including fields the learner never left.
    setTouched(
      (prev) => new Set([...prev, ...(Object.keys(fieldErrors) as (keyof ApplicantProfile)[])]),
    );
    // Autofill would paste these as typed (or the server would refuse them):
    // keep the edits, point at the first one, and save nothing yet.
    const firstInvalid = CHECKED_FIELDS.find((key) => blockingKeys.includes(key));
    if (firstInvalid) {
      setSaveError(null);
      const field = document.getElementById(fieldId(firstInvalid));
      revealField(field);
      field?.focus();
      return;
    }
    const revAtSave = editRevRef.current;
    setSaving(true);
    setSaveError(null);
    try {
      const saved = await saveApplicantProfile({
        ...profile,
        currentSalary: profile.currentSalary == null ? null : Math.round(profile.currentSalary),
        expectedBonus: profile.expectedBonus == null ? null : Math.round(profile.expectedBonus),
      });
      if (editRevRef.current === revAtSave) {
        setProfile(saved);
        loadedStartDate.current = saved.startDate ?? '';
        loadedContact.current = storedContact(saved);
        setDirty(false);
      }
      setInboxHealth(await getApplyInboxHealth().catch(() => null));
      // Typing during the save left newer edits unsaved: no "Saved" over them.
      if (editRevRef.current === revAtSave) setSavedAt(Date.now());
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const missingCore = new Set<ProfileKey>(missingCoreFields(profile).map((field) => field.key));
  const neededIn = (keys: readonly ProfileKey[]) =>
    keys.filter((key) => missingCore.has(key)).length;

  const jumpToField = (key: CoreKey) => {
    const field = document.getElementById(fieldId(key));
    revealField(field);
    const target =
      field?.getAttribute('role') === 'radiogroup'
        ? field.querySelector<HTMLElement>('[role="radio"][tabindex="0"]')
        : field;
    target?.focus();
  };

  const handleDownloadKit = async () => {
    setExporting(true);
    setKitError(null);
    try {
      const [answers, coverLetters] = await Promise.all([listAnswers(), listCoverLetters()]);
      downloadApplicantKit(
        assembleApplicantKit({
          profile: profile.profileId ? profile : null,
          answers,
          coverLetters,
        }),
      );
    } catch (err) {
      setKitError(err instanceof Error ? err.message : 'Could not build the download kit');
    } finally {
      setExporting(false);
    }
  };

  const copyInboxAddress = (address: string) => {
    const failed = () => toast('Copy blocked. Select the address and copy it instead.', 'info');
    if (!navigator.clipboard?.writeText) {
      failed();
      return;
    }
    void navigator.clipboard
      .writeText(address)
      .then(() => toast('Application email copied.', 'good'), failed);
  };

  const copyContactBlock = () => {
    const block = [
      profile.fullName,
      profile.email,
      profile.phone,
      profile.location,
      profile.linkedinUrl,
      profile.githubUrl,
      profile.portfolioUrl,
    ]
      .map((v) => v?.trim())
      .filter(Boolean)
      .join(' · ');
    if (!block) {
      toast('Add your contact details first.', 'info');
      return;
    }
    if (!navigator.clipboard?.writeText) {
      toast('Clipboard copy unavailable.', 'info');
      return;
    }
    void navigator.clipboard.writeText(block).then(
      () => toast('Contact summary copied.', 'good'),
      () => toast('Clipboard copy unavailable.', 'info'),
    );
  };

  const textField = (
    key: TextKey,
    label: string,
    extra?: {
      type?: string;
      placeholder?: string;
      className?: string;
      suggestions?: readonly string[];
      autoComplete?: string;
      min?: string;
      max?: string;
    },
  ) => (
    <div className={cn('flex min-w-0 flex-col gap-1', extra?.className)}>
      <Field label={label}>
        <input
          id={fieldId(key)}
          className={INPUT_CLASS}
          {...(extra?.type ? { type: extra.type } : {})}
          {...(extra?.placeholder ? { placeholder: extra.placeholder } : {})}
          {...(extra?.autoComplete ? { autoComplete: extra.autoComplete } : {})}
          {...(extra?.min ? { min: extra.min } : {})}
          {...(extra?.max ? { max: extra.max } : {})}
          {...(extra?.suggestions ? { list: `${fieldId(key)}-options` } : {})}
          value={(profile[key] as string | undefined) ?? ''}
          onChange={(e) => set(key, e.target.value as ApplicantProfile[typeof key])}
          onBlur={() => touch(key)}
          {...errorProps(key)}
        />
        {extra?.suggestions ? (
          <datalist id={`${fieldId(key)}-options`}>
            {extra.suggestions.map((option) => (
              <option key={option} value={option} />
            ))}
          </datalist>
        ) : null}
      </Field>
      {errorText(key)}
    </div>
  );

  const numberField = (
    key: NumberKey,
    label: string,
    extra?: { step?: number; placeholder?: string },
  ) => (
    <div className="flex min-w-0 flex-col gap-1">
      <Field label={label}>
        <input
          id={fieldId(key)}
          type="number"
          min={0}
          step={extra?.step ?? 0.01}
          {...(key === 'gpa' ? {} : { max: MAX_PAY })}
          inputMode="decimal"
          className={cn(INPUT_CLASS, 'tabular-nums')}
          placeholder={extra?.placeholder ?? 'Skip'}
          value={profile[key] ?? ''}
          onChange={(e) => {
            const raw = e.target.value.trim();
            const n = Number(raw);
            set(key, raw === '' || !Number.isFinite(n) ? null : n);
          }}
          onBlur={() => touch(key)}
          {...errorProps(key)}
        />
      </Field>
      {errorText(key)}
    </div>
  );

  const countriesText = (profile.authorizedCountries ?? []).join(', ');
  const inboxAddress = profile.applyInboxAddress || inboxHealth?.address || '';
  const inboxActive = Boolean(inboxHealth?.active);
  const inboxNote =
    inboxHealth?.status === 'degraded'
      ? 'Mail to this address is paused for now. Your profile still fills your kits.'
      : 'Mail starts once setup finishes. Your profile already fills your kits.';
  const revisionAtImport = editRevRef.current;

  return (
    <div className="flex w-full min-w-0 flex-col gap-3.5">
      {saveError && <ApplyErrorNotice title="Save failed" description={saveError} />}
      {kitError && (
        <ApplyErrorNotice title="Could not build the download kit" description={kitError} />
      )}

      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-[var(--jobs-hairline)] pb-3">
        <div className="flex min-w-0 flex-[1_1_16rem] items-start gap-2.5">
          <Mail className="mt-0.5 size-3.5 shrink-0 text-ink3" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-[length:var(--fs-xs)] font-semibold text-ink">Application email</p>
            {inboxAddress ? (
              <p className="flex min-w-0 items-center gap-1">
                {/* A narrow screen wraps after the @, not mid-word. */}
                <span className="min-w-0 font-mono text-[12px] text-ink2 [overflow-wrap:anywhere]">
                  {inboxAddress.includes('@') ? (
                    <>
                      {inboxAddress.slice(0, inboxAddress.indexOf('@') + 1)}
                      <wbr />
                      {inboxAddress.slice(inboxAddress.indexOf('@') + 1)}
                    </>
                  ) : (
                    inboxAddress
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => copyInboxAddress(inboxAddress)}
                  aria-label="Copy application email"
                  title="Copy application email"
                  className="grid size-7 shrink-0 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] max-sm:size-10"
                >
                  <Copy className="size-3.5" aria-hidden />
                </button>
              </p>
            ) : (
              <p className="text-[12px] text-ink3">Setting up your private application email…</p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 max-sm:pl-6">
          <span
            className="inline-flex shrink-0 items-center gap-1.5 text-[12px] text-ink2"
            title={inboxActive ? 'Replies from employers arrive in your Jobs inbox.' : inboxNote}
          >
            <span
              aria-hidden
              className={cn(
                'jobs-dot',
                inboxActive
                  ? 'jobs-dot--good'
                  : inboxHealth?.status === 'degraded'
                    ? 'jobs-dot--warn'
                    : 'jobs-dot--neutral',
              )}
            />
            {inboxActive
              ? 'Active'
              : inboxHealth?.status === 'degraded'
                ? 'Mail paused'
                : 'Setting up'}
          </span>
          <Link
            to={APPLY_CARDS.extension.to}
            onClick={guardUnsavedLinkClick}
            className="inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-ink2 hover:text-ink hover:underline max-sm:min-h-10"
          >
            <Puzzle className="size-3" aria-hidden />
            Use in the extension
          </Link>
        </div>
        {inboxHealth && !inboxActive ? (
          <p className="w-full text-[12px] leading-relaxed text-ink3">{inboxNote}</p>
        ) : null}
      </div>

      {inKit ? (
        <WritingKitToolbar>
          <CompletenessPill profile={profile} onJump={jumpToField} />
          {savedAt ? (
            <span
              role="status"
              className="inline-flex items-center gap-1 text-[length:var(--fs-2xs)] font-medium text-good"
            >
              <Check className="h-3.5 w-3.5" aria-hidden />
              Saved
            </span>
          ) : null}
          {exporting ? (
            <span
              role="status"
              className="inline-flex items-center gap-1 text-[length:var(--fs-2xs)] font-medium text-ink3"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
              Building kit…
            </span>
          ) : null}
          <MoreMenu label="More profile actions" iconOnly>
            {(close) => (
              <>
                <MenuItem
                  icon={Copy}
                  label="Copy contact block"
                  hint="Name, email, phone, location and links"
                  close={close}
                  onClick={copyContactBlock}
                />
                <MenuItem
                  icon={Download}
                  label="Download kit"
                  hint="Profile, answers and letters in one file"
                  disabled={exporting}
                  close={close}
                  onClick={() => void handleDownloadKit()}
                />
              </>
            )}
          </MoreMenu>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving || importing}
            className="jobs-btn-hue"
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            Save profile
          </button>
        </WritingKitToolbar>
      ) : (
        <ProfileCompleteness profile={profile} onJump={jumpToField} />
      )}

      <ResumeImportBar
        profile={profile}
        dirty={dirty}
        saving={saving}
        importing={importing}
        setImporting={setImporting}
        onImported={(saved) => {
          const editedDuringImport = revisionAtImport !== editRevRef.current;
          editRevRef.current += 1;
          loadedContact.current = storedContact(saved);
          loadedStartDate.current = saved.startDate ?? '';
          setSavedAt(null);
          setProfile((current) => {
            if (!editedDuringImport) return saved;
            const edits = Object.entries(current).filter(
              ([key, value]) => value !== profile[key as keyof ApplicantProfile],
            );
            return { ...saved, ...Object.fromEntries(edits) };
          });
          setDirty(editedDuringImport);
          setSaveError(null);
        }}
      />

      <ProfileSection
        icon={Contact}
        title="Contact"
        filled={filledCount(profile, SECTION_KEYS.contact)}
        total={SECTION_KEYS.contact.length}
        needed={neededIn(SECTION_KEYS.contact)}
        defaultOpen={neededIn(SECTION_KEYS.contact) > 0}
        // In the Writing Kit the copy rides in the command row's ⋯ menu.
        {...(inKit
          ? {}
          : {
              actions: (
                <button
                  type="button"
                  data-testid="copy-profile-contact-summary"
                  onClick={copyContactBlock}
                  className={cn(APPLY_CHIP, 'hover:text-ink')}
                >
                  <Copy className="size-3" aria-hidden />
                  Copy
                </button>
              ),
            })}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {textField('fullName', 'Full name')}
          {textField('email', 'Personal email (kept private)', { type: 'email' })}
          {textField('phone', 'Phone')}
          {textField('location', 'Location (city, state/country)')}
        </div>
        <details className="group/address rounded-lg border border-[var(--jobs-hairline)]">
          <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-1.5 text-[length:var(--fs-xs)] transition-colors hover:bg-[var(--jobs-muted-fill)] [&::-webkit-details-marker]:hidden">
            <MapPin className="size-3.5 shrink-0 text-ink3" aria-hidden />
            <span className="min-w-0 flex-1 truncate font-medium text-ink">
              Street address, birth date and photo
            </span>
            <span className="shrink-0 text-[12px] tabular-nums text-ink3">
              {filledCount(profile, SECTION_KEYS.address)}/{SECTION_KEYS.address.length}
            </span>
            <ChevronRight
              className="size-3.5 shrink-0 text-ink3 transition-transform group-open/address:rotate-90"
              aria-hidden
            />
          </summary>
          <div className="grid grid-cols-1 gap-3 border-t border-[var(--jobs-hairline)] p-3 sm:grid-cols-6">
            <p className="text-[12px] text-ink3 sm:col-span-6">Only for forms that ask for them.</p>
            {textField('address', 'Street address', {
              autoComplete: 'address-line1',
              className: 'sm:col-span-4',
            })}
            {textField('addressLine2', 'Apartment, suite, unit', {
              autoComplete: 'address-line2',
              className: 'sm:col-span-2',
            })}
            {textField('city', 'City', {
              autoComplete: 'address-level2',
              className: 'sm:col-span-2',
            })}
            {textField('region', 'State or province', {
              autoComplete: 'address-level1',
              className: 'sm:col-span-2',
            })}
            {textField('postalCode', 'ZIP or postal code', {
              autoComplete: 'postal-code',
              className: 'sm:col-span-2',
            })}
            {textField('country', 'Country', {
              autoComplete: 'country-name',
              className: 'sm:col-span-3',
            })}
            {textField('dateOfBirth', 'Date of birth', {
              type: 'date',
              autoComplete: 'bday',
              min: '1900-01-01',
              max: yearsFrom(new Date(), -MIN_APPLICANT_AGE),
              className: 'sm:col-span-3',
            })}
            <div className="sm:col-span-6">
              <ApplicantPhotoField
                hasPhoto={Boolean(profile.hasPhoto)}
                onChange={(hasPhoto) => setProfile((prev) => ({ ...prev, hasPhoto }))}
              />
            </div>
          </div>
        </details>
      </ProfileSection>

      <ProfileSection
        icon={Link2}
        title="Links"
        filled={filledCount(profile, SECTION_KEYS.links)}
        total={SECTION_KEYS.links.length}
        needed={neededIn(SECTION_KEYS.links)}
        defaultOpen={neededIn(SECTION_KEYS.links) > 0}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {textField('linkedinUrl', 'LinkedIn URL')}
          {textField('githubUrl', 'GitHub URL')}
          {textField('portfolioUrl', 'Portfolio URL')}
        </div>
      </ProfileSection>

      <ProfileSection
        icon={BadgeCheck}
        title="Eligibility"
        filled={filledCount(profile, SECTION_KEYS.eligibility)}
        total={SECTION_KEYS.eligibility.length}
        needed={neededIn(SECTION_KEYS.eligibility)}
        defaultOpen={neededIn(SECTION_KEYS.eligibility) > 0}
        hint="Skip leaves a question for you to answer per application."
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <TriStateField
            label="Authorized to work?"
            id={fieldId('workAuthorized')}
            value={profile.workAuthorized}
            onChange={(v) => set('workAuthorized', v)}
          />
          <TriStateField
            label="Needs sponsorship?"
            id={fieldId('needsSponsorship')}
            value={profile.needsSponsorship}
            onChange={(v) => set('needsSponsorship', v)}
          />
          <TriStateField
            label="Open to relocating?"
            id={fieldId('willingToRelocate')}
            value={profile.willingToRelocate}
            onChange={(v) => set('willingToRelocate', v)}
          />
          <TriStateField
            label="Driver’s licence?"
            id={fieldId('driversLicense')}
            value={profile.driversLicense ?? null}
            onChange={(v) => set('driversLicense', v)}
          />
          {textField('securityClearance', 'Security clearance', {
            suggestions: SUGGESTIONS.securityClearance,
            placeholder: 'e.g. None, Secret',
          })}
          <Field label="Countries you can work in without sponsorship" className="sm:col-span-2">
            <input
              id={fieldId('authorizedCountries')}
              className={INPUT_CLASS}
              placeholder="e.g. United States, Canada"
              defaultValue={countriesText}
              key={countriesText}
              onBlur={(e) =>
                set(
                  'authorizedCountries',
                  e.target.value
                    .split(',')
                    .map((v) => v.trim())
                    .filter(Boolean),
                )
              }
            />
          </Field>
        </div>
      </ProfileSection>

      <ProfileSection
        icon={CalendarClock}
        title="Availability & pay"
        filled={filledCount(profile, SECTION_KEYS.pay)}
        total={SECTION_KEYS.pay.length}
        needed={neededIn(SECTION_KEYS.pay)}
        defaultOpen={neededIn(SECTION_KEYS.pay) > 0}
        hint="Skip any you would rather answer per application. Pay amounts are rounded to whole units."
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Employment status">
            <select
              id={fieldId('employmentStatus')}
              aria-label="Employment status"
              className={INPUT_CLASS}
              value={profile.employmentStatus ?? ''}
              onChange={(e) =>
                set('employmentStatus', e.target.value as ApplicantProfile['employmentStatus'])
              }
            >
              <option value="">Skip</option>
              <option value="employed">Employed</option>
              <option value="freelance">Self-employed</option>
              <option value="student">Student</option>
              <option value="unemployed">Not currently employed</option>
            </select>
          </Field>
          <div className="flex min-w-0 flex-col gap-1">
            <Field label="Can start">
              <select
                id={fieldId('startMode')}
                aria-label="Can start"
                className={INPUT_CLASS}
                value={profile.startMode ?? ''}
                onChange={(e) => set('startMode', e.target.value as ApplicantProfile['startMode'])}
              >
                <option value="">Skip</option>
                <option value="asap">As soon as possible</option>
                <option value="date">From a date</option>
              </select>
            </Field>
            {profile.startMode === 'date' ? (
              <>
                <input
                  id={fieldId('startDate')}
                  type="date"
                  aria-label="Start date"
                  className={INPUT_CLASS}
                  min={yearsFrom(new Date(), -1)}
                  max={yearsFrom(new Date(), 3)}
                  value={profile.startDate ?? ''}
                  onChange={(e) => set('startDate', e.target.value)}
                  onBlur={() => touch('startDate')}
                  {...errorProps('startDate')}
                />
                {errorText('startDate')}
              </>
            ) : null}
          </div>
          {textField('salaryExpectation', 'Salary expectation', {
            placeholder: 'e.g. $120k–$140k',
          })}
          <Field label="Currency for pay answers">
            <select
              id={fieldId('compCurrency')}
              aria-label="Currency for pay answers"
              className={INPUT_CLASS}
              value={profile.compCurrency ?? 'USD'}
              onChange={(e) => set('compCurrency', e.target.value)}
            >
              {PAY_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </Field>
          {numberField('currentSalary', 'Current yearly salary')}
          {numberField('expectedBonus', 'Expected yearly bonus')}
          <TriStateField
            label="Looking for equity?"
            id={fieldId('wantsEquity')}
            value={profile.wantsEquity ?? null}
            onChange={(v) => set('wantsEquity', v)}
          />
        </div>
      </ProfileSection>

      <ProfileSection
        icon={GraduationCap}
        title="Education"
        filled={filledCount(profile, SECTION_KEYS.education)}
        total={SECTION_KEYS.education.length}
        defaultOpen={false}
        hint="For forms that ask for a GPA."
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {numberField('gpa', 'GPA', { step: 0.01, placeholder: 'e.g. 3.7' })}
          <Field label="Out of">
            <select
              id={fieldId('gpaScale')}
              aria-label="GPA out of"
              className={INPUT_CLASS}
              value={profile.gpaScale ?? ''}
              onChange={(e) => {
                set('gpaScale', e.target.value ? Number(e.target.value) : null);
                touch('gpa');
              }}
            >
              <option value="">Pick a scale</option>
              {GPA_SCALES.map((scale) => (
                <option key={scale} value={scale}>
                  {scale.toFixed(scale % 1 ? 1 : 0)}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </ProfileSection>

      <ProfileSection
        icon={EyeOff}
        title="Voluntary EEO disclosures (optional)"
        filled={filledCount(profile, SECTION_KEYS.eeo)}
        total={SECTION_KEYS.eeo.length}
        defaultOpen={false}
        hint={`AI Apply fills these only on forms that ask, and only with your words here; “${DECLINE}” is always an answer.`}
        actions={
          <button
            type="button"
            data-testid="profile-decline-empty-eeo"
            onClick={() => {
              const eeoKeys = [
                'gender',
                'veteranStatus',
                'disabilityStatus',
                'raceEthnicity',
                'sexualOrientation',
                'transgender',
              ] as const;
              editRevRef.current += 1;
              setSavedAt(null);
              setDirty(true);
              setProfile((prev) => {
                const next = { ...prev };
                for (const key of eeoKeys) {
                  if (!next[key]?.trim()) next[key] = DECLINE;
                }
                return next;
              });
            }}
            className={cn(APPLY_CHIP, 'hover:text-ink')}
          >
            Set blank disclosures to “{DECLINE}”
          </button>
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {textField('gender', 'Gender', { suggestions: SUGGESTIONS.gender })}
          {textField('veteranStatus', 'Veteran status', { suggestions: SUGGESTIONS.veteranStatus })}
          {textField('disabilityStatus', 'Disability status', {
            suggestions: SUGGESTIONS.disabilityStatus,
          })}
          {textField('raceEthnicity', 'Race or ethnicity', {
            suggestions: SUGGESTIONS.raceEthnicity,
          })}
          {textField('sexualOrientation', 'Sexual orientation', {
            suggestions: SUGGESTIONS.sexualOrientation,
          })}
          {textField('transgender', 'Transgender', { suggestions: SUGGESTIONS.transgender })}
          {textField('nationality', 'Nationality or citizenship', { className: 'sm:col-span-3' })}
        </div>
      </ProfileSection>

      {inKit ? (
        // Save sits in the command row; with edits pending it also waits here,
        // so finishing the last field does not mean scrolling back to the top.
        dirty ? (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--jobs-hairline)] pt-3">
            <SaveHint invalid={visibleInvalid} />
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving || importing}
              className={APPLY_BTN_PRIMARY}
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              Save profile
            </button>
          </div>
        ) : null
      ) : (
        <div className="flex flex-wrap items-center gap-2 border-t border-[var(--jobs-hairline)] pt-3">
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving || importing}
            className={APPLY_BTN_PRIMARY}
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            Save profile
          </button>
          <button
            type="button"
            onClick={() => void handleDownloadKit()}
            disabled={exporting}
            className={APPLY_BTN_SECONDARY}
          >
            {exporting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            Download kit
          </button>
          {savedAt && (
            <span
              role="status"
              className="inline-flex items-center gap-1 text-[length:var(--fs-2xs)] font-medium text-good"
            >
              <Check className="h-3.5 w-3.5" aria-hidden />
              Saved
            </span>
          )}
          {!savedAt && dirty ? <SaveHint invalid={visibleInvalid} /> : null}
        </div>
      )}
    </div>
  );
}
