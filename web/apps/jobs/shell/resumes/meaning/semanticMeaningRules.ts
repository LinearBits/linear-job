/** The word lists and patterns the résumé meaning lens reads bullets with. */

export const STRATEGIC_VERBS = new Set([
  'architected',
  'spearheaded',
  'pioneered',
  'defined',
  'established',
  'transformed',
  'designed',
  'invented',
  'scaled',
  'orchestrated',
  'unified',
  'led',
]);

export const OWNERSHIP_VERBS = new Set([
  'built',
  'launched',
  'delivered',
  'reduced',
  'accelerated',
  'eliminated',
  'automated',
  'migrated',
  'optimized',
  'resolved',
  'shipped',
  'drove',
  'cut',
  'increased',
  'improved',
]);

export const PASSIVE_OPENINGS =
  /^(helped|assisted|worked on|participated|responsible for|tasked with|involved in|contributed to|supported|handled|did|made)\b/i;

export const METRIC_RE =
  /(\d+(\.\d+)?\s*(%|x|ms|s|sec|mins?|hrs?|hours?|days?|k|m|b|\+|tb|gb|mb|rps|qps|users?|customers?|engineers?|teams?)|\$\s*\d+)/i;

export const SO_WHAT_RE =
  /\b(saving|reducing|increasing|enabling|cutting|preventing|improving|boosting|lowering|accelerating|eliminating|unlocking|resulting in|so that|which allowed|for \d+)\b/i;

export const BUZZWORDS = [
  'synergy',
  'rockstar',
  'ninja',
  'guru',
  'thought leader',
  'world-class',
  'best-in-class',
  'results-driven',
  'self-starter',
  'passionate',
  'dynamic',
  'leveraged',
  'utilized',
];

export const VERB_UPGRADE_RULES: ReadonlyArray<{ re: RegExp; strong: string }> = [
  { re: /^helped\b/i, strong: 'Partnered to deliver' },
  { re: /^assisted\b/i, strong: 'Co-engineered' },
  { re: /^worked on\b/i, strong: 'Built and shipped' },
  { re: /^participated\b/i, strong: 'Contributed directly to' },
  { re: /^responsible for\b/i, strong: 'Owned end-to-end' },
  { re: /^tasked with\b/i, strong: 'Delivered' },
  { re: /^involved in\b/i, strong: 'Drove' },
  { re: /^supported\b/i, strong: 'Maintained and hardened' },
  { re: /^handled\b/i, strong: 'Resolved and automated' },
];

export const IMPLICIT_SKILL_PATTERNS: ReadonlyArray<{
  skill: string;
  category: string;
  re: RegExp;
}> = [
  {
    skill: 'Distributed Systems',
    category: 'Systems',
    re: /\b(sharding|replication|consensus|raft|paxos|distributed|eventual consistency|idempoten|partition|fan-out|kafka|pubsub)\b/i,
  },
  {
    skill: 'Performance Optimization',
    category: 'Systems',
    re: /\b(p99|p95|latency|throughput|cache hit|memoiz|flamegraph|profiling|bottleneck|query plan|n\+1)\b/i,
  },
  {
    skill: 'Observability & Reliability',
    category: 'Infrastructure',
    re: /\b(slo|sla|sli|on-call|incident|postmortem|opentelemetry|prometheus|grafana|alerting|tracing|mttr)\b/i,
  },
  {
    skill: 'System Architecture',
    category: 'Architecture',
    re: /\b(rfc|adr|design doc|architected|decomposed|monolith|microservice|event-driven|schema design)\b/i,
  },
  {
    skill: 'Technical Leadership',
    category: 'Leadership',
    re: /\b(mentored|onboarding|code review|led a team|cross-functional|aligned|stakeholders|roadmap|staff)\b/i,
  },
  {
    skill: 'CI/CD & DevOps',
    category: 'Infrastructure',
    re: /\b(ci\/cd|github actions|terraform|kubernetes|helm|docker|canary|blue-green|rollback|deploy pipeline)\b/i,
  },
  {
    skill: 'Data Modeling & SQL',
    category: 'Data',
    re: /\b(postgres|postgresql|indexing|partitioning|etl|elt|warehouse|bigquery|snowflake|sql tuning)\b/i,
  },
  {
    skill: 'Security & Auth',
    category: 'Security',
    re: /\b(oauth|oidc|jwt|rbac|encryption|kms|csrf|xss|zero trust|audit log|soc2)\b/i,
  },
  {
    skill: 'A/B Testing & Experimentation',
    category: 'Product',
    re: /\b(a\/b test|experiment|conversion|funnel|cohort|retention|feature flag|telemetry)\b/i,
  },
  {
    skill: 'API Design',
    category: 'Backend',
    re: /\b(rest|graphql|grpc|openapi|webhook|rate limit|versioning|sdk|backward compat)\b/i,
  },
];

export const CATEGORY_PATTERNS: ReadonlyArray<{ label: string; re: RegExp }> = [
  {
    label: 'Systems & Scale',
    re: /\b(scale|latency|throughput|distributed|cache|sharding|queue|stream)\b/i,
  },
  {
    label: 'Product & Impact',
    re: /\b(user|customer|revenue|conversion|retention|checkout|growth|engagement)\b/i,
  },
  {
    label: 'Leadership & Scope',
    re: /\b(led|mentored|architected|cross-functional|roadmap|org|team of|rfc)\b/i,
  },
  {
    label: 'Reliability & Ops',
    re: /\b(uptime|slo|incident|mttr|ci\/cd|deploy|monitoring|observability|test)\b/i,
  },
  {
    label: 'Data & AI',
    re: /\b(ml|llm|embedding|vector|model|pipeline|analytics|sql|warehouse|etl)\b/i,
  },
];
