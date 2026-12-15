import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  AlertTriangle,
  CalendarRange,
  Check,
  ExternalLink,
  FileCheck2,
  FileDown,
  FileSpreadsheet,
  FileText,
  Loader2,
  Printer,
  ShieldCheck,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { cn } from '@/lib/utils/cn';
import { JobsDialogHeader } from '@jobs/design/components/JobsDialogHeader';
import { useBodyScrollLock } from '@/lib/utils/useBodyScrollLock';
import { useFocusTrap } from '@/lib/utils/useFocusTrap';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { copiesNeeded, splitClaimantName } from './formAdapter';
import { FORM_CAPACITY } from './forms';
import { WORK_SEARCH_STATE_LIST, stateSpec, type StateCode } from './stateRegistry';
import {
  deriveRow,
  fmtFormDate,
  groupByWeek,
  isoDateParts,
  partitionEligible,
  snapToWeekEnding,
  toIsoDate,
  weekEndingOf,
  type IsoDate,
} from './workSearchEntries';
import {
  fetchAllApplicationsForExport,
  loadClaimantName,
  readSavedWorkSearchState,
  saveWorkSearchState,
} from './workSearchData';
import {
  exportWorkSearchRecords,
  printWorkSearchRecord,
  type WorkSearchFormat,
} from './workSearchExport';
import {
  manualActivityToRow,
  useManualActivityOwner,
  type ManualActivityOwner,
} from './manualActivities';
import { useManualActivities } from './workSearchStore';

type RangePreset = 'last4' | 'last8' | 'last12' | 'all' | 'custom';

const MAX_RANGE_WEEKS = 60;

function StepHeading({ step, children }: { step: number; children: ReactNode }) {
  return (
    <h3 className="flex items-center gap-2 text-sm font-semibold tracking-[-0.01em] text-ink">
      <span
        aria-hidden
        className="grid size-5 shrink-0 place-items-center rounded-full bg-panel2 text-[10.5px] font-semibold tabular-nums text-ink2"
      >
        {step}
      </span>
      {children}
    </h3>
  );
}

function todayIso(): IsoDate {
  const now = new Date();
  return toIsoDate(now.getFullYear(), now.getMonth(), now.getDate());
}

/**
 * Configure-and-download dialog for unemployment work-search records. Fetches
 * the COMPLETE application history on mount (fail-closed — no partial exports)
 * and previews exactly which benefit weeks will print before anything is
 * generated. ID/SSN fields are never filled; the claimant adds those by hand.
 */
