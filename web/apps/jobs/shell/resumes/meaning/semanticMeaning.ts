import { countLabel } from '@/lib/utils/plural';
import type { ResumeMapping } from '../data/resumesApi';
import { bulletList } from '../resumeEditorHelpers';
import {
  STRATEGIC_VERBS,
  OWNERSHIP_VERBS,
  PASSIVE_OPENINGS,
  METRIC_RE,
  SO_WHAT_RE,
  BUZZWORDS,
  VERB_UPGRADE_RULES,
  IMPLICIT_SKILL_PATTERNS,
  CATEGORY_PATTERNS,
} from './semanticMeaningRules';

function cleanText(value: string | undefined | null): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

/** Normalizes `experience[0].bullets[1]` or `experience.0.bullets.1` to `[data-resume-field]` dot syntax. */
export function normalizeMeaningFieldPath(path: string): string {
  const dotted = path
    .trim()
    .replace(/\[(\d+)\]/g, '.$1')
    .replace(/\.+/g, '.');
  if (/^(experience|projects)\.\d+\.bullets\.\d+$/.test(dotted)) {
    return `${dotted}.text`;
  }
  return dotted;
}

export type MeaningAudience = 'recruiter' | 'hiring_manager' | 'staff_peer';
export type MeaningSignalTier = 'authority' | 'scope' | 'implicit' | 'risk';

export interface BulletMeaning {
  path: string;
  section: 'experience' | 'projects';
  entryIndex: number;
  bulletIndex: number;
  roleLabel: string;
  text: string;
  signalTier: MeaningSignalTier;
  verbTier: 'strategic' | 'ownership' | 'execution' | 'passive';
  hasMetric: boolean;
  hasSoWhat: boolean;
  literalSummary: string;
  inferredCapability: string;
  recruiterSubtext: string;
  unspokenRisk: string;
  implicitSkills: string[];
  suggestedUpgrade: string;
}

export interface ImplicitSkillFinding {
  skill: string;
  category: string;
  confidence: number;
  evidence: string;
  path: string;
}

interface SenioritySpectrum {
  level: string;
  confidence: number;
  rationale: string;
  executionPct: number;
  ownershipPct: number;
  architecturePct: number;
  leveragePct: number;
  impactRatio: number;
}

interface NarrativeCoherence {
  score: number;
  thesis: string;
  overlapWarning: string | null;
  gaps: string[];
}

interface MeaningInterviewProbe {
  question: string;
  whyAsked: string;
  targetPath: string;
}

export interface ResumeMeaningReport {
  audience: MeaningAudience;
  executiveRead: string;
  pitch60s: string;
  seniority: SenioritySpectrum;
  coherence: NarrativeCoherence;
  implicitSkills: ImplicitSkillFinding[];
  bulletMeanings: BulletMeaning[];
  categoryHeat: Array<{ label: string; count: number; pct: number }>;
  interviewProbes: MeaningInterviewProbe[];
  buzzwordCount: number;
  evidenceDensity: number;
}

function firstWord(text: string): string {
  return (
    cleanText(text)
      .split(/\s+/)[0]
      ?.toLowerCase()
      .replace(/[^a-z-]/g, '') ?? ''
  );
}

function detectVerbTier(text: string): BulletMeaning['verbTier'] {
  const trimmed = cleanText(text);
  if (!trimmed) return 'passive';
  if (PASSIVE_OPENINGS.test(trimmed)) return 'passive';
  const word = firstWord(trimmed);
  if (STRATEGIC_VERBS.has(word)) return 'strategic';
  if (OWNERSHIP_VERBS.has(word)) return 'ownership';
  return 'execution';
}

function buildSuggestedUpgrade(
  text: string,
  verbTier: BulletMeaning['verbTier'],
  hasMetric: boolean,
): string {
  const trimmed = cleanText(text);
  if (!trimmed) return '';
  let next = trimmed;
  if (verbTier === 'passive') {
    for (const { re, strong } of VERB_UPGRADE_RULES) {
      if (re.test(next)) {
        next = next.replace(re, strong);
        break;
      }
    }
  }
  if (!hasMetric) {
    next = `${next.replace(/\.$/, '')} — quantify [scale, latency, or % impact].`;
  }
  return next === trimmed ? '' : next;
}

