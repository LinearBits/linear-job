/**
 * @vitest-environment happy-dom
 */
import { describe, expect, it, vi } from 'vitest';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';

const download = vi.hoisted(() => ({ triggerDownload: vi.fn() }));
vi.mock('@jobs/shell/hub/resume-lab/applicantKitExport', () => download);

import { csvCell, csvDateTime, downloadTrackerCsv, trackerCsv } from './trackerCsv';
import { planCsvImport } from './trackerCsvImport';

const row: Application = {
  id: 'a',
  jobId: 'job-a',
  status: 'applied',
  notes: 'Called Sam, "great" chat\nNext: onsite',
  resumeId: null,
  resumeVariantId: null,
  jobTitle: '=HYPERLINK("https://evil.example","Apply")',
  jobCompany: 'Acme, Inc.',
  job: null,
  appliedAt: '2026-11-01T00:00:00Z',
  createdAt: '2026-11-01T00:00:00Z',
  updatedAt: '2026-11-02T00:00:00Z',
  sourceUrl: 'https://acme.example/jobs/1',
};

describe('tracker CSV', () => {
  it('quotes separators and defuses spreadsheet formulas', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('+1 555')).toBe("'+1 555");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('-2+3')).toBe("'-2+3");
  });

  it('writes one row per visible application', () => {
    const lines = trackerCsv([row]).split('\r\n');
    expect(lines[0]).toBe('Title,Company,Stage,Location,Updated,Applied At,URL,Notes');
    expect(lines[1]).toBe(
      `"'=HYPERLINK(""https://evil.example"",""Apply"")","Acme, Inc.",Applied,,${csvDateTime(row.updatedAt)},${csvDateTime(row.appliedAt)},https://acme.example/jobs/1,"Called Sam, ""great"" chat\nNext: onsite"`,
    );
    expect(lines).toHaveLength(2);
  });

  it('writes dates a spreadsheet reads, never raw ISO stamps', () => {
    expect(csvDateTime('2026-11-18T06:36:01.619182-06:00')).toMatch(/^2026-11-1[89] \d{2}:\d{2}$/);
    expect(csvDateTime(null)).toBe('');
    expect(csvDateTime('not a date')).toBe('');
  });

  it('links catalog roles to their posting so the export imports back', () => {
    const jobId = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';
    const catalog: Application = { ...row, jobId, jobTitle: 'Engineer' };
    delete catalog.sourceUrl;
    const csv = trackerCsv([catalog], window.location.origin);
    expect(csv).toContain(`${window.location.origin}/jobs/search?job=${jobId}`);
    const plan = planCsvImport(csv);
    expect(plan.rows[0]).toEqual(expect.objectContaining({ ok: true, jobId }));
  });

  it('downloads through the shared helper with a BOM and a dated name', async () => {
    // An evening export is named for the local day, not the UTC one.
    downloadTrackerCsv([row], new Date(2026, 10, 12, 21, 30));
    expect(download.triggerDownload).toHaveBeenCalledTimes(1);
    const [blob, filename] = download.triggerDownload.mock.calls[0] as [Blob, string];
    expect(filename).toBe('linearbits-applications-2026-11-12.csv');
    expect(blob.type).toBe('text/csv;charset=utf-8');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });
});
