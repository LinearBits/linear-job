import { followUpInstant } from '../followUpDay';
import { parseCsv, planCsvImport, type ImportPlan, type ImportRow } from './trackerCsvImport';
import type { ParsedXlsxWorkbook } from './trackerXlsx';

/**
 * Parses spreadsheet lead, compensation, contract type, and follow-up columns
 * into canonical backend values allowed by `applicationLeadPatchPayload`.
 */
export interface ParsedSpreadsheetLeadFields {
  notes?: string;
  priority?: 'high' | 'medium' | 'low';
  leadSource?:
    | 'job_board'
    | 'company_site'
    | 'referral'
    | 'recruiter_inbound'
    | 'hiring_post'
    | 'staffing_agency'
    | 'cold_outreach'
    | 'extension'
    | 'ai_apply'
    | 'email_forward'
    | 'other';
  employmentType?: 'full_time' | 'part_time' | 'contract' | 'temporary' | 'internship';
  contractType?: 'w2' | 'c2c' | '1099' | 'contract_to_hire' | 'freelance' | 'fractional';
  workMode?: 'remote' | 'hybrid' | 'on_site';
  compMin?: number;
  compMax?: number;
  compCurrency?: string;
  compUnit?: 'hour' | 'day' | 'week' | 'month' | 'year';
  nextFollowUpAt?: string;
  nextAction?: string;
}

export type EnhancedImportRow = ImportRow & {
  leadFields?: ParsedSpreadsheetLeadFields;
};

export interface EnhancedImportPlan {
  rows: EnhancedImportRow[];
  overflow: number;
  problem: string | null;
}

export function parseImportPriority(raw: string): 'high' | 'medium' | 'low' | undefined {
  const s = raw.trim().toLowerCase();
  if (!s) return undefined;
  if (s.includes('high') || s === 'first' || s === 'p1' || s === 'urgent') return 'high';
  if (s.includes('low') || s === 'p3') return 'low';
  if (s.includes('med') || s.includes('normal') || s === 'p2') return 'medium';
  return undefined;
}

export function parseImportLeadSource(
  raw: string,
): ParsedSpreadsheetLeadFields['leadSource'] | undefined {
  const s = raw.trim().toLowerCase();
  if (!s) return undefined;
  if (s.includes('aiapply') || s.includes('ai apply') || s.includes('ai_apply')) return 'ai_apply';
  if (s.includes('referral') || s.includes('referred')) return 'referral';
  if (s.includes('staffing') || s.includes('agency')) return 'staffing_agency';
  if (s.includes('recruiter') || s.includes('inbound')) return 'recruiter_inbound';
  if (s.includes('post') || s.includes('social')) return 'hiring_post';
  if (s.includes('cold')) return 'cold_outreach';
  if (s.includes('forward') || s.includes('email')) return 'email_forward';
  if (s.includes('extension')) return 'extension';
  if (
    s.includes('indeed') ||
    s.includes('linkedin') ||
    s.includes('dice') ||
    s.includes('ziprecruiter') ||
    s.includes('glassdoor') ||
    s.includes('job_board') ||
    s.includes('job board')
  ) {
    return 'job_board';
  }
  if (
    s.includes('greenhouse') ||
    s.includes('lever') ||
    s.includes('workday') ||
    s.includes('ripplehire') ||
    s.includes('ashby') ||
    s.includes('icims') ||
    s.includes('smartrecruiters') ||
    s.includes('company') ||
    s.includes('ats') ||
    s.includes('direct') ||
    s.includes('careers')
  ) {
    return 'company_site';
  }
  return 'other';
}

export function parseImportEmploymentType(
  raw: string,
): ParsedSpreadsheetLeadFields['employmentType'] | undefined {
  const s = raw.trim().toLowerCase();
  if (!s) return undefined;
  if (s.includes('contract')) return 'contract';
  if (s.includes('part-time') || s.includes('part time') || s.includes('part_time')) {
    return 'part_time';
  }
  if (s.includes('intern')) return 'internship';
  if (s.includes('temp')) return 'temporary';
  if (s.includes('full-time') || s.includes('full time') || s.includes('full_time')) {
    return 'full_time';
  }
  return undefined;
}

