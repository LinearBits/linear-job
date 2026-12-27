import { localIsoDate } from '@jobs/lib/format/isoDate';
import { localDay } from '../followUpDay';
import { inspectZipArchive } from '@linearbits/shared/zipInspect';
import type { FollowUpQueueItem } from '@jobs/shell/jobs/data/followUpApi';
import type { FollowUpHistoryItem } from '@jobs/shell/jobs/data/followUpsHistoryApi';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { statusLabel } from '@jobs/shell/hub/applications/pipelineMeta';
import { applicationCompany, applicationTitle } from './applicationText';

export interface ParsedXlsxSheet {
  name: string;
  headers: string[];
  rows: string[][];
}

export interface ParsedXlsxWorkbook {
  sheetNames: string[];
  sheets: Record<string, ParsedXlsxSheet>;
}

const XLSX_ZIP_LIMITS = {
  maxEntries: 120,
  maxTotalBytes: 16 << 20,
  maxEntryBytes: 4 << 20,
  maxRatio: 200,
  ratioFloorBytes: 2 << 20,
};

/** One bad character reference must not fail the whole import. */
function codePointText(code: number): string {
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
}

// Characters XML 1.0 forbids: Excel calls a workbook holding one corrupt.
// eslint-disable-next-line no-control-regex
const XML_FORBIDDEN_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => codePointText(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => codePointText(parseInt(hex, 16)))
    .replace(/&amp;/g, '&');
}

