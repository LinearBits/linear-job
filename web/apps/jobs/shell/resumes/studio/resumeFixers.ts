import { canonicalSkill, skillIdFor } from '@jobs/shell/jobs/data/skillSpans';
import {
  certList,
  type ResumeMapping,
  type ResumePresentation,
  type ResumeSkill,
} from '../data/resumesApi';
import { parseResumeDate } from '../coach/resumeCoach';

// ── Dates ────────────────────────────────────────────────────────────────────

export type DateStyle = 'MMM YYYY' | 'MMMM YYYY' | 'MM/YYYY' | 'YYYY';

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;
const MONTH_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

/** Which written style a date uses; null for blanks, "Present" and unreadable text. */
export function dateStyleOf(value: string | undefined): DateStyle | null {
  const text = (value ?? '').trim();
  if (!text) return null;
  const parsed = parseResumeDate(text, 'start');
  if (!parsed || parsed.kind === 'present') return null;
  if (parsed.kind === 'year') return 'YYYY';
  if (parsed.kind === 'numeric') return 'MM/YYYY';
  const word = text.split(/[\s.,]+/, 1)[0] ?? '';
  return word.length > 3 && word.toLowerCase() !== 'sept' ? 'MMMM YYYY' : 'MMM YYYY';
}

interface DateField {
  read: (m: ResumeMapping) => string | undefined;
  write: (m: ResumeMapping, value: string) => void;
  edge: 'start' | 'end';
}

function dateFields(mapping: ResumeMapping): DateField[] {
  const fields: DateField[] = [];
  (mapping.experience ?? []).forEach((_, i) => {
    for (const edge of ['start', 'end'] as const) {
      fields.push({
        edge,
        read: (m) => m.experience[i]?.[edge],
        write: (m, value) => {
          const role = m.experience[i];
          if (role) role[edge] = value;
        },
      });
    }
  });
  (mapping.education ?? []).forEach((_, i) => {
    for (const edge of ['start', 'end'] as const) {
      fields.push({
        edge,
        read: (m) => m.education[i]?.[edge],
        write: (m, value) => {
          const school = m.education[i];
          if (school) school[edge] = value;
        },
      });
    }
  });
  return fields;
}

export interface DateReport {
  counts: Partial<Record<DateStyle, number>>;
  /** More than one written style is in use. */
  mixed: boolean;
  /** The style most dates already use (ties favour "MMM YYYY"). */
  dominant: DateStyle | null;
  total: number;
}

export function dateReport(mapping: ResumeMapping): DateReport {
  const counts: Partial<Record<DateStyle, number>> = {};
  let total = 0;
  let may = 0;
  for (const field of dateFields(mapping)) {
    const text = field.read(mapping);
    const style = dateStyleOf(text);
    if (!style) continue;
    total += 1;
    // "May 2021" is both the short and the long spelling: it fits either
    // named style, but never the numeric one.
    if (style === 'MMM YYYY' && /^may\b/i.test((text ?? '').trim())) {
      may += 1;
      continue;
    }
    counts[style] = (counts[style] ?? 0) + 1;
  }
  const order: DateStyle[] = ['MMM YYYY', 'MMMM YYYY', 'MM/YYYY', 'YYYY'];
  let dominant: DateStyle | null = null;
  for (const style of order) {
    if ((counts[style] ?? 0) > (dominant ? (counts[dominant] ?? 0) : 0)) dominant = style;
  }
  const monthStyles = order.filter((style) => style !== 'YYYY' && counts[style]);
  const mixed = monthStyles.length > 1 || (may > 0 && (counts['MM/YYYY'] ?? 0) > 0);
  return { counts, mixed, dominant, total };
}

function formatDate(month: number, style: DateStyle): string {
  const year = Math.floor(month / 12);
  const index = month % 12;
  switch (style) {
    case 'YYYY':
      return String(year);
    case 'MM/YYYY':
      return `${String(index + 1).padStart(2, '0')}/${year}`;
    case 'MMMM YYYY':
      return `${MONTH_LONG[index]} ${year}`;
    default:
      return `${MONTH_SHORT[index]} ${year}`;
  }
}

/**
 * Rewrites every experience and education date in one style. A bare year stays
 * a bare year (a month is never invented) unless the style is "YYYY"; "Present"
 * and unreadable text are left alone. Returns the count changed.
 */
