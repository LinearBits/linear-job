// The Jobs skill vocabulary, keyed by Tech Encyclopedia id, and the
// position-aware detection built on it (job descriptions, résumé text).
//
// One vocabulary: while Learn's `tech` flag is on, Learn's live Tech
// Encyclopedia (`/api/tech-skills` through `contentApi` and the shared
// `techSkillsLive` cache) supplies every skill's name and aliases, and the
// encyclopedia's own entry backs each popover. The table below is what the
// encyclopedia can't say on its own: context guards for skills whose names are
// everyday words (Go, React, Swift, Spring…), and a baseline of ids so postings
// still read while the encyclopedia is off. Ids are the encyclopedia's; a
// baseline id it doesn't have yet simply has no entry to open.

import { escapeRegExp } from '@linearbits/shared/escapeRegExp';
import {
  getLiveTechSkillCategories,
  getLiveTechSkills,
  getTechSkillsGeneration,
  setLiveTechSkills,
  useLiveTechSkills,
} from '@/content/techSkillsLive';

export { getLiveTechSkillCategories, getLiveTechSkills, useLiveTechSkills };
export type { TechSkillDef };
import type { TechSkillDef, TechSkillKind, TechSkillRelationKind } from '@/content/techSkills.data';
import { pullTechSkills, type ApiTechSkillCatalog } from '@/platform/api/contentApi';

export interface SkillSpan {
  start: number;
  end: number;
  /** Display name, e.g. "React". */
  skill: string;
}

export interface TitleSpan {
  start: number;
  end: number;
  /** The matched title text as written, e.g. "Senior Backend Engineer". */
  title: string;
}

export interface EntityTextSpan {
  start: number;
  end: number;
  kind: 'skill' | 'title';
  key: string;
}

/**
 * Matchers that differ from "the name as a whole word": everyday words that only
 * count in tech context, and spellings the name alone misses. Keyed by
 * encyclopedia id; a guarded id ignores the encyclopedia's aliases.
 */
const SKILL_MATCH_OVERRIDES: Readonly<Record<string, RegExp>> = {
  javascript: /\bjavascript\b|\bes6\b/i,
  // Go / React / Spring / Swift are everyday English words. The bare
  // capitalized names only count in tech context (preceded by in/with/using/of,
  // adjacent to a list separator, followed by a tech noun, or "and <Tech>");
  // "Go above and beyond", "React with empathy", "Spring 2026", "swift
  // decisions" must not read as tech.
  go: /\b(?:[Gg][Oo][Ll][Aa][Nn][Gg]|(?<=\b(?:[Ii]n|[Ww]ith|[Uu]sing|of)\s)Go\b|Go(?=\s*[,/)])|Go(?=\s+(?:developers?|engineers?|engineering|programming|services|microservices|experience|expertise|backend|code|codebase|skills|APIs?)\b)|Go(?=\s+(?:and|or|\+|&)\s+[A-Z]))/,
  java: /\bjava\b(?!script)/i,
  swift: /\bSwift(?:UI)?\b(?!\s+(?:[Aa]ction|[Dd]ecision|[Rr]esponse)s?\b)/,
  cpp: /\bc\+\+/i,
  csharp: /(?<![\w#])c#|\.net\b/i,
  ruby: /\bruby\b(?:\s+on\s+rails)?/i,
  react:
    /\b(?:[Rr][Ee][Aa][Cc][Tt](?:\.?[Jj][Ss]|[\s-][Nn]ative)\b|(?<=\b(?:[Ii]n|[Ww]ith|[Uu]sing|of)\s)React\b|React(?=\s*[,/)])|React(?=\s+(?:developers?|engineers?|engineering|components?|hooks|apps?|applications?|experience|expertise|ecosystem|frontend|skills)\b)|React(?=\s+(?:and|or|\+|&)\s+[A-Z]))/,
  nextjs: /\bnext\.?js\b/i,
  vue: /\bvue(?:\.js)?\b/i,
  nodejs: /\bnode(?:\.js)?\b/i,
  spring: /\bspring[\s-]+(?:boot|framework|mvc|cloud)\b/i,
  postgresql: /\bpostgres(?:ql)?\b/i,
  spark: /\b(?:apache )?spark\b/i,
  aws: /\baws\b|amazon web services/i,
  gcp: /\bgcp\b|google cloud/i,
  kubernetes: /\bkubernetes\b|\bk8s\b/i,
  'ci-cd': /\bci\/?cd\b/i,
  'machine-learning': /\bmachine learning\b|\bml\b/i,
  llms: /\bllms?\b|large language model/i,
  nlp: /\bnlp\b|natural language processing/i,
  html: /\bhtml5?\b/i,
  css: /\bcss3?\b/i,
  rest: /\brest(?:ful)?(?:\s+apis?)?\b/i,
  express: /\bexpress(?:\.js)?\b/i,
  nestjs: /\bnest(?:\.?js|js)\b/i,
  'github-actions': /\bgithub\s*actions\b/i,
  lambda: /\b(?:aws\s+)?lambda\b/i,
  'scikit-learn': /\bscikit(?:-|\s*)learn\b|\bsklearn\b/i,
  salesforce: /\bsalesforce\b|\bsfdc\b/i,
  'auth-oauth': /\boauth2?\b/i,
  microservices: /\bmicroservices?\b/i,
};