function escapeXml(text: unknown): string {
  return String(text ?? '')
    .replace(XML_FORBIDDEN_RE, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function attrValue(attrs: string, name: string): string {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = attrs.match(new RegExp(`(?:^|\\s)${escaped}=(?:"([^"]*)"|'([^']*)')`));
  return decodeXmlEntities(m?.[1] ?? m?.[2] ?? '');
}

function colIndexFromRef(ref: string): number {
  const letters = ref.match(/^[A-Za-z]+/)?.[0]?.toUpperCase() ?? '';
  if (!letters) return -1;
  let col = 0;
  for (let i = 0; i < letters.length; i += 1) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return col - 1;
}

function colLetters(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function parseSharedStrings(xml: string): string[] {
  const strings: string[] = [];
  const siRe = /<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>/g;
  for (const m of xml.matchAll(siRe)) {
    const inner = m[1] ?? '';
    const parts: string[] = [];
    for (const t of inner.matchAll(/<(?:\w+:)?t\b[^>]*>([\s\S]*?)<\/(?:\w+:)?t>/g)) {
      parts.push(decodeXmlEntities(t[1] ?? ''));
    }
    strings.push(parts.join(''));
  }
  return strings;
}

function parseRelationships(xml: string): Record<string, string> {
  const rels: Record<string, string> = {};
  for (const m of xml.matchAll(/<Relationship\b([^>]*)\/>/g)) {
    const attrs = m[1] ?? '';
    const id = attrValue(attrs, 'Id');
    const target = attrValue(attrs, 'Target');
    if (id && target) rels[id] = target;
  }
  return rels;
}

function normalizeZipPath(baseDir: string, target: string): string {
  if (target.startsWith('/')) return target.replace(/^\/+/, '');
  if (target.startsWith('xl/')) return target;
  const segments = (baseDir ? `${baseDir}/${target}` : target).split('/');
  const resolved: string[] = [];
  for (const seg of segments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') resolved.pop();
    else resolved.push(seg);
  }
  return resolved.join('/');
}

function excelSerialToIsoDate(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 25000 || serial > 80000) return null;
  const utcMs = Math.round((serial - 25569) * 86_400_000);
  const d = new Date(utcMs);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function extractHyperlinkFormula(formula: string): string | null {
  const m = formula.match(/HYPERLINK\s*\(\s*"([^"]+)"/i);
  return m?.[1]?.trim() || null;
}

function looksDateHeader(header: string): boolean {
  return /\bdate\b|\bfollow[-_\s]*up\b|\bapplied\b/i.test(header);
}

function parseSheetCells(
  sheetXml: string,
  sharedStrings: string[],
  sheetHyperlinks: Record<string, string>,
): { headers: string[]; rows: string[][] } {
  const hyperlinkMap: Record<string, string> = {};
  for (const m of sheetXml.matchAll(/<(?:\w+:)?hyperlink\b([^>]*)\/>/g)) {
    const attrs = m[1] ?? '';
    const ref = attrValue(attrs, 'ref');
    const rid = attrValue(attrs, 'r:id') || attrValue(attrs, 'id');
    const target = (rid && sheetHyperlinks[rid]) || attrValue(attrs, 'location');
    if (ref && target && /^https?:\/\//i.test(target)) {
      hyperlinkMap[ref.toUpperCase()] = target;
    }
  }

  const matrix: string[][] = [];
  const rowRe = /<(?:\w+:)?row\b[^>]*>([\s\S]*?)<\/(?:\w+:)?row>/g;
  // Lazy attributes: a greedy run eats the slash of an empty `<c r="A2" s="1"/>`
  // and swallows the next cell's value.
  const cellRe = /<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g;

  for (const rowMatch of sheetXml.matchAll(rowRe)) {
    const rowBody = rowMatch[1] ?? '';
    const cells: string[] = [];
    let sequentialCol = 0;

    for (const cellMatch of rowBody.matchAll(cellRe)) {
      const attrs = cellMatch[1] ?? '';
      const inner = cellMatch[2] ?? '';
      const ref = attrValue(attrs, 'r').toUpperCase();
      const idx = ref ? colIndexFromRef(ref) : sequentialCol;
      if (idx < 0) continue;
      sequentialCol = idx + 1;

      const cellType = attrValue(attrs, 't');
      const vText = decodeXmlEntities(
        inner.match(/<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/)?.[1] ?? '',
      );
      const fText = decodeXmlEntities(
        inner.match(/<(?:\w+:)?f\b[^>]*>([\s\S]*?)<\/(?:\w+:)?f>/)?.[1] ?? '',
      );

      let value = vText;
      if (cellType === 's') {
        const sIdx = Number.parseInt(vText, 10);
        value = Number.isInteger(sIdx) && sIdx >= 0 ? (sharedStrings[sIdx] ?? '') : '';
      } else if (cellType === 'inlineStr') {
        const parts: string[] = [];
        for (const t of inner.matchAll(/<(?:\w+:)?t\b[^>]*>([\s\S]*?)<\/(?:\w+:)?t>/g)) {
          parts.push(decodeXmlEntities(t[1] ?? ''));
        }
        value = parts.join('');
      } else if (cellType === 'b') {
        value = vText === '1' ? 'TRUE' : 'FALSE';
      }

      const formulaUrl = fText ? extractHyperlinkFormula(fText) : null;
      const relUrl = ref ? hyperlinkMap[ref] : undefined;
      if (formulaUrl && !/^https?:\/\//i.test(value)) value = formulaUrl;
      else if (relUrl && !/^https?:\/\//i.test(value)) value = relUrl;

      while (cells.length <= idx) cells.push('');
      cells[idx] = value.trim();
    }

    if (cells.some((c) => c !== '')) matrix.push(cells);
  }

  if (matrix.length === 0) return { headers: [], rows: [] };
  const rawHeaders = matrix[0] ?? [];
  const width = Math.max(...matrix.map((r) => r.length));
  const headers = Array.from({ length: width }, (_, i) => rawHeaders[i] ?? '');
  const rows = matrix.slice(1).map((row) =>
    Array.from({ length: width }, (_, i) => {
      const val = row[i] ?? '';
      if (val && /^\d{5}(?:\.\d+)?$/.test(val) && looksDateHeader(headers[i] ?? '')) {
        return excelSerialToIsoDate(Number(val)) ?? val;
      }
      return val;
    }),
  );
  return { headers, rows };
}

/** Parse a `.xlsx` binary ArrayBuffer into named worksheets with headers and string cell rows. */
export async function parseXlsxWorkbook(buffer: ArrayBuffer): Promise<ParsedXlsxWorkbook> {
  inspectZipArchive(buffer, XLSX_ZIP_LIMITS);
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(buffer);

  const workbookEntry = zip.file('xl/workbook.xml');
  const relsEntry = zip.file('xl/_rels/workbook.xml.rels');
  if (!workbookEntry || !relsEntry) {
    throw new Error('This file is not a valid Excel (.xlsx) workbook.');
  }

  const [workbookXml, relsXml] = await Promise.all([
    workbookEntry.async('text'),
    relsEntry.async('text'),
  ]);
  const workbookRels = parseRelationships(relsXml);

  const sharedEntry = zip.file('xl/sharedStrings.xml');
  const sharedStrings = sharedEntry ? parseSharedStrings(await sharedEntry.async('text')) : [];

  const sheetNames: string[] = [];
  const sheets: Record<string, ParsedXlsxSheet> = {};

  for (const m of workbookXml.matchAll(/<(?:\w+:)?sheet\b([^>]*)\/?>(?:<\/(?:\w+:)?sheet>)?/g)) {
    const attrs = m[1] ?? '';
    const name = attrValue(attrs, 'name');
    const rid = attrValue(attrs, 'r:id') || attrValue(attrs, 'id');
    const target = rid ? workbookRels[rid] : '';
    if (!name || !target) continue;

    const sheetPath = normalizeZipPath('xl', target);
    const sheetFile = zip.file(sheetPath);
    if (!sheetFile) continue;

    const sheetFileName = sheetPath.split('/').pop() ?? '';
    const sheetDir = sheetPath.includes('/') ? sheetPath.slice(0, sheetPath.lastIndexOf('/')) : '';
    const sheetRelsPath = sheetDir
      ? `${sheetDir}/_rels/${sheetFileName}.rels`
      : `_rels/${sheetFileName}.rels`;
    const sheetRelsFile = zip.file(sheetRelsPath);
    const sheetHyperlinks = sheetRelsFile
      ? parseRelationships(await sheetRelsFile.async('text'))
      : {};

    const parsed = parseSheetCells(await sheetFile.async('text'), sharedStrings, sheetHyperlinks);
    sheetNames.push(name);
    sheets[name] = { name, headers: parsed.headers, rows: parsed.rows };
  }

  if (sheetNames.length === 0) {
    throw new Error('This workbook has no readable sheets.');
  }
  return { sheetNames, sheets };
}

function buildWorksheetXml(rows: readonly (readonly string[])[]): string {
  const xmlRows = rows
    .map((cells, rIdx) => {
      const rNum = rIdx + 1;
      const cellXml = cells
        .map((val, cIdx) => {
          const ref = `${colLetters(cIdx)}${rNum}`;
          return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(val)}</t></is></c>`;
        })
        .join('');
      return `<row r="${rNum}">${cellXml}</row>`;
    })
    .join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${xmlRows}</sheetData></worksheet>`;
}

export async function buildTrackerXlsxBlob(data: {
  applications?: readonly Application[];
  due?: readonly FollowUpQueueItem[];
  upcoming?: readonly FollowUpQueueItem[];
  history?: readonly FollowUpHistoryItem[];
}): Promise<Blob> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();

  const queueRows: string[][] = [
    [
      'Bucket',
      'Priority',
      'Status',
      'Job Title',
      'Company',
      'Follow-Up Date',
      'Action / Next Step',
      'Channel / Cadence',
      'Recipient',
      'URL',
    ],
    ...(data.due ?? []).map((item) => [
      'Due',
      item.leadPriority || (item.priority === 1 ? 'High' : 'Normal'),
      item.status,
      item.jobTitle,
      item.company,
      localDay(item.dueAt),
      item.nextAction || item.reason,
      item.cadenceKind,
      item.recipientEmail || item.recipientName || '',
      item.applyUrl || '',
    ]),
    ...(data.upcoming ?? []).map((item) => [
      'Upcoming',
      item.leadPriority || (item.priority === 1 ? 'High' : 'Normal'),
      item.status,
      item.jobTitle,
      item.company,
      localDay(item.dueAt),
      item.nextAction || item.reason,
      item.cadenceKind,
      item.recipientEmail || item.recipientName || '',
      item.applyUrl || '',
    ]),
  ];

  const appRows: string[][] = [
    [
      'Status',
      'Priority',
      'Job Title',
      'Company',
      'Location',
      'Job Type',
      'Contract Type',
      'Rate / Salary',
      'Source',
      'Applied Date',
      'Follow-Up Date',
      'Next Action',
      'URL',
      'Notes',
    ],
    ...(data.applications ?? []).map((app) => {
      const comp =
        app.compMin || app.compMax
          ? `${app.compCurrency || 'USD'} ${app.compMin ?? ''}${app.compMax && app.compMax !== app.compMin ? `-${app.compMax}` : ''}${app.compUnit ? `/${app.compUnit}` : ''}`
          : '';
      return [
        statusLabel(app.status),
        app.priority ?? '',
        applicationTitle(app),
        applicationCompany(app),
        app.job?.location ?? '',
        app.employmentType ?? '',
        app.contractType ?? '',
        comp,
        app.leadSource ?? '',
        localDay(app.appliedAt),
        localDay(app.nextFollowUpAt),
        app.nextAction ?? '',
        app.job?.applyUrl || app.canonicalUrl || app.sourceUrl || '',
        app.notes ?? '',
      ];
    }),
  ];

  const historyRows: string[][] = [
    [
      'Occurred Date',
      'Target',
      'Kind',
      'Channel',
      'Job Title',
      'Company',
      'Recipient',
      'Note',
      'Next Follow-Up',
      'URL',
    ],
    ...(data.history ?? []).map((item) => [
      localDay(item.occurredAt),
      item.targetType,
      item.kind,
      item.channel ?? '',
      item.jobTitle,
      item.company,
      item.recipientName || item.recipientEmail || '',
      item.note,
      localDay(item.followUpAt),
      item.applyUrl || '',
    ]),
  ];

  const sheetSpecs = [
    { id: 1, name: 'Follow_Up_Queue', rows: queueRows },
    { id: 2, name: 'Applications', rows: appRows },
    { id: 3, name: 'Follow_Up_History', rows: historyRows },
  ];

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  ${sheetSpecs
    .map(
      (s) =>
        `<Override PartName="/xl/worksheets/sheet${s.id}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join('\n  ')}
</Types>`,
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
  );
  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${sheetSpecs
      .map((s) => `<sheet name="${escapeXml(s.name)}" sheetId="${s.id}" r:id="rId${s.id}"/>`)
      .join('\n    ')}
  </sheets>
</workbook>`,
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheetSpecs
    .map(
      (s) =>
        `<Relationship Id="rId${s.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${s.id}.xml"/>`,
    )
    .join('\n  ')}
</Relationships>`,
  );

  for (const s of sheetSpecs) {
    zip.file(`xl/worksheets/sheet${s.id}.xml`, buildWorksheetXml(s.rows));
  }

  return zip.generateAsync({ type: 'blob' });
}

export async function downloadTrackerXlsx(
  data: Parameters<typeof buildTrackerXlsxBlob>[0],
  filename = `job-tracker-${localIsoDate()}.xlsx`,
): Promise<void> {
  const blob = await buildTrackerXlsxBlob(data);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
