import { triggerDownload } from '@jobs/shell/hub/resume-lab/applicantKitExport';
import { loadFormAdapter } from './forms';
import type { Claimant } from './formAdapter';
import { buildGenericWorkSearchLog } from './genericLog';
import type { StateWorkSearchSpec } from './stateRegistry';
import type { IsoDate, WeekGroup } from './workSearchEntries';

export type WorkSearchFormat = 'official' | 'generic' | 'csv';

export function workSearchFilename(
  spec: StateWorkSearchSpec,
  format: WorkSearchFormat,
  today: IsoDate,
): string {
  if (format === 'csv') {
    return `work-search-${spec.code}-${today}.csv`.toLowerCase();
  }
  const formTag =
    format === 'official' && spec.officialForm ? `-${spec.officialForm.split('_')[1]}` : '-log';
  return `work-search-${spec.code}${formTag}-${today}.pdf`.toLowerCase();
}

export interface ExportRequest {
  spec: StateWorkSearchSpec;
  format: WorkSearchFormat;
  claimant: Claimant;
  weeks: WeekGroup[];
  /** Only honored for single-copy official output; multi-copy always flattens. */
  keepFillable: boolean;
  today: IsoDate;
}

export async function buildWorkSearchPdf(req: ExportRequest): Promise<Uint8Array> {
  if (req.format === 'official' && req.spec.officialForm) {
    const adapter = await loadFormAdapter(req.spec.officialForm);
    const bytes = await adapter.loadBytes();
    return adapter.fill(bytes, req.claimant, req.weeks, { flatten: !req.keepFillable });
  }
  const claimantName = [req.claimant.firstName, req.claimant.middleInitial, req.claimant.lastName]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(' ');
  return buildGenericWorkSearchLog({
    claimantName,
    spec: req.spec,
    weeks: req.weeks,
    generatedOn: req.today,
  });
}

export function buildWorkSearchCsv(_spec: StateWorkSearchSpec, weeks: WeekGroup[]): string {
  const headers = [
    'Benefit Week Ending',
    'Contact Date',
    'Employer / Organization',
    'Position / Activity',
    'Method of Contact',
    'Contact Person',
    'Result / Status',
    'Notes',
  ];
  const rows: string[][] = [headers];
  for (const group of weeks) {
    for (const entry of group.entries) {
      rows.push([
        entry.weekEnding,
        entry.contactDate,
        entry.employerName,
        entry.typeOfWork,
        entry.methodOfContact,
        entry.personContacted,
        entry.resultShort,
        entry.resultLong,
      ]);
    }
  }
  return rows
    .map((row) =>
      row
        .map((cell) => {
          const text = String(cell ?? '');
          return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
        })
        .join(','),
    )
    .join('\r\n');
}

function exportWorkSearchCsv(spec: StateWorkSearchSpec, weeks: WeekGroup[], today: IsoDate): void {
  const csv = buildWorkSearchCsv(spec, weeks);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  triggerDownload(blob, workSearchFilename(spec, 'csv', today));
}

export async function exportWorkSearchRecords(req: ExportRequest): Promise<void> {
  if (req.format === 'csv') {
    exportWorkSearchCsv(req.spec, req.weeks, req.today);
    return;
  }
  const bytes = await buildWorkSearchPdf(req);
  const copy = new Uint8Array(bytes); // detach from pdf-lib's internal buffer
  triggerDownload(
    new Blob([copy.buffer], { type: 'application/pdf' }),
    workSearchFilename(req.spec, req.format, req.today),
  );
}

function escapeHtml(raw: string): string {
  return String(raw)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function printWorkSearchRecord(req: ExportRequest): void {
  if (typeof document === 'undefined') return;
  const claimantName = [req.claimant.firstName, req.claimant.middleInitial, req.claimant.lastName]
    .map((p) => p.trim())
    .filter(Boolean)
    .join(' ');
  const e = escapeHtml;

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Work Search Record - ${e(req.spec.name)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; font-size: 11pt; color: #111; padding: 24px; line-height: 1.4; }
    h1 { font-size: 18pt; margin: 0 0 4px; }
    .meta { font-size: 10pt; color: #555; margin-bottom: 20px; }
    .week-header { font-size: 12pt; font-weight: bold; margin-top: 16px; border-bottom: 1.5px solid #222; padding-bottom: 4px; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; margin-bottom: 16px; }
    th { text-align: left; font-size: 9pt; text-transform: uppercase; border-bottom: 1px solid #ccc; padding: 4px 8px; color: #444; }
    td { font-size: 10pt; border-bottom: 1px solid #eee; padding: 6px 8px; vertical-align: top; }
    @media print { body { padding: 0; } }
  </style>
</head>
<body>
  <h1>Unemployment Work Search Record</h1>
  <div class="meta">
    <strong>State:</strong> ${e(req.spec.name)} (${e(req.spec.code)}) &nbsp;|&nbsp;
    <strong>Claimant:</strong> ${claimantName ? e(claimantName) : '____________________'} &nbsp;|&nbsp;
    <strong>Generated:</strong> ${e(req.today)}
  </div>
  ${req.weeks
    .map(
      (w) => `
    <div class="week-header">Benefit Week Ending: ${e(w.weekEnding)} (${w.entries.length} ${
      w.entries.length === 1 ? 'activity' : 'activities'
    })</div>
    ${
      w.entries.length
        ? `
      <table>
        <thead>
          <tr>
            <th style="width: 15%">Date</th>
            <th style="width: 30%">Employer / Organization</th>
            <th style="width: 25%">Position / Topic</th>
            <th style="width: 15%">Method</th>
            <th style="width: 15%">Result</th>
          </tr>
        </thead>
        <tbody>
          ${w.entries
            .map(
              (entry) => `
            <tr>
              <td>${e(entry.contactDate)}</td>
              <td><strong>${e(entry.employerName)}</strong>${
                entry.personContacted ? `<br><small>${e(entry.personContacted)}</small>` : ''
              }</td>
              <td>${e(entry.typeOfWork)}</td>
              <td>${e(entry.methodOfContact)}</td>
              <td>${e(entry.resultShort)}</td>
            </tr>
          `,
            )
            .join('')}
        </tbody>
      </table>
    `
        : '<p style="font-style: italic; color: #666; margin: 8px 0 16px;">No activities recorded this week.</p>'
    }
  `,
    )
    .join('')}
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc) {
    iframe.remove();
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();

  setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      setTimeout(() => {
        iframe.remove();
      }, 1000);
    }
  }, 250);
}