export function normalizeDates(
  mapping: ResumeMapping,
  style: DateStyle,
): { mapping: ResumeMapping; changed: number } {
  const next = structuredClone(mapping);
  let changed = 0;
  for (const field of dateFields(next)) {
    const current = field.read(next)?.trim() ?? '';
    const parsed = parseResumeDate(current, field.edge);
    if (!parsed || parsed.kind === 'present') continue;
    if (parsed.kind === 'year' && style !== 'YYYY') continue;
    const formatted = formatDate(parsed.month, style);
    if (formatted !== current) {
      field.write(next, formatted);
      changed += 1;
    }
  }
  return { mapping: changed ? next : mapping, changed };
}

// ── Skills ───────────────────────────────────────────────────────────────────

const SKILL_GROUPS = [
  'Languages',
  'Frameworks',
  'Cloud & DevOps',
  'Data & ML',
  'Databases',
  'Tools',
] as const;
type SkillGroup = (typeof SKILL_GROUPS)[number];

const GROUP_TERMS: Readonly<Record<Exclude<SkillGroup, 'Tools'>, readonly string[]>> = {
  Languages: [
    'java',
    'javascript',
    'typescript',
    'python',
    'go',
    'golang',
    'rust',
    'c',
    'c++',
    'cpp',
    'c#',
    'csharp',
    'kotlin',
    'swift',
    'scala',
    'ruby',
    'php',
    'r',
    'sql',
    'bash',
    'shell',
    'perl',
    'haskell',
    'elixir',
    'erlang',
    'dart',
    'lua',
    'objective-c',
    'clojure',
    'html',
    'css',
    'solidity',
  ],
  Frameworks: [
    'react',
    'next.js',
    'nextjs',
    'vue',
    'angular',
    'svelte',
    'node.js',
    'node',
    'express',
    'nest.js',
    'nestjs',
    'spring',
    'spring boot',
    'django',
    'flask',
    'fastapi',
    'rails',
    'ruby on rails',
    '.net',
    'asp.net',
    'laravel',
    'graphql',
    'grpc',
    'react native',
    'flutter',
    'tailwind',
    'redux',
    'jquery',
    'hibernate',
    'micronaut',
    'quarkus',
  ],
  'Cloud & DevOps': [
    'aws',
    'amazon web services',
    'gcp',
    'google cloud',
    'azure',
    'kubernetes',
    'k8s',
    'docker',
    'terraform',
    'ansible',
    'helm',
    'jenkins',
    'github actions',
    'gitlab ci',
    'ci/cd',
    'circleci',
    'argo',
    'argocd',
    'pulumi',
    'cloudformation',
    'lambda',
    'ecs',
    'eks',
    'gke',
    'linux',
    'nginx',
    'prometheus',
    'grafana',
    'datadog',
    'opentelemetry',
    'istio',
    'serverless',
    'cloudwatch',
    'fargate',
  ],
  'Data & ML': [
    'machine learning',
    'deep learning',
    'pytorch',
    'tensorflow',
    'scikit-learn',
    'pandas',
    'numpy',
    'spark',
    'pyspark',
    'kafka',
    'airflow',
    'dbt',
    'hadoop',
    'flink',
    'llm',
    'nlp',
    'computer vision',
    'mlflow',
    'langchain',
    'snowflake',
    'databricks',
    'bigquery',
    'etl',
    'tableau',
    'power bi',
    'looker',
    'hugging face',
    'rag',
  ],
  Databases: [
    'postgresql',
    'postgres',
    'mysql',
    'mongodb',
    'redis',
    'dynamodb',
    'cassandra',
    'elasticsearch',
    'opensearch',
    'sqlite',
    'oracle',
    'sql server',
    'mariadb',
    'neo4j',
    'cockroachdb',
    'clickhouse',
    'firestore',
    'supabase',
    'pgvector',
  ],
};

const GROUP_INDEX: ReadonlyMap<string, SkillGroup> = (() => {
  const index = new Map<string, SkillGroup>();
  for (const [group, terms] of Object.entries(GROUP_TERMS) as [SkillGroup, readonly string[]][]) {
    for (const term of terms) index.set(term, group);
  }
  return index;
})();

