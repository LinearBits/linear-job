import {
  CONTRACT_TYPE_LABELS,
  LEAD_SOURCE_LABELS,
  PRIORITY_LABELS,
} from '@jobs/shell/jobs/data/jobLabels';
import type { ApplicationPriority } from '@jobs/shell/jobs/data/jobsApi';
import { resolveDynamicText } from '@linearbits/shared/templates';
import { SuggestionChips } from '@jobs/shell/hub/templates/Suggestions';
import { NEXT_ACTIONS } from './applicationNoteTemplates';
import type { ManualApplicationInput } from './manualApplicationsApi';
import { followUpInstant } from '../followUpDay';

export const FIELD =
  'h-9 w-full min-w-0 rounded-theme border border-edge bg-panel px-2.5 text-[length:var(--fs-sm)] text-ink placeholder:text-ink3 focus:border-edge2 focus:outline-none focus:ring-2 focus:ring-[var(--jh-glow)]';

export const LABEL = 'text-[length:var(--fs-xs)] font-medium text-ink2';

const TEXTAREA =
  'w-full rounded-theme border border-edge bg-panel p-2 text-[length:var(--fs-xs)] text-ink placeholder:text-ink3 focus:border-edge2 focus:outline-none focus:ring-2 focus:ring-[var(--jh-glow)]';

export type QuickAddEntryMode = 'link' | 'manual';

export interface ManualLeadDraft {
  employmentType: string;
  contractType: string;
  workMode: string;
  priority: ApplicationPriority;
  leadSource: string;
  compMin: string;
  compMax: string;
  compUnit: string;
  nextFollowUp: string;
  nextAction: string;
  notes: string;
}

export const EMPTY_MANUAL_LEAD: ManualLeadDraft = {
  employmentType: 'full_time',
  contractType: '',
  workMode: 'remote',
  priority: 'medium',
  leadSource: 'recruiter_inbound',
  compMin: '',
  compMax: '',
  compUnit: 'year',
  nextFollowUp: '',
  nextAction: '',
  notes: '',
};

export const MANUAL_LEAD_PRESETS: ReadonlyArray<{
  id: string;
  label: string;
  patch: Partial<ManualLeadDraft>;
}> = [
  {
    id: 'full_time',
    label: 'Full-time role',
    patch: {
      employmentType: 'full_time',
      contractType: '',
      workMode: 'remote',
      leadSource: 'company_site',
      compUnit: 'year',
    },
  },
  {
    id: 'hourly_contract',
    label: 'Hourly contract',
    patch: {
      employmentType: 'contract',
      contractType: 'w2',
      workMode: 'remote',
      leadSource: 'staffing_agency',
      compUnit: 'hour',
    },
  },
  {
    id: 'recruiter_inbound',
    label: 'Recruiter inbound',
    patch: {
      employmentType: 'full_time',
      contractType: '',
      workMode: 'remote',
      leadSource: 'recruiter_inbound',
      compUnit: 'year',
    },
  },
  {
    id: 'referral',
    label: 'Referral',
    patch: {
      employmentType: 'full_time',
      contractType: '',
      leadSource: 'referral',
      priority: 'high',
      compUnit: 'year',
    },
  },
  {
    id: 'freelance',
    label: 'Freelance project',
    patch: {
      employmentType: 'contract',
      contractType: 'freelance',
      workMode: 'remote',
      leadSource: 'cold_outreach',
      compUnit: 'day',
    },
  },
  {
    id: 'internship',
    label: 'Internship',
    patch: {
      employmentType: 'internship',
      contractType: '',
      workMode: 'on_site',
      leadSource: 'company_site',
      compUnit: 'month',
    },
  },
  {
    id: 'part_time',
    label: 'Part-time',
    patch: {
      employmentType: 'part_time',
      contractType: '',
      leadSource: 'job_board',
      compUnit: 'hour',
    },
  },
];

