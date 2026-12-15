export const MAX_SOURCE_RESUMES = 4;

/**
 * Pre-catalog fallback ceiling, not the real limit.
 *
 * The server reports the authoritative ceiling via `GET /api/resumes/formats`:
 * 25MB when the hardened document reader is reachable, 2MB when only the
 * built-in extractors are. This stays at the conservative value because it is
 * used before the catalog loads, and promising 25MB there would let someone wait
 * out a large upload only to be rejected.
 */
export const MAX_RESUME_FILE_BYTES = 2 * 1024 * 1024;
