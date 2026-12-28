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
  conciseAnswer?: string;
  deepAnswer?: string;
  redFlags?: string[];
  roles?: string[];
  source?: 'curated' | 'derived' | 'synthesized' | 'resume' | string;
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
    const parsed = await res.json().catch(() => ({}));
    const data = (parsed && typeof parsed === 'object' ? parsed : {}) as T & {
      detail?: unknown;
      error?: unknown;
      title?: unknown;
    };
    if (!res.ok) {
      if (res.status >= 500 && res.status !== 501 && res.status !== 503) {
        return { ok: false, error: `Request failed (${res.status})` };
      }
      const msg = [data.detail, data.error, data.title].find(
        (v): v is string => typeof v === 'string' && v.trim() !== '',
      );
      return { ok: false, error: msg?.trim() ?? `Request failed (${res.status})` };
    }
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

interface SyncedTechPrepSkillRow {
  skillId: string;
  practicedQuestionIds?: string[];
}

/**
 * Fetches cloud-synced practiced interview question IDs shared with /learn/tech.
 * Returns null silently for guests, Free plans (403), or offline sessions so
 * SkillInterviewPrep degrades cleanly to localStorage.
 */
export async function fetchSyncedTechPrepState(signal?: AbortSignal): Promise<string[] | null> {
  try {
    const res = await fetch(`${apiServerHttpBase()}/api/learning/tech-prep/state`, {
      method: 'GET',
      credentials: 'include',
      signal: signal ?? null,
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as {
      skills?: SyncedTechPrepSkillRow[];
    } | null;
    if (!Array.isArray(data?.skills)) return null;
    const ids = new Set<string>();
    for (const row of data.skills) {
      if (!Array.isArray(row?.practicedQuestionIds)) continue;
      for (const id of row.practicedQuestionIds) {
        if (typeof id === 'string' && id) ids.add(id);
      }
    }
    return [...ids];
  } catch {
    return null;
  }
}

/**
 * Atomically syncs one practiced question toggle into Postgres so /learn/tech
 * and Jobs stay aligned across sessions. Fails silently when unauthenticated or
 * when cloud personalization sync is unavailable.
 */
export async function toggleSyncedTechPrepQuestion(
  skillId: string,
  questionId: string,
  practiced: boolean,
): Promise<boolean> {
  try {
    const res = await fetch(`${apiServerHttpBase()}/api/learning/tech-prep/questions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ skillId, questionId, practiced }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
