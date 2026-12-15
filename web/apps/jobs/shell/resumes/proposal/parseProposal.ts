/**
 * A finished reading of the uploaded file, waiting for review: what it found,
 * how it differs from the résumé the owner has now, which lines the exact-text
 * check could not find in the file, and the mapping to send when it is used.
 */
import { joinPresent, tidyResumeText } from '@/platform/api/resumesApi';
import {
  certList,
  type ResumeMapping,
  type ResumeParseProposal,
  type ResumeUngroundedLine,
} from '../data/resumesApi';
import { countLabel } from '@/lib/utils/plural';

const INDEX = /^\d+$/;

/** The lines the reading holds that were not found word-for-word in the file. */
export function ungroundedLines(
  proposal: ResumeParseProposal | null | undefined,
): ResumeUngroundedLine[] {
  const lines = proposal?.diagnostics?.diagnostics?.ungrounded;
  return Array.isArray(lines)
    ? lines.filter((line) => line && typeof line.path === 'string' && line.path.length > 0)
    : [];
}

function walk(root: unknown, segments: readonly string[]): unknown {
  let node = root;
  for (const segment of segments) {
    if (Array.isArray(node)) node = INDEX.test(segment) ? node[Number(segment)] : undefined;
    else if (node && typeof node === 'object') node = (node as Record<string, unknown>)[segment];
    else return undefined;
  }
  return node;
}

/**
 * The mapping with `paths` taken out. A path ending in an array index removes
 * that item (`skills.3`, `experience.1.bullets.2`); any other path empties that
 * text field (`contact.phone`, `experience.0.start`). Fields are emptied first,
 * then items go deepest-first and, within one list, from the highest index down,
 * so every path still points where it did in the reading.
 */
export function removeProposalPaths(
  mapping: ResumeMapping,
  paths: Iterable<string>,
): ResumeMapping {
  const segments = [...new Set(paths)]
    .map((path) => path.split('.'))
    .filter((parts) => parts.length > 0 && parts.every(Boolean));
  if (segments.length === 0) return mapping;
  const next = JSON.parse(JSON.stringify(mapping)) as ResumeMapping;

  for (const parts of segments) {
    const key = parts.at(-1)!;
    if (INDEX.test(key)) continue;
    const parent = walk(next, parts.slice(0, -1));
    if (parent && typeof parent === 'object' && !Array.isArray(parent)) {
      const record = parent as Record<string, unknown>;
      if (typeof record[key] === 'string') record[key] = '';
    }
  }

  const items = segments
    .filter((parts) => INDEX.test(parts.at(-1)!))
    .sort((a, b) => {
      if (a.length !== b.length) return b.length - a.length;
      const parentA = a.slice(0, -1).join('.');
      const parentB = b.slice(0, -1).join('.');
      if (parentA !== parentB) return parentA < parentB ? -1 : 1;
      return Number(b.at(-1)) - Number(a.at(-1));
    });
  for (const parts of items) {
    const list = walk(next, parts.slice(0, -1));
    const index = Number(parts.at(-1));
    if (Array.isArray(list) && index < list.length) list.splice(index, 1);
  }
  return next;
}

function bulletText(bullet: unknown): string {
  if (typeof bullet === 'string') return bullet;
  return bullet && typeof bullet === 'object'
    ? String((bullet as { text?: unknown }).text ?? '')
    : '';
}

/** Roles, bullets (roles and projects) and skills in a reading. */
export function readingCounts(mapping: ResumeMapping): {
  roles: number;
  bullets: number;
  skills: number;
} {
  const experience = mapping.experience ?? [];
  const bullets =
    experience.reduce((n, entry) => n + (entry.bullets?.length ?? 0), 0) +
    (mapping.projects ?? []).reduce((n, project) => n + (project.bullets?.length ?? 0), 0);
  return { roles: experience.length, bullets, skills: (mapping.skills ?? []).length };
}

/** The banner's one line: what the reading found, and what it could not find in the file. */
export function readingBannerText(proposal: ResumeParseProposal): string {
  const { roles, bullets, skills } = readingCounts(proposal.mapping);
  const flagged = ungroundedLines(proposal).length;
  const found = `${countLabel(roles, 'role')}, ${countLabel(bullets, 'bullet')}, ${countLabel(skills, 'skill')}`;
  return `We finished reading your file — ${found}${
    flagged > 0 ? `; ${countLabel(flagged, 'line')} not found word-for-word in your file` : ''
  }.`;
}

// ── Comparison ───────────────────────────────────────────────────────────────

