import { pullTechSkills, type ApiTechSkillCatalog } from '../contentApi';
import { accountQuery, platformData, type AccountQuery } from '../query/accountQuery';

export const techSkillsQuery: AccountQuery<ApiTechSkillCatalog> = accountQuery(
  ['learning', 'tech-skills'],
  async () => {
    const data = await platformData(pullTechSkills());
    if (!data || !Array.isArray(data.skills)) throw new Error('Empty tech skills response');
    return data;
  },
  { staleTime: Infinity },
);