export function parseImportContractType(
  raw: string,
): ParsedSpreadsheetLeadFields['contractType'] | undefined {
  const s = raw.trim().toLowerCase();
  if (!s) return undefined;
  if (s.includes('w2') || s.includes('w-2')) return 'w2';
  if (s.includes('c2c') || s.includes('corp-to-corp') || s.includes('corp to corp')) return 'c2c';
  if (s.includes('1099')) return '1099';
  if (s.includes('contract-to-hire') || s.includes('contract to hire') || s.includes('c2h')) {
    return 'contract_to_hire';
  }
  if (s.includes('freelance')) return 'freelance';
  if (s.includes('fractional')) return 'fractional';
  return undefined;
}

export function parseImportWorkMode(
  locationRaw: string,
  extraRaw = '',
): ParsedSpreadsheetLeadFields['workMode'] | undefined {
  const s = `${locationRaw} ${extraRaw}`.trim().toLowerCase();
  if (!s) return undefined;
  if (s.includes('hybrid')) return 'hybrid';
  if (s.includes('remote')) return 'remote';
  if (s.includes('on-site') || s.includes('onsite') || s.includes('on_site')) return 'on_site';
  return undefined;
}

export function parseImportCompensation(raw: string): {
  compMin?: number;
  compMax?: number;
  compCurrency?: string;
  compUnit?: ParsedSpreadsheetLeadFields['compUnit'];
} {
  const text = raw.trim();
  if (!text) return {};
  // A "401k match" is a benefit, not the top of the range.
  const primary = text.replace(/\b401\s*(?:\(\s*k\s*\)|k\b)/gi, '').split('(')[0] ?? text;
  const amounts = [...primary.matchAll(/\$?\s*([\d,]+(?:\.\d+)?)\s*(k)?/gi)];
  // "$180-200k" writes the k once for both ends.
  const sharedK = !amounts[0]?.[2] && Boolean(amounts[1]?.[2]);
  const nums = amounts
    .map((m, index) => {
      const base = Number((m[1] ?? '').replace(/,/g, ''));
      if (!Number.isFinite(base) || base <= 0) return null;
      const thousands = m[2] || (index === 0 && sharedK && base < 1000);
      return thousands ? Math.round(base * 1000) : Math.round(base);
    })
    .filter((n): n is number => n !== null);
  if (nums.length === 0) return {};

  const min = nums[0]!;
  const max = nums[1] && nums[1] >= min ? nums[1] : undefined;
  const lower = primary.toLowerCase();
  let unit: ParsedSpreadsheetLeadFields['compUnit'];
  if (/\/\s*hr|\/\s*hour|\bhourly\b|\bper\s+hour\b/.test(lower)) unit = 'hour';
  else if (/\/\s*day|\bdaily\b|\bper\s+day\b/.test(lower)) unit = 'day';
  else if (/\/\s*wk|\/\s*week|\bweekly\b/.test(lower)) unit = 'week';
  else if (/\/\s*mo|\/\s*month|\bmonthly\b/.test(lower)) unit = 'month';
  else if (/\/\s*yr|\/\s*year|\bannual|\bsalary\b/.test(lower)) unit = 'year';
  else if (min >= 1000) unit = 'year';
  else if (min >= 200) unit = 'day';
  else unit = 'hour';

  return {
    compMin: min,
    ...(max ? { compMax: max } : {}),
    compCurrency: /€/.test(primary) ? 'EUR' : /£/.test(primary) ? 'GBP' : 'USD',
    compUnit: unit,
  };
}

