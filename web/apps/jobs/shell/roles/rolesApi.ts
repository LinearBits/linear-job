import { apiRequestOrThrow } from '@jobs/platform/api/platformClient';
import type { LocationPref } from '@jobs/lib/types/jobTypes';

interface RoleTargeting {
  titles: string[];
  locations: string[];
  remotePref: string;
  matchFloor: number;
  experienceLevels: string[];
  jobTypes: string[];
  contractTypes?: string[];
  industries: string[];
  locationPrefs: LocationPref[];
  radiusKm: number | null;
  minSalary: number | null;
  minHourlyRate?: number | null;
  salaryCurrency: string;
}

export interface SearchRole {
  id: string;
  name: string;
  resumeId?: string;
  isDefault: boolean;
  paused: boolean;
  position: number;
  targeting: RoleTargeting;
  applicationCount: number;
  createdAt: string;
}

/** What a new role can copy from an existing one. */
export const ROLE_COPY_PARTS = [
  { id: 'places', label: 'Places and work modes' },
  { id: 'pay', label: 'Minimum salary' },
  { id: 'levels', label: 'Experience levels' },
  { id: 'types', label: 'Job types' },
  { id: 'industries', label: 'Industries' },
  { id: 'floor', label: 'Match floor' },
  { id: 'resume', label: 'Résumé' },
] as const;

export interface NewRoleInput {
  name: string;
  titles?: string[];
  jobTypes?: string[];
  contractTypes?: string[];
  remotePref?: string;
  minSalary?: number | null;
  minHourlyRate?: number | null;
  resumeId?: string;
  copyFrom?: string;
  copy?: string[];
}

export async function listRoles(
  signal?: AbortSignal,
): Promise<{ roles: SearchRole[]; limit: number }> {
  const res = await apiRequestOrThrow<{ roles: SearchRole[]; limit: number }>(
    '/api/jobs/roles',
    signal ? { signal } : {},
  );
  return { roles: res?.roles ?? [], limit: res?.limit ?? 5 };
}

export async function createRole(input: NewRoleInput): Promise<SearchRole> {
  const res = await apiRequestOrThrow<{ role: SearchRole }>('/api/jobs/roles', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return res.role;
}

export async function updateRole(
  id: string,
  patch: { name?: string; resumeId?: string; paused?: boolean },
): Promise<SearchRole> {
  const res = await apiRequestOrThrow<{ role: SearchRole }>(
    `/api/jobs/roles/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    },
  );
  return res.role;
}

export async function deleteRole(id: string): Promise<void> {
  await apiRequestOrThrow(`/api/jobs/roles/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