/**
 * Skills Jobs reads while the encyclopedia is off, as `[encyclopedia id, display
 * name]`, ordered roughly by how strongly a hit signals the stack. Names match
 * the encyclopedia's (its `lexiconName`, else `name`); the drift test pins that.
 */
const SKILL_BASELINE: readonly (readonly [string, string])[] = [
  // languages
  ['typescript', 'TypeScript'],
  ['javascript', 'JavaScript'],
  ['python', 'Python'],
  ['go', 'Go'],
  ['rust', 'Rust'],
  ['java', 'Java'],
  ['kotlin', 'Kotlin'],
  ['swift', 'Swift'],
  ['cpp', 'C++'],
  ['csharp', 'C#'],
  ['ruby', 'Ruby'],
  ['php', 'PHP'],
  ['scala', 'Scala'],
  ['elixir', 'Elixir'],
  ['sql', 'SQL'],
  // frontend
  ['react', 'React'],
  ['nextjs', 'Next.js'],
  ['vue', 'Vue'],
  ['angular', 'Angular'],
  ['svelte', 'Svelte'],
  ['graphql', 'GraphQL'],
  ['tailwind', 'Tailwind'],
  // backend / data
  ['nodejs', 'Node.js'],
  ['django', 'Django'],
  ['rails', 'Rails'],
  ['spring', 'Spring'],
  ['postgresql', 'PostgreSQL'],
  ['mysql', 'MySQL'],
  ['mongodb', 'MongoDB'],
  ['redis', 'Redis'],
  ['kafka', 'Kafka'],
  ['elasticsearch', 'Elasticsearch'],
  ['spark', 'Spark'],
  ['airflow', 'Airflow'],
  ['dbt', 'dbt'],
  ['snowflake', 'Snowflake'],
  // cloud / infra
  ['aws', 'AWS'],
  ['gcp', 'GCP'],
  ['azure', 'Azure'],
  ['kubernetes', 'Kubernetes'],
  ['docker', 'Docker'],
  ['terraform', 'Terraform'],
  ['ci-cd', 'CI/CD'],
  // ai / ml
  ['machine-learning', 'Machine Learning'],
  ['pytorch', 'PyTorch'],
  ['tensorflow', 'TensorFlow'],
  ['llms', 'LLMs'],
  ['nlp', 'NLP'],
  ['computer-vision', 'Computer Vision'],
  // web / APIs
  ['html', 'HTML'],
  ['css', 'CSS'],
  ['rest', 'REST'],
  ['grpc', 'gRPC'],
  // frameworks / runtimes
  ['express', 'Express'],
  ['nestjs', 'NestJS'],
  ['flask', 'Flask'],
  ['fastapi', 'FastAPI'],
  ['laravel', 'Laravel'],
  ['flutter', 'Flutter'],
  ['android', 'Android'],
  ['ios', 'iOS'],
  ['electron', 'Electron'],
  ['redux', 'Redux'],
  ['vite', 'Vite'],
  ['webpack', 'Webpack'],
  // data stores / messaging
  ['cassandra', 'Cassandra'],
  ['dynamodb', 'DynamoDB'],
  ['rabbitmq', 'RabbitMQ'],
  ['bigquery', 'BigQuery'],
  ['sqlite', 'SQLite'],
  // cloud / ops
  ['jenkins', 'Jenkins'],
  ['github-actions', 'GitHub Actions'],
  ['helm', 'Helm'],
  ['ansible', 'Ansible'],
  ['lambda', 'Lambda'],
  ['serverless', 'Serverless'],
  ['prometheus', 'Prometheus'],
  ['grafana', 'Grafana'],
  ['datadog', 'Datadog'],
  ['linux', 'Linux'],
  ['bash', 'Bash'],
  ['git', 'Git'],
  // data science / llm tooling
  ['pandas', 'Pandas'],
  ['numpy', 'NumPy'],
  ['scikit-learn', 'scikit-learn'],
  ['langchain', 'LangChain'],
  ['openai', 'OpenAI'],
  // testing / quality
  ['jest', 'Jest'],
  ['cypress', 'Cypress'],
  ['playwright', 'Playwright'],
  ['selenium', 'Selenium'],
  ['pytest', 'Pytest'],
  // platforms / product
  ['salesforce', 'Salesforce'],
  ['prisma', 'Prisma'],
  ['trpc', 'tRPC'],
  ['zod', 'Zod'],
  ['auth-oauth', 'OAuth'],
  ['jira', 'Jira'],
  ['figma', 'Figma'],
  ['microservices', 'Microservices'],
  ['devops', 'DevOps'],
  ['sre', 'SRE'],
];

