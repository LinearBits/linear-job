import './forms/templateAssets.testSupport';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';

vi.mock('@jobs/shell/hub/resume-lab/applicantKitExport', () => ({ triggerDownload: vi.fn() }));

import { triggerDownload } from '@jobs/shell/hub/resume-lab/applicantKitExport';
import { stateSpec, WORK_SEARCH_STATES } from './stateRegistry';
import { hasFormTemplate } from './forms/templateAssets';
import { deriveRow, groupByWeek, partitionEligible } from './workSearchEntries';
import {
  buildWorkSearchPdf,
  exportWorkSearchRecords,
  printWorkSearchRecord,
  workSearchFilename,
  type ExportRequest,
} from './workSearchExport';

const CLAIMANT = { firstName: 'Ada', middleInitial: 'B', lastName: 'Lovelace' };

function app(
  id: string,
  appliedAt: string | null,
  overrides: Partial<Application> = {},
): Application {
  return {
    id,
    jobId: `job-${id}`,
    status: 'applied',
    notes: '',
    resumeId: null,
    resumeVariantId: null,
    jobTitle: 'Frontend Engineer',
    jobCompany: 'Acme Corp',
    job: null,
    appliedAt,
    createdAt: appliedAt ?? '2026-07-01T12:00:00.000Z',
    updatedAt: appliedAt ?? '2026-07-01T12:00:00.000Z',
    capturedLocation: 'Chicago, IL',
    sourceUrl: 'https://boards.greenhouse.io/acme/jobs/1',
    ...overrides,
  };
}

/** The exact chain the export dialog runs: eligibility → rows → weeks. */
function weeksFor(code: 'IL' | 'TX' | 'NY' | 'CA', apps: Application[]) {
  const spec = stateSpec(code);
  const { eligible } = partitionEligible(apps);
  const rows = eligible.map((e) =>
    deriveRow(e.application, e.contactDate, spec.weekEndingDay, {
      dateFromCreatedAt: e.dateFromCreatedAt,
    }),
  );
  const first = rows.reduce((min, r) => (r.weekEnding < min ? r.weekEnding : min), '9999-12-31');
  const last = rows.reduce((max, r) => (r.weekEnding > max ? r.weekEnding : max), '0000-01-01');
  return { spec, ...groupByWeek(rows, first, last, spec) };
}

const APPS = [
  app('a1', '2026-07-20T15:00:00-05:00'),
  app('a2', '2026-07-22T10:00:00-05:00', { jobCompany: 'Stripe', status: 'interviewing' }),
  app('a3', '2026-07-24T09:00:00-05:00', { jobCompany: 'Figma', status: 'rejected' }),
  app('a4', '2026-07-28T11:00:00-05:00', { jobCompany: 'Ramp', status: 'offer' }),
  app('saved', null, { status: 'saved', jobCompany: 'DreamCo' }),
  app('nodate', null, { jobCompany: 'NoDate Inc' }),
];

describe('workSearchFilename', () => {
  it('names official and generic output distinctly', () => {
    expect(workSearchFilename(WORK_SEARCH_STATES.IL, 'official', '2026-07-29')).toBe(
      'work-search-il-adj034f-2026-07-29.pdf',
    );
    expect(workSearchFilename(stateSpec('CA'), 'generic', '2026-07-29')).toBe(
      'work-search-ca-log-2026-07-29.pdf',
    );
    expect(workSearchFilename(stateSpec('TX'), 'csv', '2026-07-29')).toBe(
      'work-search-tx-2026-07-29.csv',
    );
  });
});

describe('buildWorkSearchCsv', () => {
  it('formats week groups into standard RFC-4180 CSV rows', async () => {
    const { buildWorkSearchCsv } = await import('./workSearchExport');
    const { spec, weeks } = weeksFor('IL', APPS);
    const csv = buildWorkSearchCsv(spec, weeks);
    expect(csv).toContain('Benefit Week Ending,Contact Date,Employer / Organization');
    expect(csv).toContain('Acme Corp');
    expect(csv).toContain('Stripe');
    expect(csv).toContain('Figma');
    expect(csv).toContain('Ramp');
  });

  it('keeps an employer name from running as a spreadsheet formula', async () => {
    const { buildWorkSearchCsv } = await import('./workSearchExport');
    const { spec, weeks } = weeksFor('IL', [
      app('f', '2026-07-21T15:00:00.000Z', { jobCompany: '=HYPERLINK("https://evil.example")' }),
    ]);
    const csv = buildWorkSearchCsv(spec, weeks);
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).not.toMatch(/(^|,)"?=HYPERLINK/m);
  });
});

