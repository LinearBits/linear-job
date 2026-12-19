import { useEffect, useMemo, useState } from 'react';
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

let cachedStaticCatalog: EncyclopediaCatalog | null = null;
let cachedLiveGenerationKey = '';
let cachedLiveCatalog: EncyclopediaCatalog | null = null;
let inflightCatalog: Promise<EncyclopediaCatalog> | null = null;

function mergeWithLive(fallback: EncyclopediaCatalog): EncyclopediaCatalog {
  const liveSkills = getLiveTechSkills();
  if (liveSkills.length === 0) return fallback;
  const liveCategories = getLiveTechSkillCategories();
  const key = `${liveSkills.length}:${liveCategories.length}:${liveSkills[0]?.id ?? ''}:${liveSkills.at(-1)?.id ?? ''}`;
  if (cachedLiveCatalog && cachedLiveGenerationKey === key) return cachedLiveCatalog;
  cachedLiveCatalog = buildEncyclopediaCatalog(
    liveSkills,
    liveCategories.length > 0 ? liveCategories : fallback.categories,
    fallback.comparisons,
    fallback.stacks,
  );
  cachedLiveGenerationKey = key;
  return cachedLiveCatalog;
}

export function loadEncyclopediaCatalog(): Promise<EncyclopediaCatalog> {
  if (cachedStaticCatalog) return Promise.resolve(mergeWithLive(cachedStaticCatalog));
  if (inflightCatalog) return inflightCatalog;
  inflightCatalog = loadEncyclopediaModules()
    .then(([core, comp, stacks]) => {
      cachedStaticCatalog = buildEncyclopediaCatalog(
        core.TECH_SKILLS,
        core.TECH_SKILL_CATEGORIES,
        comp.TECH_COMPARISONS,
        stacks.REFERENCE_STACKS,
      );
      return mergeWithLive(cachedStaticCatalog);
    })
    .catch(() => {
      const liveSkills = getLiveTechSkills();
      if (liveSkills.length > 0) {
        return buildEncyclopediaCatalog(liveSkills, getLiveTechSkillCategories(), [], []);
      }
      return EMPTY_CATALOG;
    })
    .finally(() => {
      inflightCatalog = null;
    });
  return inflightCatalog;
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
  const live = useLiveTechSkills();
  const [staticCatalog, setStaticCatalog] = useState<EncyclopediaCatalog>(() =>
    enabled && cachedStaticCatalog ? cachedStaticCatalog : EMPTY_CATALOG,
  );
  const [ready, setReady] = useState(() => Boolean(enabled && cachedStaticCatalog));

  useEffect(() => {
    if (!enabled) return;
    if (cachedStaticCatalog) {
      setStaticCatalog(cachedStaticCatalog);
      setReady(true);
      return;
    }
    let alive = true;
    void loadEncyclopediaCatalog().then(() => {
      if (!alive) return;
      setStaticCatalog(cachedStaticCatalog ?? EMPTY_CATALOG);
      setReady(true);
    });
    return () => {
      alive = false;
    };
  }, [enabled]);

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

  return { catalog, ready: ready || (enabled && live.skills.length > 0) };
}
