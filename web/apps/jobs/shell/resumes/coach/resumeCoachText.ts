import { escapeRegExp } from '@linearbits/shared/escapeRegExp';
import type { ResumeMapping } from '../data/resumesApi';
import { bulletList } from '../resumeEditorHelpers';

export type CoachSeverity = 'critical' | 'warning' | 'info';

export type CoachCheckId =
  | 'weak-language'
  | 'repeated-verb'
  | 'tense'
  | 'passive'
  | 'buzzword'
  | 'pronoun'
  | 'bullet-length'
  | 'timeline'
  | 'dates'
  | 'skills'
  | 'contact'
  | 'summary';

export interface CoachFinding {
  id: string;
  check: CoachCheckId;
  severity: CoachSeverity;
  title: string;
  detail: string;
  fieldPath?: string | undefined;
  /** The words the finding is about, quoted back in the panel. */
  excerpt?: string | undefined;
  suggestion?: string | undefined;
}

export const COACH_CHECKS: Readonly<Record<CoachCheckId, { label: string; blurb: string }>> = {
  'weak-language': {
    label: 'Weak phrasing',
    blurb: 'Duty language (“responsible for”, “helped”) hides what you did.',
  },
  'repeated-verb': {
    label: 'Repeated verbs',
    blurb: 'The same opening verb over and over reads as a template.',
  },
  tense: { label: 'Tense', blurb: 'Past roles read in past tense; the current one in present.' },
  passive: { label: 'Passive voice', blurb: 'Lead with who acted: you.' },
  buzzword: { label: 'Buzzwords', blurb: 'Claims a reader can’t verify. Show it instead.' },
  pronoun: { label: 'Pronouns', blurb: 'Résumés drop “I”, “my” and “we”.' },
  'bullet-length': { label: 'Bullet length', blurb: 'One to two lines a bullet scans best.' },
  timeline: { label: 'Timeline', blurb: 'Gaps and overlaps a reader will ask about.' },
  dates: { label: 'Dates', blurb: 'Dates a parser or a reader can’t read.' },
  skills: { label: 'Skill evidence', blurb: 'Skills your bullets prove — and ones they don’t.' },
  contact: { label: 'Contact', blurb: 'How a recruiter reaches you.' },
  summary: { label: 'Summary', blurb: 'Two or three lines on what you do.' },
};

export function clean(value: string | undefined | null): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

