interface ContactInfo {
  name: string;
  email: string;
  phone: string;
  location: string;
  links: string[];
}

interface ExperienceBullet {
  text: string;
  tags?: string[];
}

interface ExperienceEntry {
  company: string;
  role: string;
  location?: string;
  start: string;
  end: string;
  current?: boolean;
  highlights?: string[];
  bullets: ExperienceBullet[];
}

interface EducationEntry {
  school: string;
  degree: string;
  field?: string;
  location?: string;
  start?: string;
  end?: string;
  details?: string;
}

interface ProjectEntry {
  name: string;
  description?: string;
  technologies?: string[];
  link?: string;
  bullets?: ExperienceBullet[];
}

interface SkillCategory {
  category: string;
  skills: string[];
}

export interface ResumeMapping {
  contact: ContactInfo;
  headline?: string;
  summary: string;
  skills: string[];
  skillCategories?: SkillCategory[];
  experience: ExperienceEntry[];
  education: EducationEntry[];
  projects: ProjectEntry[];
  certifications?: string[];
  awards?: string[];
  publications?: string[];
  languages?: string[];
}

export type ResumeInsightStatus = 'complete' | 'partial' | 'missing';

export interface ResumeInsightCheck {
  id: string;
  label: string;
  score: number;
  maxScore: number;
  status: ResumeInsightStatus;
  detail: string;
}

export interface ResumeInsightStrength {
  id: string;
  title: string;
  detail: string;
}

export interface ResumeInsightSuggestion {
  id: string;
  title: string;
  detail: string;
  impact: number;
}

export interface AtsScoreBreakdown {
  overallScore: number; // 0 - 100
  label?: 'Excellent' | 'Strong' | 'Building' | 'Needs attention';
  contactScore: number;
  summaryScore: number;
  experienceScore: number;
  skillsScore: number;
  educationScore: number;
  writingScore?: number;
  checks?: ResumeInsightCheck[];
  insightStrengths?: ResumeInsightStrength[];
  suggestions?: ResumeInsightSuggestion[];
  strengths: string[];
  gaps: string[];
  actionableTips: string[];
}

type QuestionCategory = 'behavioral' | 'technical' | 'leadership' | 'system_design';

export interface InterviewQuestion {
  id: string;
  category: QuestionCategory;
  question: string;
  rationale: string;
  targetRole?: string | undefined;
  experienceHook?: string | undefined;
  starGuidance?: string | undefined;
  sampleAnswer?: string | undefined;
  tags: string[];
}

interface StarItem {
  situation: boolean;
  task: boolean;
  action: boolean;
  result: boolean;
}

export interface AnswerEvaluation {
  score: number; // 0 - 100
  relevanceScore: number;
  clarityScore: number;
  starPresent: StarItem;
  strengths: string[];
  gaps: string[];
  improvedAnswer?: string | undefined;
  sampleAnswer: string;
  coachingTip: string;
}

export interface ParseResumeResponse {
  resume: ResumeMapping;
  rawText?: string | undefined;
  atsScore: AtsScoreBreakdown;
  engineUsed: string;
  durationMs: number;
  diagnostics?: Record<string, unknown> | undefined;
}
