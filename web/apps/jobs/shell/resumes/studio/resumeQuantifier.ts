import { certList, type ResumeMapping } from '../data/resumesApi';

interface BulletRef {
  path: string;
  text: string;
  owner: string;
}

export function allBullets(mapping: ResumeMapping): BulletRef[] {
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

// ── Stats & Repeated words ───────────────────────────────────────────────────

export interface ResumeStats {
  words: number;
  bullets: number;
  /** Seconds at ~230 words a minute. */
  readSeconds: number;
  roles: number;
  certifications: number;
}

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
