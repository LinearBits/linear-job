import {
  canonicalSkill,
  extractSkillNames,
  skillDedupKey,
  skillLabel,
} from '@jobs/shell/jobs/data/skillSpans';
import type { ResumeMapping, ResumeVariant } from '../data/resumesApi';
import { resumePlainText } from '../export/resumePlainText';
import { termPattern } from '../coach/resumeCoach';

/** The job the studio is tailoring toward: everything scores against it. */
export interface TargetJob {
  role: string;
  company: string;
  description: string;
  /** A focus track the deterministic reorder favours (java, python, frontend…). */
  focus: string;
  /** Set when the target came from a tracked application. */
  jobId?: string | undefined;
  updatedAt: string;
}

export const EMPTY_TARGET: TargetJob = {
  role: '',
  company: '',
  description: '',
  focus: '',
  updatedAt: '',
};

const STORAGE_PREFIX = 'jobs.resume.target.v1.';
export const MAX_JOB_DESCRIPTION = 8000;

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readTargetJob(resumeId: string): TargetJob | null {
  try {
    const raw = storage()?.getItem(STORAGE_PREFIX + resumeId);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TargetJob>;
    return {
      role: typeof parsed.role === 'string' ? parsed.role : '',
      company: typeof parsed.company === 'string' ? parsed.company : '',
      description:
        typeof parsed.description === 'string'
          ? parsed.description.slice(0, MAX_JOB_DESCRIPTION)
          : '',
      focus: typeof parsed.focus === 'string' ? parsed.focus : '',
      jobId: typeof parsed.jobId === 'string' ? parsed.jobId : undefined,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
    };
  } catch {
    return null;
  }
}

export function writeTargetJob(resumeId: string, job: TargetJob | null): void {
  try {
    const store = storage();
    if (!store) return;
    if (!job || !hasTarget(job)) store.removeItem(STORAGE_PREFIX + resumeId);
    else store.setItem(STORAGE_PREFIX + resumeId, JSON.stringify(job));
  } catch {
    // Private windows and full quotas only lose the convenience.
  }
}

export function forgetTargetJob(resumeId: string): void {
  writeTargetJob(resumeId, null);
}

export function hasTarget(job: TargetJob | null | undefined): job is TargetJob {
  return Boolean(job && (job.role.trim() || job.description.trim()));
}

export function targetLabel(job: TargetJob): string {
  const role = job.role.trim();
  const company = job.company.trim();
  if (role && company) return `${role} · ${company}`;
  return role || company || 'Target job';
}

// ── Keywords ─────────────────────────────────────────────────────────────────

export interface TargetKeyword {
  /** Display label ("Kubernetes"). */
  label: string;
  /** Dedup key shared with the résumé side ("kubernetes"). */
  key: string;
  requirement?: string | undefined;
  priority?: 'Required' | 'Preferred' | 'Mentioned' | undefined;
  /** 2 when the posting repeats it or names it as a requirement. */
  weight: 1 | 2;
}

// Acronyms that read as tech in a posting but are not skills.
const ACRONYM_STOP = new Set([
  'US',
  'USA',
  'UK',
  'EU',
  'EEO',
  'EOE',
  'HR',
  'PTO',
  'CEO',
  'CTO',
  'CFO',
  'COO',
  'VP',
  'OK',
  'AM',
  'PM',
  'ID',
  'IT',
  'LLC',
  'INC',
  'FAQ',
  'TBD',
  'WFH',
  'ADA',
  'GPA',
  'BA',
  'BS',
  'MS',
  'MBA',
  'PHD',
  'II',
  'III',
  'IV',
  'NYC',
  'SF',
  'LA',
  'DC',
  'OTE',
  'K',
  'W2',
]);

const REQUIREMENT_LINE =
  /\b(require[sd]?|requirements?|must|qualifications?|you have|you bring|experience (with|in)|proficien|expert|strong)\b/i;

