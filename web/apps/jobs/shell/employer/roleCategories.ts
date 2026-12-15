import { roleLabel, type RoleCategory } from '@jobs/shell/jobs/data/roleTaxonomy';

/**
 * The tech role disciplines Hiring posts under — the same 13 categories the
 * server classifier (`backend/internal/roles.Classify`) files every board job into.
 * The editor stores `label` as the posting's department, which the
 * classifier may use to refine an engineering title; it never makes a
 * non-tech title tech. The server decides, and answers 422 when it does not.
 * Screens show Market's name for the category (`roleLabel`), so both areas
 * read the same; the stored label never changes.
 */
export const HIRING_ROLE_CATEGORIES = [
  {
    id: 'software',
    label: 'Software engineering',
    titles: ['Senior Software Engineer', 'Staff Software Engineer'],
  },
  { id: 'frontend', label: 'Frontend', titles: ['Senior Frontend Engineer', 'UI Engineer'] },
  {
    id: 'backend',
    label: 'Backend',
    titles: ['Senior Backend Engineer (Go)', 'Backend Engineer, Payments'],
  },
  {
    id: 'fullstack',
    label: 'Full stack',
    titles: ['Full Stack Engineer', 'Senior Full Stack Engineer'],
  },
  { id: 'mobile', label: 'Mobile', titles: ['Senior iOS Engineer', 'Android Engineer'] },
  { id: 'data', label: 'Data engineering', titles: ['Data Engineer', 'Analytics Engineer'] },
  {
    id: 'ai',
    label: 'AI / machine learning',
    titles: ['Machine Learning Engineer', 'Applied Scientist, LLMs'],
  },
  {
    id: 'devops',
    label: 'DevOps, SRE & cloud',
    titles: ['Site Reliability Engineer', 'Platform Engineer'],
  },
  {
    id: 'security',
    label: 'Security',
    titles: ['Application Security Engineer', 'Security Engineer'],
  },
  { id: 'qa', label: 'QA & test', titles: ['SDET', 'QA Automation Engineer'] },
  { id: 'it_ops', label: 'IT operations', titles: ['Systems Administrator', 'Network Engineer'] },
  { id: 'architect', label: 'Architecture', titles: ['Solutions Architect', 'Cloud Architect'] },
  {
    id: 'leadership',
    label: 'Engineering leadership',
    titles: ['Engineering Manager', 'Director of Engineering'],
  },
] as const satisfies ReadonlyArray<{ id: RoleCategory; label: string; titles: readonly string[] }>;

type CategoryEntry = (typeof HIRING_ROLE_CATEGORIES)[number];

const DEFAULT_CATEGORY: CategoryEntry = HIRING_ROLE_CATEGORIES[0];

/** The category whose label a saved department carries; null for free text or none. */
export function categoryForDepartment(department: string | null | undefined): CategoryEntry | null {
  const wanted = department?.trim().toLowerCase();
  if (!wanted) return null;
  return HIRING_ROLE_CATEGORIES.find((entry) => entry.label.toLowerCase() === wanted) ?? null;
}

/** How a saved department reads on screen: Market's category name, else the text as saved. */
export function departmentLabel(department: string | null | undefined): string {
  const category = categoryForDepartment(department);
  return category ? roleLabel(category.id) : (department?.trim() ?? '');
}

/** A realistic title for the title field's placeholder, matched to the chosen category. */
export function titlePlaceholder(department: string | null | undefined): string {
  return (categoryForDepartment(department) ?? DEFAULT_CATEGORY).titles[0];
}
