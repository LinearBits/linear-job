import type { ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import { companyFromUrl, linearBitsJobId, parseHttpUrl } from './applicationsByUrlApi';

/** The most rows one import sends; the rest of the file is left out. */
export const CSV_IMPORT_LIMIT = 600;

type Delimiter = ',' | '\t' | ';';

/**
 * The separator the first row uses: rows pasted from a spreadsheet are
 * tab-separated, and some locales' CSV exports use semicolons.
 */
function detectDelimiter(text: string): Delimiter {
  const counts: Record<Delimiter, number> = { ',': 0, '\t': 0, ';': 0 };
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    if (quoted) continue;
    if (char === '\n' || char === '\r') {
      if (counts[','] + counts['\t'] + counts[';'] > 0) break;
    } else if (char === ',' || char === '\t' || char === ';') {
      counts[char] += 1;
    }
  }
  if (counts['\t'] > counts[','] && counts['\t'] >= counts[';']) return '\t';
  if (counts[';'] > counts[',']) return ';';
  return ',';
}

/**
 * RFC 4180 rows: quoted fields may hold the delimiter, line breaks and doubled
 * quotes; rows end in CRLF, LF or a lone CR. A byte-order mark is dropped and
 * fully blank lines are skipped. The delimiter (comma, tab or semicolon) is
 * read from the first row.
 */
export function parseCsv(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, '');
  const delimiter = detectDelimiter(source);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let index = 0;
  const endRow = () => {
    row.push(field);
    if (row.some((cell) => cell.trim() !== '')) rows.push(row);
    row = [];
    field = '';
  };
  while (index < source.length) {
    const char = source[index]!;
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        quoted = false;
      } else {
        field += char;
      }
      index += 1;
      continue;
    }
    if (char === '"' && field.trim() === '') {
      field = '';
      quoted = true;
    } else if (char === delimiter) {
      row.push(field);
      field = '';
    } else if (char === '\r' || char === '\n') {
      endRow();
      if (char === '\r' && source[index + 1] === '\n') index += 1;
    } else {
      field += char;
    }
    index += 1;
  }
  if (field !== '' || row.length > 0) endRow();
  return rows;
}

type ImportField = 'url' | 'title' | 'company' | 'status' | 'applied' | 'location';

/** Header spellings per field, compared lower-cased with spaces, dashes and underscores dropped. */
const HEADER_ALIASES: Record<ImportField, readonly string[]> = {
  url: [
    'url',
    'link',
    'joburl',
    'joblink',
    'postingurl',
    'postinglink',
    'posting',
    'applicationurl',
    'applicationlink',
    'sourceurl',
    'href',
    'website',
  ],
  title: ['title', 'role', 'jobtitle', 'position', 'job', 'roletitle', 'positiontitle'],
  company: ['company', 'companyname', 'employer', 'organization', 'organisation', 'org'],
  status: ['status', 'stage', 'applicationstatus', 'applicationstage'],
  applied: [
    'applied',
    'applieddate',
    'dateapplied',
    'appliedat',
    'appliedon',
    'applicationdate',
    'date',
  ],
  location: ['location', 'city', 'place', 'joblocation'],
};

const normalizeHeader = (value: string) => value.toLowerCase().replace(/[\s_\-./()]+/g, '');

export type ImportColumns = Partial<Record<ImportField, number>>;

/** Which column holds each field; the first matching header wins. */
export function mapImportColumns(header: readonly string[]): ImportColumns {
  const columns: ImportColumns = {};
  header.forEach((cell, index) => {
    const key = normalizeHeader(cell);
    for (const field of Object.keys(HEADER_ALIASES) as ImportField[]) {
      if (columns[field] === undefined && HEADER_ALIASES[field].includes(key)) {
        columns[field] = index;
      }
    }
  });
  return columns;
}

