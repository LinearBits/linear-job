/** An http(s) URL for a link as written on a résumé (`mayachen.dev` → `https://mayachen.dev/`), or null. */
export function safeWebLink(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const candidate = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : trimmed.startsWith('//')
        ? `https:${trimmed}`
        : `https://${trimmed}`;
    const url = new URL(candidate);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname.includes('.')
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export function safeEmailLink(value: string): string | null {
  const trimmed = value.trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) ? `mailto:${trimmed}` : null;
}

export function safePhoneLink(value: string): string | null {
  const normalized = value.trim().replace(/[^\d+*#,;]/g, '');
  return /\d/.test(normalized) ? `tel:${normalized}` : null;
}
