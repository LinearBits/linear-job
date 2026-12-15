import { afterEach, describe, expect, it } from 'vitest';
import { parseResume } from '../engine';
import { SAMPLE_RESUME } from './resumeUtils';
import {
  applyAnalysis,
  getParserSession,
  hasUnkeptCorrections,
  markCorrectionsKept,
  resetParserSession,
  saveCorrections,
  undoCorrections,
} from './session';

afterEach(resetParserSession);

describe('parser session', () => {
  it('keeps corrections across a model switch and undoes them on request', () => {
    applyAnalysis(parseResume(SAMPLE_RESUME, 'unified-v1'));
    const first = getParserSession().result;
    if (!first) throw new Error('the analysis did not land');
    const corrected = { ...first.resume, name: 'Maya Chen' };
    saveCorrections(corrected);
    expect(getParserSession().result?.resume.name).toBe('Maya Chen');

    applyAnalysis(parseResume(SAMPLE_RESUME, 'rules-v1'));
    expect(getParserSession().result?.parser.id).toBe('rules-v1');
    expect(getParserSession().result?.resume.name).toBe('Maya Chen');
    expect(getParserSession().originalResult?.resume.name).toBe('MAYA CHEN');

    undoCorrections();
    expect(getParserSession().corrections).toBeNull();
    expect(getParserSession().result?.resume.name).toBe('MAYA CHEN');
  });

  it('tells corrections kept in Linear Jobs from ones that exist only in this tab', () => {
    applyAnalysis(parseResume(SAMPLE_RESUME, 'unified-v1'));
    expect(hasUnkeptCorrections(getParserSession())).toBe(false);
    const first = getParserSession().result;
    if (!first) throw new Error('the analysis did not land');

    saveCorrections({ ...first.resume, name: 'Maya Chen' });
    expect(hasUnkeptCorrections(getParserSession())).toBe(true);

    markCorrectionsKept();
    expect(hasUnkeptCorrections(getParserSession())).toBe(false);
    applyAnalysis(parseResume(SAMPLE_RESUME, 'rules-v1'));
    expect(hasUnkeptCorrections(getParserSession())).toBe(false);

    saveCorrections({ ...first.resume, name: 'Maya C.' });
    expect(hasUnkeptCorrections(getParserSession())).toBe(true);
    undoCorrections();
    expect(hasUnkeptCorrections(getParserSession())).toBe(false);
  });
});
