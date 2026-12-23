import { canonicalSkill, skillIdFor } from '@jobs/shell/jobs/data/skillSpans';
import type { ResumeMapping, ResumeSkill } from '../data/resumesApi';
import { parseResumeDate } from '../coach/resumeCoach';

export {
  findDuplicateBullets,
  pastTense,
  setBulletText,
  tighterPresentation,
  weakOpenings,
  type DuplicatePair,
  type VerbUpgrade,
} from './resumeVerbFixers';
export {
  METRIC_FRAMES,
  quantifyBulletText,
  repeatedWords,
  resumeStats,
  unquantifiedBullets,
  type MetricFrameId,
  type MetricFrameSpec,
  type ResumeStats,
  type UnquantifiedBullet,
} from './resumeQuantifier';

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
