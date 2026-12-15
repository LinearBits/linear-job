import { bestMatch } from './fuzzy';
import { codePointLength, normalizePhrase, splitOnce, unique } from './text';
import { cleanLine, nonEmpty } from './patterns';

const SKILL_ALIASES: Readonly<Record<string, string>> = {
  'amazon web services': 'AWS',
  angular: 'Angular',
  'apache hadoop': 'Hadoop',
  'apache kafka': 'Kafka',
  'apache spark': 'Apache Spark',
  aws: 'AWS',
  azure: 'Azure',
  'c sharp': 'C#',
  'c#': 'C#',
  'c plus plus': 'C++',
  'c++': 'C++',
  'cascading style sheets': 'CSS',
  css: 'CSS',
  django: 'Django',
  docker: 'Docker',
  dotnet: '.NET',
  '.net': '.NET',
  fastapi: 'FastAPI',
  figma: 'Figma',
  flask: 'Flask',
  gcp: 'GCP',
  git: 'Git',
  'github actions': 'GitHub Actions',
  go: 'Go',
  golang: 'Go',
  'google cloud platform': 'GCP',
  graphql: 'GraphQL',
  hadoop: 'Hadoop',
  html: 'HTML',
  java: 'Java',
  javascript: 'JavaScript',
  js: 'JavaScript',
  kafka: 'Kafka',
  kotlin: 'Kotlin',
  kubernetes: 'Kubernetes',
  linux: 'Linux',
  'machine learning': 'Machine Learning',
  mongodb: 'MongoDB',
  mysql: 'MySQL',
  'next js': 'Next.js',
  'next.js': 'Next.js',
  node: 'Node.js',
  'node js': 'Node.js',
  'node.js': 'Node.js',
  numpy: 'NumPy',
  pandas: 'pandas',
  php: 'PHP',
  postgres: 'PostgreSQL',
  postgresql: 'PostgreSQL',
  'power bi': 'Power BI',
  pyspark: 'PySpark',
  python: 'Python',
  pytorch: 'PyTorch',
  rapidfuzz: 'RapidFuzz',
  react: 'React',
  redis: 'Redis',
  rest: 'REST',
  'rest api': 'REST',
  ruby: 'Ruby',
  rust: 'Rust',
  scala: 'Scala',
  'scikit learn': 'scikit-learn',
  'scikit-learn': 'scikit-learn',
  spark: 'Apache Spark',
  'spark nlp': 'Spark NLP',
  spacy: 'spaCy',
  sql: 'SQL',
  swift: 'Swift',
  tableau: 'Tableau',
  tensorflow: 'TensorFlow',
  terraform: 'Terraform',
  typescript: 'TypeScript',
  ts: 'TypeScript',
  vue: 'Vue',
};

const SKILL_ALIAS_KEYS = Object.keys(SKILL_ALIASES);
const SKILL_PATTERNS = [...SKILL_ALIAS_KEYS]
  .sort((a, b) => b.length - a.length)
  .map((alias) => ({
    canonical: SKILL_ALIASES[alias] ?? alias,
    pattern: new RegExp(
      `(?<![\\p{L}\\p{N}_+#])${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_+#])`,
      'u',
    ),
  }));

export function canonicalSkill(value: string): string {
  const normalized = normalizePhrase(value);
  const exact = SKILL_ALIASES[normalized];
  if (exact) return exact;
  if (normalized.replace(/ /g, '').length < 4) return value.trim();
  const match = bestMatch(normalized, SKILL_ALIAS_KEYS, 94);
  if (match && Math.abs(match.choice.length - normalized.length) <= 4) {
    return SKILL_ALIASES[match.choice] ?? value.trim();
  }
  return value.trim();
}

export function parseSkills(lines: readonly string[]): string[] {
  const values: string[] = [];
  for (let line of nonEmpty(lines)) {
    const parts = splitOnce(line, ':');
    if (parts && codePointLength(parts[0]) < 42) line = parts[1];
    for (const raw of line.split(/[,;|•·]/u)) {
      const value = cleanLine(raw);
      if (value && codePointLength(value) <= 64) values.push(canonicalSkill(value));
    }
  }
  return unique(values.filter(Boolean)).slice(0, 80);
}

export function inferSkills(text: string): string[] {
  const padded = ` ${normalizePhrase(text)} `;
  const found = SKILL_PATTERNS.filter(({ pattern }) => pattern.test(padded)).map(
    ({ canonical }) => canonical,
  );
  return unique(found).slice(0, 80);
}
