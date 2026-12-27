import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  TEMPLATE_CATALOG,
  catalogTemplate,
  mixWithWhite,
  resolveTemplateDesign,
  templateKnobs,
} from './templateCatalog';
import { catalogTemplateLook } from './templateLook';

const here = dirname(fileURLToPath(import.meta.url));

describe('the template catalog', () => {
  it('holds twenty-six distinct templates, eighteen of them public', () => {
    const ids = TEMPLATE_CATALOG.map((spec) => spec.id);
    expect(ids).toHaveLength(26);
    expect(new Set(ids).size).toBe(26);
    expect(TEMPLATE_CATALOG.filter((spec) => spec.public)).toHaveLength(18);
    // Public means single-column and ATS-first: no side panels, no margin columns.
    for (const spec of TEMPLATE_CATALOG.filter((entry) => entry.public)) {
      expect(spec.layout).toBe('single');
      expect(['right', 'inline']).toContain(spec.dates);
    }
  });

  it('gives every template its own design', () => {
    const fingerprints = TEMPLATE_CATALOG.map((spec) =>
      JSON.stringify([
        spec.layout,
        spec.header,
        spec.heading,
        spec.dates,
        spec.entry,
        spec.fonts.displayFace,
        spec.colors.accent,
      ]),
    );
    expect(new Set(fingerprints).size).toBe(26);
  });

  it('is byte-identical to the copy the server embeds', () => {
    const canonical = readFileSync(resolve(here, 'catalog.json'));
    const embedded = readFileSync(
      resolve(here, '../../../../../../backend/resume/template_catalog.json'),
    );
    expect(embedded.equals(canonical)).toBe(true);
  });
});

describe('resolveTemplateDesign', () => {
  const ivy = catalogTemplate('ivy')!;
  const atlas = catalogTemplate('atlas')!;

  it('draws the template as designed when Design has not touched it', () => {
    const design = resolveTemplateDesign(ivy, undefined);
    expect(design).toMatchObject({
      layout: 'single',
      header: 'center',
      headerAlign: 'center',
      heading: 'rule',
      entry: 'company-first',
      nameSize: 20,
      bodySize: 11,
      metaSize: 10.1,
      marginInches: 0.75,
      lineSpacing: 1.22,
      bodyFace: 'Garamond',
    });
    expect(templateKnobs(ivy)).toMatchObject({ lineHeight: 'comfortable', pageMargin: 'standard' });
  });

  it('lets a Design knob moved off the template’s bucket win', () => {
    const design = resolveTemplateDesign(ivy, {
      fontScale: 0.9,
      lineHeight: 'relaxed',
      pageMargin: 'standard',
      headingStyle: 'accent',
      accentColor: '#0F766E',
      fontFamily: 'sans',
    });
    expect(design.bodySize).toBe(9.9);
    expect(design.lineSpacing).toBe(1.62);
    // The template's own bucket leaves its exact margin alone.
    expect(design.marginInches).toBe(0.75);
    expect(design.heading).toBe('box');
    expect(design.colors.accent).toBe('#0f766e');
    expect(design.bodyFamily).toBe('sans');
    expect(design.bodyFace).toBeUndefined();
  });

  it('puts a solid panel behind white text and follows a new accent', () => {
    expect(resolveTemplateDesign(atlas, undefined).colors).toMatchObject({
      panel: '#1e3a5f',
      panelText: '#ffffff',
      panelMuted: mixWithWhite('#1e3a5f', 0.25),
    });
    expect(resolveTemplateDesign(atlas, { accentColor: '#7c2d12' }).colors.panel).toBe('#7c2d12');
    expect(resolveTemplateDesign(atlas, undefined).sidebar).toEqual([
      'skills',
      'education',
      'certifications',
      'languages',
    ]);
  });

  it('mixes a tint the way the Word export does', () => {
    expect(mixWithWhite('#1e3a5f', 0.12)).toBe('#e4e7ec');
  });
});

describe('catalogTemplateLook', () => {
  it('turns a design into the page’s variables', () => {
    const look = catalogTemplateLook(catalogTemplate('executive')!, undefined);
    expect(look.vars['--rs-rule']).toBe('3px double #1e2a44');
    expect(look.vars['--rs-heading-case']).toBe('uppercase');
    expect(look.vars['--rt-heading-tracking']).toBe('0.18em');
    expect(look.vars['--rs-heading-font']).toContain('Book Antiqua');
    expect(look.heading).toBe('double');
    expect(look.headerAlign).toBe('center');
  });
});