/** The id baseline, for the encyclopedia drift test. */
export const SKILL_BASELINE_IDS: readonly string[] = SKILL_BASELINE.map(([id]) => id);

/**
 * Display names for board skill tokens (the server's lowercase lexicon) that
 * neither the baseline nor the encyclopedia names, where title case reads wrong.
 */
const TOKEN_LABELS: Readonly<Record<string, string>> = {
  'power bi': 'Power BI',
  tdd: 'TDD',
  seo: 'SEO',
  sap: 'SAP',
  etl: 'ETL',
  junit: 'JUnit',
  webgl: 'WebGL',
  wasm: 'WASM',
  argocd: 'Argo CD',
  'sql server': 'SQL Server',
  clickhouse: 'ClickHouse',
  duckdb: 'DuckDB',
  gitlab: 'GitLab',
  opentelemetry: 'OpenTelemetry',
  huggingface: 'Hugging Face',
  sveltekit: 'SvelteKit',
  pnpm: 'pnpm',
  wordpress: 'WordPress',
  'objective-c': 'Objective-C',
  'three.js': 'Three.js',
};

// ─── the live encyclopedia ──────────────────────────────────────────────────

const RETRY_AFTER_FAILURE_MS = 60_000;
let pullState: 'idle' | 'loading' | 'loaded' = 'idle';
let failedAt = 0;

function toTechSkillDef(skill: ApiTechSkillCatalog['skills'][number]): TechSkillDef {
  return {
    ...skill,
    kind: (skill.kind || 'skill') as TechSkillKind,
    categoryIds: skill.categoryIds ?? [],
    aliases: skill.aliases ?? [],
    related: (skill.related ?? []).map((r) => ({
      toId: r.toId,
      kind: r.kind as TechSkillRelationKind,
    })),
  };
}

