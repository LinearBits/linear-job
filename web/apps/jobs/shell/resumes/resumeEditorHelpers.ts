import {
  saveResumeEdits,
  updateResumePresentation,
  type Resume,
  type ResumeMapping,
} from './data/resumesApi';
import type { ResumeEducation } from './data/resumesApi';
import { tidyResumeText } from '@/platform/api/resumesApi';

export const RESUME_EDITOR_INPUT_CLS =
  'resume-editor-input w-full rounded-md border border-edge bg-panel px-2.5 py-1.5 text-ink outline-none focus:border-[color-mix(in_oklab,var(--text)_30%,var(--border))] focus:ring-2 focus:ring-[var(--jh-glow)] disabled:cursor-not-allowed disabled:opacity-60';

export const emptyEducation: ResumeEducation = {
  school: '',
  degree: '',
  start: '',
  end: '',
  details: '',
};

export const RESUME_PROCESS_POLL_MS = 1_500;

export const fieldColLabelCls = 'text-[length:var(--fs-2xs)] font-medium text-ink3';

export function tagsToStr(tags: string[] | null | undefined): string {
  return (tags ?? []).join(', ');
}

export function strToTags(s: string): string[] {
  return s
    .split(',')
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
}

/** Parsers often seed tags as a single lowercase (or space-stripped) clone of the name. */
function isTrivialSkillTagsClone(name: string, tags: string[] | null | undefined): boolean {
  const t = tags ?? [];
  if (t.length !== 1) return false;
  const lower = name.toLowerCase().trim();
  const compact = lower.replace(/\s+/g, '');
  const only = t[0]!.toLowerCase().trim();
  return only === lower || only === compact;
}

/** Drop tags when they are only a redundant lowercase-name clone. */
function meaningfulSkillTags(name: string, tags: string[] | null | undefined): string[] {
  if (isTrivialSkillTagsClone(name, tags)) return [];
  return tags ?? [];
}

export function skillTagsDisplayValue(name: string, tags: string[] | null | undefined): string {
  return tagsToStr(meaningfulSkillTags(name, tags));
}

/**
 * The mapping as it should be stored: trivial skill-tag clones dropped and the
 * short heading fields (role, company, school, dates…) cleared of parser husks
 * like an empty "()" left behind when a date range was lifted out.
 */
export function mappingForSave(m: ResumeMapping): ResumeMapping {
  return {
    ...m,
    skills: (m.skills ?? []).map((s) => {
      const name = tidyResumeText(s.name);
      return { ...s, name, tags: meaningfulSkillTags(name, s.tags) };
    }),
    experience: (m.experience ?? []).map((e) => ({
      ...e,
      role: tidyResumeText(e.role),
      company: tidyResumeText(e.company),
      start: tidyResumeText(e.start),
      end: tidyResumeText(e.end),
      ...(e.location !== undefined ? { location: tidyResumeText(e.location) } : {}),
    })),
    education: (m.education ?? []).map((e) => ({
      ...e,
      school: tidyResumeText(e.school),
      degree: tidyResumeText(e.degree),
      start: tidyResumeText(e.start),
      end: tidyResumeText(e.end),
      ...(e.location !== undefined ? { location: tidyResumeText(e.location) } : {}),
    })),
  };
}

/** Parsed/stored résumés may omit bullets (JSON null); always read via this. */
export function bulletList<T>(raw: T[] | null | undefined): T[] {
  return raw ?? [];
}

/**
 * Ensures a stored or partially-parsed mapping satisfies the editor's top-level
 * shape (`contact`, `summary`, and section arrays) so missing/null JSONB keys
 * never throw during mount or editing. Returns complete mappings unchanged.
 */
