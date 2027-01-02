import { useEffect } from 'react';
import {
  getLiveTechSkills,
  setLiveTechSkills,
  useLiveTechSkills,
} from '../../content/techSkillsLive';
import type {
  TechSkillDef,
  TechSkillKind,
  TechSkillRelationKind,
} from '../../content/techSkills.data';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import type { ApiTechSkillCatalog } from '@/platform/api/contentApi';
import { techSkillsQuery } from '@/platform/api/queries/techSkillsQueries';
import { useAccountQuery } from '@/platform/api/query/accountQuery';
import { useFeatureFlag } from '@/platform/config/useSiteConfigFeatures';
import { skillVocabularyVersion } from './vocabulary';

function toTechSkillDef(skill: ApiTechSkillCatalog['skills'][number]): TechSkillDef {
  return {
    ...skill,
    kind: (skill.kind || 'skill') as TechSkillKind,
    categoryIds: skill.categoryIds ?? [],
    aliases: skill.aliases ?? [],
    related: (skill.related ?? []).map((r) => ({
      toId: r.toId,
      kind: r.kind as TechSkillRelationKind,
    })),
  };
}

/**
 * Subscribes to the skill vocabulary and, while the encyclopedia is on, loads
 * it once `wanted` (the API refuses every read while it is off). Returns a
 * version to key memos on, which bumps when the encyclopedia's entries land,
 * and whether the encyclopedia is open.
 */
export function useSkillVocabulary(wanted = true): { version: number; encyclopediaOn: boolean } {
  const runtime = useAppRuntime();
  const encyclopediaOn = useFeatureFlag('tech');
  const { skills } = useLiveTechSkills();
  const { data } = useAccountQuery(techSkillsQuery, {
    enabled: encyclopediaOn && wanted && skills.length === 0,
  });
  useEffect(() => {
    if (!data || getLiveTechSkills(runtime).length > 0) return;
    setLiveTechSkills(
      {
        skills: data.skills.map(toTechSkillDef),
        categories: (data.categories ?? []).map((c) => ({
          id: c.id,
          title: c.title,
          summary: c.summary ?? '',
          icon: c.icon ?? '',
        })),
      },
      runtime,
    );
  }, [data, runtime]);
  return { version: skillVocabularyVersion(runtime), encyclopediaOn };
}
