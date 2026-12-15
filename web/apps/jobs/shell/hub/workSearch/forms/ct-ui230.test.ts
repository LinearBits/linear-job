import { testTemplate } from './templateAssets.testSupport';
import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { drawTextInBox, drawWrappedInBox } from '../overlay';
import type { Claimant } from '../formAdapter';
import type { WeekGroup, WorkSearchRow } from '../workSearchEntries';
import { type CtOverlayItem, fillCtUi230, planCtUi230Overlay } from './ct-ui230';

const { available, bytes: TEMPLATE } = testTemplate('ct-ui230.pdf');
const pdfIt = it.skipIf(!available);

const CLAIMANT: Claimant = { firstName: 'Ada', middleInitial: 'B', lastName: 'Lovelace' };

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

function week(weekEnding: string, rows: WorkSearchRow[]): WeekGroup {
  return { weekEnding, entries: rows, deficient: rows.length < 3 };
}

function itemsForPage(items: CtOverlayItem[], page: number): CtOverlayItem[] {
  return items.filter((i) => i.page === page);
}

describe('planCtUi230Overlay', () => {
  it('places both week-ending blanks: Saturday = weekEnding, Sunday = weekEnding - 6 days', () => {
    const plan = planCtUi230Overlay([week('2026-07-25', [row('a')])]);
    expect(plan.pageCount).toBe(1);
    const page1 = itemsForPage(plan.items, 1);

    const saturday = page1.find((i) => i.text === '07/25/2026');
    const sunday = page1.find((i) => i.text === '07/19/2026');
    expect(saturday).toBeDefined();
    expect(sunday).toBeDefined();
    // Sunday blank sits left of the Saturday blank on the printed line.
    expect(sunday!.x).toBeLessThan(saturday!.x);
    expect(saturday!.align).toBe('center');
    expect(sunday!.align).toBe('center');
  });

  it('places each row field in its correct table-1 column box', () => {
    const plan = planCtUi230Overlay([
      week('2026-07-25', [
        row('a', {
          contactDate: '2026-07-21',
          employerName: 'Acme Corp',
          employerAddress: 'Chicago, IL - acme.com',
          personContacted: 'Jane Doe',
          methodOfContact: 'Email',
          typeOfWork: 'Frontend Engineer',
          resultShort: 'Applied',
        }),
      ]),
    ]);
    const page1 = itemsForPage(plan.items, 1);

    const date = page1.find((i) => i.text === '7/21');
    expect(date).toMatchObject({ x: 34, width: 53, height: 14 });

    const employer = page1.find((i) => i.text === 'Acme Corp — Chicago, IL - acme.com');
    expect(employer).toMatchObject({ x: 87, width: 157.5, wrap: true });
    expect(employer!.height).toBeCloseTo(50.25 - 6, 5);

    const method = page1.find((i) => i.text === 'Email');
    expect(method).toMatchObject({ x: 244.5, width: 85.5 });

    const person = page1.find((i) => i.text === 'Jane Doe');
    expect(person).toMatchObject({ x: 330, width: 76.5 });

    const position = page1.find((i) => i.text === 'Frontend Engineer');
    expect(position).toMatchObject({ x: 406.5, width: 81 });

    const status = page1.find((i) => i.text === 'Applied');
    expect(status).toMatchObject({ x: 487.5, width: 73, align: 'center' });
  });

  it('advances rows into successive table-1 bands', () => {
    const plan = planCtUi230Overlay([
      week('2026-07-25', [
        row('a', { contactDate: '2026-07-19' }),
        row('b', { contactDate: '2026-07-20' }),
        row('c', { contactDate: '2026-07-21' }),
      ]),
    ]);
    const page1 = itemsForPage(plan.items, 1);
    const dateYs = ['7/19', '7/20', '7/21'].map((text) => page1.find((i) => i.text === text)!.y);
    expect(dateYs).toEqual([288.75 + 4, 339 + 4, 389.5 + 4]);
  });

  it('never emits a box for a blank personContacted', () => {
    const plan = planCtUi230Overlay([week('2026-07-25', [row('a', { personContacted: '' })])]);
    const page1 = itemsForPage(plan.items, 1);
    const personColumnItems = page1.filter((i) => i.x === 330);
    expect(personColumnItems).toHaveLength(0);
  });

  it('never places anything in an identity-style box — no name, SSN, or signature values appear', () => {
    const plan = planCtUi230Overlay([week('2026-07-25', [row('a')])]);
    const texts = plan.items.map((i) => i.text);
    expect(texts.join(' ')).not.toContain(CLAIMANT.firstName);
    expect(texts.join(' ')).not.toContain(CLAIMANT.lastName);
    expect(texts.some((t) => /ssn|signature/i.test(t))).toBe(false);
  });

  it('spills a >3-entry week into a second page labeled with the SAME week ending', () => {
    const plan = planCtUi230Overlay([
      week(
        '2026-07-25',
        Array.from({ length: 4 }, (_, i) => row(`r${i}`, { contactDate: `2026-07-2${i}` })),
      ),
    ]);
    expect(plan.pageCount).toBe(2);
    const page1 = itemsForPage(plan.items, 1);
    const page2 = itemsForPage(plan.items, 2);

    // Both pages show the same Saturday/Sunday pair.
    expect(page1.find((i) => i.text === '07/25/2026')).toBeDefined();
    expect(page2.find((i) => i.text === '07/25/2026')).toBeDefined();
    expect(page1.find((i) => i.text === '07/19/2026')).toBeDefined();
    expect(page2.find((i) => i.text === '07/19/2026')).toBeDefined();

    // Page 1 holds the first 3 rows (table 1 is full), page 2 the 4th.
    expect(page1.filter((i) => i.x === 34)).toHaveLength(3);
    expect(page2.filter((i) => i.x === 34)).toHaveLength(1);
  });

  it('produces a blank page (no line items) for an empty week', () => {
    const plan = planCtUi230Overlay([week('2026-07-25', [])]);
    expect(plan.pageCount).toBe(1);
    const page1 = itemsForPage(plan.items, 1);
    // Week-ending blanks are still printed even with no activities.
    expect(page1).toHaveLength(2);
  });

  it('keeps the employer cell width fixed regardless of text length, so the painter can always shrink-to-fit', () => {
    const short = planCtUi230Overlay([week('2026-07-25', [row('a', { employerName: 'A' })])]);
    const long = planCtUi230Overlay([
      week('2026-07-25', [
        row('a', {
          employerName: 'The Extremely Long Multinational Holding Company Of Connecticut LLC',
          employerAddress: 'Hartford, CT - careers.example-multinational-holding.com',
        }),
      ]),
    ]);
    const shortBox = short.items.find((i) => i.wrap);
    const longBox = long.items.find((i) => i.wrap);
    expect(shortBox!.width).toBe(157.5);
    expect(longBox!.width).toBe(157.5);
  });
});