export function normalizeResumeMapping(
  raw: Partial<ResumeMapping> | null | undefined,
): ResumeMapping {
  const source = raw && typeof raw === 'object' ? raw : {};
  const rawContact =
    source.contact && typeof source.contact === 'object' ? source.contact : undefined;
  const hasCompleteContact =
    rawContact !== undefined &&
    typeof rawContact.name === 'string' &&
    typeof rawContact.email === 'string' &&
    typeof rawContact.phone === 'string' &&
    typeof rawContact.location === 'string' &&
    Array.isArray(rawContact.links);
  if (
    raw &&
    hasCompleteContact &&
    typeof source.summary === 'string' &&
    Array.isArray(source.skills) &&
    Array.isArray(source.experience) &&
    Array.isArray(source.projects) &&
    Array.isArray(source.education) &&
    Array.isArray(source.certifications)
  ) {
    return raw as ResumeMapping;
  }
  return {
    ...source,
    contact: {
      ...(rawContact ?? {}),
      name: typeof rawContact?.name === 'string' ? rawContact.name : '',
      email: typeof rawContact?.email === 'string' ? rawContact.email : '',
      phone: typeof rawContact?.phone === 'string' ? rawContact.phone : '',
      location: typeof rawContact?.location === 'string' ? rawContact.location : '',
      links: Array.isArray(rawContact?.links) ? rawContact.links : [],
    },
    summary: typeof source.summary === 'string' ? source.summary : '',
    skills: Array.isArray(source.skills) ? source.skills : [],
    experience: Array.isArray(source.experience) ? source.experience : [],
    projects: Array.isArray(source.projects) ? source.projects : [],
    education: Array.isArray(source.education) ? source.education : [],
    certifications: Array.isArray(source.certifications) ? source.certifications : [],
  };
}

/**
 * Returns true when only `templateId` or `presentation` changed relative to
 * `prevJson`, so the editor can call the 0-token presentation PATCH endpoint
 * instead of PUTting the entire résumé mapping.
 */
function isPresentationOnlyChange(prevJson: string, next: ResumeMapping): boolean {
  try {
    const prev = JSON.parse(prevJson) as Record<string, unknown>;
    const curr = JSON.parse(JSON.stringify(next)) as Record<string, unknown>;
    const hadMeta =
      prev.templateId !== curr.templateId ||
      JSON.stringify(prev.presentation ?? null) !== JSON.stringify(curr.presentation ?? null);
    if (!hadMeta) return false;
    delete prev.templateId;
    delete prev.presentation;
    delete curr.templateId;
    delete curr.presentation;
    return JSON.stringify(prev) === JSON.stringify(curr);
  } catch {
    return false;
  }
}

/**
 * Persists via the 0-token presentation PATCH when only templateId/presentation
 * changed since `stored` (what the server last accepted; its mapping is JSON),
 * falling back to full PUT when content, title, or visibility changed.
 */
export async function saveResumeOrPresentation(
  resumeId: string,
  patch: { title: string; mapping: ResumeMapping; isPublic: boolean },
  version: number | undefined,
  stored: { title: string; isPublic: boolean; mapping: string } | null,
): Promise<{ ok: true; resume: Resume } | { ok: false; conflict: boolean; error?: string }> {
  if (
    stored &&
    patch.title === stored.title &&
    patch.isPublic === stored.isPublic &&
    isPresentationOnlyChange(stored.mapping, patch.mapping)
  ) {
    const res = await updateResumePresentation(resumeId, {
      ...(patch.mapping.templateId ? { templateId: patch.mapping.templateId } : {}),
      ...(patch.mapping.presentation ? { presentation: patch.mapping.presentation } : {}),
    });
    return res.ok
      ? { ok: true, resume: res.data }
      : { ok: false, conflict: false, error: res.error };
  }
  return saveResumeEdits(resumeId, patch, version);
}

/** Scrolls to a résumé field's section and puts the caret in the field, or in the section without one. */
export function focusResumeField(editor: HTMLElement, fieldPath: string): void {
  const field = editor.querySelector<HTMLElement>(`[data-resume-field="${fieldPath}"]`);
  const section =
    field?.closest<HTMLElement>('[data-resume-section]') ??
    editor.querySelector<HTMLElement>(`[data-resume-section="${fieldPath.split('.', 1)[0]}"]`);
  (section ?? field)?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  const focusTarget =
    field ??
    section?.querySelector<HTMLElement>(
      'input:not([disabled]), textarea:not([disabled]), button:not([disabled])',
    ) ??
    section;
  focusTarget?.focus({ preventScroll: true });
}
