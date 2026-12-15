import type { ParserDescriptor } from './types';

const DEFAULT_PARSER_ID = 'unified-v1';
const MODEL_KEY = 'lb.erp.resume-parser.model';

export function selectParserId(
  catalog: readonly ParserDescriptor[],
  current: string,
  stored: string,
): string {
  if (catalog.some((parser) => parser.id === current)) return current;
  if (catalog.some((parser) => parser.id === stored)) return stored;
  return catalog.find((parser) => parser.id === DEFAULT_PARSER_ID)?.id ?? catalog[0]?.id ?? '';
}

/** The analysis model this browser last chose ('' when none or storage is blocked). */
export function readPreferredModel(): string {
  try {
    return window.localStorage.getItem(MODEL_KEY) ?? '';
  } catch {
    return '';
  }
}

export function rememberPreferredModel(id: string): void {
  try {
    window.localStorage.setItem(MODEL_KEY, id);
  } catch {
    return;
  }
}
