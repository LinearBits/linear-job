/**
 * Job digest — turns a posting's description into the structured sections the
 * detail panel renders: a short summary, responsibility / requirement /
 * nice-to-have bullets, quick highlight facts, and a detected tech-skill set.
 *
 * Source boards often ship HTML; `htmlToPlainText` flattens that first (block
 * tags → newlines, `<li>` → "- " bullets). The parser then keys off blank-line
 * paragraphs, common section headings, and bullet markers. It is intentionally
 * forgiving: thin or heading-less postings still yield a summary and
 * best-effort bullets.
 */

import type { AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import { extractSkillNames } from './skillSpans';

const HTML_BREAK_RE = /<(?:br\s*\/?|\/p|\/ul|\/ol|\/div|\/h[1-6]|\/tr|\/blockquote)[^>]*>/gi;
const HTML_BULLET_RE = /<li[^>]*>/gi;
const HTML_TAG_RE = /<[^>]*>/gs;
const HTML_MARKER_RE =
  /<(?:p|div|span|br|ul|ol|li|h[1-6]|strong|em|b|i|a|table|tr|td|th|blockquote|font|section|article|header|footer|main|nav|img|hr)\b/i;
const ESCAPED_HTML_MARKER_RE = /&lt;(?:p|div|span|br|ul|ol|li|h[1-6]|strong|em|b|i|a|table)\b/i;

function safeCodePoint(code: number): string {
  return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => safeCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, '&');
}

/**
 * Flatten HTML (or entity-escaped HTML) job descriptions to readable plain text.
 * Leaves plain text with incidental angle brackets (e.g. `Vec<T>`) alone.
 */
