import { hasTemplateFields, templateFields } from '../starterTemplates';

const HTML_COMMENT = /<!--[\s\S]*?-->/g;
const HTML_BLOCK = /<(?:style|script)\b[\s\S]*?<\/(?:style|script)\s*>/gi;
const HTML_TAG = /<\/?[A-Za-z][^<>]*>/g;
const MARKDOWN_LINK = /!?\[[^[\]\n]+\]\([^()\n]*\)/g;
const BRACKET = /\[([^[\]\n]{1,120})\]/g;
const WORD_CHAR = /[\p{L}\p{N}_[]/u;
const LETTER = /\p{L}/u;
const EXCEPTIONS = new Set(['sic', 'sic!', 'emphasis added', 'emphasis mine']);

/**
 * Single-bracket template slots such as `[Company Name]` that an AI draft or a
 * pasted template left unfilled — the same rule the server applies before it
 * saves a letter (`firstBracketPlaceholder` in jobs/ai_apply_logic.go). Finished
 * bracket use is skipped: markdown links, HTML, citations and numbers (`[1]`),
 * single letters (`[x]`), index expressions (`items[i]`) and `[sic]`.
 */
export function bracketPlaceholders(value: string): string[] {
  if (!value.includes('[')) return [];
  let cleaned = value;
  if (cleaned.includes('<')) {
    cleaned = cleaned.replace(HTML_COMMENT, ' ').replace(HTML_BLOCK, ' ').replace(HTML_TAG, ' ');
  }
  cleaned = cleaned.replace(MARKDOWN_LINK, ' ');
  const found = new Set<string>();
  for (const match of cleaned.matchAll(BRACKET)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    const before = start > 0 ? [...cleaned.slice(0, start)].at(-1) : undefined;
    if (before && WORD_CHAR.test(before)) continue;
    const after = cleaned[end];
    if (after === '(' || after === '[' || after === ']') continue;
    const inner = (match[1] ?? '').trim();
    if ([...inner].length < 2 || !LETTER.test(inner) || EXCEPTIONS.has(inner.toLowerCase())) {
      continue;
    }
    found.add(match[0]);
  }
  return [...found];
}

/** True when a letter still has a `[[field]]`, `{{token}}` or `[Placeholder]`. */
export function hasLetterPlaceholders(value: string): boolean {
  return hasTemplateFields(value) || bracketPlaceholders(value).length > 0;
}

/** Every unfilled slot in a letter, in the forms the editor can select. */
export function letterPlaceholderFields(value: string): string[] {
  return [...new Set([...templateFields(value), ...bracketPlaceholders(value)])];
}
