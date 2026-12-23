/** @vitest-environment happy-dom */
import { renderHook, waitFor } from '@testing-library/react';
import { type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';
import type { ResumeMapping } from '@jobs/shell/resumes/data/resumesApi';
import type { SkillIntel, TitleIntel } from './intelApi';

const mockBatch = vi.hoisted(() => vi.fn());
const mockGetSkill = vi.hoisted(() => vi.fn());
const mockGetTitle = vi.hoisted(() => vi.fn());

vi.mock('./intelApi', async (importOriginal) => {
  const original = await importOriginal<typeof import('./intelApi')>();
  return {
    ...original,
    batchResumeIntel: mockBatch,
    getSkillIntel: mockGetSkill,
    getTitleIntel: mockGetTitle,
  };
});

import { prefetchResumeIntel, resetIntelCache, useSkillIntel, useTitleIntel } from './intelCache';

function skillIntel(skill: string): SkillIntel {
  return {
    skill,
    inLexicon: true,
    activeJobs: 42,
    newJobs30d: 7,
    companyCount: 12,
    topCompanies: [],
    coSkills: [],
    comp: null,
    sampleJobs: [],
  };
}

function titleIntel(title: string): TitleIntel {
  return {
    title,
    role: 'backend',
    roleSource: 'jobs',
    activeJobs: 5,
    newJobs30d: 1,
    companyCount: 4,
    comp: null,
    topSkills: [],
    sampleJobs: [],
  };
}

function mapping(): ResumeMapping {
  return {
    contact: { name: 'A', email: '', phone: '', location: '', links: [] },
    summary: 'Shipped Docker pipelines',
    skills: [{ name: 'React', category: 'Frontend', tags: [], weight: 3 }],
    experience: [
      { company: 'Acme', role: 'Backend Engineer', start: '2020', end: '', bullets: [] },
    ],
    projects: [],
    education: [],
    certifications: [],
  };
}

let runtime = createTestRuntime();
const wrapper = ({ children }: { children: ReactNode }) => (
  <RuntimeProvider runtime={runtime}>{children}</RuntimeProvider>
);

beforeEach(() => {
  runtime = createTestRuntime();
  resetIntelCache(runtime);
  vi.clearAllMocks();
});

afterEach(() => {
  runtime.dispose();
});

describe('prefetchResumeIntel', () => {
  it('seeds skills and titles from one batch call', async () => {
    mockBatch.mockResolvedValue({
      generatedAt: '',
      country: '',
      currency: 'USD',
      skills: { React: skillIntel('react'), Docker: skillIntel('docker') },
      titles: { 'Backend Engineer': titleIntel('backend engineer') },
    });

    prefetchResumeIntel(mapping(), '', runtime);
    expect(mockBatch).toHaveBeenCalledWith(['React', 'Docker'], ['Backend Engineer'], '');

    const skill = renderHook(() => useSkillIntel('React'), { wrapper });
    const title = renderHook(() => useTitleIntel('Backend Engineer'), { wrapper });
    await waitFor(() => expect(skill.result.current.status).toBe('ready'));
    await waitFor(() => expect(title.result.current.status).toBe('ready'));
    expect(mockGetSkill).not.toHaveBeenCalled();
  });

  it('no-ops when the entity set has not changed', () => {
    mockBatch.mockResolvedValue(null);
    const m = mapping();
    prefetchResumeIntel(m, '', runtime);
    prefetchResumeIntel(m, '', runtime);
    expect(mockBatch).toHaveBeenCalledTimes(1);
  });

  it('re-batches the same entity set after a failed batch', async () => {
    let resolveBatch!: (value: null) => void;
    mockBatch.mockReturnValueOnce(new Promise<null>((r) => (resolveBatch = r)));
    const m = mapping();

    prefetchResumeIntel(m, '', runtime);
    expect(mockBatch).toHaveBeenCalledTimes(1);

    resolveBatch(null);
    await Promise.resolve();
    await Promise.resolve();

    mockBatch.mockResolvedValue({
      generatedAt: '',
      country: '',
      currency: 'USD',
      skills: { React: skillIntel('react'), Docker: skillIntel('docker') },
      titles: { 'Backend Engineer': titleIntel('backend engineer') },
    });
    prefetchResumeIntel(m, '', runtime);
    expect(mockBatch).toHaveBeenCalledTimes(2);

    const skill = renderHook(() => useSkillIntel('React'), { wrapper });
    await waitFor(() => expect(skill.result.current.status).toBe('ready'));
    expect(mockGetSkill).not.toHaveBeenCalled();
  });

  it('falls back to lazy per-entity GETs when the batch fails', async () => {
    mockBatch.mockResolvedValue(null);
    mockGetSkill.mockResolvedValue(skillIntel('react'));

    prefetchResumeIntel(mapping(), '', runtime);
    await waitFor(() => expect(mockBatch).toHaveBeenCalled());

    const { result } = renderHook(() => useSkillIntel('React'), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(mockGetSkill).toHaveBeenCalledWith('React', '');
  });
});

describe('useSkillIntel', () => {
  it('dedupes concurrent lazy fetches for the same key', async () => {
    let resolve!: (v: SkillIntel) => void;
    mockGetSkill.mockReturnValue(new Promise<SkillIntel>((r) => (resolve = r)));

    const a = renderHook(() => useSkillIntel('Go'), { wrapper });
    const b = renderHook(() => useSkillIntel('go'), { wrapper });
    expect(a.result.current.status).toBe('loading');
    resolve(skillIntel('go'));
    await waitFor(() => expect(a.result.current.status).toBe('ready'));
    await waitFor(() => expect(b.result.current.status).toBe('ready'));
    expect(mockGetSkill).toHaveBeenCalledTimes(1);
  });

  it('marks a failed single fetch sticky-unavailable', async () => {
    mockGetSkill.mockResolvedValue(null);
    const first = renderHook(() => useSkillIntel('Rust'), { wrapper });
    await waitFor(() => expect(first.result.current.status).toBe('unavailable'));
    first.unmount();

    const second = renderHook(() => useSkillIntel('Rust'), { wrapper });
    expect(second.result.current.status).toBe('unavailable');
    expect(mockGetSkill).toHaveBeenCalledTimes(1);
  });

  it('partitions the cache by country', async () => {
    mockGetSkill.mockResolvedValue(skillIntel('react'));
    const global = renderHook(() => useSkillIntel('React', ''), { wrapper });
    const us = renderHook(() => useSkillIntel('React', 'United States'), { wrapper });
    await waitFor(() => expect(global.result.current.status).toBe('ready'));
    await waitFor(() => expect(us.result.current.status).toBe('ready'));
    expect(mockGetSkill).toHaveBeenCalledTimes(2);
  });
});
