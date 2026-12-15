/** The message a thrown error carries, or `fallback` when it has none worth showing. */
export function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}
