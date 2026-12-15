/** Browser IANA timezone (e.g. `America/New_York`), falling back to UTC. */
function browserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** Alias for notification defaults and employer settings. */
export function localTimezone(): string {
  return browserTimezone();
}