describe('drawing planned boxes with the shared overlay primitive', () => {
  it('shrinks or ellipsizes a long employer cell to fit its measured 157.5pt column', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    const font = await doc.embedFont(StandardFonts.Helvetica);

    const plan = planCtUi230Overlay([
      week('2026-07-25', [
        row('a', {
          employerName: 'The Extremely Long Multinational Holding Company Of Connecticut LLC',
          employerAddress: 'Hartford, CT - careers.example-multinational-holding.com',
        }),
      ]),
    ]);
    const employerItem = plan.items.find((i) => i.wrap)!;
    const lines = drawWrappedInBox(
      page,
      employerItem.text,
      {
        x: employerItem.x,
        y: employerItem.y,
        width: employerItem.width,
        height: employerItem.height,
      },
      font,
      { size: 8, maxLines: 4 },
    );
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(font.widthOfTextAtSize(line.replace(/…$/, ''), 8)).toBeLessThanOrEqual(
        employerItem.width - 2 * 2,
      );
    }
  });

  it('shrinks or truncates a long job title within the 81pt position column', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    const font = await doc.embedFont(StandardFonts.Helvetica);

    const plan = planCtUi230Overlay([
      week('2026-07-25', [
        row('a', {
          typeOfWork: 'Senior Staff Principal Distinguished Software Engineering Manager',
        }),
      ]),
    ]);
    const positionItem = plan.items.find((i) => i.x === 406.5)!;
    const drawn = drawTextInBox(
      page,
      positionItem.text,
      {
        x: positionItem.x,
        y: positionItem.y,
        width: positionItem.width,
        height: positionItem.height,
      },
      font,
      { align: positionItem.align, size: 9 },
    );
    expect(drawn === positionItem.text || drawn.endsWith('…')).toBe(true);
  });
});

describe('fillCtUi230', () => {
  pdfIt('produces a one-page PDF with zero AcroForm fields for a single week', async () => {
    const bytes = await fillCtUi230(TEMPLATE, CLAIMANT, [week('2026-07-25', [row('a')])], {
      flatten: false,
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });

  pdfIt(
    'produces exactly 2x the single-copy page count when a week overflows into a second copy',
    async () => {
      const single = await fillCtUi230(TEMPLATE, CLAIMANT, [week('2026-07-25', [row('a')])], {
        flatten: false,
      });
      const singlePageCount = (await PDFDocument.load(single)).getPageCount();

      const overflowed = await fillCtUi230(
        TEMPLATE,
        CLAIMANT,
        [
          week(
            '2026-07-25',
            Array.from({ length: 4 }, (_, i) => row(`r${i}`)),
          ),
        ],
        { flatten: false },
      );
      const overflowedDoc = await PDFDocument.load(overflowed);
      expect(overflowedDoc.getPageCount()).toBe(singlePageCount * 2);
      expect(overflowedDoc.getForm().getFields()).toHaveLength(0);
    },
  );

  pdfIt('produces one page per week for multiple non-overflowing weeks', async () => {
    const weeks = [week('2026-07-18', [row('a')]), week('2026-07-25', [row('b'), row('c')])];
    const bytes = await fillCtUi230(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(2);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });

  pdfIt('accepts opts.flatten as a no-op (no fields exist to flatten either way)', async () => {
    const weeks = [week('2026-07-25', [row('a')])];
    const flattened = await fillCtUi230(TEMPLATE, CLAIMANT, weeks, { flatten: true });
    const unflattened = await fillCtUi230(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    expect((await PDFDocument.load(flattened)).getPageCount()).toBe(
      (await PDFDocument.load(unflattened)).getPageCount(),
    );
  });
});
