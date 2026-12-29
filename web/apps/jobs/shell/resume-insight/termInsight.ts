import type { AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import type { ResumeMapping } from '@/platform/api/resumesApi';
import { termPattern, type TermFinder } from './terms';
import { skillDedupKey, skillEntryFor, skillIdFor, skillLabel } from './vocabulary';

/**
 * Who is reading the résumé. A candidate rehearses the questions with answers;
 * an interviewer asks them and needs to know what a good answer covers.
 */
export type InsightAudience = 'candidate' | 'interviewer';

interface TermMention {
  id: string;
  /** "Staff Engineer · Datacore", or the project's name. */
  where: string;
  when: string;
  text: string;
}

export interface TermQuestion {
  id: string;
  question: string;
  /** Written from this résumé, rather than about the term in general. */
  personal: boolean;
  level: string;
  why: string;
  answer: string;
  listenFor: readonly string[];
  redFlags: readonly string[];
  followUps: readonly string[];
}

export interface TermInsight {
  key: string;
  name: string;
  /** The résumé's own category for the skill, or the encyclopedia's kind. */
  kind: string;
  about: string;
  uses: readonly string[];
  /** Where the résumé shows the term at work, most recent first. */
  mentions: TermMention[];
  roles: number;
  projects: number;
  listed: boolean;
  questions: TermQuestion[];
  /** Tech Encyclopedia id; null for a term it does not cover. */
  encyclopediaId: string | null;
  icon: string | undefined;
}

const QUOTE_LIMIT = 150;
/** What readers call a skill group the résumé did not name. */
const SAYS_NOTHING = /^(?:general|other|skills?|misc(?:ellaneous)?)$/i;

function quote(text: string): string {
  const clean = text.trim().replace(/[.;,\s]+$/, '');
  if (clean.length <= QUOTE_LIMIT) return clean;
  return `${clean.slice(0, clean.lastIndexOf(' ', QUOTE_LIMIT)).trimEnd()}…`;
}

function dateSpan(start: string | undefined, end: string | undefined): string {
  return [start, end]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(' – ');
}

function personalQuestion(name: string, mentions: TermMention[], listed: boolean): string | null {
  const latest = mentions[0];
  if (latest) {
    return `“${quote(latest.text)}”: what was your part in this, and what would you do differently now?`;
  }
  return listed ? `You list ${name}. Where did you last use it, and what for?` : null;
}

function plainQuestion(id: string, question: string, personal: boolean): TermQuestion {
  return {
    id,
    question,
    personal,
    level: '',
    why: '',
    answer: '',
    listenFor: [],
    redFlags: [],
    followUps: [],
  };
}

/**
 * Everything worth showing about one term of one résumé. Read from the résumé
 * itself, the note its upload left, and the Tech Encyclopedia: no request, no
 * model call.
 */
export function termInsight(
  key: string,
  resume: Partial<ResumeMapping>,
  finder: TermFinder,
  runtime: AppRuntime = currentAppRuntime(),
): TermInsight {
  const id = skillDedupKey(key, runtime);
  const entry = skillEntryFor(key, runtime);
  const note = finder.note(key);
  const literal = termPattern(key);
  const names = (text: string): boolean => {
    if (finder.find(text).some((span) => skillDedupKey(span.key, runtime) === id)) return true;
    literal.lastIndex = 0;
    return !skillIdFor(key, runtime) && literal.test(text);
  };

  const mentions: TermMention[] = [];
  let roles = 0;
  let projects = 0;
  (resume.experience ?? []).forEach((job, i) => {
    const used = job.bullets.filter((bullet) => names(bullet.text));
    if (used.length === 0) return;
    roles += 1;
    used.forEach((bullet, j) =>
      mentions.push({
        id: `job-${i}-${j}`,
        where: [job.role, job.company].filter(Boolean).join(' · '),
        when: dateSpan(job.start, job.end || (job.current ? 'Present' : '')),
        text: bullet.text,
      }),
    );
  });
  (resume.projects ?? []).forEach((project, i) => {
    const used = project.bullets.filter((bullet) => names(bullet.text));
    if (
      used.length === 0 &&
      !(project.tags ?? []).some((tag) => skillDedupKey(tag, runtime) === id)
    )
      return;
    projects += 1;
    used.forEach((bullet, j) =>
      mentions.push({ id: `project-${i}-${j}`, where: project.name, when: '', text: bullet.text }),
    );
  });

  const listing = resume.skills?.find((skill) => skillDedupKey(skill.name, runtime) === id);
  const name = entry?.name || note?.term || skillLabel(key, runtime);
  const personal = personalQuestion(name, mentions, Boolean(listing));
  const questions: TermQuestion[] = [
    ...(personal ? [plainQuestion('evidence', personal, true)] : []),
    ...(note?.ask ?? []).map((ask, i) => plainQuestion(`note-${i}`, ask, true)),
    ...(entry?.interviewQuestions ?? []).map((q) => ({
      id: q.id,
      question: q.question,
      personal: false,
      level: q.difficulty,
      why: q.whyAsked,
      answer: q.conciseAnswer,
      listenFor: q.keyPoints,
      redFlags: q.redFlags,
      followUps: q.followUps,
    })),
  ];
  if (entry && !entry.interviewQuestions?.length) {
    (entry?.interviewAngles ?? []).forEach((angle, i) =>
      questions.push({
        ...plainQuestion(`${entry.id}-angle-${i}`, angle.prompt, false),
        answer: angle.notes ?? '',
      }),
    );
  }

  return {
    key,
    name,
    kind: [listing?.category, entry?.kind].find((kind) => kind && !SAYS_NOTHING.test(kind)) ?? '',
    about: entry?.summary || note?.what || '',
    uses: entry?.whenToUse ?? [],
    mentions,
    roles,
    projects,
    listed: Boolean(listing),
    questions,
    encyclopediaId: entry?.id ?? null,
    icon: entry?.icon,
  };
}

/** "Used in 2 roles and 1 project, last at Datacore (2022 – Present)". */
export function usageLine({ roles, projects, mentions, listed }: TermInsight): string {
  const counts = [
    roles ? `${roles} ${roles === 1 ? 'role' : 'roles'}` : '',
    projects ? `${projects} ${projects === 1 ? 'project' : 'projects'}` : '',
  ].filter(Boolean);
  if (counts.length === 0) {
    return listed ? 'Listed as a skill. No role or project describes using it.' : '';
  }
  const latest = mentions[0];
  const where = latest?.where ? `, most recently ${latest.where}` : '';
  return `Used in ${counts.join(' and ')}${where}${latest?.when ? ` (${latest.when})` : ''}`;
}
