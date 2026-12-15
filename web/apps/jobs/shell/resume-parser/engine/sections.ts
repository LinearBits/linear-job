import { bestMatch } from './fuzzy';
import { isBullet } from './patterns';
import {
  codePointLength,
  isTitle,
  isUpper,
  normalizePhrase,
  splitLines,
  splitOnce,
  stripChars,
} from './text';

const SECTION_ALIASES = {
  contact: ['contact', 'contact information', 'contact details', 'personal details'],
  summary: [
    'summary',
    'professional summary',
    'executive summary',
    'profile',
    'about me',
    'objective',
    'career objective',
  ],
  skills: [
    'skills',
    'technical skills',
    'core skills',
    'key skills',
    'technologies',
    'tech stack',
    'expertise',
    'competencies',
    'tools',
  ],
  experience: [
    'experience',
    'work experience',
    'professional experience',
    'employment',
    'employment history',
    'work history',
    'career history',
  ],
  education: ['education', 'academic background', 'academics', 'qualifications', 'training'],
  projects: ['projects', 'personal projects', 'selected projects', 'key projects', 'open source'],
  awards: ['awards', 'honors', 'honours', 'awards and honors', 'awards honors', 'recognition'],
  publications: [
    'publications',
    'selected publications',
    'research publications',
    'papers',
    'articles',
  ],
  certifications: [
    'certifications',
    'certificates',
    'licenses',
    'licenses and certifications',
    'credentials',
  ],
  languages: ['languages', 'language skills', 'spoken languages'],
} as const;

type SectionId = keyof typeof SECTION_ALIASES;
const SECTION_IDS = Object.keys(SECTION_ALIASES) as SectionId[];

const ALIAS_TO_SECTION = new Map<string, SectionId>(
  SECTION_IDS.flatMap((section) =>
    SECTION_ALIASES[section].map((alias) => [alias, section] as [string, SectionId]),
  ),
);

export const PROJECT_SKILL_PREFIXES = new Set([
  'skills',
  'technical skills',
  'technologies',
  'tech stack',
  'tools',
]);

export interface DocumentSections {
  readonly header: string[];
  readonly sections: Record<SectionId, string[]>;
  readonly recognized: SectionId[];
  readonly unmatchedLines: number;
}

function emptySections(): Record<SectionId, string[]> {
  return Object.fromEntries(SECTION_IDS.map((id) => [id, []])) as unknown as Record<
    SectionId,
    string[]
  >;
}

export function splitSections(text: string): DocumentSections {
  const sections = emptySections();
  const header: string[] = [];
  const recognized: SectionId[] = [];
  let current: SectionId | '' = '';
  let seenSection = false;
  let unmatched = 0;

  for (const raw of splitLines(text)) {
    const line = raw.trim();
    const heading = sectionHeading(line);
    // "- Tools: Jira, Figma" under a job or a project is one of its bullets, not a new section.
    if (
      heading &&
      heading.remainder &&
      (current === 'experience' || current === 'projects') &&
      (isBullet(raw) ||
        (current === 'projects' &&
          heading.section === 'skills' &&
          PROJECT_SKILL_PREFIXES.has(normalizePhrase(splitOnce(line, ':')?.[0] ?? line))))
    ) {
      sections[current].push(raw);
      continue;
    }
    if (heading) {
      current = heading.section;
      seenSection = true;
      if (!recognized.includes(heading.section)) recognized.push(heading.section);
      if (heading.remainder) sections[heading.section].push(heading.remainder);
      continue;
    }
    if (current) sections[current].push(raw);
    else if (!seenSection) header.push(raw);
    else if (line) unmatched += 1;
  }
  return { header, sections, recognized, unmatchedLines: unmatched };
}

export function sectionHeading(
  line: string,
): { readonly section: SectionId; readonly remainder: string } | null {
  if (!line || codePointLength(line) > 120) return null;
  let candidate = line;
  let remainder = '';
  const parts = splitOnce(line, ':');
  if (parts && codePointLength(parts[0]) <= 42) {
    candidate = parts[0];
    remainder = parts[1].trim();
  }
  const normalized = normalizePhrase(stripChars(candidate, ':|—–-', 'right'));
  const exact = ALIAS_TO_SECTION.get(normalized);
  if (exact) return { section: exact, remainder };

  const words = normalized.split(' ').filter(Boolean);
  const visuallyHeading =
    line.endsWith(':') ||
    (isUpper(candidate) && /\p{L}/u.test(candidate)) ||
    (words.length <= 4 && isTitle(candidate));
  if (!visuallyHeading || words.length > 5) return null;
  // Short tokens fuzzy-match too eagerly ("ED" ≈ "Education").
  if (normalized.replace(/ /g, '').length < 4) return null;
  const match = bestMatch(normalized, ALIAS_TO_SECTION.keys(), 92);
  if (!match) return null;
  const section = ALIAS_TO_SECTION.get(match.choice);
  return section ? { section, remainder } : null;
}
