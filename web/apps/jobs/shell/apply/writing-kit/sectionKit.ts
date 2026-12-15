import { escapeRegExp } from '@linearbits/shared/escapeRegExp';

/**
 * Structured "section kits" for career writing (cover letters, STAR stories).
 *
 * These are block kits in spirit but deliberately serialize to plain text so they
 * drop straight into the existing text APIs (`coverLetters.body`, `answers.answer`)
 * with zero schema or backend changes. The editor is guided; the storage is a string.
 *
 * Pure and framework-free so it lives in @linearbits/shared and is used identically by
 * linear-job and linear-learn.
 */

type SectionKind = 'text' | 'list';

type KitSection = {
  id: string;
  label: string;
  hint?: string;
  /** 'list' treats each non-empty line as a bullet. Defaults to 'text'. */
  kind?: SectionKind;
  optional?: boolean;
};

export type SectionKit = {
  id: string;
  title: string;
  description?: string;
  sections: KitSection[];
  /**
   * 'prose'   -> paragraphs with no labels (reads as a finished letter).
   * 'labeled' -> "Label: value" blocks (structured + round-trippable).
   */
  serialize: 'prose' | 'labeled';
};

/** A kit's working value: sectionId -> raw (possibly multi-line) string. */
export type KitValue = Record<string, string>;

function toLines(raw: string): string[] {
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export function isKitEmpty(kit: SectionKit, value: KitValue): boolean {
  return kit.sections.every((section) => !(value[section.id] ?? '').trim());
}

/** Section kit -> plain text for the existing string APIs. */
export function serializeKit(kit: SectionKit, value: KitValue): string {
  const parts: string[] = [];
  for (const section of kit.sections) {
    const raw = (value[section.id] ?? '').trim();
    if (!raw) continue;
    const isList = (section.kind ?? 'text') === 'list';

    if (kit.serialize === 'labeled') {
      if (isList) {
        parts.push(
          `${section.label}:\n${toLines(raw)
            .map((l) => `- ${l}`)
            .join('\n')}`,
        );
      } else {
        parts.push(`${section.label}: ${raw}`);
      }
    } else if (isList) {
      parts.push(
        toLines(raw)
          .map((l) => `\u2022 ${l}`)
          .join('\n'),
      );
    } else {
      parts.push(raw);
    }
  }
  return parts.join('\n\n').trim();
}

const SECTION_LABEL_RE_CACHE = new Map<string, RegExp>();

function sectionLabelRegex(label: string): RegExp {
  let re = SECTION_LABEL_RE_CACHE.get(label);
  if (!re) {
    if (SECTION_LABEL_RE_CACHE.size >= 256) SECTION_LABEL_RE_CACHE.clear();
    re = new RegExp(`(^|\\n)[ \\t]*${escapeRegExp(label)}[ \\t]*:`, 'i');
    SECTION_LABEL_RE_CACHE.set(label, re);
  }
  return re;
}

/**
 * Plain text -> section kit value. Only meaningful for 'labeled' kits (prose loses
 * its section boundaries by design). Used to reopen a saved answer in the editor.
 */
export function parseKit(kit: SectionKit, text: string): KitValue {
  const value: KitValue = {};
  if (kit.serialize !== 'labeled' || !text.trim()) return value;

  const hits: Array<{ id: string; kind: SectionKind; labelStart: number; contentStart: number }> =
    [];
  for (const section of kit.sections) {
    const match = sectionLabelRegex(section.label).exec(text);
    if (!match) continue;
    const leading = match[1] ? match[1].length : 0;
    hits.push({
      id: section.id,
      kind: section.kind ?? 'text',
      labelStart: match.index + leading,
      contentStart: match.index + match[0].length,
    });
  }
  hits.sort((a, b) => a.labelStart - b.labelStart);

  for (let i = 0; i < hits.length; i++) {
    const current = hits[i];
    if (!current) continue;
    const next = hits[i + 1];
    const end = next ? next.labelStart : text.length;
    let chunk = text.slice(current.contentStart, end).trim();
    if (current.kind === 'list') {
      chunk = toLines(chunk)
        .map((line) => line.replace(/^[-*\u2022]\s*/, ''))
        .join('\n');
    }
    value[current.id] = chunk;
  }
  return value;
}