export function WorkSearchExportDialog({
  signedIn,
  owner: ownerProp,
  initialState,
  onStateChange,
  onClose,
}: {
  signedIn: boolean;
  /**
   * Whose hand-logged activities (job fairs, workshops…) join the record: an
   * account's from the server, a guest's from this browser. Defaults to the
   * signed-in session's own, so every caller exports the right person's log
   * without passing it.
   */
  owner?: ManualActivityOwner;
  /** Opened from a state's row: start on that state. */
  initialState?: StateCode;
  onStateChange?: (code: StateCode) => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(true, dialogRef, {
    onEscape: onClose,
    initialFocusSelector: 'button[aria-label="Close"]',
  });
  useBodyScrollLock(true);

  const [apps, setApps] = useState<Application[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [progress, setProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [loadNonce, setLoadNonce] = useState(0);

  const [firstName, setFirstName] = useState('');
  const [middleInitial, setMiddleInitial] = useState('');
  const [lastName, setLastName] = useState('');
  const [nameLoaded, setNameLoaded] = useState(false);

  const [state, setState] = useState<StateCode>(() => initialState ?? readSavedWorkSearchState());
  const [preset, setPreset] = useState<RangePreset>('last4');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [format, setFormat] = useState<WorkSearchFormat>('official');
  const [keepFillable, setKeepFillable] = useState(false);
  const [useCreatedAtFallback, setUseCreatedAtFallback] = useState(false);

  const [building, setBuilding] = useState(false);
  const [buildError, setBuildError] = useState('');
  const [downloaded, setDownloaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setApps(null);
    setLoadError('');
    setProgress(null);
    void fetchAllApplicationsForExport({
      signedIn,
      onProgress: (loaded, total) => {
        if (!cancelled) setProgress({ loaded, total });
      },
    }).then((res) => {
      if (cancelled) return;
      if (res.ok) setApps(res.applications);
      else setLoadError(res.error);
    });
    return () => {
      cancelled = true;
    };
  }, [signedIn, loadNonce]);

  useEffect(() => {
    let cancelled = false;
    void loadClaimantName(signedIn).then((name) => {
      if (cancelled || !name) return;
      const split = splitClaimantName(name);
      setFirstName((v) => v || split.firstName);
      setMiddleInitial((v) => v || split.middleInitial);
      setLastName((v) => v || split.lastName);
      setNameLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [signedIn]);

  const spec = stateSpec(state);
  const hasOfficial = spec.officialForm !== null;
  const effectiveFormat: WorkSearchFormat =
    format === 'csv' ? 'csv' : hasOfficial ? format : 'generic';

  const eligibility = useMemo(
    () => partitionEligible(apps ?? [], { useCreatedAtFallback }),
    [apps, useCreatedAtFallback],
  );

  // Null until the session is known: reading then would export the guest's
  // log instead of the account's.
  const sessionOwner = useManualActivityOwner();
  const owner = ownerProp ?? sessionOwner;
  const manual = useManualActivities(owner);
  // Unsent changes are part of the record: they are what the claimant logged.
  const manualActivities = manual.status === 'ready' ? manual.activities : null;
  const manualError = manual.status === 'error' ? manual.error : '';
  const manualRows = useMemo(
    () => (manualActivities ?? []).map((a) => manualActivityToRow(a, spec.weekEndingDay)),
    [manualActivities, spec.weekEndingDay],
  );

  // Counted with the fallback OFF on purpose: the opt-in below is gated on this,
  // and gating it on `eligibility` would make checking the box unmount the only
  // control that can uncheck it.
  const missingDateBase = useMemo(
    () => partitionEligible(apps ?? []).excluded.filter((e) => e.reason === 'missing_date').length,
    [apps],
  );

  const rows = useMemo(() => {
    const appRows = eligibility.eligible.map(({ application, contactDate, dateFromCreatedAt }) =>
      deriveRow(application, contactDate, spec.weekEndingDay, { dateFromCreatedAt }),
    );
    return [...appRows, ...manualRows];
  }, [eligibility, manualRows, spec.weekEndingDay]);

  const range = useMemo(() => {
    const lastWeek = weekEndingOf(new Date().toISOString(), spec.weekEndingDay);
    const weeksBack = (n: number): IsoDate => {
      const [y, m, d] = isoDateParts(lastWeek);
      return toIsoDate(y, m - 1, d - 7 * (n - 1));
    };
    let clamped = false;
    let first: IsoDate;
    let last: IsoDate = lastWeek;
    if (preset === 'custom' && customFrom && customTo && customFrom <= customTo) {
      first = snapToWeekEnding(customFrom, spec.weekEndingDay);
      last = snapToWeekEnding(customTo, spec.weekEndingDay);
    } else if (preset === 'all') {
      const earliest = rows.reduce<IsoDate | null>(
        (min, row) => (min === null || row.weekEnding < min ? row.weekEnding : min),
        null,
      );
      first = earliest ?? lastWeek;
    } else {
      first = weeksBack(preset === 'last12' ? 12 : preset === 'last8' ? 8 : 4);
    }
    // Clamp arithmetically rather than by enumerating: first/last are always
    // week-ending-aligned, so this lands on exactly MAX_RANGE_WEEKS inclusive
    // and groupByWeek's own cap can never be tripped during render.
    const [ly, lm, ld] = isoDateParts(last);
    const earliestAllowed = toIsoDate(ly, lm - 1, ld - 7 * (MAX_RANGE_WEEKS - 1));
    if (first < earliestAllowed) {
      first = earliestAllowed;
      clamped = true;
    }
    return { first, last, clamped };
  }, [preset, customFrom, customTo, rows, spec.weekEndingDay]);

  const grouped = useMemo(
    () => groupByWeek(rows, range.first, range.last, spec),
    [rows, range, spec],
  );

  const totalPrinted = grouped.weeks.reduce((sum, w) => sum + w.entries.length, 0);
  const deficientCount = grouped.weeks.filter((w) => w.deficient).length;
  const notSubmittedCount = eligibility.excluded.filter((e) => e.reason === 'not_submitted').length;
  const formCopies =
    effectiveFormat === 'official' && spec.officialForm
      ? copiesNeeded(grouped.weeks, FORM_CAPACITY[spec.officialForm])
      : 1;

  const customRangeError =
    preset !== 'custom'
      ? ''
      : !customFrom || !customTo
        ? 'Choose both start and end dates for a custom range.'
        : customFrom > customTo
          ? 'The From date must be on or before the To date.'
          : '';

  const handleStateChange = (code: StateCode) => {
    setState(code);
    setDownloaded(false);
    saveWorkSearchState(code);
    onStateChange?.(code);
  };

  const handleDownload = async () => {
    if (customRangeError) return;
    setBuilding(true);
    setBuildError('');
    setDownloaded(false);
    try {
      await exportWorkSearchRecords({
        spec,
        format: effectiveFormat,
        claimant: {
          firstName: firstName.trim(),
          middleInitial: middleInitial.trim().slice(0, 1),
          lastName: lastName.trim(),
        },
        weeks: grouped.weeks,
        keepFillable: keepFillable && formCopies === 1,
        today: todayIso(),
      });
      setDownloaded(true);
    } catch (err) {
      setBuildError(err instanceof Error ? err.message : 'Failed to generate the PDF');
    } finally {
      setBuilding(false);
    }
  };

  const inputClass =
    'h-9 w-full min-w-0 rounded-theme border border-edge bg-panel px-2.5 text-[length:var(--fs-sm)] text-ink outline-none transition focus:border-[var(--jh,var(--accent))] focus:ring-2 focus:ring-[var(--jh-glow,var(--accent))]';
  const labelClass = 'text-[length:var(--fs-xs)] font-medium text-ink2';
  const choiceClass =
    'flex cursor-pointer items-start gap-2.5 rounded-xl border border-edge bg-panel p-2.5 text-[length:var(--fs-xs)] text-ink transition hover:border-edge2 has-[:checked]:border-edge2 has-[:checked]:bg-panel2 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-edge2';

  return (
    <div className="jobs-dialog-backdrop fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <button
        type="button"
        tabIndex={-1}
        aria-hidden
        onClick={onClose}
        className="absolute inset-0 cursor-default"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="work-search-export-title"
        className="jobs-dialog relative flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-b-none sm:rounded-b-[calc(var(--radius)+0.5rem)]"
      >
        <JobsDialogHeader
          titleId="work-search-export-title"
          title="Export work search record"
          description="The applications you tracked, grouped into your state’s benefit weeks, as a PDF."
          icon={FileDown}
          onClose={onClose}
        />

        <div className="jobs-dialog__body min-h-0 flex-1 overflow-y-auto">
          {loadError || manualError ? (
            <div className="flex flex-col gap-3 rounded-xl border border-edge border-l-2 border-l-bad bg-panel2 p-4">
              <p className="flex items-start gap-2 text-[length:var(--fs-xs)] font-semibold text-bad">
                <AlertTriangle className="mt-px size-4 shrink-0" aria-hidden />
                {loadError
                  ? 'Couldn’t load your full application history — exporting now would produce an incomplete record.'
                  : 'Couldn’t load the activities you logged by hand — exporting now would produce an incomplete record.'}
              </p>
              <p className="text-[length:var(--fs-xs)] text-ink2">{loadError || manualError}</p>
              <Button
                className="self-start"
                onClick={() => {
                  if (loadError) setLoadNonce((n) => n + 1);
                  if (manualError) manual.retry();
                }}
              >
                Retry
              </Button>
            </div>
          ) : apps === null || manualActivities === null ? (
            <div className="flex items-center justify-center gap-2.5 py-12 text-[length:var(--fs-xs)] text-ink2">
              <Loader2 className="size-4 animate-spin text-[var(--jh,var(--accent))]" aria-hidden />
              {progress
                ? `Loading applications… ${progress.loaded} of ${progress.total}`
                : 'Loading applications…'}
            </div>
          ) : (
            <div className="grid items-start gap-4 md:grid-cols-[minmax(0,1fr)_18.5rem]">
              <div className="flex min-w-0 flex-col gap-4">
                <p className="flex items-start gap-2 rounded-lg bg-[var(--jobs-muted-fill)] px-3 py-2.5 text-[length:var(--fs-xs)] leading-snug text-ink2">
                  <ShieldCheck className="mt-px size-3.5 shrink-0 text-good" aria-hidden />
                  <span>
                    ID and SSN fields are always left blank — fill them in by hand after
                    downloading. Nothing sensitive is stored or sent.
                  </span>
                </p>

                <section className="grid gap-2">
                  <StepHeading step={1}>Your name, as on your claim</StepHeading>
                  <div className="grid grid-cols-[minmax(0,1fr)_3.25rem_minmax(0,1fr)] gap-2">
                    <label className="flex flex-col gap-1">
                      <span className={labelClass}>First name</span>
                      <input
                        type="text"
                        value={firstName}
                        onChange={(e) => setFirstName(e.target.value)}
                        className={inputClass}
                        placeholder={nameLoaded ? undefined : 'First'}
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className={labelClass}>MI</span>
                      <input
                        type="text"
                        value={middleInitial}
                        maxLength={1}
                        onChange={(e) => setMiddleInitial(e.target.value)}
                        className={cn(inputClass, 'text-center')}
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className={labelClass}>Last name</span>
                      <input
                        type="text"
                        value={lastName}
                        onChange={(e) => setLastName(e.target.value)}
                        className={inputClass}
                        placeholder={nameLoaded ? undefined : 'Last'}
                      />
                    </label>
                  </div>
                </section>

                <section className="grid gap-2">
                  <StepHeading step={2}>State and benefit weeks</StepHeading>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex flex-col gap-1">
                      <span className={labelClass}>State</span>
                      <select
                        value={state}
                        onChange={(e) => handleStateChange(e.target.value as StateCode)}
                        className={inputClass}
                      >
                        {WORK_SEARCH_STATE_LIST.map((s) => (
                          <option key={s.code} value={s.code}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className={labelClass}>Period</span>
                      <select
                        value={preset}
                        onChange={(e) => setPreset(e.target.value as RangePreset)}
                        className={inputClass}
                      >
                        <option value="last4">Last 4 weeks</option>
                        <option value="last8">Last 8 weeks</option>
                        <option value="last12">Last 12 weeks</option>
                        <option value="all">All history</option>
                        <option value="custom">Custom range</option>
                      </select>
                    </label>
                    {preset === 'custom' && (
                      <>
                        <label className="flex flex-col gap-1">
                          <span className={labelClass}>From</span>
                          <input
                            type="date"
                            value={customFrom}
                            onChange={(e) => setCustomFrom(e.target.value)}
                            className={inputClass}
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className={labelClass}>To</span>
                          <input
                            type="date"
                            value={customTo}
                            onChange={(e) => setCustomTo(e.target.value)}
                            className={inputClass}
                          />
                        </label>
                        {customRangeError && (
                          <p
                            role="alert"
                            className="col-span-2 text-[length:var(--fs-xs)] text-bad"
                          >
                            {customRangeError}
                          </p>
                        )}
                      </>
                    )}
                  </div>
                </section>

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
                            onChange={() => setFormat('official')}
                          />
                          <span className="min-w-0">
                            <span className="flex items-center gap-1.5 font-semibold">
                              <FileCheck2 className="size-3.5 shrink-0 text-good" aria-hidden />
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
                          onChange={() => setFormat('generic')}
                        />
                        <span className="min-w-0">
                          <span className="flex items-center gap-1.5 font-semibold">
                            <FileText className="size-3.5 shrink-0 text-ink3" aria-hidden />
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
                          onChange={() => setFormat('csv')}
                        />
                        <span className="min-w-0">
                          <span className="flex items-center gap-1.5 font-semibold">
                            <FileSpreadsheet
                              className="size-3.5 shrink-0 text-emerald-500"
                              aria-hidden
                            />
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
                          onChange={(e) => setKeepFillable(e.target.checked)}
                        />
                        Keep the PDF form fillable (unchecked = frozen for submission)
                      </label>
                    )}
                  </fieldset>
                  {!hasOfficial && (
                    <p className="rounded-xl border border-edge bg-panel2/60 px-3 py-2.5 text-[length:var(--fs-xs)] leading-relaxed text-ink2">
                      You can export your entries as a generic log. Check {spec.name}’s requirements
                      before submitting it.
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
                                <ExternalLink className="h-3 w-3" aria-hidden />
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
                      onChange={(e) => setUseCreatedAtFallback(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      {missingDateBase} application{missingDateBase === 1 ? ' has' : 's have'} no
                      recorded application date — include {missingDateBase === 1 ? 'it' : 'them'}{' '}
                      using the date {missingDateBase === 1 ? 'it was' : 'they were'} tracked
                      instead. Only check this if those dates are accurate.
                    </span>
                  </label>
                )}
              </div>

              <aside
                aria-label="Preview"
                className="jobs-card flex min-w-0 flex-col gap-2 p-3 md:sticky md:top-0"
              >
                <p className="flex items-center gap-1.5 text-[length:var(--fs-xs)] font-semibold text-ink">
                  <CalendarRange className="size-3.5 text-ink3" aria-hidden />
                  Preview · {fmtFormDate(range.first)} to {fmtFormDate(range.last)}
                </p>
                <p className="text-[length:var(--fs-xs)] text-ink2">
                  {totalPrinted} {totalPrinted === 1 ? 'activity' : 'activities'} across{' '}
                  {grouped.weeks.length} {grouped.weeks.length === 1 ? 'week' : 'weeks'}
                  {effectiveFormat === 'official' && formCopies > 1
                    ? ` — spans ${formCopies} copies of the form`
                    : ''}
                  {range.clamped ? ' (clamped to the most recent 60 weeks)' : ''}
                </p>
                <ul className="flex max-h-56 flex-col divide-y divide-edge overflow-y-auto rounded-lg border border-edge bg-panel">
                  {grouped.weeks.map((week) => (
                    <li
                      key={week.weekEnding}
                      className={cn(
                        'flex items-center justify-between gap-2 px-2.5 py-1.5 text-[length:var(--fs-xs)]',
                        week.deficient
                          ? 'border-l-2 border-l-warn bg-panel2 text-ink'
                          : 'text-ink2',
                      )}
                    >
                      <span>Week ending {fmtFormDate(week.weekEnding)}</span>
                      <span className="flex items-center gap-1 tabular-nums">
                        {week.deficient && <AlertTriangle className="h-3 w-3" aria-hidden />}
                        {week.entries.length}{' '}
                        {week.entries.length === 1 ? 'activity' : 'activities'}
                        {week.deficient &&
                          ` — below ${spec.minActivitiesPerWeek}/week${spec.minActivitiesLabel ? '*' : ''}`}
                      </span>
                    </li>
                  ))}
                </ul>
                {deficientCount > 0 && spec.minActivitiesLabel && (
                  <p className="text-[length:var(--fs-xs)] text-ink3">
                    * {spec.name}: {spec.minActivitiesLabel}. Log anything you did outside
                    LinearBits with Log activity on Work search before you export.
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
                {grouped.outsideRange.length > 0 && (
                  <p className="text-[length:var(--fs-xs)] text-ink3">
                    {grouped.outsideRange.length}{' '}
                    {grouped.outsideRange.length === 1 ? 'activity falls' : 'activities fall'}{' '}
                    outside this period.
                  </p>
                )}
              </aside>

              {buildError && (
                <p role="alert" className="text-[length:var(--fs-xs)] text-bad md:col-span-2">
                  {buildError}
                </p>
              )}
            </div>
          )}
        </div>

        <div className="jobs-dialog__foot shrink-0 !justify-between">
          <p
            role="status"
            className="flex items-center gap-1.5 text-[length:var(--fs-xs)] text-ink3"
          >
            {downloaded ? (
              <>
                <Check className="size-3.5 text-good" aria-hidden />
                {effectiveFormat === 'official'
                  ? 'Downloaded. Add your claimant ID before you submit.'
                  : 'Downloaded.'}
              </>
            ) : (
              'Check the preview, then download.'
            )}
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="quiet"
              size="sm"
              type="button"
              onClick={() => {
                printWorkSearchRecord({
                  spec,
                  format: effectiveFormat,
                  claimant: {
                    firstName: firstName.trim(),
                    middleInitial: middleInitial.trim().slice(0, 1),
                    lastName: lastName.trim(),
                  },
                  weeks: grouped.weeks,
                  keepFillable: false,
                  today: todayIso(),
                });
              }}
              disabled={
                apps === null ||
                manualActivities === null ||
                Boolean(loadError || manualError) ||
                Boolean(customRangeError)
              }
            >
              <Printer className="size-4" aria-hidden />
              Print
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => void handleDownload()}
              loading={building}
              disabled={
                apps === null ||
                manualActivities === null ||
                Boolean(loadError || manualError) ||
                Boolean(customRangeError)
              }
            >
              {building ? null : <FileDown className="size-4" aria-hidden />}
              {building
                ? 'Generating…'
                : effectiveFormat === 'csv'
                  ? 'Download CSV'
                  : 'Download PDF'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
