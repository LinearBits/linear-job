import type { ReactNode } from 'react';
import {
  AlertTriangleIcon,
  CalendarRangeIcon,
  ExternalLinkIcon,
  FileCheck2Icon,
  FileSpreadsheetIcon,
  FileTextIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { StateWorkSearchSpec } from './stateRegistry';
import { fmtFormDate, type IsoDate, type WeekGroup } from './workSearchEntries';
import type { WorkSearchFormat } from './workSearchExport';

export function StepHeading({ step, children }: { step: number; children: ReactNode }) {
  return (
    <h3 className="flex items-center gap-2 text-sm font-semibold tracking-[-0.01em] text-ink">
      <span
        aria-hidden
        className="grid size-5 shrink-0 place-items-center rounded-full bg-panel2 text-[12px] font-semibold tabular-nums text-ink2"
      >
        {step}
      </span>
      {children}
    </h3>
  );
}

export function WorkSearchFormatSection({
  spec,
  hasOfficial,
  effectiveFormat,
  formCopies,
  keepFillable,
  missingDateBase,
  useCreatedAtFallback,
  choiceClass,
  onFormatChange,
  onKeepFillableChange,
  onFallbackChange,
}: {
  spec: StateWorkSearchSpec;
  hasOfficial: boolean;
  effectiveFormat: WorkSearchFormat;
  formCopies: number;
  keepFillable: boolean;
  missingDateBase: number;
  useCreatedAtFallback: boolean;
  choiceClass: string;
  onFormatChange: (next: WorkSearchFormat) => void;
  onKeepFillableChange: (next: boolean) => void;
  onFallbackChange: (next: boolean) => void;
}) {
  return (
    <>
      <section className="grid gap-2">
        <StepHeading step={3}>Format</StepHeading>
        <fieldset className="grid gap-1.5">
          <legend className="sr-only">Format</legend>
          <div className="grid gap-1.5 sm:grid-cols-3">
            {hasOfficial ? (
              <label className={choiceClass}>
                <input
                  type="radio"
                  name="ws-format"
                  className="mt-0.5 accent-[var(--jh,var(--accent))]"
                  checked={effectiveFormat === 'official'}
                  onChange={() => onFormatChange('official')}
                />
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5 font-semibold">
                    <FileCheck2Icon className="size-3.5 shrink-0 text-good" aria-hidden />
                    Official state form
                  </span>
                  <span
                    className="mt-0.5 line-clamp-2 text-[length:var(--fs-xs)] text-ink3"
                    title={spec.officialFormName}
                  >
                    {spec.officialFormName}
                  </span>
                </span>
              </label>
            ) : null}
            <label className={choiceClass}>
              <input
                type="radio"
                name="ws-format"
                className="mt-0.5 accent-[var(--jh,var(--accent))]"
                checked={effectiveFormat === 'generic'}
                onChange={() => onFormatChange('generic')}
              />
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 font-semibold">
                  <FileTextIcon className="size-3.5 shrink-0 text-ink3" aria-hidden />
                  Generic log (PDF)
                </span>
                <span className="mt-0.5 block text-[length:var(--fs-xs)] text-ink3">
                  Standard audit record
                </span>
              </span>
            </label>
            <label className={choiceClass}>
              <input
                type="radio"
                name="ws-format"
                className="mt-0.5 accent-[var(--jh,var(--accent))]"
                checked={effectiveFormat === 'csv'}
                onChange={() => onFormatChange('csv')}
              />
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 font-semibold">
                  <FileSpreadsheetIcon className="size-3.5 shrink-0 text-good" aria-hidden />
                  Spreadsheet (CSV)
                </span>
                <span className="mt-0.5 block text-[length:var(--fs-xs)] text-ink3">
                  For portal copy-paste
                </span>
              </span>
            </label>
          </div>
          {effectiveFormat === 'official' && formCopies === 1 && (
            <label className="flex items-center gap-2 px-1 text-[length:var(--fs-xs)] text-ink2">
              <input
                type="checkbox"
                checked={keepFillable}
                onChange={(e) => onKeepFillableChange(e.target.checked)}
              />
              Keep the PDF form fillable (unchecked = frozen for submission)
            </label>
          )}
        </fieldset>
        {!hasOfficial && (
          <p className="rounded-xl border border-edge bg-panel2/60 px-3 py-2.5 text-[length:var(--fs-xs)] leading-relaxed text-ink2">
            You can export your entries as a generic log. Check {spec.name}’s requirements before
            submitting it.
            {spec.officialFormName && (
              <>
                {' '}
                The state’s own form is {spec.officialFormName}
                {spec.officialFormUrl && (
                  <>
                    {' — '}
                    <a
                      href={spec.officialFormUrl}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="inline-flex items-center gap-0.5 font-medium text-ink2 hover:text-ink hover:underline"
                    >
                      download it here
                      <ExternalLinkIcon className="h-3 w-3" aria-hidden />
                    </a>
                  </>
                )}
                .
              </>
            )}
          </p>
        )}
      </section>

      {missingDateBase > 0 && (
        <label className="flex items-start gap-2 rounded-lg border border-[var(--jobs-hairline)] px-3 py-2.5 text-[length:var(--fs-xs)] text-ink2">
          <input
            type="checkbox"
            checked={useCreatedAtFallback}
            onChange={(e) => onFallbackChange(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            {missingDateBase} application{missingDateBase === 1 ? ' has' : 's have'} no recorded
            application date — include {missingDateBase === 1 ? 'it' : 'them'} using the date{' '}
            {missingDateBase === 1 ? 'it was' : 'they were'} tracked instead. Only check this if
            those dates are accurate.
          </span>
        </label>
      )}
    </>
  );
}

export function WorkSearchExportPreview({
  spec,
  range,
  weeks,
  outsideRangeCount,
  effectiveFormat,
  formCopies,
  totalPrinted,
  deficientCount,
  notSubmittedCount,
  missingDateBase,
  useCreatedAtFallback,
}: {
  spec: StateWorkSearchSpec;
  range: { first: IsoDate; last: IsoDate; clamped: boolean };
  weeks: WeekGroup[];
  outsideRangeCount: number;
  effectiveFormat: WorkSearchFormat;
  formCopies: number;
  totalPrinted: number;
  deficientCount: number;
  notSubmittedCount: number;
  missingDateBase: number;
  useCreatedAtFallback: boolean;
}) {
  return (
    <aside
      aria-label="Preview"
      className="jobs-card flex min-w-0 flex-col gap-2 p-3 md:sticky md:top-0"
    >
      <p className="flex items-center gap-1.5 text-[length:var(--fs-xs)] font-semibold text-ink">
        <CalendarRangeIcon className="size-3.5 text-ink3" aria-hidden />
        Preview · {fmtFormDate(range.first)} to {fmtFormDate(range.last)}
      </p>
      <p className="text-[length:var(--fs-xs)] text-ink2">
        {totalPrinted} {totalPrinted === 1 ? 'activity' : 'activities'} across {weeks.length}{' '}
        {weeks.length === 1 ? 'week' : 'weeks'}
        {effectiveFormat === 'official' && formCopies > 1
          ? ` — spans ${formCopies} copies of the form`
          : ''}
        {range.clamped ? ' (clamped to the most recent 60 weeks)' : ''}
      </p>
      <ul className="flex max-h-56 flex-col divide-y divide-edge overflow-y-auto rounded-lg border border-edge bg-panel">
        {weeks.map((week) => (
          <li
            key={week.weekEnding}
            className={cn(
              'flex items-center justify-between gap-2 px-2.5 py-1.5 text-[length:var(--fs-xs)]',
              week.deficient ? 'border-l-2 border-l-warn bg-panel2 text-ink' : 'text-ink2',
            )}
          >
            <span>Week ending {fmtFormDate(week.weekEnding)}</span>
            <span className="flex items-center gap-1 tabular-nums">
              {week.deficient && <AlertTriangleIcon className="h-3 w-3" aria-hidden />}
              {week.entries.length} {week.entries.length === 1 ? 'activity' : 'activities'}
              {week.deficient &&
                (week.entries.length === 0 && /no fixed|varies/i.test(spec.minActivitiesLabel ?? '')
                  ? ' — none logged*'
                  : ` — below ${spec.minActivitiesPerWeek}/week${spec.minActivitiesLabel ? '*' : ''}`)}
            </span>
          </li>
        ))}
      </ul>
      {deficientCount > 0 && spec.minActivitiesLabel && (
        <p className="text-[length:var(--fs-xs)] text-ink3">
          * {spec.name}: {spec.minActivitiesLabel}. Log anything you did outside LinearBits with Log
          activity on Work search before you export.
        </p>
      )}
      {(notSubmittedCount > 0 || (missingDateBase > 0 && !useCreatedAtFallback)) && (
        <p className="text-[length:var(--fs-xs)] text-ink3">
          Not included:
          {notSubmittedCount > 0 &&
            ` ${notSubmittedCount} saved ${notSubmittedCount === 1 ? 'job' : 'jobs'} (saving a job is not an employer contact)`}
          {notSubmittedCount > 0 && missingDateBase > 0 && !useCreatedAtFallback && ';'}
          {missingDateBase > 0 &&
            !useCreatedAtFallback &&
            ` ${missingDateBase} with no recorded date`}
          .
        </p>
      )}
      {outsideRangeCount > 0 && (
        <p className="text-[length:var(--fs-xs)] text-ink3">
          {outsideRangeCount} {outsideRangeCount === 1 ? 'activity falls' : 'activities fall'}{' '}
          outside this period.
        </p>
      )}
    </aside>
  );
}
