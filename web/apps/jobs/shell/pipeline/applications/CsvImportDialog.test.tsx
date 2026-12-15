/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { CsvImportDialog } from './CsvImportDialog';
import type { PipelineMutationResult } from './usePipelineApplications';

function setup(onAddUrl: (input: { url: string }) => Promise<PipelineMutationResult>) {
  const onAddJob = vi.fn(async (): Promise<PipelineMutationResult> => ({ ok: true }));
  const onDone = vi.fn();
  render(
    <CsvImportDialog onAddJob={onAddJob} onAddUrl={onAddUrl} onClose={() => {}} onDone={onDone} />,
  );
  return { onAddJob, onDone, dialog: screen.getByRole('dialog', { name: 'Import from CSV' }) };
}

const JOB_A = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4a';
const JOB_B = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4b';
const JOB_C = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4c';

describe('CsvImportDialog', () => {
  afterEach(() => cleanup());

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

  it('asks for a CSV export when a spreadsheet workbook is picked', async () => {
    const { dialog } = setup(vi.fn(async (): Promise<PipelineMutationResult> => ({ ok: true })));
    const file = new File(['PK'], 'tracker.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    fireEvent.change(within(dialog).getByLabelText('CSV file'), { target: { files: [file] } });
    expect(await within(dialog).findByText(/spreadsheet workbook, not a CSV/)).toBeTruthy();
  });
});
