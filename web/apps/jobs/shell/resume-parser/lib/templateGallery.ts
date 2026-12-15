import type { ResumeTemplate, TemplateCategory } from '../templates/types';

export type TemplateFilter = 'all' | TemplateCategory;

/** How many templates each category filter shows, `all` included. */
export function templateCategoryCounts(
  templates: readonly ResumeTemplate[],
): ReadonlyMap<TemplateFilter, number> {
  const counts = new Map<TemplateFilter, number>([['all', templates.length]]);
  for (const template of templates) {
    counts.set(template.category, (counts.get(template.category) ?? 0) + 1);
  }
  return counts;
}

/** The templates in `category` whose name, description, purpose, or tags contain `search`. */
export function matchTemplates(
  templates: readonly ResumeTemplate[],
  category: TemplateFilter,
  search: string,
): readonly ResumeTemplate[] {
  const query = search.trim().toLowerCase();
  return templates.filter(
    (template) =>
      (category === 'all' || template.category === category) &&
      (!query ||
        [template.name, template.description, template.bestFor, ...template.tags]
          .join(' ')
          .toLowerCase()
          .includes(query)),
  );
}
