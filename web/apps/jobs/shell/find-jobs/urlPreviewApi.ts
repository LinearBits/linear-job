import { apiRequest, type ApiResult } from '@jobs/platform/api/platformClient';

export interface UrlJobPreview {
  url: string;
  canonicalUrl?: string;
  source: 'jsonld' | 'meta';
  title?: string;
  company?: string;
  location?: string;
  workMode?: string;
  employmentType?: string;
  salaryMin?: number;
  salaryMax?: number;
  salaryCurrency?: string;
  postedAt?: string;
  descriptionExcerpt?: string;
}

/** Fetches SSRF-hardened JSON-LD/OpenGraph metadata for one pasted job URL. */
export async function fetchJobUrlPreview(url: string): Promise<ApiResult<UrlJobPreview>> {
  const res = await apiRequest<UrlJobPreview>('/api/jobs/url-preview', {
    method: 'POST',
    body: JSON.stringify({ url }),
  });
  if (!res.ok) return res;
  if (!res.data) {
    return { ok: false, status: 502, error: 'The link preview came back empty.' };
  }
  return { ok: true, data: res.data };
}
