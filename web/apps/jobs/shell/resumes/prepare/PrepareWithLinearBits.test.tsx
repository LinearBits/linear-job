/**
 * @vitest-environment happy-dom
 */
import type { ReactNode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLiveTechSkills } from '@/content/techSkillsLive';
import type { Item } from '@/content/types';
import type { ResumeMapping } from '../data/resumesApi';
import { PrepareWithLinearBits, PrepareWithLinearBitsPanel } from './PrepareWithLinearBits';

const nav = vi.hoisted(() => ({ openProblem: vi.fn(), navigateToAppUrl: vi.fn() }));
const auth = vi.hoisted(() => ({ userId: 'user-1', isAnonymous: false }));
const gate = vi.hoisted(() => ({ off: new Set<string>() }));
const plan = vi.hoisted(() => ({ locked: false, prompt: vi.fn(), planName: 'Pro' }));
const bridge = vi.hoisted(() => ({
  planPractice: vi.fn(),
  pinPracticeToBoard: vi.fn(),
  saveQuestionsToScratch: vi.fn(),
  seedMockInterview: vi.fn(),
}));
const promptSignIn = vi.hoisted(() => vi.fn());
const trackEvent = vi.hoisted(() => vi.fn());
const atsScore = vi.hoisted(() => vi.fn());
const encyclopedia = vi.hoisted(() => ({ on: false }));

vi.mock('@/store/workspace', () => ({
  useWorkspaceNavigation: () => nav,
  useOptionalWorkspaceNavigation: () => nav,
}));
vi.mock('@/platform/session/authContext', () => ({ useAuth: () => auth }));
vi.mock('@/shell/auth/authEvents', () => ({ promptSignIn }));
vi.mock('@/content/catalogStore', () => ({ useLiveCatalog: () => ({ items: catalogItems }) }));
vi.mock('@/platform/config/useSiteConfigFeatures', () => ({
  useFeatureGate: () => (flags: readonly string[]) => flags.every((flag) => !gate.off.has(flag)),
  useFeatureFlag: () => encyclopedia.on,
}));
vi.mock('@/lib/analytics/track', () => ({ track: trackEvent }));
vi.mock('@/platform/api/contentApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/api/contentApi')>()),
  pullTechSkills: vi.fn().mockResolvedValue({ ok: false, status: 503, error: 'off' }),
}));
vi.mock('../data/resumesApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data/resumesApi')>()),
  scoreResumeAgainstJob: atsScore,
}));
vi.mock('@/surfaces/learning/learn/premium/featurePlanAccess', () => ({
  useFeaturePlanPrompt: () => plan,
}));
vi.mock('./prepareBridge', () => bridge);
vi.mock('./SkillInterviewPrep', () => ({
  SkillInterviewPrep: ({ resumeId }: { resumeId: string }) => (
    <div data-testid="skill-interview-prep" data-resume-id={resumeId} />
  ),
}));
vi.mock('@/surfaces/learning/content/CatalogProvider', () => ({
  CatalogProvider: ({ children }: { children: ReactNode }) => children,
}));

const catalogItems = [
  { id: 'course-schedule', title: 'Course Schedule', kind: 'problem', difficulty: 'medium' },
  { id: 'graphs-reading', title: 'Graphs, gently', kind: 'reading' },
] as unknown as Item[];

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