/** The group a skill belongs in, from its name or its canonical encyclopedia name. */
function skillGroupOf(name: string): SkillGroup {
  const raw = name.trim().toLowerCase();
  const canonical = canonicalSkill(name)?.toLowerCase();
  const id = skillIdFor(name)?.toLowerCase();
  for (const key of [raw, canonical, id]) {
    if (key && GROUP_INDEX.has(key)) return GROUP_INDEX.get(key)!;
  }
  return 'Tools';
}

/**
 * Sorts flat skills into Languages / Frameworks / Cloud & DevOps / Data & ML /
 * Databases / Tools and switches the template to its grouped layout. Skills
 * that already carry a category keep it; the order inside a group is kept.
 */
export function groupSkills(mapping: ResumeMapping): { mapping: ResumeMapping; grouped: number } {
  let grouped = 0;
  const skills: ResumeSkill[] = (mapping.skills ?? []).map((skill) => {
    if (skill.category?.trim()) return skill;
    grouped += 1;
    return { ...skill, category: skillGroupOf(skill.name) };
  });
  const rank = (skill: ResumeSkill) => {
    const at = SKILL_GROUPS.indexOf(skill.category as SkillGroup);
    return at === -1 ? SKILL_GROUPS.length : at;
  };
  const sorted = skills
    .map((skill, index) => ({ skill, index }))
    .sort((a, b) => rank(a.skill) - rank(b.skill) || a.index - b.index)
    .map(({ skill }) => skill);
  return {
    mapping: {
      ...mapping,
      skills: sorted,
      presentation: { ...(mapping.presentation ?? {}), skillLayout: 'grouped' },
    },
    grouped,
  };
}

// ── Duplicate bullets ────────────────────────────────────────────────────────

interface BulletRef {
  path: string;
  text: string;
  owner: string;
}

export interface DuplicatePair {
  a: BulletRef;
  b: BulletRef;
  /** 0–1 word overlap. */
  similarity: number;
}

const STOP = new Set(
  'a an the and or of to in on for with by at from as into via using across over per our their its this that'.split(
    ' ',
  ),
);

function wordsOf(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}+#%]+/u)
      .filter((word) => word.length > 1 && !STOP.has(word))
      .map((word) => (word.length > 4 ? word.replace(/(ing|ed|es|s)$/, '') : word)),
  );
}

function allBullets(mapping: ResumeMapping): BulletRef[] {
  const out: BulletRef[] = [];
  (mapping.experience ?? []).forEach((role, i) => {
    (role.bullets ?? []).forEach((bullet, j) => {
      if (bullet.text?.trim()) {
        out.push({
          path: `experience.${i}.bullets.${j}.text`,
          text: bullet.text,
          owner: [role.role, role.company].filter(Boolean).join(' · ') || `Role ${i + 1}`,
        });
      }
    });
  });
  (mapping.projects ?? []).forEach((project, i) => {
    (project.bullets ?? []).forEach((bullet, j) => {
      if (bullet.text?.trim()) {
        out.push({
          path: `projects.${i}.bullets.${j}.text`,
          text: bullet.text,
          owner: project.name || `Project ${i + 1}`,
        });
      }
    });
  });
  return out;
}

/** Near-duplicate bullets anywhere on the résumé (Jaccard over content words). */
export function findDuplicateBullets(mapping: ResumeMapping, threshold = 0.6): DuplicatePair[] {
  const bullets = allBullets(mapping).map((ref) => ({ ref, words: wordsOf(ref.text) }));
  const pairs: DuplicatePair[] = [];
  for (let i = 0; i < bullets.length; i += 1) {
    const a = bullets[i]!;
    if (a.words.size < 4) continue;
    for (let j = i + 1; j < bullets.length; j += 1) {
      const b = bullets[j]!;
      if (b.words.size < 4) continue;
      let shared = 0;
      for (const word of a.words) if (b.words.has(word)) shared += 1;
      const similarity = shared / (a.words.size + b.words.size - shared);
      if (similarity >= threshold) pairs.push({ a: a.ref, b: b.ref, similarity });
    }
  }
  return pairs.sort((x, y) => y.similarity - x.similarity);
}

// ── Opening verbs ────────────────────────────────────────────────────────────

