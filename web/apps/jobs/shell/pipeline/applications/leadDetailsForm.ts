import type {
  Application,
  ApplicationPatch,
  ApplicationPriority,
} from '@jobs/shell/jobs/data/jobsApi';
import { followUpInstant, localDay } from '../followUpDay';

/** The lead-details form as the inputs hold it. */
export interface LeadForm {
  priority: ApplicationPriority;
  employmentType: string;
  contractType: string;
  workMode: string;
  compMin: string;
  compMax: string;
  compCurrency: string;
  compUnit: string;
  leadSource: string;
  tagsText: string;
  nextFollowUp: string;
  nextAction: string;
}

export type LeadField = keyof LeadForm;

/** The form for a stored row, with the defaults the inputs show for blanks. */
export function leadForm(app: Application): LeadForm {
  return {
    priority: app.priority ?? 'medium',
    employmentType: app.employmentType || app.job?.employmentType || '',
    contractType: app.contractType || app.job?.contractType || '',
    workMode: app.workMode || app.job?.workMode || '',
    compMin: app.compMin != null ? String(app.compMin) : '',
    compMax: app.compMax != null ? String(app.compMax) : '',
    compCurrency: app.compCurrency || app.job?.salaryCurrency || 'USD',
    compUnit: app.compUnit || '',
    leadSource: app.leadSource || '',
    tagsText: (app.tags ?? []).join(', '),
    nextFollowUp: localDay(app.nextFollowUpAt),
    nextAction: app.nextAction || '',
  };
}

function wholeAmount(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Math.round(Number(trimmed));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function wireValue(form: LeadForm, field: LeadField): ApplicationPatch {
  switch (field) {
    case 'compMin':
      return { compMin: wholeAmount(form.compMin) };
    case 'compMax':
      return { compMax: wholeAmount(form.compMax) };
    case 'tagsText':
      return {
        tags: form.tagsText
          .split(',')
          .map((tag) => tag.trim())
          .filter(Boolean),
      };
    case 'nextFollowUp':
      return { nextFollowUpAt: followUpInstant(form.nextFollowUp) };
    case 'nextAction':
      return { nextAction: form.nextAction.trim() };
    case 'priority':
      return { priority: form.priority };
    default:
      return { [field]: form[field] } as ApplicationPatch;
  }
}

/**
 * Only what the member changed: fields they edited whose value differs from the
 * stored row. Untouched fields, defaults and job-derived values are never sent,
 * so they cannot conflict with, or overwrite, a save made elsewhere.
 */
export function leadPatch(
  form: LeadForm,
  stored: LeadForm,
  edited: ReadonlySet<LeadField>,
): ApplicationPatch {
  let patch: ApplicationPatch = {};
  for (const field of edited) {
    if (form[field] !== stored[field]) patch = { ...patch, ...wireValue(form, field) };
  }
  return patch;
}

/** Pay saved on a row with no currency takes the form's, so it never shows as a bare number. */
export function withPayCurrency(
  patch: ApplicationPatch,
  form: LeadForm,
  app: Application,
): ApplicationPatch {
  const setsPay = patch.compMin != null || patch.compMax != null;
  if (!setsPay || app.compCurrency || patch.compCurrency) return patch;
  return { ...patch, compCurrency: form.compCurrency };
}

/** The stored row's values, except the fields the member is still editing. */
export function followStored(
  draft: LeadForm,
  stored: LeadForm,
  edited: ReadonlySet<LeadField>,
): LeadForm {
  let next = draft;
  for (const field of Object.keys(stored) as LeadField[]) {
    if (!edited.has(field) && next[field] !== stored[field]) {
      next = { ...next, [field]: stored[field] };
    }
  }
  return next;
}
