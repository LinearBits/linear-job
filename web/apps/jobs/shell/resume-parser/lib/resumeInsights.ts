import type { ParsedResume } from './types';

export type ResumeInsightStatus = 'complete' | 'partial' | 'missing';

interface ResumeInsightCheck {
  id: string;
  label: string;
  score: number;
  maxScore: number;
  status: ResumeInsightStatus;
  detail: string;
}

interface ResumeInsightStrength {
  id: string;
  title: string;
  detail: string;
}

interface ResumeInsightSuggestion {
  id: string;
  title: string;
  detail: string;
  impact: number;
}

export interface ResumeInsightResult {
  score: number;
  label: 'Excellent' | 'Strong' | 'Building' | 'Needs attention';
  checks: ResumeInsightCheck[];
  strengths: ResumeInsightStrength[];
  suggestions: ResumeInsightSuggestion[];
}

interface CheckDefinition extends ResumeInsightCheck {
  strengthTitle: string;
  strengthDetail: string;
  suggestionTitle: string;
  suggestionDetail: string;
  strengthThreshold: number;
}

const ACTION_VERBS = new Set([
  'accelerated',
  'achieved',
  'automated',
  'built',
  'created',
  'cut',
  'delivered',
  'designed',
  'developed',
  'drove',
  'established',
  'expanded',
  'generated',
  'grew',
  'implemented',
  'improved',
  'increased',
  'launched',
  'led',
  'managed',
  'mentored',
  'optimized',
  'owned',
  'reduced',
  'resolved',
  'scaled',
  'shipped',
  'simplified',
  'spearheaded',
  'streamlined',
  'transformed',
]);