const IRREGULAR: Readonly<Record<string, string>> = {
  build: 'built',
  lead: 'led',
  write: 'wrote',
  run: 'ran',
  drive: 'drove',
  make: 'made',
  set: 'set',
  cut: 'cut',
  grow: 'grew',
  begin: 'began',
  bring: 'brought',
  buy: 'bought',
  teach: 'taught',
  think: 'thought',
  find: 'found',
  hold: 'held',
  keep: 'kept',
  get: 'got',
  give: 'gave',
  take: 'took',
  win: 'won',
  speak: 'spoke',
  send: 'sent',
  spend: 'spent',
  put: 'put',
  shut: 'shut',
  break: 'broke',
  choose: 'chose',
  rebuild: 'rebuilt',
  rewrite: 'rewrote',
  oversee: 'oversaw',
  undertake: 'undertook',
};

const DOUBLE_FINAL = new Set([
  'ship',
  'plan',
  'stop',
  'scrap',
  'drop',
  'map',
  'tag',
  'chat',
  'debug',
  'log',
  'plug',
  'commit',
  'submit',
  'transfer',
  'control',
  'equip',
  'trim',
  'wrap',
  'swap',
  'scan',
  'flag',
]);

/** Simple past of a base verb ("improve" → "improved", "build" → "built"). */
export function pastTense(verb: string): string {
  const lower = verb.toLowerCase();
  if (IRREGULAR[lower]) return IRREGULAR[lower]!;
  if (lower.endsWith('ed')) return lower;
  if (DOUBLE_FINAL.has(lower)) return `${lower}${lower.at(-1)}ed`;
  if (lower.endsWith('e')) return `${lower}d`;
  if (/[^aeiou]y$/.test(lower)) return `${lower.slice(0, -1)}ied`;
  return `${lower}ed`;
}

function capitalise(text: string): string {
  return text ? text[0]!.toUpperCase() + text.slice(1) : text;
}

/** Base verbs a weak opener may wrap ("Helped build", "Responsible for building"). */
const ACTION_VERBS: ReadonlySet<string> = new Set([
  ...Object.keys(IRREGULAR),
  ...DOUBLE_FINAL,
  'accelerate',
  'analyse',
  'analyze',
  'architect',
  'audit',
  'automate',
  'close',
  'configure',
  'consolidate',
  'coordinate',
  'create',
  'debug',
  'define',
  'deliver',
  'deploy',
  'design',
  'develop',
  'document',
  'enable',
  'establish',
  'evaluate',
  'expand',
  'fix',
  'generate',
  'hire',
  'implement',
  'improve',
  'increase',
  'integrate',
  'introduce',
  'launch',
  'maintain',
  'manage',
  'measure',
  'mentor',
  'migrate',
  'modernise',
  'modernize',
  'monitor',
  'negotiate',
  'onboard',
  'optimise',
  'optimize',
  'organise',
  'organize',
  'own',
  'prepare',
  'produce',
  'prototype',
  'raise',
  'recruit',
  'redesign',
  'reduce',
  'refactor',
  'research',
  'resolve',
  'review',
  'save',
  'scale',
  'secure',
  'simplify',
  'standardise',
  'standardize',
  'streamline',
  'support',
  'test',
  'track',
  'train',
  'transform',
  'upgrade',
]);

/** "building" → "build", "managing" → "manage", "shipping" → "ship"; null otherwise. */
function gerundBase(word: string): string | null {
  const lower = word.toLowerCase();
  if (!lower.endsWith('ing')) return null;
  const stem = lower.slice(0, -3);
  const candidates = [stem, `${stem}e`, /(.)\1$/.test(stem) ? stem.slice(0, -1) : ''];
  return candidates.find((candidate) => candidate && ACTION_VERBS.has(candidate)) ?? null;
}

/**
 * The verbs joined straight after the first one ("building and maintaining",
 * "design, build and test"), each turned to the past tense with `toBase`, and
 * whatever follows. Null when a joined word is not a verb it knows: half a
 * rewrite ("Built and maintaining") reads worse than none.
 */
function pastSeries(tail: string, toBase: (word: string) => string | null): string | null {
  let out = '';
  let rest = tail;
  for (;;) {
    const joined = rest.match(/^(\s*,\s*(?:and\s+|or\s+)?|\s+(?:and|or)\s+)([A-Za-z]+)\b(.*)$/s);
    if (!joined) return out + rest;
    const base = toBase(joined[2]!);
    if (!base) return null;
    out += `${joined[1]}${pastTense(base)}`;
    rest = joined[3]!;
  }
}

/** "design" → "design" when it is a verb this file knows; null otherwise. */
function knownVerb(word: string): string | null {
  const lower = word.toLowerCase();
  return ACTION_VERBS.has(lower) ? lower : null;
}