export function analyzeBulletMeaning(
  rawText: string,
  opts: {
    path: string;
    section: 'experience' | 'projects';
    entryIndex: number;
    bulletIndex: number;
    roleLabel: string;
    audience?: MeaningAudience;
  },
): BulletMeaning {
  const text = cleanText(rawText);
  const audience = opts.audience ?? 'hiring_manager';
  const verbTier = detectVerbTier(text);
  const hasMetric = METRIC_RE.test(text);
  const hasSoWhat = SO_WHAT_RE.test(text) || hasMetric;
  const wordCount = text ? text.split(/\s+/).length : 0;

  const implicitSkills = IMPLICIT_SKILL_PATTERNS.filter((p) => p.re.test(text)).map((p) => p.skill);

  let signalTier: MeaningSignalTier = 'implicit';
  if (verbTier === 'passive' || (!hasMetric && wordCount < 8)) {
    signalTier = 'risk';
  } else if (hasMetric && (verbTier === 'strategic' || verbTier === 'ownership')) {
    signalTier = 'authority';
  } else if (verbTier === 'strategic' || implicitSkills.length > 0) {
    signalTier = 'scope';
  }

  const literalSummary =
    wordCount === 0
      ? 'Empty bullet.'
      : `${countLabel(wordCount, 'word')} opening with “${firstWord(text) || 'statement'}”${hasMetric ? ' with explicit quantification' : ' without a numeric metric'}.`;

  const inferredCapability =
    verbTier === 'strategic'
      ? 'Signals architecture/system-level judgment and cross-boundary ownership.'
      : verbTier === 'ownership'
        ? 'Signals end-to-end delivery ownership rather than ticket-taking.'
        : verbTier === 'passive'
          ? 'Reads as supporting participation rather than primary ownership.'
          : 'Signals solid hands-on implementation; scope boundary is implicit.';

  const recruiterSubtext =
    audience === 'recruiter'
      ? hasMetric
        ? 'Fast 6-second proof: concrete outcome stands out immediately in a skim.'
        : 'Skims as a job description duty — recruiters look for scale, team size, or % delta.'
      : audience === 'staff_peer'
        ? implicitSkills.length > 0
          ? `Peers infer competence in ${implicitSkills.slice(0, 2).join(' + ')}; will probe tradeoffs.`
          : 'Peers will ask about architectural constraints, failure modes, and why this approach won.'
        : hasMetric && hasSoWhat
          ? 'Hiring manager sees measurable business/engineering leverage tied directly to your action.'
          : 'Hiring manager wonders: “What changed because you built this, and what was YOUR piece?”';

  const unspokenRisk =
    verbTier === 'passive'
      ? 'Passive opener (“helped / worked on”) dilutes credit and triggers follow-up on actual ownership.'
      : !hasMetric
        ? 'No scale or before/after baseline — easy to underestimate impact compared to peers.'
        : wordCount > 34
          ? 'Dense (>34 words) — key metric risks getting buried past line 2 during a fast scan.'
          : /\b(our team|we)\b/i.test(text)
            ? 'Uses “we/our team” — clarify your individual technical decision vs group execution.'
            : 'Clear, defensible claim; expect deep-dive on tradeoff rationale.';

  const suggestedUpgrade = buildSuggestedUpgrade(text, verbTier, hasMetric);

  return {
    path: opts.path,
    section: opts.section,
    entryIndex: opts.entryIndex,
    bulletIndex: opts.bulletIndex,
    roleLabel: opts.roleLabel,
    text,
    signalTier,
    verbTier,
    hasMetric,
    hasSoWhat,
    literalSummary,
    inferredCapability,
    recruiterSubtext,
    unspokenRisk,
    implicitSkills,
    suggestedUpgrade,
  };
}

export function inferImplicitSkills(mapping: ResumeMapping): ImplicitSkillFinding[] {
  const listed = new Set(
    (mapping.skills ?? []).map((s) => cleanText(s.name).toLowerCase()).filter(Boolean),
  );
  const found = new Map<string, ImplicitSkillFinding>();

  const scanText = (text: string, path: string) => {
    const cleaned = cleanText(text);
    if (!cleaned) return;
    for (const pat of IMPLICIT_SKILL_PATTERNS) {
      if (listed.has(pat.skill.toLowerCase()) || found.has(pat.skill)) continue;
      if (pat.re.test(cleaned)) {
        found.set(pat.skill, {
          skill: pat.skill,
          category: pat.category,
          confidence: 0.86,
          evidence: cleaned.length > 110 ? `${cleaned.slice(0, 107)}…` : cleaned,
          path,
        });
      }
    }
  };

  if (mapping.summary) scanText(mapping.summary, 'summary');
  (mapping.experience ?? []).forEach((exp, ei) => {
    bulletList(exp.bullets).forEach((b, bi) => {
      scanText(b.text, `experience.${ei}.bullets.${bi}.text`);
    });
  });
  (mapping.projects ?? []).forEach((proj, pi) => {
    bulletList(proj.bullets).forEach((b, bi) => {
      scanText(b.text, `projects.${pi}.bullets.${bi}.text`);
    });
  });

  return [...found.values()];
}