export function htmlToPlainText(input: string): string {
  let s = (input ?? '').replace(/\r\n/g, '\n');
  if (!s.trim()) return '';

  if (ESCAPED_HTML_MARKER_RE.test(s)) {
    s = decodeHtmlEntities(s);
  }
  if (!HTML_MARKER_RE.test(s)) {
    return s.trim();
  }

  s = s.replace(HTML_BREAK_RE, '\n');
  s = s.replace(HTML_BULLET_RE, '\n- ');
  s = s.replace(HTML_TAG_RE, ' ');
  s = decodeHtmlEntities(s);
  s = s.replace(/[ \t\u00a0]+/g, ' ');
  s = s.replace(/[ \t]+\n/g, '\n');
  s = s.replace(/\n[ \t]+/g, '\n');
  s = s.replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

export interface JobDigest {
  /** 1–2 sentence overview drawn from the opening prose. */
  summary: string;
  /** Punchy, text-derived quick facts (seniority, comp, equity, …). */
  highlights: string[];
  /** "What you'll do" bullets. */
  responsibilities: string[];
  /** "What we're looking for" bullets. */
  requirements: string[];
  /** "Nice to have" / bonus bullets. */
  niceToHave: string[];
  /** Canonical tech skills detected anywhere in the text. */
  skills: string[];
  /** True when the source text was too thin to extract any structure. */
  sparse: boolean;
}

type Bucket = 'responsibilities' | 'requirements' | 'niceToHave' | 'ignore';

// ─── section heading detection ──────────────────────────────────────────────
// Order matters: nice-to-have is tested before requirements ("preferred
// qualifications" contains "qualification"), and ignored sections (benefits,
// about-us) are matched so their bullets don't spill into the previous bucket.

const HEADING_RULES: { bucket: Bucket; re: RegExp }[] = [
  {
    bucket: 'ignore',
    re: /\b(?:benefits?|perks|what we offer|why (?:join|you'?ll love)|compensation|our offer|about (?:us|the company|the team|company|our)|who we are|our mission|equal opportunity|eeo)\b/i,
  },
  {
    bucket: 'niceToHave',
    re: /\b(?:nice[- ]to[- ]haves?|bonus(?:es)?|preferred|pluses|great to have|good to have|even better|it'?s a plus|extra credit)\b/i,
  },
  {
    bucket: 'requirements',
    re: /\b(?:requirements?|qualifications?|what we'?re looking for|what we look for|who you are|about you|you(?:'?ll| will) (?:have|need|bring)|you have|you bring|what you bring|must[- ]haves?|minimum|basic qualifications?|the ideal candidate|skills? (?:and|&) experience|experience (?:required|we'?d)|we'?d love)\b/i,
  },
  {
    bucket: 'responsibilities',
    re: /\b(?:responsibilit|what you'?ll do|what you will do|what you'?ll be doing|what you will be doing|the role|role overview|day[- ]to[- ]day|in this role|your impact|about the role|key duties|the opportunity|you will:?$|what you'?ll own)\b/i,
  },
];

/**
 * A bare, generic heading ("📋 Description", "Job details:", "Overview") names
 * no section, so it is skipped: it must neither become the summary nor send
 * the bullets under it to a bucket.
 */
const NEUTRAL_HEADING_RE =
  /^[^\p{L}\p{N}]*(?:(?:job )?(?:description|details|overview|summary)|about this (?:job|position))[\s:.]*$/iu;

const BULLET_RE = /^\s*(?:[-–—•‣◦*·▪]|\d+[.)])\s+/;
const MAX_BULLETS_PER_SECTION = 10;
const MAX_BULLET_CHARS = 220;

function isHeadingLine(line: string): Bucket | null {
  // A heading is a short, non-bullet line that either ends with a colon or
  // matches a known section keyword.
  if (line.length > 80) return null;
  const endsWithColon = /:\s*$/.test(line);
  for (const rule of HEADING_RULES) {
    if (rule.re.test(line)) return rule.bucket;
  }
  // A short colon-terminated line is a heading of an unknown section — bucket it
  // as `ignore` so its bullets don't get misfiled, unless it's clearly a bullet.
  if (endsWithColon && line.split(/\s+/).length <= 8) return 'ignore';
  return null;
}

function stripBullet(line: string): string {
  return line.replace(BULLET_RE, '').trim();
}

function looksLikeRequirement(text: string): boolean {
  return /\b(\d+\+?\s*years|experience (?:with|in|of)|proficien|strong (?:background|understanding|knowledge)|degree|bs\/ms|b\.s\.|m\.s\.|bachelor|master|familiar(?:ity)? with|expertise|track record|ability to|solid understanding|deep (?:knowledge|understanding))\b/i.test(
    text,
  );
}

function cleanBullet(text: string): string {
  const trimmed = text
    .replace(/\s+/g, ' ')
    .replace(/[;:,]\s*$/, '')
    .trim();
  if (trimmed.length <= MAX_BULLET_CHARS) return trimmed;
  return `${trimmed.slice(0, MAX_BULLET_CHARS).trimEnd()}…`;
}

function pushUnique(list: string[], value: string): void {
  const v = cleanBullet(value);
  if (v.length < 3) return;
  const key = v.toLowerCase();
  if (list.some((existing) => existing.toLowerCase() === key)) return;
  if (list.length < MAX_BULLETS_PER_SECTION) list.push(v);
}

// ─── skills ─────────────────────────────────────────────────────────────────

/** Cap for a single extraction pass; rail unions may show more. */
const MAX_SKILLS = 28;

/** Detect tech skills present in a chunk of text (title or body), by display name. */
export function extractSkills(text: string, runtime: AppRuntime = currentAppRuntime()): string[] {
  return extractSkillNames(text, MAX_SKILLS, runtime);
}

// ─── highlights ─────────────────────────────────────────────────────────────

const SENIORITY_RE =
  /\b(intern|junior|mid[- ]level|senior|staff|principal|lead|distinguished|head of|director|vp|entry[- ]level)\b/i;
const YEARS_RE = /\b(\d{1,2})\+?\s*(?:\+\s*)?years?\b/i;
const COMP_RE = /\$\s?\d{2,3}(?:,\d{3})?\s?k?\s*[–-]\s*\$?\s?\d{2,3}(?:,\d{3})?\s?k?/i;

function titleCase(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

function firstSentence(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  const match = clean.match(/^.*?[.!?](?=\s|$)/);
  return match ? match[0] : clean;
}

/** Small set of safe, positively-framed quick facts pulled from the text. */
export function extractHighlights(text: string, title = ''): string[] {
  const out: string[] = [];
  // Seniority must describe the role itself, so it only comes from the title
  // (or, failing that, the opening sentence) — a body mention like "report to
  // the Director of Engineering" is not the posting's level.
  const seniority = title.match(SENIORITY_RE) ?? firstSentence(text).match(SENIORITY_RE);
  if (seniority) out.push(`${titleCase(seniority[1]!.replace(/[- ]level/i, ''))} level`);
  const years = text.match(YEARS_RE);
  if (years) out.push(`${years[1]}+ yrs experience`);
  const comp = text.match(COMP_RE);
  if (comp) out.push(comp[0].replace(/\s+/g, ''));
  if (/\bequity\b/i.test(text)) out.push('Equity');
  return out.slice(0, 4);
}

// ─── summary ────────────────────────────────────────────────────────────────

function firstSentences(paragraph: string, max = 320): string {
  const clean = paragraph.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  // Prefer a sentence boundary before the hard cap.
  const slice = clean.slice(0, max);
  const lastStop = Math.max(
    slice.lastIndexOf('. '),
    slice.lastIndexOf('! '),
    slice.lastIndexOf('? '),
  );
  if (lastStop > 80) return slice.slice(0, lastStop + 1);
  return `${slice.trimEnd()}…`;
}

// ─── main parser ────────────────────────────────────────────────────────────

/**
 * Parse a plain-text job description into a structured digest. Skills are also
 * augmented from `title` so a role's obvious stack surfaces even when the body
 * omits it (or is missing entirely).
 */
export function buildJobDigest(description: string, title = ''): JobDigest {
  const text = htmlToPlainText(description ?? '');
  const lines = text.split('\n');

  const responsibilities: string[] = [];
  const requirements: string[] = [];
  const niceToHave: string[] = [];
  const summaryLines: string[] = [];
  let firstProse = '';
  let current: Bucket | null = null;
  let sawHeading = false;

  const bucketList = (b: Bucket): string[] | null =>
    b === 'responsibilities'
      ? responsibilities
      : b === 'requirements'
        ? requirements
        : b === 'niceToHave'
          ? niceToHave
          : null;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    if (BULLET_RE.test(line)) {
      const body = stripBullet(line);
      if (!body) continue;
      let target = current;
      if (target === null)
        target = looksLikeRequirement(body) ? 'requirements' : 'responsibilities';
      const list = bucketList(target);
      if (list) pushUnique(list, body);
      continue;
    }

    if (NEUTRAL_HEADING_RE.test(line)) continue;

    const heading = isHeadingLine(line);
    if (heading) {
      sawHeading = true;
      current = heading;
      continue;
    }

    // Prose line.
    if (!firstProse && line.length > 40) firstProse = line;
    if (!sawHeading && (current === null || current === 'ignore') && summaryLines.length < 4) {
      summaryLines.push(line);
    }
  }

  const summarySource = summaryLines.join(' ').trim() || firstProse;
  const summary = summarySource ? firstSentences(summarySource) : '';

  const skills = extractSkills(`${title} ${text}`);
  const highlights = extractHighlights(text, title);

  const sparse =
    !summary &&
    responsibilities.length === 0 &&
    requirements.length === 0 &&
    niceToHave.length === 0;

  return { summary, highlights, responsibilities, requirements, niceToHave, skills, sparse };
}
