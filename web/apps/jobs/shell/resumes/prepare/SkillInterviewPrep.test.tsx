/**
 * @vitest-environment happy-dom
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResumeMapping } from '../data/resumesApi';
import type { SkillPrepPlan } from './skillPrepApi';
import { SkillInterviewPrep } from './SkillInterviewPrep';

const api = vi.hoisted(() => ({
  fetchSkillPrep: vi.fn(),
  evaluateSkillAnswer: vi.fn(),
  fetchSyncedTechPrepState: vi.fn(),
  toggleSyncedTechPrepQuestion: vi.fn(),
}));
vi.mock('./skillPrepApi', () => api);

const mapping: ResumeMapping = {
  contact: { name: 'Jordan Rivera', email: '', phone: '', location: '', links: [] },
  summary: '',
  skills: [{ name: 'Go', category: 'Languages', tags: [], weight: 1 }],
  experience: [],
  projects: [],
  education: [],
  certifications: [],
};

const question = (kind: 'concept' | 'resume_experience', text: string) => ({
  id: `tsq-go-${kind}`,
  skillId: 'go',
  skillName: 'Go',
  kind,
  difficulty: 'core' as const,
  question: text,
  whyAsked: 'Checks depth.',
  keyPoints: ['Goroutines are cheap'],
  modelAnswer: 'The runtime schedules goroutines onto threads.',
  followUps: ['How do you stop a goroutine leak?'],
});

const plan: SkillPrepPlan = {
  targetRole: 'Backend Engineer',
  totalResumeSkills: 2,
  matchedCount: 1,
  unmatchedSkills: ['InternalTool'],
  missingJobSkills: ['Kafka'],
  source: 'encyclopedia',
  items: [
    {
      skill: {
        id: 'go',
        name: 'Go',
        summary: 'A compiled language.',
        reviewPoints: [{ point: 'Channels' }],
      },
      matchedFrom: ['Go'],
      declaredInSkills: true,
      inJobDescription: true,
      evidence: [
        {
          source: 'experience',
          role: 'Engineer',
          company: 'Datacore',
          snippet: 'Built Go services',
        },
      ],
      questions: [
        question('concept', 'How does the Go scheduler work?'),
        question('resume_experience', 'Walk me through the Go services at Datacore.'),
      ],
    },
  ],
};

async function settle() {
  await act(async () => {
    await vi.runAllTimersAsync();
  });
  await act(async () => {
    await vi.runAllTimersAsync();
  });
}

describe('SkillInterviewPrep', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    window.localStorage.clear();
    api.fetchSkillPrep.mockResolvedValue({ ok: true, data: plan });
    api.fetchSyncedTechPrepState.mockResolvedValue(null);
    api.toggleSyncedTechPrepQuestion.mockResolvedValue(true);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('lists the résumé skills with posting gaps and opens four-angle questions', async () => {
    render(<SkillInterviewPrep resumeId="r1" mapping={mapping} role="Backend" jobDescription="" />);
    await settle();

    expect(api.fetchSkillPrep).toHaveBeenCalledWith(
      expect.objectContaining({ resumeId: 'r1', targetRole: 'Backend', useAi: false }),
      expect.any(AbortSignal),
    );
    expect(screen.getByText(/1 skill · 2 questions · 0 practised/)).toBeTruthy();
    expect(screen.getByText('Kafka')).toBeTruthy();
    expect(screen.getByText(/InternalTool/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^Go/ }));
    expect(screen.getByText('How does the Go scheduler work?')).toBeTruthy();
    expect(screen.getByText('Engineer · Datacore')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Open in Encyclopedia/ }).getAttribute('href')).toBe(
      '/learn/tech/go',
    );
    expect(screen.getByRole('link', { name: /Drill in Interview Bank/ }).getAttribute('href')).toBe(
      '/learn/tech?mode=questions&skills=go',
    );

    fireEvent.click(screen.getAllByRole('button', { name: 'Show answer' })[0]!);
    expect(screen.getByText('The runtime schedules goroutines onto threads.')).toBeTruthy();
  });

  it('merges cloud-synced practiced IDs and syncs manual toggles and graded answers', async () => {
    const richPlan: SkillPrepPlan = {
      ...plan,
      items: [
        {
          ...plan.items[0]!,
          questions: [
            {
              ...question('concept', 'How does the Go scheduler work?'),
              source: 'curated',
              conciseAnswer: 'M:N work-stealing scheduler.',
              deepAnswer: 'GMP model with local run queues and sysmon preemption.',
              redFlags: ['Confusing goroutines with OS threads'],
            },
            question('resume_experience', 'Walk me through the Go services at Datacore.'),
          ],
        },
      ],
    };
    api.fetchSkillPrep.mockResolvedValue({ ok: true, data: richPlan });
    api.fetchSyncedTechPrepState.mockResolvedValue(['tsq-go-resume_experience']);

    render(<SkillInterviewPrep resumeId="r1" mapping={mapping} role="Backend" jobDescription="" />);
    await settle();

    expect(screen.getByText(/1 skill · 2 questions · 1 practised/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Go/ }));
    expect(screen.getByText('Curated')).toBeTruthy();

    fireEvent.click(screen.getAllByRole('button', { name: 'Show answer' })[0]!);
    expect(screen.getByText('M:N work-stealing scheduler.')).toBeTruthy();
    expect(screen.getByText('Confusing goroutines with OS threads')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Deep dive' }));
    expect(screen.getByText(/GMP model with local run queues/)).toBeTruthy();

    fireEvent.click(screen.getAllByRole('button', { name: 'Mark practised' })[0]!);
    expect(api.toggleSyncedTechPrepQuestion).toHaveBeenCalledWith('go', 'tsq-go-concept', true);
    expect(screen.getByText(/1 skill · 2 questions · 2 practised/)).toBeTruthy();
  });

  it('grades a practice answer and remembers the question as practised', async () => {
    api.evaluateSkillAnswer.mockResolvedValue({
      ok: true,
      data: {
        score: 78,
        verdict: 'Solid',
        coveredPoints: ['Goroutines are cheap'],
        missedPoints: [],
        matchedTerms: ['goroutine'],
        starPresent: { situation: true, task: false, action: true, result: false },
        feedback: 'You addressed 1 of 1 key rubric points.',
        improvedAnswer: 'Goroutines are multiplexed onto OS threads by the Go scheduler.',
      },
    });
    render(<SkillInterviewPrep resumeId="r1" mapping={mapping} role="" jobDescription="" />);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /^Go/ }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Practise' })[0]!);
    fireEvent.change(screen.getByLabelText('Your answer'), {
      target: { value: 'Goroutines are cheap green threads.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check my answer' }));
    await settle();

    expect(screen.getByText('goroutine')).toBeTruthy();
    expect(screen.getByText(/multiplexed onto OS threads/)).toBeTruthy();
    expect(api.evaluateSkillAnswer).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'tsq-go-concept' }),
      'Goroutines are cheap green threads.',
    );
    expect(screen.getByText('78/100')).toBeTruthy();
    expect(screen.getByText('Solid')).toBeTruthy();
    expect(screen.getByText(/1 skill · 2 questions · 1 practised/)).toBeTruthy();
    expect(
      JSON.parse(window.localStorage.getItem('jobs.resume.skillprep.practised.v1.r1') ?? '[]'),
    ).toEqual(['tsq-go-concept']);
  });

  it('asks for AI-sharpened questions only on request', async () => {
    render(
      <SkillInterviewPrep resumeId="r1" mapping={mapping} role="" jobDescription="" canUseAi />,
    );
    await settle();
    expect(api.fetchSkillPrep).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Sharpen with AI/ }));
    await settle();
    expect(api.fetchSkillPrep).toHaveBeenLastCalledWith(
      expect.objectContaining({ useAi: true }),
      expect.any(AbortSignal),
    );
  });

  it('keeps the AI-sharpened questions after an edit and offers Refresh', async () => {
    const { rerender } = render(
      <SkillInterviewPrep resumeId="r1" mapping={mapping} role="" jobDescription="" canUseAi />,
    );
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /Sharpen with AI/ }));
    await settle();
    expect(api.fetchSkillPrep).toHaveBeenCalledTimes(2);

    rerender(
      <SkillInterviewPrep
        resumeId="r1"
        mapping={{ ...mapping, summary: 'Edited' }}
        role=""
        jobDescription=""
        canUseAi
      />,
    );
    await settle();
    expect(api.fetchSkillPrep).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: /Refresh/ }));
    await settle();
    expect(api.fetchSkillPrep).toHaveBeenCalledTimes(3);
    expect(api.fetchSkillPrep).toHaveBeenLastCalledWith(
      expect.objectContaining({ useAi: true }),
      expect.any(AbortSignal),
    );
  });

  it('says when a refresh fails even with questions on screen', async () => {
    const { rerender } = render(
      <SkillInterviewPrep resumeId="r1" mapping={mapping} role="" jobDescription="" />,
    );
    await settle();
    api.fetchSkillPrep.mockResolvedValueOnce({ ok: false, error: 'Network error' });
    rerender(<SkillInterviewPrep resumeId="r1" mapping={mapping} role="SRE" jobDescription="" />);
    await settle();
    expect(screen.getByRole('alert').textContent).toMatch(/Couldn’t refresh these questions/);
    expect(screen.getByRole('list', { name: 'Skills on this résumé' })).toBeTruthy();
  });

  it('says so when the plan cannot load', async () => {
    api.fetchSkillPrep.mockResolvedValue({ ok: false, error: 'Network error' });
    render(<SkillInterviewPrep resumeId="r1" mapping={mapping} role="" jobDescription="" />);
    await settle();
    expect(screen.getByRole('alert').textContent).toMatch(/Couldn’t load questions/);
  });
});
