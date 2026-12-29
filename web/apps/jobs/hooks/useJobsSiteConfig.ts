import { useMemo } from 'react';
import { useSiteConfig } from '@/platform/config/siteConfigContext';
import { normalizeJobsSiteConfig, type ResolvedJobsSiteConfig } from '@jobs/lib/siteConfig';

export type { ResolvedJobsSiteConfig };

/**
 * The operator's Jobs settings (Site Config → Jobs) with every field resolved.
 *
 * Safe outside `SiteConfigProvider`: `useSiteConfig()` then answers the
 * built-in defaults, so an isolated render or a public page gets the default
 * board settings and the published Chrome listing rather than a throw.
 */
export function useJobsSiteConfig(): ResolvedJobsSiteConfig {
  const raw = useSiteConfig().config.jobs;
  return useMemo(() => normalizeJobsSiteConfig(raw), [raw]);
}
