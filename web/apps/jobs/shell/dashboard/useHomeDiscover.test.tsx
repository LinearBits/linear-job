/**
 * @vitest-environment happy-dom
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Application, JobSummary } from '@jobs/lib/types/jobTypes';
import type { DirectoryCompany } from '@jobs/shell/companies/companyDirectoryApi';

const auth = vi.hoisted(() => ({
  loading: false,
  isAnonymous: false,
  impersonating: false,
}));

vi.mock('@/platform/session/authContext', () => ({
  useAuth: () => ({
    configured: true,
    loading: auth.loading,
    userId: auth.isAnonymous ? null : 'u1',
    isAnonymous: auth.isAnonymous,
    impersonating: auth.impersonating,
  }),
}));
vi.mock('@jobs/hooks/useJobsPrivateSurface', () => ({
  useJobsPrivateSurface: () => ({ hidden: auth.impersonating }),
}));
vi.mock('@/lib/analytics/track', () => ({ track: vi.fn() }));
vi.mock('@jobs/shell/jobs/data/jobsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/jobs/data/jobsApi')>()),
  createApplication: vi.fn(),
  getJobStats: vi.fn(),
  listApplicationsForJobs: vi.fn(),
  listJobs: vi.fn(),
  matchJobs: vi.fn(),
}));
vi.mock('@jobs/shell/companies/companyDirectoryApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/companies/companyDirectoryApi')>()),
  getCompanyDirectory: vi.fn(),
}));
vi.mock('@jobs/store/guestPersistence', () => ({
  createGuestApplication: vi.fn(),
  listGuestApplicationsAsApi: vi.fn(() => []),
}));

import {
  createApplication,
  getJobStats,
  listApplicationsForJobs,
  listJobs,
  matchJobs,
} from '@jobs/shell/jobs/data/jobsApi';
import { getCompanyDirectory } from '@jobs/shell/companies/companyDirectoryApi';
import { createGuestApplication, listGuestApplicationsAsApi } from '@jobs/store/guestPersistence';
import { useHomeDiscover, distinctRoles } from './useHomeDiscover';

const role = (id: string) => ({ id, title: `Role ${id}`, companyName: 'Acme' }) as JobSummary;
const company = (name: string): DirectoryCompany => ({
  id: name,
  slug: name.toLowerCase(),
  name,
  logoUrl: '',
  openRoles: 3,
  newRoles7d: 0,
  topRoles: [],
  remoteShare: 0,
  hasProfile: false,
});

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  auth.loading = false;
  auth.isAnonymous = false;
  auth.impersonating = false;
  vi.mocked(getJobStats).mockResolvedValue(null);
  vi.mocked(listJobs).mockResolvedValue({
    jobs: [role('j1'), role('j2')],
    total: 2,
    limit: 6,
    offset: 0,
  });
  vi.mocked(getCompanyDirectory).mockResolvedValue({ ok: true, companies: [], total: 0 });
  vi.mocked(listApplicationsForJobs).mockResolvedValue([]);
  vi.mocked(matchJobs).mockResolvedValue({});
  vi.mocked(createApplication).mockResolvedValue({
    ok: true,
    data: { id: 'a1', jobId: 'j2' } as Application,
    created: true,
  });
});

async function ready() {
  const hook = renderHook(
    (props: Parameters<typeof useHomeDiscover>[0]) => useHomeDiscover(props),
    {
      initialProps: {},
    },
  );
  await waitFor(() => expect(hook.result.current.newest.status).toBe('ready'));
  return hook;
}

describe('useHomeDiscover', () => {
  it('drops companies the seeker hid and still fills the row', async () => {
    localStorage.setItem(
      'linearbits:jobs:ui-prefs:v1',
      JSON.stringify({ hiddenCompanies: ['globex'] }),
    );
    const names = ['A', 'Globex', 'C', 'D', 'E', 'F', 'G', 'H', 'I'];
    vi.mocked(getCompanyDirectory).mockResolvedValue({
      ok: true,
      companies: names.map(company),
      total: 40,
    });
    const { result } = await ready();
    await waitFor(() => expect(result.current.companies.status).toBe('ready'));
    expect(vi.mocked(getCompanyDirectory).mock.calls[0]![0].limit).toBe(9);
    const companies = result.current.companies;
    if (companies.status !== 'ready') throw new Error('not ready');
    expect(companies.data.items.map((item) => item.name)).toEqual([
      'A',
      'C',
      'D',
      'E',
      'F',
      'G',
      'H',
      'I',
    ]);
  });

  it('excludes the newest hidden companies when there are more than the server reads', async () => {
    const hidden = Array.from({ length: 60 }, (_, i) => `company ${i}`);
    localStorage.setItem(
      'linearbits:jobs:ui-prefs:v1',
      JSON.stringify({ hiddenCompanies: hidden }),
    );
    await ready();
    const excluded = vi.mocked(listJobs).mock.calls.at(-1)![0]?.excludedCompanies ?? [];
    expect(excluded).toHaveLength(50);
    expect(excluded.at(-1)).toBe('company 59');
    expect(excluded).not.toContain('company 0');
  });

  it('saves to the account, and a late tracker read never un-saves a role', async () => {
    let resolveRead: (apps: Application[]) => void = () => {};
    vi.mocked(listApplicationsForJobs).mockReturnValue(
      new Promise((resolve) => {
        resolveRead = resolve;
      }),
    );
    const onSaved = vi.fn();
    const hook = renderHook(() => useHomeDiscover({ onSaved }));
    await waitFor(() => expect(hook.result.current.newest.status).toBe('ready'));
    await act(async () => {
      expect(await hook.result.current.saveRole!(role('j2'))).toBeNull();
    });
    expect(createApplication).toHaveBeenCalledWith('j2');
    expect(createGuestApplication).not.toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledOnce();
    await act(async () => {
      resolveRead([{ jobId: 'j1' } as Application]);
    });
    expect([...hook.result.current.savedJobIds].sort()).toEqual(['j1', 'j2']);
  });

  it('reports a failed account save and leaves the role unsaved', async () => {
    vi.mocked(createApplication).mockResolvedValue({ ok: false, status: 500, error: 'Nope' });
    const { result } = await ready();
    await act(async () => {
      expect(await result.current.saveRole!(role('j2'))).toBe('Nope');
    });
    expect(result.current.savedJobIds.has('j2')).toBe(false);
  });

  it('keeps a visitor’s saves on the device', async () => {
    auth.isAnonymous = true;
    vi.mocked(listGuestApplicationsAsApi).mockReturnValue([{ jobId: 'j1' } as Application]);
    const { result } = await ready();
    await waitFor(() => expect(result.current.savedJobIds.has('j1')).toBe(true));
    expect(listApplicationsForJobs).not.toHaveBeenCalled();
    await act(async () => {
      await result.current.saveRole!(role('j2'));
    });
    expect(createGuestApplication).toHaveBeenCalledWith(role('j2'));
    expect(createApplication).not.toHaveBeenCalled();
    expect(result.current.savedJobIds.has('j2')).toBe(true);
  });

  it('offers no Save while the session is loading or an admin views a member', async () => {
    auth.loading = true;
    const loading = await ready();
    expect(loading.result.current.saveRole).toBeNull();
    expect(listApplicationsForJobs).not.toHaveBeenCalled();
    loading.unmount();

    auth.loading = false;
    auth.impersonating = true;
    const viewing = await ready();
    expect(viewing.result.current.saveRole).toBeNull();
    expect(viewing.result.current.savedJobIds.size).toBe(0);
    expect(listApplicationsForJobs).not.toHaveBeenCalled();
  });

  it('scores the newest roles only against a résumé', async () => {
    vi.mocked(matchJobs).mockResolvedValue({
      j1: { score: 80.6, matchedSkills: [] } as never,
    });
    const hook = await ready();
    expect(matchJobs).not.toHaveBeenCalled();
    hook.rerender({ resumeId: 'r1' });
    await waitFor(() => expect(hook.result.current.matches).toEqual({ j1: 81 }));
    expect(matchJobs).toHaveBeenCalledWith('r1', ['j1', 'j2']);
  });
});

describe('distinctRoles', () => {
  it('folds the same title at the same employer into one tile and keeps the limit', () => {
    const role = (id: string, title: string, companySlug: string) =>
      ({ id, title, companySlug, companyName: companySlug }) as JobSummary;
    const out = distinctRoles(
      [
        role('a', 'Manager, ML Engineering', 'affirm'),
        role('b', 'Manager,  ML engineering', 'affirm'),
        role('c', 'Manager, ML Engineering', 'stripe'),
        role('d', 'Sales Specialist', 'servicenow'),
      ],
      2,
    );
    expect(out.map((job) => job.id)).toEqual(['a', 'c']);
  });
});
