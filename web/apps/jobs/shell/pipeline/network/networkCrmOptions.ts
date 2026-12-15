import type { ContactLeadStatus, ContactRelationship } from '@jobs/shell/jobs/data/jobsApi';
import { LEAD_STATUS_LABELS } from '@jobs/shell/jobs/data/jobLabels';

export const FIELD =
  'h-8 w-full rounded-theme border border-edge bg-panel px-2.5 text-[length:var(--fs-xs)] text-ink placeholder:text-ink3 focus:border-edge2 focus:outline-none';

export const RELATIONSHIP_LABELS: Record<string, string> = {
  referral: 'Warm referral',
  recruiter: 'Recruiter',
  staffing_agency: 'Staffing agency',
  hiring_manager: 'Hiring manager',
  founder: 'Founder / Exec',
  colleague: 'Former colleague',
  alum: 'Alumni',
  friend: 'Friend',
  unknown: 'Contact',
};

export const RELATIONSHIP_OPTIONS: ReadonlyArray<[ContactRelationship, string]> = [
  ['referral', 'Referral'],
  ['recruiter', 'Recruiter'],
  ['staffing_agency', 'Staffing agency'],
  ['hiring_manager', 'Hiring manager'],
  ['founder', 'Founder / Exec'],
  ['colleague', 'Former colleague'],
  ['alum', 'Alum'],
  ['friend', 'Friend'],
];

export const LEAD_STATUS_OPTIONS: ReadonlyArray<[ContactLeadStatus, string]> = [
  ['new', LEAD_STATUS_LABELS.new ?? 'New'],
  ['reached_out', LEAD_STATUS_LABELS.reached_out ?? 'Reached out'],
  ['replied', LEAD_STATUS_LABELS.replied ?? 'Replied'],
  ['referred', LEAD_STATUS_LABELS.referred ?? 'Referred'],
  ['active', LEAD_STATUS_LABELS.active ?? 'Active'],
  ['cold', LEAD_STATUS_LABELS.cold ?? 'Cold'],
];
