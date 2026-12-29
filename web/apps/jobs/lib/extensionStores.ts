/** Marketplace listings for Linear Job Companion. The server checks the same hosts in backend/siteconfig. */
export const EXTENSION_STORE_KEYS = ['chrome', 'edge', 'firefox', 'safari'] as const;

export type ExtensionStoreKey = (typeof EXTENSION_STORE_KEYS)[number];

export type ExtensionStoreLabel = 'Chrome' | 'Edge' | 'Firefox' | 'Safari';

export const EXTENSION_STORE_LABELS: Readonly<Record<ExtensionStoreKey, ExtensionStoreLabel>> = {
  chrome: 'Chrome',
  edge: 'Edge',
  firefox: 'Firefox',
  safari: 'Safari',
};

/** Published Chrome Web Store listing for Linear Job Companion. */
export const DEFAULT_CHROME_EXTENSION_STORE_URL =
  'https://chromewebstore.google.com/detail/linear-job-companion/lcjpmhejmdalhfmnomhkiaknlhdahfig';

/** The hosts each marketplace serves its listings from. */
export const EXTENSION_MARKETPLACE_HOSTS: Readonly<Record<ExtensionStoreKey, readonly string[]>> = {
  chrome: ['chromewebstore.google.com', 'chrome.google.com'],
  edge: ['microsoftedge.microsoft.com'],
  firefox: ['addons.mozilla.org'],
  safari: ['apps.apple.com'],
};

/** A store key from either spelling (`'edge'` or `'Edge'`). */
function extensionStoreKey(store: string): ExtensionStoreKey | undefined {
  const key = store.trim().toLowerCase();
  return (EXTENSION_STORE_KEYS as readonly string[]).includes(key)
    ? (key as ExtensionStoreKey)
    : undefined;
}

/**
 * The listing URL when it is https, on that store's own marketplace host, and
 * carries no credentials or port; otherwise undefined. A Chrome link pasted
 * into the Edge slot is refused rather than shown under the wrong badge.
 */
export function trustedStoreHref(
  store: ExtensionStoreKey | ExtensionStoreLabel | string,
  rawHref: unknown,
): string | undefined {
  const href = typeof rawHref === 'string' ? rawHref.trim() : '';
  const key = extensionStoreKey(store);
  // The explicit `https://` prefix matches the server, whose parser refuses the
  // `https:host/path` shorthand the WHATWG parser quietly repairs.
  if (!key || !/^https:\/\//i.test(href)) return undefined;
  try {
    const url = new URL(href);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      !EXTENSION_MARKETPLACE_HOSTS[key].includes(url.hostname.toLowerCase())
    ) {
      return undefined;
    }
    return url.toString();
  } catch {
    return undefined;
  }
}
