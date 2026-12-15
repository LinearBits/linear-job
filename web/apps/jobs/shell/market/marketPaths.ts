import { JOBS_PATHS, LEARN_LINKS } from '@jobs/jobsPaths';

type SearchValue = string | number | null | undefined;

/**
 * A job-search drill-down as an in-router path. Empty values are dropped so the
 * search page never sees `?q=` or `?role=` with nothing in it.
 */
export function jobSearchPath(params: Readonly<Record<string, SearchValue>>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined) continue;
    const text = String(value).trim();
    if (text) query.set(key, text);
  }
  const search = query.toString();
  return search ? `${JOBS_PATHS.search}?${search}` : JOBS_PATHS.search;
}

/** Salaries focused on one role category. */
export function salariesForRolePath(role: string): string {
  return `${JOBS_PATHS.salaries}?role=${encodeURIComponent(role)}`;
}

/** Learn's Tech Encyclopedia entry for a skill id (outside the Jobs router). */
export function techEncyclopediaHref(skillId: string): string {
  return `${LEARN_LINKS.encyclopedia()}/${encodeURIComponent(skillId)}`;
}
