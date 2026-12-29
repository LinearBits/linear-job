import { escapeRegExp } from '@linearbits/shared/escapeRegExp';
import type { AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import type { ResumeSkill, ResumeTerm } from '@/platform/api/resumesApi';
import {
  canonicalSkill,
  findEntitySpans,
  skillDedupKey,
  writtenAsName,
  type EntityTextSpan,
} from './vocabulary';

/**
 * Finds and explains the terms of one résumé: every skill the vocabulary knows,
 * plus the terms its reader explained when it was uploaded (its glossary).
 */
export interface TermFinder {
  /** Explainable mentions in `text`, sorted by start, non-overlapping. */
  find: (text: string) => EntityTextSpan[];
  /** What the upload said about a term; null when it said nothing. */
  note: (key: string) => ResumeTerm | null;
  /** Whether job titles are explained too. */
  titles: boolean;
}

/** Matches `term` as whole words. Short names keep their case: "ICU" is a unit, "icu" a typo. */
export function termPattern(term: string): RegExp {
  const words = term.trim().split(/\s+/).map(escapeRegExp).join('\\s+');
  return new RegExp(`(?<![\\w.])(?:${words})(?![\\w+#])`, term.trim().length <= 3 ? 'g' : 'gi');
}

function keepLongest(candidates: EntityTextSpan[]): EntityTextSpan[] {
  const ordered = [...candidates].sort(
    (a, b) => a.start - b.start || b.end - b.start - (a.end - a.start),
  );
  const spans: EntityTextSpan[] = [];
  let lastEnd = -1;
  for (const span of ordered) {
    if (span.start < lastEnd) continue;
    spans.push(span);
    lastEnd = span.end;
  }
  return spans;
}

/** Knows the vocabulary only, titles included. */
export const VOCABULARY_FINDER: TermFinder = {
  find: findEntitySpans,
  note: () => null,
  titles: true,
};

/** The parts of a résumé that name its terms. */
export interface NamedTerms {
  glossary?: readonly ResumeTerm[] | undefined;
  skills?: readonly Pick<ResumeSkill, 'name'>[] | undefined;
}

export function createTermFinder(
  { glossary, skills }: NamedTerms,
  { titles = false, runtime }: { titles?: boolean; runtime?: AppRuntime } = {},
): TermFinder {
  const notes = new Map<string, ResumeTerm>();
  const patterns: { key: string; re: RegExp }[] = [];
  for (const entry of glossary ?? []) {
    const term = entry.term.trim();
    if (!term || notes.has(skillDedupKey(term, runtime))) continue;
    notes.set(skillDedupKey(term, runtime), entry);
    if (!canonicalSkill(term, runtime)) patterns.push({ key: term, re: termPattern(term) });
  }
  // The vocabulary is wary of "React" or "Go" in running text. A résumé that
  // names one as a skill means it wherever it is written as a name.
  const named = new Map<string, { key: string; re: RegExp }>();
  for (const name of [
    ...(skills ?? []).map((s) => s.name),
    ...(glossary ?? []).map((t) => t.term),
  ]) {
    const key = canonicalSkill(name, runtime);
    if (key) named.set(name.trim(), { key, re: new RegExp(termPattern(name).source, 'g') });
  }
  return {
    titles,
    note: (key) => notes.get(skillDedupKey(key, runtime)) ?? null,
    find: (text) => {
      if (!text) return [];
      const spans = [...findEntitySpans(text, runtime)];
      for (const { key, re } of patterns) {
        for (const match of text.matchAll(re)) {
          spans.push({
            start: match.index,
            end: match.index + match[0].length,
            kind: 'skill',
            key,
          });
        }
      }
      for (const { key, re } of named.values()) {
        for (const match of text.matchAll(re)) {
          const end = match.index + match[0].length;
          if (!writtenAsName(text, match.index, end)) continue;
          spans.push({ start: match.index, end, kind: 'skill', key });
        }
      }
      const kept = patterns.length + named.size > 0 ? keepLongest(spans) : spans;
      return titles ? kept : kept.filter((span) => span.kind !== 'title');
    },
  };
}
