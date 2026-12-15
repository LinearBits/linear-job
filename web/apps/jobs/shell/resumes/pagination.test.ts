import { describe, expect, it } from 'vitest';
import { clampPage, pageCount, pageItems } from './pagination';

describe('resume pagination', () => {
  it('keeps first, previous, next, and last page boundaries valid', () => {
    expect(pageCount(13, 6)).toBe(3);
    expect(clampPage(0, 13, 6)).toBe(1);
    expect(clampPage(2, 13, 6)).toBe(2);
    expect(clampPage(99, 13, 6)).toBe(3);
  });

  it('returns the correct items for every page', () => {
    const items = Array.from({ length: 13 }, (_, index) => index + 1);
    expect(pageItems(items, 1, 6)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(pageItems(items, 2, 6)).toEqual([7, 8, 9, 10, 11, 12]);
    expect(pageItems(items, 3, 6)).toEqual([13]);
  });

  it('clamps a stale page after filtering or deletion', () => {
    expect(pageItems(['only'], 4, 6)).toEqual(['only']);
    expect(clampPage(4, 1, 6)).toBe(1);
    expect(pageCount(0, 6)).toBe(1);
  });
});
