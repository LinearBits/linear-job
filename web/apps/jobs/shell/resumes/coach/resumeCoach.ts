import { escapeRegExp } from '@linearbits/shared/escapeRegExp';
import type { ResumeMapping } from '../data/resumesApi';
import { bulletList } from '../resumeEditorHelpers';

/**
 * The Résumé Coach: deterministic writing, timeline, skills and contact checks
 * that run on every edit (no AI, no network). Each finding names the field it
 * is about as a dotted path (`experience.0.bullets.2.text`), the same
 * `data-resume-field` the editor form tags its inputs with, so the panel can
 * jump straight to it.
 */

type CoachSeverity = 'critical' | 'warning' | 'info';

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

// ── Text helpers ─────────────────────────────────────────────────────────────

function clean(value: string | undefined | null): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

function words(value: string): string[] {
  return clean(value).match(/[\p{L}\p{N}]+(?:['’.+#-][\p{L}\p{N}+#]+)*/gu) ?? [];
}

function firstWord(value: string): string {
  const match = clean(value)
    .replace(/^[-•*·▪◦–—\s]+/, '')
    .match(/^[\p{L}]+/u);
  return match ? match[0].toLowerCase() : '';
}

function excerptOf(value: string, max = 90): string {
  const text = clean(value);
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

const TERM_PATTERN_CACHE = new Map<string, RegExp>();

/** Whole-term match that also works for terms like `C++`, `C#`, `Node.js`. */
export function termPattern(term: string): RegExp {
  const key = term.trim().toLowerCase();
  const cached = TERM_PATTERN_CACHE.get(key);
  if (cached) return cached;
  if (TERM_PATTERN_CACHE.size >= 1024) TERM_PATTERN_CACHE.clear();
  const escaped = escapeRegExp(term.trim());
  const pattern = new RegExp(`(^|[^\\p{L}\\p{N}+#])${escaped}(?=$|[^\\p{L}\\p{N}+#])`, 'iu');
  TERM_PATTERN_CACHE.set(key, pattern);
  return pattern;
}

// ── Bullets ──────────────────────────────────────────────────────────────────

interface CoachBullet {
  text: string;
  path: string;
  owner: string;
  /** True for the role you hold now (its bullets read in present tense). */
  current: boolean;
  section: 'experience' | 'projects';
}

const PRESENT_END = /^(present|current|now|today|ongoing)$/i;

function isCurrentRole(entry: { end?: string; current?: boolean }): boolean {
  return Boolean(entry.current) || PRESENT_END.test(clean(entry.end)) || !clean(entry.end);
}

function collectBullets(mapping: ResumeMapping): CoachBullet[] {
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

// ── Writing checks ───────────────────────────────────────────────────────────

const WEAK_PHRASES: readonly { pattern: RegExp; phrase: string; better: string }[] = [
  { pattern: /\bresponsible for\b/i, phrase: 'responsible for', better: 'Led, Owned, Ran' },
  { pattern: /\bduties included\b/i, phrase: 'duties included', better: 'Delivered, Ran' },
  { pattern: /\btasked with\b/i, phrase: 'tasked with', better: 'Delivered, Built' },
  { pattern: /\bin charge of\b/i, phrase: 'in charge of', better: 'Led, Directed' },
  { pattern: /\bworked on\b/i, phrase: 'worked on', better: 'Built, Shipped, Delivered' },
  { pattern: /\bhelped (to )?\b/i, phrase: 'helped', better: 'Drove, Enabled, Partnered on' },
  { pattern: /\bassisted (with|in)\b/i, phrase: 'assisted with', better: 'Supported, Co-led' },
  { pattern: /\bparticipated in\b/i, phrase: 'participated in', better: 'Contributed to' },
  { pattern: /\b(was )?involved in\b/i, phrase: 'involved in', better: 'Drove, Contributed to' },
  { pattern: /\bwas part of\b/i, phrase: 'was part of', better: 'Contributed to, Joined' },
  { pattern: /\bhandled\b/i, phrase: 'handled', better: 'Managed, Resolved' },
  { pattern: /\butili[sz]ed?\b/i, phrase: 'utilized', better: 'Used' },
  { pattern: /\bvarious\b/i, phrase: 'various', better: 'name the actual things' },
  { pattern: /\betc\.?(?=\s|$)/i, phrase: 'etc.', better: 'list what matters, drop the rest' },
];

const BUZZWORDS: readonly string[] = [
  'team player',
  'hard-working',
  'hardworking',
  'hard worker',
  'detail-oriented',
  'detail oriented',
  'results-driven',
  'results driven',
  'results-oriented',
  'go-getter',
  'self-starter',
  'self starter',
  'synergy',
  'think outside the box',
  'out of the box',
  'proven track record',
  'rockstar',
  'rock star',
  'ninja',
  'guru',
  'best of breed',
  'go-to person',
  'dynamic',
  'passionate',
  'motivated',
  'strategic thinker',
  'excellent communication skills',
  'fast learner',
  'quick learner',
  'world-class',
];

const PRONOUN = /(^|[\s(])(i|i'm|i’m|i've|i’ve|my|me|we|our)(?=[\s,.;:)]|$)/i;

const PASSIVE =
  /\b(was|were|been|being|is|are|got)\s+(\w+ed|built|led|written|made|run|driven|done|given|taken|shown|chosen|grown|known|set|put|kept|brought|sent|sold|won)\b/i;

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

const VERB_ALTERNATIVES: Readonly<Record<string, string>> = {
  built: 'Engineered, Shipped, Assembled',
  developed: 'Engineered, Created, Produced',
  led: 'Directed, Headed, Spearheaded',
  managed: 'Ran, Oversaw, Directed',
  created: 'Launched, Founded, Introduced',
  designed: 'Architected, Modeled, Shaped',
  implemented: 'Delivered, Rolled out, Executed',
  improved: 'Raised, Boosted, Sharpened',
  worked: 'Partnered, Delivered, Contributed',
  helped: 'Enabled, Drove, Supported',
  wrote: 'Authored, Drafted, Documented',
  reduced: 'Cut, Trimmed, Lowered',
  increased: 'Grew, Raised, Expanded',
  used: 'Applied, Leveraged, Adopted',
  build: 'Engineer, Ship, Assemble',
  develop: 'Engineer, Create, Produce',
  lead: 'Direct, Head, Spearhead',
  manage: 'Run, Oversee, Direct',
};

const LONG_BULLET_CHARS = 220;
const SHORT_BULLET_WORDS = 5;

function writingFindings(mapping: ResumeMapping, bullets: CoachBullet[]): CoachFinding[] {
  const findings: CoachFinding[] = [];
  const summary = clean(mapping.summary);

  const texts: { text: string; path: string; where: string }[] = [
    ...(summary ? [{ text: summary, path: 'summary', where: 'Summary' }] : []),
    ...bullets.map((b) => ({ text: b.text, path: b.path, where: b.owner })),
  ];

  for (const { text, path, where } of texts) {
    for (const weak of WEAK_PHRASES) {
      if (!weak.pattern.test(text)) continue;
      findings.push({
        id: `weak:${path}:${weak.phrase}`,
        check: 'weak-language',
        severity: 'warning',
        title: `“${weak.phrase}” in ${where}`,
        detail: 'Say what you did and what changed because of it.',
        fieldPath: path,
        excerpt: excerptOf(text),
        suggestion: `Try: ${weak.better}`,
      });
      break;
    }
    const lower = text.toLowerCase();
    const buzz = BUZZWORDS.filter((word) => termPattern(word).test(lower));
    if (buzz.length > 0) {
      findings.push({
        id: `buzz:${path}`,
        check: 'buzzword',
        severity: 'info',
        title: `${buzz.map((b) => `“${b}”`).join(', ')} in ${where}`,
        detail: 'Swap the claim for the evidence: a result, a number, a scope.',
        fieldPath: path,
        excerpt: excerptOf(text),
      });
    }
    if (PRONOUN.test(text)) {
      findings.push({
        id: `pronoun:${path}`,
        check: 'pronoun',
        severity: 'info',
        title: `First person in ${where}`,
        detail: 'Drop “I”, “my” and “we” — start with the verb.',
        fieldPath: path,
        excerpt: excerptOf(text),
      });
    }
  }

  for (const bullet of bullets) {
    const passive = bullet.text.match(PASSIVE);
    if (passive) {
      findings.push({
        id: `passive:${bullet.path}`,
        check: 'passive',
        severity: 'info',
        title: `Passive voice in ${bullet.owner}`,
        detail: `“${passive[0]}” hides who acted. Open with the verb.`,
        fieldPath: bullet.path,
        excerpt: excerptOf(bullet.text),
      });
    }
    const length = clean(bullet.text).length;
    if (length > LONG_BULLET_CHARS) {
      findings.push({
        id: `long:${bullet.path}`,
        check: 'bullet-length',
        severity: 'warning',
        title: `Long bullet in ${bullet.owner}`,
        detail: `${length} characters — about three printed lines. Split it or cut to the result.`,
        fieldPath: bullet.path,
        excerpt: excerptOf(bullet.text),
      });
    } else if (words(bullet.text).length < SHORT_BULLET_WORDS) {
      findings.push({
        id: `short:${bullet.path}`,
        check: 'bullet-length',
        severity: 'info',
        title: `Thin bullet in ${bullet.owner}`,
        detail: 'Add what you did, how, and what it changed.',
        fieldPath: bullet.path,
        excerpt: excerptOf(bullet.text),
      });
    }
  }

  // Overused opening verbs across the whole résumé.
  const byVerb = new Map<string, CoachBullet[]>();
  for (const bullet of bullets) {
    const verb = firstWord(bullet.text);
    if (verb.length < 3) continue;
    byVerb.set(verb, [...(byVerb.get(verb) ?? []), bullet]);
  }
  for (const [verb, uses] of byVerb) {
    if (uses.length < 3) continue;
    const capitalized = verb.charAt(0).toUpperCase() + verb.slice(1);
    findings.push({
      id: `repeat:${verb}`,
      check: 'repeated-verb',
      severity: uses.length >= 5 ? 'warning' : 'info',
      title: `${uses.length} bullets open with “${capitalized}”`,
      detail: 'Vary the verb so each bullet reads as its own win.',
      fieldPath: uses[1]?.path ?? uses[0]?.path,
      ...(VERB_ALTERNATIVES[verb] ? { suggestion: `Try: ${VERB_ALTERNATIVES[verb]}` } : {}),
    });
  }

  // Tense: past roles read past; the current role should not mix.
  const experience = bullets.filter((b) => b.section === 'experience');
  const byOwner = new Map<string, CoachBullet[]>();
  for (const bullet of experience) {
    const key = bullet.path.split('.').slice(0, 2).join('.');
    byOwner.set(key, [...(byOwner.get(key) ?? []), bullet]);
  }
  for (const group of byOwner.values()) {
    const first = group[0];
    if (!first) continue;
    if (!first.current) {
      const present = group.filter((b) => bulletTense(b.text) === 'present');
      if (present.length > 0) {
        findings.push({
          id: `tense:${first.path}`,
          check: 'tense',
          severity: 'warning',
          title: `Present tense in a past role (${first.owner})`,
          detail: `${present.length} bullet${present.length === 1 ? '' : 's'} read as if you still do this. Use past tense: “Built”, “Led”.`,
          fieldPath: present[0]?.path,
          excerpt: excerptOf(present[0]?.text ?? ''),
        });
      }
    } else {
      const tenses = group.map((b) => bulletTense(b.text));
      const past = tenses.filter((t) => t === 'past').length;
      const present = tenses.filter((t) => t === 'present').length;
      if (past > 0 && present > 0) {
        const minority = past <= present ? 'past' : 'present';
        const odd = group.find((b) => bulletTense(b.text) === minority);
        findings.push({
          id: `tense:${first.path}`,
          check: 'tense',
          severity: 'info',
          title: `Mixed tense in ${first.owner}`,
          detail: `${past} past, ${present} present. Pick one for the role you hold now.`,
          fieldPath: odd?.path,
          excerpt: excerptOf(odd?.text ?? ''),
        });
      }
    }
  }

  // Summary length.
  const summaryWords = words(summary).length;
  if (!summary) {
    findings.push({
      id: 'summary:missing',
      check: 'summary',
      severity: 'warning',
      title: 'No summary',
      detail: 'Two or three lines on what you do and what you are known for.',
      fieldPath: 'summary',
    });
  } else if (summaryWords < 15) {
    findings.push({
      id: 'summary:short',
      check: 'summary',
      severity: 'info',
      title: 'Short summary',
      detail: `${summaryWords} words. Name your focus, your years, and one result.`,
      fieldPath: 'summary',
    });
  } else if (summaryWords > 90) {
    findings.push({
      id: 'summary:long',
      check: 'summary',
      severity: 'info',
      title: 'Long summary',
      detail: `${summaryWords} words. Readers skim; keep it under about 70.`,
      fieldPath: 'summary',
    });
  }

  return findings;
}

// ── Readability ──────────────────────────────────────────────────────────────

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

// ── Timeline ─────────────────────────────────────────────────────────────────

const MONTHS: Readonly<Record<string, number>> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  sept: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

type DateFormatKind = 'year' | 'month-year' | 'numeric' | 'present';

export interface ParsedResumeDate {
  /** Months since year 0 (year * 12 + month). */
  month: number;
  kind: DateFormatKind;
}

/**
 * Reads the date shapes résumés use: `2021`, `Mar 2021`, `March 2021`,
 * `03/2021`, `2021-03`, `Present`. `edge` decides where a bare year lands:
 * a start year is January, an end year December.
 */
export function parseResumeDate(
  value: string | undefined,
  edge: 'start' | 'end',
  now: Date = new Date(),
): ParsedResumeDate | null {
  const text = clean(value).toLowerCase().replace(/[’']/g, '');
  if (!text) return null;
  if (PRESENT_END.test(text)) {
    return { month: now.getFullYear() * 12 + now.getMonth(), kind: 'present' };
  }
  let match = text.match(/^([a-z]{3,9})\.?,?\s+(\d{4})$/);
  if (match) {
    const month = MONTHS[match[1]!.slice(0, match[1]!.startsWith('sept') ? 4 : 3)];
    if (month === undefined) return null;
    return { month: Number(match[2]) * 12 + month, kind: 'month-year' };
  }
  match = text.match(/^(\d{1,2})[/.-](\d{4})$/);
  if (match) {
    const month = Number(match[1]) - 1;
    if (month < 0 || month > 11) return null;
    return { month: Number(match[2]) * 12 + month, kind: 'numeric' };
  }
  match = text.match(/^(\d{4})[/.-](\d{1,2})$/);
  if (match) {
    const month = Number(match[2]) - 1;
    if (month < 0 || month > 11) return null;
    return { month: Number(match[1]) * 12 + month, kind: 'numeric' };
  }
  match = text.match(/^(\d{4})$/);
  if (match) return { month: Number(match[1]) * 12 + (edge === 'start' ? 0 : 11), kind: 'year' };
  return null;
}

interface CoachTimelineEntry {
  index: number;
  label: string;
  company: string;
  start: number;
  end: number;
  current: boolean;
}

interface CoachTimelineGap {
  afterIndex: number;
  beforeIndex: number;
  months: number;
}

export interface CoachTimeline {
  entries: CoachTimelineEntry[];
  gaps: CoachTimelineGap[];
  overlaps: { a: number; b: number; months: number }[];
  first: number | null;
  last: number | null;
  /** Total months covered by at least one role (overlaps counted once). */
  coveredMonths: number;
}

const GAP_MONTHS = 4;

export function resumeTimeline(mapping: ResumeMapping, now: Date = new Date()): CoachTimeline {
  const entries: CoachTimelineEntry[] = [];
  (mapping.experience ?? []).forEach((entry, index) => {
    const start = parseResumeDate(entry.start, 'start', now);
    const current = isCurrentRole(entry);
    const end = current
      ? { month: now.getFullYear() * 12 + now.getMonth(), kind: 'present' as const }
      : parseResumeDate(entry.end, 'end', now);
    if (!start || !end || end.month < start.month) return;
    entries.push({
      index,
      label: clean(entry.role) || `Role ${index + 1}`,
      company: clean(entry.company),
      start: start.month,
      end: end.month,
      current,
    });
  });
  const sorted = [...entries].sort((a, b) => a.start - b.start || a.end - b.end);
  const gaps: CoachTimelineGap[] = [];
  const overlaps: CoachTimeline['overlaps'] = [];
  let reach: CoachTimelineEntry | null = null;
  let covered = 0;
  for (const entry of sorted) {
    if (!reach) {
      covered += entry.end - entry.start + 1;
      reach = entry;
      continue;
    }
    const gap = entry.start - reach.end - 1;
    if (gap >= GAP_MONTHS) {
      gaps.push({ afterIndex: reach.index, beforeIndex: entry.index, months: gap });
    }
    if (entry.start <= reach.end) {
      // Months are inclusive here, as in `covered` above.
      const months = Math.min(entry.end, reach.end) - entry.start + 1;
      if (months >= 2) overlaps.push({ a: reach.index, b: entry.index, months });
    }
    covered += Math.max(0, entry.end - Math.max(entry.start - 1, reach.end));
    if (entry.end > reach.end) reach = entry;
  }
  return {
    entries: sorted,
    gaps,
    overlaps,
    first: sorted.length ? Math.min(...sorted.map((e) => e.start)) : null,
    last: sorted.length ? Math.max(...sorted.map((e) => e.end)) : null,
    coveredMonths: covered,
  };
}

export function formatMonths(months: number): string {
  if (months < 12) return `${months} mo`;
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return rest ? `${years} yr ${rest} mo` : `${years} yr`;
}

function timelineFindings(mapping: ResumeMapping, now: Date): CoachFinding[] {
  const findings: CoachFinding[] = [];
  const kinds = new Set<DateFormatKind>();
  (mapping.experience ?? []).forEach((entry, index) => {
    const owner = clean(entry.role) || clean(entry.company) || `Role ${index + 1}`;
    const startText = clean(entry.start);
    const endText = clean(entry.end);
    const start = parseResumeDate(startText, 'start', now);
    const end = isCurrentRole(entry) ? null : parseResumeDate(endText, 'end', now);
    if (start) kinds.add(start.kind);
    if (end) kinds.add(end.kind);
    if (!startText) {
      findings.push({
        id: `dates:start:${index}`,
        check: 'dates',
        severity: 'warning',
        title: `No start date for ${owner}`,
        detail: 'Readers and ATS parsers both look for when each role began.',
        fieldPath: `experience.${index}.start`,
      });
    } else if (!start) {
      findings.push({
        id: `dates:start:${index}`,
        check: 'dates',
        severity: 'info',
        title: `Unusual start date for ${owner}`,
        detail: `“${startText}” — use “Mar 2021” or “2021”.`,
        fieldPath: `experience.${index}.start`,
      });
    }
    if (endText && !isCurrentRole(entry) && !end) {
      findings.push({
        id: `dates:end:${index}`,
        check: 'dates',
        severity: 'info',
        title: `Unusual end date for ${owner}`,
        detail: `“${endText}” — use “Jun 2024”, “2024” or “Present”.`,
        fieldPath: `experience.${index}.end`,
      });
    }
    if (start && end && end.month < start.month) {
      findings.push({
        id: `dates:order:${index}`,
        check: 'dates',
        severity: 'critical',
        title: `${owner} ends before it starts`,
        detail: `${startText} → ${endText}. Swap or fix the dates.`,
        fieldPath: `experience.${index}.end`,
      });
    }
  });
  const shapes = [...kinds].filter((kind) => kind !== 'present');
  if (shapes.length > 1) {
    findings.push({
      id: 'dates:mixed',
      check: 'dates',
      severity: 'info',
      title: 'Mixed date formats',
      detail: 'Pick one style (“Mar 2021” reads best) and use it for every role.',
      fieldPath: 'experience.0.start',
    });
  }

  const timeline = resumeTimeline(mapping, now);
  const label = (index: number) => {
    const entry = mapping.experience?.[index];
    return clean(entry?.company) || clean(entry?.role) || `Role ${index + 1}`;
  };
  for (const gap of timeline.gaps) {
    findings.push({
      id: `gap:${gap.afterIndex}:${gap.beforeIndex}`,
      check: 'timeline',
      severity: gap.months >= 12 ? 'warning' : 'info',
      title: `${formatMonths(gap.months)} gap after ${label(gap.afterIndex)}`,
      detail:
        'A one-line note (study, caregiving, a sabbatical, freelance) answers the question before it’s asked.',
      fieldPath: `experience.${gap.beforeIndex}.start`,
    });
  }
  for (const overlap of timeline.overlaps) {
    findings.push({
      id: `overlap:${overlap.a}:${overlap.b}`,
      check: 'timeline',
      severity: 'info',
      title: `${label(overlap.a)} and ${label(overlap.b)} overlap ${formatMonths(overlap.months)}`,
      detail: 'Fine for side work or a hand-over — make sure the dates are right.',
      fieldPath: `experience.${overlap.b}.start`,
    });
  }
  return findings;
}

// ── Skills evidence ──────────────────────────────────────────────────────────

/** Technologies we look for in bullets that the Skills list may be missing. */
const TECH_TERMS: readonly string[] = [
  'JavaScript',
  'TypeScript',
  'Python',
  'Java',
  'Kotlin',
  'Go',
  'Golang',
  'Rust',
  'C++',
  'C#',
  'Ruby',
  'PHP',
  'Scala',
  'Swift',
  'SQL',
  'React',
  'Vue',
  'Angular',
  'Svelte',
  'Next.js',
  'Node.js',
  'Express',
  'Django',
  'Flask',
  'FastAPI',
  'Spring',
  'Spring Boot',
  'Rails',
  '.NET',
  'GraphQL',
  'REST',
  'gRPC',
  'Kafka',
  'RabbitMQ',
  'Redis',
  'PostgreSQL',
  'MySQL',
  'MongoDB',
  'DynamoDB',
  'Cassandra',
  'Elasticsearch',
  'Snowflake',
  'BigQuery',
  'Spark',
  'Airflow',
  'dbt',
  'AWS',
  'GCP',
  'Azure',
  'Docker',
  'Kubernetes',
  'Terraform',
  'Ansible',
  'Jenkins',
  'GitHub Actions',
  'CI/CD',
  'Linux',
  'Prometheus',
  'Grafana',
  'Datadog',
  'PyTorch',
  'TensorFlow',
  'scikit-learn',
  'Pandas',
  'MLflow',
  'LLM',
  'Figma',
  'Tableau',
  'Kinesis',
  'Lambda',
  'S3',
];

export interface CoachSkillEvidence {
  /** Listed skills a bullet or the summary mentions. */
  proven: string[];
  /** Listed skills nothing on the page backs up. */
  unproven: string[];
  /** Technologies the bullets use that the Skills list leaves out. */
  missing: string[];
}

export function skillEvidence(mapping: ResumeMapping): CoachSkillEvidence {
  const evidence = [
    clean(mapping.summary),
    ...collectBullets(mapping).map((b) => b.text),
    ...(mapping.projects ?? []).flatMap((p) => p.tags ?? []),
  ].join(' \n ');
  const listed = (mapping.skills ?? []).map((s) => clean(s.name)).filter(Boolean);
  const seen = new Set<string>();
  const proven: string[] = [];
  const unproven: string[] = [];
  for (const name of listed) {
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    (termPattern(name).test(evidence) ? proven : unproven).push(name);
  }
  const listedText = listed.join(' \n ');
  const missing = TECH_TERMS.filter(
    (term) =>
      termPattern(term).test(evidence) &&
      !termPattern(term).test(listedText) &&
      !(term === 'Golang' && termPattern('Go').test(listedText)) &&
      !(term === 'Go' && termPattern('Golang').test(listedText)) &&
      !(term === 'Spring' && termPattern('Spring Boot').test(listedText)),
  );
  return { proven, unproven, missing };
}

function skillFindings(mapping: ResumeMapping): CoachFinding[] {
  const evidence = skillEvidence(mapping);
  const findings: CoachFinding[] = [];
  const listedCount = evidence.proven.length + evidence.unproven.length;
  if (listedCount >= 4 && evidence.unproven.length / listedCount > 0.5) {
    findings.push({
      id: 'skills:unproven',
      check: 'skills',
      severity: 'info',
      title: `${evidence.unproven.length} of ${listedCount} skills never show up in a bullet`,
      detail: 'A skill with a result behind it is worth three in a list.',
      fieldPath: 'skills',
      excerpt: evidence.unproven.slice(0, 6).join(', '),
    });
  }
  if (evidence.missing.length > 0) {
    findings.push({
      id: 'skills:missing',
      check: 'skills',
      severity: 'warning',
      title: `Bullets mention ${evidence.missing.length} tool${evidence.missing.length === 1 ? '' : 's'} your Skills list skips`,
      detail: 'ATS keyword filters read the Skills section first. Add them.',
      fieldPath: 'skills',
      excerpt: evidence.missing.slice(0, 8).join(', '),
    });
  }
  return findings;
}

// ── Contact ──────────────────────────────────────────────────────────────────

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const UNPROFESSIONAL_EMAIL =
  /(\d{4,}|sexy|hottie|cutie|baby|420|69|xxx|lover|princess|gamer|ninja)/i;

function contactFindings(mapping: ResumeMapping): CoachFinding[] {
  const findings: CoachFinding[] = [];
  const contact = mapping.contact ?? { name: '', email: '', phone: '', location: '', links: [] };
  if (!clean(contact.name)) {
    findings.push({
      id: 'contact:name',
      check: 'contact',
      severity: 'critical',
      title: 'No name',
      detail: 'Your name is the first thing every reader and parser looks for.',
      fieldPath: 'contact.name',
    });
  }
  const email = clean(contact.email);
  if (!email) {
    findings.push({
      id: 'contact:email',
      check: 'contact',
      severity: 'critical',
      title: 'No email',
      detail: 'Recruiters reply by email. Add one you check.',
      fieldPath: 'contact.email',
    });
  } else if (!EMAIL.test(email)) {
    findings.push({
      id: 'contact:email',
      check: 'contact',
      severity: 'critical',
      title: 'Email looks malformed',
      detail: `“${email}” won’t receive mail.`,
      fieldPath: 'contact.email',
    });
  } else if (UNPROFESSIONAL_EMAIL.test(email.split('@')[0] ?? '')) {
    findings.push({
      id: 'contact:email-style',
      check: 'contact',
      severity: 'info',
      title: 'Consider a plainer email',
      detail: 'firstname.lastname@ reads cleanest to a recruiter.',
      fieldPath: 'contact.email',
    });
  }
  const phoneDigits = clean(contact.phone).replace(/\D/g, '');
  if (clean(contact.phone) && (phoneDigits.length < 7 || phoneDigits.length > 15)) {
    findings.push({
      id: 'contact:phone',
      check: 'contact',
      severity: 'warning',
      title: 'Phone number looks off',
      detail: `${phoneDigits.length} digits. Include the country code if you apply abroad.`,
      fieldPath: 'contact.phone',
    });
  }
  if (!clean(contact.location)) {
    findings.push({
      id: 'contact:location',
      check: 'contact',
      severity: 'info',
      title: 'No location',
      detail: 'City and region (or “Remote”) let location filters find you.',
      fieldPath: 'contact.location',
    });
  }
  const links = (contact.links ?? []).map(clean).filter(Boolean);
  const badLink = links.find((link) => /\s/.test(link) || !/[.]/.test(link));
  if (badLink) {
    findings.push({
      id: 'contact:link',
      check: 'contact',
      severity: 'warning',
      title: 'A link looks broken',
      detail: `“${excerptOf(badLink, 40)}” isn’t a web address.`,
      fieldPath: 'contact.links',
    });
  }
  if (!links.some((link) => /linkedin\.com/i.test(link))) {
    findings.push({
      id: 'contact:linkedin',
      check: 'contact',
      severity: 'info',
      title: 'No LinkedIn link',
      detail: 'Most recruiters check it before reaching out.',
      fieldPath: 'contact.links',
    });
  }
  if (!links.some((link) => /github\.com|gitlab\.com|bitbucket\.org/i.test(link))) {
    const looksTechnical = (mapping.skills ?? []).length >= 3;
    if (looksTechnical) {
      findings.push({
        id: 'contact:code',
        check: 'contact',
        severity: 'info',
        title: 'No code profile',
        detail: 'A GitHub or portfolio link lets engineers see your work.',
        fieldPath: 'contact.links',
      });
    }
  }
  return findings;
}

// ── Report ───────────────────────────────────────────────────────────────────

export interface CoachReport {
  findings: CoachFinding[];
  counts: Record<CoachSeverity, number>;
  readability: CoachReadability | null;
  timeline: CoachTimeline;
  skills: CoachSkillEvidence;
  /** 0–100: how clean the writing reads (separate from the strength score). */
  polish: number;
}

const SEVERITY_ORDER: Record<CoachSeverity, number> = { critical: 0, warning: 1, info: 2 };
const SEVERITY_COST: Record<CoachSeverity, number> = { critical: 12, warning: 5, info: 1.5 };

export function coachResume(mapping: ResumeMapping, now: Date = new Date()): CoachReport {
  const bullets = collectBullets(mapping);
  const findings = [
    ...contactFindings(mapping),
    ...writingFindings(mapping, bullets),
    ...timelineFindings(mapping, now),
    ...skillFindings(mapping),
  ].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  const counts: Record<CoachSeverity, number> = { critical: 0, warning: 0, info: 0 };
  let cost = 0;
  for (const finding of findings) {
    counts[finding.severity] += 1;
    cost += SEVERITY_COST[finding.severity];
  }
  return {
    findings,
    counts,
    readability: readability(mapping),
    timeline: resumeTimeline(mapping, now),
    skills: skillEvidence(mapping),
    polish: Math.max(0, Math.min(100, Math.round(100 - cost))),
  };
}
