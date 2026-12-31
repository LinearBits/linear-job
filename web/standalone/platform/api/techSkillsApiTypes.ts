/** Wire shape of GET /api/tech-skills (backend internal/techskills). */
export interface ApiTechSkillCatalog {
  categories: Array<{
    id: string;
    title: string;
    summary?: string;
    icon?: string;
    sortOrder?: number;
  }>;
  skills: Array<{
    id: string;
    name: string;
    lexiconName?: string;
    kind: string;
    categoryIds?: string[];
    aliases?: string[];
    summary: string;
    description?: string;
    whenToUse?: string[];
    whenNot?: string[];
    pitfalls?: Array<{ title: string; detail?: string }>;
    interviewAngles?: Array<{ prompt: string; notes?: string }>;
    interviewQuestions?: Array<{
      id: string;
      kind: 'concept' | 'tradeoff' | 'pitfall' | 'system_design' | 'debugging' | 'resume_verify';
      difficulty: 'core' | 'production' | 'staff';
      question: string;
      whyAsked: string;
      keyPoints: string[];
      conciseAnswer: string;
      deepAnswer: string;
      redFlags: string[];
      followUps: string[];
      roles?: string[];
      source: 'curated' | 'derived';
    }>;
    resumeSignals?: {
      canonicalCategory: string;
      typicalRoles: string[];
      expertiseLevels: Array<{
        level: 'foundational' | 'production' | 'staff';
        signals: string[];
      }>;
      strongBulletPatterns: string[];
      weakBulletFlags: string[];
      verificationHints: string[];
      atsAliases: string[];
    };
    cheatSheet?: Array<{ term: string; meaning: string }>;
    docsUrl?: string;
    usageExamples?: Array<{ title: string; lang?: string; code?: string; note?: string }>;
    reviewPoints?: Array<{ point: string; detail?: string }>;
    productionChecklist?: string[];
    scaleProfile?: {
      latencyTier: 'sub-ms' | 'low-ms' | 'tens-ms' | 'batch-seconds' | 'compile-time';
      opsComplexity: 'low' | 'moderate' | 'high';
      learningCurve: 'gentle' | 'moderate' | 'steep';
      maturity: 'foundational' | 'mainstream' | 'emerging';
      bestForWorkload: string;
    };
    incidentPlaybooks?: Array<{
      symptom: string;
      rootCause: string;
      mitigation: string;
      locked?: boolean;
    }>;
    courseLinks?: Array<{
      courseSlug: string;
      title: string;
      path: string;
      focus: string;
    }>;
    related?: Array<{ toId: string; kind: string }>;
    icon?: string;
    sortOrder?: number;
  }>;
}
