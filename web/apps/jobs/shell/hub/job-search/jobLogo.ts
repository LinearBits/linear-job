import { companyLogoUrl } from '@/components/shared/CompanyAvatar';
import type { JobSummary } from '@jobs/shell/jobs/data/jobsApi';

/**
 * The feed's logo, else the bundled official mark Home shows for the big
 * employers (by name, then slug), as an absolute URL; else none (initials).
 */
export function jobLogoUrl(
  job: Pick<JobSummary, 'companyLogoUrl' | 'companyName' | 'companySlug'>,
): string | undefined {
  if (job.companyLogoUrl?.trim()) return job.companyLogoUrl;
  const byName = (job.companyName ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const bundled = bundledLogo(byName) ?? bundledLogo((job.companySlug ?? '').toLowerCase());
  if (!bundled) return undefined;
  try {
    return new URL(bundled, window.location.href).href;
  } catch {
    return undefined;
  }
}

/**
 * The bundled logos are a plain object, so a company named "Constructor" or
 * "toString" would read Object.prototype's function: only a string counts.
 */
function bundledLogo(key: string): string | undefined {
  if (!key) return undefined;
  const url: unknown = companyLogoUrl(key);
  return typeof url === 'string' && url ? url : undefined;
}
