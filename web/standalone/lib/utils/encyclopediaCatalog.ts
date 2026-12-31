import type {
  TechSkillCategoryDef,
  TechSkillDef,
  TechSkillKind,
  TechSkillRelationKind,
} from '@linearbits/encyclopedia';
import type { TechComparison } from '@linearbits/encyclopedia/comparisons';
import type { ReferenceStack } from '@linearbits/encyclopedia/stacks';
import { lockPaidIncidents } from '@/lib/utils/incidentPlaybooks';

export type {
  ReferenceStack,
  TechComparison,
  TechSkillCategoryDef,
  TechSkillDef,
  TechSkillKind,
  TechSkillRelationKind,
};

export function loadEncyclopediaModules() {
  return Promise.all([
    import('@linearbits/encyclopedia').then((core) => ({
      ...core,
      TECH_SKILLS: core.TECH_SKILLS.map((skill) => lockPaidIncidents(skill)),
    })),
    import('@linearbits/encyclopedia/comparisons'),
    import('@linearbits/encyclopedia/stacks'),
  ]);
}
