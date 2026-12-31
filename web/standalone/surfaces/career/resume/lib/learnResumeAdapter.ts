import type { ResumeMapping as LearnResumeMapping } from '@/lib/resume/types';
import {
  certLabel,
  certList,
  tidyResumeText,
  type ResumeMapping,
  type ResumeSectionId,
} from '@/platform/api/resumesApi';

/** Category labels parsers stamp on skills that say nothing to a reader. */
const INTERNAL_CATEGORIES = new Set(['', 'parsed', 'general']);

function uniqueText(values: readonly (string | null | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const clean = tidyResumeText(value);
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

const EMPTY_SECTION: Partial<Record<ResumeSectionId, unknown>> = {
  summary: '',
  skills: [],
  experience: [],
  projects: [],
  education: [],
  certifications: [],
  awards: [],
  publications: [],
  languages: [],
};

function withoutHiddenSections(mapping: ResumeMapping): ResumeMapping {
  const hidden = mapping.presentation?.hiddenSections ?? [];
  if (hidden.length === 0) return mapping;
  const cleared: Partial<Record<ResumeSectionId, unknown>> = {};
  for (const section of hidden) cleared[section] = EMPTY_SECTION[section];
  return { ...mapping, ...cleared } as ResumeMapping;
}

function bulletTexts(bullets: readonly { text: string; tags?: string[] }[] | null | undefined) {
  return (bullets ?? []).flatMap((bullet) => {
    const text = bullet.text?.trim();
    return text ? [{ text, tags: bullet.tags ?? [] }] : [];
  });
}

/**
 * The résumé record keeps a structured, editable résumé (`skills: ResumeSkill[]`,
 * structured certifications, presentation metadata); Learn's interview and
 * practice tools read a flatter shape (`skills: string[]`, a `headline`). This
 * is the one translation between them: blank rows are dropped, parser husks are
 * tidied, sections the owner hid stay out (they are not on the résumé they
 * send), and the most recent role becomes the headline.
 */
export function toLearnResumeMapping(source: ResumeMapping): LearnResumeMapping {
  const mapping = withoutHiddenSections(source);
  const contact = mapping.contact;

  const categories = new Map<string, string[]>();
  for (const skill of mapping.skills ?? []) {
    const name = tidyResumeText(skill.name);
    const category = tidyResumeText(skill.category);
    if (!name || INTERNAL_CATEGORIES.has(category.toLowerCase())) continue;
    categories.set(category, uniqueText([...(categories.get(category) ?? []), name]));
  }

  const experience = (mapping.experience ?? []).flatMap((entry) => {
    const role = tidyResumeText(entry.role);
    const company = tidyResumeText(entry.company);
    const bullets = bulletTexts(entry.bullets);
    if (!role && !company && bullets.length === 0) return [];
    const location = tidyResumeText(entry.location);
    return [
      {
        company,
        role,
        ...(location ? { location } : {}),
        start: tidyResumeText(entry.start),
        end: tidyResumeText(entry.end),
        ...(entry.current !== undefined ? { current: entry.current } : {}),
        bullets,
      },
    ];
  });

  const education = (mapping.education ?? []).flatMap((entry) => {
    const school = tidyResumeText(entry.school);
    const degree = tidyResumeText(entry.degree);
    if (!school && !degree) return [];
    const location = tidyResumeText(entry.location);
    const start = tidyResumeText(entry.start);
    const end = tidyResumeText(entry.end);
    const details = entry.details?.trim() ?? '';
    return [
      {
        school,
        degree,
        ...(location ? { location } : {}),
        ...(start ? { start } : {}),
        ...(end ? { end } : {}),
        ...(details ? { details } : {}),
      },
    ];
  });

  const projects = (mapping.projects ?? []).flatMap((project) => {
    const name = tidyResumeText(project.name);
    if (!name) return [];
    const link = tidyResumeText(project.link);
    const technologies = uniqueText(project.tags ?? []);
    const bullets = bulletTexts(project.bullets);
    return [
      {
        name,
        ...(link ? { link } : {}),
        ...(technologies.length > 0 ? { technologies } : {}),
        ...(bullets.length > 0 ? { bullets } : {}),
      },
    ];
  });

  const headline = experience[0]?.role;
  const certifications = uniqueText(certList(mapping.certifications).map(certLabel));
  const awards = uniqueText(mapping.awards ?? []);
  const publications = uniqueText(mapping.publications ?? []);
  const languages = uniqueText(mapping.languages ?? []);

  return {
    contact: {
      name: tidyResumeText(contact?.name),
      email: tidyResumeText(contact?.email),
      phone: tidyResumeText(contact?.phone),
      location: tidyResumeText(contact?.location),
      links: uniqueText(contact?.links ?? []),
    },
    ...(headline ? { headline } : {}),
    summary: mapping.summary?.trim() ?? '',
    skills: uniqueText((mapping.skills ?? []).map((skill) => skill.name)),
    ...(categories.size > 0
      ? {
          skillCategories: [...categories].map(([category, skills]) => ({ category, skills })),
        }
      : {}),
    experience,
    education,
    projects,
    ...(certifications.length > 0 ? { certifications } : {}),
    ...(awards.length > 0 ? { awards } : {}),
    ...(publications.length > 0 ? { publications } : {}),
    ...(languages.length > 0 ? { languages } : {}),
  };
}
