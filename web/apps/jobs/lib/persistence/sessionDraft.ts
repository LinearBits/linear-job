export function readSessionDraftParsed<T>(
  key: string,
  parse: (parsed: unknown) => T | null,
): T | null {
  try {
    return parse(JSON.parse(sessionStorage.getItem(key) ?? 'null'));
  } catch {
    return null;
  }
}

export function writeSessionDraft<T>(key: string, dirty: boolean, value: T): void {
  try {
    if (!dirty) {
      sessionStorage.removeItem(key);
      return;
    }
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Session draft persistence is best effort.
  }
}