export function analyzeFullResumeMeaning(
  mapping: ResumeMapping,
  audience: MeaningAudience = 'hiring_manager',
): ResumeMeaningReport {
  const bullets: BulletMeaning[] = [];
  (mapping.experience ?? []).forEach((exp, ei) => {
    const roleLabel = [exp.role, exp.company].filter(Boolean).join(' · ') || `Role ${ei + 1}`;
    bulletList(exp.bullets).forEach((b, bi) => {
      if (!cleanText(b.text)) return;
      bullets.push(
        analyzeBulletMeaning(b.text, {
          path: `experience.${ei}.bullets.${bi}.text`,
          section: 'experience',
          entryIndex: ei,
          bulletIndex: bi,
          roleLabel,
          audience,
        }),
      );
    });
  });
  (mapping.projects ?? []).forEach((proj, pi) => {
    const roleLabel = proj.name || `Project ${pi + 1}`;
    bulletList(proj.bullets).forEach((b, bi) => {
      if (!cleanText(b.text)) return;
      bullets.push(
        analyzeBulletMeaning(b.text, {
          path: `projects.${pi}.bullets.${bi}.text`,
          section: 'projects',
          entryIndex: pi,
          bulletIndex: bi,
          roleLabel,
          audience,
        }),
      );
    });
  });

  const total = bullets.length || 1;
  const strategicCount = bullets.filter((b) => b.verbTier === 'strategic').length;
  const ownershipCount = bullets.filter((b) => b.verbTier === 'ownership').length;
  const metricCount = bullets.filter((b) => b.hasMetric).length;
  const passiveCount = bullets.filter((b) => b.verbTier === 'passive').length;

  const architecturePct = Math.round((strategicCount / total) * 100);
  const ownershipPct = Math.round((ownershipCount / total) * 100);
  const executionPct = Math.max(0, 100 - architecturePct - ownershipPct);
  const impactRatio = Math.round((metricCount / total) * 100);
  const leveragePct = Math.min(100, Math.round(architecturePct * 1.25 + impactRatio * 0.45));

  const rolesCount = (mapping.experience ?? []).length;
  let level = 'Early-Career / Mid-Level IC';
  let confidence = 0.72;
  if (architecturePct >= 28 || (rolesCount >= 3 && leveragePct >= 55)) {
    level = 'Staff / Principal / Lead';
    confidence = 0.84;
  } else if (ownershipPct + architecturePct >= 45 || (rolesCount >= 2 && impactRatio >= 40)) {
    level = 'Senior IC';
    confidence = 0.8;
  }

  const seniority: SenioritySpectrum = {
    level,
    confidence,
    rationale: `${metricCount} of ${bullets.length} bullets carry numeric proof (${impactRatio}%), with ${strategicCount} strategic/architecture openers and ${ownershipCount} ownership openers.`,
    executionPct,
    ownershipPct,
    architecturePct,
    leveragePct,
    impactRatio,
  };

  const headline = cleanText(mapping.contact?.headline);
  const summary = cleanText(mapping.summary);
  const latestRole = cleanText(mapping.experience?.[0]?.role);
  const gaps: string[] = [];
  if (!headline)
    gaps.push(
      'Missing a positioning headline beneath your name — readers have to guess your target role.',
    );
  if (!summary) gaps.push('No executive summary to anchor the 6-second career thesis.');
  if (passiveCount > 0) {
    gaps.push(
      `${passiveCount} bullet${passiveCount === 1 ? '' : 's'} start with passive phrasing (“helped / responsible for”).`,
    );
  }
  if (impactRatio < 35 && bullets.length >= 4) {
    gaps.push(
      'Under 35% of bullets carry metrics — high risk of reading as duties rather than outcomes.',
    );
  }
  if (
    headline &&
    latestRole &&
    !headline.toLowerCase().includes(latestRole.split(' ')[0]?.toLowerCase() ?? '')
  ) {
    const overlap = headline
      .toLowerCase()
      .split(/\W+/)
      .some((w) => w.length > 3 && latestRole.toLowerCase().includes(w));
    if (!overlap) {
      gaps.push(
        `Headline (“${headline}”) diverges from your latest title (“${latestRole}”) — ensure your summary bridges the pivot.`,
      );
    }
  }

  let overlapWarning: string | null = null;
  if (summary && bullets[0]) {
    const summaryWords = new Set(
      summary
        .toLowerCase()
        .split(/\W+/)
        .filter((w) => w.length > 4),
    );
    const topBulletWords = bullets[0].text
      .toLowerCase()
      .split(/\W+/)
      .filter((w) => w.length > 4);
    const shared = topBulletWords.filter((w) => summaryWords.has(w));
    if (shared.length >= 5) {
      overlapWarning = `Summary repeats phrasing from your top bullet (${shared.slice(0, 3).join(', ')}) — make summary macro-level instead.`;
    }
  }

  const coherenceScore = Math.max(
    25,
    Math.min(100, 92 - gaps.length * 14 - (overlapWarning ? 8 : 0) + (impactRatio >= 50 ? 6 : 0)),
  );

  const thesis = headline
    ? `Positioned as ${headline}${latestRole ? `, backed most recently by ${latestRole}` : ''}.`
    : latestRole
      ? `Inferred positioning from latest role: ${latestRole}.`
      : 'Add a headline and experience entries to establish a clear career thesis.';

  const implicitSkills = inferImplicitSkills(mapping);

  const allText = [summary, ...bullets.map((b) => b.text)].join(' ').toLowerCase();
  const buzzwordCount = BUZZWORDS.reduce((sum, word) => sum + (allText.includes(word) ? 1 : 0), 0);

  const categoryCounts = CATEGORY_PATTERNS.map((cat) => ({
    label: cat.label,
    count: bullets.filter((b) => cat.re.test(b.text)).length,
  }));
  const maxCat = Math.max(1, ...categoryCounts.map((c) => c.count));
  const categoryHeat = categoryCounts.map((c) => ({
    ...c,
    pct: Math.round((c.count / maxCat) * 100),
  }));

  const interviewProbes: MeaningInterviewProbe[] = bullets
    .filter((b) => b.signalTier === 'risk' || b.signalTier === 'authority')
    .slice(0, 4)
    .map((b) => ({
      question:
        b.signalTier === 'risk'
          ? `Walk me through your specific technical decisions and measurable outcome in “${b.roleLabel}”.`
          : `How did you validate the tradeoff and scale behind: “${b.text.slice(0, 75)}${b.text.length > 75 ? '…' : ''}”?`,
      whyAsked: b.unspokenRisk,
      targetPath: b.path,
    }));

  const topProof = bullets.find((b) => b.signalTier === 'authority') ?? bullets[0];
  const skillPreview = (mapping.skills ?? [])
    .slice(0, 4)
    .map((s) => s.name)
    .filter(Boolean)
    .join(', ');

  const executiveRead = `${level} signal (${impactRatio}% quantified bullets). ${
    topProof
      ? `Strongest anchor: “${topProof.text.slice(0, 95)}${topProof.text.length > 95 ? '…' : ''}”.`
      : 'Add concrete outcomes to anchor your 6-second impression.'
  } ${implicitSkills.length > 0 ? `${implicitSkills.length} implicit skills surfaced from bullets aren’t listed in Skills yet.` : ''}`.trim();

  const pitch60s = [
    mapping.contact?.name ? `I’m ${mapping.contact.name}` : 'I’m an engineer',
    headline
      ? `focused on ${headline}.`
      : latestRole
        ? `most recently serving as ${latestRole}.`
        : '.',
    topProof ? `Recently, I ${topProof.text.charAt(0).toLowerCase()}${topProof.text.slice(1)}` : '',
    skillPreview ? `My core toolkit spans ${skillPreview}.` : '',
  ]
    .filter(Boolean)
    .join(' ');

  return {
    audience,
    executiveRead,
    pitch60s,
    seniority,
    coherence: {
      score: coherenceScore,
      thesis,
      overlapWarning,
      gaps,
    },
    implicitSkills,
    bulletMeanings: bullets,
    categoryHeat,
    interviewProbes,
    buzzwordCount,
    evidenceDensity: impactRatio,
  };
}
