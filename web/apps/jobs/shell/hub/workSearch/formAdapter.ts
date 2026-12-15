import type { PDFDocument, PDFFont, PDFForm, PDFTextField } from 'pdf-lib';
import type { FormId, StateCode } from './stateRegistry';
import type { IsoDate, WeekGroup, WorkSearchRow } from './workSearchEntries';

/**
 * Contract for a bundled official state form plus the fill helpers every
 * adapter shares. Identity policy for all adapters: claimant NAME fields only —
 * SSN, claimant-id, phone, signature, and date-signed fields are never written,
 * so nothing sensitive leaves the user's hands.
 */

export interface Claimant {
  firstName: string;
  /** At most one character — official forms use single-letter MI boxes (ADJ034F enforces MaxLen 1). */
  middleInitial: string;
  lastName: string;
}

export interface FillOptions {
  /**
   * Flatten the AcroForm so the record is frozen. Multi-copy output is always
   * flattened regardless: unflattened copies share field names, and most
   * viewers would then mirror one copy's values onto all of them.
   */
  flatten: boolean;
}

export interface OfficialFormAdapter {
  id: FormId;
  stateCode: StateCode;
  /** 'acroform' fills fields by name; 'overlay' draws text at measured coordinates. */
  kind: 'acroform' | 'overlay';
  /** Week blocks per copy of the template and rows per block. */
  weeksPerCopy: number;
  rowsPerWeek: number;
  /**
   * The template prints a week-ending date somewhere on each block. False for
   * flat row-list sheets, where an empty week has nothing to label and would
   * otherwise cost a whole indistinguishable blank copy.
   */
  printsWeekEnding: boolean;
  /** Fetch the bundled blank template (browser path; tests read the asset from disk instead). */
  loadBytes(): Promise<Uint8Array>;
  fill(
    formBytes: Uint8Array,
    claimant: Claimant,
    weeks: WeekGroup[],
    opts: FillOptions,
  ): Promise<Uint8Array>;
}

/** Best-effort First / MI / Last from a display name; always user-reviewable in the dialog. */
export function splitClaimantName(fullName: string): Claimant {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  const first = parts[0] ?? '';
  if (parts.length <= 1) return { firstName: first, middleInitial: '', lastName: '' };
  const middle = parts.length > 2 ? (parts[1]?.[0] ?? '') : '';
  return {
    firstName: first,
    middleInitial: middle,
    lastName: parts[parts.length - 1] ?? '',
  };
}

export interface FittedText {
  text: string;
  fontSize: number;
}

/**
 * Fit text into a fixed-width field. Official-form fields carry DoNotScroll, so
 * anything wider than the box is silently clipped in print — shrink first
 * (maxSize down to minSize in half-point steps), then hard-truncate with an
 * ellipsis. The preview shows the fitted text, so what the user approves is
 * exactly what prints.
 */
export function fitText(
  text: string,
  maxWidthPt: number,
  measure: (s: string, size: number) => number,
  opts: { maxSize?: number; minSize?: number } = {},
): FittedText {
  const maxSize = opts.maxSize ?? 9;
  const minSize = opts.minSize ?? 6;
  const value = text.trim();
  if (!value) return { text: '', fontSize: maxSize };
  for (let size = maxSize; size >= minSize; size -= 0.5) {
    if (measure(value, size) <= maxWidthPt) return { text: value, fontSize: size };
  }
  let truncated = value;
  while (truncated.length > 1 && measure(`${truncated}…`, minSize) > maxWidthPt) {
    truncated = truncated.slice(0, -1).trimEnd();
  }
  return { text: `${truncated}…`, fontSize: minSize };
}

/** One physical week block on a form: up to rowsPerWeek rows under one week-ending date. */
export interface FormBlock {
  weekEnding: IsoDate;
  rows: WorkSearchRow[];
}

/**
 * Lay week groups out as physical blocks. A week with more entries than a block
 * holds spills into consecutive blocks that repeat the same week-ending date —
 * rows must never appear under a different week's label on a legal record. An
 * empty week still yields one block so the claimant can hand-write off-platform
 * activities under the correct date — pass `keepEmptyWeeks: false` on templates
 * that print no week-ending date, where that block is an unlabelled blank copy
 * rather than a usable one.
 */
export function layoutBlocks(
  weeks: WeekGroup[],
  rowsPerWeek: number,
  opts: { keepEmptyWeeks?: boolean } = {},
): FormBlock[] {
  const keepEmptyWeeks = opts.keepEmptyWeeks ?? true;
  const blocks: FormBlock[] = [];
  for (const week of weeks) {
    if (week.entries.length === 0) {
      if (keepEmptyWeeks) blocks.push({ weekEnding: week.weekEnding, rows: [] });
      continue;
    }
    for (let i = 0; i < week.entries.length; i += rowsPerWeek) {
      blocks.push({ weekEnding: week.weekEnding, rows: week.entries.slice(i, i + rowsPerWeek) });
    }
  }
  return blocks;
}

