import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import {
  AlertTriangleIcon,
  CheckIcon,
  FileDownIcon,
  Loader2Icon,
  PrinterIcon,
  ShieldCheckIcon,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { PillChoiceGroup } from '@linearbits/design/ui/DialogStudio';
import { cn } from '@/lib/utils/cn';
import { JobsDialogHeader } from '@jobs/design/components/JobsDialogHeader';
import { useBodyScrollLock } from '@/lib/utils/useBodyScrollLock';
import { useFocusTrap } from '@/lib/utils/useFocusTrap';
import { copiesNeeded, splitClaimantName } from './formAdapter';
import { FORM_CAPACITY } from './forms';
import { WORK_SEARCH_STATE_LIST, stateSpec, type StateCode } from './stateRegistry';
import {
  deriveRow,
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
import {
  StepHeading,
  WorkSearchExportPreview,
  WorkSearchFormatSection,
} from './WorkSearchExportParts';

type RangePreset = 'last4' | 'last8' | 'last12' | 'all' | 'custom';

const MAX_RANGE_WEEKS = 60;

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

  const { queryClient } = useAppRuntime();
  const [progress, setProgress] = useState<{ loaded: number; total: number } | null>(null);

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
  const [downloadedAs, setDownloadedAs] = useState<string | null>(null);

  const appsQuery = useQuery(
    {
      queryKey: ['jobs', 'work-search', 'export-applications', signedIn],
      queryFn: async ({ signal }) => {
        const res = await fetchAllApplicationsForExport({
          signedIn,
          onProgress: (loaded, total) => {
            if (!signal.aborted) setProgress({ loaded, total });
          },
        });
        if (!res.ok) throw new Error(res.error);
        return res.applications;
      },
      staleTime: 0,
      gcTime: 0,
      retry: false,
    },
    queryClient,
  );
  const apps = appsQuery.data ?? null;
  const loadError =
    appsQuery.isError && !appsQuery.isFetching
      ? appsQuery.error instanceof Error
        ? appsQuery.error.message
        : String(appsQuery.error)
      : '';

  const claimantNameQuery = useQuery(
    {
      queryKey: ['jobs', 'work-search', 'claimant-name', signedIn],
      queryFn: () => loadClaimantName(signedIn),
      staleTime: 0,
      gcTime: 0,
      retry: false,
    },
    queryClient,
  );

  useEffect(() => {
    const name = claimantNameQuery.data;
    if (!name) return;
    const split = splitClaimantName(name);
    setFirstName((v) => v || split.firstName);
    setMiddleInitial((v) => v || split.middleInitial);
    setLastName((v) => v || split.lastName);
    setNameLoaded(true);
  }, [claimantNameQuery.data]);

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
    saveWorkSearchState(code);
    onStateChange?.(code);
  };

  // "Downloaded." is true only of the file as it was set up at that moment.
  const exportKey = JSON.stringify([
    state,
    effectiveFormat,
    range,
    firstName,
    middleInitial,
    lastName,
    keepFillable,
    useCreatedAtFallback,
  ]);
  const handleDownload = async () => {
    if (customRangeError) return;
    setBuilding(true);
    setBuildError('');
    setDownloadedAs(null);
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
      setDownloadedAs(exportKey);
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
    <div className="jobs-dialog-backdrop fixed inset-0 z-[var(--z-modal,100)] flex items-end justify-center motion-safe:animate-fade-in sm:items-center sm:p-4">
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
        className="jobs-dialog relative flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-b-none motion-safe:animate-dialog-in sm:rounded-b-[calc(var(--radius)+0.5rem)]"
      >
        <JobsDialogHeader
          titleId="work-search-export-title"
          title="Export work search record"
          description="The applications you tracked, grouped into your state’s benefit weeks, as a PDF."
          icon={FileDownIcon}
          onClose={onClose}
        />

        <div className="jobs-dialog__body min-h-0 flex-1 overflow-y-auto">
          {loadError || manualError ? (
            <div className="flex flex-col gap-3 rounded-xl border border-edge border-s-2 border-s-bad bg-panel2 p-4">
              <p className="flex items-start gap-2 text-[length:var(--fs-xs)] font-semibold text-bad">
                <AlertTriangleIcon className="mt-px size-4 shrink-0" aria-hidden />
                {loadError
                  ? 'Couldn’t load your full application history — exporting now would produce an incomplete record.'
                  : 'Couldn’t load the activities you logged by hand — exporting now would produce an incomplete record.'}
              </p>
              <p className="text-[length:var(--fs-xs)] text-ink2">{loadError || manualError}</p>
              <Button
                className="self-start"
                onClick={() => {
                  if (loadError) {
                    setProgress(null);
                    void appsQuery.refetch();
                  }
                  if (manualError) manual.retry();
                }}
              >
                Retry
              </Button>
            </div>
          ) : apps === null || manualActivities === null ? (
            <div className="flex items-center justify-center gap-2.5 py-12 text-[length:var(--fs-xs)] text-ink2">
              <Loader2Icon
                className="size-4 animate-spin text-[var(--jh,var(--accent))]"
                aria-hidden
              />
              {progress
                ? `Loading applications… ${progress.loaded} of ${progress.total}`
                : 'Loading applications…'}
            </div>
          ) : (
            <div className="grid items-start gap-4 md:grid-cols-[minmax(0,1fr)_18.5rem]">
              <div className="flex min-w-0 flex-col gap-4">
                <p className="flex items-start gap-2 rounded-lg bg-[var(--jobs-muted-fill)] px-3 py-2.5 text-[length:var(--fs-xs)] leading-snug text-ink2">
                  <ShieldCheckIcon className="mt-px size-3.5 shrink-0 text-good" aria-hidden />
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
                  <div className="grid gap-2.5">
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
                    <div className="flex flex-col gap-1">
                      <span id="work-search-period-label" className={labelClass}>
                        Period
                      </span>
                      <PillChoiceGroup
                        aria-labelledby="work-search-period-label"
                        value={preset}
                        onChange={setPreset}
                        showIndicator={false}
                        options={[
                          { value: 'last4', label: '4w' },
                          { value: 'last8', label: '8w' },
                          { value: 'last12', label: '12w' },
                          { value: 'all', label: 'All' },
                          { value: 'custom', label: 'Custom' },
                        ]}
                      />
                    </div>
                    {preset === 'custom' && (
                      <div className="grid grid-cols-2 gap-2">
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
                      </div>
                    )}
                  </div>
                </section>

                <WorkSearchFormatSection
                  spec={spec}
                  hasOfficial={hasOfficial}
                  effectiveFormat={effectiveFormat}
                  formCopies={formCopies}
                  keepFillable={keepFillable}
                  missingDateBase={missingDateBase}
                  useCreatedAtFallback={useCreatedAtFallback}
                  choiceClass={choiceClass}
                  onFormatChange={setFormat}
                  onKeepFillableChange={setKeepFillable}
                  onFallbackChange={setUseCreatedAtFallback}
                />
              </div>

              <WorkSearchExportPreview
                spec={spec}
                range={range}
                weeks={grouped.weeks}
                outsideRangeCount={grouped.outsideRange.length}
                effectiveFormat={effectiveFormat}
                formCopies={formCopies}
                totalPrinted={totalPrinted}
                deficientCount={deficientCount}
                notSubmittedCount={notSubmittedCount}
                missingDateBase={missingDateBase}
                useCreatedAtFallback={useCreatedAtFallback}
              />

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
            {downloadedAs === exportKey ? (
              <>
                <CheckIcon className="size-3.5 text-good" aria-hidden />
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
              <PrinterIcon className="size-4" aria-hidden />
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
              {building ? null : <FileDownIcon className="size-4" aria-hidden />}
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
