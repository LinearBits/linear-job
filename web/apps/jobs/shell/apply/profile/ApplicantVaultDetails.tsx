import { PlusIcon, XIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type {
  ApplicantProfile,
  ProfileCertification,
  ProfileLanguage,
} from '@jobs/lib/types/jobTypes';
import {
  APPLY_CHIP,
  APPLY_INPUT as INPUT_CLASS,
  APPLY_LABEL,
  ApplyField as Field,
} from '../applyUi';

const NOTICE_PERIODS = ['1 week', '2 weeks', '1 month', '2 months', '3 months'];

/** The vault fields this section edits (the server keeps them in the profile's extra). */
export const VAULT_DETAIL_KEYS = [
  'firstName',
  'lastName',
  'preferredName',
  'noticePeriod',
  'languages',
  'certifications',
] as const satisfies readonly (keyof ApplicantProfile)[];

type VaultDetailKey = (typeof VAULT_DETAIL_KEYS)[number];
type TextDetailKey = Exclude<VaultDetailKey, 'languages' | 'certifications'>;

/** The server's caps (`extension_vault.go`). */
export const MAX_LANGUAGES = 20;
export const MAX_CERTIFICATIONS = 30;
const PROFICIENCIES = ['Native', 'Fluent', 'Professional', 'Conversational', 'Basic'] as const;
const YEAR_PATTERN = /^(19|20)\d{2}$/;

/** True when a certification year is blank or a year like 2021, as the server accepts. */
export function validCertificationYear(year: string): boolean {
  const value = year.trim();
  return value === '' || YEAR_PATTERN.test(value);
}

/**
 * Split names, notice period, languages and certifications: what forms ask
 * for beyond the contact block. Edits go through the profile form's own
 * setter, so they save with the rest of the profile.
 */
export function ApplicantVaultDetails({
  profile,
  onChange,
  idFor,
}: {
  profile: ApplicantProfile;
  onChange: <K extends VaultDetailKey>(key: K, value: ApplicantProfile[K]) => void;
  idFor: (key: VaultDetailKey) => string;
}) {
  const languages = profile.languages ?? [];
  const certifications = profile.certifications ?? [];
  const setLanguage = (index: number, patch: Partial<ProfileLanguage>) =>
    onChange(
      'languages',
      languages.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    );
  const setCertification = (index: number, patch: Partial<ProfileCertification>) =>
    onChange(
      'certifications',
      certifications.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    );

  const text = (
    key: TextDetailKey,
    label: string,
    placeholder: string,
    suggestions?: readonly string[],
  ) => (
    <Field label={label}>
      <input
        id={idFor(key)}
        name={key}
        list={suggestions ? `${idFor(key)}-options` : undefined}
        className={INPUT_CLASS}
        value={profile[key] ?? ''}
        placeholder={placeholder}
        maxLength={key === 'noticePeriod' ? 120 : 200}
        onChange={(e) => onChange(key, e.target.value)}
      />
      {suggestions ? (
        <datalist id={`${idFor(key)}-options`}>
          {suggestions.map((option) => (
            <option key={option} value={option} />
          ))}
        </datalist>
      ) : null}
    </Field>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {text('firstName', 'First name', 'Priya')}
        {text('lastName', 'Last name', 'Shah')}
        {text('preferredName', 'Preferred name (optional)', 'Pri')}
        {text('noticePeriod', 'Notice period', '2 weeks', NOTICE_PERIODS)}
      </div>

      <fieldset className="flex flex-col gap-2" id={idFor('languages')}>
        <legend className={cn(APPLY_LABEL, 'mb-1')}>Languages</legend>
        {languages.map((item, index) => (
          <div key={index} className="flex flex-wrap items-center gap-2">
            <input
              name={`language-${index}`}
              aria-label={`Language ${index + 1}`}
              className={cn(INPUT_CLASS, 'min-w-0 flex-1')}
              value={item.language}
              maxLength={120}
              placeholder="Spanish"
              onChange={(e) => setLanguage(index, { language: e.target.value })}
            />
            <select
              name={`language-proficiency-${index}`}
              aria-label={`Proficiency for language ${index + 1}`}
              className={cn(INPUT_CLASS, 'w-40')}
              value={item.proficiency}
              onChange={(e) => setLanguage(index, { proficiency: e.target.value })}
            >
              {!item.proficiency ? <option value="">Proficiency</option> : null}
              {PROFICIENCIES.map((level) => (
                <option key={level} value={level}>
                  {level}
                </option>
              ))}
              {item.proficiency &&
              !(PROFICIENCIES as readonly string[]).includes(item.proficiency) ? (
                <option value={item.proficiency}>{item.proficiency}</option>
              ) : null}
            </select>
            <button
              tabIndex={0}
              type="button"
              aria-label={`Remove language ${index + 1}`}
              className="grid size-8 place-items-center rounded-md text-ink3 hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
              onClick={() =>
                onChange(
                  'languages',
                  languages.filter((_, i) => i !== index),
                )
              }
            >
              <XIcon className="size-3.5" aria-hidden />
            </button>
          </div>
        ))}
        {languages.length < MAX_LANGUAGES ? (
          <button
            tabIndex={0}
            type="button"
            className={cn(APPLY_CHIP, 'self-start hover:text-ink')}
            onClick={() =>
              onChange('languages', [...languages, { language: '', proficiency: 'Professional' }])
            }
          >
            <PlusIcon className="size-3" aria-hidden />
            Add language
          </button>
        ) : null}
      </fieldset>

      <fieldset className="flex flex-col gap-2" id={idFor('certifications')}>
        <legend className={cn(APPLY_LABEL, 'mb-1')}>Certifications</legend>
        {certifications.map((item, index) => {
          const badYear = !validCertificationYear(String(item.year ?? ''));
          return (
            <div key={index} className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  name={`certification-name-${index}`}
                  aria-label={`Certification ${index + 1}`}
                  className={cn(INPUT_CLASS, 'min-w-0 flex-1')}
                  value={item.name}
                  maxLength={120}
                  placeholder="AWS Solutions Architect"
                  onChange={(e) => setCertification(index, { name: e.target.value })}
                />
                <input
                  name={`certification-issuer-${index}`}
                  aria-label={`Issuer for certification ${index + 1}`}
                  className={cn(INPUT_CLASS, 'min-w-0 flex-1')}
                  value={item.issuer}
                  maxLength={120}
                  placeholder="Issuer"
                  onChange={(e) => setCertification(index, { issuer: e.target.value })}
                />
                <input
                  name={`certification-year-${index}`}
                  aria-label={`Year for certification ${index + 1}`}
                  className={cn(INPUT_CLASS, 'w-24')}
                  inputMode="numeric"
                  maxLength={4}
                  value={String(item.year ?? '')}
                  placeholder="Year"
                  onChange={(e) => setCertification(index, { year: e.target.value })}
                  {...(badYear ? { 'aria-invalid': true } : {})}
                />
                <button
                  tabIndex={0}
                  type="button"
                  aria-label={`Remove certification ${index + 1}`}
                  className="grid size-8 place-items-center rounded-md text-ink3 hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
                  onClick={() =>
                    onChange(
                      'certifications',
                      certifications.filter((_, i) => i !== index),
                    )
                  }
                >
                  <XIcon className="size-3.5" aria-hidden />
                </button>
              </div>
              {badYear ? (
                <p className="text-[length:var(--fs-2xs)] leading-4 text-bad">
                  Enter a year like 2021.
                </p>
              ) : null}
            </div>
          );
        })}
        {certifications.length < MAX_CERTIFICATIONS ? (
          <button
            tabIndex={0}
            type="button"
            className={cn(APPLY_CHIP, 'self-start hover:text-ink')}
            onClick={() =>
              onChange('certifications', [...certifications, { name: '', issuer: '', year: '' }])
            }
          >
            <PlusIcon className="size-3" aria-hidden />
            Add certification
          </button>
        ) : null}
      </fieldset>
    </div>
  );
}