function hasText(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function wordCount(value: unknown): number {
  return typeof value === 'string' && value.trim() ? value.trim().split(/\s+/).length : 0;
}

function uniqueText(values: readonly string[] | undefined): string[] {
  const seen = new Set<string>();

  return (values ?? []).filter((value) => {
    if (!hasText(value)) return false;
    const key = value.trim().toLocaleLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function statusFor(score: number, maxScore: number): ResumeInsightStatus {
  if (score === 0) return 'missing';
  return score >= maxScore ? 'complete' : 'partial';
}

function createCheck(definition: Omit<CheckDefinition, 'status'>): CheckDefinition {
  return {
    ...definition,
    status: statusFor(definition.score, definition.maxScore),
  };
}

function listPhrase(items: string[]): string {
  if (items.length <= 1) return items[0] ?? 'the missing details';
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items.at(-1)}`;
}

function scoreLabel(score: number): ResumeInsightResult['label'] {
  if (score >= 85) return 'Excellent';
  if (score >= 70) return 'Strong';
  if (score >= 50) return 'Building';
  return 'Needs attention';
}

function contactCheck(resume: ParsedResume): CheckDefinition {
  const emailIsValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(resume.email?.trim() ?? '');
  const phoneIsValid = (resume.phone?.match(/\d/g)?.length ?? 0) >= 7;
  const links = uniqueText(resume.links);
  const missing: string[] = [];
  let score = 0;

  if (hasText(resume.name)) score += 4;
  else missing.push('your full name');
  if (emailIsValid) score += 6;
  else missing.push('a valid professional email');
  if (phoneIsValid) score += 4;
  else missing.push('a reachable phone number');
  if (hasText(resume.location)) score += 3;
  else missing.push('your city or region');
  if (links.length > 0) score += 3;
  else missing.push('a portfolio or LinkedIn link');

  return createCheck({
    id: 'contact',
    label: 'Contact foundation',
    score,
    maxScore: 20,
    detail: 'Name 4 · email 6 · phone 4 · location 3 · professional link 3',
    strengthTitle: 'Recruiter-ready contact block',
    strengthDetail: 'Your essential contact details are present and easy for an ATS to identify.',
    suggestionTitle: 'Complete your contact block',
    suggestionDetail: `Add ${listPhrase(missing)} so recruiters can identify and reach you without friction.`,
    strengthThreshold: 17,
  });
}

function positioningCheck(resume: ParsedResume): CheckDefinition {
  const hasHeadline = hasText(resume.headline);
  const summaryWords = wordCount(resume.summary);
  const hasSummary = summaryWords > 0;
  const focusedSummary = summaryWords >= 30 && summaryWords <= 120;
  const score = (hasHeadline ? 5 : 0) + (focusedSummary ? 10 : hasSummary ? 5 : 0);
  const actions: string[] = [];

  if (!hasHeadline) actions.push('add a role-specific headline');
  if (!hasSummary) actions.push('write a 30–120 word professional summary');
  else if (summaryWords < 30) actions.push('expand the summary with expertise and target outcomes');
  else if (summaryWords > 120) actions.push('trim the summary to its most relevant 30–120 words');

  return createCheck({
    id: 'positioning',
    label: 'Professional positioning',
    score,
    maxScore: 15,
    detail: 'Role-specific headline 5 · focused 30–120 word summary 10',
    strengthTitle: 'Clear professional positioning',
    strengthDetail: `Your headline and ${summaryWords}-word summary quickly establish your value.`,
    suggestionTitle: 'Sharpen your opening',
    suggestionDetail: `${listPhrase(actions)} to make your target role and value clear in the first scan.`,
    strengthThreshold: 12,
  });
}

function experienceCheck(resume: ParsedResume): CheckDefinition {
  const experience = resume.experience ?? [];
  const entryCount = experience.length;
  const completeEntries = experience.filter(
    (entry) => hasText(entry.role) && hasText(entry.company),
  ).length;
  const datedEntries = experience.filter(
    (entry) => hasText(entry.startDate) && (entry.current || hasText(entry.endDate)),
  ).length;
  const highlights = experience.flatMap((entry) => uniqueText(entry.highlights));
  const highlightAverage = entryCount > 0 ? highlights.length / entryCount : 0;
  const hasMeasuredImpact = highlights.some((highlight) =>
    /(?:[$€£]\s*)?\b\d+(?:[.,]\d+)?(?:\s?[%xkmb+]\b|\+)?/i.test(highlight),
  );
  const roleScore = entryCount > 0 ? Math.round((completeEntries / entryCount) * 5) : 0;
  const dateScore = entryCount > 0 ? Math.round((datedEntries / entryCount) * 5) : 0;
  const bulletScore = highlightAverage >= 2 ? 5 : highlightAverage >= 1 ? 3 : 0;
  const score =
    (entryCount > 0 ? 5 : 0) + roleScore + dateScore + bulletScore + (hasMeasuredImpact ? 5 : 0);
  const actions: string[] = [];

  if (entryCount === 0) {
    actions.push('add your most relevant work experience');
  } else {
    if (completeEntries < entryCount) actions.push('name the role and employer for every position');
    if (datedEntries < entryCount) actions.push('include a complete date range for every position');
    if (highlightAverage < 2) actions.push('write at least two achievement bullets per position');
    if (!hasMeasuredImpact)
      actions.push('quantify at least one result with a number or percentage');
  }

  return createCheck({
    id: 'experience',
    label: 'Experience evidence',
    score,
    maxScore: 25,
    detail:
      'Experience present 5 · role and employer 5 · dates 5 · bullet depth 5 · measured impact 5',
    strengthTitle: 'Evidence-rich experience',
    strengthDetail: `${entryCount} ${entryCount === 1 ? 'role is' : 'roles are'} supported by clear, measurable achievements.`,
    suggestionTitle: 'Make your experience more persuasive',
    suggestionDetail: `${listPhrase(actions)} to show scope, ownership, and results.`,
    strengthThreshold: 20,
  });
}

function skillsCheck(resume: ParsedResume): CheckDefinition {
  const skillCount = uniqueText(resume.skills).length;
  const score =
    skillCount >= 8 ? 15 : skillCount >= 5 ? 10 : skillCount >= 3 ? 6 : skillCount > 0 ? 3 : 0;

  return createCheck({
    id: 'skills',
    label: 'Skills coverage',
    score,
    maxScore: 15,
    detail: '1–2 unique skills 3 · 3–4 skills 6 · 5–7 skills 10 · 8+ skills 15',
    strengthTitle: 'Strong keyword coverage',
    strengthDetail: `${skillCount} distinct skills give recruiters and ATS searches useful role keywords.`,
    suggestionTitle: 'Add targeted skills',
    suggestionDetail: `List ${Math.max(0, 8 - skillCount)} more relevant, specific skills to reach the eight-keyword benchmark.`,
    strengthThreshold: 10,
  });
}

function educationCheck(resume: ParsedResume): CheckDefinition {
  const education = resume.education ?? [];
  const completeEntries = education.filter(
    (entry) => hasText(entry.institution) && (hasText(entry.degree) || hasText(entry.field)),
  ).length;
  const score = education.length > 0 ? 3 + Math.round((completeEntries / education.length) * 7) : 0;

  return createCheck({
    id: 'education',
    label: 'Education details',
    score,
    maxScore: 10,
    detail: 'Education section 3 · institution with degree or field 7',
    strengthTitle: 'Complete education history',
    strengthDetail: 'Your education entries clearly identify the institution and area of study.',
    suggestionTitle: 'Complete your education section',
    suggestionDetail:
      education.length === 0
        ? 'Add your most relevant education or training, including the institution and degree or field.'
        : 'Add the institution and degree or field to every education entry.',
    strengthThreshold: 8,
  });
}

function writingCheck(resume: ParsedResume): CheckDefinition {
  const highlights = (resume.experience ?? []).flatMap((entry) =>
    (entry.highlights ?? []).filter(hasText).map((highlight) => highlight.trim()),
  );
  const actionLed = highlights.filter((highlight) => {
    const firstWord = highlight.match(/^[A-Za-z]+/)?.[0].toLocaleLowerCase();
    return firstWord ? ACTION_VERBS.has(firstWord) : false;
  }).length;
  const concise = highlights.filter((highlight) => {
    const words = wordCount(highlight);
    return words >= 5 && words <= 35;
  }).length;
  const uniqueCount = uniqueText(highlights).length;
  const actionScore = highlights.length > 0 ? Math.round((actionLed / highlights.length) * 4) : 0;
  const conciseScore = highlights.length > 0 ? Math.round((concise / highlights.length) * 3) : 0;
  const uniqueScore =
    highlights.length >= 2 ? Math.round((uniqueCount / highlights.length) * 3) : 0;
  const score = actionScore + conciseScore + uniqueScore;
  const actions: string[] = [];

  if (highlights.length < 2) actions.push('add at least two accomplishment bullets');
  if (highlights.length > 0 && actionLed < highlights.length)
    actions.push('start each bullet with a strong action verb');
  if (highlights.length > 0 && concise < highlights.length)
    actions.push('keep each bullet between 5 and 35 words');
  if (highlights.length >= 2 && uniqueCount < highlights.length)
    actions.push('remove repeated bullets');

  return createCheck({
    id: 'writing',
    label: 'Bullet writing quality',
    score,
    maxScore: 10,
    detail: 'Action-led bullets 4 · concise bullets 3 · unique bullets 3',
    strengthTitle: 'Scannable achievement writing',
    strengthDetail: 'Your experience bullets are action-led, concise, and free of repetition.',
    suggestionTitle: 'Tighten your achievement bullets',
    suggestionDetail: `${listPhrase(actions)} so key results are easy to scan.`,
    strengthThreshold: 7,
  });
}

function supportingCheck(resume: ParsedResume): CheckDefinition {
  const hasProject = (resume.projects ?? []).some(
    (project) => hasText(project.name) || hasText(project.description),
  );
  const hasCertification = uniqueText(resume.certifications).length > 0;
  const hasLanguage = uniqueText(resume.languages).length > 0;
  const sections = [
    hasProject ? 'projects' : '',
    hasCertification ? 'certifications' : '',
    hasLanguage ? 'languages' : '',
  ].filter(Boolean);
  const score = sections.length > 0 ? 5 : 0;

  return createCheck({
    id: 'supporting',
    label: 'Supporting evidence',
    score,
    maxScore: 5,
    detail: 'At least one relevant projects, certifications, or languages section 5',
    strengthTitle: 'Useful supporting evidence',
    strengthDetail: `Your ${listPhrase(sections)} section adds context beyond core experience.`,
    suggestionTitle: 'Add relevant supporting evidence',
    suggestionDetail:
      'Add a projects, certifications, or languages section when it strengthens your fit for the target role.',
    strengthThreshold: 5,
  });
}

/**
 * Scores only the structured resume content supplied by the parser. The fixed
 * point values are exposed through `checks` so every score is explainable.
 */
export function analyzeResume(resume: ParsedResume): ResumeInsightResult {
  const definitions = [
    contactCheck(resume),
    positioningCheck(resume),
    experienceCheck(resume),
    skillsCheck(resume),
    educationCheck(resume),
    writingCheck(resume),
    supportingCheck(resume),
  ];
  const score = definitions.reduce((total, check) => total + check.score, 0);
  const checks = definitions.map(
    ({
      strengthTitle: _strengthTitle,
      strengthDetail: _strengthDetail,
      suggestionTitle: _suggestionTitle,
      suggestionDetail: _suggestionDetail,
      strengthThreshold: _strengthThreshold,
      ...check
    }) => check,
  );
  const strengths = definitions
    .filter((check) => check.score >= check.strengthThreshold)
    .map((check) => ({
      id: check.id,
      title: check.strengthTitle,
      detail: check.strengthDetail,
    }));
  const suggestions = definitions
    .filter((check) => check.score < check.maxScore)
    .map((check) => ({
      id: check.id,
      title: check.suggestionTitle,
      detail: check.suggestionDetail,
      impact: check.maxScore - check.score,
    }))
    .sort((left, right) => right.impact - left.impact);

  return {
    score: Math.max(0, Math.min(100, score)),
    label: scoreLabel(score),
    checks,
    strengths,
    suggestions,
  };
}