type ReadingRowKind = 'added' | 'removed' | 'changed' | 'same' | 'context';

export interface ReadingRow {
  key: string;
  kind: ReadingRowKind;
  /** What the line is: "Name", "Bullet", "Skill"… */
  label: string;
  /** The reading's text, or for a removed row the current text. */
  text: string;
  /** A changed row: what the current version says. */
  before?: string | undefined;
  /** Where the line sits in the reading (only rows the reading holds). */
  path?: string | undefined;
  /** Sits under a role, project or school. */
  indent?: boolean | undefined;
}

export interface ReadingSection {
  id: string;
  label: string;
  rows: ReadingRow[];
  added: number;
  removed: number;
  changed: number;
  flagged: number;
}

const SECTIONS: readonly [string, string][] = [
  ['contact', 'Contact'],
  ['summary', 'Summary'],
  ['skills', 'Skills'],
  ['experience', 'Experience'],
  ['projects', 'Projects'],
  ['education', 'Education'],
  ['certifications', 'Certifications'],
  ['awards', 'Awards'],
  ['publications', 'Publications'],
  ['languages', 'Languages'],
];

const FIELD_LABELS: Record<string, string> = {
  name: 'Name',
  headline: 'Headline',
  tagline: 'Tagline',
  email: 'Email',
  phone: 'Phone',
  location: 'Location',
  links: 'Link',
  role: 'Role',
  company: 'Company',
  start: 'Start',
  end: 'End',
  link: 'Link',
  school: 'School',
  degree: 'Degree',
  details: 'Details',
  category: 'Skill group',
  issuer: 'Issuer',
  date: 'Date',
  url: 'Link',
  bullets: 'Bullet',
  tags: 'Tag',
  summary: 'Summary',
  skills: 'Skill',
  certifications: 'Certification',
  awards: 'Award',
  publications: 'Publication',
  languages: 'Language',
};

function clean(value: unknown): string {
  return typeof value === 'string' ? tidyResumeText(value) : '';
}

function norm(value: unknown): string {
  return clean(value).toLowerCase();
}

/** "Skill group" for `skills.2.category`, "Bullet" for `experience.0.bullets.1`. */
function labelOfPath(path: string): string {
  const named = path.split('.').filter((segment) => !INDEX.test(segment));
  const last = named.at(-1) ?? '';
  return FIELD_LABELS[last] ?? (last ? last.charAt(0).toUpperCase() + last.slice(1) : 'Line');
}

/** One text field, current against reading: changed, added, removed — or flagged though the same. */
function fieldRow(
  path: string,
  label: string,
  current: unknown,
  next: unknown,
  flagged: ReadonlySet<string>,
  indent = false,
): ReadingRow | null {
  const before = clean(current);
  const after = clean(next);
  if (norm(current) === norm(next)) {
    return after && flagged.has(path)
      ? { key: path, kind: 'same', label, text: after, path, indent }
      : null;
  }
  if (!before) return { key: path, kind: 'added', label, text: after, path, indent };
  if (!after) return { key: `${path}:removed`, kind: 'removed', label, text: before, indent };
  return { key: path, kind: 'changed', label, text: after, before, path, indent };
}

/** A list (skills, bullets, tags, links…), matched by text: new lines, gone lines, flagged lines. */
function listRows(
  base: string,
  label: string,
  current: readonly unknown[],
  next: readonly unknown[],
  flagged: ReadonlySet<string>,
  indent = false,
): ReadingRow[] {
  const rows: ReadingRow[] = [];
  const have = new Set(current.map(norm).filter(Boolean));
  const keep = new Set(next.map(norm).filter(Boolean));
  next.forEach((value, index) => {
    const path = `${base}.${index}`;
    const text = clean(value);
    if (!text) {
      if (flagged.has(path)) rows.push({ key: path, kind: 'same', label, text, path, indent });
      return;
    }
    if (!have.has(text.toLowerCase())) {
      rows.push({ key: path, kind: 'added', label, text, path, indent });
    } else if (flagged.has(path)) {
      rows.push({ key: path, kind: 'same', label, text, path, indent });
    }
  });
  current.forEach((value, index) => {
    const text = clean(value);
    if (text && !keep.has(text.toLowerCase())) {
      rows.push({ key: `${base}:removed:${index}`, kind: 'removed', label, text, indent });
    }
  });
  return rows;
}

