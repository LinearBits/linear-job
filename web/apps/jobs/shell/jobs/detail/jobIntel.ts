/**
 * Job intelligence resolution — the single precedence chain every detail
 * surface uses to decide what structured content to render.
 *
 * The rule that must never break: a posting always renders as structure, never
 * as a raw text dump. Server-side intelligence is preferred because it is
 * computed once at ingest against the full description, but it is absent for
 * rows enriched before the pipeline existed, for postings whose content changed
 * since (the row is deleted on change), and whenever the ML service is down. In
 * every one of those cases the client-side parser stands in.
 *
 *   server intel → buildJobDigest(description) → raw description
 *
 * Only the last step shows unstructured text, and only when the posting itself
 * carries no parseable structure.
 *
 * Stack skills are a union: server tokens ∪ client lexicon hits ∪ encyclopedia
 * catalog hits (when the Tech Skills KB catalog is cached).
 */

import type { AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import type { JobDetail } from '@jobs/lib/types/jobTypes';
import {
  buildJobDigest,
  extractSkills,
  htmlToPlainText,
  type JobDigest,
} from '@jobs/shell/jobs/data/jobDigest';
import { skillDedupKey, skillLabel } from '@jobs/shell/jobs/data/skillSpans';

/** Where the rendered structure came from — surfaced to the user as provenance. */
type JobIntelSource = 'server' | 'client' | 'none';

export type SkillsSource = 'server' | 'client' | 'server+client';

export interface ResolvedJobIntel extends JobDigest {
  source: JobIntelSource;
  /**
   * Canonical skills for the posting — union of server tokens and client
   * extraction over the shared skill vocabulary (Tech Encyclopedia-backed).
   */
  skills: string[];
  /** Provenance for the stack list (debug footer). */
  skillsSource: SkillsSource;
}

/**
 * A posting shorter than this carries no useful structure — aggregator stubs run
 * 100-300 characters and parse into a one-line summary plus two bullets, which
 * reads worse than the original text. Treated as sparse regardless of what the
 * parser managed to extract.
 */
const MIN_STRUCTURED_CHARS = 400;

const MAX_STACK_SKILLS = 40;

/** Prefer Title Case / polished labels when merging token shapes. */
function preferDisplayName(
  a: string,
  b: string,
  runtime: AppRuntime = currentAppRuntime(),
): string {
  const aLabel = skillLabel(a, runtime);
  const bLabel = skillLabel(b, runtime);
  // Prefer the one that looks less like a raw server token (has uppercase / punctuation).
  const aScore = (a !== a.toLowerCase() ? 2 : 0) + (a.includes('/') || a.includes('.') ? 1 : 0);
  const bScore = (b !== b.toLowerCase() ? 2 : 0) + (b.includes('/') || b.includes('.') ? 1 : 0);
  if (bScore > aScore) return bLabel || b;
  return aLabel || a;
}

function unionJobSkills(
  serverSkills: string[] | undefined,
  text: string,
  runtime: AppRuntime = currentAppRuntime(),
): { skills: string[]; skillsSource: SkillsSource } {
  const server = (serverSkills ?? []).map((s) => s.trim()).filter(Boolean);
  const client = extractSkills(text, runtime);

  const byKey = new Map<string, string>();
  for (const name of server) {
    byKey.set(skillDedupKey(name, runtime), skillLabel(name, runtime) || name);
  }
  for (const name of client) {
    const key = skillDedupKey(name, runtime);
    const existing = byKey.get(key);
    byKey.set(
      key,
      existing ? preferDisplayName(existing, name, runtime) : skillLabel(name, runtime) || name,
    );
  }

  const skills = Array.from(byKey.values()).slice(0, MAX_STACK_SKILLS);
  const hasServer = server.length > 0;
  const hasClientish = client.length > 0;
  let skillsSource: SkillsSource = 'client';
  if (hasServer && hasClientish) skillsSource = 'server+client';
  else if (hasServer) skillsSource = 'server';

  return { skills, skillsSource };
}

export function resolveJobIntel(
  job: JobDetail | null,
  runtime: AppRuntime = currentAppRuntime(),
): ResolvedJobIntel | null {
  if (!job) return null;

  const description = htmlToPlainText(job.description ?? '');
  const digest = buildJobDigest(description, job.title);
  const tooThin = description.length < MIN_STRUCTURED_CHARS;
  const haystack = `${job.title ?? ''} ${description}`;
  const { skills, skillsSource } = unionJobSkills(job.skills, haystack, runtime);

  return {
    ...digest,
    skills,
    skillsSource,
    sparse: digest.sparse || tooThin,
    source: digest.sparse || tooThin ? 'none' : 'client',
  };
}

/** True when there is enough structure to be worth rendering as sections. */
export function hasStructuredContent(intel: ResolvedJobIntel | null): boolean {
  if (!intel) return false;
  return (
    !intel.sparse &&
    (intel.responsibilities.length > 0 ||
      intel.requirements.length > 0 ||
      intel.niceToHave.length > 0)
  );
}
