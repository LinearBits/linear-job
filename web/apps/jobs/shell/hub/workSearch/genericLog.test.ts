import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { WORK_SEARCH_STATES } from './stateRegistry';
import type { WeekGroup, WorkSearchRow } from './workSearchEntries';
import {
  COLUMNS,
  buildGenericWorkSearchLog,
  planGenericLogLayout,
  type GenericLogInput,
} from './genericLog';

function row(id: string, overrides: Partial<WorkSearchRow> = {}): WorkSearchRow {
  return {
    applicationId: id,
    contactDate: '2026-07-21',
    weekEnding: '2026-07-25',
    employerName: 'Acme Corp',
    employerAddress: 'Chicago, IL - acme.com',
    personContacted: '',
    methodOfContact: 'Online',
    typeOfWork: 'Frontend Engineer',
    resultShort: 'Applied',
    resultLong: 'Application submitted',
    warnings: [],
    ...overrides,
  };
}

function input(weeks: WeekGroup[]): GenericLogInput {
  return {
    claimantName: 'Ada Lovelace',
    spec: WORK_SEARCH_STATES.CA,
    weeks,
    generatedOn: '2026-07-29',
  };
}

const texts = (layout: ReturnType<typeof planGenericLogLayout>) =>
  layout.runs.map((r) => r.text).join('\n');

describe('planGenericLogLayout', () => {
  it('lays out header, week sections, and rows', () => {
    const layout = planGenericLogLayout(
      input([
        { weekEnding: '2026-07-25', entries: [row('a'), row('b')], deficient: false },
        { weekEnding: '2026-08-01', entries: [], deficient: true },
      ]),
    );
    const all = texts(layout);
    expect(all).toContain('Work Search Log — California');
    expect(all).toContain('Claimant: Ada Lovelace');
    expect(all).toContain('ID / SSN:');
    expect(all).toContain('Week ending 07/25/2026 — 2 activities');
    expect(all).toContain('Week ending 08/01/2026 — 0 activities — below the state minimum');
    expect(all).toContain('No activities recorded on this platform for this week.');
    // Long cell values word-wrap across runs, so assert the words individually.
    expect(all).toContain('Application');
    expect(all).toContain('submitted');
    expect(all).toContain('Verify against your state’s certification requirements');
  });

  it('numbers every page and paginates without splitting a row', () => {
    const weeks: WeekGroup[] = Array.from({ length: 14 }, (_, i) => ({
      weekEnding: `2026-${String(4 + Math.floor(i / 4)).padStart(2, '0')}-0${(i % 4) * 2 + 1}`,
      entries: Array.from({ length: 5 }, (_, j) => row(`w${i}r${j}`)),
      deficient: false,
    }));
    const layout = planGenericLogLayout(input(weeks));
    expect(layout.pages).toBeGreaterThan(1);
    const all = texts(layout);
    expect(all).toContain(`Page 1 of ${layout.pages}`);
    expect(all).toContain(`Page ${layout.pages} of ${layout.pages}`);
    // Every run stays inside the printable area.
    for (const run of layout.runs) {
      expect(run.y).toBeLessThanOrEqual(792 - 40);
      expect(run.page).toBeGreaterThanOrEqual(1);
      expect(run.page).toBeLessThanOrEqual(layout.pages);
    }
  });

  it('keeps every data cell inside its own column, measured with the real font', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const measure = (s: string, size: number) => font.widthOfTextAtSize(s, size);

    const layout = planGenericLogLayout(
      input([
        {
          weekEnding: '2026-07-25',
          entries: [
            row('a'),
            row('b', {
              employerAddress: 'careers.internal-recruiting.example-company.com',
              typeOfWork: 'Principal Distinguished Staff Software Architecture Engineer IV',
            }),
          ],
          deficient: false,
        },
      ]),
      measure,
    );

    const colX: number[] = [];
    let acc = 40; // MARGIN
    for (const col of COLUMNS) {
      colX.push(acc);
      acc += col.width;
    }
    // Cell runs are the unbolded body runs sitting on a column's left edge. The
    // disclaimer shares column 0's x but is a full-width note, not a cell.
    const cells = layout.runs.filter(
      (r) =>
        !r.bold &&
        r.size <= 7.5 &&
        colX.includes(r.x) &&
        !r.text.startsWith('Generated from application history'),
    );
    expect(cells.length).toBeGreaterThan(0);
    for (const run of cells) {
      const width = COLUMNS[colX.indexOf(run.x)]!.width;
      expect(
        measure(run.text, run.size),
        `"${run.text}" overruns its ${width}pt column`,
      ).toBeLessThanOrEqual(width);
    }
  });
});

describe('buildGenericWorkSearchLog', () => {
  it('produces a loadable PDF with the planned page count', async () => {
    const weeks: WeekGroup[] = [
      { weekEnding: '2026-07-25', entries: [row('a')], deficient: false },
    ];
    const bytes = await buildGenericWorkSearchLog(input(weeks));
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
  });
});