/** For each reading entry, the current entry it is (by `keyOf`, then `altOf`), or null. */
function matchEntries<T>(
  current: readonly T[],
  next: readonly T[],
  keyOf: (entry: T) => string,
  altOf?: (entry: T) => string,
): (number | null)[] {
  const taken = new Set<number>();
  const matched: (number | null)[] = next.map(() => null);
  const pass = (by: (entry: T) => string) => {
    next.forEach((entry, index) => {
      if (matched[index] !== null) return;
      const key = by(entry);
      if (!key) return;
      const found = current.findIndex((other, at) => !taken.has(at) && by(other) === key);
      if (found >= 0) {
        matched[index] = found;
        taken.add(found);
      }
    });
  };
  pass(keyOf);
  if (altOf) pass(altOf);
  return matched;
}

type Entry = Record<string, unknown>;

function entryList(value: unknown): Entry[] {
  return Array.isArray(value)
    ? value.map((entry) => (entry && typeof entry === 'object' ? (entry as Entry) : {}))
    : [];
}

function texts(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/**
 * Roles, projects and schools: a new entry with its lines, a gone entry, and
 * for an entry in both, its changed fields and list lines under its heading.
 */
function entryRows({
  section,
  current,
  next,
  flagged,
  noun,
  heading,
  fields,
  lists,
  keyOf,
  altOf,
}: {
  section: string;
  current: Entry[];
  next: Entry[];
  flagged: ReadonlySet<string>;
  noun: string;
  heading: (entry: Entry) => string;
  fields: readonly string[];
  lists: readonly { key: string; label: string; read: (value: unknown) => string }[];
  keyOf: (entry: Entry) => string;
  altOf?: (entry: Entry) => string;
}): ReadingRow[] {
  const rows: ReadingRow[] = [];
  const matched = matchEntries(current, next, keyOf, altOf);
  next.forEach((entry, index) => {
    const base = `${section}.${index}`;
    const at = matched[index];
    if (at === null || at === undefined) {
      rows.push({
        key: `${base}:added`,
        kind: 'added',
        label: noun,
        text: heading(entry) || `Untitled ${noun.toLowerCase()}`,
      });
      for (const field of fields) {
        const path = `${base}.${field}`;
        if (flagged.has(path) && clean(entry[field])) {
          rows.push({
            key: path,
            kind: 'same',
            label: FIELD_LABELS[field] ?? field,
            text: clean(entry[field]),
            path,
            indent: true,
          });
        }
      }
      for (const list of lists) {
        texts(entry[list.key]).forEach((value, item) => {
          const path = `${base}.${list.key}.${item}`;
          const text = clean(list.read(value));
          if (text || flagged.has(path)) {
            rows.push({ key: path, kind: 'added', label: list.label, text, path, indent: true });
          }
        });
      }
      return;
    }
    const before = current[at]!;
    const inner: ReadingRow[] = [];
    for (const field of fields) {
      const row = fieldRow(
        `${base}.${field}`,
        FIELD_LABELS[field] ?? field,
        before[field],
        entry[field],
        flagged,
        true,
      );
      if (row) inner.push(row);
    }
    for (const list of lists) {
      inner.push(
        ...listRows(
          `${base}.${list.key}`,
          list.label,
          texts(before[list.key]).map(list.read),
          texts(entry[list.key]).map(list.read),
          flagged,
          true,
        ),
      );
    }
    if (inner.length > 0) {
      rows.push({ key: `${base}:context`, kind: 'context', label: noun, text: heading(entry) });
      rows.push(...inner);
    }
  });
  const used = new Set(matched.filter((at): at is number => at !== null));
  current.forEach((entry, at) => {
    if (used.has(at)) return;
    rows.push({
      key: `${section}:removed:${at}`,
      kind: 'removed',
      label: noun,
      text: heading(entry) || `Untitled ${noun.toLowerCase()}`,
    });
  });
  return rows;
}

const identity = (value: unknown) => (typeof value === 'string' ? value : '');

/**
 * The reading against the résumé as it is now, section by section, in rows a
 * person can scan. Every line the exact-text check flagged shows up somewhere,
 * even when it matches the current version, so it can be reviewed and removed.
 * Design (template, layout) is not compared: it is not something a file reads.
 */
export function compareReading(
  current: ResumeMapping,
  reading: ResumeMapping,
  ungrounded: readonly ResumeUngroundedLine[] = [],
): ReadingSection[] {
  const flagged = new Set(ungrounded.map((line) => line.path));
  const rows = new Map<string, ReadingRow[]>(SECTIONS.map(([id]) => [id, []]));
  const push = (id: string, more: readonly ReadingRow[]) => rows.get(id)?.push(...more);

  const contact = (current.contact ?? {}) as unknown as Entry;
  const nextContact = (reading.contact ?? {}) as unknown as Entry;
  for (const field of ['name', 'headline', 'tagline', 'email', 'phone', 'location']) {
    const row = fieldRow(
      `contact.${field}`,
      FIELD_LABELS[field]!,
      contact[field],
      nextContact[field],
      flagged,
    );
    if (row) push('contact', [row]);
  }
  push(
    'contact',
    listRows('contact.links', 'Link', texts(contact.links), texts(nextContact.links), flagged),
  );

  const summary = fieldRow('summary', 'Summary', current.summary, reading.summary, flagged);
  if (summary) push('summary', [summary]);

  push(
    'skills',
    listRows(
      'skills',
      'Skill',
      (current.skills ?? []).map((skill) => skill?.name),
      (reading.skills ?? []).map((skill) => skill?.name),
      flagged,
    ),
  );

  const bullets = { key: 'bullets', label: 'Bullet', read: bulletText };
  push(
    'experience',
    entryRows({
      section: 'experience',
      current: entryList(current.experience),
      next: entryList(reading.experience),
      flagged,
      noun: 'Role',
      heading: (entry) =>
        joinPresent(
          [
            joinPresent([entry.role as string, entry.company as string], ' · '),
            joinPresent([entry.start as string, entry.end as string], ' – '),
          ],
          ' · ',
        ),
      fields: ['role', 'company', 'location', 'start', 'end'],
      lists: [bullets],
      keyOf: (entry) => `${norm(entry.role)}|${norm(entry.company)}`.replace(/^\|$/, ''),
      altOf: (entry) => norm(entry.company),
    }),
  );
  push(
    'projects',
    entryRows({
      section: 'projects',
      current: entryList(current.projects),
      next: entryList(reading.projects),
      flagged,
      noun: 'Project',
      heading: (entry) => joinPresent([entry.name as string, entry.role as string], ' · '),
      fields: ['name', 'role', 'link'],
      lists: [{ key: 'tags', label: 'Tag', read: identity }, bullets],
      keyOf: (entry) => norm(entry.name),
    }),
  );
  push(
    'education',
    entryRows({
      section: 'education',
      current: entryList(current.education),
      next: entryList(reading.education),
      flagged,
      noun: 'School',
      heading: (entry) => joinPresent([entry.school as string, entry.degree as string], ' · '),
      fields: ['school', 'degree', 'location', 'start', 'end', 'details'],
      lists: [],
      keyOf: (entry) => norm(entry.school),
      altOf: (entry) => norm(entry.degree),
    }),
  );
  push(
    'certifications',
    listRows(
      'certifications',
      'Certification',
      certList(current.certifications).map((cert) => cert.name),
      certList(reading.certifications).map((cert) => cert.name),
      flagged,
    ),
  );
  for (const key of ['awards', 'publications', 'languages'] as const) {
    push(key, listRows(key, FIELD_LABELS[key]!, texts(current[key]), texts(reading[key]), flagged));
  }

  // Flagged lines no row shows yet (a skill's group, a certificate's issuer…).
  const shown = new Set(
    [...rows.values()].flatMap((list) => list.map((row) => row.path).filter(Boolean)),
  );
  for (const line of ungrounded) {
    if (shown.has(line.path)) continue;
    shown.add(line.path);
    const section = line.path.split('.', 1)[0]!;
    const value = walk(reading, line.path.split('.'));
    const text = clean(typeof value === 'string' ? value : bulletText(value)) || clean(line.text);
    push(rows.has(section) ? section : 'contact', [
      { key: line.path, kind: 'same', label: labelOfPath(line.path), text, path: line.path },
    ]);
  }

  return SECTIONS.flatMap(([id, label]) => {
    const list = rows.get(id) ?? [];
    if (list.length === 0) return [];
    const count = (kind: ReadingRowKind) => list.filter((row) => row.kind === kind).length;
    return [
      {
        id,
        label,
        rows: list,
        added: count('added'),
        removed: count('removed'),
        changed: count('changed'),
        flagged: list.filter((row) => row.path && flagged.has(row.path)).length,
      },
    ];
  });
}

/** "2 new · 1 gone · 1 changed", for a section heading. */
export function sectionChangeLine(section: ReadingSection): string {
  const parts = [
    section.added ? `${section.added} new` : '',
    section.removed ? `${section.removed} gone` : '',
    section.changed ? `${section.changed} changed` : '',
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'No changes';
}
