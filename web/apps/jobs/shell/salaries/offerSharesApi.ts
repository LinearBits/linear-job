import { apiRequest } from '@jobs/platform/api/platformClient';

export interface OfferShareRecord {
  id: string;
  slug: string;
  title: string;
  snapshot: Record<string, unknown>;
  viewCount: number;
  expiresAt: string;
  revokedAt?: string;
  createdAt: string;
}

export interface PublicOfferSharePayload {
  title: string;
  snapshot: Record<string, unknown>;
  expiresAt: string;
  createdAt: string;
}

export async function listOfferShares(): Promise<OfferShareRecord[]> {
  const res = await apiRequest<{ shares?: OfferShareRecord[] }>('/api/jobs/offer-shares');
  if (!res.ok) throw new Error(res.error || 'Could not load share links.');
  return res.data?.shares ?? [];
}

export async function createOfferShare(input: {
  title: string;
  expiresInDays: number;
  snapshot: Record<string, unknown>;
}): Promise<OfferShareRecord> {
  const res = await apiRequest<{ share: OfferShareRecord }>('/api/jobs/offer-shares', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  if (!res.ok || !res.data?.share) {
    throw new Error((!res.ok && res.error) || 'Could not create share link.');
  }
  return res.data.share;
}

export async function revokeOfferShare(id: string): Promise<void> {
  const res = await apiRequest<null>(`/api/jobs/offer-shares/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok && res.status !== 404) {
    throw new Error(res.error || 'Could not revoke share link.');
  }
}

export async function fetchPublicOfferShare(slug: string): Promise<PublicOfferSharePayload | null> {
  const res = await apiRequest<PublicOfferSharePayload>(
    `/api/public/offer-shares/${encodeURIComponent(slug)}`,
    { auth: false },
  );
  if (!res.ok && res.status === 404) return null;
  if (!res.ok) throw new Error(res.error || 'Could not load offer snapshot.');
  return res.data;
}
