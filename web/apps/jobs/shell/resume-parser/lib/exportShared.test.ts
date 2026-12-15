import { describe, expect, it } from 'vitest';
import { parseResume } from '../engine';
import { getResumeTemplate } from '../templates/catalog';
import { resumeTemplateEngine } from '../templates/templateEngine';
import { parseHex, softTint, stripHash, visibleWidgets, withAlpha } from './exportShared';
import { SAMPLE_RESUME } from './resumeUtils';

describe('export colour helpers', () => {
  it('reads short and long hex colours', () => {
    expect(parseHex('#0af')).toEqual([0, 170, 255]);
    expect(parseHex('1A2B3C')).toEqual([26, 43, 60]);
    expect(stripHash('#1a2b3c')).toBe('1A2B3C');
    expect(withAlpha('#0af', '22')).toBe('#00aaff22');
  });

  it('mixes a colour toward white as opaque six-digit hex', () => {
    expect(softTint('#000000', 0.5)).toBe('808080');
    expect(softTint('#fff')).toBe('FFFFFF');
    expect(softTint('#000')).toBe('DBDBDB');
  });
});

describe('visibleWidgets', () => {
  it('keeps only the sections that have content', () => {
    const { resume } = parseResume(SAMPLE_RESUME, 'unified-v1');
    const document = resumeTemplateEngine.expand(
      { ...resume, awards: [] },
      getResumeTemplate('editorial'),
      ['summary', 'awards'],
    );
    expect(document.widgets.map((widget) => [widget.id, widget.empty])).toEqual([
      ['summary', false],
      ['awards', true],
    ]);
    expect(visibleWidgets(document).map((widget) => widget.id)).toEqual(['summary']);
  });
});
