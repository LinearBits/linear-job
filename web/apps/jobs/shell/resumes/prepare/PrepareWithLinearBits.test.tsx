/**
 * @vitest-environment happy-dom
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLiveTechSkills } from '@/content/techSkillsLive';
import type { AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';
import type { ResumeMapping } from '../data/resumesApi';
import { PrepareWithLinearBits, PrepareWithLinearBitsPanel } from './PrepareWithLinearBits';

const gate = vi.hoisted(() => ({ off: new Set<string>() }));
const atsScore = vi.hoisted(() => vi.fn());
const encyclopedia = vi.hoisted(() => ({ on: false }));

vi.mock('@/platform/config/useSiteConfigFeatures', () => ({
  useFeatureGate: () => (flags: readonly string[]) => flags.every((flag) => !gate.off.has(flag)),
  useFeatureFlag: () => encyclopedia.on,
}));
vi.mock('@/platform/api/contentApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/api/contentApi')>()),
  pullTechSkills: vi.fn().mockResolvedValue({ ok: false, status: 503, error: 'off' }),
}));
vi.mock('../data/resumesApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data/resumesApi')>()),
  scoreResumeAgainstJob: atsScore,
}));
vi.mock('./SkillInterviewPrep', () => ({
  SkillInterviewPrep: ({ resumeId }: { resumeId: string }) => (
    <div data-testid="skill-interview-prep" data-resume-id={resumeId} />
  ),
}));

const mapping: ResumeMapping = {
  contact: { name: 'Jordan Rivera', email: '', phone: '', location: '', links: [] },
  summary: 'Backend engineer.',
  skills: [{ name: 'Go', category: 'Languages', tags: [], weight: 1 }],
  experience: [
    {
      company: 'Northwind Payments ()',
      role: 'Senior Software Engineer',
      start: '2021',
      end: 'Present',
      bullets: [],
    },
  ],
  projects: [],
  education: [],
  certifications: [],
};

let runtime: AppRuntime;

function renderPrep(props: Partial<Parameters<typeof PrepareWithLinearBits>[0]> = {}) {
  return render(
    <RuntimeProvider runtime={runtime}>
      <MemoryRouter>
        <PrepareWithLinearBits mapping={mapping} {...props} />
      </MemoryRouter>
    </RuntimeProvider>,
  );
}

describe('PrepareWithLinearBits', () => {
  beforeEach(() => {
    runtime = createTestRuntime();
    vi.clearAllMocks();
    gate.off.clear();
    encyclopedia.on = false;
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    setLiveTechSkills(null, runtime);
  });

  it('starts from the studio’s saved target job when there is one', () => {
    renderPrep({
      initialTarget: { role: 'Staff Engineer', description: 'Kafka and Go at scale' },
    });
    expect((screen.getByLabelText('Target role') as HTMLInputElement).value).toBe('Staff Engineer');
    expect((screen.getByLabelText(/Job description/) as HTMLTextAreaElement).value).toBe(
      'Kafka and Go at scale',
    );
  });

  it('defaults target role to the most recent résumé experience and links to Mock Interviews', () => {
    renderPrep();
    expect((screen.getByLabelText('Target role') as HTMLInputElement).value).toBe(
      'Senior Software Engineer',
    );
    expect(
      screen.getByRole('link', { name: /Practice in Mock Interviews/ }).getAttribute('href'),
    ).toBe('/jobs/pipeline/interviews/mock');
    expect(screen.queryByRole('button', { name: 'Pin to my board' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Scratch/ })).toBeNull();
  });

  it('asks questions on the résumé’s skills while the skill vocabulary is on', () => {
    encyclopedia.on = false;
    const { unmount } = renderPrep({ resumeId: 'r1' });
    expect(screen.queryByTestId('skill-interview-prep')).toBeNull();
    unmount();

    encyclopedia.on = true;
    renderPrep({ resumeId: 'r1' });
    expect(screen.getByTestId('skill-interview-prep').getAttribute('data-resume-id')).toBe('r1');
  });

  it('scores the résumé against a pasted posting on the server and shows review points', async () => {
    vi.useFakeTimers();
    encyclopedia.on = true;
    setLiveTechSkills(
      {
        skills: [
          {
            id: 'kubernetes',
            name: 'Kubernetes',
            kind: 'platform',
            categoryIds: [],
            aliases: ['k8s'],
            summary: 'Container orchestration.',
            reviewPoints: [
              { point: 'Pods vs Deployments', detail: 'Deployments manage ReplicaSets' },
            ],
          },
        ],
        categories: [],
      },
      runtime,
    );
    atsScore.mockResolvedValue({
      ok: true,
      result: {
        score: 72,
        verdict: 'Good fit',
        matchedSkills: ['go', 'kafka'],
        missingSkills: ['kubernetes'],
      },
    });
    renderPrep();
    fireEvent.change(screen.getByLabelText(/Job description/), {
      target: { value: 'Senior Go engineer to build Kafka pipelines on Kubernetes. '.repeat(3) },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });

    expect(atsScore).toHaveBeenCalledWith(
      expect.objectContaining({ jobTitle: 'Senior Software Engineer' }),
    );
    expect(screen.getByText('72/100')).toBeTruthy();
    expect(screen.getByText(/missing kubernetes/)).toBeTruthy();
    expect(screen.getByText('Pods vs Deployments')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Open in encyclopedia/ })).toBeNull();
  });

  it('does not rescore the posting on every edit of the page', async () => {
    vi.useFakeTimers();
    atsScore.mockResolvedValue({
      ok: true,
      result: { score: 72, verdict: 'Good fit', matchedSkills: [], missingSkills: [] },
    });
    const view = render(
      <MemoryRouter>
        <PrepareWithLinearBits mapping={mapping} />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText(/Job description/), {
      target: { value: 'Senior Go engineer to build Kafka pipelines on Kubernetes. '.repeat(3) },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(atsScore).toHaveBeenCalledTimes(1);

    for (const summary of ['A', 'Ab', 'Abc']) {
      view.rerender(
        <MemoryRouter>
          <PrepareWithLinearBits mapping={{ ...mapping }} />
        </MemoryRouter>,
      );
      view.rerender(
        <MemoryRouter>
          <PrepareWithLinearBits mapping={{ ...mapping, summary }} />
        </MemoryRouter>,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
    }
    expect(atsScore).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1300);
    });
    expect(atsScore).toHaveBeenCalledTimes(2);
    expect(atsScore).toHaveBeenLastCalledWith(
      expect.objectContaining({ mapping: expect.objectContaining({ summary: 'Abc' }) }),
    );
  });

  it('renders PrepareWithLinearBitsPanel directly inside Jobs without Learn catalog', () => {
    render(
      <MemoryRouter>
        <PrepareWithLinearBitsPanel mapping={mapping} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { name: 'Interview Prep & Posting Match' })).toBeTruthy();
  });
});
