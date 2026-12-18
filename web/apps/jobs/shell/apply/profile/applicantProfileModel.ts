import type { ApplicantProfile } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { toIsoDate } from '@jobs/shell/hub/workSearch/workSearchEntries';
import { VAULT_DETAIL_KEYS } from './ApplicantVaultDetails';

export type TextKey = {
  [K in keyof ApplicantProfile]-?: NonNullable<ApplicantProfile[K]> extends string ? K : never;
}[keyof ApplicantProfile];

export type NumberKey = 'currentSalary' | 'expectedBonus' | 'gpa';

export type ProfileKey = keyof ApplicantProfile;

export const PAY_CURRENCIES = [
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

export const GPA_SCALES = [4, 4.3, 5, 10, 20, 100] as const;
export const DECLINE = 'Prefer not to say';

/** Suggestions for the free-text self-identification answers; any wording is kept. */
export const SUGGESTIONS = {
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

export const EEO_DECLINE_KEYS = [
  'gender',
  'veteranStatus',
  'disabilityStatus',
  'raceEthnicity',
  'sexualOrientation',
  'transgender',
] as const;

export const EMPTY: ApplicantProfile = {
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

export type CoreKey =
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
export const CORE_FIELDS: { key: CoreKey; label: string }[] = [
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
export const URL_KEYS = ['linkedinUrl', 'githubUrl', 'portfolioUrl'] as const;
/** The server's ceiling for a pay amount. */
export const MAX_PAY = 10_000_000;
export const MIN_APPLICANT_AGE = 14;

/** Fields with a check, in the order they appear in the form (first gets focus). */
export const CHECKED_FIELDS = [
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
export const ADVISORY_WHEN_STORED = ['email', ...URL_KEYS] as const;
export type StoredContact = Pick<ApplicantProfile, (typeof ADVISORY_WHEN_STORED)[number]>;

export function storedContact(profile: ApplicantProfile | null | undefined): StoredContact {
  return {
    email: profile?.email ?? '',
    linkedinUrl: profile?.linkedinUrl ?? '',
    githubUrl: profile?.githubUrl ?? '',
    portfolioUrl: profile?.portfolioUrl ?? '',
  };
}

/** `now` moved by whole years, as a local `YYYY-MM-DD` date input value. */
export function yearsFrom(now: Date, years: number): string {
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

/** Core details still to fill: blank ones, and ones autofill could not use as typed. */
export function missingCoreFields(profile: ApplicantProfile): typeof CORE_FIELDS {
  const errors = profileFieldErrors(profile);
  return CORE_FIELDS.filter((field) => !isFilled(profile[field.key]) || errors[field.key]);
}

/** The fields behind each section, for its "3 of 4" count. */
export const SECTION_KEYS = {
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
  vault: VAULT_DETAIL_KEYS,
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

export function filledCount(profile: ApplicantProfile, keys: readonly ProfileKey[]): number {
  return keys.filter((key) => {
    const value = profile[key];
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === 'boolean') return key === 'hasPhoto' ? value : true;
    if (typeof value === 'number') return true;
    return typeof value === 'string' && value.trim() !== '';
  }).length;
}

/** Opens every folded section around a field, so focus lands on something visible. */
export function revealField(field: HTMLElement | null): void {
  for (let fold = field?.closest('details'); fold; fold = fold.parentElement?.closest('details')) {
    fold.open = true;
  }
}
