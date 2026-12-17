import { useEffect, useState } from 'react';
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

let cachedCatalog: EncyclopediaCatalog | null = null;
let inflightCatalog: Promise<EncyclopediaCatalog> | null = null;

export function loadEncyclopediaCatalog(): Promise<EncyclopediaCatalog> {
  if (cachedCatalog) return Promise.resolve(cachedCatalog);
  if (inflightCatalog) return inflightCatalog;
  inflightCatalog = loadEncyclopediaModules()
    .then(([core, comp, stacks]) => {
      cachedCatalog = buildEncyclopediaCatalog(
        core.TECH_SKILLS,
        core.TECH_SKILL_CATEGORIES,
        comp.TECH_COMPARISONS,
        stacks.REFERENCE_STACKS,
      );
      return cachedCatalog;
    })
    .catch(() => EMPTY_CATALOG)
    .finally(() => {
      inflightCatalog = null;
    });
  return inflightCatalog;
}

/** Lazy-loads the 160-entry Tech Encyclopedia catalog, comparisons, and reference stacks once. */
export function useEncyclopediaCatalog(enabled = true): {
  catalog: EncyclopediaCatalog;
  ready: boolean;
} {
  const [catalog, setCatalog] = useState<EncyclopediaCatalog>(() =>
    enabled && cachedCatalog ? cachedCatalog : EMPTY_CATALOG,
  );
  const [ready, setReady] = useState(() => Boolean(enabled && cachedCatalog));

  useEffect(() => {
    if (!enabled) return;
    if (cachedCatalog) {
      setCatalog(cachedCatalog);
      setReady(true);
      return;
    }
    let alive = true;
    void loadEncyclopediaCatalog().then((loaded) => {
      if (!alive) return;
      setCatalog(loaded);
      setReady(true);
    });
    return () => {
      alive = false;
    };
  }, [enabled]);

  return { catalog, ready };
}
