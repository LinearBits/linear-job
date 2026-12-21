import { afterEach, describe, expect, it } from 'vitest';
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

afterEach(resetParserSession);

describe('parser session', () => {
  it('keeps the first reading so corrections can be undone', () => {
    openReading('Sample résumé', SAMPLE_READING);
    saveCorrections({ ...SAMPLE_READING.resume, name: 'Maya Q. Chen' });
    expect(getParserSession().result?.resume.name).toBe('Maya Q. Chen');
    expect(getParserSession().originalResult?.resume.name).toBe('Maya Chen');

    undoCorrections();
    expect(getParserSession().corrections).toBeNull();
    expect(getParserSession().result?.resume.name).toBe('Maya Chen');
  });

  it('starts clean for the next résumé', () => {
    openReading('Sample résumé', SAMPLE_READING);
    saveCorrections({ ...SAMPLE_READING.resume, name: 'Maya Q. Chen' });
    openReading('cv.pdf', SAMPLE_READING);
    expect(getParserSession().sourceLabel).toBe('cv.pdf');
    expect(getParserSession().corrections).toBeNull();
  });

  it('tells corrections kept in Linear Jobs from ones that exist only in this tab', () => {
    openReading('Sample résumé', SAMPLE_READING);
    expect(hasUnkeptCorrections(getParserSession())).toBe(false);

    saveCorrections({ ...SAMPLE_READING.resume, name: 'Maya Q. Chen' });
    expect(hasUnkeptCorrections(getParserSession())).toBe(true);

    markCorrectionsKept();
    expect(hasUnkeptCorrections(getParserSession())).toBe(false);

    saveCorrections({ ...SAMPLE_READING.resume, name: 'Maya C.' });
    expect(hasUnkeptCorrections(getParserSession())).toBe(true);
    undoCorrections();
    expect(hasUnkeptCorrections(getParserSession())).toBe(false);
  });
});
