import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts, degrees } from 'pdf-lib';
import { drawTextInBox, drawWrappedInBox, visualPageSize, visualToUserSpace } from './overlay';

async function page(rotation = 0, size: [number, number] = [612, 792]) {
  const doc = await PDFDocument.create();
  const p = doc.addPage(size);
  if (rotation) p.setRotation(degrees(rotation));
  const font = await doc.embedFont(StandardFonts.Helvetica);
  return { doc, p, font };
}

describe('visualPageSize', () => {
  it('reports the displayed size, swapping axes on quarter turns', async () => {
    expect(visualPageSize((await page(0)).p)).toEqual({ width: 612, height: 792 });
    expect(visualPageSize((await page(90)).p)).toEqual({ width: 792, height: 612 });
    expect(visualPageSize((await page(180)).p)).toEqual({ width: 612, height: 792 });
    expect(visualPageSize((await page(270)).p)).toEqual({ width: 792, height: 612 });
  });
});

describe('visualToUserSpace', () => {
  it('flips the y axis on an unrotated page', async () => {
    const { p } = await page(0);
    expect(visualToUserSpace(p, 100, 50)).toEqual({ x: 100, y: 742, rotation: 0 });
  });

  it('maps a landscape-displayed 90° page onto the raw axes', async () => {
    const { p } = await page(90);
    // Visual top-left of the displayed page is raw (0, 0).
    expect(visualToUserSpace(p, 0, 0)).toEqual({ x: 0, y: 0, rotation: 90 });
    // Moving right visually walks up raw y; moving down visually walks along raw x.
    expect(visualToUserSpace(p, 700, 40)).toEqual({ x: 40, y: 700, rotation: 90 });
  });

  it('keeps every mapped point inside the raw page box', async () => {
    for (const rotation of [0, 90, 180, 270]) {
      const { p } = await page(rotation);
      const visual = visualPageSize(p);
      const corners: [number, number][] = [
        [0, 0],
        [visual.width, 0],
        [0, visual.height],
        [visual.width, visual.height],
      ];
      for (const [vx, vy] of corners) {
        const mapped = visualToUserSpace(p, vx, vy);
        expect(mapped.x).toBeGreaterThanOrEqual(0);
        expect(mapped.x).toBeLessThanOrEqual(792);
        expect(mapped.y).toBeGreaterThanOrEqual(0);
        expect(mapped.y).toBeLessThanOrEqual(792);
      }
    }
  });
});

describe('drawTextInBox', () => {
  it('draws short text unchanged and skips blanks', async () => {
    const { p, font } = await page();
    expect(drawTextInBox(p, 'Acme Corp', { x: 40, y: 100, width: 200, height: 14 }, font)).toBe(
      'Acme Corp',
    );
    expect(drawTextInBox(p, '   ', { x: 40, y: 100, width: 200, height: 14 }, font)).toBe('');
  });

  it('never overflows a narrow column — shrinks, then ellipsizes', async () => {
    const { p, font } = await page();
    const box = { x: 40, y: 100, width: 46, height: 12 };
    const drawn = drawTextInBox(p, 'The Extremely Long Employer Name LLC', box, font);
    expect(drawn.endsWith('…')).toBe(true);
    expect(font.widthOfTextAtSize(drawn, 5)).toBeLessThanOrEqual(box.width);
  });

  it('honours alignment without leaving the box', async () => {
    const { p, font } = await page();
    const box = { x: 100, y: 200, width: 120, height: 14 };
    for (const align of ['left', 'center', 'right'] as const) {
      expect(drawTextInBox(p, '07/25/2026', box, font, { align })).toBe('07/25/2026');
    }
  });

  it('works on a rotated page', async () => {
    const { p, font } = await page(90);
    expect(drawTextInBox(p, 'Acme Corp', { x: 120, y: 330, width: 300, height: 14 }, font)).toBe(
      'Acme Corp',
    );
  });
});

describe('drawWrappedInBox', () => {
  it('wraps within the line budget and marks truncation', async () => {
    const { p, font } = await page();
    const lines = drawWrappedInBox(
      p,
      'Chicago, IL - boards.greenhouse.io/acme/jobs/12345 extra words to force overflow',
      { x: 40, y: 100, width: 110, height: 22 },
      font,
      { maxLines: 2, size: 7 },
    );
    expect(lines.length).toBeLessThanOrEqual(2);
    expect(lines.join(' ')).toContain('Chicago');
    expect(lines.at(-1)?.endsWith('…')).toBe(true);
  });

  it('returns nothing for blank input', async () => {
    const { p, font } = await page();
    expect(drawWrappedInBox(p, '  ', { x: 0, y: 0, width: 100, height: 20 }, font)).toEqual([]);
  });
});
