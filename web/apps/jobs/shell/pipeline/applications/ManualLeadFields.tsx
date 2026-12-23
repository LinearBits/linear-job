import { cn } from '@/lib/utils/cn';
import {
  CONTRACT_TYPE_LABELS,
  LEAD_SOURCE_LABELS,
  PRIORITY_LABELS,
} from '@jobs/shell/jobs/data/jobLabels';
import type { ApplicationPriority } from '@jobs/shell/jobs/data/jobsApi';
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

export function EntryModeToggle({
  value,
  onChange,
}: {
  value: QuickAddEntryMode;
  onChange: (mode: QuickAddEntryMode) => void;
}) {
  const tabs = [
    { id: 'link', label: 'From job link' },
    { id: 'manual', label: 'Manual / recruiter lead' },
  ] as const;
  return (
    <div
      role="group"
      aria-label="How to add application"
      className="grid grid-cols-2 gap-1 rounded-lg bg-panel2 p-0.5"
    >
      {tabs.map((tab) => (
        <button
          tabIndex={0}
          key={tab.id}
          type="button"
          aria-pressed={value === tab.id}
          onClick={() => onChange(tab.id)}
          className={cn(
            'h-8 rounded-md text-[length:var(--fs-xs)] font-medium transition-colors',
            value === tab.id ? 'bg-panel text-ink shadow-xs' : 'text-ink3 hover:text-ink',
          )}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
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
  return (
    <label className="grid gap-1">
      <span className={LABEL}>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={FIELD}>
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
  return (
    <label className="grid gap-1">
      <span className={LABEL}>{label}</span>
      <input
        {...input}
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
      <div className="grid gap-3 sm:grid-cols-2">
        <LabeledInput
          label="Role"
          required
          value={title}
          onChange={onTitle}
          placeholder="e.g. Senior Go Contractor"
        />
        <LabeledInput
          label="Company or agency"
          required
          value={company}
          onChange={onCompany}
          placeholder="e.g. Stripe / Apex Staffing"
        />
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
          placeholder="85"
        />
        <LabeledInput
          label="Max pay"
          type="number"
          min={0}
          value={draft.compMax}
          onChange={set('compMax')}
          placeholder="110"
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
          placeholder="e.g. Austin, or Remote"
        />
        <LabeledInput
          label="Posting URL (optional)"
          value={link}
          onChange={onLink}
          placeholder="https://…"
        />
      </div>
      <LabeledInput
        label="Next action (optional)"
        value={draft.nextAction}
        onChange={set('nextAction')}
        placeholder="e.g. Send updated Go résumé"
      />
      <label className="grid gap-1">
        <span className={LABEL}>Notes (optional)</span>
        <textarea
          rows={2}
          value={draft.notes}
          onChange={(e) => set('notes')(e.target.value)}
          placeholder="Recruiter name, rate notes, interview timeline…"
          className={TEXTAREA}
        />
      </label>
    </>
  );
}