/** Keyed by `normalizeHeader`, so no key may hold a space, dash or underscore. */
const STATUS_WORDS: Record<string, ApplicationStatus> = {
  saved: 'saved',
  save: 'saved',
  wishlist: 'saved',
  bookmarked: 'saved',
  interested: 'saved',
  todo: 'saved',
  inprogress: 'in_progress',
  started: 'in_progress',
  applied: 'applied',
  apply: 'applied',
  submitted: 'applied',
  sent: 'applied',
  interviewing: 'interviewing',
  interview: 'interviewing',
  interviews: 'interviewing',
  screening: 'interviewing',
  phonescreen: 'interviewing',
  onsite: 'interviewing',
  offer: 'offer',
  offered: 'offer',
  offerreceived: 'offer',
  accepted: 'accepted',
  offeraccepted: 'accepted',
  rejected: 'rejected',
  rejection: 'rejected',
  declined: 'rejected',
  closed: 'rejected',
  withdrawn: 'withdrawn',
  withdrew: 'withdrawn',
  noresponse: 'no_response',
  noreply: 'no_response',
  ghosted: 'no_response',
  tentative: 'tentative',
  tentative·review: 'tentative',
};

export function parseImportStatus(value: string): ApplicationStatus | null {
  const key = normalizeHeader(value);
  return key ? (STATUS_WORDS[key] ?? null) : null;
}

const MONTH_NUMBERS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

/** Canonical dedup key for an import row (`jobId` or normalized HTTP URL), or null when invalid. */
export function importLinkKey(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const jobId = linearBitsJobId(trimmed);
  if (jobId) return jobId;
  return parseHttpUrl(trimmed)?.toString() ?? null;
}

/** An applied date as YYYY-MM-DD, or null when the cell is not a valid calendar date. */
export function parseImportDate(value: string): string | null {
  const text = value.trim();
  if (!text) return null;
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:$|[T\s])/.exec(text);
  if (iso) return importCalendarDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const us = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2}|\d{4})$/.exec(text);
  if (us) {
    const year = Number(us[3]) < 100 ? 2000 + Number(us[3]) : Number(us[3]);
    return importCalendarDate(year, Number(us[1]), Number(us[2]));
  }
  const monthFirst = /^([A-Za-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,\s*|\s+)(\d{4})(?:$|\s)/.exec(
    text,
  );
  if (monthFirst) {
    const month = MONTH_NUMBERS[monthFirst[1]!.toLowerCase()];
    return month ? importCalendarDate(Number(monthFirst[3]), month, Number(monthFirst[2])) : null;
  }
  const dayFirst = /^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\.?(?:,\s*|\s+)(\d{4})(?:$|\s)/.exec(
    text,
  );
  if (dayFirst) {
    const month = MONTH_NUMBERS[dayFirst[2]!.toLowerCase()];
    return month ? importCalendarDate(Number(dayFirst[3]), month, Number(dayFirst[1])) : null;
  }
  return null;
}

function importCalendarDate(year: number, month: number, day: number): string | null {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    year < 1900 ||
    year > 9999 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? date.toISOString().slice(0, 10)
    : null;
}

/**
 * The stages the add-by-link API accepts; Interviewing and Offer land in
 * Applied, and a role already tracked is never moved back by an import.
 */
type ImportStage = 'saved' | 'applied';

export type ImportRow =
  | {
      line: number;
      ok: true;
      /** A LinearBits posting id: added from the catalog with its full details. */
      jobId: string | null;
      url: string;
      title: string;
      company: string;
      location: string;
      stage: ImportStage;
      appliedOn: string | null;
      /** Something the import changed or ignored, shown on the row. */
      note: string | null;
    }
  | {
      line: number;
      ok: false;
      url: string;
      title: string;
      company: string;
      reason: string;
      note?: string | null;
    };

export interface PlanCsvImportOptions {
  /** Extra skip/validation reason for a row; returning a string marks the row invalid before URL deduplication. */
  excludeLine?: (line: number) => string | null;
}

export interface ImportPlan {
  rows: ImportRow[];
  columns: ImportColumns;
  /** Data rows past the limit that were left out. */
  overflow: number;
  /** Why nothing can be imported at all (no header, no link column). */
  problem: string | null;
}

