import { letterPlaceholderFields } from './cover-letters/letterPlaceholders';

/** The longest answer the library stores (the server refuses more, it never cuts). */
export const ANSWER_MAX_CHARS = 2000;
/** The longest cover letter the library stores. */
export const LETTER_MAX_CHARS = 20000;

/** Characters as the server counts them: code points, so an emoji is one. */
function charCount(text: string): number {
  return [...text.trim()].length;
}

/** "Keep the answer under 2,000 characters (312 over)." when `text` is too long. */
export function overLimitMessage(text: string, max: number, noun: string): string | null {
  const over = charCount(text) - max;
  return over > 0
    ? `Keep the ${noun} under ${max.toLocaleString()} characters (${over.toLocaleString()} over).`
    : null;
}

/**
 * The server's unfinished-template rule in the words it uses: names the first
 * `[Placeholder]` to replace, or asks for every `[[detail]]`/`{{token}}`.
 */
export function unfinishedTemplateMessage(text: string): string | null {
  const fields = letterPlaceholderFields(text);
  const first = fields[0];
  if (first && !first.startsWith('[[') && !first.startsWith('{{')) {
    return `Replace ${first} with your own words before saving.`;
  }
  return /\[\[|\]\]|\{\{|\}\}/.test(text) || first
    ? 'Fill in every [[detail]] with your own words before saving.'
    : null;
}
