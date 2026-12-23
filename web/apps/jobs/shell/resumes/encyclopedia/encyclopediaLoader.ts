import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import {
  getLiveTechSkillCategories,
  getLiveTechSkills,
  useLiveTechSkills,
} from '@jobs/shell/jobs/data/skillSpans';
import {
  loadEncyclopediaModules,
  type ReferenceStack,
  type TechComparison,
  type TechSkillCategoryDef,
  type TechSkillDef,
} from '@/lib/utils/encyclopediaCatalog';

export interface EncyclopediaCatalog {
  readonly skills: readonly TechSkillDef[];
  readonly categories: readonly TechSkillCategoryDef[];
  readonly comparisons: readonly TechComparison[];
  readonly stacks: readonly ReferenceStack[];
  readonly byId: ReadonlyMap<string, TechSkillDef>;
  readonly byKey: ReadonlyMap<string, TechSkillDef>;
  readonly categoryById: ReadonlyMap<string, TechSkillCategoryDef>;
}

const EMPTY_CATALOG: EncyclopediaCatalog = {
  skills: [],
  categories: [],
  comparisons: [],
  stacks: [],
  byId: new Map(),
  byKey: new Map(),
  categoryById: new Map(),
};

export function normalizeSkillLookupKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[._/\s-]+/g, ' ')
    .replace(/\s+/g, ' ');
}

export function buildEncyclopediaCatalog(
  skills: readonly TechSkillDef[],
  categories: readonly TechSkillCategoryDef[],
  comparisons: readonly TechComparison[],
  stacks: readonly ReferenceStack[],
): EncyclopediaCatalog {
  const byId = new Map<string, TechSkillDef>();
  const byKey = new Map<string, TechSkillDef>();
  const register = (key: string | undefined, def: TechSkillDef) => {
    if (!key) return;
    const norm = normalizeSkillLookupKey(key);
    if (norm && !byKey.has(norm)) byKey.set(norm, def);
    const compact = norm.replace(/\s+/g, '');
    if (compact && !byKey.has(compact)) byKey.set(compact, def);
  };
  for (const skill of skills) {
    byId.set(skill.id, skill);
    register(skill.id, skill);
    register(skill.name, skill);
    register(skill.lexiconName, skill);
    for (const alias of skill.aliases ?? []) register(alias, skill);
  }
  // Common developer shorthand aliases not always spelled out on every entry.
  const extras: ReadonlyArray<readonly [string, string]> = [
    ['k8s', 'kubernetes'],
    ['pg', 'postgresql'],
    ['postgres', 'postgresql'],
    ['golang', 'go'],
    ['ts', 'typescript'],
    ['js', 'javascript'],
    ['reactjs', 'react'],
    ['nextjs', 'nextjs'],
    ['nodejs', 'nodejs'],
    ['otel', 'opentelemetry'],
    ['tf', 'terraform'],
    ['gh actions', 'github-actions'],
  ];
  for (const [alias, id] of extras) {
    const def = byId.get(id);
    if (def) register(alias, def);
  }

  const categoryById = new Map<string, TechSkillCategoryDef>();
  for (const cat of categories) categoryById.set(cat.id, cat);

  return { skills, categories, comparisons, stacks, byId, byKey, categoryById };
}

export function resolveEncyclopediaSkill(
  raw: string,
  catalog: EncyclopediaCatalog,
): TechSkillDef | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const direct = catalog.byId.get(trimmed.toLowerCase());
  if (direct) return direct;
  const norm = normalizeSkillLookupKey(trimmed);
  return catalog.byKey.get(norm) ?? catalog.byKey.get(norm.replace(/\s+/g, '')) ?? null;
}

interface EncyclopediaCacheState {
  staticCatalog: EncyclopediaCatalog | null;
  liveGenerationKey: string;
  liveCatalog: EncyclopediaCatalog | null;
  inflight: Promise<EncyclopediaCatalog> | null;
}

const ENCYCLOPEDIA_TOKEN = createRuntimeToken<EncyclopediaCacheState>('jobs/encyclopedia-catalog');

