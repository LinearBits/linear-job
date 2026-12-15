/** Current instant as an ISO-8601 UTC string — shared timestamp for guest persistence. */
export function nowIso(): string {
  return new Date().toISOString();
}