function wholeAmount(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const n = Math.round(Number(trimmed));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** The lead fields of a manual application, without empty values. */
export function manualLeadPayload(
  draft: ManualLeadDraft,
): Omit<ManualApplicationInput, 'title' | 'company' | 'location' | 'url' | 'status'> {
  const compMin = wholeAmount(draft.compMin);
  const compMax = wholeAmount(draft.compMax);
  const nextFollowUpAt = followUpInstant(draft.nextFollowUp);
  return {
    priority: draft.priority,
    ...(draft.notes.trim() ? { notes: draft.notes.trim() } : {}),
    ...(draft.employmentType ? { employmentType: draft.employmentType } : {}),
    ...(draft.contractType ? { contractType: draft.contractType } : {}),
    ...(draft.workMode ? { workMode: draft.workMode } : {}),
    ...(compMin != null ? { compMin } : {}),
    ...(compMax != null ? { compMax } : {}),
    ...(compMin != null || compMax != null
      ? { compCurrency: 'USD', compUnit: draft.compUnit }
      : {}),
    ...(draft.leadSource ? { leadSource: draft.leadSource } : {}),
    ...(nextFollowUpAt ? { nextFollowUpAt } : {}),
    ...(draft.nextAction.trim() ? { nextAction: draft.nextAction.trim() } : {}),
  };
}

function LabeledSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<readonly [string, string]>;
}) {
  const name = label.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return (
    <label className="grid gap-1">
      <span className={LABEL}>{label}</span>
      <select
        name={name}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={FIELD}
      >
        {options.map(([optionValue, optionLabel]) => (
          <option key={optionValue} value={optionValue}>
            {optionLabel}
          </option>
        ))}
      </select>
    </label>
  );
}

