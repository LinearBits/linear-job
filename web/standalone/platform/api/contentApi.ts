import type { ApiTechSkillCatalog } from './techSkillsApiTypes';
import { platformFetchResult, type PlatformResult } from './platformClient';

export type { ApiTechSkillCatalog } from './techSkillsApiTypes';

export function pullTechSkills(signal?: AbortSignal): Promise<PlatformResult<ApiTechSkillCatalog>> {
  return platformFetchResult<ApiTechSkillCatalog>('/api/tech-skills', {
    ...(signal ? { signal } : {}),
  });
}
