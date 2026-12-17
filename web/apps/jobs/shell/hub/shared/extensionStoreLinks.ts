import { useMemo } from 'react';
import {
  DEFAULT_CHROME_EXTENSION_STORE_URL,
  EXTENSION_STORE_KEYS,
  EXTENSION_STORE_LABELS,
  trustedStoreHref,
  type ExtensionStoreKey,
  type ExtensionStoreLabel,
} from '@/lib/integrations/extensionStores';
import { DEFAULT_JOBS_SITE_CONFIG } from '@/lib/siteConfig';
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
 * One store's listing: the operator's URL from Site Config → Jobs, then the
 * build's `VITE_JOB_EXTENSION_*_URL`, then the built-in default (Chrome only).
 * A configured value equal to the built-in default counts as "left empty" —
 * the normalizer fills that default in for an empty store, so it says nothing
 * about the operator's choice.
 */
function resolveStoreHref(key: ExtensionStoreKey, configured: string | undefined) {
  const builtIn = DEFAULT_JOBS_SITE_CONFIG.extensionStores[key] || undefined;
  const fromConfig = trustedStoreHref(key, configured);
  if (fromConfig && fromConfig !== builtIn) return fromConfig;
  return trustedStoreHref(key, buildTimeStoreHref(key)) ?? fromConfig ?? builtIn;
}

/** The marketplace listings to publish, Chrome first, each on its own store's host. */
export function publishedExtensionStoreLinks(
  stores: ExtensionStoreUrls = DEFAULT_JOBS_SITE_CONFIG.extensionStores,
): ExtensionStoreLink[] {
  return EXTENSION_STORE_KEYS.flatMap((key) => {
    const href = resolveStoreHref(key, stores[key]);
    return href ? [{ label: EXTENSION_STORE_LABELS[key], href }] : [];
  });
}

/** The published listings under the live site config. */
export function useExtensionStoreLinks(): ExtensionStoreLink[] {
  const { extensionStores } = useJobsSiteConfig();
  return useMemo(() => publishedExtensionStoreLinks(extensionStores), [extensionStores]);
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
