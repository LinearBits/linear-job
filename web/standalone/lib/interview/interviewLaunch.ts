import type { InterviewSettings } from './types';

export type InterviewFocus = 'coding' | 'system-design' | 'behavioral';

export interface InterviewPrepDraft {
  candidate: string;
  role: string;
  company: string;
  objective: string;
  durationMinutes: number;
  focus: InterviewFocus[];
  autoRecord: boolean;
  settings: InterviewSettings;
  agendaOverride?: unknown[];
  questionsOverride?: unknown[];
  sessionId?: string;
}

export const INTERVIEW_PREP_STORAGE_KEY = 'interview-studio-prep-v2';

export function defaultInterviewPrepDraft(): InterviewPrepDraft {
  return {
    candidate: '',
    role: 'Software Engineer',
    company: '',
    objective: 'Assess problem solving, communication, and readiness for the role.',
    durationMinutes: 45,
    focus: ['coding', 'behavioral'],
    autoRecord: true,
    settings: {
      hideHints: true,
      hideSolutions: true,
      guestCanEditBoard: true,
      guestCanEditCode: true,
      guestCanMoveNodes: false,
    },
  };
}

export function interviewPrepDraftForJob(role: string, company: string): InterviewPrepDraft {
  const draft = defaultInterviewPrepDraft();
  const cleanRole = role.trim() || draft.role;
  const cleanCompany = company.trim();
  return {
    ...draft,
    role: cleanRole,
    company: cleanCompany,
    objective: `Practice high-signal technical, system-design, and behavioral answers for the ${cleanRole}${cleanCompany ? ` role at ${cleanCompany}` : ' role'}.`,
    durationMinutes: 60,
    focus: ['coding', 'system-design', 'behavioral'],
  };
}

export function interviewPrepDraftForBoard(
  sessionId: string,
  board: { role?: string; company?: string; candidate?: string },
): InterviewPrepDraft {
  return {
    ...interviewPrepDraftForJob(board.role ?? '', board.company ?? ''),
    candidate: board.candidate?.trim() ?? '',
    sessionId,
  };
}