/**
 * Fill Learn's shared encyclopedia cache once per tab. Call only while the
 * `tech` flag is on: the API refuses every read while it's off.
 */
export function loadSkillVocabulary(): void {
  if (pullState !== 'idle' || getLiveTechSkills().length > 0) return;
  if (failedAt && Date.now() - failedAt < RETRY_AFTER_FAILURE_MS) return;
  pullState = 'loading';
  void pullTechSkills().then((result) => {
    if (result.ok && Array.isArray(result.data?.skills)) {
      pullState = 'loaded';
      setLiveTechSkills({
        skills: result.data.skills.map(toTechSkillDef),
        categories: (result.data.categories ?? []).map((c) => ({
          id: c.id,
          title: c.title,
          summary: c.summary ?? '',
          icon: c.icon ?? '',
        })),
      });
      return;
    }
    pullState = 'idle';
    failedAt = Date.now();
  });
}

/** Test hook: forget a previous pull. */
export function resetSkillVocabularyLoad(): void {
  pullState = 'idle';
  failedAt = 0;
}

/** Bumps whenever the encyclopedia's entries change; key memos on it. */
export function skillVocabularyVersion(): number {
  return getTechSkillsGeneration();
}

// ─── the compiled vocabulary ────────────────────────────────────────────────

interface Term {
  id: string;
  name: string;
  /** Global matcher (for matchAll); test() callers reset lastIndex. */
  re: RegExp;
  entry: TechSkillDef | null;
}

interface Vocabulary {
  version: number;
  terms: Term[];
  byId: Map<string, Term>;
  /** Normalized id / name / alias → term. */
  byKey: Map<string, Term>;
}

/** "Node.js", "node js", "nodejs" and "CI/CD" vs "cicd" share one key. */
function normKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s._/-]+/g, '');
}

