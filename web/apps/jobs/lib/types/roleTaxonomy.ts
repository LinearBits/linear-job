/**
 * The tech role categories Jobs files every posting under. The server
 * classifies each posting (`backend/internal/roles.Classify`) and serves the result
 * as `roleCategory`; the client only names and orders the categories.
 */
export const ROLE_CATEGORIES = [
  'software',
  'frontend',
  'backend',
  'fullstack',
  'mobile',
  'data',
  'ai',
  'devops',
  'security',
  'qa',
  'it_ops',
  'architect',
  'leadership',
] as const;

export type RoleCategory = (typeof ROLE_CATEGORIES)[number];

const ROLE_LABELS: Readonly<Record<RoleCategory, string>> = {
  software: 'Software',
  frontend: 'Frontend',
  backend: 'Backend',
  fullstack: 'Full-stack',
  mobile: 'Mobile',
  data: 'Data',
  ai: 'AI / ML',
  devops: 'DevOps & cloud',
  security: 'Security',
  qa: 'QA & test',
  it_ops: 'IT ops',
  architect: 'Architecture',
  leadership: 'Eng leadership',
};

export function roleLabel(category: string): string {
  return isRoleCategory(category) ? ROLE_LABELS[category] : 'Not a tech role';
}

export function isRoleCategory(value: unknown): value is RoleCategory {
  return typeof value === 'string' && (ROLE_CATEGORIES as readonly string[]).includes(value);
}

/** The categories in a `role=a,b` value, deduplicated and in display order. */
export function parseRoleCategories(raw: string | null | undefined): RoleCategory[] {
  if (!raw) return [];
  const wanted = new Set(raw.split(',').map((part) => part.trim()));
  return ROLE_CATEGORIES.filter((category) => wanted.has(category));
}
