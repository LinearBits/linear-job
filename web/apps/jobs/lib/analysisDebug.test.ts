import { describe, expect, it } from 'vitest';
import { isAnalysisDebug } from './analysisDebug';

describe('isAnalysisDebug', () => {
  it('follows Vite DEV (true under vitest) unless explicitly disabled', () => {
    // Vitest runs with import.meta.env.DEV === true; production/Railway builds set it false.
    expect(import.meta.env.DEV).toBe(true);
    expect(isAnalysisDebug()).toBe(true);
  });
});
