import { describe, expect, it } from 'vitest';
import type { ResumePresentation, ResumeSourceStyle } from '../data/resumesApi';
import {
  detectedKnobs,
  hasSourceStyle,
  originalTemplateLook,
  restoreOriginalLook,
  sourceFontStack,
  withTemplate,
} from './originalTemplate';
import type { ResumeMapping } from '../data/resumesApi';

const style: ResumeSourceStyle = {
  bodyFont: 'Calibri',
  bodyFamily: 'sans',
  bodySize: 10.5,
  headingFont: 'Cambria',
  headingFamily: 'serif',
  headingSize: 12,
  headingCase: 'upper',
  headingColor: '#1F4E79',
  headingRule: true,
  nameFont: 'Cambria',
  nameFamily: 'serif',
  nameSize: 22,
  nameColor: '#111111',
  dateAlign: 'right',
  bulletGlyph: '▪',
  contactSeparator: '|',
  headerAlign: 'center',
  marginInches: 0.6,
  lineSpacing: 1.15,
};

const measured: ResumePresentation = {
  ...detectedKnobs(style),
  fontFamily: 'sans',
  sourceStyle: style,
};

describe('sourceFontStack', () => {
  it('tries the file’s font, then metric-compatible stand-ins, then the generic family', () => {
    expect(sourceFontStack('Calibri', 'sans')).toBe('Calibri, Carlito, sans-serif');
    expect(sourceFontStack('Times New Roman', 'serif')).toBe(
      '"Times New Roman", Times, Tinos, "Liberation Serif", serif',
    );
  });

  it('strips anything that could break out of the CSS value', () => {
    expect(sourceFontStack('Evil"; color: red', 'sans')).toBe('"Evil color: red", sans-serif');
    expect(sourceFontStack('', 'mono')).toBe('monospace');
    expect(sourceFontStack(undefined, undefined)).toBeUndefined();
  });
});

describe('detectedKnobs', () => {
  it('buckets the measured style the way the server does', () => {
    expect(detectedKnobs(style)).toEqual({
      fontScale: 1,
      lineHeight: 'compact',
      pageMargin: 'standard',
      headingStyle: 'rule',
      accentColor: '#1f4e79',
    });
    expect(detectedKnobs({ bodySize: 14, marginInches: 1, lineSpacing: 1.6 })).toMatchObject({
      fontScale: 1.2,
      pageMargin: 'wide',
      lineHeight: 'relaxed',
      headingStyle: 'plain',
    });
  });
});

describe('originalTemplateLook', () => {
  it('draws the measured faces, sizes, colours, rule and bullet', () => {
    const look = originalTemplateLook(measured);
    expect(look.vars['--rs-body-size']).toBe('10.5pt');
    expect(look.vars['--rs-name-size']).toBe('22pt');
    expect(look.vars['--rs-heading-case']).toBe('uppercase');
    expect(look.vars['--rs-heading-color']).toBe('#1f4e79');
    expect(look.vars['--rs-name-color']).toBe('#111111');
    expect(look.vars['--rs-rule']).toBe('1px solid #1f4e79');
    expect(look.vars['--rs-bullet']).toBe('"▪"');
    expect(look.vars['--rs-margin']).toBe('0.6in');
    expect(look.vars['--rs-heading-font']).toContain('Cambria');
    expect(look.bodyFont).toContain('Calibri');
    expect(look.contactSeparator).toBe('|');
    expect(look.dateAlign).toBe('right');
  });

  it('lets Design changes win over the measurement', () => {
    const look = originalTemplateLook({
      ...measured,
      accentColor: '#9f1239',
      fontFamily: 'serif',
      fontScale: 0.9,
      headingStyle: 'plain',
      pageMargin: 'narrow',
    });
    // A new accent colours name and headings alike.
    expect(look.vars['--rs-heading-color']).toBe('#9f1239');
    expect(look.vars['--rs-name-color']).toBe('#9f1239');
    // A new family drops the file's fonts.
    expect(look.bodyFont).toBeUndefined();
    expect(look.vars['--rs-heading-font']).toBeUndefined();
    // Shrink to fit scales every measured size.
    expect(look.vars['--rs-body-size']).toBe('9.5pt');
    expect(look.vars['--rs-rule']).toBe('0');
    expect(look.vars['--rs-margin']).toBe('0.42in');
  });
});