/** Short or everyday aliases ("cv", "es", "pg", "cache") are too ambiguous to scan prose for. */
function phrasePattern(phrases: readonly string[]): RegExp | null {
  const parts = phrases
    .map((p) => p.trim())
    .filter((p) => p.length >= 3 || /[+#]/.test(p))
    .map((p) => escapeRegExp(p).replace(/\s+/g, '\\s+'));
  if (parts.length === 0) return null;
  return new RegExp(`(?<![\\w.])(?:${parts.join('|')})(?![\\w+#])`, 'gi');
}

function globalOf(re: RegExp): RegExp {
  return new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
}

function displayName(entry: TechSkillDef): string {
  return entry.lexiconName?.trim() || entry.name.trim();
}

let compiled: Vocabulary | null = null;

function compile(): Vocabulary {
  const version = getTechSkillsGeneration();
  if (compiled && compiled.version === version) return compiled;
  const live = new Map(getLiveTechSkills().map((entry) => [entry.id, entry]));
  const baseNames = new Set(SKILL_BASELINE.map(([, name]) => name.toLowerCase()));
  const terms: Term[] = [];

  const add = (id: string, fallbackName: string) => {
    const entry = live.get(id) ?? null;
    const name = entry ? displayName(entry) : fallbackName;
    const override = SKILL_MATCH_OVERRIDES[id];
    let re: RegExp | null = override ? globalOf(override) : null;
    if (!re) {
      // An alias that is another skill's name stays that skill's ("bash" is Bash, not Linux).
      const aliases = (entry?.aliases ?? []).filter((a) => !baseNames.has(a.toLowerCase()));
      re = phrasePattern([name, ...(entry && entry.name !== name ? [entry.name] : []), ...aliases]);
    }
    if (re) terms.push({ id, name, re, entry });
  };

  for (const [id, name] of SKILL_BASELINE) add(id, name);
  const known = new Set(SKILL_BASELINE_IDS);
  for (const entry of live.values()) if (!known.has(entry.id)) add(entry.id, displayName(entry));

  const byId = new Map(terms.map((t) => [t.id, t]));
  const byKey = new Map<string, Term>();
  for (const term of terms) {
    const keys = [term.id, term.name, term.entry?.name, ...(term.entry?.aliases ?? [])];
    for (const key of keys) {
      const k = key ? normKey(key) : '';
      if (k && !byKey.has(k)) byKey.set(k, term);
    }
  }
  compiled = { version, terms, byId, byKey };
  spanMemo.clear();
  entityMemo.clear();
  resolveMemo.clear();
  return compiled;
}

// The editor re-renders the template on every keystroke, so unchanged bullet
// strings must be O(1) lookups. Insertion-ordered Map doubles as an LRU-ish
// cap: evict the oldest entry once full.
const MEMO_CAP = 500;
const spanMemo = new Map<string, SkillSpan[]>();
const entityMemo = new Map<string, EntityTextSpan[]>();
const resolveMemo = new Map<string, Term | null>();

function remember<T>(memo: Map<string, T>, key: string, value: T): T {
  if (memo.size >= MEMO_CAP) {
    const oldest = memo.keys().next().value;
    if (oldest !== undefined) memo.delete(oldest);
  }
  memo.set(key, value);
  return value;
}

function recall<T>(memo: Map<string, T>, key: string): T | undefined {
  const hit = memo.get(key);
  if (hit === undefined) return undefined;
  // Refresh recency so hot strings survive eviction (Map keeps insert order).
  memo.delete(key);
  memo.set(key, hit);
  return hit;
}

/**
 * All skill mentions in `text`, sorted by start, non-overlapping. Overlaps
 * resolve to the longer span, then the earlier vocabulary entry (so "Ruby on
 * Rails" is one Ruby span, not Ruby + Rails).
 */
export function findSkillSpans(text: string): SkillSpan[] {
  if (!text) return [];
  const vocab = compile();
  const cached = recall(spanMemo, text);
  if (cached) return cached;

  const candidates: (SkillSpan & { order: number })[] = [];
  vocab.terms.forEach(({ name, re }, order) => {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      if (m.index === undefined || !m[0]) continue;
      candidates.push({ start: m.index, end: m.index + m[0].length, skill: name, order });
    }
  });
  candidates.sort(
    (a, b) => a.start - b.start || b.end - b.start - (a.end - a.start) || a.order - b.order,
  );
  const spans: SkillSpan[] = [];
  let lastEnd = -1;
  for (const c of candidates) {
    if (c.start < lastEnd) continue;
    spans.push({ start: c.start, end: c.end, skill: c.skill });
    lastEnd = c.end;
  }
  return remember(spanMemo, text, spans);
}

/** Skill names found in `text`, in vocabulary order (strongest stack signal first). */
export function extractSkillNames(text: string, max: number): string[] {
  if (!text) return [];
  const found: string[] = [];
  for (const term of compile().terms) {
    term.re.lastIndex = 0;
    if (!term.re.test(text)) continue;
    found.push(term.name);
    if (found.length >= max) break;
  }
  return found;
}

// Job-title matcher: optional seniority + one-or-more discipline words + role
// noun ("Senior Backend Engineer", "machine learning engineer"), a bare
// seniority + noun ("Staff Engineer"), or a handful of noun-only titles.
const TITLE_RE = new RegExp(
  String.raw`\b(?:(?:junior|senior|staff|principal|lead|associate|distinguished)\s+)?` +
    String.raw`(?:(?:software|backend|back-?end|frontend|front-?end|full[\s-]?stack|web|mobile|ios|android|data|ml|machine\s+learning|ai|devops|site\s+reliability|platform|cloud|security|qa|embedded|game|systems?|solutions?|infrastructure)\s+)+` +
    String.raw`(?:engineer|developer|architect|scientist|analyst|designer)s?\b` +
    '|' +
    String.raw`\b(?:junior|senior|staff|principal|lead|associate|distinguished)\s+(?:engineer|developer|architect|scientist|analyst|designer)s?\b` +
    '|' +
    String.raw`\b(?:engineering|product|program)\s+manager\b` +
    '|' +
    String.raw`\btech(?:nical)?\s+lead\b`,
  'gi',
);

/** All job-title mentions in `text`, sorted by start. */
export function findTitleSpans(text: string): TitleSpan[] {
  if (!text) return [];
  TITLE_RE.lastIndex = 0;
  const spans: TitleSpan[] = [];
  for (const m of text.matchAll(TITLE_RE)) {
    if (m.index === undefined || !m[0]) continue;
    spans.push({ start: m.index, end: m.index + m[0].length, title: m[0].trim() });
  }
  return spans;
}

/**
 * Skill + title mentions in `text`, non-overlapping and sorted by start.
 * Overlaps resolve to the longer span, so "Machine Learning Engineer" is one
 * title span rather than a "Machine Learning" skill inside it.
 */
export function findEntitySpans(text: string): EntityTextSpan[] {
  if (!text) return [];
  compile();
  const cached = recall(entityMemo, text);
  if (cached) return cached;
  const candidates: (EntityTextSpan & { order: number })[] = [];
  for (const s of findSkillSpans(text)) {
    candidates.push({ start: s.start, end: s.end, kind: 'skill', key: s.skill, order: 1 });
  }
  for (const t of findTitleSpans(text)) {
    candidates.push({ start: t.start, end: t.end, kind: 'title', key: t.title, order: 0 });
  }
  candidates.sort(
    (a, b) => a.start - b.start || b.end - b.start - (a.end - a.start) || a.order - b.order,
  );
  const spans: EntityTextSpan[] = [];
  let lastEnd = -1;
  for (const c of candidates) {
    if (c.start < lastEnd) continue;
    spans.push({ start: c.start, end: c.end, kind: c.kind, key: c.key });
    lastEnd = c.end;
  }
  return remember(entityMemo, text, spans);
}

function resolve(name: string): Term | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  const vocab = compile();
  const exact = vocab.byKey.get(normKey(trimmed));
  if (exact) return exact;
  const lower = trimmed.toLowerCase();
  const cached = resolveMemo.get(lower);
  if (cached !== undefined) return cached;
  // Only a whole-label match names the skill: "Golang" is Go, "Terraform Cloud" is not Terraform.
  let found: Term | null = null;
  for (const term of vocab.terms) {
    term.re.lastIndex = 0;
    const m = term.re.exec(trimmed);
    if (m && m.index === 0 && m[0].length === trimmed.length) {
      found = term;
      break;
    }
  }
  return remember(resolveMemo, lower, found);
}

