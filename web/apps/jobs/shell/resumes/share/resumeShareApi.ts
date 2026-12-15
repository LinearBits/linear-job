import { apiRequestOrThrow, platformFetchResult } from '@jobs/platform/api/platformClient';
import { jobsHref } from '@jobs/jobsPaths';
import type { ResumeMapping, ResumeVariant } from '../data/resumesApi';

/** The owner's view of a résumé's share link. */
export interface ResumeShare {
  enabled: boolean;
  slug?: string;
  path?: string;
  views: number;
  includeVerifiedCredentials?: boolean;
}

interface VerifiedCredentialSummary {
  id: string;
  subjectKind: string;
  subjectId: string;
  title: string;
  contentVersion: string;
  publicSlug: string;
  verifyPath: string;
  issuedAt: string;
}

interface VerifiedResumePortfolio {
  solvedCount: number;
  masteredCount: number;
  bestStreakDays: number;
  credentials: VerifiedCredentialSummary[];
}

export interface SharedResume {
  title: string;
  mapping: ResumeMapping;
  updatedAt: string;
  verifiedPortfolio?: VerifiedResumePortfolio | null;
}

export const TRANSLATE_LANGUAGES = [
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'it', label: 'Italian' },
  { code: 'nl', label: 'Dutch' },
  { code: 'pl', label: 'Polish' },
  { code: 'tr', label: 'Turkish' },
  { code: 'ar', label: 'Arabic' },
  { code: 'hi', label: 'Hindi' },
  { code: 'zh', label: 'Simplified Chinese' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
  { code: 'en', label: 'English' },
] as const;

/** The full address someone else opens; works outside the app's router. */
export function shareUrl(slug: string): string {
  return `${window.location.origin}${jobsHref(`/r/${slug}`)}`;
}

export async function getResumeShare(resumeId: string): Promise<ResumeShare> {
  const res = await apiRequestOrThrow<{ share: ResumeShare }>(
    `/api/resumes/${encodeURIComponent(resumeId)}/share`,
  );
  return res.share;
}

export async function setResumeShare(
  resumeId: string,
  enabled: boolean,
  rotate = false,
  includeVerifiedCredentials?: boolean,
): Promise<ResumeShare> {
  const res = await apiRequestOrThrow<{ share: ResumeShare }>(
    `/api/resumes/${encodeURIComponent(resumeId)}/share`,
    {
      method: 'PUT',
      body: JSON.stringify({
        enabled,
        rotate,
        ...(includeVerifiedCredentials !== undefined ? { includeVerifiedCredentials } : {}),
      }),
    },
  );
  return res.share;
}

export async function translateResume(
  resumeId: string,
  language: string,
): Promise<{ variant: ResumeVariant; language: string }> {
  return apiRequestOrThrow(`/api/resumes/${encodeURIComponent(resumeId)}/translate`, {
    method: 'POST',
    body: JSON.stringify({ language }),
  });
}

/** A shared résumé, or null when the link is off or unknown. */
export async function fetchSharedResume(
  slug: string,
  preview: boolean,
  signal?: AbortSignal,
): Promise<SharedResume | null> {
  const query = preview ? '?preview=1' : '';
  const res = await platformFetchResult<{ resume: SharedResume }>(
    `/api/public/resumes/${encodeURIComponent(slug)}${query}`,
    { auth: false, ...(signal ? { signal } : {}) },
  );
  if (res.ok) return res.data?.resume ?? null;
  if (res.status === 404) return null;
  throw new Error(res.error);
}