describe('restoreOriginalLook', () => {
  it('puts the measured knobs back and keeps content choices', () => {
    const current: ResumePresentation = {
      ...measured,
      accentColor: '#9f1239',
      fontFamily: 'mono',
      fontScale: 0.88,
      sectionOrder: ['experience', 'skills'],
      hiddenSections: ['awards'],
      sectionTitles: { experience: 'Where I worked' },
    };
    const restored = restoreOriginalLook(current, null);
    expect(restored).toMatchObject({
      accentColor: '#1f4e79',
      fontFamily: 'sans',
      fontScale: 1,
      headingStyle: 'rule',
      headerAlignment: 'center',
      sectionOrder: ['experience', 'skills'],
      hiddenSections: ['awards'],
      sectionTitles: { experience: 'Where I worked' },
      sourceStyle: style,
    });
  });

  it('knows a résumé with nothing measured', () => {
    expect(hasSourceStyle(undefined)).toBe(false);
    expect(hasSourceStyle({ sourceStyle: {} })).toBe(false);
    expect(hasSourceStyle(measured)).toBe(true);
  });
});

describe('originalTemplateLook colours and headings', () => {
  it('keeps a coloured name off black headings and draws no template chip', () => {
    const nameOnly: ResumeSourceStyle = { bodySize: 10, nameColor: '#2563eb', headingBold: true };
    const look = originalTemplateLook({
      ...detectedKnobs(nameOnly),
      sourceStyle: nameOnly,
    });
    expect(look.vars['--rs-name-color']).toBe('#2563eb');
    expect(look.vars['--rs-heading-color']).toBe('#111111');
  });

  it('follows a Design heading change: a rule on or off, never a shaded chip', () => {
    expect(originalTemplateLook({ ...measured, headingStyle: 'plain' }).vars['--rs-rule']).toBe(
      '0',
    );
    expect(originalTemplateLook({ ...measured, headingStyle: 'accent' }).vars['--rs-rule']).toBe(
      '0',
    );
  });

  it('keeps the file’s contact order and italic meta', () => {
    const look = originalTemplateLook({
      sourceStyle: { contactOrder: ['location', 'phone', 'email'], metaItalic: true },
    });
    expect(look.contactOrder).toEqual(['location', 'phone', 'email']);
    expect(look.vars['--rs-meta-style']).toBe('italic');
  });
});

describe('accent headings on the original template', () => {
  it('colours black headings once Design asks for accent headings', () => {
    const plain: ResumeSourceStyle = { bodySize: 10.5, headingBold: true };
    const knobs = detectedKnobs(plain);
    expect(originalTemplateLook({ ...knobs, sourceStyle: plain }).vars['--rs-heading-color']).toBe(
      '#111111',
    );
    // No accent and no coloured name in the file: Word's heading blue.
    expect(
      originalTemplateLook({ ...knobs, headingStyle: 'accent', sourceStyle: plain }).vars[
        '--rs-heading-color'
      ],
    ).toBe('#2f5496');
    const named: ResumeSourceStyle = { ...plain, nameColor: '#2563eb' };
    expect(
      originalTemplateLook({
        ...detectedKnobs(named),
        headingStyle: 'accent',
        sourceStyle: named,
      }).vars['--rs-heading-color'],
    ).toBe('#2563eb');
  });
});

describe('restoreOriginalLook without a stored presentation', () => {
  it('falls back to the reading’s measured style', () => {
    const restored = restoreOriginalLook({ sectionOrder: ['skills'] }, null, style);
    expect(restored.sourceStyle).toBe(style);
    expect(restored.accentColor).toBe('#1f4e79');
    expect(restored.sectionOrder).toEqual(['skills']);
  });
});

describe('withTemplate', () => {
  const mapping = {
    contact: { name: 'Ada', email: '', phone: '', location: '', links: [] },
    summary: '',
    skills: [],
    experience: [],
    projects: [],
    education: [],
    certifications: [],
    templateId: 'original',
    presentation: { ...measured, headerAlignment: 'center', sectionOrder: ['skills'] },
  } satisfies ResumeMapping;

  it('leaves the measured knobs behind so the new template shows its own look', () => {
    const next = withTemplate(mapping, 'classic');
    expect(next.templateId).toBe('classic');
    expect(next.presentation).toEqual({ sourceStyle: style, sectionOrder: ['skills'] });
  });

  it('keeps what Design changed, and comes back to the measured look', () => {
    const changed = { ...mapping, presentation: { ...mapping.presentation, fontScale: 0.9 } };
    const next = withTemplate(changed, 'modern');
    expect(next.presentation?.fontScale).toBe(0.9);
    const back = withTemplate(withTemplate(mapping, 'modern'), 'original');
    expect(originalTemplateLook(back.presentation).vars).toEqual(
      originalTemplateLook(mapping.presentation).vars,
    );
  });
});
