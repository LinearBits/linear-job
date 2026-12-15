import { detectAts } from '@jobs/shell/hub/job-search/atsTargeting';
import { safeExternalUrl } from '@jobs/lib/utils/url';

/**
 * Reads an application's free-form notes the way a person would: links become
 * named, openable rows; "Label: value" lines and phrases such as "Applied
 * through LinkedIn Easy Apply using résumé.pdf" become facts; what is left is
 * prose. Nothing is rewritten — the stored notes stay the source of truth.
 */

export type NoteLinkKind = 'posting' | 'meeting' | 'credential' | 'document' | 'profile' | 'link';

export interface NoteLink {
  href: string;
  /** The note's own label for it ("Original LinkedIn post"), else the site's. */
  label: string;
  /** What the site says it is ("LinkedIn job post", "Zoom meeting"), or the host. */
  siteLabel: string;
  /** The site behind the link ("LinkedIn", "Greenhouse"), or null for an unknown host. */
  site: string | null;
  kind: NoteLinkKind;
  /** Host without `www.`. */
  host: string;
  /** Path (and identifying query) without a trailing slash; empty for a bare host. */
  path: string;
  /** The tracked listing itself (the application's source or canonical URL). */
  listing: boolean;
}

export type NoteFactKey =
  | 'channel'
  | 'resume'
  | 'coverLetter'
  | 'location'
  | 'salary'
  | 'verified'
  | 'contact'
  | 'email'
  | 'phone'
  | 'reference'
  | 'source'
  | 'deadline'
  | 'level'
  | 'team';

interface NoteFact {
  key: NoteFactKey;
  label: string;
  value: string;
}

export type NoteToken =
  | { type: 'text'; text: string }
  | { type: 'label'; text: string }
  | { type: 'link'; link: NoteLink }
  | { type: 'email'; address: string }
  | { type: 'file'; name: string };

interface NoteLine {
  tokens: NoteToken[];
  bullet: boolean;
}

export interface NoteBlock {
  /** A dated entry ("Nov 17, 2026, 10:11 AM — …"): its instant as ISO. */
  at: string | null;
  lines: NoteLine[];
}

export interface ParsedNotes {
  links: NoteLink[];
  facts: NoteFact[];
  blocks: NoteBlock[];
  /** Lines lifted out of the prose because a link row or fact now shows them. */
  liftedLines: number;
}

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;
const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/gi;
const EMAIL_SINGLE_RE = new RegExp(EMAIL_RE.source, 'i');
const FILE_RE =
  /[\p{L}\p{N}][\p{L}\p{N}_.\-]*(?: \(\d+\))?\.(?:pdf|docx?|rtf|odt|pages)(?![\p{L}\p{N}])/giu;
const EMAIL_OR_FILE_RE = new RegExp(`${EMAIL_RE.source}|${FILE_RE.source}`, 'giu');
const SALARY_RE =
  /(?:[$€£]|\b(?:USD|EUR|GBP|CAD|AUD)\s?)\s?\d{1,3}(?:[,.]\d{3})*(?:\.\d+)?\s?[kK]?(?:\s?(?:-|–|—|to)\s?(?:[$€£]|(?:USD|EUR|GBP|CAD|AUD)\s?)?\s?\d{1,3}(?:[,.]\d{3})*(?:\.\d+)?\s?[kK]?)?(?:\s?(?:\/|per\s|an?\s)(?:yr|year|annum|hr|hour|month|mo)\b)?/g;
const DATED_RE =
  /^((?:[A-Z][a-z]{2,8}\.? \d{1,2},? \d{4}|\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2})(?:,? (?:at )?\d{1,2}:\d{2}(?::\d{2})?\s?(?:[AaPp]\.?[Mm]\.?)?)?)\s+[—–-]\s*(.*)$/;
