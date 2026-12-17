import type { TokenSavingsStats } from '../data/resumesApi';

export interface ResumeTokenSavingsLedger {
  totalSaved: number;
  exactHits: number;
  similarHits: number;
  promptCachedTokens: number;
  jdSavedTokens: number;
  runs: number;
}

const EMPTY_LEDGER: ResumeTokenSavingsLedger = {
  totalSaved: 0,
  exactHits: 0,
  similarHits: 0,
  promptCachedTokens: 0,
  jdSavedTokens: 0,
  runs: 0,
};

const STORAGE_PREFIX = 'jobs.resume.tokenSavings.v1.';

export function readResumeTokenSavings(resumeId: string): ResumeTokenSavingsLedger {
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFIX + resumeId);
    if (!raw) return { ...EMPTY_LEDGER };
    const parsed = JSON.parse(raw) as Partial<ResumeTokenSavingsLedger>;
    return {
      totalSaved: Number(parsed.totalSaved) || 0,
      exactHits: Number(parsed.exactHits) || 0,
      similarHits: Number(parsed.similarHits) || 0,
      promptCachedTokens: Number(parsed.promptCachedTokens) || 0,
      jdSavedTokens: Number(parsed.jdSavedTokens) || 0,
      runs: Number(parsed.runs) || 0,
    };
  } catch {
    return { ...EMPTY_LEDGER };
  }
}

export function recordResumeTokenSavings(
  resumeId: string,
  stats: TokenSavingsStats | undefined,
  cached: boolean | undefined,
): ResumeTokenSavingsLedger {
  const prev = readResumeTokenSavings(resumeId);
  const next: ResumeTokenSavingsLedger = {
    totalSaved: prev.totalSaved + Math.max(0, stats?.savedTokens ?? 0),
    exactHits: prev.exactHits + (cached && stats?.cacheHitKind !== 'similar' ? 1 : 0),
    similarHits: prev.similarHits + (stats?.cacheHitKind === 'similar' ? 1 : 0),
    promptCachedTokens: prev.promptCachedTokens + Math.max(0, stats?.promptCachedTokens ?? 0),
    jdSavedTokens: prev.jdSavedTokens + Math.max(0, stats?.jdSavedTokens ?? 0),
    runs: prev.runs + 1,
  };
  try {
    window.localStorage.setItem(STORAGE_PREFIX + resumeId, JSON.stringify(next));
  } catch {
    // Kept in memory for this session only.
  }
  return next;
}
