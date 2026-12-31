import type { SiteConfig } from '@linearbits/shared/api/usersApi';

export type FeatureFlagGroup =
  | 'core'
  | 'interviews'
  | 'jobs'
  | 'learning'
  | 'erp'
  | 'platform';

export const FEATURE_FLAG_GROUP_LABELS: Readonly<Record<FeatureFlagGroup, string>> = {
  core: 'Core',
  interviews: 'Interviews',
  jobs: 'Jobs',
  learning: 'Learning',
  erp: 'ERP',
  platform: 'Platform',
};

interface FlagDef {
  readonly defaultOn: boolean;
  readonly dependencies: readonly string[];
  readonly failureMode: 'open' | 'closed';
  readonly group: FeatureFlagGroup;
  readonly lifecycle: 'ga' | 'beta' | 'internal';
  readonly enforcement: 'client' | 'client_server';
}

function ga<const G extends FeatureFlagGroup, const D extends readonly string[], const F extends 'open' | 'closed', const O extends boolean = true>(
  group: G,
  dependencies: D,
  failureMode: F,
  defaultOn: O = true as O,
  enforcement: 'client' | 'client_server' = 'client_server',
) {
  return {
    defaultOn,
    dependencies,
    failureMode,
    group,
    lifecycle: 'ga' as const,
    enforcement,
  } as const satisfies FlagDef;
}

const FLAG_DEFS = {
  learn: ga('core', [], 'open'),
  interview: ga('interviews', [], 'open'),
  interview_canvas: ga('interviews', ['interview'], 'open', true, 'client'),
  resume_studio: ga('interviews', [], 'open', true, 'client'),
  jobs: ga('jobs', [], 'closed'),
  jobs_customers: ga('jobs', ['jobs'], 'closed'),
  jobs_resumes: ga('jobs', ['jobs'], 'open'),
  jobs_ai_apply: ga('jobs', ['jobs'], 'open'),
  jobs_interviews: ga('jobs', ['jobs'], 'open'),
  jobs_writing_kit: ga('jobs', ['jobs'], 'open'),
  jobs_inbox: ga('jobs', ['jobs'], 'open'),
  jobs_market: ga('jobs', ['jobs'], 'open'),
  jobs_hiring: ga('jobs', ['jobs'], 'open'),
  jobs_extension: ga('jobs', ['jobs'], 'open'),
  jobs_connectors: ga('jobs', ['jobs'], 'open'),
  erp: ga('erp', [], 'closed'),
  erp_self_serve_workspaces: ga('erp', ['erp'], 'closed'),
  erp_event: ga('erp', ['erp'], 'open'),
  admin: ga('platform', [], 'closed'),
  youtube_studio: ga('platform', [], 'closed'),
  billing: ga('platform', [], 'open'),
  experiments: ga('platform', [], 'open'),
  feedback: ga('platform', [], 'open'),
  global_search: ga('platform', [], 'open'),
  articles: ga('learning', ['learn'], 'open'),
  rooms_studio: ga('learning', ['learn'], 'open'),
  memory_language: ga('learning', ['learn'], 'open'),
  memory_rooms: ga('learning', ['learn'], 'open'),
  mind_maps: ga('learning', ['learn'], 'open'),
  animation_hub: ga('learning', ['learn'], 'open'),
  learning_analytics: ga('learning', ['learn'], 'open'),
  certifications: ga('learning', ['learn'], 'open'),
  scratch: ga('learning', ['learn'], 'open'),
  plans: ga('learning', ['learn'], 'open'),
  dojo: ga('learning', [], 'open'),
  mobile: ga('learning', [], 'open'),
  tech: ga('learning', [], 'open'),
  games: ga('learning', [], 'open'),
  ext_starter_enabled: ga('platform', [], 'open', false),
} as const satisfies Record<string, FlagDef>;

export const FEATURE_FLAGS = FLAG_DEFS;
export type FeatureFlagKey = keyof typeof FLAG_DEFS;
export const FEATURE_FLAG_KEYS = Object.keys(FLAG_DEFS) as FeatureFlagKey[];

export const DEFAULT_FEATURE_FLAGS = Object.fromEntries(
  FEATURE_FLAG_KEYS.map((key) => [key, FLAG_DEFS[key].defaultOn]),
) as Record<FeatureFlagKey, boolean>;

export interface FeatureFlagDecision {
  readonly key: FeatureFlagKey;
  readonly enabled: boolean;
  readonly state: 'enabled' | 'disabled' | 'blocked' | 'unavailable';
  readonly source: 'stored' | 'default' | 'dependency' | 'failsafe';
  readonly configuredValue: boolean;
  readonly blockedBy: readonly FeatureFlagKey[];
  readonly reason: string;
}

export interface FeatureFlagEvaluationOptions {
  readonly development?: boolean;
  readonly configTrusted?: boolean;
}

export function featureFlagDecision(
  config: Pick<SiteConfig, 'featureFlags'>,
  key: FeatureFlagKey,
  options?: FeatureFlagEvaluationOptions,
): FeatureFlagDecision {
  const def = FLAG_DEFS[key];
  const stored = config.featureFlags?.[key];
  const configuredValue = typeof stored === 'boolean' ? stored : def.defaultOn;
  const trusted = options?.configTrusted !== false;
  if (!trusted && def.failureMode === 'closed') {
    return {
      key,
      enabled: false,
      state: 'unavailable',
      source: 'failsafe',
      configuredValue,
      blockedBy: [],
      reason: 'Site configuration is unavailable for fail-closed surface',
    };
  }
  const blockedBy: FeatureFlagKey[] = [];
  for (const dep of def.dependencies as readonly FeatureFlagKey[]) {
    if (!featureFlagDecision(config, dep, options).enabled) {
      blockedBy.push(dep);
    }
  }
  if (blockedBy.length > 0) {
    return {
      key,
      enabled: false,
      state: 'blocked',
      source: 'dependency',
      configuredValue,
      blockedBy,
      reason: `Blocked by ${blockedBy.join(', ')}`,
    };
  }
  return {
    key,
    enabled: configuredValue,
    state: configuredValue ? 'enabled' : 'disabled',
    source: typeof stored === 'boolean' ? 'stored' : 'default',
    configuredValue,
    blockedBy: [],
    reason: configuredValue ? 'Enabled' : 'Disabled',
  };
}

export function isFeatureFlagEnabled(
  config: Pick<SiteConfig, 'featureFlags'>,
  key: FeatureFlagKey,
  options?: FeatureFlagEvaluationOptions,
): boolean {
  return featureFlagDecision(config, key, options).enabled;
}

const EXTENDED_DEFAULTS: Readonly<Record<string, boolean>> = {
  ext_course_workbench_enabled: true,
  ext_study_journal_enabled: true,
};

export function isExtendedFeatureFlagEnabled(
  config: Pick<SiteConfig, 'featureFlags'>,
  key: string,
  options?: FeatureFlagEvaluationOptions,
): boolean {
  if (Object.hasOwn(FLAG_DEFS, key)) {
    return isFeatureFlagEnabled(config, key as FeatureFlagKey, options);
  }
  const stored = (config.featureFlags as Record<string, boolean | undefined> | undefined)?.[key];
  if (typeof stored === 'boolean') return stored;
  return EXTENDED_DEFAULTS[key] ?? false;
}
