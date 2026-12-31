import type {
  AtsScoreBreakdown,
  ResumeInsightCheck,
  ResumeInsightStatus,
  ResumeInsightStrength,
  ResumeInsightSuggestion,
  ResumeMapping,
} from './types';

/**
 * The one résumé strength score, shared by Learn (interview room, dashboard)
 * and the Jobs résumé studio (editor, library cards, Prepare). Jobs translates
 * its structured résumé through `toLearnResumeMapping` and scores it here, so
 * every surface shows the same number for the same résumé. Deterministic and
 * cheap enough to run on every keystroke; a job-specific match is the server's
 * `/api/jobs/ats-score`, not this.
 */

/** Strong leading verbs for an accomplishment bullet, lowercased. */
const ACTION_VERBS: ReadonlySet<string> = new Set([
  'accelerated',
  'achieved',
  'analyzed',
  'architected',
  'authored',
  'automated',
  'boosted',
  'built',
  'championed',
  'coordinated',
  'created',
  'cut',
  'delivered',
  'deployed',
  'designed',
  'developed',
  'directed',
  'drove',
  'eliminated',
  'enabled',
  'engineered',
  'established',
  'expanded',
  'founded',
  'generated',
  'grew',
  'guided',
  'implemented',
  'improved',
  'increased',
  'introduced',
  'launched',
  'led',
  'managed',
  'mentored',
  'migrated',
  'negotiated',
  'optimized',
  'orchestrated',
  'overhauled',
  'oversaw',
  'owned',
  'produced',
  'redesigned',
  'reduced',
  'refactored',
  'resolved',
  'saved',
  'scaled',
  'shipped',
  'simplified',
  'spearheaded',
  'standardized',
  'streamlined',
  'transformed',
  'wrote',
]);

const IMPACT_METRIC_REGEX =
  /(?:[$€£]\s*)?\b\d+(?:[.,]\d+)?(?:\s?(?:[%xkmb+]|million|billion)\b|\+|%)?|\b\d+\+?\s*(?:users|customers|requests|events|queries|nodes|ms|seconds|minutes|teams|engineers|rps|tb|gb)\b/i;

/** Words in a bullet past which recruiters stop reading it in one pass. */
const LONG_BULLET_WORDS = 35;

/** A bullet reads as quantified when it carries a number, %, or money amount. */
export function hasImpactMetric(text: string): boolean {
  return IMPACT_METRIC_REGEX.test(text);
}

/** True when the bullet opens with a strong past-tense action verb. */
export function startsWithActionVerb(text: string): boolean {
  const first = text
    .trim()
    .match(/^[A-Za-z]+/)?.[0]
    ?.toLowerCase();
  return first ? ACTION_VERBS.has(first) : false;
}

/** Share of bullets that carry a metric: 'good' at half or more, 'warn' from a fifth. */
export function quantificationStatus(bullets: readonly string[]): 'good' | 'warn' | 'bad' {
  const filled = bullets.filter(hasText);
  if (filled.length === 0) return 'bad';
  const ratio = filled.filter(hasImpactMetric).length / filled.length;
  if (ratio >= 0.5) return 'good';
  return ratio >= 0.2 ? 'warn' : 'bad';
}

interface CheckDefinition extends ResumeInsightCheck {
  strengthTitle: string;
  strengthDetail: string;
  suggestionTitle: string;
  suggestionDetail: string;
  strengthThreshold: number;
}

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
    const key = value.trim().toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function statusFor(score: number, maxScore: number): ResumeInsightStatus {
  if (score <= 0) return 'missing';
  return score >= maxScore ? 'complete' : 'partial';
}

