import type { Application, ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import { toIsoDate, type IsoDate } from '@jobs/lib/format/isoDate';
import type { StateWorkSearchSpec, WeekEndingDay } from './stateRegistry';

export { toIsoDate, type IsoDate };

type RowWarning = 'missing_company' | 'missing_address' | 'missing_title' | 'date_from_created_at';

type ExclusionReason = 'not_submitted' | 'missing_date' | 'outside_range';

export interface WorkSearchRow {
  applicationId: string;
  contactDate: IsoDate;
  weekEnding: IsoDate;
  employerName: string;
  employerAddress: string;
  /** Blank unless a tracked contact is supplied — blank is the honest "unknown". */
  personContacted: string;
  methodOfContact: string;
  typeOfWork: string;
  /** Short label sized for narrow official-form fields (e.g. ADJ034F's 40pt Results column). */
  resultShort: string;
  /** Full phrasing for the self-rendered generic log. */
  resultLong: string;
  warnings: RowWarning[];
}

interface ExcludedApplication {
  applicationId: string;
  jobTitle: string;
  jobCompany: string;
  status: ApplicationStatus;
  reason: ExclusionReason;
  /** For 'missing_date': the tracked-on date that an explicit opt-in may use instead. */
  candidateDate?: IsoDate;
}

export interface WeekGroup {
  weekEnding: IsoDate;
  /** Ascending by (contactDate, applicationId) — deterministic output ordering. */
  entries: WorkSearchRow[];
  /** entries.length < state minimum — rendered as a warning, never a blocker. */
  deficient: boolean;
}

// ---------------------------------------------------------------------------
// Benefit-week date math
//
// Timestamps are interpreted in the machine's local timezone: the claimant
// certifies about calendar weeks as they experienced them, and UTC bucketing
// would move a Friday 11pm application into the next benefit week. All day
// arithmetic goes through the overflow-tolerant Date(y, m, d, 12) constructor
// anchored at noon so DST transitions can never shift a date across midnight.
// ---------------------------------------------------------------------------

/** Local calendar date the timestamp falls on. */
export function localDateOf(isoTimestamp: string): IsoDate {
  const t = new Date(isoTimestamp);
  return toIsoDate(t.getFullYear(), t.getMonth(), t.getDate());
}

/** Week-ending date (inclusive — the end day itself belongs to its own week). */
export function weekEndingOf(isoTimestamp: string, weekEndingDay: WeekEndingDay): IsoDate {
  const t = new Date(isoTimestamp);
  const anchor = new Date(t.getFullYear(), t.getMonth(), t.getDate(), 12);
  const delta = (weekEndingDay - anchor.getDay() + 7) % 7;
  return toIsoDate(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + delta);
}

/** Snap an arbitrary calendar date to the week-ending date of its benefit week. */
export function snapToWeekEnding(date: IsoDate, weekEndingDay: WeekEndingDay): IsoDate {
  return weekEndingOf(`${date}T12:00:00`, weekEndingDay);
}

const MAX_RANGE_WEEKS = 60;

/** Year, month, and day text of an ISO date (`''` for a missing part). */
export function isoDateFields(date: IsoDate): [year: string, month: string, day: string] {
  const [year = '', month = '', day = ''] = date.split('-');
  return [year, month, day];
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** True when value is a valid YYYY-MM-DD calendar date in years 1900–9999. */
export function isCalendarDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const [y, m, d] = isoDateFields(value).map(Number);
  if (!y || !m || !d || y < 1900 || y > 9999) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Year, month (1-12), and day of an ISO date (`NaN` for a missing part). */
export function isoDateParts(date: IsoDate): [year: number, month: number, day: number] {
  const [year, month, day] = isoDateFields(date).map(Number);
  return [year ?? Number.NaN, month ?? Number.NaN, day ?? Number.NaN];
}

/** Every week-ending date from first to last inclusive, ascending. */
export function enumerateWeekEndings(first: IsoDate, last: IsoDate): IsoDate[] {
  if (!isCalendarDate(first) || !isCalendarDate(last) || first > last) return [];
  const out: IsoDate[] = [];
  const [y, m, d] = isoDateParts(first);
  for (let i = 0; ; i++) {
    const we = toIsoDate(y, m - 1, d + 7 * i);
    if (!we || we > last) break;
    out.push(we);
    if (out.length > MAX_RANGE_WEEKS) {
      throw new Error(`Work search range exceeds ${MAX_RANGE_WEEKS} weeks`);
    }
  }
  return out;
}

/** 'MM/DD/YYYY' for week-ending cells. */
export function fmtFormDate(date: IsoDate): string {
  const [y, m, d] = date.split('-');
  return `${m}/${d}/${y}`;
}

/** 'M/D' for per-row contact dates (the year is implied by the week block). */
export function fmtShortDate(date: IsoDate): string {
  const [, m, d] = date.split('-');
  return `${Number(m)}/${Number(d)}`;
}

// ---------------------------------------------------------------------------
// Eligibility
// ---------------------------------------------------------------------------

const SUBMITTED_STATUSES: ReadonlySet<ApplicationStatus> = new Set([
  'applied',
  'interviewing',
  'offer',
  'accepted',
  'rejected',
  // A withdrawn application was still a real employer contact in the week it
  // was submitted; the Results column reports the withdrawal honestly.
  'withdrawn',
  'no_response',
]);

export interface EligibilityOptions {
  /**
   * Promote rows whose appliedAt was never recorded by using the date the
   * application was tracked. Off by default: a date the claimant cannot vouch
   * for must never appear silently on a signed record.
   */
  useCreatedAtFallback?: boolean;
}

export interface EligibilityResult {
  eligible: { application: Application; contactDate: IsoDate; dateFromCreatedAt: boolean }[];
  excluded: ExcludedApplication[];
}

export function partitionEligible(
  apps: Application[],
  opts: EligibilityOptions = {},
): EligibilityResult {
  const eligible: EligibilityResult['eligible'] = [];
  const excluded: ExcludedApplication[] = [];
  for (const app of apps) {
    // A saved bookmark is not an employer contact even if a date is present.
    if (!SUBMITTED_STATUSES.has(app.status)) {
      excluded.push(exclusion(app, 'not_submitted'));
      continue;
    }
    if (app.appliedAt) {
      eligible.push({
        application: app,
        contactDate: localDateOf(app.appliedAt),
        dateFromCreatedAt: false,
      });
      continue;
    }
    if (opts.useCreatedAtFallback) {
      eligible.push({
        application: app,
        contactDate: localDateOf(app.createdAt),
        dateFromCreatedAt: true,
      });
    } else {
      excluded.push({
        ...exclusion(app, 'missing_date'),
        candidateDate: localDateOf(app.createdAt),
      });
    }
  }
  return { eligible, excluded };
}

function exclusion(app: Application, reason: ExclusionReason): ExcludedApplication {
  return {
    applicationId: app.id,
    jobTitle: app.jobTitle,
    jobCompany: app.jobCompany,
    status: app.status,
    reason,
  };
}

// ---------------------------------------------------------------------------
// Column derivation
// ---------------------------------------------------------------------------

const RESULT_SHORT: Record<ApplicationStatus, string> = {
  tentative: '',
  no_response: 'No response',
  saved: '',
  in_progress: 'In progress',
  applied: 'Applied',
  interviewing: 'Interview',
  offer: 'Offer',
  accepted: 'Offer accepted',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
};

const RESULT_LONG: Record<ApplicationStatus, string> = {
  tentative: '',
  no_response: 'No response',
  saved: '',
  in_progress: 'Application in progress',
  applied: 'Application submitted',
  interviewing: 'Interview scheduled',
  offer: 'Job offer received',
  accepted: 'Job offer accepted',
  rejected: 'Not selected',
  withdrawn: 'Application withdrawn',
};

/** Hostname of the best-available application URL, 'www.' stripped. */
function applicationHost(app: Application): string {
  for (const raw of [app.canonicalUrl, app.sourceUrl, app.job?.applyUrl]) {
    const value = raw?.trim();
    if (!value) continue;
    try {
      return new URL(value).hostname.replace(/^www\./, '');
    } catch {
      // Not a parseable URL — try the next candidate.
    }
  }
  return '';
}

function deriveMethod(app: Application): string {
  if (app.applyMethod === 'email') return 'Email';
  if (app.job?.applyEmail || app.job?.applicationChannel === 'email') return 'Email';
  // Every application this app tracks originates from an online posting, so
  // "Online" is the truthful floor when the method was never recorded.
  return 'Online';
}

export function deriveRow(
  app: Application,
  contactDate: IsoDate,
  weekEndingDay: WeekEndingDay,
  opts: { dateFromCreatedAt?: boolean } = {},
): WorkSearchRow {
  const warnings: RowWarning[] = [];
  const host = applicationHost(app);

  const employerName = app.jobCompany.trim() || app.job?.companyName?.trim() || host;
  if (!employerName) warnings.push('missing_company');

  // This app stores city-level locations, never street addresses; states accept
  // the application website for online applications, so location + host is the
  // most complete truthful value available.
  const location = app.capturedLocation?.trim() || app.job?.location?.trim() || '';
  const employerAddress = [location, host].filter(Boolean).join(' - ');
  if (!employerAddress) warnings.push('missing_address');

  const typeOfWork = app.jobTitle.trim() || app.job?.title?.trim() || '';
  if (!typeOfWork) warnings.push('missing_title');

  if (opts.dateFromCreatedAt) warnings.push('date_from_created_at');

  return {
    applicationId: app.id,
    contactDate,
    weekEnding: weekEndingOf(`${contactDate}T12:00:00`, weekEndingDay),
    employerName,
    employerAddress,
    personContacted: '',
    methodOfContact: deriveMethod(app),
    typeOfWork,
    resultShort: RESULT_SHORT[app.status] ?? app.status,
    resultLong: RESULT_LONG[app.status] ?? app.status,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Week grouping
// ---------------------------------------------------------------------------

export interface GroupedWeeks {
  /** One group per week in [first, last], ascending — empty weeks included. */
  weeks: WeekGroup[];
  /** Rows whose week falls outside the selected range — surfaced, never dropped silently. */
  outsideRange: WorkSearchRow[];
}

export function groupByWeek(
  rows: WorkSearchRow[],
  first: IsoDate,
  last: IsoDate,
  spec: StateWorkSearchSpec,
): GroupedWeeks {
  const byWeek = new Map<IsoDate, WorkSearchRow[]>();
  for (const we of enumerateWeekEndings(first, last)) byWeek.set(we, []);
  const outsideRange: WorkSearchRow[] = [];
  for (const row of rows) {
    const bucket = byWeek.get(row.weekEnding);
    if (bucket) bucket.push(row);
    else outsideRange.push(row);
  }
  const weeks: WeekGroup[] = [...byWeek.entries()].map(([weekEnding, entries]) => {
    entries.sort(
      (a, b) =>
        a.contactDate.localeCompare(b.contactDate) ||
        a.applicationId.localeCompare(b.applicationId),
    );
    return { weekEnding, entries, deficient: entries.length < spec.minActivitiesPerWeek };
  });
  return { weeks, outsideRange };
}