const BULLET_RE = /^(?:[-•*·▪◦]|\d{1,2}[.)])\s+/;
const LABEL_LINE_RE = /^([\p{L}][\p{L}\p{N} '’&/().-]{0,40}?)\s*:\s+(.+)$/u;
const TRACKING_PARAM =
  /^(?:utm_.*|trk.*|ref|refid|trackingid|src|source|gh_src|lever-source|eid|gclid|fbclid|mc_.*|_hs.*|lipi|originalsubdomain)$/i;

interface FactRule {
  test: RegExp;
  key: NoteFactKey;
  label: string | null;
}

/** "Label: value" lines that are facts about the application, not prose. */
const FACT_RULES: FactRule[] = [
  { test: /^(?:location|based in|office|city|where)$/, key: 'location', label: 'Location' },
  {
    test: /^(?:salary|salary range|compensation|comp|total comp|tc|pay|pay range|base|base salary|base pay|rate|hourly rate|day rate)$/,
    key: 'salary',
    label: 'Pay',
  },
  {
    test: /^(?:recruiter|hiring manager|contact|point of contact|poc|referral|referred by|referrer|interviewer|sourcer)$/,
    key: 'contact',
    label: null,
  },
  { test: /^(?:e-?mail|recruiter e-?mail|contact e-?mail)$/, key: 'email', label: 'Email' },
  { test: /^(?:phone|tel|telephone|mobile|cell)$/, key: 'phone', label: 'Phone' },
  {
    test: /^(?:job id|job number|req|req id|req #|requisition|requisition id|reference|ref|posting id|job ref)$/,
    key: 'reference',
    label: 'Job ID',
  },
  {
    test: /^(?:applied via|applied through|applied with|applied on|channel|apply method|method)$/,
    key: 'channel',
    label: 'Applied via',
  },
  {
    test: /^(?:résumé|resume|cv|résumé used|resume used|cv used)$/,
    key: 'resume',
    label: 'Résumé',
  },
  { test: /^(?:cover letter|cover letter used)$/, key: 'coverLetter', label: 'Cover letter' },
  {
    test: /^(?:source|found via|found on|found through|found)$/,
    key: 'source',
    label: 'Found via',
  },
  {
    test: /^(?:deadline|apply by|closes|closing date|application deadline)$/,
    key: 'deadline',
    label: 'Deadline',
  },
  { test: /^(?:level|seniority|grade)$/, key: 'level', label: 'Level' },
  { test: /^(?:team|department|org)$/, key: 'team', label: 'Team' },
];

interface SiteRule {
  test: RegExp;
  site: string;
  classify: (path: string) => { kind: NoteLinkKind; label: string };
}

const posting = (label: string) => () => ({ kind: 'posting' as const, label });
const meeting = (label: string) => () => ({ kind: 'meeting' as const, label });

const SITE_RULES: SiteRule[] = [
  {
    test: /(?:^|\.)linkedin\.com$/,
    site: 'LinkedIn',
    classify: (path) =>
      path.startsWith('/jobs')
        ? { kind: 'posting', label: 'LinkedIn job post' }
        : path.startsWith('/in/')
          ? { kind: 'profile', label: 'LinkedIn profile' }
          : path.startsWith('/company/')
            ? { kind: 'profile', label: 'LinkedIn company page' }
            : { kind: 'link', label: 'LinkedIn' },
  },
  { test: /(?:^|\.)indeed\.[a-z.]+$/, site: 'Indeed', classify: posting('Indeed listing') },
  {
    test: /(?:^|\.)glassdoor\.[a-z.]+$/,
    site: 'Glassdoor',
    classify: posting('Glassdoor listing'),
  },
  {
    test: /(?:^|\.)(?:wellfound\.com|angel\.co)$/,
    site: 'Wellfound',
    classify: posting('Wellfound listing'),
  },
  { test: /(?:^|\.)dice\.com$/, site: 'Dice', classify: posting('Dice listing') },
  {
    test: /(?:^|\.)ziprecruiter\.com$/,
    site: 'ZipRecruiter',
    classify: posting('ZipRecruiter listing'),
  },
  { test: /(?:^|\.)builtin[a-z]*\.com$/, site: 'Built In', classify: posting('Built In listing') },
  {
    test: /(?:^|\.)workatastartup\.com$/,
    site: 'Work at a Startup',
    classify: posting('YC job post'),
  },
  {
    test: /(?:^|\.)welcometothejungle\.com$/,
    site: 'Welcome to the Jungle',
    classify: posting('Job post'),
  },
  { test: /(?:^|\.)zoom\.us$/, site: 'Zoom', classify: meeting('Zoom meeting') },
  { test: /^meet\.google\.com$/, site: 'Google Meet', classify: meeting('Google Meet') },
  {
    test: /^teams\.(?:microsoft|live)\.com$/,
    site: 'Microsoft Teams',
    classify: meeting('Teams meeting'),
  },
  { test: /(?:^|\.)webex\.com$/, site: 'Webex', classify: meeting('Webex meeting') },
  { test: /(?:^|\.)calendly\.com$/, site: 'Calendly', classify: meeting('Calendly booking') },
  { test: /^cal\.com$/, site: 'Cal.com', classify: meeting('Cal.com booking') },
  {
    test: /^docs\.google\.com$/,
    site: 'Google Docs',
    classify: (path) => ({
      kind: 'document',
      label: path.startsWith('/spreadsheets')
        ? 'Google Sheet'
        : path.startsWith('/presentation')
          ? 'Google Slides'
          : path.startsWith('/forms')
            ? 'Google Form'
            : 'Google Doc',
    }),
  },
  {
    test: /^drive\.google\.com$/,
    site: 'Google Drive',
    classify: () => ({ kind: 'document', label: 'Google Drive file' }),
  },
  {
    test: /(?:^|\.)dropbox\.com$/,
    site: 'Dropbox',
    classify: () => ({ kind: 'document', label: 'Dropbox file' }),
  },
  {
    test: /(?:^|\.)notion\.(?:so|site)$/,
    site: 'Notion',
    classify: () => ({ kind: 'document', label: 'Notion page' }),
  },
  { test: /^github\.com$/, site: 'GitHub', classify: () => ({ kind: 'profile', label: 'GitHub' }) },
  { test: /^gitlab\.com$/, site: 'GitLab', classify: () => ({ kind: 'profile', label: 'GitLab' }) },
];

/** Strip sentence punctuation a URL picked up from the prose around it. */
function trimUrl(raw: string): string {
  let url = raw;
  for (;;) {
    const last = url.at(-1);
    if (!last) return url;
    if ('.,;:!?\'"*'.includes(last)) {
      url = url.slice(0, -1);
      continue;
    }
    const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{', '>': '<' };
    const open = pairs[last];
    if (open && url.split(open).length <= url.split(last).length - 1) {
      url = url.slice(0, -1);
      continue;
    }
    return url;
  }
}

function hostOf(url: URL): string {
  return url.hostname.toLowerCase().replace(/^www\./, '');
}

function cleanPath(url: URL): string {
  const params = new URLSearchParams(url.search);
  for (const key of [...params.keys()]) if (TRACKING_PARAM.test(key)) params.delete(key);
  const query = params.toString();
  const path = url.pathname.replace(/\/+$/, '');
  return `${path}${query ? `?${query}` : ''}`;
}

/** The same listing, however it was copied: no tracking params, no trailing slash, no `www.`. */
export function linkIdentity(href: string): string {
  try {
    const url = new URL(href);
    return `${hostOf(url)}${cleanPath(url)}`.toLowerCase();
  } catch {
    return href.trim().toLowerCase();
  }
}

/** Name and classify one link. `label` is the note's own words for it, when it had some. */
export function describeLink(raw: string, label?: string | null): NoteLink | null {
  const href = safeExternalUrl(/^www\./i.test(raw) ? `https://${raw}` : raw);
  if (!href) return null;
  const url = new URL(href);
  const host = hostOf(url);
  const path = cleanPath(url);
  const own = label?.trim() || null;
  const base = { href, host, path, listing: false };
  if (/\/verify\/[\w-]+$/.test(url.pathname)) {
    const siteLabel = 'Verified credential';
    return { ...base, label: own ?? siteLabel, siteLabel, site: null, kind: 'credential' };
  }
  const rule = SITE_RULES.find((candidate) => candidate.test.test(host));
  if (rule) {
    const { kind, label: siteLabel } = rule.classify(url.pathname);
    return { ...base, label: own ?? siteLabel, siteLabel, site: rule.site, kind };
  }
  const ats = detectAts(href);
  if (ats) {
    const siteLabel = `${ats.name} posting`;
    return { ...base, label: own ?? siteLabel, siteLabel, site: ats.name, kind: 'posting' };
  }
  return { ...base, label: own ?? host, siteLabel: host, site: null, kind: 'link' };
}

function sentenceCase(text: string): string {
  const trimmed = text.trim();
  return trimmed ? trimmed[0]!.toUpperCase() + trimmed.slice(1) : trimmed;
}

function factRule(label: string): FactRule | undefined {
  const key = label.trim().toLowerCase().replace(/\s+/g, ' ');
  return FACT_RULES.find((rule) => rule.test.test(key));
}

/** A parseable instant from a dated-note prefix, else null. */
function datedInstant(prefix: string): string | null {
  const normalized = prefix.replace(/,(?=\s*(?:at\s+)?\d{1,2}:)/, '').replace(/\bat\s+/, '');
  const time = Date.parse(normalized);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

function plausibleSalary(match: string): boolean {
  if (/[kK]\b|\b(?:hr|hour)\b/.test(match)) return true;
  const digits = match.replace(/\.\d+(?!\d)/g, '').replace(/[^\d]/g, '');
  return digits.length >= 4;
}

/** Split one line into prose, links, e-mail addresses and file names. */
function tokenize(line: string, links: Map<string, NoteLink>): NoteToken[] {
  const tokens: NoteToken[] = [];
  const pushText = (text: string) => {
    if (!text) return;
    const last = tokens.at(-1);
    if (last?.type === 'text') last.text += text;
    else tokens.push({ type: 'text', text });
  };
  const pushProse = (text: string) => {
    let cursor = 0;
    for (const match of text.matchAll(EMAIL_OR_FILE_RE)) {
      const index = match.index ?? 0;
      pushText(text.slice(cursor, index));
      if (match[0].includes('@')) tokens.push({ type: 'email', address: match[0] });
      else tokens.push({ type: 'file', name: match[0] });
      cursor = index + match[0].length;
    }
    pushText(text.slice(cursor));
  };

  let cursor = 0;
  for (const match of line.matchAll(URL_RE)) {
    const index = match.index ?? 0;
    const raw = trimUrl(match[0]);
    const link = describeLink(raw);
    if (!link) continue;
    pushProse(line.slice(cursor, index));
    tokens.push({ type: 'link', link: links.get(linkIdentity(link.href)) ?? link });
    cursor = index + raw.length;
  }
  pushProse(line.slice(cursor));
  return tokens;
}

export interface NotesContext {
  title?: string | undefined;
  company?: string | undefined;
  /** The tracked listing; a note link to the same page is marked as it, and it is listed even when the notes never mention it. */
  listingUrls?: readonly (string | null | undefined)[];
}

/** Restating the card's own "Role — Company" heading adds nothing. */
function isHeadingEcho(line: string, context: NotesContext): boolean {
  const title = context.title?.trim().toLowerCase();
  const company = context.company?.trim().toLowerCase();
  if (!title || !company) return false;
  const text = line.trim().toLowerCase().replace(/\s+/g, ' ');
  return [' — ', ' – ', ' - ', ' at ', ' | ', ' · ', ', '].some(
    (sep) => text === `${title}${sep}${company}`,
  );
}

export function parseApplicationNotes(notes: string, context: NotesContext = {}): ParsedNotes {
  const links = new Map<string, NoteLink>();
  const facts = new Map<NoteFactKey, NoteFact>();
  let liftedLines = 0;

  const addLink = (link: NoteLink | null, labelled: boolean) => {
    if (!link) return;
    const id = linkIdentity(link.href);
    const existing = links.get(id);
    if (!existing) links.set(id, link);
    else if (labelled && existing.label !== link.label)
      links.set(id, { ...existing, label: link.label });
  };
  const addFact = (key: NoteFactKey, label: string, value: string) => {
    const clean = value.trim().replace(/[.;,]+$/, '');
    if (!clean || facts.has(key)) return;
    facts.set(key, { key, label, value: clean });
  };

  // Pass 1: lift whole lines that are a link or a fact, and gather the rest.
  const kept: (string | null)[] = [];
  for (const rawLine of notes.replace(/\r\n?/g, '\n').split('\n')) {
    const line = rawLine.trim();
    // "- Prep doc: https://…" lifts like "Prep doc: https://…"; a bulleted line kept as prose keeps its bullet.
    const unbulleted = line.replace(BULLET_RE, '');
    if (!line) {
      kept.push(null);
      continue;
    }
    if (isHeadingEcho(line, context) || /^imported from aiapply\.?$/i.test(line)) {
      if (/aiapply/i.test(line)) addFact('source', 'Source', 'Imported from AIApply');
      liftedLines += 1;
      continue;
    }
    const credential = /^verified credential:\s*(.+?)\s+[—–-]\s+(\S+)$/i.exec(line);
    if (credential) {
      const link = describeLink(trimUrl(credential[2]!), credential[1]!);
      if (link) {
        addLink({ ...link, kind: 'credential' }, true);
        liftedLines += 1;
        continue;
      }
    }
    const urls = [...unbulleted.matchAll(URL_RE)];
    const only = urls.length === 1 ? urls[0]! : null;
    if (only) {
      const raw = trimUrl(only[0]);
      const before = unbulleted.slice(0, only.index ?? 0).trim();
      const after = unbulleted.slice((only.index ?? 0) + raw.length).trim();
      const labelMatch = /^(.{1,60}?)\s*[:—–-]$/.exec(before);
      // Only a bare label ("Original LinkedIn post:") makes the line a link row;
      // a sentence before the link stays prose.
      const pureLabel =
        labelMatch && !/[:.;!?]\s/.test(labelMatch[1]!) && labelMatch[1]!.split(/\s+/).length <= 6;
      if (!after && (!before || pureLabel)) {
        const link = describeLink(raw, pureLabel ? sentenceCase(labelMatch[1]!) : null);
        if (link) {
          addLink(link, Boolean(pureLabel));
          liftedLines += 1;
          continue;
        }
      }
    }
    const labelled = urls.length === 0 ? LABEL_LINE_RE.exec(unbulleted) : null;
    const rule = labelled ? factRule(labelled[1]!) : undefined;
    if (labelled && rule && labelled[2]!.length <= 120) {
      let value = labelled[2]!;
      // "Recruiter: Dana (dana@acme.com)": the person, and the address as its own e-mail fact.
      const email = rule.key === 'email' ? null : EMAIL_SINGLE_RE.exec(value);
      if (email) {
        addFact('email', 'Email', email[0]);
        value = value
          .replace(email[0], '')
          .replace(/[(<[]\s*[)>\]]/g, '')
          .replace(/\s*[,;—–-]\s*$/, '');
      }
      addFact(rule.key, rule.label ?? sentenceCase(labelled[1]!), value.trim() || labelled[2]!);
      liftedLines += 1;
      continue;
    }
    if (labelled && rule) {
      // A long value (a location followed by a paragraph about the office):
      // the fact is its first clause, and the line stays as prose.
      const head = labelled[2]!.split(/\s+[—–]\s+|;\s+|\.\s+|\s+\(/)[0]!;
      if (head.length <= 80) addFact(rule.key, rule.label ?? sentenceCase(labelled[1]!), head);
    }
    kept.push(line);
  }

  // Pass 2: facts written as prose, from every kept line.
  for (const line of kept) {
    if (!line) continue;
    for (const match of line.matchAll(URL_RE)) {
      // "… Portal: https://…" — the few words right before the colon name the link.
      const lead = /([^.;:!?()]{1,40}):\s*$/.exec(line.slice(0, match.index ?? 0));
      const name = lead && lead[1]!.trim().split(/\s+/).length <= 5 ? lead[1]!.trim() : null;
      addLink(
        describeLink(trimUrl(match[0]), name ? sentenceCase(name.replace(BULLET_RE, '')) : null),
        Boolean(name),
      );
    }
    const prose = line.replace(URL_RE, ' ');
    const verified =
      /\bverified (?:on|at)\s+([A-Z][a-z]{2,8}\.? \d{1,2},? \d{4}|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4})/i.exec(
        prose,
      );
    if (verified) addFact('verified', 'Verified', verified[1]!);
    const channel =
      /\bapplied\s+(?:through|via)\s+(?:the\s+)?(.+?)(?=\s+(?:using|with|on|at|for|and|by|as)\b|[.;,(]|$)/i.exec(
        prose,
      );
    if (channel && channel[1]!.length <= 40 && !/^\d/.test(channel[1]!)) {
      addFact('channel', 'Applied via', sentenceCase(channel[1]!));
    } else if (/\beasy apply\b/i.test(prose)) {
      addFact(
        'channel',
        'Applied via',
        /linkedin/i.test(prose) ? 'LinkedIn Easy Apply' : 'Easy Apply',
      );
    }
    for (const file of prose.matchAll(FILE_RE)) {
      if (/cover/i.test(file[0])) addFact('coverLetter', 'Cover letter', file[0]);
      else addFact('resume', 'Résumé', file[0]);
    }
    for (const email of prose.matchAll(EMAIL_RE)) addFact('email', 'Email', email[0]);
    for (const pay of prose.matchAll(SALARY_RE)) {
      if (plausibleSalary(pay[0])) {
        addFact('salary', 'Pay', pay[0].replace(/\s+/g, ' '));
        break;
      }
    }
  }

  for (const raw of context.listingUrls ?? []) {
    const link = describeLink(raw ?? '');
    if (!link) continue;
    const id = linkIdentity(link.href);
    const existing = links.get(id);
    links.set(id, existing ? { ...existing, listing: true } : { ...link, listing: true });
  }

  // Pass 3: what is left reads as paragraphs; a dated first line starts an entry.
  const blocks: NoteBlock[] = [];
  let current: NoteBlock | null = null;
  for (const line of kept) {
    if (!line) {
      current = null;
      continue;
    }
    let text = line;
    const dated = DATED_RE.exec(text);
    const at = dated ? datedInstant(dated[1]!) : null;
    if (dated && at) {
      current = { at, lines: [] };
      blocks.push(current);
      text = dated[2]!;
      if (!text.trim()) continue;
    } else if (!current) {
      current = { at: null, lines: [] };
      blocks.push(current);
    }
    const bullet = BULLET_RE.exec(text);
    if (bullet) text = text.slice(bullet[0].length);
    const labelled = LABEL_LINE_RE.exec(text);
    const tokens =
      labelled && !/https?:|www\./i.test(labelled[1]!) && labelled[1]!.split(/\s+/).length <= 5
        ? [{ type: 'label', text: labelled[1]! } as NoteToken, ...tokenize(labelled[2]!, links)]
        : tokenize(text, links);
    current.lines.push({ tokens, bullet: Boolean(bullet) });
  }

  return {
    // The tracked listing first; the rest in the order the notes mention them.
    links: [...links.values()].sort((a, b) => Number(b.listing) - Number(a.listing)),
    facts: [...facts.values()],
    blocks: blocks.filter((block) => block.lines.length > 0),
    liftedLines,
  };
}

/** Rough reading length of the prose, for deciding whether to fold it. */
export function proseLength(blocks: readonly NoteBlock[]): { chars: number; lines: number } {
  let chars = 0;
  let lines = 0;
  for (const block of blocks) {
    for (const line of block.lines) {
      lines += 1;
      for (const token of line.tokens) {
        chars +=
          token.type === 'link'
            ? 24
            : token.type === 'email'
              ? token.address.length
              : token.type === 'file'
                ? token.name.length
                : token.text.length;
      }
    }
  }
  return { chars, lines };
}