/**
 * "building the API" → "Built the API". A rest that opens with some other
 * "-ing" word ("everything", "using") is skipped (null), never mangled;
 * anything else goes to `otherwise`.
 */
function leadWithAction(rest: string, otherwise: (rest: string) => string | null): string | null {
  const match = rest.match(/^([A-Za-z]+)(.*)$/s);
  const word = match?.[1] ?? '';
  if (/ing$/i.test(word)) {
    const base = gerundBase(word);
    const tail = base ? pastSeries(match![2]!, gerundBase) : null;
    return base && tail !== null ? `${capitalise(pastTense(base))}${tail}` : null;
  }
  return otherwise(rest);
}

/** "Worked with" only becomes "Partnered with" when the object is people. */
const PEOPLE =
  /^(?:the\s+|our\s+|my\s+|a\s+|an\s+)?(?:[\w-]+\s+){0,3}?(?:teams?|stakeholders|engineers|designers|developers|customers|clients|partners|leadership|leaders|executives|managers|product|sales|marketing|founders|vendors|recruiters|researchers|analysts|scientists|colleagues|peers|cross-functional)\b/i;

interface VerbRule {
  pattern: RegExp;
  rewrite: (match: RegExpMatchArray, rest: string) => string | null;
  label: string;
}

const VERB_RULES: readonly VerbRule[] = [
  {
    label: 'Responsible for',
    pattern: /^(was\s+)?responsible\s+for\s+/i,
    rewrite: (_, rest) => leadWithAction(rest, (object) => `Owned ${object}`),
  },
  {
    label: 'In charge of',
    pattern: /^(was\s+)?in\s+charge\s+of\s+/i,
    rewrite: (_, rest) => leadWithAction(rest, (object) => `Led ${object}`),
  },
  {
    // "Worked on the billing service" did not say it was built, so a noun
    // object only gets the honest "Contributed to".
    label: 'Worked on',
    pattern: /^worked\s+on\s+/i,
    rewrite: (_, rest) => leadWithAction(rest, (object) => `Contributed to ${object}`),
  },
  {
    label: 'Worked with',
    pattern: /^worked\s+with\s+/i,
    rewrite: (_, rest) => (PEOPLE.test(rest) ? `Partnered with ${rest}` : null),
  },
  {
    // Only "Helped (to) <verb> …": "Helped the team migrate" names no verb of
    // the writer's own, so it is left for a human.
    label: 'Helped',
    pattern: /^helped\s+(to\s+)?([a-z]+)\b/i,
    rewrite: (match, rest) => {
      const word = match[2]!.toLowerCase();
      if (word === 'with' && !match[1])
        return leadWithAction(rest.trimStart(), (object) => `Supported ${object}`);
      if (!ACTION_VERBS.has(word)) return null;
      const tail = pastSeries(rest, knownVerb);
      return tail === null ? null : `${capitalise(pastTense(word))}${tail}`;
    },
  },
  {
    label: 'Assisted',
    pattern: /^assisted\s+(with|in)\s+/i,
    rewrite: (_, rest) => (/^[a-z]+ing\b/i.test(rest) ? null : `Supported ${rest}`),
  },
  {
    label: 'Participated in',
    pattern: /^(participated|was\s+involved|involved)\s+in\s+/i,
    rewrite: (_, rest) => `Contributed to ${rest}`,
  },
  { label: 'Utilized', pattern: /^utili[sz]ed\s+/i, rewrite: (_, rest) => `Used ${rest}` },
  { label: 'Handled', pattern: /^handled\s+/i, rewrite: (_, rest) => `Managed ${rest}` },
  {
    label: 'Duties included',
    pattern: /^duties\s+included\s+/i,
    rewrite: (_, rest) => capitalise(rest),
  },
];

export interface VerbUpgrade {
  path: string;
  owner: string;
  before: string;
  after: string;
  weak: string;
}

/** Bullets that open on a weak phrase, each with a stronger rewrite of the opening only. */
export function weakOpenings(mapping: ResumeMapping): VerbUpgrade[] {
  const out: VerbUpgrade[] = [];
  for (const bullet of allBullets(mapping)) {
    const text = bullet.text.trim();
    for (const rule of VERB_RULES) {
      const match = text.match(rule.pattern);
      if (!match) continue;
      const rest = text.slice(match[0].length);
      if (!rest.trim()) break;
      const after = rule.rewrite(match, rest);
      if (after && after !== text) {
        out.push({ path: bullet.path, owner: bullet.owner, before: text, after, weak: rule.label });
      }
      break;
    }
  }
  return out;
}

