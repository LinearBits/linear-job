import { inspectZipArchive } from '@linearbits/shared/zipInspect';
import type JSZip from 'jszip';

export interface Cell {
  text: string;
  href?: string;
  numeric?: boolean;
}
export type Row = Record<string, Cell>;
export interface Sheet {
  name: string;
  rows: Record<number, Row>;
  choices: Record<string, string[]>;
  dates: Set<string>;
}

export const value = (row: Row | undefined, col: string) => row?.[col]?.text ?? '';
export const columns = (sheet: Sheet) => Object.keys(sheet.rows[5] ?? {});
export const entries = (sheet: Sheet) =>
  Object.keys(sheet.rows)
    .map(Number)
    .filter((n) => n > 5);
const day = 86400000;

function elements(root: Document | Element, tag: string) {
  return Array.from(root.getElementsByTagName('*')).filter((el) => el.localName === tag);
}

async function xml(zip: JSZip, path: string) {
  const source = await zip.file(path)?.async('string');
  if (!source || source.length > 4 * 1024 * 1024 || /<!\s*(?:DOCTYPE|ENTITY)/i.test(source)) {
    throw new Error('Invalid workbook XML');
  }
  const doc = new DOMParser().parseFromString(source, 'application/xml');
  if (!doc.documentElement || elements(doc, 'parsererror').length)
    throw new Error('Unreadable workbook');
  return doc;
}

function dateStyles(styles: Document) {
  const formats = new Set(['14', '15', '16', '17', '22']);
  for (const format of elements(styles, 'numFmt')) {
    if (/(?:yyyy|yy|dd|mmm)/i.test(format.getAttribute('formatCode') ?? '')) {
      formats.add(format.getAttribute('numFmtId') ?? '');
    }
  }
  const xfs = elements(styles, 'cellXfs')[0];
  return new Set(
    xfs
      ? elements(xfs, 'xf').flatMap((xf, i) =>
          formats.has(xf.getAttribute('numFmtId') ?? '') ? [String(i)] : [],
        )
      : [],
  );
}

// The workbook uses literal HYPERLINK targets. Never evaluate expressions or
// place worksheet markup in the page. All other formulas use cached values.
function parseSheet(
  name: string,
  doc: Document,
  strings: string[],
  styles: Set<string>,
  epoch1904: boolean,
) {
  const sheet: Sheet = { name, rows: {}, choices: {}, dates: new Set() };
  for (const cell of elements(doc, 'c')) {
    const [, col, index] = /^([A-Z]{1,2})([1-9]\d{0,5})$/.exec(cell.getAttribute('r') ?? '') ?? [];
    if (!col || !index) continue;
    const row = Number(index);
    const type = cell.getAttribute('t');
    const date = styles.has(cell.getAttribute('s') ?? '');
    if (date && row > 5) sheet.dates.add(col);
    let text = elements(cell, 'v')[0]?.textContent ?? '';
    if (type === 's' && text) text = strings[Number(text)] ?? '';
    if (type === 'inlineStr')
      text = elements(cell, 't')
        .map((t) => t.textContent)
        .join('');
    const formula = elements(cell, 'f')[0]?.textContent?.trim() ?? '';
    const literal = /^HYPERLINK\(\s*"((?:[^"]|"")*)"\s*,\s*"((?:[^"]|"")*)"\s*\)$/i.exec(formula);
    const href = literal?.[1]?.replaceAll('""', '"');
    if (!text && literal) text = literal[2]?.replaceAll('""', '"') || href || '';
    if (!text) continue;
    const numeric = (!type || type === 'n') && Number.isFinite(Number(text));
    if (numeric && date) {
      const serial = Math.floor(Number(text));
      const epoch = epoch1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, serial < 60 ? 31 : 30);
      if (serial >= 0 && serial < 2957000)
        text = new Date(epoch + serial * day).toISOString().slice(0, 10);
    }
    (sheet.rows[row] ??= {})[col] = { text, ...(href && { href }), numeric: numeric && !date };
  }
  for (const rule of elements(doc, 'dataValidation')) {
    if (rule.getAttribute('type') !== 'list') continue;
    const col = /^([A-Z]+)/.exec(rule.getAttribute('sqref') ?? '')?.[1];
    const list = /^"([^"]+)"$/.exec(elements(rule, 'formula1')[0]?.textContent ?? '')?.[1];
    if (col && list) sheet.choices[col] = list.split(',');
  }
  if (!columns(sheet).length) throw new Error('Missing tracker columns');
  for (const column of columns(sheet)) {
    if (/^(?:review date|applied on|last searched)$/i.test(value(sheet.rows[5], column))) {
      sheet.dates.add(column);
    }
  }
  return sheet;
}

