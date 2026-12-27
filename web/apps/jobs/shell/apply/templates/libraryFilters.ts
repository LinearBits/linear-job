import { searchTemplates } from '@linearbits/shared/templates';
import {
  TEMPLATE_FAMILIES,
  familyLabel,
  type JobTemplate,
  type TemplateFamily,
} from './jobTemplates';
import type { WritingLibrary } from './useWritingLibrary';

export type LibraryFilter = 'all' | 'fits' | 'yours' | 'starred' | 'recent' | TemplateFamily;

export const PERSONAL_FILTERS = ['yours', 'starred', 'recent'] as const;

const FILTER_LABELS: Readonly<Record<'all' | 'fits' | 'yours' | 'starred' | 'recent', string>> = {
  all: 'All templates',
  fits: 'Fits this stage',
  yours: 'Yours',
  starred: 'Starred',
  recent: 'Recent',
};

export const isFamily = (filter: LibraryFilter): filter is TemplateFamily =>
  !(filter in FILTER_LABELS);

export function filterLabel(filter: LibraryFilter): string {
  return isFamily(filter) ? familyLabel(filter) : FILTER_LABELS[filter];
}

const FILTER_IDS = new Set<string>([
  'all',
  ...PERSONAL_FILTERS,
  ...TEMPLATE_FAMILIES.map((family) => family.id),
]);

/** Reads `?family=`. "Fits this stage" belongs to an open application, not to an address. */
export function parseFilter(value: string | null): LibraryFilter | undefined {
  return value && FILTER_IDS.has(value) ? (value as LibraryFilter) : undefined;
}

export function filteredTemplates(
  filter: LibraryFilter,
  library: WritingLibrary,
  fits: readonly JobTemplate[],
): readonly JobTemplate[] {
  switch (filter) {
    case 'all':
      return library.templates;
    case 'fits':
      return fits;
    case 'yours':
      return library.saved;
    case 'starred':
      return library.templates.filter((template) => library.stars.has(template.id));
    case 'recent':
      return library.recent.flatMap((id) => library.find(id) ?? []);
    default:
      return library.templates.filter((template) => template.family === filter);
  }
}

export interface LibrarySection {
  readonly id: string;
  readonly label: string;
  readonly templates: readonly JobTemplate[];
  /** How many there are in all, when only the first ones are listed. */
  readonly total: number;
  /** Where the rest are. */
  readonly more?: LibraryFilter | undefined;
}

const FIRST_LOOK = 5;

const section = (
  id: string,
  label: string,
  templates: readonly JobTemplate[],
  more?: LibraryFilter,
): LibrarySection => ({
  id,
  label,
  templates: more ? templates.slice(0, FIRST_LOOK) : templates,
  total: templates.length,
  more: more && templates.length > FIRST_LOOK ? more : undefined,
});

function byGroup(templates: readonly JobTemplate[]): LibrarySection[] {
  const groups = new Map<string, JobTemplate[]>();
  for (const template of templates) {
    const name = template.group ?? '';
    groups.set(name, [...(groups.get(name) ?? []), template]);
  }
  return [...groups].map(([name, items]) => section(name || 'main', name, items));
}

/** What the list shows: a first look at everything, one group at a time, or the best matches. */
export function librarySections(
  filter: LibraryFilter,
  query: string,
  library: WritingLibrary,
  fits: readonly JobTemplate[],
): LibrarySection[] {
  const pool = filteredTemplates(filter, library, fits);
  if (query.trim()) {
    const found = searchTemplates(pool, query);
    return found.length > 0 ? [section('found', '', found)] : [];
  }
  if (filter === 'all') {
    return [
      section('recent', 'Recent', filteredTemplates('recent', library, fits), 'recent'),
      section('starred', 'Starred', filteredTemplates('starred', library, fits), 'starred'),
      section('yours', 'Yours', library.saved, 'yours'),
      ...TEMPLATE_FAMILIES.map((family) =>
        section(
          family.id,
          family.label,
          library.templates.filter((template) => template.family === family.id && !template.own),
          family.id,
        ),
      ),
    ].filter((item) => item.total > 0);
  }
  if (pool.length === 0) return [];
  return isFamily(filter) ? byGroup(pool) : [section('main', '', pool)];
}
