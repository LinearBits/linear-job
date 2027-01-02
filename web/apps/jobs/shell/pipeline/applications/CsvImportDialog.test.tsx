/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';
import {
  clearDailyJobLimit,
  noteDailyJobLimitResponse,
} from '@jobs/platform/api/dailyJobLimitSignal';
import { CsvImportDialog } from './CsvImportDialog';
import { parseImportCompensation, planEnhancedCsvText } from './trackerLeadImport';
import type { PipelineMutationResult } from './usePipelineApplications';
import JSZip from 'jszip';

let runtime = createTestRuntime();

function setup(onAddUrl: (input: { url: string }) => Promise<PipelineMutationResult>) {
  const onAddJob = vi.fn(async (): Promise<PipelineMutationResult> => ({ ok: true }));
  const onDone = vi.fn();
  render(
    <RuntimeProvider runtime={runtime}>
      <CsvImportDialog onAddJob={onAddJob} onAddUrl={onAddUrl} onClose={() => {}} onDone={onDone} />
    </RuntimeProvider>,
  );
  return { onAddJob, onDone, dialog: screen.getByRole('dialog', { name: 'Import from CSV' }) };
}

const JOB_A = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4a';
const JOB_B = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4b';
const JOB_C = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4c';

describe('CsvImportDialog', () => {
  beforeEach(() => {
    runtime = createTestRuntime();
  });
  afterEach(() => {
    cleanup();
    clearDailyJobLimit(runtime);
  });

  it('reads a picked .csv file, adds rows one at a time, and reports server refusals', async () => {
    const order: string[] = [];
    let release: () => void = () => {};
    const onAddUrl = vi.fn(async ({ url }: { url: string }): Promise<PipelineMutationResult> => {
      order.push(`start ${url}`);
      if (url.endsWith('/1')) await new Promise<void>((resolve) => (release = resolve));
      order.push(`end ${url}`);
      return url.endsWith('/2') ? { ok: false, error: 'Already closed' } : { ok: true };
    });
    const { dialog, onDone } = setup(onAddUrl);

    const file = new File(
      ['Link,Role,Company\nhttps://a.example/1,One,A\nhttps://a.example/2,Two,A\n'],
      'export.csv',
      { type: 'text/csv' },
    );
    fireEvent.change(within(dialog).getByLabelText('CSV file'), { target: { files: [file] } });
    expect(await within(dialog).findByText('export.csv')).toBeTruthy();
    expect(within(dialog).getByText('2 ready · 0 skipped')).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Import 2 applications' }));
    expect(await within(dialog).findByText('Importing 0 of 2…')).toBeTruthy();
    expect(within(dialog).getByRole('progressbar', { name: 'Import progress' })).toBeTruthy();
    // Sequential: the second row waits for the first.
    expect(order).toEqual(['start https://a.example/1']);
    release();

    expect(await within(dialog).findByText('Imported 1 · Skipped 0 · 1 not added')).toBeTruthy();
    expect(order).toEqual([
      'start https://a.example/1',
      'end https://a.example/1',
      'start https://a.example/2',
      'end https://a.example/2',
    ]);
    expect(within(dialog).getByText('Not added: Already closed')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(onDone).toHaveBeenCalledWith({ imported: 1, skipped: 0, failed: 1 });
  });

  it('stops at the daily job limit and leaves the later rows for another day', async () => {
    const error = 'You have added or applied to 20 jobs today, the most your plan allows.';
    const onAddUrl = vi.fn(async ({ url }: { url: string }): Promise<PipelineMutationResult> => {
      if (url.endsWith('/1')) return { ok: true };
      noteDailyJobLimitResponse(402, { error, key: 'tracked_jobs' });
      return { ok: false, error };
    });
    const { dialog } = setup(onAddUrl);
    fireEvent.change(within(dialog).getByLabelText('CSV text'), {
      target: {
        value:
          'Link,Role,Company\nhttps://a.example/1,One,A\nhttps://a.example/2,Two,A\nhttps://a.example/3,Three,A',
      },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Import 3 applications' }));
    expect(await within(dialog).findByText('Imported 1 · Skipped 1 · 1 not added')).toBeTruthy();
    expect(within(dialog).getByText(`Not added: ${error}`)).toBeTruthy();
    expect(onAddUrl).toHaveBeenCalledTimes(2);
  });

  it('sends the sheet stage and applied date with each row', async () => {
    const onAddUrl = vi.fn(async (): Promise<PipelineMutationResult> => ({ ok: true }));
    const { dialog, onAddJob } = setup(onAddUrl);
    fireEvent.change(within(dialog).getByLabelText('CSV text'), {
      target: {
        value:
          'Link,Role,Company,Status,Applied date\nhttps://a.example/9,Nine,A,applied,2026-11-02\n3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e,,,applied,11/03/2026',
      },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Import 2 applications' }));
    await waitFor(() => expect(onAddJob).toHaveBeenCalled());
    const urlInput = (onAddUrl.mock.calls[0] as unknown[])[0] as {
      status: string;
      appliedAt: string;
    };
    expect(urlInput.status).toBe('applied');
    expect(new Date(urlInput.appliedAt).getDate()).toBe(2);
    const [jobId, options] = onAddJob.mock.calls[0] as unknown as [
      string,
      { status: string; appliedAt: string },
    ];
    expect(jobId).toBe('3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e');
    expect(options.status).toBe('applied');
    expect(new Date(options.appliedAt).getDate()).toBe(3);
  });

  it('reads tracked stages once for the whole import and hands each row its answer', async () => {
    const onAddUrl = vi.fn(async (): Promise<PipelineMutationResult> => ({ ok: true }));
    const onAddJob = vi.fn(async (): Promise<PipelineMutationResult> => ({ ok: true }));
    const onLookupTracked = vi.fn(async () => new Map([[JOB_A, 'offer' as const]]));
    render(
      <CsvImportDialog
        onAddJob={onAddJob}
        onAddUrl={onAddUrl}
        onLookupTracked={onLookupTracked}
        onClose={() => {}}
        onDone={() => {}}
      />,
    );
    const dialog = screen.getByRole('dialog', { name: 'Import from CSV' });
    fireEvent.change(within(dialog).getByLabelText('CSV text'), {
      target: { value: `url,stage\n${JOB_A},applied\n${JOB_B},applied\n${JOB_C},` },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Import 3 applications' }));
    await waitFor(() => expect(onAddJob).toHaveBeenCalledTimes(3));
    expect(onLookupTracked).toHaveBeenCalledTimes(1);
    expect(onLookupTracked).toHaveBeenCalledWith([JOB_A, JOB_B]);
    const calls = onAddJob.mock.calls as unknown as [string, { tracked?: string | null }][];
    expect(calls.map(([id, options]) => [id, options.tracked])).toEqual([
      [JOB_A, 'offer'],
      [JOB_B, null],
      [JOB_C, undefined],
    ]);
  });

  it('adds a LinearBits posting from the catalog and explains a file with no link column', async () => {
    const onAddUrl = vi.fn(async (): Promise<PipelineMutationResult> => ({ ok: true }));
    const { dialog, onAddJob } = setup(onAddUrl);
    const paste = within(dialog).getByLabelText('CSV text');

    fireEvent.change(paste, { target: { value: 'title,company\nOne,A' } });
    expect(within(dialog).getByText(/No link column/)).toBeTruthy();
    expect(
      (within(dialog).getByRole('button', { name: /^Import/ }) as HTMLButtonElement).disabled,
    ).toBe(true);

    fireEvent.change(paste, {
      target: { value: 'url\n3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Import 1 application' }));
    await waitFor(() =>
      expect(onAddJob).toHaveBeenCalledWith('3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e', {
        status: 'saved',
      }),
    );
    expect(onAddUrl).not.toHaveBeenCalled();
  });

  it('parses an .xlsx workbook with sheet picker and imports follow-up metadata', async () => {
    const zip = new JSZip();
    zip.file(
      'xl/workbook.xml',
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Follow_Up_Queue" sheetId="1" r:id="rId1"/><sheet name="Second" sheetId="2" r:id="rId2"/></sheets></workbook>`,
    );
    zip.file(
      'xl/_rels/workbook.xml.rels',
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>`,
    );
    zip.file(
      'xl/worksheets/sheet1.xml',
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
        <row r="1"><c r="A1" t="inlineStr"><is><t>Priority</t></is></c><c r="B1" t="inlineStr"><is><t>Status</t></is></c><c r="C1" t="inlineStr"><is><t>Job Title</t></is></c><c r="D1" t="inlineStr"><is><t>Company</t></is></c><c r="E1" t="inlineStr"><is><t>Follow-Up Date</t></is></c><c r="F1" t="inlineStr"><is><t>Action / Next Step</t></is></c><c r="G1" t="inlineStr"><is><t>URL</t></is></c></row>
        <row r="2"><c r="A2" t="inlineStr"><is><t>High</t></is></c><c r="B2" t="inlineStr"><is><t>External ATS - Follow Up</t></is></c><c r="C2" t="inlineStr"><is><t>Staff Backend</t></is></c><c r="D2" t="inlineStr"><is><t>Acme</t></is></c><c r="E2" t="inlineStr"><is><t>2026-12-18</t></is></c><c r="F2" t="inlineStr"><is><t>Submit ATS</t></is></c><c r="G2" t="inlineStr"><is><t>https://acme.example/jobs/42</t></is></c></row>
        <row r="3"><c r="A3" t="inlineStr"><is><t>Low</t></is></c><c r="B3" t="inlineStr"><is><t>Skipped</t></is></c><c r="C3" t="inlineStr"><is><t>Skip Me</t></is></c><c r="D3" t="inlineStr"><is><t>Beta</t></is></c><c r="E3" t="inlineStr"><is><t></t></is></c><c r="F3" t="inlineStr"><is><t></t></is></c><c r="G3" t="inlineStr"><is><t>https://beta.example/jobs/99</t></is></c></row>
      </sheetData></worksheet>`,
    );
    zip.file(
      'xl/worksheets/sheet2.xml',
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>URL</t></is></c></row></sheetData></worksheet>`,
    );
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const file = new File([bytes], 'tracker.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });

    const onAddUrl = vi.fn(async (): Promise<PipelineMutationResult> => ({ ok: true }));
    const { dialog } = setup(onAddUrl);
    fireEvent.change(within(dialog).getByLabelText('CSV file'), { target: { files: [file] } });

    expect(await within(dialog).findByText('tracker.xlsx')).toBeTruthy();
    expect(within(dialog).getByLabelText('Workbook sheet')).toBeTruthy();
    expect(within(dialog).getByText('1 ready · 1 skipped')).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Import 1 application' }));
    await waitFor(() => expect(onAddUrl).toHaveBeenCalledTimes(1));
    expect(onAddUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://acme.example/jobs/42',
        title: 'Staff Backend',
        company: 'Acme',
        status: 'saved',
        priority: 'high',
        nextAction: 'Submit ATS',
        nextFollowUpAt: new Date(2026, 11, 18, 9).toISOString(),
      }),
    );
  });

  it('rejects legacy binary workbooks (.numbers)', async () => {
    const { dialog } = setup(vi.fn(async (): Promise<PipelineMutationResult> => ({ ok: true })));
    const file = new File(['PK'], 'legacy.numbers', { type: 'application/octet-stream' });
    fireEvent.change(within(dialog).getByLabelText('CSV file'), { target: { files: [file] } });
    expect(await within(dialog).findByText(/Save as \.xlsx or \.csv first/)).toBeTruthy();
  });

  it('keeps paired catalog and external lead fields and retries metadata without recreating catalog rows', async () => {
    const catalogId = '00000000-0000-4000-8000-000000000001';
    const createdApp = { id: 'app-created-1', jobId: catalogId, status: 'saved' } as any;
    let firstCatalogAttempt = true;
    const onAddJob = vi.fn(async (_jobId: string, opts?: any): Promise<PipelineMutationResult> => {
      if (firstCatalogAttempt) {
        firstCatalogAttempt = false;
        return {
          ok: false,
          error: 'Could not save notes.',
          application: createdApp,
        };
      }
      expect(opts?.existingApplicationId).toBe(createdApp.id);
      return { ok: true, application: createdApp };
    });
    const onAddUrl = vi.fn(async (): Promise<PipelineMutationResult> => ({ ok: true }));
    render(
      <RuntimeProvider runtime={runtime}>
        <CsvImportDialog
          onAddJob={onAddJob}
          onAddUrl={onAddUrl}
          onClose={() => {}}
          onDone={() => {}}
        />
      </RuntimeProvider>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Import from CSV' });
    fireEvent.change(within(dialog).getByLabelText('CSV text'), {
      target: {
        value: [
          'URL,Title,Status,Notes,Priority,Follow-up date,Next action,Salary',
          `${catalogId},Tester,Saved,Contact back,high,2027-01-05,Call,120000`,
          'https://jobs.example.com/ext,Tester,Saved,Contact back,high,2027-01-05,Call,120000',
        ].join('\n'),
      },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Import 2 applications' }));
    expect(await within(dialog).findByText('Imported 1 · Skipped 0 · 1 not added')).toBeTruthy();

    const expectedLead = {
      notes: 'Contact back',
      priority: 'high',
      nextFollowUpAt: new Date(2027, 0, 5, 9).toISOString(),
      nextAction: 'Call',
      compMin: 120_000,
      compCurrency: 'USD',
      compUnit: 'year',
    };
    expect(onAddJob.mock.calls[0]?.[1]).toMatchObject({ leadFields: expectedLead });
    expect(onAddUrl.mock.calls[0]?.[0]).toMatchObject(expectedLead);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Retry failed' }));
    expect(await within(dialog).findByText('Imported 2 · Skipped 0')).toBeTruthy();
    expect(onAddUrl).toHaveBeenCalledTimes(1);
    expect(onAddJob).toHaveBeenCalledTimes(2);
    expect(onAddJob.mock.calls[1]?.[1]).toMatchObject({
      existingApplicationId: createdApp.id,
      leadFields: expectedLead,
    });
  });

  it('rejects impossible dates, prevents invalid duplicates from blocking valid rows, and warns on unsupported/ambiguous pay', async () => {
    expect(parseImportCompensation('CAD 120k')).toEqual({
      compMin: 120_000,
      compCurrency: 'CAD',
      compUnit: 'year',
    });
    expect(parseImportCompensation('EUR 85000 per year')).toEqual({
      compMin: 85_000,
      compCurrency: 'EUR',
      compUnit: 'year',
    });
    expect(parseImportCompensation('£2,500 per month')).toEqual({
      compMin: 2500,
      compCurrency: 'GBP',
      compUnit: 'month',
    });
    expect(parseImportCompensation('€85.000')).toEqual({
      compMin: 85_000,
      compCurrency: 'EUR',
      compUnit: 'year',
    });
    expect(parseImportCompensation('120000')).toEqual({
      compMin: 120_000,
      compCurrency: 'USD',
      compUnit: 'year',
    });
    expect(parseImportCompensation('$50/hr')).toEqual({
      compMin: 50,
      compCurrency: 'USD',
      compUnit: 'hour',
    });
    expect(parseImportCompensation('JPY 10000000').warning).toMatch(/Unsupported currency/i);
    expect(parseImportCompensation('2,500').warning).toMatch(/Ambiguous payment period/i);

    const csv = [
      'URL,Title,Applied Date,Follow-up Date,Salary',
      'https://jobs.example.com/item,Bad Applied,"Feb 30, 2026",,CAD 120k',
      'https://jobs.example.com/item,Bad Followup,,2026-02-31,CAD 120k',
      'https://jobs.example.com/item,Valid Role,Nov 2 2026,2027-01-05,JPY 10000000',
    ].join('\n');
    const planned = planEnhancedCsvText(csv);
    expect(planned.rows.map((r) => r.ok)).toEqual([false, false, true]);

    const onAddUrl = vi.fn(async (): Promise<PipelineMutationResult> => ({ ok: true }));
    const { dialog } = setup(onAddUrl);
    fireEvent.change(within(dialog).getByLabelText('CSV text'), { target: { value: csv } });
    expect(within(dialog).getByText(/Applied date: Feb 30, 2026/)).toBeTruthy();
    expect(within(dialog).getByText(/Invalid follow-up date “2026-02-31”/)).toBeTruthy();
    expect(within(dialog).getByText(/Unsupported currency \(JPY\)/)).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Import 1 application' }));
    await waitFor(() => expect(onAddUrl).toHaveBeenCalledTimes(1));
    expect(onAddUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://jobs.example.com/item',
        title: 'Valid Role',
        notes: 'Compensation: JPY 10000000',
      }),
    );
  });

  it('maps each workbook sheet independently and deduplicates across sheets in All sheets mode', async () => {
    const buildWorkbook = async (reversed: boolean) => {
      const zip = new JSZip();
      const s1 = {
        name: 'First',
        rows: [
          ['URL', 'Title'],
          ['https://a.example/one', 'One'],
        ],
      };
      const s2 = {
        name: 'Second',
        rows: [
          ['Link', 'Role', 'Notes'],
          ['https://a.example/two', 'Two', 'Keep note'],
          ['https://a.example/one', 'Duplicate One', 'Ignored dup'],
        ],
      };
      const ordered = reversed ? [s2, s1] : [s1, s2];
      zip.file(
        'xl/workbook.xml',
        `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${ordered
          .map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
          .join('')}</sheets></workbook>`,
      );
      zip.file(
        'xl/_rels/workbook.xml.rels',
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${ordered
          .map(
            (_s, i) => `<Relationship Id="rId${i + 1}" Target="/xl/worksheets/sheet${i + 1}.xml"/>`,
          )
          .join('')}</Relationships>`,
      );
      ordered.forEach((s, i) => {
        zip.file(
          `xl/worksheets/sheet${i + 1}.xml`,
          `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${s.rows
            .map(
              (r, ri) =>
                `<row r="${ri + 1}">${r
                  .map(
                    (val, ci) =>
                      `<c r="${String.fromCharCode(65 + ci)}${ri + 1}" t="inlineStr"><is><t>${val}</t></is></c>`,
                  )
                  .join('')}</row>`,
            )
            .join('')}</sheetData></worksheet>`,
        );
      });
      return new File([await zip.generateAsync({ type: 'uint8array' })], 'multi.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
    };

    for (const reversed of [false, true]) {
      const onAddUrl = vi.fn(async (): Promise<PipelineMutationResult> => ({ ok: true }));
      const { dialog } = setup(onAddUrl);
      fireEvent.change(within(dialog).getByLabelText('CSV file'), {
        target: { files: [await buildWorkbook(reversed)] },
      });
      const select = await within(dialog).findByLabelText('Workbook sheet');
      fireEvent.change(select, { target: { value: '__ALL__' } });
      expect(within(dialog).getByText('2 ready · 1 skipped')).toBeTruthy();

      fireEvent.click(within(dialog).getByRole('button', { name: 'Import 2 applications' }));
      await waitFor(() => expect(onAddUrl).toHaveBeenCalledTimes(2));
      expect(onAddUrl.mock.calls.map((c) => c[0])).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ url: 'https://a.example/one' }),
          expect.objectContaining({ url: 'https://a.example/two', notes: 'Keep note' }),
        ]),
      );
      cleanup();
    }
  });
});