function globalTermRegex(pattern: RegExp): RegExp {
  return new RegExp(
    pattern.source,
    pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`,
  );
}

/**
 * The skills a posting asks for, strongest first: the Jobs skill vocabulary
 * (encyclopedia names and aliases) plus capitalised acronyms the vocabulary
 * doesn't know yet (gRPC, SOC2, ETL). Deterministic — no AI.
 */
export function extractTargetKeywords(description: string, max = 30): TargetKeyword[] {
  const text = description.slice(0, MAX_JOB_DESCRIPTION);
  if (!text.trim()) return [];
  const lines = text
    .split(/\n|(?<=[.;])\s+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const preferred = /\b(preferred|nice to have|bonus|optional|a plus|desirable)\b/i;

  const out = new Map<string, TargetKeyword>();
  const add = (label: string, acronym = false) => {
    const key = skillDedupKey(label);
    if (!key || out.has(key)) return;
    const pattern = termPattern(label);
    const iter = text.matchAll(globalTermRegex(pattern));
    const seenTwice = !iter.next().done && !iter.next().done;
    const mentions = lines.filter((line) => pattern.test(line));
    const required = mentions.find((line) => REQUIREMENT_LINE.test(line) && !preferred.test(line));
    const preference = mentions.find((line) => preferred.test(line));
    if (!required && !preference && (acronym || /^(?:qa|apis?)$/i.test(label))) return;
    const priority = required ? 'Required' : preference ? 'Preferred' : 'Mentioned';
    const weight: 1 | 2 = seenTwice || required ? 2 : 1;
    out.set(key, {
      label: skillLabel(label),
      key,
      weight,
      priority,
      requirement: required ?? preference ?? mentions[0],
    });
  };

  for (const name of extractSkillNames(text, max)) add(name);
  for (const line of lines) {
    const list = line.match(
      /^(?:required|requirements?|preferred|nice to have|skills|must have)\s*:\s*(.+)$/i,
    );
    if (!list) continue;
    for (const item of list[1]!.split(/[,;]|\band\b/i)) {
      const name = canonicalSkill(item.trim().replace(/\.$/, ''));
      if (name) add(name);
    }
  }
  for (const match of text.matchAll(/\b([A-Z][A-Za-z0-9]*[A-Z0-9][A-Za-z0-9+#/.-]*)\b/g)) {
    if (out.size >= max) break;
    const token = match[1]!.replace(/[./-]+$/, '');
    if (token.length < 2 || token.length > 12) continue;
    if (ACRONYM_STOP.has(token.toUpperCase())) continue;
    // CamelCase/ACRONYM tokens only: "GraphQL", "SOC2", "gRPC" — not "The".
    if (!/[A-Z].*[A-Z0-9]/.test(token.slice(1)) && !/^[A-Z0-9]{2,}$/.test(token)) continue;
    add(token, true);
  }
  return [...out.values()].sort((a, b) => b.weight - a.weight).slice(0, max);
}

export interface KeywordCoverage {
  covered: TargetKeyword[];
  missing: TargetKeyword[];
  /** 0–100, requirement-weighted. */
  score: number;
}

function resumeTerms(mapping: ResumeMapping): { text: string; keys: Set<string> } {
  const text = resumePlainText(mapping);
  const keys = new Set<string>();
  for (const skill of mapping.skills ?? []) {
    if (skill.name?.trim()) keys.add(skillDedupKey(skill.name));
  }
  for (const name of extractSkillNames(text, 400)) keys.add(skillDedupKey(name));
  return { text, keys };
}

/** Which of the posting's keywords the résumé already proves, and a 0–100 match. */
export function keywordCoverage(
  mapping: ResumeMapping,
  keywords: readonly TargetKeyword[],
): KeywordCoverage {
  if (keywords.length === 0) return { covered: [], missing: [], score: 0 };
  const { text, keys } = resumeTerms(mapping);
  const covered: TargetKeyword[] = [];
  const missing: TargetKeyword[] = [];
  let have = 0;
  let total = 0;
  for (const keyword of keywords) {
    total += keyword.weight;
    if (keys.has(keyword.key) || termPattern(keyword.label).test(text)) {
      covered.push(keyword);
      have += keyword.weight;
    } else {
      missing.push(keyword);
    }
  }
  return { covered, missing, score: Math.round((have / total) * 100) };
}

// ── Tailoring checklist ──────────────────────────────────────────────────────

export interface TailorStep {
  id: 'target' | 'coverage' | 'summary' | 'skills' | 'variant';
  label: string;
  done: boolean;
  detail: string;
}

const ROLE_STOP = new Set(['senior', 'junior', 'staff', 'lead', 'principal', 'ii', 'iii', 'the']);
const ROLE_NOUNS = new Set([
  'engineer',
  'developer',
  'manager',
  'analyst',
  'specialist',
  'architect',
  'scientist',
  'designer',
  'consultant',
]);

/**
 * The words of a role title worth finding in a summary: its discipline
 * ("Platform", "Backend"), falling back to the noun only when the title has
 * nothing else ("Engineer").
 */
function roleWords(role: string): string[] {
  const words = role
    .toLowerCase()
    .split(/[^\p{L}\p{N}+#]+/u)
    .filter((word) => word.length > 2 && !ROLE_STOP.has(word));
  const discipline = words.filter((word) => !ROLE_NOUNS.has(word));
  return discipline.length ? discipline : words;
}

export function tailoringChecklist(
  mapping: ResumeMapping,
  target: TargetJob | null,
  coverage: KeywordCoverage,
  variants: readonly ResumeVariant[],
): TailorStep[] {
  const set = hasTarget(target);
  const role = target?.role.trim() ?? '';
  const words = roleWords(role);
  const summary = (mapping.summary ?? '').toLowerCase();
  const summaryHit = words.length > 0 && words.some((word) => summary.includes(word));
  const topSkills = (mapping.skills ?? []).slice(0, 6).map((skill) => skillDedupKey(skill.name));
  const wanted = new Set(coverage.covered.concat(coverage.missing).map((k) => k.key));
  const topHits = topSkills.filter((key) => wanted.has(key)).length;
  const saved = variants.some(
    (variant) => Boolean(role) && variant.targetRole.trim().toLowerCase() === role.toLowerCase(),
  );
  return [
    {
      id: 'target',
      label: 'Set the target job',
      done: set,
      detail: set ? targetLabel(target) : 'Paste a posting or pick one you track.',
    },
    {
      id: 'coverage',
      label: 'Cover 70% of its keywords',
      done: set && coverage.score >= 70,
      detail: set
        ? `${coverage.score}% covered · ${coverage.missing.length} missing`
        : 'Needs a job description.',
    },
    {
      id: 'summary',
      label: 'Name the role in your summary',
      done: summaryHit,
      detail: role ? `Mention “${role}” or its focus.` : 'Set a role title first.',
    },
    {
      id: 'skills',
      label: 'Lead with matching skills',
      done: set && wanted.size > 0 && topHits >= Math.min(3, wanted.size),
      detail: `${topHits} of your first 6 skills match.`,
    },
    {
      id: 'variant',
      label: 'Save a tailored variant',
      done: saved,
      detail: saved ? 'Saved — export it from Variants.' : 'Keep this version for the job.',
    },
  ];
}

// ── Deterministic tailoring ──────────────────────────────────────────────────

function keywordHits(text: string, patterns: readonly RegExp[]): number {
  let hits = 0;
  for (const pattern of patterns) if (pattern.test(text)) hits += 1;
  return hits;
}

/**
 * The instant, no-AI tailor: skills the posting asks for move to the front,
 * and inside every role and project the bullets that prove them rise to the
 * top. Roles keep their chronology — reordering jobs reads as hiding dates.
 */
export function reorderForKeywords(
  mapping: ResumeMapping,
  keywords: readonly string[],
): ResumeMapping {
  const patterns = keywords.filter((k) => k.trim()).map((k) => termPattern(k));
  if (patterns.length === 0) return mapping;
  const rankBullets = <T extends { text: string; tags: string[] }>(bullets: T[]): T[] =>
    bullets
      .map((bullet, index) => ({
        bullet,
        index,
        score: keywordHits(`${bullet.text} ${bullet.tags.join(' ')}`, patterns),
      }))
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .map(({ bullet }) => bullet);
  const skills = (mapping.skills ?? [])
    .map((skill, index) => ({
      skill,
      index,
      score: keywordHits(`${skill.name} ${skill.tags.join(' ')}`, patterns),
    }))
    .sort((a, b) => Number(b.score > 0) - Number(a.score > 0) || a.index - b.index)
    .map(({ skill }) => skill);
  const projects = (mapping.projects ?? [])
    .map((project, index) => ({
      project: { ...project, bullets: rankBullets(project.bullets ?? []) },
      index,
      score: keywordHits(
        `${project.name} ${project.tags.join(' ')} ${(project.bullets ?? []).map((b) => b.text).join(' ')}`,
        patterns,
      ),
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ project }) => project);
  return {
    ...mapping,
    skills,
    experience: (mapping.experience ?? []).map((role) => ({
      ...role,
      bullets: rankBullets(role.bullets ?? []),
    })),
    projects,
  };
}