export async function readTracker(bytes: ArrayBuffer) {
  inspectZipArchive(bytes, {
    maxEntries: 100,
    maxTotalBytes: 16 << 20,
    maxEntryBytes: 4 << 20,
    maxRatio: 200,
    ratioFloorBytes: 2 << 20,
  });
  const { default: Zip } = await import('jszip');
  const zip = await Zip.loadAsync(bytes);
  const workbook = await xml(zip, 'xl/workbook.xml');
  const relationships = await xml(zip, 'xl/_rels/workbook.xml.rels');
  const paths = new Map(
    elements(relationships, 'Relationship').map((rel) => [
      rel.getAttribute('Id'),
      rel.getAttribute('Target') ?? '',
    ]),
  );
  const strings = zip.file('xl/sharedStrings.xml')
    ? elements(await xml(zip, 'xl/sharedStrings.xml'), 'si').map((si) =>
        elements(si, 't')
          .map((t) => t.textContent)
          .join(''),
      )
    : [];
  const styles = zip.file('xl/styles.xml')
    ? dateStyles(await xml(zip, 'xl/styles.xml'))
    : new Set<string>();
  const epoch1904 = /^(1|true)$/.test(
    elements(workbook, 'workbookPr')[0]?.getAttribute('date1904') ?? '',
  );
  const sheets: Sheet[] = [];
  for (const node of elements(workbook, 'sheet')) {
    const target = paths.get(node.getAttribute('r:id')) ?? '';
    const name = node.getAttribute('name');
    const local = /^(?:\/xl\/)?(worksheets\/sheet\d+\.xml)$/.exec(target)?.[1];
    if (!name || !local || sheets.length >= 12 || sheets.some((s) => s.name === name)) {
      throw new Error('Invalid tracker sheet');
    }
    sheets.push(parseSheet(name, await xml(zip, 'xl/' + local), strings, styles, epoch1904));
  }
  if (!sheets.some((sheet) => sheet.name === 'Applications'))
    throw new Error('Missing applications');
  return sheets;
}

export function todayISO() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export function payInputInvalid(index: number, input: string) {
  if (!input) return false;
  const n = Number(input);
  return (
    !Number.isFinite(n) ||
    n < 0 ||
    (index === 8 && !Number.isSafeInteger(n)) ||
    (index === 11 && n === 0)
  );
}

function payRows(sheet: Sheet) {
  const rows = { ...sheet.rows };
  const amount = (n: number) => {
    const field = value(rows[n], 'C');
    return field && !payInputInvalid(n, field) ? Number(field) : NaN;
  };
  const money = (n: number) => ({
    text: Number.isFinite(n) ? n.toFixed(2) : '',
    numeric: true,
  });
  const gross = [amount(6) * amount(7), amount(8) * amount(9), amount(10)];
  gross.forEach((pay, i) => {
    rows[15 + i] = { ...rows[15 + i], B: money(pay), C: money((pay - amount(12)) / amount(11)) };
  });
  return rows;
}

// Recalculate just the tracker's known summaries from the current rows.
// No arbitrary formula text or cached TODAY value participates.
export function trackerSnapshot(sheets: Sheet[], today = todayISO()) {
  const apps = sheets.find((s) => s.name === 'Applications');
  if (!apps) return sheets;
  const records = entries(apps).flatMap((n) => {
    const row = apps.rows[n];
    return row && value(row, 'A') ? [row] : [];
  });
  const open = records.filter((row) => value(row, 'D') && value(row, 'D') !== 'Closed');
  const nextWeek = new Date(Date.parse(today) + day * 7).toISOString().slice(0, 10);
  const number = (n: number) => ({ text: String(n), numeric: true });
  return sheets.map((sheet) => {
    if (sheet.name === 'Pay comparison') return { ...sheet, rows: payRows(sheet) };
    const rows = { ...sheet.rows };
    if (sheet === apps) {
      const summary = { ...rows[3] };
      // The summary captions differ from the underlying stage names.
      const stages = { B: 'Waiting', D: 'Verify', F: 'New', J: 'Interview', L: 'Applied' };
      for (const [col, stage] of Object.entries(stages)) {
        if (summary[col])
          summary[col] = number(records.filter((r) => value(r, 'D') === stage).length);
      }
      if (rows[3]) rows[3] = summary;
      return { ...sheet, rows };
    }
    if (sheet.name !== 'Overview') return sheet;
    const counts: Record<string, number> = {};
    for (let i = 6; i <= 12; i++) {
      const row = { ...rows[i] };
      const stage = value(row, 'A');
      let total = 0;
      for (const col of ['B', 'C', 'D', 'E']) {
        const type = value(rows[5], col);
        const count = records.filter(
          (r) => value(r, 'C') === type && value(r, 'D') === stage,
        ).length;
        row[col] = number(count);
        counts[col] = (counts[col] ?? 0) + count;
        total += count;
      }
      rows[i] = { ...row, F: number(total) };
      counts['F'] = (counts['F'] ?? 0) + total;
    }
    rows[13] = { ...rows[13] };
    for (const [col, n] of Object.entries(counts)) rows[13][col] = number(n);
    rows[15] = { ...rows[15], E: { text: today } };
    const priority = (label: string) => open.filter((r) => value(r, 'K') === label).length;
    const dates = open.map((r) => value(r, 'E'));
    const totals = [
      [open.length, dates.filter((d) => d && d < today).length],
      [
        open.filter((r) => ['Remote', 'US remote'].includes(value(r, 'I'))).length,
        dates.filter((d) => d === today).length,
      ],
      [priority('First'), dates.filter((d) => d > today && d <= nextWeek).length],
      [priority('Follow-up'), dates.filter((d) => d > nextWeek).length],
      [priority('Back burner'), dates.filter((d) => !d).length],
      [records.length - (counts['F'] ?? 0), records.filter((r) => value(r, 'Q')).length],
    ];
    totals.forEach(([work, due], i) => {
      rows[16 + i] = { ...rows[16 + i], B: number(work ?? 0), E: number(due ?? 0) };
    });
    return { ...sheet, rows };
  });
}
