import {
  BadgeCheckIcon,
  CalendarClockIcon,
  ChevronRightIcon,
  ContactIcon,
  CopyIcon,
  EyeOffIcon,
  GraduationCapIcon,
  LanguagesIcon,
  Link2Icon,
  MapPinIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { ApplicantProfile } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { APPLY_CHIP, APPLY_INPUT as INPUT_CLASS, ApplyField as Field } from '../applyUi';
import { ApplicantPhotoField } from './ApplicantPhotoField';
import { ApplicantVaultDetails } from './ApplicantVaultDetails';
import { ProfileSection } from './ProfileSection';
import {
  DECLINE,
  GPA_SCALES,
  MIN_APPLICANT_AGE,
  PAY_CURRENCIES,
  SECTION_KEYS,
  SUGGESTIONS,
  filledCount,
  missingCoreFields,
  yearsFrom,
  type ProfileKey,
} from './applicantProfileModel';
import {
  ProfileFieldError,
  ProfileNumberField,
  ProfileTextField,
  TriStateField,
  profileErrorProps,
  type ProfileFieldBindings,
} from './ProfileFieldControls';

/** Folding sections of the applicant profile form (Contact through Voluntary EEO). */
export function ApplicantProfileSections({
  bindings,
  inKit,
  onCopyContactBlock,
  onPhotoChange,
  onDeclineEmptyEeo,
}: {
  bindings: ProfileFieldBindings;
  inKit: boolean;
  onCopyContactBlock: () => void;
  onPhotoChange: (hasPhoto: boolean) => void;
  onDeclineEmptyEeo: () => void;
}) {
  const { profile, set, touch, fieldId } = bindings;
  const missingCore = new Set<ProfileKey>(missingCoreFields(profile).map((field) => field.key));
  const neededIn = (keys: readonly ProfileKey[]) =>
    keys.filter((key) => missingCore.has(key)).length;
  const countriesText = (profile.authorizedCountries ?? []).join(', ');

  return (
    <>
      <ProfileSection
        icon={ContactIcon}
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
                  tabIndex={0}
                  type="button"
                  data-testid="copy-profile-contact-summary"
                  onClick={onCopyContactBlock}
                  className={cn(APPLY_CHIP, 'hover:text-ink')}
                >
                  <CopyIcon className="size-3" aria-hidden />
                  Copy
                </button>
              ),
            })}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <ProfileTextField
            bindings={bindings}
            field="fullName"
            label="Full name"
            placeholder="Priya Shah"
          />
          <ProfileTextField
            bindings={bindings}
            field="email"
            label="Personal email (kept private)"
            placeholder="priya@example.com"
            type="email"
          />
          <ProfileTextField
            bindings={bindings}
            field="phone"
            label="Phone"
            placeholder="+1 555 010 0199"
          />
          <ProfileTextField
            bindings={bindings}
            field="location"
            label="Location (city, state/country)"
            placeholder="Austin, Texas, United States"
          />
        </div>
        <details className="group/address rounded-lg border border-[var(--jobs-hairline)]">
          <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-1.5 text-[length:var(--fs-xs)] transition-colors hover:bg-[var(--jobs-muted-fill)] [&::-webkit-details-marker]:hidden">
            <MapPinIcon className="size-3.5 shrink-0 text-ink3" aria-hidden />
            <span className="min-w-0 flex-1 truncate font-medium text-ink">
              Street address, birth date and photo
            </span>
            <span className="shrink-0 text-[12px] tabular-nums text-ink3">
              {filledCount(profile, SECTION_KEYS.address)}/{SECTION_KEYS.address.length}
            </span>
            <ChevronRightIcon
              className="size-3.5 shrink-0 text-ink3 transition-transform group-open/address:rotate-90"
              aria-hidden
            />
          </summary>
          <div className="grid grid-cols-1 gap-3 border-t border-[var(--jobs-hairline)] p-3 sm:grid-cols-6">
            <p className="text-[12px] text-ink3 sm:col-span-6">Only for forms that ask for them.</p>
            <ProfileTextField
              bindings={bindings}
              field="address"
              label="Street address"
              placeholder="12 Garden Street"
              autoComplete="address-line1"
              className="sm:col-span-4"
            />
            <ProfileTextField
              bindings={bindings}
              field="addressLine2"
              label="Apartment, suite, unit"
              placeholder="Apt 4B"
              autoComplete="address-line2"
              className="sm:col-span-2"
            />
            <ProfileTextField
              bindings={bindings}
              field="city"
              label="City"
              placeholder="Austin"
              autoComplete="address-level2"
              className="sm:col-span-2"
            />
            <ProfileTextField
              bindings={bindings}
              field="region"
              label="State or province"
              placeholder="Texas"
              autoComplete="address-level1"
              className="sm:col-span-2"
            />
            <ProfileTextField
              bindings={bindings}
              field="postalCode"
              label="ZIP or postal code"
              placeholder="78701"
              autoComplete="postal-code"
              className="sm:col-span-2"
            />
            <ProfileTextField
              bindings={bindings}
              field="country"
              label="Country"
              placeholder="United States"
              autoComplete="country-name"
              className="sm:col-span-3"
            />
            <ProfileTextField
              bindings={bindings}
              field="dateOfBirth"
              label="Date of birth"
              type="date"
              autoComplete="bday"
              min="1900-01-01"
              max={yearsFrom(new Date(), -MIN_APPLICANT_AGE)}
              className="sm:col-span-3"
            />
            <div className="sm:col-span-6">
              <ApplicantPhotoField hasPhoto={Boolean(profile.hasPhoto)} onChange={onPhotoChange} />
            </div>
          </div>
        </details>
      </ProfileSection>

      <ProfileSection
        icon={Link2Icon}
        title="Links"
        filled={filledCount(profile, SECTION_KEYS.links)}
        total={SECTION_KEYS.links.length}
        needed={neededIn(SECTION_KEYS.links)}
        defaultOpen={neededIn(SECTION_KEYS.links) > 0}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <ProfileTextField
            bindings={bindings}
            field="linkedinUrl"
            label="LinkedIn URL"
            placeholder="https://linkedin.com/in/priya"
          />
          <ProfileTextField
            bindings={bindings}
            field="githubUrl"
            label="GitHub URL"
            placeholder="https://github.com/priya"
          />
          <ProfileTextField
            bindings={bindings}
            field="portfolioUrl"
            label="Portfolio URL"
            placeholder="https://example.com/priya"
          />
        </div>
      </ProfileSection>

      <ProfileSection
        icon={BadgeCheckIcon}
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
            label="Driver’s license?"
            id={fieldId('driversLicense')}
            value={profile.driversLicense ?? null}
            onChange={(v) => set('driversLicense', v)}
          />
          <ProfileTextField
            bindings={bindings}
            field="securityClearance"
            label="Security clearance"
            suggestions={SUGGESTIONS.securityClearance}
            placeholder="None"
          />
          <Field label="Countries you can work in without sponsorship" className="sm:col-span-2">
            <input
              id={fieldId('authorizedCountries')}
              name="authorizedCountries"
              className={INPUT_CLASS}
              placeholder="United States, Canada"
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
        icon={CalendarClockIcon}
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
              name="employmentStatus"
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
                name="startMode"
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
                  name="startDate"
                  type="date"
                  aria-label="Start date"
                  className={INPUT_CLASS}
                  min={yearsFrom(new Date(), -1)}
                  max={yearsFrom(new Date(), 3)}
                  value={profile.startDate ?? ''}
                  onChange={(e) => set('startDate', e.target.value)}
                  onBlur={() => touch('startDate')}
                  {...profileErrorProps(bindings, 'startDate')}
                />
                <ProfileFieldError bindings={bindings} field="startDate" />
              </>
            ) : null}
          </div>
          <ProfileTextField
            bindings={bindings}
            field="salaryExpectation"
            label="Salary expectation"
            placeholder="$120,000 to $140,000 a year"
          />
          <Field label="Currency for pay answers">
            <select
              id={fieldId('compCurrency')}
              name="compCurrency"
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
          <ProfileNumberField
            bindings={bindings}
            field="currentSalary"
            label="Current yearly salary"
          />
          <ProfileNumberField
            bindings={bindings}
            field="expectedBonus"
            label="Expected yearly bonus"
          />
          <TriStateField
            label="Looking for equity?"
            id={fieldId('wantsEquity')}
            value={profile.wantsEquity ?? null}
            onChange={(v) => set('wantsEquity', v)}
          />
        </div>
      </ProfileSection>

      <ProfileSection
        icon={LanguagesIcon}
        title="Names, notice, languages & certifications"
        filled={filledCount(profile, SECTION_KEYS.vault)}
        total={SECTION_KEYS.vault.length}
        defaultOpen={false}
        hint="For forms that split your name, or ask about notice, languages or certifications."
      >
        <ApplicantVaultDetails profile={profile} onChange={set} idFor={fieldId} />
      </ProfileSection>

      <ProfileSection
        icon={GraduationCapIcon}
        title="Education"
        filled={filledCount(profile, SECTION_KEYS.education)}
        total={SECTION_KEYS.education.length}
        defaultOpen={false}
        hint="For forms that ask for a GPA."
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <ProfileNumberField
            bindings={bindings}
            field="gpa"
            label="GPA"
            step={0.01}
            placeholder="3.7"
          />
          <Field label="Out of">
            <select
              id={fieldId('gpaScale')}
              name="gpaScale"
              aria-label="GPA out of"
              className={INPUT_CLASS}
              value={profile.gpaScale ?? ''}
              onChange={(e) => {
                set('gpaScale', e.target.value ? Number(e.target.value) : null);
                touch('gpa');
              }}
            >
              {profile.gpaScale == null ? <option value="">Not set</option> : null}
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
        icon={EyeOffIcon}
        title="Voluntary EEO disclosures (optional)"
        filled={filledCount(profile, SECTION_KEYS.eeo)}
        total={SECTION_KEYS.eeo.length}
        defaultOpen={false}
        hint={`AI Apply fills these only on forms that ask, and only with your words here; “${DECLINE}” is always an answer.`}
        actions={
          <button
            tabIndex={0}
            type="button"
            data-testid="profile-decline-empty-eeo"
            onClick={onDeclineEmptyEeo}
            className={cn(APPLY_CHIP, 'hover:text-ink')}
          >
            Set blank disclosures to “{DECLINE}”
          </button>
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <ProfileTextField
            bindings={bindings}
            field="gender"
            label="Gender"
            suggestions={SUGGESTIONS.gender}
          />
          <ProfileTextField
            bindings={bindings}
            field="veteranStatus"
            label="Veteran status"
            suggestions={SUGGESTIONS.veteranStatus}
          />
          <ProfileTextField
            bindings={bindings}
            field="disabilityStatus"
            label="Disability status"
            suggestions={SUGGESTIONS.disabilityStatus}
          />
          <ProfileTextField
            bindings={bindings}
            field="raceEthnicity"
            label="Race or ethnicity"
            suggestions={SUGGESTIONS.raceEthnicity}
          />
          <ProfileTextField
            bindings={bindings}
            field="sexualOrientation"
            label="Sexual orientation"
            suggestions={SUGGESTIONS.sexualOrientation}
          />
          <ProfileTextField
            bindings={bindings}
            field="transgender"
            label="Transgender"
            suggestions={SUGGESTIONS.transgender}
          />
          <ProfileTextField
            bindings={bindings}
            field="nationality"
            label="Nationality or citizenship"
            className="sm:col-span-3"
          />
        </div>
      </ProfileSection>
    </>
  );
}