function normHeader(h: string): string {
  return h
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function findColumn(headers: readonly string[], aliases: readonly string[]): number {
  const normalized = headers.map(normHeader);
  for (const alias of aliases) {
    const idx = normalized.indexOf(alias);
    if (idx !== -1) return idx;
  }
  return -1;
}

function parseFollowUpIso(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return followUpInstant(trimmed) ?? undefined;
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return undefined;
  return d.toISOString();
}

function csvEscape(cell: string): string {
  if (!/[",\r\n]/.test(cell)) return cell;
  return `"${cell.replace(/"/g, '""')}"`;
}

function serializeCsvGrid(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): string {
  return [headers, ...rows].map((r) => r.map((c) => csvEscape(c ?? '')).join(',')).join('\n');
}

function isSkippedStage(raw: string): boolean {
  const s = raw.trim().toLowerCase();
  return s === 'skipped' || s === 'skip' || s === 'ignored' || s === 'not fit' || s === 'not a fit';
}

function isFollowUpQueueStage(raw: string): boolean {
  const s = raw.trim().toLowerCase();
  return (
    s.includes('follow up') ||
    s.includes('follow-up') ||
    s.includes('followup') ||
    s === 'external ats' ||
    s === 'to apply'
  );
}

/**
 * Plans an import from raw headers + cell rows (used by both CSV text and `.xlsx` sheets),
 * keeping core URL validation, duplicate checks, and applied-date semantics in `planCsvImport`
 * while extracting lead priority, source, employment/contract type, rate, follow-up date/action,
 * and notes for the server.
 */
export function planSpreadsheetImport(
  headers: readonly string[],
  dataRows: readonly (readonly string[])[],
): EnhancedImportPlan {
  if (headers.length === 0) {
    return { rows: [], overflow: 0, problem: 'The file has no rows.' };
  }

  const statusIdx = findColumn(headers, ['status', 'application status', 'stage']);
  const appliedIdx = findColumn(headers, ['applied date', 'date applied', 'applied on', 'applied']);
  const genericDateIdx = findColumn(headers, ['date']);
  const titleIdx = findColumn(headers, ['job title', 'title', 'role', 'position']);
  const companyIdx = findColumn(headers, ['company name', 'company', 'employer', 'organization']);
  const locationIdx = findColumn(headers, ['location', 'city']);
  const priorityIdx = findColumn(headers, ['priority']);
  const sourceIdx = findColumn(headers, ['source', 'lead source', 'method']);
  const empTypeIdx = findColumn(headers, ['job type', 'employment type', 'type']);
  const contractIdx = findColumn(headers, ['contract type', 'contract']);
  const compIdx = findColumn(headers, ['rate salary', 'rate', 'salary', 'compensation', 'pay']);
  const followUpIdx = findColumn(headers, [
    'follow up date',
    'followup date',
    'next follow up',
    'follow up',
  ]);
  const nextActionIdx = findColumn(headers, [
    'action next step',
    'next action',
    'next step',
    'action',
  ]);
  const notesIdx = findColumn(headers, ['notes', 'reason notes', 'follow up notes', 'reason']);

  const preparedHeaders = [...headers];
  const needsAppliedCol = appliedIdx === -1 && genericDateIdx !== -1;
  const effectiveAppliedIdx = appliedIdx !== -1 ? appliedIdx : preparedHeaders.length;
  if (needsAppliedCol) preparedHeaders.push('Applied date');

  const nonBlankDataRows = dataRows.filter((rawRow) =>
    Array.from({ length: headers.length }, (_, c) => (rawRow[c] ?? '').trim()).some(Boolean),
  );
  const skippedLines = new Set<number>();
  const followUpLines = new Set<number>();
  const preparedRows = nonBlankDataRows.map((rawRow, idx) => {
    const row = Array.from({ length: headers.length }, (_, c) => (rawRow[c] ?? '').trim());
    const rawStatus = statusIdx !== -1 ? (row[statusIdx] ?? '') : '';
    const lineNum = idx + 2;

    if (isSkippedStage(rawStatus)) {
      skippedLines.add(lineNum);
    } else if (isFollowUpQueueStage(rawStatus)) {
      followUpLines.add(lineNum);
      if (statusIdx !== -1) row[statusIdx] = 'saved';
    }

    if (needsAppliedCol) {
      const dateVal = row[genericDateIdx] ?? '';
      const normStatus = (statusIdx !== -1 ? (row[statusIdx] ?? '') : '').toLowerCase();
      row.push(normStatus.includes('applied') ? dateVal : '');
    } else if (
      appliedIdx !== -1 &&
      genericDateIdx !== -1 &&
      !row[appliedIdx] &&
      row[genericDateIdx]
    ) {
      const normStatus = (statusIdx !== -1 ? (row[statusIdx] ?? '') : '').toLowerCase();
      if (normStatus.includes('applied')) row[effectiveAppliedIdx] = row[genericDateIdx] ?? '';
    }
    return row;
  });

  const basePlan: ImportPlan = planCsvImport(serializeCsvGrid(preparedHeaders, preparedRows));
  if (basePlan.problem && basePlan.rows.length === 0) {
    return basePlan;
  }

  const enhancedRows: EnhancedImportRow[] = basePlan.rows.map((item) => {
    const sourceIdxOffset = item.line - 2;
    const rawRow = nonBlankDataRows[sourceIdxOffset] ?? [];
    if (skippedLines.has(item.line)) {
      const skippedRow: EnhancedImportRow = {
        ok: false,
        line: item.line,
        url: item.url,
        title: titleIdx !== -1 ? (rawRow[titleIdx] ?? item.title).trim() : item.title,
        company: companyIdx !== -1 ? (rawRow[companyIdx] ?? item.company).trim() : item.company,
        reason: 'Marked Skipped in sheet',
      };
      return skippedRow;
    }
    if (!item.ok) return item;

    const leadFields: ParsedSpreadsheetLeadFields = {};
    if (priorityIdx !== -1) {
      const p = parseImportPriority(rawRow[priorityIdx] ?? '');
      if (p) leadFields.priority = p;
    }
    if (sourceIdx !== -1) {
      const ls = parseImportLeadSource(rawRow[sourceIdx] ?? '');
      if (ls) leadFields.leadSource = ls;
    }
    const rawEmp = empTypeIdx !== -1 ? (rawRow[empTypeIdx] ?? '') : '';
    const rawContract = contractIdx !== -1 ? (rawRow[contractIdx] ?? '') : '';
    if (rawEmp) {
      const emp = parseImportEmploymentType(rawEmp);
      if (emp) leadFields.employmentType = emp;
    }
    const contract = parseImportContractType(rawContract || rawEmp);
    if (contract) leadFields.contractType = contract;

    const workMode = parseImportWorkMode(
      locationIdx !== -1 ? (rawRow[locationIdx] ?? '') : '',
      `${titleIdx !== -1 ? (rawRow[titleIdx] ?? '') : ''} ${rawEmp}`,
    );
    if (workMode) leadFields.workMode = workMode;

    if (compIdx !== -1) {
      const comp = parseImportCompensation(rawRow[compIdx] ?? '');
      if (comp.compMin !== undefined) leadFields.compMin = comp.compMin;
      if (comp.compMax !== undefined) leadFields.compMax = comp.compMax;
      if (comp.compCurrency) leadFields.compCurrency = comp.compCurrency;
      if (comp.compUnit) leadFields.compUnit = comp.compUnit;
    }
    if (followUpIdx !== -1) {
      const nextFollowUpAt = parseFollowUpIso(rawRow[followUpIdx] ?? '');
      if (nextFollowUpAt) leadFields.nextFollowUpAt = nextFollowUpAt;
    }
    if (nextActionIdx !== -1) {
      const action = (rawRow[nextActionIdx] ?? '').trim().slice(0, 200);
      if (action) leadFields.nextAction = action;
    }
    if (notesIdx !== -1) {
      const notes = (rawRow[notesIdx] ?? '').trim().slice(0, 10000);
      if (notes) leadFields.notes = notes;
    }

    const hasLead = Object.keys(leadFields).length > 0;
    const note =
      followUpLines.has(item.line) && !item.note ? 'External ATS follow-up saved' : item.note;
    return {
      ...item,
      ...(note ? { note } : {}),
      ...(hasLead ? { leadFields } : {}),
    };
  });

  return {
    rows: enhancedRows,
    overflow: basePlan.overflow,
    problem: basePlan.problem,
  };
}

export function planEnhancedCsvText(text: string): EnhancedImportPlan {
  const rows = parseCsv(text);
  if (rows.length === 0) return { rows: [], overflow: 0, problem: 'The file has no rows.' };
  return planSpreadsheetImport(rows[0] ?? [], rows.slice(1));
}

export function pickDefaultXlsxSheet(workbook: ParsedXlsxWorkbook): string {
  const preferred = ['Follow_Up_Queue', 'Indeed_2026_12_17', 'Applications'];
  for (const name of preferred) {
    if (workbook.sheets[name]) return name;
  }
  return workbook.sheetNames[0] ?? '';
}