/** Pack blocks into template copies; the last chunk may be short. */
export function chunkIntoForms(blocks: FormBlock[], weeksPerCopy: number): FormBlock[][] {
  const chunks: FormBlock[][] = [];
  for (let i = 0; i < blocks.length; i += weeksPerCopy) {
    chunks.push(blocks.slice(i, i + weeksPerCopy));
  }
  return chunks.length > 0 ? chunks : [[]];
}

export function copiesNeeded(
  weeks: WeekGroup[],
  adapter: Pick<OfficialFormAdapter, 'weeksPerCopy' | 'rowsPerWeek' | 'printsWeekEnding'>,
): number {
  return chunkIntoForms(
    layoutBlocks(weeks, adapter.rowsPerWeek, { keepEmptyWeeks: adapter.printsWeekEnding }),
    adapter.weeksPerCopy,
  ).length;
}

/** Merge already-flattened per-copy documents into one output PDF. */
export async function mergeFlattened(copies: PDFDocument[]): Promise<Uint8Array> {
  const { PDFDocument: Doc } = await import('pdf-lib');
  const [only] = copies;
  if (copies.length === 1 && only) return only.save();
  const merged = await Doc.create();
  for (const copy of copies) {
    const pages = await merged.copyPages(copy, copy.getPageIndices());
    for (const page of pages) merged.addPage(page);
  }
  return merged.save();
}

const WINANSI_EXTRA = new Set([
  0x152, 0x153, 0x160, 0x161, 0x178, 0x17d, 0x17e, 0x192, 0x2c6, 0x2dc, 0x2013, 0x2014, 0x2018,
  0x2019, 0x201a, 0x201c, 0x201d, 0x201e, 0x2020, 0x2021, 0x2022, 0x2026, 0x2030, 0x2039, 0x203a,
  0x20ac, 0x2122,
]);

/**
 * Normalize text for pdf-lib's StandardFonts WinAnsi encoding so non-WinAnsi
 * glyphs (e.g. `→`, `★`, `ł`, zero-width spaces) or control characters never
 * abort PDF export with `WinAnsi cannot encode ...`, while preserving native
 * WinAnsi punctuation such as `…`, `—`, `–`, curly quotes, and Latin-1.
 */
export function sanitizePdfText(value: string): string {
  const prefolded = value
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\u2192\u2794]/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/\u0142/g, 'l')
    .replace(/\u0141/g, 'L');
  let out = '';
  for (const ch of prefolded) {
    const cp = ch.codePointAt(0) ?? 0;
    if ((cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff) || WINANSI_EXTRA.has(cp)) {
      out += ch;
      continue;
    }
    if (cp > 0xff) {
      const ascii = ch.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
      let added = false;
      for (const a of ascii) {
        const acp = a.codePointAt(0) ?? 0;
        if ((acp >= 0x20 && acp <= 0x7e) || (acp >= 0xa0 && acp <= 0xff)) {
          out += a;
          added = true;
        }
      }
      if (!added) out += ' ';
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** Width-measurer bound to an embedded font, for fitText. */
export function measurerFor(font: PDFFont): (s: string, size: number) => number {
  return (s, size) => font.widthOfTextAtSize(sanitizePdfText(s), size);
}

/**
 * Fit a value into a text field using the widget's actual rectangle, so column
 * budgets track the template instead of hardcoded widths. Short boxes cap the
 * starting size at 8pt to clear their row height. Government templates often
 * ship missing or malformed /DA entries (e.g. `Tf` with no size operand), so a
 * complete default appearance is always written; the visible appearance is
 * regenerated by the caller with an embedded font afterwards.
 */
export function setFittedTextField(field: PDFTextField, value: string, font: PDFFont): void {
  const trimmed = sanitizePdfText(value);
  if (!trimmed) return;
  const maxLen = field.acroField.getMaxLength();
  const capped =
    maxLen !== undefined && trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
  const rect = field.acroField.getWidgets()[0]?.getRectangle();
  const width = Math.max((rect?.width ?? 100) - 4, 10);
  const maxSize = (rect?.height ?? 12) < 12 ? 8 : 9;
  const fitted = fitText(capped, width, measurerFor(font), { maxSize });
  field.setText(sanitizePdfText(fitted.text));
  field.acroField.setDefaultAppearance(`/Helv ${fitted.fontSize} Tf 0 g`);
}

/**
 * Drop interactive extras (print/save/reset buttons, stray fields) before
 * flattening. Falls back to AcroForm-level removal for widgets that lack a
 * resolvable page reference — common in repaired government templates.
 */
export function removeFieldsByName(form: PDFForm, names: ReadonlySet<string>): void {
  for (const field of form.getFields()) {
    if (!names.has(field.getName())) continue;
    try {
      form.removeField(field);
    } catch {
      form.acroForm.removeField(field.acroField);
    }
  }
}

/**
 * Entry of a fixed form layout table (row geometry, field names). Callers index
 * within the form's own row count, so a miss is a layout bug and throws.
 */
export function tableAt<T>(table: readonly T[], index: number): T {
  const value = table[index];
  if (value === undefined) {
    throw new RangeError(`Index ${index} is outside a ${table.length}-entry form table`);
  }
  return value;
}
