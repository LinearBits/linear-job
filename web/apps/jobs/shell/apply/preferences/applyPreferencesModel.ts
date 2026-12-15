import type { ApplyPreferences } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { AUTOPILOT_SOURCE_KEYS } from '@jobs/shell/jobs/data/jobLabels';

export const DEFAULT_PREFS: ApplyPreferences = {
  titles: [],
  locations: [],
  remotePref: 'any',
  matchFloor: 60,
  dailyCap: 5,
  sources: [],
  excludedCompanies: [],
  autopilotEnabled: false,
  experienceLevels: [],
  jobTypes: [],
  contractTypes: [],
  industries: [],
  locationPrefs: [],
  radiusKm: null,
  minSalary: null,
  minHourlyRate: null,
  salaryCurrency: 'USD',
  weeklyGoal: 10,
};

/** Fills fields a partial preferences object leaves out. */
export function withDefaults(p: Partial<ApplyPreferences>): ApplyPreferences {
  return { ...DEFAULT_PREFS, ...p } as ApplyPreferences;
}

/** The catalog's seniority vocabulary, in ladder order. */
export const EXPERIENCE_LEVELS: { value: string; label: string }[] = [
  { value: 'intern', label: 'Intern' },
  { value: 'entry', label: 'Entry' },
  { value: 'junior', label: 'Junior' },
  { value: 'mid', label: 'Mid' },
  { value: 'senior', label: 'Senior' },
  { value: 'lead', label: 'Lead' },
  { value: 'staff', label: 'Staff' },
  { value: 'principal', label: 'Principal' },
  { value: 'manager', label: 'Manager' },
  { value: 'director', label: 'Director' },
  { value: 'executive', label: 'Executive' },
];

export const JOB_TYPES: { value: string; label: string }[] = [
  { value: 'full_time', label: 'Full-time' },
  { value: 'part_time', label: 'Part-time' },
  { value: 'contract', label: 'Contract' },
  { value: 'temporary', label: 'Temporary' },
  { value: 'internship', label: 'Internship' },
];

export const CONTRACT_TYPES: { value: string; label: string }[] = [
  { value: 'w2', label: 'W2 Contract' },
  { value: 'c2c', label: 'C2C' },
  { value: '1099', label: '1099' },
  { value: 'contract_to_hire', label: 'Contract-to-Hire' },
  { value: 'freelance', label: 'Freelance' },
  { value: 'fractional', label: 'Fractional' },
];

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

/** Sources a user can scope autopilot to: the backend's providers and feeds. */
export const APPLY_SOURCE_KEYS = AUTOPILOT_SOURCE_KEYS;

/** Preference keys backed by a comma-separated free-text input. */
export type CsvField = 'titles' | 'industries' | 'excludedCompanies';

export function toCsv(list: string[]): string {
  return list.join(', ');
}
export function fromCsv(s: string): string[] {
  return s
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

/** Coerce a numeric input to an integer within [min,max], falling back on NaN/empty. */
export function clampInt(raw: string | number, min: number, max: number, fallback: number): number {
  // Number('') and Number('   ') are 0, not NaN, so an emptied input has to be
  // caught before the finite check or it silently persists as 0.
  const trimmed = typeof raw === 'string' ? raw.trim() : raw;
  if (trimmed === '') return fallback;
  const n = Math.round(Number(trimmed));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}
