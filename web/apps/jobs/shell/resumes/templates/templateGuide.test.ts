import { describe, expect, it } from 'vitest';
import { RESUME_TEMPLATES } from '../ResumeTemplate';
import { TEMPLATE_GUIDE, TEMPLATE_PURPOSES, leadingOrder } from './templateGuide';

describe('templateGuide', () => {
  it('offers a released design for every purpose', () => {
    for (const purpose of TEMPLATE_PURPOSES) {
      const designs = RESUME_TEMPLATES.filter(
        (template) => template.public && TEMPLATE_GUIDE[template.id].bestFor.includes(purpose.id),
      );
      expect(designs.length, purpose.label).toBeGreaterThan(0);
    }
  });

  it('puts the leading sections after the summary and keeps the rest in place', () => {
    const order = ['summary', 'experience', 'projects', 'skills', 'education'] as const;
    expect(leadingOrder(order, ['education', 'projects'])).toEqual([
      'summary',
      'education',
      'projects',
      'experience',
      'skills',
    ]);
    expect(leadingOrder(['summary', 'skills', 'experience'], ['skills'])).toBeNull();
    expect(leadingOrder(order, undefined)).toBeNull();
  });
});
