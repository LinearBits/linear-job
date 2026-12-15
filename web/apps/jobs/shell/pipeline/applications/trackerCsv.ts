import { csvCell } from '@linearbits/shared/csv';
import { jobsHref, searchJobPath } from '@jobs/jobsPaths';
import { localIsoDate } from '@jobs/lib/format/isoDate';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { statusLabel } from '@jobs/shell/hub/applications/pipelineMeta';
import { triggerDownload } from '@jobs/shell/hub/resume-lab/applicantKitExport';
import { applicationCompany, applicationPlace, applicationTitle } from './applicationText';
import { isLocalId } from '@jobs/lib/persistence/localId';

/**
 * Quotes a cell when it needs it, and defuses text a spreadsheet would run as a
 * formula: titles and companies come from postings the reader does not control.
 */
export { csvCell };

/**
 * A time a spreadsheet reads as a date: local "YYYY-MM-DD HH:MM". Raw ISO
 * stamps with microseconds and offsets stay text in Excel and Sheets.
 */
export function csvDateTime(iso: string | null | undefined): string {
  const date = new Date(iso ?? '');
  if (!iso || Number.isNaN(date.getTime())) return '';
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

/**
 * The row's link: the page it was captured from, else its LinearBits posting —
 * which the CSV import reads back as the same catalog job.
 */
function rowUrl(app: Application, origin: string): string {
  if (app.sourceUrl) return app.sourceUrl;
  const jobId = app.job?.id || app.jobId;
  return jobId && origin && !isLocalId(jobId) ? `${origin}${jobsHref(searchJobPath(jobId))}` : '';
}

export function trackerCsv(
  applications: readonly Application[],
  origin = typeof window === 'undefined' ? '' : window.location.origin,
): string {
  const header = ['Title', 'Company', 'Stage', 'Location', 'Updated', 'Applied At', 'URL', 'Notes'];
  const rows = applications.map((app) => [
    applicationTitle(app),
    applicationCompany(app),
    statusLabel(app.status),
    applicationPlace(app) || '',
    csvDateTime(app.updatedAt),
    csvDateTime(app.appliedAt),
    rowUrl(app, origin),
    app.notes || '',
  ]);
  return [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
}

/** The rows on screen as a CSV; the byte-order mark keeps accents intact in Excel. */
export function downloadTrackerCsv(applications: readonly Application[], now = new Date()): void {
  triggerDownload(
    new Blob([`\uFEFF${trackerCsv(applications)}`], { type: 'text/csv;charset=utf-8' }),
    `linearbits-applications-${localIsoDate(now)}.csv`,
  );
}
