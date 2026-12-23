import { useId } from 'react';
import { CheckCircle2Icon, ContactIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { rovingKeyDown } from '@/lib/utils/rovingFocus';
import type { ApplicantProfile } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import {
  APPLY_CHIP,
  APPLY_INPUT as INPUT_CLASS,
  APPLY_LABEL,
  ApplyField as Field,
} from '../applyUi';
import {
  CORE_FIELDS,
  MAX_PAY,
  missingCoreFields,
  type CoreKey,
  type NumberKey,
  type TextKey,
} from './applicantProfileModel';

export interface ProfileFieldBindings {
  profile: ApplicantProfile;
  set: <K extends keyof ApplicantProfile>(key: K, value: ApplicantProfile[K]) => void;
  touch: (key: keyof ApplicantProfile) => void;
  fieldId: (key: keyof ApplicantProfile) => string;
  shownError: (key: keyof ApplicantProfile) => string | undefined;
  isAdvisory: (key: keyof ApplicantProfile) => boolean;
}

export function profileErrorProps(
  bindings: ProfileFieldBindings,
  key: keyof ApplicantProfile,
): { 'aria-invalid'?: true; 'aria-describedby'?: string } {
  return bindings.shownError(key)
    ? {
        ...(bindings.isAdvisory(key) ? {} : { 'aria-invalid': true as const }),
        'aria-describedby': `${bindings.fieldId(key)}-error`,
      }
    : {};
}

export function ProfileFieldError({
  bindings,
  field,
}: {
  bindings: ProfileFieldBindings;
  field: keyof ApplicantProfile;
}) {
  const message = bindings.shownError(field);
  if (!message) return null;
  const advisory = bindings.isAdvisory(field);
  return (
    <p
      id={`${bindings.fieldId(field)}-error`}
      className={cn('text-[length:var(--fs-2xs)] leading-4', advisory ? 'text-warn' : 'text-bad')}
    >
      {advisory ? `${message} Autofill pastes it as saved until you change it.` : message}
    </p>
  );
}

export function ProfileTextField({
  bindings,
  field,
  label,
  type,
  placeholder,
  className,
  suggestions,
  autoComplete,
  min,
  max,
}: {
  bindings: ProfileFieldBindings;
  field: TextKey;
  label: string;
  type?: string;
  placeholder?: string;
  className?: string;
  suggestions?: readonly string[];
  autoComplete?: string;
  min?: string;
  max?: string;
}) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1', className)}>
      <Field label={label}>
        <input
          id={bindings.fieldId(field)}
          className={INPUT_CLASS}
          {...(type ? { type } : {})}
          {...(placeholder ? { placeholder } : {})}
          {...(autoComplete ? { autoComplete } : {})}
          {...(min ? { min } : {})}
          {...(max ? { max } : {})}
          {...(suggestions ? { list: `${bindings.fieldId(field)}-options` } : {})}
          value={(bindings.profile[field] as string | undefined) ?? ''}
          onChange={(e) => bindings.set(field, e.target.value as ApplicantProfile[typeof field])}
          onBlur={() => bindings.touch(field)}
          {...profileErrorProps(bindings, field)}
        />
        {suggestions ? (
          <datalist id={`${bindings.fieldId(field)}-options`}>
            {suggestions.map((option) => (
              <option key={option} value={option} />
            ))}
          </datalist>
        ) : null}
      </Field>
      <ProfileFieldError bindings={bindings} field={field} />
    </div>
  );
}

export function ProfileNumberField({
  bindings,
  field,
  label,
  step,
  placeholder,
}: {
  bindings: ProfileFieldBindings;
  field: NumberKey;
  label: string;
  step?: number;
  placeholder?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Field label={label}>
        <input
          id={bindings.fieldId(field)}
          type="number"
          min={0}
          step={step ?? 0.01}
          {...(field === 'gpa' ? {} : { max: MAX_PAY })}
          inputMode="decimal"
          className={cn(INPUT_CLASS, 'tabular-nums')}
          placeholder={placeholder ?? 'Skip'}
          value={bindings.profile[field] ?? ''}
          onChange={(e) => {
            const raw = e.target.value.trim();
            const n = Number(raw);
            const next = raw === '' || !Number.isFinite(n) ? null : n;
            bindings.set(field, next);
            if (field === 'gpa' && next != null && bindings.profile.gpaScale == null) {
              bindings.set('gpaScale', 4);
            }
          }}
          onBlur={() => bindings.touch(field)}
          {...profileErrorProps(bindings, field)}
        />
      </Field>
      <ProfileFieldError bindings={bindings} field={field} />
    </div>
  );
}

const TRI_STATE_OPTIONS = [
  { id: 'yes', label: 'Yes', value: true },
  { id: 'no', label: 'No', value: false },
  { id: 'unset', label: 'Skip', value: null },
] as const;

/** A Yes / No / Skip question: a radio group named by the question, not a label wrapper. */
export function TriStateField({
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
export function ProfileCompleteness({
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
                  tabIndex={0}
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
          <CheckCircle2Icon className="size-3.5 shrink-0 text-good" aria-hidden />
          Every core detail is filled in, so autofill can answer the usual form fields.
        </p>
      )}
    </div>
  );
}

/** The same completeness as a command-row pill; its popover lists each gap. */
export function CompletenessPill({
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
      icon={missing.length === 0 ? CheckCircle2Icon : ContactIcon}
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

/** Beside Save: how many checked fields still need fixing, else that edits wait. */
export function SaveHint({ invalid }: { invalid: number }) {
  return invalid > 0 ? (
    <span role="status" className="mr-auto text-[12px] font-medium text-bad">
      Fix {invalid === 1 ? '1 field' : `${invalid} fields`} to save
    </span>
  ) : (
    <span className="mr-auto text-[12px] font-medium text-ink3">Unsaved changes</span>
  );
}
