import { JOBS_PATHS } from '@jobs/jobsPaths';

/** Canonical sub-routes under `/jobs/settings/*`. */
export const JOBS_SETTINGS_SUBPATHS = {
  hub: '',
  all: 'all',
  gettingStarted: 'getting-started',
  features: 'features',
  search: 'search',
  matching: 'matching',
  pipeline: 'pipeline',
  aiApply: 'ai-apply',
  notifications: 'notifications',
  connections: 'connections',
  preferences: 'preferences',
  data: 'data',
} as const;

export type JobsSettingsSubpath =
  (typeof JOBS_SETTINGS_SUBPATHS)[keyof typeof JOBS_SETTINGS_SUBPATHS];

/** Build a canonical `/jobs/settings` or `/jobs/settings/<subpath>` route. */
export function jobsSettingsPath(subpath: string = ''): string {
  const clean = subpath.replace(/^\/+|\/+$/g, '');
  return clean ? `${JOBS_PATHS.settings}/${clean}` : JOBS_PATHS.settings;
}

/**
 * Legacy `/jobs/settings#<id>` anchors mapped to their dedicated sub-page so
 * existing bookmarks, notifications, AI Apply links, and extension pairing URLs
 * land directly on the right section with query parameters intact.
 */
export const LEGACY_SETTINGS_HASH_ROUTES: Readonly<Record<string, string>> = {
  'workspace-prefs': JOBS_SETTINGS_SUBPATHS.search,
  'board-defaults': JOBS_SETTINGS_SUBPATHS.search,
  'apply-preferences': JOBS_SETTINGS_SUBPATHS.matching,
  mailbox: JOBS_SETTINGS_SUBPATHS.pipeline,
  'pipeline-rules': JOBS_SETTINGS_SUBPATHS.pipeline,
  'inbox-signature': JOBS_SETTINGS_SUBPATHS.pipeline,
  'inbox-forwarding': JOBS_SETTINGS_SUBPATHS.pipeline,
  automation: JOBS_SETTINGS_SUBPATHS.aiApply,
  'apply-identity': JOBS_SETTINGS_SUBPATHS.pipeline,
  'site-accounts': JOBS_SETTINGS_SUBPATHS.pipeline,
  'skip-rules': JOBS_SETTINGS_SUBPATHS.aiApply,
  notifications: JOBS_SETTINGS_SUBPATHS.notifications,
  telegram: JOBS_SETTINGS_SUBPATHS.notifications,
  'ai-keys': JOBS_SETTINGS_SUBPATHS.connections,
  extension: JOBS_SETTINGS_SUBPATHS.connections,
  'connected-apps': JOBS_SETTINGS_SUBPATHS.connections,
  display: JOBS_SETTINGS_SUBPATHS.preferences,
  'home-cards': JOBS_SETTINGS_SUBPATHS.preferences,
  'studio-dock': JOBS_SETTINGS_SUBPATHS.preferences,
  'device-data': JOBS_SETTINGS_SUBPATHS.data,
  export: JOBS_SETTINGS_SUBPATHS.data,
};

/**
 * Resolve a legacy `/jobs/settings#<id>` location into its canonical sub-route
 * (keeping search params and the original `#id` anchor), or `null` when no
 * redirect applies.
 */
export function resolveLegacySettingsHash(hash: string, search: string): string | null {
  const id = hash.replace(/^#/, '').trim();
  if (!id) return null;
  const target = LEGACY_SETTINGS_HASH_ROUTES[id];
  if (!target) return null;
  return `${jobsSettingsPath(target)}${search}#${id}`;
}
