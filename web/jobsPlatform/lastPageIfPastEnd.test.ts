import { describe, expect, it } from 'vitest';
import { lastPageIfPastEnd } from './jobsUi';

describe('lastPageIfPastEnd', () => {
  it('steps back to the last page that still has rows', () => {
    expect(lastPageIfPastEnd(3, 0, 41, 20)).toBe(2);
    expect(lastPageIfPastEnd(5, 0, 20, 20)).toBe(0);
  });

  it('returns to the first page when nothing is left at all', () => {
    expect(lastPageIfPastEnd(3, 0, 0, 20)).toBe(0);
  });

  it('leaves a page with rows, the first page, and an in-range empty page alone', () => {
    expect(lastPageIfPastEnd(2, 5, 45, 20)).toBeNull();
    expect(lastPageIfPastEnd(0, 0, 0, 20)).toBeNull();
    expect(lastPageIfPastEnd(1, 0, 40, 20)).toBeNull();
  });
});
