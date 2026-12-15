export interface StudyRoadmapRecommendation {
  problemId: string;
  title: string;
  reason: string;
  href: string;
}

export interface RoleReadinessSnapshot {
  readinessPct: number;
  verdict: string;
  missingSkills: string[];
  updatedAt: string;
}

interface CatalogRule {
  keywords: readonly string[];
  problemId: string;
  title: string;
  reason: string;
}

const VERIFIED_STUDY_RULES: readonly CatalogRule[] = [
  {
    keywords: ['redis', 'cache', 'caching', 'memcache', 'cdn', 'memory', 'eviction'],
    problemId: 'prep-design-lru-cache',
    title: 'Design an LRU Cache',
    reason: 'Strengthens O(1) caching data structures & eviction tradeoffs',
  },
  {
    keywords: ['distributed', 'storage', 's3', 'blob', 'linux', 'file', 'filesystem', 'infra'],
    problemId: 'prep-design-design-in-memory-file-system',
    title: 'Design In-Memory File System',
    reason: 'Practices hierarchical metadata & path indexing',
  },
  {
    keywords: [
      'sql',
      'postgres',
      'postgresql',
      'mysql',
      'database',
      'analytics',
      'warehouse',
      'etl',
    ],
    problemId: 'prep-database-department-top-three-salaries',
    title: 'Department Top Three Salaries',
    reason: 'Sharpens SQL window functions & relational optimization',
  },
  {
    keywords: [
      'queue',
      'kafka',
      'worker',
      'async',
      'celery',
      'rate limit',
      'scheduler',
      'background',
    ],
    problemId: 'prep-arrays-task-scheduler',
    title: 'Task Scheduler',
    reason: 'Models cooldown scheduling & greedy queue throughput',
  },
  {
    keywords: ['stream', 'kafka', 'realtime', 'telemetry', 'metrics', 'latency', 'heap'],
    problemId: 'prep-design-find-median-from-data-stream',
    title: 'Find Median from Data Stream',
    reason: 'Covers two-heap streaming percentiles & latency bounds',
  },
  {
    keywords: ['api', 'hash', 'index', 'backend', 'go', 'python', 'typescript', 'java', 'rust'],
    problemId: 'prep-design-insert-delete-getrandom-o1',
    title: 'Insert Delete GetRandom O(1)',
    reason: 'Builds constant-time lookup & randomized sampling fundamentals',
  },
  {
    keywords: ['array', 'two pointer', 'search', 'sorting', 'algorithm'],
    problemId: 'two-sum-sorted',
    title: 'Two Sum II (Sorted Input)',
    reason: 'Reinforces sorted invariant & linear-time two-pointer scans',
  },
];

const FALLBACK_PROBLEMS: readonly CatalogRule[] = [
  {
    keywords: [],
    problemId: 'prep-arrays-two-sum',
    title: 'Two Sum',
    reason: 'Core warm-up problem for hash-map state & interview speed',
  },
  {
    keywords: [],
    problemId: 'prep-design-lru-cache',
    title: 'Design an LRU Cache',
    reason: 'Essential backend & systems coding interview staple',
  },
  {
    keywords: [],
    problemId: 'prep-arrays-task-scheduler',
    title: 'Task Scheduler',
    reason: 'Practiced frequently for backend platform & queue problems',
  },
];

export function buildStudyRoadmapForSkillGap(
  missingSkills: readonly string[],
): StudyRoadmapRecommendation[] {
  const joined = missingSkills.map((s) => s.toLowerCase());
  const picked = new Map<string, StudyRoadmapRecommendation>();

  for (const skill of joined) {
    for (const rule of VERIFIED_STUDY_RULES) {
      if (picked.has(rule.problemId)) continue;
      if (rule.keywords.some((kw) => skill.includes(kw))) {
        picked.set(rule.problemId, {
          problemId: rule.problemId,
          title: rule.title,
          reason: `${rule.reason} (covers "${skill}")`,
          href: `/learn/problems/${rule.problemId}`,
        });
      }
      if (picked.size >= 5) break;
    }
    if (picked.size >= 5) break;
  }

  for (const fallback of FALLBACK_PROBLEMS) {
    if (picked.size >= 3) break;
    if (!picked.has(fallback.problemId)) {
      picked.set(fallback.problemId, {
        problemId: fallback.problemId,
        title: fallback.title,
        reason: fallback.reason,
        href: `/learn/problems/${fallback.problemId}`,
      });
    }
  }

  return Array.from(picked.values());
}

const READINESS_PREFIX = 'linearbits:role-readiness:v2:';

export function loadRoleReadinessSnapshot(
  jobId: string,
  profileId: string | null | undefined,
): RoleReadinessSnapshot | null {
  if (typeof localStorage === 'undefined' || !jobId || !profileId) return null;
  try {
    const raw = localStorage.getItem(`${READINESS_PREFIX}${profileId}:${jobId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RoleReadinessSnapshot>;
    if (typeof parsed.readinessPct !== 'number') return null;
    return {
      readinessPct: parsed.readinessPct,
      verdict: parsed.verdict ?? '',
      missingSkills: Array.isArray(parsed.missingSkills) ? parsed.missingSkills : [],
      updatedAt: parsed.updatedAt ?? '',
    };
  } catch {
    return null;
  }
}

export function saveRoleReadinessSnapshot(
  jobId: string,
  snap: RoleReadinessSnapshot,
  profileId: string | null | undefined,
): void {
  if (typeof localStorage === 'undefined' || !jobId || !profileId) return;
  try {
    localStorage.setItem(`${READINESS_PREFIX}${profileId}:${jobId}`, JSON.stringify(snap));
  } catch {
    // Ignore quota errors in restricted storage environments.
  }
}
