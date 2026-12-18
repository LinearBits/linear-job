import { apiRequestOrThrow } from '@jobs/platform/api/platformClient';

/** AI mock interviews: practice questions for a role, with feedback per answer. */

interface MockInterviewFeedback {
  score: number;
  relevanceScore: number;
  clarityScore: number;
  starPresent: { situation: boolean; task: boolean; action: boolean; result: boolean };
  strengths: string[] | null;
  gaps: string[] | null;
  improvedAnswer: string;
  sampleAnswer: string;
  coachingTip: string;
}

export interface MockInterviewTurn {
  position: number;
  category: string;
  question: string;
  rationale?: string;
  starGuidance?: string;
  sampleAnswer?: string;
  answer: string;
  feedback?: MockInterviewFeedback;
  score?: number;
  answeredAt?: string;
}

export interface MockInterview {
  id: string;
  applicationId?: string;
  jobId?: string;
  resumeId?: string;
  title: string;
  company: string;
  /** `ai` questions come from the candidate's AI connection; `template` from résumé templates. */
  source: 'ai' | 'template';
  status: 'active' | 'completed';
  score?: number;
  summary: { strengths: string[]; improve: string[] };
  answered: number;
  total: number;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  turns?: MockInterviewTurn[];
}

export type MockInterviewFocus =
  | 'mixed'
  | 'behavioral'
  | 'technical'
  | 'system_design'
  | 'leadership';
export type MockInterviewDifficulty = 'junior' | 'mid' | 'senior' | 'staff';

export interface CreateMockInterviewInput {
  resumeId?: string;
  applicationId?: string;
  jobId?: string;
  title?: string;
  company?: string;
  jobDescription?: string;
  focus?: MockInterviewFocus;
  difficulty?: MockInterviewDifficulty;
  questionCount?: number;
}

const BASE = '/api/jobs/mock-interviews';

export async function listMockInterviews(signal?: AbortSignal): Promise<MockInterview[]> {
  const out = await apiRequestOrThrow<{ interviews?: MockInterview[] }>(
    BASE,
    signal ? { signal } : {},
  );
  return out.interviews ?? [];
}

export async function createMockInterview(input: CreateMockInterviewInput): Promise<MockInterview> {
  const out = await apiRequestOrThrow<{ interview: MockInterview }>(BASE, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return out.interview;
}

export async function getMockInterview(id: string, signal?: AbortSignal): Promise<MockInterview> {
  const out = await apiRequestOrThrow<{ interview: MockInterview }>(
    `${BASE}/${encodeURIComponent(id)}`,
    signal ? { signal } : {},
  );
  return out.interview;
}

/** Scores one answer; answering again replaces the earlier answer and feedback. */
export async function answerMockInterview(
  id: string,
  position: number,
  answer: string,
): Promise<MockInterview> {
  const out = await apiRequestOrThrow<{ interview: MockInterview }>(
    `${BASE}/${encodeURIComponent(id)}/turns/${position}/answer`,
    { method: 'POST', body: JSON.stringify({ answer }) },
  );
  return out.interview;
}

export async function deleteMockInterview(id: string): Promise<void> {
  await apiRequestOrThrow<null>(`${BASE}/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
