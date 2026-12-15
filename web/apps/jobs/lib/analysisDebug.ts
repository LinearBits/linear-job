/**
 * Analysis / ML debug mode.
 *
 * On in local Vite dev so we can see which heuristic, lexicon, embedding, or
 * Python/pad-ml path produced a signal. Always off in production builds
 * (Railway, linearbits.com) — `import.meta.env.DEV` is false after `vite build`.
 *
 * Local opt-out: VITE_ANALYSIS_DEBUG=false
 */

export function isAnalysisDebug(): boolean {
  // Production / Railway builds must never show analysis internals.
  if (!import.meta.env.DEV) return false;
  const flag = (import.meta.env.VITE_ANALYSIS_DEBUG ?? 'true').trim().toLowerCase();
  return flag !== '0' && flag !== 'false' && flag !== 'off' && flag !== 'no';
}
