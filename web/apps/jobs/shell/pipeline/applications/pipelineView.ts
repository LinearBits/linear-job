import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { localDateOf } from '@jobs/shell/hub/workSearch/workSearchEntries';
import type { ApplicationMailIndex } from './useApplicationMail';

export const PIPELINE_PAGE_SIZES = [25, 50, 100] as const;

export function pipelinePage(raw: string | null): number {
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : 1;
}

export function pipelinePageSize(raw: string | null): number {
  const value = Number(raw);
  return PIPELINE_PAGE_SIZES.some((size) => size === value) ? value : 25;
}

export function pipelineDate(raw: string | null): string {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return '';
  const date = new Date(raw);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === raw ? raw : '';
}

/** The local day an application was sent, the calendar the date inputs use. */
function appliedDay(appliedAt: string | null | undefined): string {
  if (!appliedAt || /^\d{4}-\d{2}-\d{2}$/.test(appliedAt)) return appliedAt ?? '';
  return Number.isFinite(Date.parse(appliedAt)) ? localDateOf(appliedAt) : appliedAt.slice(0, 10);
}

export function filterPipelineRows(
  applications: readonly Application[],
  params: URLSearchParams,
  mail: ApplicationMailIndex,
): Application[] {
  const from = pipelineDate(params.get('from'));
  const to = pipelineDate(params.get('to'));
  return applications.filter((app) => {
    const activity = mail.get(app.id);
    const notes = Boolean(app.notes.trim());
    if (params.get('notes') === 'yes' && !notes) return false;
    if (params.get('notes') === 'no' && notes) return false;
    if (params.get('mail') === 'unread' && !activity?.unread) return false;
    if (params.get('mail') === 'reply' && activity?.lastDirection !== 'inbound') return false;
    if (params.get('mail') === 'waiting' && activity?.lastDirection !== 'outbound') return false;
    if (params.get('outcome') === 'rejected' && app.status !== 'rejected') return false;
    if (params.get('outcome') === 'no_response' && app.status !== 'no_response') return false;
    if (params.get('outcome') === 'tentative' && app.status !== 'tentative') return false;
    if (params.get('source') === 'forwarded' && app.captureSource !== 'forwarded_email')
      return false;
    if (params.get('outcome') === 'withdrawn' && app.status !== 'withdrawn') return false;
    if (params.get('source') === 'aiapply' && !app.notes.includes('Imported from AIApply.'))
      return false;
    const jobTypeFilter = params.get('jobType');
    if (jobTypeFilter) {
      const effectiveType = (app.employmentType || app.job?.employmentType || '').toLowerCase();
      if (effectiveType !== jobTypeFilter.toLowerCase()) return false;
    }
    const priorityFilter = params.get('priority');
    if (priorityFilter) {
      const effectivePriority = (app.priority || 'medium').toLowerCase();
      if (effectivePriority !== priorityFilter.toLowerCase()) return false;
    }
    const leadSourceFilter = params.get('leadSource');
    if (leadSourceFilter) {
      const effectiveSource = (app.leadSource || '').toLowerCase();
      if (effectiveSource !== leadSourceFilter.toLowerCase()) return false;
    }
    const workModeFilter = params.get('workMode');
    if (workModeFilter) {
      const effectiveMode = (app.workMode || app.job?.workMode || '').toLowerCase();
      if (effectiveMode !== workModeFilter.toLowerCase()) return false;
    }
    const applied = appliedDay(app.appliedAt);
    if ((from || to) && !applied) return false;
    if (from && applied! < from) return false;
    if (to && applied! > to) return false;
    return true;
  });
}

export const PIPELINE_FILTER_PARAMS = [
  'jobType',
  'priority',
  'leadSource',
  'workMode',
  'mail',
  'notes',
  'from',
  'to',
  'outcome',
  'source',
] as const;
