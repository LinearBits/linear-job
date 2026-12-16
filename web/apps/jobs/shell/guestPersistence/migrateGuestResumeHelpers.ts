export function mappingRichness(raw: unknown): number {
  if (!raw || typeof raw !== 'object') return 0;
  const m = raw as Record<string, unknown>;
  let score = 0;
  const c = (m.contact && typeof m.contact === 'object' ? m.contact : null) as Record<
    string,
    unknown
  > | null;
  if (c) {
    for (const k of ['name', 'email', 'phone', 'headline', 'location']) {
      if (typeof c[k] === 'string' && c[k].trim()) score += 1;
    }
  }
  if (typeof m.summary === 'string' && m.summary.trim()) score += 1;
  for (const k of ['experience', 'projects', 'education', 'skills', 'certifications']) {
    if (Array.isArray(m[k])) score += m[k].length * 2;
  }
  return score;
}

export function hasStructuredMappingContent(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const m = raw as Record<string, unknown>;
  return ['experience', 'projects', 'education', 'skills', 'certifications'].some(
    (k) => Array.isArray(m[k]) && m[k].length > 0,
  );
}

export function shouldPreserveServerParsedMapping(
  guestMapping: unknown,
  serverResume: { mapping?: unknown; parseStatus?: string | undefined },
): boolean {
  if (serverResume.parseStatus === 'processing' && mappingRichness(guestMapping) === 0) {
    return true;
  }
  if (!serverResume.mapping) return false;
  return (
    !hasStructuredMappingContent(guestMapping) &&
    mappingRichness(serverResume.mapping) > mappingRichness(guestMapping)
  );
}
