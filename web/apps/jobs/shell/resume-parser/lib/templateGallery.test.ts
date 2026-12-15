import { describe, expect, it } from 'vitest';
import { RESUME_TEMPLATES } from '../templates/catalog';
import { matchTemplates, templateCategoryCounts } from './templateGallery';

describe('template gallery', () => {
  it('counts every category and the whole catalogue', () => {
    const counts = templateCategoryCounts(RESUME_TEMPLATES);
    expect(counts.get('all')).toBe(RESUME_TEMPLATES.length);
    const perCategory = [...counts].filter(([filter]) => filter !== 'all');
    expect(perCategory.reduce((sum, [, count]) => sum + count, 0)).toBe(RESUME_TEMPLATES.length);
    expect(counts.get('classic')).toBe(
      RESUME_TEMPLATES.filter((template) => template.category === 'classic').length,
    );
  });

  it('filters by category and by a case-insensitive search across names and tags', () => {
    expect(matchTemplates(RESUME_TEMPLATES, 'all', '   ')).toHaveLength(RESUME_TEMPLATES.length);
    expect(
      matchTemplates(RESUME_TEMPLATES, 'creative', '').every(
        (template) => template.category === 'creative',
      ),
    ).toBe(true);
    expect(matchTemplates(RESUME_TEMPLATES, 'all', '  EDITORIAL ').map(({ id }) => id)).toContain(
      'editorial',
    );
    expect(matchTemplates(RESUME_TEMPLATES, 'technical', 'editorial')).toEqual([]);
    expect(matchTemplates(RESUME_TEMPLATES, 'all', 'no such template')).toEqual([]);
  });
});
