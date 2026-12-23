import type { ResumeMapping, ResumePresentation } from '../data/resumesApi';
import { allBullets } from './resumeQuantifier';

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
