import { useMemo } from 'react';
import {
  DEFAULT_CHROME_EXTENSION_STORE_URL,
  EXTENSION_STORE_KEYS,
  EXTENSION_STORE_LABELS,
  trustedStoreHref,
  type ExtensionStoreKey,
  type ExtensionStoreLabel,
} from '@/lib/integrations/extensionStores';
import { DEFAULT_JOBS_SITE_CONFIG } from '@jobs/lib/siteConfig';
import { DEFAULT_SITE_CONFIG } from '@/lib/siteConfig';
import { useSiteConfig } from '@/platform/config/siteConfigContext';
import { useJobsSiteConfig } from '@jobs/hooks/useJobsSiteConfig';
import {
  companionStoreBrowser,
  companionBrowserWithStores,
  type CompanionBrowser,
} from './browserSupport';

export { DEFAULT_CHROME_EXTENSION_STORE_URL, trustedStoreHref };
export type { ExtensionStoreLabel };

export type ExtensionStoreLink = { label: ExtensionStoreLabel; href: string };

type ExtensionStoreUrls = Partial<Record<ExtensionStoreKey, string | undefined>>;

/** Build-time listing URLs; read per call so a test can stub them. */
function buildTimeStoreHref(key: ExtensionStoreKey): string | undefined {
  switch (key) {
    case 'chrome':
      return import.meta.env.VITE_JOB_EXTENSION_CHROME_URL;
    case 'edge':
      return import.meta.env.VITE_JOB_EXTENSION_EDGE_URL;
    case 'firefox':
      return import.meta.env.VITE_JOB_EXTENSION_FIREFOX_URL;
    case 'safari':
      return import.meta.env.VITE_JOB_EXTENSION_SAFARI_URL;
  }
}

/**
 * One store's listing: the operator's URL from Site Config → Jobs (including an
 * explicit empty string to suppress a store), then the build's
 * `VITE_JOB_EXTENSION_*_URL`, then any static default in
 * `DEFAULT_JOBS_SITE_CONFIG.extensionStores`.
 */
function resolveStoreHref(key: ExtensionStoreKey, configured: string | undefined) {
  if (typeof configured === 'string' && !configured.trim()) return undefined;
  const builtIn = DEFAULT_JOBS_SITE_CONFIG.extensionStores[key] || undefined;
  const fromConfig = trustedStoreHref(key, configured);
  if (fromConfig && fromConfig !== builtIn) return fromConfig;
  return trustedStoreHref(key, buildTimeStoreHref(key)) ?? fromConfig ?? builtIn;
}

/** The marketplace listings to publish, Chrome first, each on its own store's host. */
export function publishedExtensionStoreLinks(
  stores: ExtensionStoreUrls = {},
): ExtensionStoreLink[] {
  return EXTENSION_STORE_KEYS.flatMap((key) => {
    const href = resolveStoreHref(key, stores[key]);
    return href ? [{ label: EXTENSION_STORE_LABELS[key], href }] : [];
  });
}

/**
 * The published listings under the live site config. Preserves an operator's
 * explicit empty string (e.g. clearing Chrome in Site Config) while letting
 * unset stores fall back to `VITE_JOB_EXTENSION_*_URL` and then the normalized
 * origin default.
 */
export function useExtensionStoreLinks(): ExtensionStoreLink[] {
  const rawJobs = useSiteConfig().config.jobs;
  const rawStores = (
    rawJobs && rawJobs !== DEFAULT_SITE_CONFIG.jobs && rawJobs !== DEFAULT_JOBS_SITE_CONFIG
      ? rawJobs.extensionStores
      : undefined
  ) as ExtensionStoreUrls | undefined;
  const { extensionStores } = useJobsSiteConfig();
  return useMemo(() => {
    const merged: ExtensionStoreUrls = {};
    for (const key of EXTENSION_STORE_KEYS) {
      const rawHref = rawStores?.[key];
      if (typeof rawHref === 'string' && !rawHref.trim()) {
        merged[key] = '';
      } else if (trustedStoreHref(key, rawHref)) {
        merged[key] = rawHref;
      } else {
        merged[key] = trustedStoreHref(key, buildTimeStoreHref(key))
          ? undefined
          : extensionStores[key] || undefined;
      }
    }
    return publishedExtensionStoreLinks(merged);
  }, [rawStores, extensionStores]);
}

/** Whether this browser runs the Companion, counting the listings the operator publishes. */
export function useCompanionBrowser(): CompanionBrowser {
  return companionBrowserWithStores(useExtensionStoreLinks());
}

/** Edge also accepts extensions from the Chrome Web Store. */
export function storeLinkForThisBrowser(
  links: readonly ExtensionStoreLink[],
  browser = companionStoreBrowser(),
): ExtensionStoreLink | undefined {
  if (browser === 'mobile') return undefined;
  return (
    links.find((link) => link.label === EXTENSION_STORE_LABELS[browser]) ??
    (browser === 'edge' ? links.find((link) => link.label === 'Chrome') : undefined)
  );
}

const MARKETPLACE_NAMES = {
  Chrome: 'Chrome Web Store',
  Edge: 'Microsoft Edge Add-ons',
  Firefox: 'Firefox Add-ons',
  Safari: 'Mac App Store',
} satisfies Record<ExtensionStoreLabel, string>;

export function useExtensionStoreListing() {
  const link = storeLinkForThisBrowser(useExtensionStoreLinks());
  return link && { href: link.href, name: MARKETPLACE_NAMES[link.label] };
}
