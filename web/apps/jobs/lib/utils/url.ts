/**
 * Only http(s) URLs are safe to render as a link. Aggregator/job-board data is
 * untrusted, so reject javascript:, data:, and other executable schemes (and
 * anything that doesn't parse as an absolute URL).
 */
export function isSafeHttpUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const { protocol } = new URL(url);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

export function safeExternalUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  return isSafeHttpUrl(trimmed) ? trimmed : null;
}
