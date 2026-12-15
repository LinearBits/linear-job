import { escapeRegExp } from '@linearbits/shared/escapeRegExp';
import type { ResumeMapping } from '../data/resumesApi';
import { listResumeTextFields } from '../customize/resumeEditorInsights';
import { updateResumeField } from '../customize/editorModel';

/**
 * Find & replace across every text field of a résumé (hidden sections
 * included — a rename should be total). Plain-text matching only: the query
 * is never compiled as a user regex.
 */
export interface FindOptions {
  caseSensitive?: boolean;
  wholeWord?: boolean;
}

export interface FindHit {
  /** Dotted editor path, e.g. `experience.0.bullets.2.text`. */
  fieldPath: string;
  label: string;
  value: string;
  start: number;
  end: number;
}

function findPattern(query: string, options: FindOptions = {}): RegExp | null {
  if (!query) return null;
  const body = escapeRegExp(query);
  const source = options.wholeWord ? `(?<![\\p{L}\\p{N}_])${body}(?![\\p{L}\\p{N}_])` : body;
  return new RegExp(source, `gu${options.caseSensitive ? '' : 'i'}`);
}

export function findInResume(
  mapping: ResumeMapping,
  query: string,
  options: FindOptions = {},
): FindHit[] {
  const pattern = findPattern(query, options);
  if (!pattern) return [];
  const hits: FindHit[] = [];
  for (const field of listResumeTextFields(mapping, true)) {
    if (!field.value) continue;
    pattern.lastIndex = 0;
    for (const match of field.value.matchAll(pattern)) {
      if (match.index === undefined) continue;
      hits.push({
        fieldPath: field.path.join('.'),
        label: field.label,
        value: field.value,
        start: match.index,
        end: match.index + match[0].length,
      });
    }
  }
  return hits;
}

/** Replaces every hit; returns the new mapping and how many were replaced. */
export function replaceInResume(
  mapping: ResumeMapping,
  query: string,
  replacement: string,
  options: FindOptions = {},
  onlyFieldPath?: string,
): { mapping: ResumeMapping; count: number } {
  const pattern = findPattern(query, options);
  if (!pattern) return { mapping, count: 0 };
  let next = mapping;
  let count = 0;
  for (const field of listResumeTextFields(mapping, true)) {
    if (!field.value) continue;
    if (onlyFieldPath && field.path.join('.') !== onlyFieldPath) continue;
    pattern.lastIndex = 0;
    const matches = field.value.match(pattern)?.length ?? 0;
    if (!matches) continue;
    const updated = field.value.replace(pattern, () => replacement);
    const candidate = updateResumeField(next, field.path, updated);
    if (candidate !== next) {
      next = candidate;
      count += matches;
    }
  }
  return { mapping: next, count };
}
