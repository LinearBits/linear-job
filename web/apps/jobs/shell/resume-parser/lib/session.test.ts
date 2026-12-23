import { afterEach, describe, expect, it } from 'vitest';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { SAMPLE_READING } from './sampleResume';
import {
  openReading,
  getParserSession,
  hasUnkeptCorrections,
  markCorrectionsKept,
  resetParserSession,
  saveCorrections,
  undoCorrections,
} from './session';

let runtime = createTestRuntime();
afterEach(() => {
  resetParserSession(runtime);
  runtime.dispose();
  runtime = createTestRuntime();
});

describe('parser session', () => {
  it('keeps the first reading so corrections can be undone', () => {
    openReading(runtime, 'Sample résumé', SAMPLE_READING);
    saveCorrections(runtime, { ...SAMPLE_READING.resume, name: 'Maya Q. Chen' });
    expect(getParserSession(runtime).result?.resume.name).toBe('Maya Q. Chen');
    expect(getParserSession(runtime).originalResult?.resume.name).toBe('Maya Chen');

    undoCorrections(runtime);
    expect(getParserSession(runtime).corrections).toBeNull();
    expect(getParserSession(runtime).result?.resume.name).toBe('Maya Chen');
  });

  it('starts clean for the next résumé', () => {
    openReading(runtime, 'Sample résumé', SAMPLE_READING);
    saveCorrections(runtime, { ...SAMPLE_READING.resume, name: 'Maya Q. Chen' });
    openReading(runtime, 'cv.pdf', SAMPLE_READING);
    expect(getParserSession(runtime).sourceLabel).toBe('cv.pdf');
    expect(getParserSession(runtime).corrections).toBeNull();
  });

  it('tells corrections kept in Linear Jobs from ones that exist only in this tab', () => {
    openReading(runtime, 'Sample résumé', SAMPLE_READING);
    expect(hasUnkeptCorrections(getParserSession(runtime))).toBe(false);

    saveCorrections(runtime, { ...SAMPLE_READING.resume, name: 'Maya Q. Chen' });
    expect(hasUnkeptCorrections(getParserSession(runtime))).toBe(true);

    markCorrectionsKept(runtime);
    expect(hasUnkeptCorrections(getParserSession(runtime))).toBe(false);

    saveCorrections(runtime, { ...SAMPLE_READING.resume, name: 'Maya C.' });
    expect(hasUnkeptCorrections(getParserSession(runtime))).toBe(true);
    undoCorrections(runtime);
    expect(hasUnkeptCorrections(getParserSession(runtime))).toBe(false);
  });
});