describe('buildWorkSearchPdf — real applications through real adapters', () => {
  it.skipIf(!hasFormTemplate('IL_ADJ034F'))(
    'fills the Illinois form from tracked applications',
    async () => {
      const { spec, weeks } = weeksFor('IL', APPS);
      // Saturday-ending weeks: 07/25 holds three activities, 08/01 holds one.
      expect(weeks.map((w) => `${w.weekEnding}:${w.entries.length}`)).toEqual([
        '2026-07-25:3',
        '2026-08-01:1',
      ]);

      const bytes = await buildWorkSearchPdf({
        spec,
        format: 'official',
        claimant: CLAIMANT,
        weeks,
        keepFillable: true,
        today: '2026-07-29',
      });
      const form = (await PDFDocument.load(bytes)).getForm();
      expect(form.getTextField('lstname').getText()).toBe('Lovelace');
      expect(form.getTextField('weekend1').getText()).toBe('07/25/2026');
      expect(form.getTextField('name1').getText()).toBe('Acme Corp');
      expect(form.getTextField('result2').getText()).toBe('Interview');
      // Week two starts at the second block, i.e. global row 6.
      expect(form.getTextField('weekend2').getText()).toBe('08/01/2026');
      expect(form.getTextField('name6').getText()).toBe('Ramp');
      // Identity stays the claimant's to fill in.
      expect(form.getTextField('idssn').getText() ?? '').toBe('');
    },
  );

  it.skipIf(!hasFormTemplate('TX_BN900E'))(
    'fills the Texas form, one copy per benefit week',
    async () => {
      const { spec, weeks } = weeksFor('TX', APPS);
      const bytes = await buildWorkSearchPdf({
        spec,
        format: 'official',
        claimant: CLAIMANT,
        weeks,
        keepFillable: true,
        today: '2026-07-29',
      });
      const doc = await PDFDocument.load(bytes);
      // Two weeks, one week per copy → two flattened pages.
      expect(doc.getPageCount()).toBe(2);
      expect(doc.getForm().getFields()).toHaveLength(0);
    },
  );

  it('uses Sunday week endings for New York', async () => {
    const { weeks } = weeksFor('NY', APPS);
    expect(weeks.map((w) => w.weekEnding)).toEqual(['2026-07-26', '2026-08-02']);
    expect(weeks[0]?.entries).toHaveLength(3);
  });

  it('builds the generic log for a state without a bundled form', async () => {
    const { spec, weeks } = weeksFor('CA', APPS);
    const bytes = await buildWorkSearchPdf({
      spec,
      format: 'generic',
      claimant: CLAIMANT,
      weeks,
      keepFillable: false,
      today: '2026-07-29',
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });

  it('excludes saved and undated applications from every format', async () => {
    const { weeks } = weeksFor('IL', APPS);
    const printed = weeks.flatMap((w) => w.entries.map((e) => e.employerName));
    expect(printed).not.toContain('DreamCo');
    expect(printed).not.toContain('NoDate Inc');
    expect(printed).toEqual(['Acme Corp', 'Stripe', 'Figma', 'Ramp']);
  });
});

describe('exportWorkSearchRecords', () => {
  beforeEach(() => vi.mocked(triggerDownload).mockClear());

  it('hands a PDF blob to the shared download helper', async () => {
    const { spec, weeks } = weeksFor('IL', APPS);
    const req: ExportRequest = {
      spec,
      format: 'generic',
      claimant: CLAIMANT,
      weeks,
      keepFillable: false,
      today: '2026-07-29',
    };
    await exportWorkSearchRecords(req);
    expect(triggerDownload).toHaveBeenCalledTimes(1);
    const [blob, filename] = vi.mocked(triggerDownload).mock.calls[0]!;
    expect(blob.type).toBe('application/pdf');
    expect(blob.size).toBeGreaterThan(1000);
    expect(filename).toBe('work-search-il-log-2026-07-29.pdf');
  });
});

describe('printWorkSearchRecord', () => {
  it('escapes HTML payloads before writing into the print iframe', () => {
    vi.useFakeTimers();
    let writtenHtml = '';
    const print = vi.fn();
    const focus = vi.fn();
    const remove = vi.fn();
    const iframe = {
      style: {},
      contentWindow: {
        focus,
        print,
        document: {
          open: vi.fn(),
          write: (html: string) => {
            writtenHtml = html;
          },
          close: vi.fn(),
        },
      },
      remove,
    };
    const origDoc = globalThis.document;
    globalThis.document = {
      createElement: () => iframe,
      body: { appendChild: vi.fn() },
    } as unknown as Document;

    try {
      printWorkSearchRecord({
        spec: WORK_SEARCH_STATES.IL,
        format: 'generic',
        claimant: {
          firstName: '<img src=x onerror=alert(1)>',
          middleInitial: '',
          lastName: 'Doe & Co',
        },
        weeks: [
          {
            weekEnding: '2026-07-26',
            entries: [
              {
                contactDate: '2026-07-20',
                employerName: '<script>evil()</script>',
                personContacted: '<b>Alice</b>',
                typeOfWork: 'Eng "R&D"',
                methodOfContact: 'Online',
                resultShort: 'Applied',
              },
            ],
          },
        ],
        keepFillable: false,
        today: '2026-07-29',
      });
      expect(writtenHtml).not.toContain('<script>');
      expect(writtenHtml).not.toContain('<img src=x');
      expect(writtenHtml).toContain('&lt;script&gt;evil()&lt;/script&gt;');
      expect(writtenHtml).toContain('&lt;img src=x onerror=alert(1)&gt; Doe &amp; Co');
      vi.advanceTimersByTime(1500);
      expect(print).toHaveBeenCalledOnce();
      expect(remove).toHaveBeenCalledOnce();
    } finally {
      globalThis.document = origDoc;
      vi.useRealTimers();
    }
  });
});
