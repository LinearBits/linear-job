import { platformAuthRequest, platformFetchStatus } from '@linearbits/shared/api/client';

export type CompanyDiscovery = {
  id: string;
  company: string;
  websiteUrl: string;
  boardId: string;
  state: 'queued' | 'running' | 'watching' | 'needs_website' | 'retry' | 'paused' | 'unsupported';
  detail: string;
  attempts: number;
  applications: number;
  sources?: string[];
  observations?: { source: string; sampleUrl: string; lastSeenAt: string }[];
  nextAttemptAt: string;
  lastCheckedAt: string | null;
  leaseUntil?: string;
};

export function listCompanyDiscovery(q: string, offset = 0) {
  return platformFetchStatus<{ items: CompanyDiscovery[]; total?: number }>(
    `/api/jobs/admin/company-discovery?q=${encodeURIComponent(q)}&offset=${offset}`,
  );
}

export function updateCompanyDiscovery(id: string, action: 'retry' | 'pause', websiteUrl = '') {
  return platformAuthRequest<{ ok: boolean }>(`/api/jobs/admin/company-discovery/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ action, websiteUrl }),
  });
}