const STAGE_LABEL: Record<ApplicationStatus, string> = {
  tentative: 'Tentative',
  no_response: 'No response',
  saved: 'Saved',
  in_progress: 'In progress',
  applied: 'Applied',
  interviewing: 'Interviewing',
  offer: 'Offer',
  accepted: 'Offer accepted',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
};

/** Reads a CSV into rows to import, each valid or skipped with its reason. */
export function planCsvImport(text: string, options?: PlanCsvImportOptions): ImportPlan {
  const table = parseCsv(text);
  const [header, ...data] = table;
  if (!header) {
    return { rows: [], columns: {}, overflow: 0, problem: 'The file has no rows.' };
  }
  const columns = mapImportColumns(header);
  if (columns.url === undefined) {
    return {
      rows: [],
      columns,
      overflow: 0,
      problem:
        'No link column. Name the column with each posting’s address “URL” or “Link” in the first row.',
    };
  }
  const cell = (row: readonly string[], field: ImportField) => {
    const index = columns[field];
    return index === undefined ? '' : (row[index] ?? '').trim();
  };
  const seen = new Map<string, number>();
  const rows: ImportRow[] = data.slice(0, CSV_IMPORT_LIMIT).map((row, index) => {
    const line = index + 2;
    const rawUrl = cell(row, 'url');
    const title = cell(row, 'title');
    const rawCompany = cell(row, 'company');
    const base = { line, url: rawUrl, title, company: rawCompany };
    if (!rawUrl) return { ...base, ok: false, reason: 'No link' };
    const jobId = linearBitsJobId(rawUrl);
    const url = jobId ? null : parseHttpUrl(rawUrl);
    if (!jobId && !url) return { ...base, ok: false, reason: 'Not a web link' };
    const company = rawCompany || (url ? companyFromUrl(url) : '');
    const preExclusion = options?.excludeLine?.(line);
    if (preExclusion) {
      return { ...base, company, ok: false, reason: preExclusion };
    }
    if (!jobId && !title) return { ...base, company, ok: false, reason: 'No role title' };
    const notes: string[] = [];
    const rawStatus = cell(row, 'status');
    const rawAppliedDate = cell(row, 'applied');
    const appliedOn = parseImportDate(rawAppliedDate);
    if (rawAppliedDate && !appliedOn) {
      return {
        ...base,
        company,
        ok: false,
        reason: 'Invalid applied date',
        note: `Applied date: ${rawAppliedDate}`,
      };
    }
    const status = parseImportStatus(rawStatus);
    // A closed role (rejected, withdrawn) would land in the active pipeline as
    // Applied: the add-by-link and catalog adds take only Saved or Applied.
    if (
      status === 'rejected' ||
      status === 'withdrawn' ||
      status === 'no_response' ||
      status === 'tentative'
    ) {
      return {
        ...base,
        company,
        ok: false,
        reason: `${STAGE_LABEL[status]}: closed roles are not imported`,
      };
    }
    const key = jobId ?? url!.toString();
    const earlier = seen.get(key);
    if (earlier !== undefined) {
      return { ...base, company, ok: false, reason: `Same link as row ${earlier}` };
    }
    seen.set(key, line);
    if (rawStatus && !status) notes.push(`Unknown stage “${rawStatus}”`);
    let stage: ImportStage = status === 'saved' ? 'saved' : status ? 'applied' : 'saved';
    if (!status && appliedOn) stage = 'applied';
    if (status && status !== 'saved' && status !== 'applied') {
      notes.push(`${STAGE_LABEL[status]} lands in Applied; move it after`);
    }
    return {
      line,
      ok: true,
      jobId,
      url: jobId ? rawUrl : url!.toString(),
      title,
      company,
      location: cell(row, 'location'),
      stage,
      appliedOn,
      note: notes.length ? notes.join(' · ') : null,
    };
  });
  return {
    rows,
    columns,
    overflow: Math.max(0, data.length - CSV_IMPORT_LIMIT),
    problem: data.length === 0 ? 'The file has a header row but no applications.' : null,
  };
}
