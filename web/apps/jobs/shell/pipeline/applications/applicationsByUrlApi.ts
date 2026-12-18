import { platformFetchResult } from '@jobs/platform/api/platformClient';
import { notifyApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import type { Application, ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';

export interface ApplicationUrlInput {
  url: string;
  title: string;
  company: string;
  location?: string;
  description?: string;
  resumeId?: string;
  resumeVariantId?: string;
  status?: Extract<ApplicationStatus, 'saved' | 'applied'>;
  /** ISO time the role was applied to, when known (spreadsheet imports). */
  appliedAt?: string;
  notes?: string;
  priority?: string;
  leadSource?: string;
  employmentType?: string;
  contractType?: string;
  workMode?: string;
  compMin?: number;
  compMax?: number;
  compCurrency?: string;
  compUnit?: string;
  nextFollowUpAt?: string;
  nextAction?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A normalized http(s) URL, or null when the text is not one. */
export function parseHttpUrl(value: string): URL | null {
  const text = value.trim();
  if (!text) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (!url.hostname.includes('.') && url.hostname !== 'localhost') return null;
    return url;
  } catch {
    return null;
  }
}

/**
 * The catalog job id a pasted link points at, when it is one of our own job
 * links (`/jobs/search?job=<id>`, any legacy `?job=` form, or `/jobs/<id>`), or
 * a bare job id. Null for every other link.
 */
export function linearBitsJobId(value: string): string | null {
  const text = value.trim();
  if (UUID.test(text)) return text.toLowerCase();
  const url = parseHttpUrl(text);
  if (!url) return null;
  // www.linearbits.com and linearbits.com are one site: an export from either imports on both.
  const site = (host: string) => host.toLowerCase().replace(/^www\./, '');
  if (typeof window !== 'undefined' && site(url.host) !== site(window.location.host)) return null;
  const fromQuery = url.searchParams.get('job');
  if (fromQuery && UUID.test(fromQuery)) return fromQuery.toLowerCase();
  const segments = url.pathname.split('/').filter(Boolean);
  const last = segments[segments.length - 1];
  if (segments[0] === 'jobs' && last && UUID.test(last)) return last.toLowerCase();
  return null;
}

/** A readable company guess from a posting host — users can always edit it. */
export function companyFromUrl(url: URL): string {
  const host = url.hostname.replace(/^www\./, '');
  const atsTenant = /^(?:boards|jobs|job-boards)\.(?:greenhouse\.io|lever\.co|ashbyhq\.com)$/.test(
    host,
  )
    ? url.pathname.split('/').filter(Boolean)[0]
    : null;
  const base = atsTenant ?? host.split('.').slice(-2, -1)[0] ?? host;
  return base
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
    .trim();
}

/**
 * Save a posting from any careers site by its URL. The server dedupes on the
 * canonical URL, so pasting the same link twice updates rather than duplicates.
 */
export async function upsertApplicationByUrl(
  input: ApplicationUrlInput,
): Promise<{ ok: true; data: Application; created: boolean } | { ok: false; error: string }> {
  const result = await platformFetchResult<{ application: Application; created?: boolean }>(
    '/api/jobs/applications/by-url',
    {
      method: 'PUT',
      body: JSON.stringify({
        url: input.url,
        title: input.title.trim(),
        company: input.company.trim(),
        ...(input.location?.trim() ? { location: input.location.trim() } : {}),
        ...(input.description?.trim() ? { description: input.description.trim() } : {}),
        ...(input.resumeId ? { resumeId: input.resumeId } : {}),
        ...(input.resumeVariantId ? { resumeVariantId: input.resumeVariantId } : {}),
        status: input.status ?? 'saved',
        ...(input.appliedAt ? { appliedAt: input.appliedAt } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        ...(input.priority ? { priority: input.priority } : {}),
        ...(input.leadSource ? { leadSource: input.leadSource } : {}),
        ...(input.employmentType ? { employmentType: input.employmentType } : {}),
        ...(input.contractType ? { contractType: input.contractType } : {}),
        ...(input.workMode ? { workMode: input.workMode } : {}),
        ...(input.compMin !== undefined ? { compMin: input.compMin } : {}),
        ...(input.compMax !== undefined ? { compMax: input.compMax } : {}),
        ...(input.compCurrency ? { compCurrency: input.compCurrency } : {}),
        ...(input.compUnit ? { compUnit: input.compUnit } : {}),
        ...(input.nextFollowUpAt ? { nextFollowUpAt: input.nextFollowUpAt } : {}),
        ...(input.nextAction ? { nextAction: input.nextAction } : {}),
      }),
    },
  );
  if (result.ok && result.data?.application) {
    notifyApplicationsChanged([result.data.application.id]);
    return { ok: true, data: result.data.application, created: result.data.created !== false };
  }
  return {
    ok: false,
    error: result.ok ? 'The server did not return the application.' : result.error,
  };
}