/** Writes one bullet's text by its dotted path (`experience.0.bullets.2.text`). */
export function setBulletText(mapping: ResumeMapping, path: string, text: string): ResumeMapping {
  const [section, i, , j] = path.split('.');
  const entryIndex = Number(i);
  const bulletIndex = Number(j);
  if (section !== 'experience' && section !== 'projects') return mapping;
  const entries = mapping[section] ?? [];
  const entry = entries[entryIndex];
  const bullet = entry?.bullets?.[bulletIndex];
  if (!entry || !bullet) return mapping;
  const bullets = entry.bullets.map((b, k) => (k === bulletIndex ? { ...b, text } : b));
  const nextEntries = entries.map((e, k) => (k === entryIndex ? { ...e, bullets } : e));
  return { ...mapping, [section]: nextEntries } as ResumeMapping;
}

// ── Page fit ─────────────────────────────────────────────────────────────────

/**
 * The next tighter presentation for "Shrink to fit": spacing first, then line
 * height, then margins, then type size (never below 0.88). Null when nothing
 * is left to tighten.
 */
export function tighterPresentation(
  presentation: ResumePresentation | undefined,
): ResumePresentation | null {
  const p = presentation ?? {};
  const spacing = p.sectionSpacing ?? 'standard';
  if (spacing === 'airy') return { ...p, sectionSpacing: 'standard' };
  if (spacing === 'standard') return { ...p, sectionSpacing: 'tight' };
  const line = p.lineHeight ?? 'comfortable';
  if (line === 'relaxed') return { ...p, lineHeight: 'comfortable' };
  if (line === 'comfortable') return { ...p, lineHeight: 'compact' };
  const margin = p.pageMargin ?? 'standard';
  if (margin === 'wide') return { ...p, pageMargin: 'standard' };
  if (margin === 'standard') return { ...p, pageMargin: 'narrow' };
  const scale = p.fontScale ?? 1;
  if (scale > 0.9) return { ...p, fontScale: Math.round((scale - 0.04) * 100) / 100 };
  if (scale > 0.88) return { ...p, fontScale: 0.88 };
  return null;
}

// ── Stats ────────────────────────────────────────────────────────────────────

export interface ResumeStats {
  words: number;
  bullets: number;
  /** Seconds at ~230 words a minute. */
  readSeconds: number;
  roles: number;
  certifications: number;
}

// ── Repeated words ───────────────────────────────────────────────────────────

/** Glue words that repeat in any prose; never worth flagging. */
const REPEAT_STOPWORDS = new Set([
  'about',
  'across',
  'after',
  'also',
  'based',
  'been',
  'both',
  'each',
  'from',
  'have',
  'into',
  'more',
  'most',
  'other',
  'over',
  'such',
  'than',
  'that',
  'their',
  'them',
  'they',
  'this',
  'through',
  'using',
  'were',
  'when',
  'which',
  'while',
  'with',
  'within',
  'years',
]);

interface RepeatedWord {
  word: string;
  count: number;
}

/**
 * Words the summary and bullets lean on three or more times ("developed" ×5),
 * most-used first. Skills are left out: repeating a skill the posting asks
 * for is the point. At most `limit` words.
 */
