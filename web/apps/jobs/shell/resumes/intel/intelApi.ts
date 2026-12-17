// Entity-intel types kept for interactive résumé hover popovers.
// In Zero-Crawl Career OS, server-side crawled job-board intel endpoints are
// retired; these functions return null immediately so hover cards render Tech
// Encyclopedia data without firing 404 requests.

interface IntelCompany {
  id: string;
  name: string;
  slug: string;
  logoUrl?: string;
  jobCount: number;
}

interface IntelCoSkill {
  skill: string;
  count: number;
}

export interface IntelCompRange {
  currency: string;
  p25: number | null;
  median: number | null;
  p75: number | null;
  sampleSize: number;
  companyCount: number;
  confidence: string;
}

export interface IntelSampleJob {
  id: string;
  title: string;
  companyName: string;
  companySlug: string;
  companyLogoUrl?: string;
  location: string;
  remote: boolean;
  salaryMin?: number;
  salaryMax?: number;
  salaryCurrency?: string;
  postedAt?: string;
}

export interface SkillIntel {
  skill: string;
  inLexicon: boolean;
  activeJobs: number;
  newJobs30d: number;
  companyCount: number;
  topCompanies: IntelCompany[];
  coSkills: IntelCoSkill[];
  comp: IntelCompRange | null;
  sampleJobs: IntelSampleJob[];
}

export interface TitleIntel {
  title: string;
  role: string;
  roleSource: 'jobs' | 'ml' | '';
  activeJobs: number;
  newJobs30d: number;
  companyCount: number;
  comp: IntelCompRange | null;
  topSkills: IntelCoSkill[];
  sampleJobs: IntelSampleJob[];
}

export interface ResumeIntelBatch {
  generatedAt: string;
  country: string;
  currency: string;
  skills: Record<string, SkillIntel>;
  titles: Record<string, TitleIntel>;
}

export async function getSkillIntel(_skill: string, _country = ''): Promise<SkillIntel | null> {
  return null;
}

export async function getTitleIntel(_title: string, _country = ''): Promise<TitleIntel | null> {
  return null;
}

/** One roundtrip for every entity on a resume; null in zero-crawl mode. */
export async function batchResumeIntel(
  _skills: string[],
  _titles: string[],
  _country = '',
): Promise<ResumeIntelBatch | null> {
  return null;
}
