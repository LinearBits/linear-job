// Clients for the public entity-intel endpoints backing the interactive
// resume preview's hover popovers. Null on any failure — the cards degrade
// to what the résumé and the Tech Encyclopedia already say instead of erroring.

import { platformFetch } from '@jobs/platform/api/platformClient';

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

interface SkillIntelEnvelope {
  generatedAt: string;
  country: string;
  currency: string;
  intel: SkillIntel;
}

interface TitleIntelEnvelope {
  generatedAt: string;
  country: string;
  currency: string;
  intel: TitleIntel;
}

export interface ResumeIntelBatch {
  generatedAt: string;
  country: string;
  currency: string;
  skills: Record<string, SkillIntel>;
  titles: Record<string, TitleIntel>;
}

export async function getSkillIntel(skill: string, country = ''): Promise<SkillIntel | null> {
  const s = skill.trim();
  if (!s) return null;
  const params = new URLSearchParams({ skill: s });
  if (country) params.set('country', country);
  const res = await platformFetch<SkillIntelEnvelope>(`/api/jobs/skill-intel?${params}`);
  return res?.intel ?? null;
}

export async function getTitleIntel(title: string, country = ''): Promise<TitleIntel | null> {
  const t = title.trim();
  if (!t) return null;
  const params = new URLSearchParams({ title: t });
  if (country) params.set('country', country);
  const res = await platformFetch<TitleIntelEnvelope>(`/api/jobs/title-intel?${params}`);
  return res?.intel ?? null;
}

/** One roundtrip for every entity on a resume; maps are keyed by the raw request strings. */
export async function batchResumeIntel(
  skills: string[],
  titles: string[],
  country = '',
): Promise<ResumeIntelBatch | null> {
  if (skills.length === 0 && titles.length === 0) return null;
  return platformFetch<ResumeIntelBatch>('/api/jobs/resume-intel', {
    method: 'POST',
    body: JSON.stringify({ skills, titles, country }),
  });
}
