/**
 * The search box's text once the URL settles on `query`. The URL keeps the
 * trimmed search, so text that trims to it (a space typed before the debounce)
 * stays as typed.
 */
export function syncTypedQuery(typed: string, query: string): string {
  return typed.trim() === query.trim() ? typed : query;
}
