import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeJobsSiteConfig } from '@jobs/lib/siteConfig';
import {
  DEFAULT_CHROME_EXTENSION_STORE_URL,
  publishedExtensionStoreLinks,
  storeLinkForThisBrowser,
  trustedStoreHref,
} from './extensionStoreLinks';

const EDGE = 'https://microsoftedge.microsoft.com/addons/detail/linear-job-companion/abc';
const FIREFOX = 'https://addons.mozilla.org/firefox/addon/linear-job-companion/';
const CHROME_OVERRIDE = 'https://chromewebstore.google.com/detail/linear-job-companion/other';

describe('extensionStoreLinks', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('matches install links by browser regardless of marketplace order', () => {
    const links = publishedExtensionStoreLinks({
      chrome: CHROME_OVERRIDE,
      edge: EDGE,
      firefox: FIREFOX,
    });
    expect(storeLinkForThisBrowser(links, 'edge')?.href).toBe(EDGE);
    expect(storeLinkForThisBrowser(links, 'chrome')?.href).toBe(CHROME_OVERRIDE);
    expect(storeLinkForThisBrowser(links, 'firefox')?.href).toBe(FIREFOX);
    expect(storeLinkForThisBrowser(links, 'safari')).toBeUndefined();
    expect(storeLinkForThisBrowser(links, 'mobile')).toBeUndefined();
  });

  it('allows Chrome listings in Edge without advertising unrelated stores', () => {
    const chrome = publishedExtensionStoreLinks({ chrome: CHROME_OVERRIDE });
    const others = publishedExtensionStoreLinks({ edge: EDGE, firefox: FIREFOX });
    expect(storeLinkForThisBrowser(chrome, 'edge')?.href).toBe(CHROME_OVERRIDE);
    expect(storeLinkForThisBrowser(others, 'chrome')).toBeUndefined();
    expect(storeLinkForThisBrowser(chrome, 'firefox')).toBeUndefined();
    expect(storeLinkForThisBrowser([], 'edge')).toBeUndefined();
  });

  it('omits store links when neither the installation nor the build publishes them', () => {
    expect(publishedExtensionStoreLinks()[0]?.href).toBeUndefined();
    expect(publishedExtensionStoreLinks()).toEqual([]);
  });

  it('rejects non-HTTPS or wrong-marketplace hosts', () => {
    expect(trustedStoreHref('Chrome', DEFAULT_CHROME_EXTENSION_STORE_URL)).toBe(
      DEFAULT_CHROME_EXTENSION_STORE_URL,
    );
    expect(trustedStoreHref('chrome', DEFAULT_CHROME_EXTENSION_STORE_URL)).toBe(
      DEFAULT_CHROME_EXTENSION_STORE_URL,
    );
    expect(trustedStoreHref('Chrome', 'http://chromewebstore.google.com/detail/x')).toBeUndefined();
    expect(
      trustedStoreHref('Chrome', 'https://addons.mozilla.org/firefox/addon/linear-job/'),
    ).toBeUndefined();
    expect(trustedStoreHref('Edge', DEFAULT_CHROME_EXTENSION_STORE_URL)).toBeUndefined();
    expect(trustedStoreHref('Chrome', 'https://u:p@chromewebstore.google.com/detail/x')).toBe(
      undefined,
    );
    expect(trustedStoreHref('Chrome', 'https://chromewebstore.google.com:8443/x')).toBeUndefined();
    expect(trustedStoreHref('Opera', 'https://addons.opera.com/x')).toBeUndefined();
  });

  it('publishes the operator listings from site config in store order', () => {
    const stores = normalizeJobsSiteConfig({
      extensionStores: { firefox: FIREFOX, edge: EDGE, safari: 'https://evil.example/app' },
    }).extensionStores;
    expect(publishedExtensionStoreLinks(stores)).toEqual([
      { label: 'Edge', href: EDGE },
      { label: 'Firefox', href: FIREFOX },
    ]);
    expect(publishedExtensionStoreLinks({ chrome: CHROME_OVERRIDE })[0]?.href).toBe(
      CHROME_OVERRIDE,
    );
  });

  it('falls back to the build variables only where the operator left a store empty', () => {
    vi.stubEnv('VITE_JOB_EXTENSION_EDGE_URL', EDGE);
    vi.stubEnv('VITE_JOB_EXTENSION_FIREFOX_URL', 'https://example.com/not-a-store');
    vi.stubEnv('VITE_JOB_EXTENSION_CHROME_URL', CHROME_OVERRIDE);

    // A build can publish trusted links for empty stores.
    expect(publishedExtensionStoreLinks()).toEqual([
      { label: 'Chrome', href: CHROME_OVERRIDE },
      { label: 'Edge', href: EDGE },
    ]);

    // An explicit empty string clears the store even when the build sets a URL.
    expect(publishedExtensionStoreLinks({ chrome: '' })).toEqual([{ label: 'Edge', href: EDGE }]);
    expect(publishedExtensionStoreLinks({ chrome: '   ' })).toEqual([
      { label: 'Edge', href: EDGE },
    ]);

    // An operator's own listing wins over the build's.
    const operatorEdge = 'https://microsoftedge.microsoft.com/addons/detail/operator/xyz';
    expect(
      publishedExtensionStoreLinks({
        chrome: DEFAULT_CHROME_EXTENSION_STORE_URL,
        edge: operatorEdge,
      }),
    ).toEqual([
      { label: 'Chrome', href: DEFAULT_CHROME_EXTENSION_STORE_URL },
      { label: 'Edge', href: operatorEdge },
    ]);
  });
});
