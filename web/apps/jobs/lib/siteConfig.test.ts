import { describe, expect, it } from 'vitest';
import { DEFAULT_CHROME_EXTENSION_STORE_URL } from './extensionStores';
import { DEFAULT_JOBS_SITE_CONFIG, normalizeJobsSiteConfig } from './siteConfig';

describe('jobs', () => {
  const EDGE = 'https://microsoftedge.microsoft.com/addons/detail/linear-job-companion/abc';

  it('defaults to list view, freshest first, every role and no marketplace listings on a fork', () => {
    const expected = {
      extensionStores: {
        chrome: '',
        edge: '',
        firefox: '',
        safari: '',
      },
      defaultView: 'list',
      defaultSort: 'fresh',
    };
    expect(DEFAULT_JOBS_SITE_CONFIG).toEqual(expected);
    for (const raw of [undefined, null, 'jobs', [], 7]) {
      expect(normalizeJobsSiteConfig(raw)).toEqual(expected);
    }
  });

  it('hands every caller its own copy of the defaults', () => {
    const first = normalizeJobsSiteConfig(undefined);
    first.extensionStores.chrome = DEFAULT_CHROME_EXTENSION_STORE_URL;
    expect(DEFAULT_JOBS_SITE_CONFIG.extensionStores.chrome).toBe('');
  });

  it('falls back to the reference listing on LinearBits and honors an explicit opt out', () => {
    const origin = 'https://linearbits.com';
    expect(normalizeJobsSiteConfig(undefined, origin).extensionStores.chrome).toBe(
      DEFAULT_CHROME_EXTENSION_STORE_URL,
    );
    expect(
      normalizeJobsSiteConfig({ extensionStores: { chrome: ' ' } }, origin).extensionStores.chrome,
    ).toBe('');
  });

  it('keeps the operator values the client can use', () => {
    expect(
      normalizeJobsSiteConfig({
        extensionStores: { edge: ` ${EDGE} ` },
        defaultView: 'grid',
        defaultSort: 'salary',
      }),
    ).toEqual({
      extensionStores: {
        chrome: '',
        edge: EDGE,
        firefox: '',
        safari: '',
      },
      defaultView: 'grid',
      defaultSort: 'salary',
    });
  });

  it('falls back field by field when a value is unusable', () => {
    expect(
      normalizeJobsSiteConfig({
        extensionStores: {
          // Not https, the wrong store's host, an unknown store, not a string.
          chrome: 'http://chromewebstore.google.com/detail/x',
          edge: DEFAULT_CHROME_EXTENSION_STORE_URL,
          opera: 'https://addons.opera.com/x',
          safari: 42,
        },
        defaultView: 'table',
        defaultSort: 'distance',
      }),
    ).toEqual({
      extensionStores: {
        chrome: '',
        edge: '',
        firefox: '',
        safari: '',
      },
      defaultView: 'list',
      defaultSort: 'fresh',
    });
  });
});