function listPhrase(items: string[]): string {
  if (items.length <= 1) return items[0] ?? 'the missing details';
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

/** The word that goes with a strength score everywhere it is shown. */
export function strengthLabel(
  score: number,
): 'Excellent' | 'Strong' | 'Building' | 'Needs attention' {
  if (score >= 85) return 'Excellent';
  if (score >= 70) return 'Strong';
  if (score >= 50) return 'Building';
  return 'Needs attention';
}

function collectBullets(resume: ResumeMapping): string[] {
  const out: string[] = [];
  for (const entry of resume.experience ?? []) {
    if (entry.bullets && entry.bullets.length > 0) {
      for (const b of entry.bullets) {
        if (hasText(b.text)) out.push(b.text.trim());
      }
    } else if (entry.highlights && entry.highlights.length > 0) {
      for (const h of entry.highlights) {
        if (hasText(h)) out.push(h.trim());
      }
    }
  }
  return out;
}

function contactCheck(resume: ResumeMapping): CheckDefinition {
  const emailIsValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(resume.contact?.email?.trim() ?? '');
  const phoneIsValid = (resume.contact?.phone?.match(/\d/g)?.length ?? 0) >= 7;
  const links = uniqueText(resume.contact?.links);
  const missing: string[] = [];
  let score = 0;

  if (hasText(resume.contact?.name)) score += 4;
  else missing.push('your full name');
  if (emailIsValid) score += 6;
  else missing.push('a valid professional email');
  if (phoneIsValid) score += 4;
  else missing.push('a reachable phone number');
  if (hasText(resume.contact?.location)) score += 3;
  else missing.push('your city or region');
  if (links.length > 0) score += 3;
  else missing.push('a portfolio, GitHub, or LinkedIn link');

  return {
    id: 'contact',
    label: 'Contact foundation',
    score,
    maxScore: 20,
    status: statusFor(score, 20),
    detail: 'Name 4 · email 6 · phone 4 · location 3 · professional link 3',
    strengthTitle: 'Recruiter-ready contact block',
    strengthDetail: 'Your essential contact details are present and easy for an ATS to identify.',
    suggestionTitle: 'Complete your contact block',
    suggestionDetail: `Add ${listPhrase(missing)} so recruiters can identify and reach you without friction.`,
    strengthThreshold: 17,
  };
}

function positioningCheck(resume: ResumeMapping): CheckDefinition {
  const hasHeadline = hasText(resume.headline);
  const summaryWords = wordCount(resume.summary);
  const hasSummary = summaryWords > 0;
  const focusedSummary = summaryWords >= 25 && summaryWords <= 120;
  const score = (hasHeadline ? 5 : 0) + (focusedSummary ? 10 : hasSummary ? 5 : 0);
  const actions: string[] = [];

  if (!hasHeadline) actions.push('add a role-specific headline');
  if (!hasSummary) actions.push('write a 30–120 word professional summary');
  else if (summaryWords < 25)
    actions.push('expand the summary with core expertise and target outcomes');
  else if (summaryWords > 120) actions.push('trim the summary to its most relevant 30–120 words');

  return {
    id: 'positioning',
    label: 'Professional positioning',
    score,
    maxScore: 15,
    status: statusFor(score, 15),
    detail: 'Role-specific headline 5 · focused 30–120 word summary 10',
    strengthTitle: 'Clear professional positioning',
    strengthDetail: `Your headline and ${summaryWords}-word summary quickly establish your engineering value.`,
    suggestionTitle: 'Sharpen your opening',
    suggestionDetail: `Please ${listPhrase(actions)} to make your target role and value clear in the first scan.`,
    strengthThreshold: 10,
  };
}

function experienceCheck(resume: ResumeMapping): CheckDefinition {
  const experience = resume.experience ?? [];
  const entryCount = experience.length;
  const completeEntries = experience.filter(
    (entry) => hasText(entry.role) && hasText(entry.company),
  ).length;
  const datedEntries = experience.filter(
    (entry) => hasText(entry.start) && Boolean(entry.current || hasText(entry.end)),
  ).length;
  const highlights = collectBullets(resume);
  const highlightAverage = entryCount > 0 ? highlights.length / entryCount : 0;
  const quantified = highlights.filter(hasImpactMetric).length;
  const quantifiedShare = highlights.length > 0 ? quantified / highlights.length : 0;
  const impactScore =
    quantifiedShare >= 0.5 ? 5 : quantifiedShare >= 0.25 ? 3 : quantified > 0 ? 2 : 0;
  const roleScore = entryCount > 0 ? Math.round((completeEntries / entryCount) * 5) : 0;
  const dateScore = entryCount > 0 ? Math.round((datedEntries / entryCount) * 5) : 0;
  const bulletScore = highlightAverage >= 2 ? 5 : highlightAverage >= 1 ? 3 : 0;
  const score = (entryCount > 0 ? 5 : 0) + roleScore + dateScore + bulletScore + impactScore;
  const actions: string[] = [];

  if (entryCount === 0) {
    actions.push('add your most relevant work experience');
  } else {
    if (completeEntries < entryCount) actions.push('name the role and employer for every position');
    if (datedEntries < entryCount) actions.push('include a complete date range for every position');
    if (highlightAverage < 2) actions.push('write at least two achievement bullets per position');
    if (impactScore < 5)
      actions.push('quantify at least half your bullets with a number, percentage, or amount');
  }

  return {
    id: 'experience',
    label: 'Experience evidence',
    score,
    maxScore: 25,
    status: statusFor(score, 25),
    detail:
      'Experience present 5 · role and employer 5 · dates 5 · bullet depth 5 · measured impact 5',
    strengthTitle: 'Evidence-rich experience',
    strengthDetail: `${entryCount} ${entryCount === 1 ? 'role is' : 'roles are'} supported by clear, measurable achievements.`,
    suggestionTitle: 'Make your experience more persuasive',
    suggestionDetail: `Please ${listPhrase(actions)} to show scope, ownership, and results.`,
    strengthThreshold: 20,
  };
}

function skillsCheck(resume: ResumeMapping): CheckDefinition {
  const skillCount = uniqueText(resume.skills).length;
  const score =
    skillCount >= 8 ? 15 : skillCount >= 5 ? 10 : skillCount >= 3 ? 6 : skillCount > 0 ? 3 : 0;

  return {
    id: 'skills',
    label: 'Skills coverage',
    score,
    maxScore: 15,
    status: statusFor(score, 15),
    detail: '1–2 unique skills 3 · 3–4 skills 6 · 5–7 skills 10 · 8+ skills 15',
    strengthTitle: 'Strong keyword coverage',
    strengthDetail: `${skillCount} distinct skills give recruiters and ATS searches useful role keywords.`,
    suggestionTitle: 'Add targeted skills',
    suggestionDetail: `List ${Math.max(0, 8 - skillCount)} more relevant, specific skills to reach the eight-keyword benchmark.`,
    strengthThreshold: 10,
  };
}

function educationCheck(resume: ResumeMapping): CheckDefinition {
  const education = resume.education ?? [];
  const completeEntries = education.filter(
    (entry) => hasText(entry.school) && Boolean(hasText(entry.degree) || hasText(entry.field)),
  ).length;
  const score = education.length > 0 ? 3 + Math.round((completeEntries / education.length) * 7) : 0;

  return {
    id: 'education',
    label: 'Education details',
    score,
    maxScore: 10,
    status: statusFor(score, 10),
    detail: 'Education section 3 · institution with degree or field 7',
    strengthTitle: 'Complete education history',
    strengthDetail: 'Your education entries clearly identify the institution and area of study.',
    suggestionTitle: 'Complete your education section',
    suggestionDetail:
      education.length === 0
        ? 'Add your most relevant education or training, including the institution and degree or field.'
        : 'Add the institution and degree or field to every education entry.',
    strengthThreshold: 8,
  };
}

function writingCheck(resume: ResumeMapping): CheckDefinition {
  const highlights = collectBullets(resume);
  const actionLed = highlights.filter(startsWithActionVerb).length;
  const concise = highlights.filter((highlight) => {
    const words = wordCount(highlight);
    return words >= 5 && words <= LONG_BULLET_WORDS;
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

  return {
    id: 'writing',
    label: 'Bullet writing quality',
    score,
    maxScore: 10,
    status: statusFor(score, 10),
    detail: 'Action-led bullets 4 · concise bullets 3 · unique bullets 3',
    strengthTitle: 'Scannable achievement writing',
    strengthDetail: 'Your experience bullets are action-led, concise, and free of repetition.',
    suggestionTitle: 'Tighten your achievement bullets',
    suggestionDetail: `Please ${listPhrase(actions)} so key results are easy to scan.`,
    strengthThreshold: 7,
  };
}

function supportingCheck(resume: ResumeMapping): CheckDefinition {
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

  return {
    id: 'supporting',
    label: 'Supporting evidence',
    score,
    maxScore: 5,
    status: statusFor(score, 5),
    detail: 'At least one relevant projects, certifications, or languages section 5',
    strengthTitle: 'Useful supporting evidence',
    strengthDetail: `Your ${listPhrase(sections)} section adds context beyond core experience.`,
    suggestionTitle: 'Add relevant supporting evidence',
    suggestionDetail:
      'Add a projects, certifications, or languages section when it strengthens your fit for the target role.',
    strengthThreshold: 5,
  };
}

function scalePct(score: number, maxScore: number): number {
  if (maxScore <= 0) return 0;
  return Math.round((score / maxScore) * 100);
}

export function calculateClientAtsScore(resume: ResumeMapping): AtsScoreBreakdown {
  const definitions = [
    contactCheck(resume),
    positioningCheck(resume),
    experienceCheck(resume),
    skillsCheck(resume),
    educationCheck(resume),
    writingCheck(resume),
    supportingCheck(resume),
  ];

  const rawTotal = definitions.reduce((acc, item) => acc + item.score, 0);
  const overallScore = Math.max(0, Math.min(100, rawTotal));

  const checks: ResumeInsightCheck[] = definitions.map((d) => ({
    id: d.id,
    label: d.label,
    score: d.score,
    maxScore: d.maxScore,
    status: d.status,
    detail: d.detail,
  }));

  const insightStrengths: ResumeInsightStrength[] = definitions
    .filter((d) => d.score >= d.strengthThreshold)
    .map((d) => ({
      id: d.id,
      title: d.strengthTitle,
      detail: d.strengthDetail,
    }));

  const suggestions: ResumeInsightSuggestion[] = definitions
    .filter((d) => d.score < d.maxScore)
    .map((d) => ({
      id: d.id,
      title: d.suggestionTitle,
      detail: d.suggestionDetail,
      impact: d.maxScore - d.score,
    }))
    .sort((a, b) => b.impact - a.impact);

  const strengths = insightStrengths.map((s) => `${s.title}: ${s.detail}`);
  const gaps = suggestions.map((s) => `${s.title} (+${s.impact} pts)`);
  const actionableTips = suggestions.map((s) => s.detail);

  return {
    overallScore,
    label: strengthLabel(overallScore),
    contactScore: scalePct(definitions[0]?.score ?? 0, definitions[0]?.maxScore ?? 20),
    summaryScore: scalePct(definitions[1]?.score ?? 0, definitions[1]?.maxScore ?? 15),
    experienceScore: scalePct(definitions[2]?.score ?? 0, definitions[2]?.maxScore ?? 25),
    skillsScore: scalePct(definitions[3]?.score ?? 0, definitions[3]?.maxScore ?? 15),
    educationScore: scalePct(definitions[4]?.score ?? 0, definitions[4]?.maxScore ?? 10),
    writingScore: scalePct(definitions[5]?.score ?? 0, definitions[5]?.maxScore ?? 10),
    checks,
    insightStrengths,
    suggestions,
    strengths,
    gaps,
    actionableTips,
  };
}