export function repeatedWords(mapping: ResumeMapping, limit = 8): RepeatedWord[] {
  const skills = new Set(
    (mapping.skills ?? []).flatMap((skill) =>
      (skill.name ?? '').toLowerCase().split(/[^a-z0-9+#.]+/),
    ),
  );
  const counts = new Map<string, number>();
  const texts = [mapping.summary ?? '', ...allBullets(mapping).map((bullet) => bullet.text)];
  for (const text of texts) {
    for (const match of text.toLowerCase().matchAll(/[a-z][a-z'-]{3,}/g)) {
      const word = match[0].replace(/['-]+$/, '');
      if (word.length < 4 || REPEAT_STOPWORDS.has(word) || skills.has(word)) continue;
      counts.set(word, (counts.get(word) ?? 0) + 1);
    }
  }
  return [...counts]
    .filter(([, count]) => count >= 3)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([word, count]) => ({ word, count }));
}

export function resumeStats(text: string, mapping: ResumeMapping): ResumeStats {
  const words = text.split(/\s+/).filter(Boolean).length;
  return {
    words,
    bullets: allBullets(mapping).length,
    readSeconds: Math.max(1, Math.round((words / 230) * 60)),
    roles: (mapping.experience ?? []).length,
    certifications: certList(mapping.certifications).length,
  };
}

// ── Impact Quantifier Workbench ──────────────────────────────────────────────

export type MetricFrameId = 'percentage' | 'latency' | 'scale' | 'savings';

export interface MetricFrameSpec {
  id: MetricFrameId;
  label: string;
  placeholder: string;
  samples: readonly string[];
  formatClause: (metricValue: string) => string;
}

export const METRIC_FRAMES: readonly MetricFrameSpec[] = [
  {
    id: 'percentage',
    label: '% Delta',
    placeholder: 'e.g. 35%',
    samples: ['35%', '48%', '2.5×'],
    formatClause: (val) => `improving performance and delivery efficiency by ${val.trim()}`,
  },
  {
    id: 'latency',
    label: 'Latency / Speed',
    placeholder: 'e.g. 140ms to 28ms p99',
    samples: ['40% p99 latency', '120ms to 25ms', '3× faster builds'],
    formatClause: (val) => `reducing end-to-end latency by ${val.trim()}`,
  },
  {
    id: 'scale',
    label: 'Scale / Volume',
    placeholder: 'e.g. 50K+ RPS across 12 services',
    samples: ['25K+ RPS', '100K+ daily active users', '99.99% uptime SLO'],
    formatClause: (val) => `scaling reliably to ${val.trim()}`,
  },
  {
    id: 'savings',
    label: 'Cost / Time Saved',
    placeholder: 'e.g. $40K/yr or 6 hrs/wk',
    samples: ['6 hrs/wk per engineer', '$45K/yr in cloud spend', '70% fewer incidents'],
    formatClause: (val) => `saving ${val.trim()} in operational overhead`,
  },
];

const HAS_METRIC_PATTERN =
  /(\d+(\.\d+)?\s*(%|x|×|ms|s|sec|mins?|hrs?|hours?|days?|k|m|b|\+|tb|gb|mb|rps|qps|users?|customers?|engineers?|services?|nodes?|teams?)|\$\s*\d+)/i;

export interface UnquantifiedBullet {
  path: string;
  owner: string;
  text: string;
  suggestedFrame: MetricFrameId;
}

function suggestMetricFrame(text: string): MetricFrameId {
  const lower = text.toLowerCase();
  if (/\b(latency|p99|p95|cache|query|index|fast|slow|build|compile|render|load)\b/.test(lower)) {
    return 'latency';
  }
  if (/\b(cost|spend|aws|gcp|cloud|automat|manual|triage|on-call|incident|hours?)\b/.test(lower)) {
    return 'savings';
  }
  if (
    /\b(scale|distributed|traffic|stream|kafka|service|cluster|api|user|customer|throughput)\b/.test(
      lower,
    )
  ) {
    return 'scale';
  }
  return 'percentage';
}

/** Bullets across experience and projects that lack concrete numeric proof. */
export function unquantifiedBullets(mapping: ResumeMapping): UnquantifiedBullet[] {
  const out: UnquantifiedBullet[] = [];
  for (const bullet of allBullets(mapping)) {
    const cleaned = bullet.text.trim();
    if (!cleaned || HAS_METRIC_PATTERN.test(cleaned)) continue;
    out.push({
      path: bullet.path,
      owner: bullet.owner,
      text: cleaned,
      suggestedFrame: suggestMetricFrame(cleaned),
    });
  }
  return out;
}

/** Appends a truthful, user-supplied metric clause to an unquantified bullet. */
export function quantifyBulletText(
  text: string,
  frameId: MetricFrameId,
  metricValue: string,
): string {
  const cleanMetric = metricValue.trim();
  const base = text
    .trim()
    .replace(/\s*[—–-]\s*quantify\s*\[[^\]]*\]\.?$/i, '')
    .replace(/[.!;,\s]+$/, '');
  if (!base || !cleanMetric) return text.trim();
  const frame = METRIC_FRAMES.find((f) => f.id === frameId) ?? METRIC_FRAMES[0]!;
  return `${base}, ${frame.formatClause(cleanMetric)}.`;
}
