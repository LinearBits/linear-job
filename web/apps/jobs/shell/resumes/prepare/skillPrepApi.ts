import { apiServerHttpBase } from '@linearbits/shared/api/config';
import { isLocalId } from '@jobs/lib/persistence/localId';
import type { ResumeMapping } from '../data/resumesApi';

/** The encyclopedia fields the prep panel reads; the server sends the whole entry. */
interface SkillPrepSkill {
  id: string;
  name: string;
  kind?: string;
  summary?: string;
  reviewPoints?: { point: string; detail?: string }[];
  pitfalls?: { title: string; detail?: string }[];
}

export type SkillQuestionKind = 'concept' | 'pitfall' | 'tradeoff' | 'resume_experience';

export interface SkillInterviewQuestion {
  id: string;
  skillId: string;
  skillName: string;
  kind: SkillQuestionKind;
  difficulty: 'core' | 'production' | 'staff';
  question: string;
  whyAsked: string;
  resumeHook?: string;
  keyPoints: string[];
  modelAnswer: string;
  followUps: string[];
}

export interface ResumeSkillEvidence {
  source: 'skills' | 'experience' | 'project' | 'summary';
  role?: string;
  company?: string;
  projectName?: string;
  snippet?: string;
}

export interface ResumeSkillPrepItem {
  skill: SkillPrepSkill;
  matchedFrom: string[];
  declaredInSkills: boolean;
  inJobDescription?: boolean;
  resumeCategory?: string;
  evidence: ResumeSkillEvidence[];
  questions: SkillInterviewQuestion[];
}

export interface SkillPrepPlan {
  targetRole?: string;
  targetCompany?: string;
  totalResumeSkills: number;
  matchedCount: number;
  unmatchedSkills: string[];
  missingJobSkills: string[];
  items: ResumeSkillPrepItem[];
  source: 'encyclopedia' | 'encyclopedia+ai';
}

export interface SkillAnswerEvaluation {
  score: number;
  verdict: 'Strong' | 'Solid' | 'Developing' | 'Needs Depth';
  coveredPoints: string[];
  missedPoints: string[];
  matchedTerms: string[];
  starPresent: { situation: boolean; task: boolean; action: boolean; result: boolean };
  feedback: string;
  improvedAnswer: string;
}

export type SkillPrepResult<T> = { ok: true; data: T } | { ok: false; error: string };

async function postJson<T>(
  path: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<SkillPrepResult<T>> {
  try {
    const res = await fetch(`${apiServerHttpBase()}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'include',
      signal: signal ?? null,
    });
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) return { ok: false, error: data.error ?? `Request failed (${res.status})` };
    return { ok: true, data };
  } catch (error) {
    if (signal?.aborted) return { ok: false, error: 'aborted' };
    return {
      ok: false,
      error: error instanceof Error && error.name === 'AbortError' ? 'aborted' : 'Network error',
    };
  }
}

export interface SkillPrepInput {
  resumeId: string;
  mapping: ResumeMapping;
  targetRole: string;
  jobDescription: string;
  /** Rewrites the résumé questions with the owner's AI route (signed-in owners only). */
  useAi?: boolean;
}

/**
 * Interview questions for every encyclopedia skill the résumé shows. A saved
 * résumé goes through its own route (owner check, optional AI); a guest's
 * local draft uses the public encyclopedia route with the mapping inline.
 */
export function fetchSkillPrep(input: SkillPrepInput, signal?: AbortSignal) {
  const targetRole = input.targetRole.trim();
  const jobDescription = input.jobDescription.trim();
  if (!input.resumeId || isLocalId(input.resumeId)) {
    return postJson<SkillPrepPlan>(
      '/api/tech-skills/skill-prep',
      { resume: input.mapping, targetRole, jobDescription },
      signal,
    );
  }
  return postJson<SkillPrepPlan>(
    `/api/resumes/${encodeURIComponent(input.resumeId)}/skill-prep`,
    { mapping: input.mapping, targetRole, jobDescription, useAi: Boolean(input.useAi) },
    signal,
  );
}

/** Grades a practice answer against the question's key points and STAR shape. */
export function evaluateSkillAnswer(question: SkillInterviewQuestion, answer: string) {
  return postJson<SkillAnswerEvaluation>('/api/tech-skills/skill-prep/evaluate', {
    skillId: question.skillId,
    questionId: question.id,
    kind: question.kind,
    question: question.question,
    keyPoints: question.keyPoints,
    modelAnswer: question.modelAnswer,
    answer,
  });
}