describe('PrepareWithLinearBits', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.userId = 'user-1';
    auth.isAnonymous = false;
    gate.off.clear();
    plan.locked = false;
    bridge.planPractice.mockReturnValue({
      demonstratedSkills: ['Go'],
      gapSkills: ['Graphs', 'System Design'],
      recommendedItems: catalogItems,
    });
    bridge.pinPracticeToBoard.mockReturnValue('opening');
    encyclopedia.on = false;
  });

  afterEach(() => {
    vi.useRealTimers();
    setLiveTechSkills(null);
  });

  it('starts from the studio’s saved target job when there is one', () => {
    render(
      <PrepareWithLinearBits
        mapping={mapping}
        initialTarget={{ role: 'Staff Engineer', description: 'Kafka and Go at scale' }}
      />,
    );
    expect((screen.getByLabelText('Target role') as HTMLInputElement).value).toBe('Staff Engineer');
    const [, target] = bridge.planPractice.mock.calls.at(-1)!;
    expect(target).toEqual({ role: 'Staff Engineer', jobDescription: 'Kafka and Go at scale' });
  });

  it('plans from the adapted résumé and the most recent role', () => {
    render(<PrepareWithLinearBits mapping={mapping} />);

    expect((screen.getByLabelText('Target role') as HTMLInputElement).value).toBe(
      'Senior Software Engineer',
    );
    const [learnResume, target, items] = bridge.planPractice.mock.calls.at(-1)!;
    expect(learnResume).toMatchObject({ skills: ['Go'], headline: 'Senior Software Engineer' });
    expect(learnResume.experience[0].company).toBe('Northwind Payments');
    expect(target).toEqual({ role: 'Senior Software Engineer', jobDescription: '' });
    expect(items).toBe(catalogItems);
    expect(screen.getByRole('list', { name: 'Skills to strengthen' }).textContent).toContain(
      'System Design',
    );
  });

  it('opens a recommended problem in Learn', () => {
    render(<PrepareWithLinearBits mapping={mapping} />);

    fireEvent.click(screen.getByRole('button', { name: /Course Schedule/ }));
    expect(nav.openProblem).toHaveBeenCalledWith('course-schedule');
  });

  it('pins the plan to the board and links to it', () => {
    render(<PrepareWithLinearBits mapping={mapping} />);

    fireEvent.click(screen.getByRole('button', { name: 'Pin to my board' }));

    expect(bridge.pinPracticeToBoard).toHaveBeenCalledWith(catalogItems);
    expect(screen.getByText(/Pinned 2 practice problems to your board/)).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Open board' }));
    expect(nav.navigateToAppUrl).toHaveBeenCalledWith('/interview?view=ideas');
  });

  it('saves interview questions to Scratch for the typed target', () => {
    render(<PrepareWithLinearBits mapping={mapping} />);
    fireEvent.change(screen.getByLabelText('Target role'), {
      target: { value: 'Staff Engineer' },
    });
    fireEvent.change(screen.getByLabelText(/Job description/), {
      target: { value: 'Kafka at scale' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Save interview questions to Scratch' }));

    expect(bridge.saveQuestionsToScratch).toHaveBeenCalledWith(
      expect.objectContaining({ headline: 'Senior Software Engineer' }),
      { role: 'Staff Engineer', jobDescription: 'Kafka at scale' },
    );
    expect(screen.getByRole('link', { name: 'Open Scratch' }).getAttribute('href')).toBe(
      '/learn/scratch',
    );
  });

  it('seeds a mock interview for the signed-in learner and opens the prep room', () => {
    render(<PrepareWithLinearBits mapping={mapping} />);

    fireEvent.click(screen.getByRole('button', { name: 'Mock interview from this résumé' }));

    expect(bridge.seedMockInterview).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ skills: ['Go'] }),
      { role: 'Senior Software Engineer', jobDescription: '' },
    );
    expect(nav.navigateToAppUrl).toHaveBeenCalledWith('/interview?view=prep');
  });

  it('asks a guest to sign in instead of writing account data', () => {
    auth.isAnonymous = true;
    render(<PrepareWithLinearBits mapping={mapping} />);

    fireEvent.click(screen.getByRole('button', { name: 'Pin to my board' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mock interview from this résumé' }));

    expect(promptSignIn).toHaveBeenCalledTimes(2);
    expect(bridge.pinPracticeToBoard).not.toHaveBeenCalled();
    expect(bridge.seedMockInterview).not.toHaveBeenCalled();
  });

  it('gates the mock interview behind its plan', () => {
    plan.locked = true;
    render(<PrepareWithLinearBits mapping={mapping} />);

    fireEvent.click(screen.getByRole('button', { name: /Mock interview from this résumé/ }));

    expect(plan.prompt).toHaveBeenCalledOnce();
    expect(bridge.seedMockInterview).not.toHaveBeenCalled();
  });

  it('hides actions whose Learn surface is switched off', () => {
    gate.off.add('scratch');
    gate.off.add('resume_studio');
    render(<PrepareWithLinearBits mapping={mapping} />);

    expect(screen.queryByRole('button', { name: /Scratch/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Mock interview/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Pin to my board' })).toBeTruthy();
  });

  it('counts each practice hand-off', () => {
    render(<PrepareWithLinearBits mapping={mapping} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pin to my board' }));
    expect(trackEvent).toHaveBeenCalledWith('jobs_resume_prepare', { signed_in: 'yes' });
  });

  it('links each gap to the encyclopedia with its review points while it is on', () => {
    encyclopedia.on = true;
    bridge.planPractice.mockReturnValue({
      demonstratedSkills: ['Go'],
      gapSkills: ['Kubernetes'],
      recommendedItems: [],
    });
    setLiveTechSkills({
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
    });
    render(<PrepareWithLinearBits mapping={mapping} />);

    const link = screen.getByRole('link', { name: /Open in encyclopedia/ });
    expect(link.getAttribute('href')).toBe('/learn/tech/kubernetes');
    expect(screen.getByText('Pods vs Deployments')).toBeTruthy();
  });

  it('asks questions on the résumé’s skills only while the encyclopedia is on', () => {
    bridge.planPractice.mockReturnValue({
      demonstratedSkills: [],
      gapSkills: [],
      recommendedItems: [],
    });
    encyclopedia.on = false;
    const { unmount } = render(<PrepareWithLinearBits mapping={mapping} resumeId="r1" />);
    expect(screen.queryByTestId('skill-interview-prep')).toBeNull();
    unmount();

    encyclopedia.on = true;
    render(<PrepareWithLinearBits mapping={mapping} resumeId="r1" />);
    expect(screen.getByTestId('skill-interview-prep').getAttribute('data-resume-id')).toBe('r1');
  });

  it('scores the résumé against a pasted posting on the server', async () => {
    vi.useFakeTimers();
    atsScore.mockResolvedValue({
      ok: true,
      result: {
        score: 72,
        verdict: 'Good fit',
        matchedSkills: ['go', 'kafka'],
        missingSkills: ['kubernetes'],
      },
    });
    render(<PrepareWithLinearBits mapping={mapping} />);
    fireEvent.change(screen.getByLabelText(/Job description/), {
      target: { value: 'Senior Go engineer to build Kafka pipelines on Kubernetes. '.repeat(3) },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });

    expect(atsScore).toHaveBeenCalledWith(
      expect.objectContaining({ jobTitle: 'Senior Software Engineer' }),
    );
    expect(screen.getByText('72/100')).toBeTruthy();
    expect(screen.getByText(/missing kubernetes/)).toBeTruthy();
  });

  it('does not rescore the posting on every edit of the page', async () => {
    vi.useFakeTimers();
    atsScore.mockResolvedValue({
      ok: true,
      result: { score: 72, verdict: 'Good fit', matchedSkills: [], missingSkills: [] },
    });
    const view = render(<PrepareWithLinearBits mapping={mapping} />);
    fireEvent.change(screen.getByLabelText(/Job description/), {
      target: { value: 'Senior Go engineer to build Kafka pipelines on Kubernetes. '.repeat(3) },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    expect(atsScore).toHaveBeenCalledTimes(1);

    for (const summary of ['A', 'Ab', 'Abc']) {
      view.rerender(<PrepareWithLinearBits mapping={{ ...mapping }} />);
      view.rerender(<PrepareWithLinearBits mapping={{ ...mapping, summary }} />);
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

  it('brings its own catalog provider for the Jobs route', () => {
    render(<PrepareWithLinearBitsPanel mapping={mapping} />);
    expect(screen.getByRole('heading', { name: 'Prepare with LinearBits' })).toBeTruthy();
  });
});