function LabeledInput({
  label,
  value,
  onChange,
  ...input
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'className'>) {
  const name = input.name ?? label.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return (
    <label className="grid gap-1">
      <span className={LABEL}>{label}</span>
      <input
        {...input}
        name={name}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={FIELD}
      />
    </label>
  );
}

const EMPLOYMENT_OPTIONS = [
  ['', 'Not specified'],
  ['full_time', 'Full-time'],
  ['contract', 'Contract'],
  ['part_time', 'Part-time'],
  ['temporary', 'Temporary'],
  ['internship', 'Internship'],
] as const;

const WORK_MODE_OPTIONS = [
  ['', 'Not specified'],
  ['remote', 'Remote'],
  ['hybrid', 'Hybrid'],
  ['on_site', 'On-site'],
] as const;

const COMP_UNIT_OPTIONS = [
  ['hour', '/hour'],
  ['year', '/year'],
  ['month', '/month'],
  ['day', '/day'],
] as const;

/** Example pay for each unit, so the size of the number is clear. */
const PAY_EXAMPLES: Record<string, readonly [string, string]> = {
  hour: ['85', '110'],
  day: ['600', '750'],
  month: ['4500', '6000'],
  year: ['110000', '130000'],
};

/** Role, company and lead details for an application that has no posting link. */
export function ManualLeadFields({
  title,
  company,
  location,
  link,
  onTitle,
  onCompany,
  onLocation,
  onLink,
  draft,
  onDraft,
}: {
  title: string;
  company: string;
  location: string;
  link: string;
  onTitle: (value: string) => void;
  onCompany: (value: string) => void;
  onLocation: (value: string) => void;
  onLink: (value: string) => void;
  draft: ManualLeadDraft;
  onDraft: (next: ManualLeadDraft) => void;
}) {
  const set =
    <K extends keyof ManualLeadDraft>(key: K) =>
    (value: ManualLeadDraft[K]) =>
      onDraft({ ...draft, [key]: value });
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <LabeledInput
          label="Role"
          required
          value={title}
          onChange={onTitle}
          placeholder="Senior Go Contractor"
        />
        <LabeledInput
          label="Company or agency"
          required
          value={company}
          onChange={onCompany}
          placeholder="Apex Staffing"
        />
      </div>
      <details className="rounded-lg border border-edge bg-panel2/40">
        <summary className="cursor-pointer px-3 py-2.5 text-sm font-medium text-ink2 hover:text-ink">
          Job details, pay and follow-up
        </summary>
        <div className="grid gap-3 px-3 pb-3">
          <div
            role="group"
            aria-label="Quick-fill lead presets"
            className="flex flex-wrap items-center gap-1.5"
          >
            <span className="text-[length:var(--fs-xs)] font-medium text-ink3">Preset:</span>
            {MANUAL_LEAD_PRESETS.map((preset) => (
              <button
                tabIndex={0}
                key={preset.id}
                type="button"
                onClick={() => onDraft({ ...draft, ...preset.patch })}
                className="rounded-md border border-edge bg-panel2 px-2 py-0.5 text-[length:var(--fs-xs)] font-medium text-ink2 transition-colors hover:border-edge2 hover:bg-panel hover:text-ink"
              >
                {preset.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <LabeledSelect
              label="Job type"
              value={draft.employmentType}
              onChange={set('employmentType')}
              options={EMPLOYMENT_OPTIONS}
            />
            <LabeledSelect
              label="Contract subtype"
              value={draft.contractType}
              onChange={set('contractType')}
              options={[['', 'None'], ...Object.entries(CONTRACT_TYPE_LABELS)]}
            />
            <LabeledSelect
              label="Priority"
              value={draft.priority}
              onChange={(value) => set('priority')(value as ApplicationPriority)}
              options={Object.entries(PRIORITY_LABELS)}
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <LabeledSelect
              label="Lead source"
              value={draft.leadSource}
              onChange={set('leadSource')}
              options={Object.entries(LEAD_SOURCE_LABELS)}
            />
            <LabeledSelect
              label="Work mode"
              value={draft.workMode}
              onChange={set('workMode')}
              options={WORK_MODE_OPTIONS}
            />
            <LabeledInput
              label="Follow-up date"
              type="date"
              value={draft.nextFollowUp}
              onChange={set('nextFollowUp')}
            />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <LabeledInput
              label="Min pay"
              type="number"
              min={0}
              value={draft.compMin}
              onChange={set('compMin')}
              placeholder={PAY_EXAMPLES[draft.compUnit]?.[0]}
            />
            <LabeledInput
              label="Max pay"
              type="number"
              min={0}
              value={draft.compMax}
              onChange={set('compMax')}
              placeholder={PAY_EXAMPLES[draft.compUnit]?.[1]}
            />
            <LabeledSelect
              label="Unit"
              value={draft.compUnit}
              onChange={set('compUnit')}
              options={COMP_UNIT_OPTIONS}
            />
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <LabeledInput
              label="Location (optional)"
              value={location}
              onChange={onLocation}
              placeholder="Austin, or Remote"
            />
            <LabeledInput
              label="Posting URL (optional)"
              value={link}
              onChange={onLink}
              placeholder="https://jobs.example.com/4821"
            />
          </div>
          <LabeledInput
            label="Next action (optional)"
            value={draft.nextAction}
            onChange={set('nextAction')}
            placeholder="Send Mona the Go version of my résumé"
          />
          <SuggestionChips
            label="Common next actions"
            options={NEXT_ACTIONS.map((action) => action.label)}
            value={draft.nextAction}
            onPick={(label) => {
              const action = NEXT_ACTIONS.find((item) => item.label === label);
              onDraft({
                ...draft,
                nextAction: label,
                ...(action && !draft.nextFollowUp
                  ? { nextFollowUp: resolveDynamicText(action.due) }
                  : {}),
              });
            }}
          />
        </div>
      </details>
      <label className="grid gap-1">
        <span className={LABEL}>Notes (optional)</span>
        <textarea
          name="leadNotes"
          rows={2}
          value={draft.notes}
          onChange={(e) => set('notes')(e.target.value)}
          placeholder="Mona Adel from Apex called. Six months, Go, starts in March."
          className={TEXTAREA}
        />
      </label>
    </>
  );
}
