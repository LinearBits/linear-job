import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nowIso } from './nowIso';

describe('nowIso', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-01T15:30:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns the current instant in ISO-8601 UTC', () => {
    expect(nowIso()).toBe('2026-08-01T15:30:00.000Z');
  });
});