/** Display name for a free-form skill label ("reactjs" → "React"); null when unknown. */
export function canonicalSkill(name: string): string | null {
  return resolve(name)?.name ?? null;
}

/** Tech Encyclopedia id for a skill label ("k8s" → "kubernetes"); null when unknown. */
export function skillIdFor(name: string): string | null {
  return resolve(name)?.id ?? null;
}

/** The encyclopedia's live entry for a skill label, when the encyclopedia is loaded. */
export function skillEntryFor(name: string): TechSkillDef | null {
  return resolve(name)?.entry ?? null;
}

/** One key per skill however it is spelled — for de-duplicating merged lists. */
export function skillDedupKey(name: string): string {
  return skillIdFor(name) ?? normKey(name);
}

/** Chip / heading label for a skill token or name ("ci cd" → "CI/CD", "power bi" → "Power BI"). */
export function skillLabel(name: string): string {
  const known = canonicalSkill(name);
  if (known) return known;
  const raw = name.trim();
  const token = TOKEN_LABELS[raw.toLowerCase()];
  if (token) return token;
  // Already-cased names ("Terraform Cloud") keep their author's casing.
  if (raw !== raw.toLowerCase()) return raw;
  return raw
    .split(/\s+/)
    .map((part) => (part ? part[0]!.toUpperCase() + part.slice(1) : part))
    .join(' ');
}
