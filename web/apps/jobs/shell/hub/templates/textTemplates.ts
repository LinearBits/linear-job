import {
  templateVariables,
  type TemplateDefinition,
  type TemplateValues,
} from '@linearbits/shared/templates';

/** A template for one text box: a reply, a note, a debrief. */
export interface TextTemplateBody {
  readonly body: string;
}

export type TextTemplate = TemplateDefinition<TextTemplateBody>;

const GAP = /\[\[([^[\]\n]+)\]\]/g;

/** The names of the `[[Label]]` gaps still in a text, in order and once each. */
export function templateGaps(text: string): string[] {
  return [...new Set(Array.from(text.matchAll(GAP), (match) => (match[1] ?? '').trim()))].filter(
    Boolean,
  );
}

/** "the time and the call link", for a sentence that asks for what is missing. */
export function gapList(gaps: readonly string[]): string {
  const names = gaps.map((gap) => gap.toLowerCase());
  if (names.length < 2) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`;
}

/** Puts new text under what is already written, with one empty line between. */
export function addBelow(written: string, addition: string): string {
  const above = written.trimEnd();
  return above ? `${above}\n\n${addition}` : addition;
}

/**
 * The answers to keep for next time: only the writer's own lasting facts, such
 * as a name or a time zone. Who a text was for, and what it said, is not kept.
 */
export function lastingAnswers(
  template: Pick<TemplateDefinition, 'payload' | 'variables'>,
  answers: TemplateValues,
): TemplateValues {
  return Object.fromEntries(
    templateVariables(template)
      .filter((variable) => variable.remember)
      .map((variable) => [variable.key, answers[variable.key]]),
  );
}
