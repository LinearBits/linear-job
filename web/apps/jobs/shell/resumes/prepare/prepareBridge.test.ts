import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Item } from '@/content/types';
import type { ResumeStudioPersistedState } from '@/surfaces/career/resume/lib/resumeStore';
import type { ResumeMapping } from '@/lib/resume/types';
import {
  pinPracticeToBoard,
  planPractice,
  saveQuestionsToScratch,
  seedMockInterview,
} from './prepareBridge';

const store = vi.hoisted(() => ({
  matchResumeSkillGapsToCatalog: vi.fn(),
  pushResumeSkillGapsToBoard: vi.fn(),
  saveResumeQuestionsToScratch: vi.fn(),
  saveResumeStudioState: vi.fn(),
  seedInterviewPrepFromResume: vi.fn(),
}));
const questions = vi.hoisted(() => [
  {
    id: 'q-exp-1',
    category: 'technical' as const,
    question: 'Tell me about the ledger.',
    rationale: '',
    tags: [],
  },
]);

vi.mock('@/surfaces/career/resume/lib/resumeStore', () => store);
vi.mock('@/lib/resume/experienceQuestions', () => ({
  generateClientExperienceQuestions: vi.fn(() => questions),
}));
vi.mock('@/lib/resume/resumeGrade', () => ({
  calculateClientAtsScore: vi.fn(() => ({ overallScore: 81 })),
}));

const resume: ResumeMapping = {
  contact: { name: 'Jordan Rivera', email: '', phone: '', location: '', links: [] },
  headline: 'Senior Software Engineer',
  summary: 'Backend engineer.',
  skills: ['Go', 'Kafka'],
  experience: [],
  education: [],
  projects: [],
};
const target = {
  role: '  Staff Backend Engineer ',
  jobDescription: ' Kafka, Rust, system design ',
};
const items = [{ id: 'graphs-1', title: 'Course Schedule', kind: 'problem' }] as Item[];

describe('prepareBridge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('plans practice from the trimmed target against the live catalog', () => {
    store.matchResumeSkillGapsToCatalog.mockReturnValue({
      demonstratedSkills: ['Go'],
      gapSkills: ['Rust'],
      recommendedItems: items,
    });

    expect(planPractice(resume, target, items).recommendedItems).toBe(items);
    expect(store.matchResumeSkillGapsToCatalog).toHaveBeenCalledWith(
      resume,
      'Staff Backend Engineer',
      'Kafka, Rust, system design',
      items,
      6,
    );
  });

  it('pins recommendations to the board without navigating away', () => {
    store.pushResumeSkillGapsToBoard.mockReturnValue('opening');

    expect(pinPracticeToBoard(items)).toBe('opening');
    expect(store.pushResumeSkillGapsToBoard).toHaveBeenCalledWith(items, { open: false });
  });

  it('saves role-targeted questions to Scratch', () => {
    store.saveResumeQuestionsToScratch.mockReturnValue('scratch-1');

    expect(saveQuestionsToScratch(resume, target)).toBe('scratch-1');
    expect(store.saveResumeQuestionsToScratch).toHaveBeenCalledWith({
      resume,
      targetRole: 'Staff Backend Engineer',
      targetCompany: '',
      questions,
      practiceAnswers: {},
    });
  });

  it('writes the résumé into Learn state before seeding the mock interview', () => {
    const previous = {
      schemaVersion: 1,
      resume: null,
      atsScore: null,
      questions: [{ id: 'stale' }],
      practiceAnswers: { stale: 'old answer' },
      evaluations: { stale: {} },
      targetRole: 'Old role',
      targetCompany: 'Old co',
      jobDescription: 'Old JD',
      selectedParser: 'unified-v1',
      engineUsed: 'unified-v1',
      rawText: '',
      updatedAt: 0,
    } as unknown as ResumeStudioPersistedState;

    seedMockInterview('user-1', resume, target);

    expect(store.saveResumeStudioState).toHaveBeenCalledWith('user-1', expect.any(Function));
    const updater = store.saveResumeStudioState.mock.calls[0]![1] as (
      prev: ResumeStudioPersistedState,
    ) => ResumeStudioPersistedState;
    expect(updater(previous)).toMatchObject({
      resume,
      atsScore: { overallScore: 81 },
      questions: [],
      practiceAnswers: {},
      evaluations: {},
      targetRole: 'Staff Backend Engineer',
      targetCompany: '',
      jobDescription: 'Kafka, Rust, system design',
      selectedParser: 'unified-v1',
    });
    expect(store.seedInterviewPrepFromResume).toHaveBeenCalledWith('user-1');
    expect(store.saveResumeStudioState.mock.invocationCallOrder[0]).toBeLessThan(
      store.seedInterviewPrepFromResume.mock.invocationCallOrder[0]!,
    );
  });
});