export function words(value: string): string[] {
  return clean(value).match(/[\p{L}\p{N}]+(?:['’.+#-][\p{L}\p{N}+#]+)*/gu) ?? [];
}

export function firstWord(value: string): string {
  const match = clean(value)
    .replace(/^[-•*·▪◦–—\s]+/, '')
    .match(/^[\p{L}]+/u);
  return match ? match[0].toLowerCase() : '';
}

export function excerptOf(value: string, max = 90): string {
  const text = clean(value);
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** Whole-term match that also works for terms like `C++`, `C#`, `Node.js`. */
export function termPattern(term: string): RegExp {
  const escaped = escapeRegExp(term.trim());
  return new RegExp(`(^|[^\\p{L}\\p{N}+#])${escaped}(?=$|[^\\p{L}\\p{N}+#])`, 'iu');
}

export interface CoachBullet {
  text: string;
  path: string;
  owner: string;
  /** True for the role you hold now (its bullets read in present tense). */
  current: boolean;
  section: 'experience' | 'projects';
}

export const PRESENT_END = /^(present|current|now|today|ongoing)$/i;

export function isCurrentRole(entry: { end?: string; current?: boolean }): boolean {
  return Boolean(entry.current) || PRESENT_END.test(clean(entry.end)) || !clean(entry.end);
}

export function collectBullets(mapping: ResumeMapping): CoachBullet[] {
  const bullets: CoachBullet[] = [];
  (mapping.experience ?? []).forEach((entry, ei) => {
    const owner = clean(entry.role) || clean(entry.company) || `Role ${ei + 1}`;
    const current = isCurrentRole(entry);
    bulletList(entry.bullets).forEach((bullet, bi) => {
      if (!clean(bullet.text)) return;
      bullets.push({
        text: bullet.text,
        path: `experience.${ei}.bullets.${bi}.text`,
        owner,
        current,
        section: 'experience',
      });
    });
  });
  (mapping.projects ?? []).forEach((project, pi) => {
    const owner = clean(project.name) || `Project ${pi + 1}`;
    bulletList(project.bullets).forEach((bullet, bi) => {
      if (!clean(bullet.text)) return;
      bullets.push({
        text: bullet.text,
        path: `projects.${pi}.bullets.${bi}.text`,
        owner,
        current: false,
        section: 'projects',
      });
    });
  });
  return bullets;
}

/** Base-form action verbs a bullet commonly opens with. */
const PRESENT_VERBS = new Set([
  'build',
  'develop',
  'lead',
  'manage',
  'create',
  'design',
  'implement',
  'improve',
  'drive',
  'own',
  'deliver',
  'write',
  'maintain',
  'ship',
  'migrate',
  'reduce',
  'increase',
  'optimize',
  'optimise',
  'architect',
  'mentor',
  'launch',
  'run',
  'support',
  'automate',
  'scale',
  'define',
  'partner',
  'coordinate',
  'analyze',
  'analyse',
  'deploy',
  'integrate',
  'establish',
  'oversee',
  'collaborate',
  'work',
  'help',
  'handle',
  'grow',
  'test',
  'debug',
  'refactor',
  'monitor',
  'research',
  'train',
  'hire',
  'plan',
  'operate',
  'serve',
]);

const IRREGULAR_PAST = new Set([
  'built',
  'led',
  'wrote',
  'ran',
  'drove',
  'made',
  'grew',
  'won',
  'began',
  'took',
  'sold',
  'brought',
  'taught',
  'oversaw',
  'spearheaded',
  'kept',
  'met',
  'chose',
  'sent',
  'held',
  'found',
  'became',
]);

// "Cut", "set", "put" read the same in both tenses, so they stay unknown.
type BulletTense = 'past' | 'present' | 'unknown';

export function bulletTense(text: string): BulletTense {
  const verb = firstWord(text);
  if (!verb) return 'unknown';
  if (IRREGULAR_PAST.has(verb)) return 'past';
  if (PRESENT_VERBS.has(verb)) return 'present';
  if (verb.endsWith('ing') && PRESENT_VERBS.has(verb.slice(0, -3))) return 'present';
  if (verb.endsWith('ing') && PRESENT_VERBS.has(`${verb.slice(0, -3)}e`)) return 'present';
  if (verb.length > 3 && verb.endsWith('s') && PRESENT_VERBS.has(verb.slice(0, -1)))
    return 'present';
  if (verb.length > 4 && verb.endsWith('es') && PRESENT_VERBS.has(verb.slice(0, -2)))
    return 'present';
  if (verb.length > 4 && verb.endsWith('ed')) return 'past';
  return 'unknown';
}

export function syllables(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return 0;
  if (w.length <= 3) return 1;
  const trimmed = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  const groups = trimmed.match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups?.length ?? 1);
}

export interface CoachReadability {
  /** Flesch reading ease, 0–100 (higher reads easier). */
  score: number;
  label: 'Plain' | 'Professional' | 'Dense' | 'Very dense';
  avgWordsPerBullet: number;
  avgSyllablesPerWord: number;
}

export function readability(mapping: ResumeMapping): CoachReadability | null {
  const bullets = collectBullets(mapping).map((b) => b.text);
  const sentences = [
    ...clean(mapping.summary)
      .split(/(?<=[.!?])\s+/)
      .filter(Boolean),
    ...bullets,
  ];
  const allWords = sentences.flatMap((s) => words(s));
  if (allWords.length < 12 || sentences.length === 0) return null;
  const syllableCount = allWords.reduce((sum, w) => sum + syllables(w), 0);
  const wordsPerSentence = allWords.length / sentences.length;
  const syllablesPerWord = syllableCount / allWords.length;
  const raw = 206.835 - 1.015 * wordsPerSentence - 84.6 * syllablesPerWord;
  const score = Math.max(0, Math.min(100, Math.round(raw)));
  const label =
    score >= 60 ? 'Plain' : score >= 40 ? 'Professional' : score >= 25 ? 'Dense' : 'Very dense';
  const bulletWords = bullets.map((b) => words(b).length);
  return {
    score,
    label,
    avgWordsPerBullet: bulletWords.length
      ? Math.round(bulletWords.reduce((a, b) => a + b, 0) / bulletWords.length)
      : 0,
    avgSyllablesPerWord: Math.round(syllablesPerWord * 100) / 100,
  };
}
