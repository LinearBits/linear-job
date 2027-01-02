import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  CheckCircle2Icon,
  CircleSlashIcon,
  FileUpIcon,
  TriangleAlertIcon,
  UploadIcon,
} from 'lucide-react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { Button } from '@linearbits/shared/ui/formControls';
import { Notice } from '@linearbits/design/components';
import {
  clearDailyJobLimit,
  dailyJobLimit,
  useDailyJobLimit,
} from '@jobs/platform/api/dailyJobLimitSignal';
import type { ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import { PipelineDialog, PipelineDialogCancel } from '../PipelineDialog';
import type { ApplicationUrlInput } from './applicationsByUrlApi';
import { CSV_IMPORT_LIMIT } from './trackerCsvImport';
import {
  importRowKey,
  pickDefaultXlsxSheet,
  planAllSheetsImport,
  planEnhancedCsvText,
  planSpreadsheetImport,
  type EnhancedImportRow,
} from './trackerLeadImport';
import { parseXlsxWorkbook, type ParsedXlsxWorkbook } from './trackerXlsx';
import type { AddJobOptions, PipelineMutationResult } from './usePipelineApplications';

/** Larger files are almost certainly not an application list. */
const MAX_FILE_BYTES = 2 * 1024 * 1024;

const FIELD =
  'w-full min-w-0 rounded-theme border border-edge bg-panel px-2.5 py-2 font-mono text-[length:var(--fs-xs)] text-ink placeholder:text-ink3 focus:border-edge2 focus:outline-none focus:ring-2 focus:ring-[var(--jh-glow)]';

type Outcome =
  | { state: 'added' }
  | { state: 'failed'; error: string; createdId?: string | undefined };

export interface CsvImportSummary {
  imported: number;
  skipped: number;
  failed: number;
}

function stageLabel(row: Extract<EnhancedImportRow, { ok: true }>): string {
  return row.stage === 'applied' ? 'Applied' : 'Saved';
}

/**
 * Tracker › Import from CSV: read a spreadsheet export client-side, preview
 * every row with whether it can be added, then add the valid ones one at a time
 * through the same calls as "Add application".
 */
export function CsvImportDialog({
  onAddJob,
  onAddUrl,
  onLookupTracked,
  onClose,
  onDone,
}: {
  onAddJob: (jobId: string, options?: AddJobOptions) => Promise<PipelineMutationResult>;
  onAddUrl: (input: ApplicationUrlInput) => Promise<PipelineMutationResult>;
  /** The stage each listed job is tracked at, read once for the whole import. */
  onLookupTracked?:
    | ((jobIds: readonly string[]) => Promise<ReadonlyMap<string, ApplicationStatus> | null>)
    | undefined;
  onClose: () => void;
  onDone: (summary: CsvImportSummary) => void;
}) {
  const runtime = useAppRuntime();
  useDailyJobLimit();
  const id = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef(false);
  const aliveRef = useRef(true);
  const [text, setText] = useState('');
  const [workbook, setWorkbook] = useState<ParsedXlsxWorkbook | null>(null);
  const [selectedSheet, setSelectedSheet] = useState<string>('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [outcomes, setOutcomes] = useState<Map<string, Outcome> | null>(null);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      cancelRef.current = true;
    };
  }, []);

  const plan = useMemo(() => {
    if (workbook) {
      if (selectedSheet === '__ALL__') {
        const sheets = workbook.sheetNames
          .map((name) => workbook.sheets[name])
          .filter((s): s is NonNullable<typeof s> => Boolean(s && s.headers.length > 0));
        return planAllSheetsImport(sheets);
      }
      const sheet = workbook.sheets[selectedSheet];
      if (!sheet) return planEnhancedCsvText('');
      return planSpreadsheetImport(sheet.headers, sheet.rows);
    }
    return text.trim() ? planEnhancedCsvText(text) : null;
  }, [workbook, selectedSheet, text]);

  const ready = useMemo(
    () =>
      (plan?.rows ?? []).filter(
        (row): row is Extract<EnhancedImportRow, { ok: true }> => row.ok === true,
      ),
    [plan],
  );
  const skippedInFile = (plan?.rows.length ?? 0) - ready.length;
  const done = outcomes !== null && !running;
  const added = outcomes ? [...outcomes.values()].filter((o) => o.state === 'added').length : 0;
  const failed = outcomes ? [...outcomes.values()].filter((o) => o.state === 'failed').length : 0;

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setFileError(null);
    if (file.size > MAX_FILE_BYTES) {
      setFileError('That file is larger than 2 MB. Export only the application rows.');
      return;
    }
    if (/\.(xls|numbers|ods)$/i.test(file.name)) {
      setFileError(
        'Legacy binary workbooks (.xls, .numbers, .ods) are not supported directly. Save as .xlsx or .csv first.',
      );
      return;
    }
    if (/\.xlsx$/i.test(file.name)) {
      try {
        const buffer = await file.arrayBuffer();
        const parsed = await parseXlsxWorkbook(buffer);
        if (!aliveRef.current) return;
        setWorkbook(parsed);
        setSelectedSheet(pickDefaultXlsxSheet(parsed));
        setText('');
        setFileName(file.name);
        setOutcomes(null);
      } catch (err) {
        if (!aliveRef.current) return;
        setFileError(
          err instanceof Error ? err.message : 'Could not read that Excel (.xlsx) workbook.',
        );
      }
      return;
    }
    try {
      const content = await file.text();
      if (!aliveRef.current) return;
      setWorkbook(null);
      setSelectedSheet('');
      setFileName(file.name);
      setOutcomes(null);
      setText(content);
    } catch {
      setFileError('Could not read that file.');
    }
  };

  const executeRows = async (
    rowsToSend: Extract<EnhancedImportRow, { ok: true }>[],
    seedOutcomes: Map<string, Outcome>,
  ) => {
    if (running || rowsToSend.length === 0) return;
    cancelRef.current = false;
    clearDailyJobLimit(runtime);
    setRunning(true);
    setProgress(seedOutcomes.size);
    const results = new Map<string, Outcome>(seedOutcomes);
    setOutcomes(new Map(results));
    const promoting = rowsToSend.filter((row) => {
      if (!row.jobId || row.stage !== 'applied') return false;
      const priorOutcome = results.get(importRowKey(row));
      return !(priorOutcome?.state === 'failed' && priorOutcome.createdId);
    });
    let tracked: ReadonlyMap<string, ApplicationStatus> | null = null;
    if (onLookupTracked && promoting.length > 0) {
      tracked = await onLookupTracked(promoting.map((row) => row.jobId!)).catch(() => null);
      if (!aliveRef.current) return;
    }
    for (const row of rowsToSend) {
      if (cancelRef.current) break;
      const key = importRowKey(row);
      const prior = results.get(key);
      const createdId = prior?.state === 'failed' ? prior.createdId : undefined;
      let result: PipelineMutationResult;
      // Local noon on the sheet's day, so the date never shifts across zones.
      const appliedAt =
        row.stage === 'applied' && row.appliedOn
          ? new Date(`${row.appliedOn}T12:00:00`).toISOString()
          : undefined;
      try {
        result = row.jobId
          ? await onAddJob(row.jobId, {
              status: row.stage,
              ...(appliedAt ? { appliedAt } : {}),
              ...(row.leadFields ? { leadFields: row.leadFields } : {}),
              ...(createdId ? { existingApplicationId: createdId } : {}),
              ...(tracked && row.stage === 'applied' && !createdId
                ? { tracked: tracked.get(row.jobId) ?? null }
                : {}),
            })
          : await onAddUrl({
              url: row.url,
              title: row.title,
              company: row.company,
              ...(row.location ? { location: row.location } : {}),
              status: row.stage,
              ...(appliedAt ? { appliedAt } : {}),
              ...(row.leadFields ?? {}),
            });
      } catch {
        result = { ok: false, error: 'Could not reach the server.' };
      }
      if (!aliveRef.current) return;
      if (result.ok) {
        results.set(key, { state: 'added' });
      } else {
        const nextCreatedId = result.application?.id ?? createdId;
        results.set(key, {
          state: 'failed',
          error: result.error,
          ...(nextCreatedId ? { createdId: nextCreatedId } : {}),
        });
      }
      setOutcomes(new Map(results));
      setProgress(results.size);
      // Every later row would be refused too. The rest of the sheet can go in another day.
      if (dailyJobLimit(runtime)) break;
    }
    if (aliveRef.current) setRunning(false);
  };

  const runImport = () => executeRows(ready, new Map());

  const retryFailed = () => {
    if (!outcomes) return;
    const failedRows = ready.filter((row) => outcomes.get(importRowKey(row))?.state === 'failed');
    void executeRows(failedRows, outcomes);
  };

  const stop = () => {
    cancelRef.current = true;
  };

  const finish = () => {
    onDone({ imported: added, skipped: skippedInFile + (ready.length - added - failed), failed });
  };

  const rowStatus = (row: EnhancedImportRow) => {
    if (!row.ok) {
      return (
        <span className="inline-flex flex-col text-ink3">
          <span className="inline-flex items-center gap-1">
            <CircleSlashIcon className="h-3 w-3 shrink-0" aria-hidden />
            Skipped: {row.reason}
          </span>
          {row.note ? <span className="text-[0.68rem]">{row.note}</span> : null}
        </span>
      );
    }
    const outcome = outcomes?.get(importRowKey(row));
    if (outcome?.state === 'added') {
      return (
        <span className="inline-flex items-center gap-1 text-good">
          <CheckCircle2Icon className="h-3 w-3 shrink-0" aria-hidden />
          Imported
        </span>
      );
    }
    if (outcome?.state === 'failed') {
      return (
        <span className="inline-flex items-center gap-1 text-bad">
          <TriangleAlertIcon className="h-3 w-3 shrink-0" aria-hidden />
          Not added: {outcome.error}
        </span>
      );
    }
    return (
      <span className="inline-flex flex-col">
        <span className="font-medium text-ink2">Ready · {stageLabel(row)}</span>
        {row.note ? <span className="text-ink3">{row.note}</span> : null}
        {row.warnings?.map((warning) => (
          <span
            key={warning}
            className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400"
          >
            <TriangleAlertIcon className="h-3 w-3 shrink-0" aria-hidden />
            {warning}
          </span>
        ))}
      </span>
    );
  };

  return (
    <PipelineDialog
      title="Import from CSV"
      description="Add many roles at once from a .csv or Excel (.xlsx) workbook, or paste the rows below. Supports URL, Title, Company, Status, Applied date, Follow-up date, Next action, Priority, Rate, Source, and Notes."
      icon={FileUpIcon}
      hue="amber"
      loading={running}
      onClose={running ? stop : done ? finish : onClose}
      dirty={!outcomes && (text.trim() !== '' || workbook !== null)}
      discardBody="These rows have not been imported yet."
      className="max-w-2xl"
      bodyClassName="grid gap-3"
      footer={
        done ? (
          <>
            {failed > 0 ? (
              <Button variant="quiet" size="sm" onClick={retryFailed}>
                Retry failed
              </Button>
            ) : null}
            <Button variant="primary" size="sm" onClick={finish}>
              Done
            </Button>
          </>
        ) : running ? (
          <Button variant="quiet" size="sm" onClick={stop}>
            Stop after this row
          </Button>
        ) : (
          <>
            <PipelineDialogCancel />
            <Button
              variant="primary"
              size="sm"
              disabled={ready.length === 0}
              onClick={() => void runImport()}
            >
              <FileUpIcon className="h-3.5 w-3.5" aria-hidden />
              {ready.length === 1 ? 'Import 1 application' : `Import ${ready.length} applications`}
            </Button>
          </>
        )
      }
    >
      {!outcomes ? (
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileRef}
              id={`${id}-file`}
              type="file"
              accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="sr-only"
              aria-label="CSV file"
              onChange={(event) => void onFile(event)}
            />
            <Button size="sm" onClick={() => fileRef.current?.click()}>
              <UploadIcon className="h-3.5 w-3.5" aria-hidden />
              Choose .csv or .xlsx file
            </Button>
            <span className="min-w-0 truncate text-[length:var(--fs-xs)] text-ink3">
              {fileName ?? 'or paste the rows below'}
            </span>
            {workbook && workbook.sheetNames.length > 1 ? (
              <label className="ms-auto inline-flex items-center gap-1.5 text-[length:var(--fs-xs)] text-ink2">
                Sheet
                <select
                  aria-label="Workbook sheet"
                  value={selectedSheet}
                  onChange={(event) => {
                    setSelectedSheet(event.target.value);
                    setOutcomes(null);
                  }}
                  className="h-7 rounded-md border border-edge bg-panel px-2 text-[length:var(--fs-xs)] text-ink"
                >
                  {workbook.sheetNames.map((name) => (
                    <option key={name} value={name}>
                      {name} ({workbook.sheets[name]?.rows.length ?? 0})
                    </option>
                  ))}
                  <option value="__ALL__">All sheets combined</option>
                </select>
              </label>
            ) : null}
          </div>
          <label htmlFor={`${id}-paste`} className="sr-only">
            CSV text
          </label>
          <textarea
            id={`${id}-paste`}
            value={text}
            rows={4}
            onChange={(event) => {
              setFileName(null);
              setWorkbook(null);
              setSelectedSheet('');
              setText(event.target.value);
            }}
            placeholder={
              'URL,Title,Company,Status\nhttps://jobs.example.com/1,Backend Engineer,Acme,Applied'
            }
            className={FIELD}
          />
          {fileError ? (
            <Notice compact badge="Not read" badgeTone="warning" title={fileError} />
          ) : null}
        </div>
      ) : null}

      {plan?.problem && plan.rows.length === 0 ? (
        <Notice compact badge="Nothing to import" badgeTone="warning" title={plan.problem} />
      ) : null}

      {plan && plan.rows.length > 0 ? (
        <div className="grid gap-2">
          <p
            role="status"
            aria-live="polite"
            className="text-[length:var(--fs-xs)] font-medium text-ink2"
          >
            {running
              ? `Importing ${progress} of ${ready.length}…`
              : done
                ? `Imported ${added} · Skipped ${skippedInFile + (ready.length - added - failed)}${
                    failed ? ` · ${failed} not added` : ''
                  }`
                : `${ready.length} ready · ${skippedInFile} skipped`}
            {plan.overflow > 0
              ? ` · only the first ${CSV_IMPORT_LIMIT} rows are read (${plan.overflow} left out)`
              : ''}
          </p>
          {running || done ? (
            <progress
              aria-label="Import progress"
              max={Math.max(1, ready.length)}
              value={progress}
              className="h-1.5 w-full overflow-hidden rounded-full accent-accent"
            />
          ) : null}
          <div className="max-h-72 overflow-auto rounded-lg border border-[var(--jobs-hairline)]">
            <table className="w-full min-w-[32rem] border-collapse text-start text-[length:var(--fs-xs)]">
              <caption className="sr-only">Rows in the file</caption>
              <thead className="sticky top-0 border-b border-[var(--jobs-hairline)] bg-panel text-ink3">
                <tr>
                  <th scope="col" className="px-2 py-1.5 font-medium">
                    Row
                  </th>
                  <th scope="col" className="px-2 py-1.5 font-medium">
                    Role
                  </th>
                  <th scope="col" className="px-2 py-1.5 font-medium">
                    Company
                  </th>
                  <th scope="col" className="px-2 py-1.5 font-medium">
                    Result
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--jobs-hairline)]">
                {plan.rows.map((row) => (
                  <tr key={importRowKey(row)} data-valid={row.ok || undefined}>
                    <td className="px-2 py-1.5 tabular-nums text-ink3">
                      {row.sheetName ? `${row.sheetName} · ${row.line}` : row.line}
                    </td>
                    <td className="max-w-[14rem] px-2 py-1.5">
                      <span
                        className="block truncate font-medium text-ink"
                        title={[row.title, row.url].filter(Boolean).join('\n')}
                      >
                        {row.title || (row.ok && row.jobId ? 'LinearBits posting' : '—')}
                      </span>
                    </td>
                    <td className="max-w-[10rem] px-2 py-1.5 text-ink2">
                      <span className="block truncate" title={row.company || undefined}>
                        {row.company || '—'}
                      </span>
                    </td>
                    <td className="px-2 py-1.5">{rowStatus(row)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </PipelineDialog>
  );
}
