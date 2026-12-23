import type { ResumeMapping } from '../data/resumesApi';
import {
  bulletTense,
  clean,
  collectBullets,
  excerptOf,
  firstWord,
  readability,
  termPattern,
  words,
  type CoachBullet,
  type CoachFinding,
  type CoachReadability,
  type CoachSeverity,
} from './resumeCoachText';
import { resumeTimeline, timelineFindings, type CoachTimeline } from './resumeCoachTimeline';

export {
  COACH_CHECKS,
  bulletTense,
  readability,
  syllables,
  termPattern,
  type CoachCheckId,
  type CoachFinding,
  type CoachReadability,
} from './resumeCoachText';
export {
  formatMonths,
  parseResumeDate,
  resumeTimeline,
  type CoachTimeline,
  type ParsedResumeDate,
} from './resumeCoachTimeline';

/**
 * The Résumé Coach: deterministic writing, timeline, skills and contact checks
 * that run on every edit (no AI, no network). Each finding names the field it
 * is about as a dotted path (`experience.0.bullets.2.text`), the same
 * `data-resume-field` the editor form tags its inputs with, so the panel can
 * jump straight to it.
 */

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