function getCache(runtime: AppRuntime): EncyclopediaCacheState {
  return runtime.get(ENCYCLOPEDIA_TOKEN, (rt) => {
    const state: EncyclopediaCacheState = {
      staticCatalog: null,
      liveGenerationKey: '',
      liveCatalog: null,
      inflight: null,
    };
    rt.onAccountReset(() => {
      state.liveGenerationKey = '';
      state.liveCatalog = null;
    });
    return state;
  });
}

function mergeWithLive(
  fallback: EncyclopediaCatalog,
  cache?: EncyclopediaCacheState,
): EncyclopediaCatalog {
  const liveSkills = getLiveTechSkills();
  if (liveSkills.length === 0) return fallback;
  const liveCategories = getLiveTechSkillCategories();
  const key = `${liveSkills.length}:${liveCategories.length}:${liveSkills[0]?.id ?? ''}:${liveSkills.at(-1)?.id ?? ''}`;
  if (cache?.liveCatalog && cache.liveGenerationKey === key) return cache.liveCatalog;
  const merged = buildEncyclopediaCatalog(
    liveSkills,
    liveCategories.length > 0 ? liveCategories : fallback.categories,
    fallback.comparisons,
    fallback.stacks,
  );
  if (cache) {
    cache.liveCatalog = merged;
    cache.liveGenerationKey = key;
  }
  return merged;
}

function loadStaticCatalog(cache?: EncyclopediaCacheState): Promise<EncyclopediaCatalog> {
  if (cache?.staticCatalog) return Promise.resolve(cache.staticCatalog);
  if (cache?.inflight) return cache.inflight;
  const task = loadEncyclopediaModules()
    .then(([core, comp, stacks]) => {
      const built = buildEncyclopediaCatalog(
        core.TECH_SKILLS,
        core.TECH_SKILL_CATEGORIES,
        comp.TECH_COMPARISONS,
        stacks.REFERENCE_STACKS,
      );
      if (cache) cache.staticCatalog = built;
      return built;
    })
    .catch(() => {
      const liveSkills = getLiveTechSkills();
      if (liveSkills.length > 0) {
        return buildEncyclopediaCatalog(liveSkills, getLiveTechSkillCategories(), [], []);
      }
      return EMPTY_CATALOG;
    })
    .finally(() => {
      if (cache && cache.inflight === task) cache.inflight = null;
    });
  if (cache) cache.inflight = task;
  return task;
}

export async function loadEncyclopediaCatalog(
  runtime: AppRuntime = currentAppRuntime(),
): Promise<EncyclopediaCatalog> {
  const cache = getCache(runtime);
  const staticCatalog = await loadStaticCatalog(cache);
  return mergeWithLive(staticCatalog, cache);
}

/**
 * Loads the Tech Encyclopedia catalog, preferring the live `/api/tech-skills`
 * cache when populated and falling back to `@linearbits/encyclopedia` static
 * data (plus comparisons and reference stacks) when live data is unavailable.
 */
export function useEncyclopediaCatalog(enabled = true): {
  catalog: EncyclopediaCatalog;
  ready: boolean;
} {
  const runtime = useAppRuntime();
  const live = useLiveTechSkills();
  const query = useQuery(
    {
      queryKey: ['jobs', 'encyclopedia', 'static-catalog'],
      queryFn: async () => {
        const cache = getCache(runtime);
        await loadStaticCatalog(cache);
        // Its fallback is not an answer to keep: the next visit downloads again.
        if (!cache.staticCatalog) throw new Error('Encyclopedia catalog unavailable');
        return cache.staticCatalog;
      },
      enabled,
      staleTime: Infinity,
      gcTime: Infinity,
      networkMode: 'always',
    },
    runtime.queryClient,
  );
  const staticCatalog = enabled ? (query.data ?? EMPTY_CATALOG) : EMPTY_CATALOG;

  const catalog = useMemo(() => {
    if (!enabled) return EMPTY_CATALOG;
    if (live.skills.length > 0) {
      return buildEncyclopediaCatalog(
        live.skills,
        live.categories.length > 0 ? live.categories : staticCatalog.categories,
        staticCatalog.comparisons,
        staticCatalog.stacks,
      );
    }
    return staticCatalog;
  }, [enabled, live, staticCatalog]);

  return {
    catalog,
    ready: enabled && (query.isSuccess || query.isError || live.skills.length > 0),
  };
}
