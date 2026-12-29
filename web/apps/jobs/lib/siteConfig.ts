import { hostsLearnPadOnThisOrigin, publicAppUrl } from '@linearbits/shared/api/config';
import type { JobsBoardSort, JobsBoardView } from '@linearbits/shared/api/usersApi';
import {
  DEFAULT_CHROME_EXTENSION_STORE_URL,
  EXTENSION_STORE_KEYS,
  trustedStoreHref,
  type ExtensionStoreKey,
} from './extensionStores';

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

const JOBS_BOARD_VIEWS: readonly JobsBoardView[] = ['list', 'grid'];

export const JOBS_BOARD_SORTS: readonly JobsBoardSort[] = [
  'fresh',
  'relevance',
  'posted',
  'salary',
  'ghost',
  'company',
];

/** The Jobs block with every field present. */
export type ResolvedJobsSiteConfig = {
  /** A trusted listing URL per store, or `''` when that store has none. */
  extensionStores: Record<ExtensionStoreKey, string>;
  defaultView: JobsBoardView;
  defaultSort: JobsBoardSort;
};

/**
 * What Jobs runs on until an operator saves the section. Read-only by
 * convention: `normalizeJobsSiteConfig` hands every caller its own copy.
 */
export const DEFAULT_JOBS_SITE_CONFIG: Readonly<ResolvedJobsSiteConfig> = {
  extensionStores: {
    chrome: '',
    edge: '',
    firefox: '',
    safari: '',
  },
  defaultView: 'list',
  defaultSort: 'fresh',
};

function publicOriginHostname(publicOrigin: string): string {
  try {
    return new URL(publicOrigin).hostname;
  } catch {
    return '';
  }
}

/**
 * Apply defaults independently to invalid marketplace links, views and sort orders.
 */
export function normalizeJobsSiteConfig(
  raw: unknown,
  publicOrigin = publicAppUrl(),
): ResolvedJobsSiteConfig {
  const jobs = asRecord(raw);
  const stores = asRecord(jobs.extensionStores);
  const extensionStores = {} as Record<ExtensionStoreKey, string>;
  const defaultChromeListing = hostsLearnPadOnThisOrigin(publicOriginHostname(publicOrigin))
    ? DEFAULT_CHROME_EXTENSION_STORE_URL
    : '';
  for (const key of EXTENSION_STORE_KEYS) {
    const href = stores[key];
    extensionStores[key] =
      typeof href === 'string' && !href.trim()
        ? ''
        : (trustedStoreHref(key, href) ?? (key === 'chrome' ? defaultChromeListing : ''));
  }
  return {
    extensionStores,
    defaultView: JOBS_BOARD_VIEWS.includes(jobs.defaultView as JobsBoardView)
      ? (jobs.defaultView as JobsBoardView)
      : DEFAULT_JOBS_SITE_CONFIG.defaultView,
    defaultSort: JOBS_BOARD_SORTS.includes(jobs.defaultSort as JobsBoardSort)
      ? (jobs.defaultSort as JobsBoardSort)
      : DEFAULT_JOBS_SITE_CONFIG.defaultSort,
  };
}
